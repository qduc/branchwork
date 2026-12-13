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

struct OperationSnapshot {
    bytes: Vec<u8>,
    merge_head: Vec<u8>,
}

fn operation_snapshot(repo: &Path, active: &str, head: &str, current: &str) -> Result<OperationSnapshot> {
    let mut snapshot = format!("{active}\0{head}\0{current}\0").into_bytes();
    let mut merge_head = Vec::new();
    let dir = git_dir(repo)?;
    for marker in [
        "MERGE_HEAD", "MERGE_MSG", "MERGE_MODE", "MERGE_AUTOSTASH", "ORIG_HEAD",
        "CHERRY_PICK_HEAD", "REVERT_HEAD", "REBASE_HEAD",
        "rebase-merge/head-name", "rebase-apply/head-name",
        "rebase-merge/orig-head", "rebase-merge/autostash", "rebase-apply/autostash",
        "rebase-apply/orig-head", "rebase-apply/onto",
        "rebase-merge/onto", "rebase-merge/stopped-sha", "rebase-merge/done",
        "rebase-merge/git-rebase-todo", "rebase-apply/next", "rebase-apply/last",
        "rebase-apply/original-commit", "sequencer/head", "sequencer/todo",
    ] {
        match fs::read(dir.join(marker)) {
            Ok(data) => {
                snapshot.extend_from_slice(format!("{marker}\0{}\0", data.len()).as_bytes());
                snapshot.extend_from_slice(&data);
                // Never re-read a potentially different MERGE_HEAD for display.
                if active == "merge" && marker == "MERGE_HEAD" { merge_head = data; }
            }
            Err(e) if e.kind() == io::ErrorKind::NotFound => {}
            Err(e) => return Err(e.to_string()),
        }
    }
    Ok(OperationSnapshot { bytes: snapshot, merge_head })
}

fn recovery_token(repo: &Path, mut snapshot: Vec<u8>) -> Result<(String, Vec<String>, Vec<String>)> {
    let index = cmd(repo).args(["ls-files", "--stage", "-z"]).output().map_err(|e| e.to_string())?;
    if !index.status.success() { return Err(String::from_utf8_lossy(&index.stderr).trim().to_owned()); }
    snapshot.extend(index.stdout);
    // Abort and Skip can reset tracked worktree edits without changing the index first.
    // Include exact contents, even for unmerged paths whose status remains UU.
    let status = run(repo, &["-c", "core.fsmonitor=false", "status", "--porcelain=v1",
        "--no-renames", "--untracked-files=no", "--ignore-submodules=dirty", "-z"])?;
    snapshot.extend(status.as_bytes());
    let mut paths = Vec::new();
    let mut staged = Vec::new();
    let mut regular = Vec::new();
    for entry in status.split_terminator('\0') {
        let file = entry.get(3..).ok_or("Git returned an incomplete recovery path.")?;
        paths.push(file.to_owned());
        if staged_change(entry.as_bytes()[0], entry.as_bytes()[1]) { staged.push(file.to_owned()); }
        if entry.as_bytes()[1] == b' ' { continue; }
        let (path, metadata) = checked_path(repo, file)?;
        match metadata {
            Some(meta) if meta.is_file() => {
                snapshot.extend_from_slice(b"file\0");
                regular.push(file);
            }
            Some(meta) if meta.is_symlink() => {
                let target = fs::read_link(path).map_err(|e| e.to_string())?;
                snapshot.extend_from_slice(b"link\0");
                snapshot.extend_from_slice(target.as_os_str().as_encoded_bytes());
                snapshot.push(0);
            }
            Some(_) => snapshot.extend_from_slice(b"other\0"),
            None => snapshot.extend_from_slice(b"missing\0"),
        }
    }
    for files in regular.chunks(32) {
        let mut args = vec!["hash-object", "--no-filters", "--"];
        args.extend_from_slice(files);
        snapshot.extend(run(repo, &args)?.as_bytes());
    }
    Ok((digest(repo, &snapshot)?, paths, staged))
}

#[derive(Default)]
pub(super) struct RecoveryReview {
    pub stamp: String,
    pub token: Option<String>,
    pub paths: Vec<String>,
    pub staged: Vec<String>,
    pub merge_head: Vec<u8>,
}

pub(super) fn recovery_review(
    repo: &Path, active: &str, head: &str, current: &str, include_index: bool,
) -> Result<RecoveryReview> {
    let OperationSnapshot { bytes, merge_head } = operation_snapshot(repo, active, head, current)?;
    let stamp = digest(repo, &bytes)?;
    if !include_index { return Ok(RecoveryReview { stamp, ..Default::default() }); }
    let (token, paths, staged) = recovery_token(repo, bytes)?;
    Ok(RecoveryReview { stamp, token: Some(token), paths, staged, merge_head })
}

pub(super) fn replayed_revision(repo: &Path, active: &str) -> Option<String> {
    let reference = match active {
        "rebase" => "REBASE_HEAD",
        "cherry-pick" => "CHERRY_PICK_HEAD",
        "revert" => "REVERT_HEAD",
        _ => return None,
    };
    run(repo, &["rev-parse", "--verify", "--quiet", reference]).ok()
}

// While replaying commits HEAD is detached. Abort can move the original
// branch back to orig-head even if another tool has advanced it since.
fn check_rebase_branch(repo: &Path, state: &Path, original: &str) -> Result<()> {
    let name = fs::read_to_string(state.join("head-name")).map_err(|e| e.to_string())?;
    let reference = name.trim_end();
    if reference == "detached HEAD" { return Ok(()); }
    let branch = reference.strip_prefix("refs/heads/").ok_or(STALE)?;
    let tip = run(repo, &["for-each-ref", "--format=%(refname)%00%(objectname)%00%(symref)", "--", reference])?;
    if tip.trim_end() != format!("{reference}\0{original}\0") {
        return Err(format!("Branch {branch} changed since the rebase started. Check its history and preserve any new commits before aborting with Git."));
    }
    Ok(())
}

// Local files can appear after the initial review, while Git is paused.
// Check both the reset performed by Abort/Skip and any remaining patches.
pub(super) fn guard_recovery(repo: &Path, active: &str, flag: &str) -> Result<()> {
    let dir = git_dir(repo)?;
    let rebase = if dir.join("rebase-apply").is_dir() { "rebase-apply" } else { "rebase-merge" };
    let marker = |name: &str| -> Result<String> {
        let data = fs::read_to_string(dir.join(name)).map_err(|e| e.to_string())?;
        if !full_oid(data.trim()) { return Err(STALE.into()); }
        Ok(data.trim().to_owned())
    };
    let abort_head = (active == "rebase" && flag == "--abort")
        .then(|| marker(&format!("{rebase}/orig-head"))).transpose()?;
    let mut files = String::new();
    if flag != "--continue" {
        if active == "rebase" {
            let action = if flag == "--abort" { "Aborting this rebase" } else { "Skipping this commit" };
            rewrite::protect_hidden_edits(repo, action)?;
        }
        let target = match (active, flag) {
            ("cherry-pick" | "revert", "--abort") if dir.join("sequencer/head").exists() => marker("sequencer/head")?,
            _ => abort_head.clone().unwrap_or_else(|| "HEAD".into()),
        };
        for cached in [true, false] {
            let mut args = vec!["diff", "--name-only", "--no-renames", "-z"];
            if cached { args.push("--cached"); }
            args.extend([&target, "--"]);
            files.push_str(&run(repo, &args)?);
        }
    }
    rewrite::guard_replay_paths(repo, "Recovery", || {
        for stash in ["MERGE_AUTOSTASH", &format!("{rebase}/autostash")] {
            if dir.join(stash).exists() {
                let oid = marker(stash)?;
                files.push_str(&integration_paths::patch(repo, &format!("{oid}^1"), &oid)?);
            }
        }
        if flag == "--abort" || active == "merge" { return Ok(files); }
        if active == "rebase" && rebase == "rebase-apply" {
            let onto = marker("rebase-apply/onto")?;
            files.push_str(&integration_paths::rebase(repo, &marker("rebase-apply/orig-head")?, &onto)?);
            return Ok(files);
        }
        let todo = dir.join(if active == "rebase" { "rebase-merge/git-rebase-todo" } else { "sequencer/todo" });
        if todo.exists() {
            let data = fs::read(todo).map_err(|e| e.to_string())?;
            let todo = String::from_utf8_lossy(&data);
            // Unlike rebase, the cherry-pick/revert sequencer keeps the
            // stopped commit as its first entry until recovery completes.
            let pending = todo.lines().skip(usize::from(active != "rebase")).filter_map(|line| {
                let mut fields = line.split_ascii_whitespace();
                match fields.next()? {
                    "pick" | "p" | "revert" | "edit" | "e" | "reword" | "r" | "fixup" | "f" | "squash" | "s" | "merge" | "m" =>
                        fields.find(|word| !matches!(*word, "-C" | "-c")).filter(|oid| oid.bytes().all(|b| b.is_ascii_hexdigit())),
                    _ => None,
                }
            }).collect::<Vec<_>>();
            files.push_str(&integration_paths::series(repo, &pending, active == "revert")?);
        }
        Ok(files)
    })?;
    if let Some(original) = abort_head {
        check_rebase_branch(repo, &dir.join(rebase), &original)?;
    }
    Ok(())
}

pub(super) fn recover(repo: &Path, r: &Request) -> Result<bool> {
    let active = operation(repo)?;
    if !recoverable(&active) {
        return Err(STALE.into());
    }
    let snapshot = operation_snapshot(repo, &active, &head(repo)?, &current_ref(repo))?;
    if recovery_token(repo, snapshot.bytes)?.0 != r.get("token")? { return Err(STALE.into()); }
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
    guard_recovery(repo, &active, flag)?;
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
    let mut snapshot = operation_snapshot(repo, &active, &head(repo)?, &current_ref(repo))?.bytes;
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
    Ok(answer(JSON, format!("{{\"file\":{},\"operation\":{},\"markerSize\":{},\"token\":{},\"sideNames\":{{\"ours\":{},\"theirs\":{}}},\"sides\":[{}],\"worktree\":{{\"text\":{},\"missing\":{}}},\"choices\":{}}}",
        json(file), json(&view.operation), view.marker_size, json(&view.token), json(&ours), json(&theirs),
        sides.join(","), text, view.permissions.is_none(), strings(&view.choices))))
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
