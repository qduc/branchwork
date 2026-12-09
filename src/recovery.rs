use super::*;
use std::sync::atomic::{AtomicU64, Ordering};

const PREVIEW_LIMIT: u64 = 1024 * 1024;
const STALE: &str = "The operation or file changed. Refresh and review it again.";

pub(super) fn recoverable(operation: &str) -> bool {
    matches!(operation, "merge" | "rebase" | "cherry-pick" | "revert")
}

fn digest(repo: &Path, bytes: &[u8]) -> Result<String> {
    Ok(with_input(repo, &["hash-object", "--stdin"], bytes)?.trim().to_owned())
}

fn operation_snapshot(repo: &Path, active: &str, head: &str, current: &str) -> Result<Vec<u8>> {
    let mut snapshot = format!("{active}\0{head}\0{current}\0").into_bytes();
    let dir = git_dir(repo)?;
    for marker in [
        "MERGE_HEAD", "MERGE_MSG", "MERGE_MODE", "MERGE_AUTOSTASH", "ORIG_HEAD",
        "CHERRY_PICK_HEAD", "REVERT_HEAD", "REBASE_HEAD",
        "rebase-merge/onto", "rebase-merge/stopped-sha", "rebase-merge/done",
        "rebase-merge/git-rebase-todo", "rebase-apply/next", "rebase-apply/last",
        "rebase-apply/original-commit", "sequencer/head", "sequencer/todo",
    ] {
        match fs::read(dir.join(marker)) {
            Ok(data) => {
                snapshot.extend_from_slice(format!("{marker}\0{}\0", data.len()).as_bytes());
                snapshot.extend(data);
            }
            Err(e) if e.kind() == io::ErrorKind::NotFound => {}
            Err(e) => return Err(e.to_string()),
        }
    }
    Ok(snapshot)
}

fn recovery_token(repo: &Path, mut snapshot: Vec<u8>) -> Result<String> {
    let index = cmd(repo).args(["ls-files", "--stage", "-z"]).output().map_err(|e| e.to_string())?;
    if !index.status.success() { return Err(String::from_utf8_lossy(&index.stderr).trim().to_owned()); }
    snapshot.extend(index.stdout);
    digest(repo, &snapshot)
}

pub(super) fn recovery_review(
    repo: &Path, active: &str, head: &str, current: &str, include_index: bool,
) -> Result<(String, Option<String>)> {
    let snapshot = operation_snapshot(repo, active, head, current)?;
    let stamp = digest(repo, &snapshot)?;
    let token = if include_index { Some(recovery_token(repo, snapshot)?) } else { None };
    Ok((stamp, token))
}

fn replayed_revision(repo: &Path, active: &str) -> Option<String> {
    let reference = match active {
        "rebase" => "REBASE_HEAD",
        "cherry-pick" => "CHERRY_PICK_HEAD",
        "revert" => "REVERT_HEAD",
        _ => return None,
    };
    run(repo, &["rev-parse", "--verify", "--quiet", reference]).ok()
}

pub(super) fn recover(repo: &Path, r: &Request) -> Result<bool> {
    let active = operation(repo)?;
    if !recoverable(&active) {
        return Err(STALE.into());
    }
    let snapshot = operation_snapshot(repo, &active, &head(repo)?, &current_ref(repo))?;
    if recovery_token(repo, snapshot)? != r.get("token")? { return Err(STALE.into()); }
    let flag = match r.get("decision")? {
        "abort" => "--abort",
        "continue" => {
            if !run(repo, &["ls-files", "--unmerged", "-z"])?.is_empty() {
                return Err("Resolve all conflicted files before continuing.".into());
            }
            "--continue"
        }
        "skip" if active != "merge" => "--skip",
        _ => return Err("This recovery action is unavailable.".into()),
    };
    let before = replayed_revision(repo, &active);
    let applied = (|| {
        if active == "rebase" && flag == "--continue" && rewrite::continue_with_reviewed_message(repo)? {
            return Ok(());
        }
        execute(repo, &[&active, flag], None)
    })();
    if let Err(error) = applied {
        // Git reports a nonzero exit when the sequencer reaches a fresh conflict.
        let paused = flag != "--abort" && operation(repo).is_ok_and(|op| op == active)
            && replayed_revision(repo, &active).is_some_and(|after| Some(after) != before)
            && run(repo, &["ls-files", "--unmerged", "-z"]).is_ok_and(|files| !files.is_empty());
        if paused { return Ok(true); }
        return Err(error);
    }
    if active == "rebase" && operation(repo).is_ok_and(|op| op.is_empty()) {
        let _ = rewrite::discard_sequence_messages(repo);
    }
    Ok(false)
}

struct Stage {
    number: u8,
    oid: String,
    regular: bool,
    text: Option<String>,
}

struct Conflict {
    operation: String,
    marker_size: u32,
    token: String,
    stages: Vec<Stage>,
    worktree: Option<String>,
    choices: Vec<String>,
    path: PathBuf,
    permissions: Option<fs::Permissions>,
}

fn checked_path(repo: &Path, file: &str) -> Result<(PathBuf, Option<fs::Metadata>)> {
    let mut parts = Path::new(file).components().peekable();
    let mut path = repo.to_path_buf();
    while let Some(part) = parts.next() {
        let Component::Normal(name) = part else { return Err("Choose a repository-relative file.".into()); };
        if name.eq_ignore_ascii_case(".git") { return Err("Choose a repository-relative file.".into()); }
        path.push(name);
        match fs::symlink_metadata(&path) {
            Ok(meta) if parts.peek().is_none() => return Ok((path, Some(meta))),
            Ok(meta) if meta.is_dir() => {}
            Ok(_) => return Err("The conflict path traverses a non-directory or symbolic link.".into()),
            Err(e) if e.kind() == io::ErrorKind::NotFound => {
                for remaining in parts {
                    let Component::Normal(name) = remaining else { return Err("Choose a repository-relative file.".into()); };
                    if name.eq_ignore_ascii_case(".git") { return Err("Choose a repository-relative file.".into()); }
                    path.push(name);
                }
                return Ok((path, None));
            }
            Err(e) => return Err(e.to_string()),
        }
    }
    Err("Choose a repository-relative file.".into())
}

fn preview(bytes: Vec<u8>) -> Option<String> {
    if bytes.len() as u64 > PREVIEW_LIMIT || bytes.contains(&0) { return None; }
    String::from_utf8(bytes).ok()
}

fn blob_preview(repo: &Path, oid: &str) -> Result<Option<String>> {
    let size = run(repo, &["cat-file", "-s", oid])?.trim().parse::<u64>()
        .map_err(|_| "Unable to read the conflict side size.")?;
    if size > PREVIEW_LIMIT { return Ok(None); }
    let output = cmd(repo).args(["cat-file", "blob", oid]).output().map_err(|e| e.to_string())?;
    if !output.status.success() { return Err(String::from_utf8_lossy(&output.stderr).trim().to_owned()); }
    Ok(preview(output.stdout))
}

fn conflict_marker_size(repo: &Path, file: &str) -> Result<u32> {
    let attr = run(repo, &["check-attr", "-z", "conflict-marker-size", "--", file])?;
    let value = attr.split_terminator('\0').nth(2).unwrap_or_default();
    // Git reads this attribute with atoi() and falls back to seven for non-positive sizes.
    let value = value.trim_start_matches(|c: char| c.is_ascii_whitespace());
    let value = value.strip_prefix('+').unwrap_or(value);
    let end = value.find(|c: char| !c.is_ascii_digit()).unwrap_or(value.len());
    Ok(value[..end].parse::<i32>().ok().filter(|size| *size > 0).unwrap_or(7) as u32)
}

fn conflict(repo: &Path, file: &str) -> Result<Conflict> {
    let active = operation(repo)?;
    if active.is_empty() || file.is_empty() || file.contains('\0') { return Err(STALE.into()); }
    let entries = run(repo, &["ls-files", "--unmerged", "-z", "--", file])?;
    let mut stages = Vec::new();
    for entry in entries.split_terminator('\0') {
        let Some((details, filename)) = entry.split_once('\t') else { continue; };
        if filename != file { continue; }
        let mut fields = details.split_whitespace();
        let regular = matches!(fields.next(), Some("100644" | "100755"));
        let oid = fields.next().filter(|oid| full_oid(oid)).ok_or("Invalid conflict object.")?;
        let number = match fields.next() {
            Some("1") => 1,
            Some("2") => 2,
            Some("3") => 3,
            _ => return Err("Invalid conflict stage.".into()),
        };
        stages.push(Stage { number, oid: oid.to_owned(), regular,
            text: if regular { blob_preview(repo, oid)? } else { None } });
    }
    if stages.is_empty() { return Err("This path is no longer conflicted.".into()); }

    let (path, metadata) = checked_path(repo, file)?;
    let regular = metadata.as_ref().is_some_and(fs::Metadata::is_file);
    let mut worktree = None;
    let mut fingerprint = if metadata.is_none() { "missing".to_owned() } else { "unsupported".to_owned() };
    if regular {
        let meta = metadata.as_ref().unwrap();
        if meta.len() <= PREVIEW_LIMIT {
            let mut data = Vec::new();
            fs::File::open(&path).and_then(|f| f.take(PREVIEW_LIMIT + 1).read_to_end(&mut data))
                .map_err(|e| e.to_string())?;
            fingerprint = digest(repo, &data)?;
            worktree = preview(data);
        } else {
            fingerprint = run(repo, &["hash-object", "--no-filters", "--", file])?.trim().to_owned();
        }
    }
    let marker_size = conflict_marker_size(repo, file)?;
    let mut snapshot = operation_snapshot(repo, &active, &head(repo)?, &current_ref(repo))?;
    snapshot.extend_from_slice(format!("file\0{file}\0{entries}\0{fingerprint}\0{marker_size}").as_bytes());
    let token = digest(repo, &snapshot)?;
    let regular_stages = stages.iter().all(|stage| stage.regular);
    let mut choices = Vec::new();
    if regular_stages && (regular || metadata.is_none()) {
        choices.push("worktree".into());
        for (number, label) in [(2,"ours"), (3,"theirs")] {
            if stages.iter().any(|stage| stage.number == number) { choices.push(label.into()); }
        }
        if stages.len() == 2 && stages.iter().any(|stage| stage.number == 1) {
            choices.push("delete".into());
        }
        if worktree.is_some() && stages.iter().all(|stage| stage.text.is_some()) { choices.push("edit".into()); }
    }
    Ok(Conflict {
        operation: active, marker_size, token, stages, worktree, choices, path,
        permissions: metadata.map(|meta| meta.permissions()),
    })
}

fn conflict_side_names(repo: &Path, operation: &str) -> (String, String) {
    let current = current_ref(repo);
    let ours = if current.is_empty() {
        head(repo).unwrap_or_default().chars().take(10).collect()
    } else {
        current.strip_prefix("refs/heads/").unwrap_or(&current).to_owned()
    };
    let other_marker = match operation {
        "merge" => "MERGE_HEAD",
        "cherry-pick" => "CHERRY_PICK_HEAD",
        "revert" => "REVERT_HEAD",
        "rebase" => "REBASE_HEAD",
        _ => return (ours, String::new()),
    };
    let other = git_dir(repo).ok().and_then(|dir| fs::read_to_string(dir.join(other_marker)).ok())
        .unwrap_or_default();
    let oid = other.trim();
    if !full_oid(oid) { return (ours, String::new()); }
    let short: String = oid.chars().take(10).collect();
    if operation != "merge" {
        let subject = run(repo, &["show", "-s", "--format=%s", oid]).unwrap_or_default();
        let subject = subject.trim();
        let revision = if subject.is_empty() { short } else { format!("{short} · {subject}") };
        let theirs = if operation == "revert" { format!("Before {revision}") } else { revision };
        return (ours, theirs);
    }
    let branches = run(repo, &["for-each-ref", "--format=%(refname:lstrip=2)", "--points-at", oid, "refs/heads"])
        .unwrap_or_default();
    let mut named = branches.lines();
    let theirs = match (named.next(), named.next()) {
        (Some(name), None) => name.to_owned(),
        _ => short,
    };
    (ours, theirs)
}

pub(super) fn inspect_conflict(repo: &Path, file: &str) -> Result<Response> {
    let view = conflict(repo, file)?;
    let (ours, theirs) = conflict_side_names(repo, &view.operation);
    let sides = view.stages.iter().map(|stage| format!(
        "{{\"stage\":{},\"oid\":{},\"text\":{},\"available\":true}}",
        stage.number, json(&stage.oid), stage.text.as_deref().map(json).unwrap_or_else(|| "null".into())
    )).collect::<Vec<_>>();
    let text = view.worktree.as_deref().map(json).unwrap_or_else(|| "null".into());
    Ok(answer(JSON, format!("{{\"file\":{},\"operation\":{},\"markerSize\":{},\"token\":{},\"sideNames\":{{\"ours\":{},\"theirs\":{}}},\"sides\":[{}],\"worktree\":{{\"text\":{}}},\"choices\":{}}}",
        json(file), json(&view.operation), view.marker_size, json(&view.token), json(&ours), json(&theirs),
        sides.join(","), text, strings(&view.choices))))
}

pub(super) fn conflict_diff(repo: &Path, r: &Request) -> Result<Response> {
    let view = conflict(repo, r.get("file")?)?;
    if view.token != r.get("token")? { return Err(STALE.into()); }
    let parse_stage = |value| match value {
        "1" => Ok(1),
        "2" => Ok(2),
        "3" => Ok(3),
        _ => Err("Choose Git conflict stages 1, 2 or 3."),
    };
    let from = parse_stage(r.get("from")?)?;
    let to = parse_stage(r.get("to")?)?;
    if from == to { return Err("Choose two different conflict stages.".into()); }
    let side = |number| view.stages.iter().find(|stage| stage.number == number && stage.text.is_some())
        .ok_or("Only available UTF-8 text stages can be compared.");
    let mut args = diff_args();
    args.extend(["--text", &side(from)?.oid, &side(to)?.oid, "--"]);
    patch_preview::read(repo, &args, false, false)
}

fn write_resolution(path: &Path, bytes: &[u8], permissions: fs::Permissions) -> Result<()> {
    static NEXT_FILE: AtomicU64 = AtomicU64::new(0);
    let id = NEXT_FILE.fetch_add(1, Ordering::Relaxed);
    let temporary = path.with_file_name(format!(".branchwork-resolution-{}-{id}", std::process::id()));
    let mut output = fs::OpenOptions::new().write(true).create_new(true).open(&temporary)
        .map_err(|e| e.to_string())?;
    let result = output.write_all(bytes).and_then(|_| output.set_permissions(permissions));
    drop(output);
    let result = result.and_then(|_| fs::rename(&temporary, path));
    if result.is_err() { let _ = fs::remove_file(&temporary); }
    result.map_err(|e| e.to_string())
}

pub(super) fn resolve_conflict(repo: &Path, r: &Request) -> Result<()> {
    let file = r.get("file")?;
    let choice = r.get("choice")?;
    let view = conflict(repo, file)?;
    if view.token != r.get("token")? { return Err(STALE.into()); }
    if !view.choices.iter().any(|available| available == choice) { return Err("This resolution is unavailable for the selected path.".into()); }
    if choice == "edit" {
        let text = preview(r.body.clone()).ok_or("Resolution must be UTF-8 text, up to 1 MiB.")?;
        write_resolution(&view.path, text.as_bytes(), view.permissions.ok_or(STALE)?)?;
    } else {
        if !r.body.is_empty() { return Err("Only an edited resolution accepts a request body.".into()); }
        if choice == "delete" {
            return execute(repo, &["rm", "--force", "--", file], None);
        }
        if choice == "ours" || choice == "theirs" {
            let side = if choice == "ours" { "--ours" } else { "--theirs" };
            execute(repo, &["checkout", side, "--", file], None)?;
        }
    }
    execute(repo, &["add", "--", file], None).map_err(|error| {
        if matches!(choice, "edit" | "ours" | "theirs") {
            format!("Git could not stage the updated working copy. Reload the conflict review to try again. {error}")
        } else {
            error
        }
    })
}
