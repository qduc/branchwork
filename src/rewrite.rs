use super::*;
use std::sync::atomic::{AtomicU64, Ordering};

struct Range {
    head: String,
    branch: String,
    commits: Vec<String>, // oldest first, including the selected commit
    parent: Option<String>,
    message: String,
}

fn inspect(repo: &Path, selected: &str) -> Result<Range> {
    if !full_oid(selected) { return Err("Select a commit in the history.".into()); }
    actions::require_idle(repo)?;
    let branch = run(repo, &["symbolic-ref", "--quiet", "HEAD"])
        .map_err(|_| "Switch to a local branch before rewriting history.")?.trim().to_string();
    if !branch.starts_with("refs/heads/") { return Err("Choose a local branch.".into()); }
    let head = revision(repo, "HEAD")?;
    if !checked(cmd(repo).env("GIT_OPTIONAL_LOCKS", "0")
        .args(["-c", "core.fsmonitor=false", "status", "--porcelain=v1", "-z", "--untracked-files=normal", "--ignore-submodules=none"])
        .output().map_err(|e| e.to_string())?)?.is_empty() {
        return Err("Commit or stash your changes, including untracked files, before rewriting history.".into());
    }
    require_unshared(repo, selected)?;
    let span = format!("{selected}..{head}");
    let walk = run(repo, &["rev-list", "--parents", "--first-parent", "--max-count=501", &span])?;
    let mut commits = Vec::new();
    let mut expected = head.as_str();
    for row in walk.lines() {
        let mut fields = row.split_whitespace();
        if fields.next() != Some(expected) { return Err("Choose a commit on the current branch.".into()); }
        commits.push(expected.to_string());
        expected = fields.next().ok_or("Choose a commit on the current branch.")?;
        if fields.next().is_some() { return Err("This range includes a merge commit.".into()); }
    }
    if commits.len() >= 500 { return Err("Select a range of at most 500 commits.".into()); }
    if expected != selected { return Err("Choose a commit on the current branch.".into()); }
    commits.push(selected.to_string());
    commits.reverse();
    let ancestry = run(repo, &["show", "-s", "--format=%P", selected])?;
    let mut parents = ancestry.split_whitespace();
    let parent = parents.next().map(str::to_owned);
    if parents.next().is_some() { return Err("This range starts with a merge commit.".into()); }
    let message = run(repo, &["show", "-s", "--format=%B", selected])?;
    Ok(Range {head, branch, commits, parent, message})
}

// Rewording and squashing keep the exact tree at the tip. Build loose objects
// first, then compare-and-swap the branch without writing the index or worktree.
fn rebuild(repo: &Path, range: &Range, squash: bool, message: &str) -> Result<(String, String)> {
    let tree = run(repo, &["rev-parse", &format!("{}^{{tree}}", range.head)])?;
    let committer = run(repo, &["var", "GIT_COMMITTER_IDENT"])?;
    let mut parent = range.parent.clone();
    let mut replacement = None;
    for (i, id) in range.commits.iter().enumerate() {
        let raw = run(repo, &["cat-file", "commit", id])?;
        // Even commits absorbed by a squash need the same metadata checks.
        let (header, original_message) = rewriteable_commit(&raw)?;
        if squash && i > 0 { continue; }
        let mut content = String::new();
        for line in header.lines() {
            if line.starts_with("parent ") {
                content.push_str(&format!("parent {}\n", parent.as_deref().ok_or("Missing parent.")?));
            } else if line.starts_with("committer ") {
                content.push_str(&format!("committer {}\n", committer.trim_end()));
            } else if squash && line.starts_with("tree ") {
                content.push_str(&format!("tree {}\n", tree.trim_end()));
            } else {
                content.push_str(line);
                content.push('\n');
            }
        }
        content.push('\n');
        content.push_str(if i == 0 {message} else {original_message});
        if i == 0 && !content.ends_with('\n') { content.push('\n'); }
        parent = Some(with_input(repo, &["hash-object", "-t", "commit", "-w", "--stdin"], content.as_bytes())?.trim().to_owned());
        if i == 0 { replacement.clone_from(&parent); }
    }
    parent.zip(replacement).ok_or_else(|| "Empty rewrite range.".into())
}

fn guard_checkout(repo: &Path, range: &Range, action: &str) -> Result<()> {
    require_full_checkout(repo, action)?;
    guard_ignored_paths(repo, action, || {
        let span = match &range.parent {
            Some(parent) => format!("{parent}..{}", range.head),
            None => range.head.clone(),
        };
        integration_paths::rewrite(repo, &span)
    })
}

pub(super) fn require_full_checkout(repo: &Path, action: &str) -> Result<()> {
    check_index_flags(repo, action, false)
}

pub(super) fn protect_hidden_edits(repo: &Path, action: &str) -> Result<()> {
    check_index_flags(repo, action, true)
}

fn check_index_flags(repo: &Path, action: &str, allow_sparse: bool) -> Result<()> {
    // A sparse index can represent an entire omitted directory with one entry.
    let flags = run(repo, &["ls-files", "-v", "--sparse", "-z"])?;
    for entry in flags.split_terminator('\0') {
        let mark = match entry.as_bytes().first() {
            Some(b'S' | b's') => "skip-worktree",
            Some(flag) if flag.is_ascii_lowercase() => "assume-unchanged",
            _ => continue,
        };
        let path = entry.get(2..).ok_or("Invalid Git index entry.")?;
        if mark == "skip-worktree" {
            if !allow_sparse {
                return Err(format!("{action} requires a full checkout. Review the skip-worktree path {path} first."));
            }
            // Only a missing path is safe. A symlink (including a broken one)
            // or a manually hidden file can carry local work despite this flag.
            if fs::symlink_metadata(repo.join(path.trim_end_matches('/')))
                .is_err_and(|error| error.kind() == io::ErrorKind::NotFound) {
                continue;
            }
        }
        return Err(format!("{action} could discard hidden edits to {path}. Check your work and clear the {mark} flag first."));
    }
    Ok(())
}

pub(super) fn guard_ignored_paths(repo: &Path, action: &str, changed: impl FnOnce() -> Result<String>) -> Result<()> {
    // Keep large ignored trees collapsed unless the operation writes inside one.
    let ignored = nul_list(&run(repo, &["ls-files", "-z", "--others", "--ignored", "--exclude-standard", "--directory"])?);
    if ignored.is_empty() { return Ok(()); }
    let files = changed()?;
    guard_local_paths(repo, action, "ignored", &ignored, &files)
}

pub(super) fn guard_untracked_paths(repo: &Path, action: &str, files: &str) -> Result<()> {
    if files.is_empty() { return Ok(()); }
    guard_local_paths(repo, action, "untracked", &untracked_paths(repo)?, files)
}

fn untracked_paths(repo: &Path) -> Result<Vec<String>> {
    Ok(nul_list(&run(repo, &["ls-files", "-z", "--others", "--exclude-standard"])?))
}

// An earlier checkout or patch can change .gitignore. Git can then silently
// replace a file that was untracked when the user reviewed the operation.
pub(super) fn guard_replay_paths(repo: &Path, action: &str, changed: impl FnOnce() -> Result<String>) -> Result<()> {
    let untracked = untracked_paths(repo)?;
    if untracked.is_empty() { return guard_ignored_paths(repo, action, changed); }
    let files = changed()?;
    guard_local_paths(repo, action, "untracked", &untracked, &files)?;
    guard_ignored_paths(repo, action, || Ok(files))
}

fn guard_local_paths(
    repo: &Path, action: &str, kind: &str, local: &[String], files: &str,
) -> Result<()> {
    if local.is_empty() || files.is_empty() { return Ok(()); }
    let insensitive = run(repo, &["config", "--bool", "--get", "core.ignoreCase"])
        .is_ok_and(|value| value.trim() == "true");
    let normalize = |path: &str| if insensitive { path.to_lowercase() } else { path.to_owned() };
    let mut paths: Vec<String> = files.split_terminator('\0').filter(|name| !name.is_empty()).map(normalize).collect();
    paths.sort_unstable();
    let overlaps = |item: &str| {
        let normalized = normalize(item.trim_end_matches('/'));
        let prefix = format!("{normalized}/");
        let i = paths.partition_point(|path| path < &prefix);
        Path::new(&normalized).ancestors().filter_map(Path::to_str).any(|name| {
            !name.is_empty() && paths.binary_search_by(|path| path.as_str().cmp(name)).is_ok()
        }) || paths.get(i).is_some_and(|path| path.starts_with(&prefix))
    };
    for item in local.iter().filter(|item| overlaps(item)) {
        let children;
        let path = if kind == "ignored" && item.ends_with('/') {
            children = run(repo, &["ls-files", "-z", "--others", "--ignored", "--exclude-standard", "--", item])?;
            let Some(path) = children.split_terminator('\0').find(|child| overlaps(child)) else { continue; };
            path
        } else { item };
        return Err(format!("{action} could overwrite the {kind} path {path}. Move it before continuing."));
    }
    Ok(())
}

pub(super) fn backup_ref(head: &str) -> String {
    format!("refs/branchwork/backups/{head}")
}

pub(super) fn require_unshared(repo: &Path, commit: &str) -> Result<()> {
    let shared = run(repo, &["for-each-ref", "--contains", commit, "--count=1",
        "--format=%(refname:short)", "refs/remotes", "refs/tags"])?;
    if !shared.trim().is_empty() {
        return Err(format!("{} already contains this commit.", shared.trim()));
    }
    Ok(())
}

// Git's --no-overwrite-ignore protects fast-forwards but a three-way merge
// can still silently replace ignored files.
pub(super) fn guard_merge_checkout(repo: &Path, branch: &str, incoming: &str) -> Result<()> {
    // Git can hard-reset the entire checkout when a three-way merge fails,
    // even on unrelated paths. merge.ff=false can force this for linear tips.
    protect_hidden_edits(repo, "Merge")?;
    guard_ignored_paths(repo, "Merge", || integration_paths::merge(repo, branch, incoming))
}

pub(super) fn guard_rebase_checkout(repo: &Path, branch: &str, upstream: &str) -> Result<()> {
    guard_replay_paths(repo, "Rebase", || {
        let mut args = diff_args();
        args.extend(["--name-only", "-z", branch, upstream, "--"]);
        let mut files = run(repo, &args)?;
        files.push_str(&integration_paths::rebase(repo, branch, upstream)?);
        Ok(files)
    })
}

const REBASE_CONFIG: &[&str] = &[
    "--no-replace-objects", "-c", "core.abbrev=no", "-c", "rebase.instructionFormat=%s",
    "-c", "rebase.abbreviateCommands=false", "-c", "rebase.missingCommitsCheck=error",
    "-c", "rebase.updateRefs=false", "-c", "rebase.autoStash=false", "-c", "rebase.stat=false",
];
const REBASE_ARGS: &[&str] = &[
    "rebase", "--interactive", "--no-rebase-merges", "--no-autostash",
    "--no-fork-point", "--reapply-cherry-picks", "--keep-empty", "--empty=keep",
];
const STALE_AUTOSQUASH: &str = "The autosquash plan changed. Reopen the review.";
pub(super) const SEQUENCE_MESSAGE_REFS: &str = "refs/worktree/branchwork/rebase-messages/";

pub(super) fn continue_with_reviewed_message(repo: &Path) -> Result<bool> {
    let Ok(id) = run(repo, &["rev-parse", "--verify", "REBASE_HEAD^{commit}"]) else { return Ok(false); };
    let id = id.trim();
    let reference = format!("{SEQUENCE_MESSAGE_REFS}{id}");
    if !full_oid(id) || run(repo, &["show-ref", "--verify", "--quiet", &reference]).is_err() {
        return Ok(false);
    }
    // The sequencer adds a conflict footer before launching the editor. Restore
    // exactly the reviewed message for this commit and leave later editors alone.
    let raw = run(repo, &["cat-file", "commit", id])?;
    let (_, message) = raw.split_once("\n\n").ok_or("Invalid reviewed commit message.")?;
    let scratch = PreviewDir::create()?;
    let path = scratch.0.join("message");
    fs::write(&path, message).map_err(|e| e.to_string())?;
    let mut git = cmd(repo);
    git.env("BRANCHWORK_MESSAGE", path).env("GIT_EDITOR", concat!(
        r#"if test -f "$BRANCHWORK_MESSAGE"; then "#,
        r#"cat "$BRANCHWORK_MESSAGE" > "$1" && rm -- "$BRANCHWORK_MESSAGE"; fi && :"#,
    ));
    actions::execute_command(git, &["-c", "commit.cleanup=verbatim", "rebase", "--continue"], None)?;
    Ok(true)
}

pub(super) fn discard_sequence_messages(repo: &Path) -> Result<()> {
    let saved = run(repo, &["for-each-ref", "--format=%(refname) %(objectname)", SEQUENCE_MESSAGE_REFS])?;
    if saved.is_empty() { return Ok(()); }
    let transaction: String = saved.lines().map(|saved| format!("option no-deref\ndelete {saved}\n")).collect();
    with_input(repo, &["update-ref", "--stdin"], transaction.as_bytes())?;
    Ok(())
}

pub(super) struct PreviewDir(pub(super) PathBuf);

impl PreviewDir {
    pub(super) fn create() -> Result<Self> {
        Self::create_in(&env::temp_dir())
    }

    pub(super) fn create_in(parent: &Path) -> Result<Self> {
        static NEXT: AtomicU64 = AtomicU64::new(0);
        let time = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH)
            .map_err(|e| e.to_string())?.as_nanos();
        let path = parent.join(format!("branchwork-scratch-{}-{time}-{}",
            std::process::id(), NEXT.fetch_add(1, Ordering::Relaxed)));
        create_private_dir(&path).map_err(|e| e.to_string())?;
        Ok(Self(path))
    }

    pub(super) fn preserve(mut self) -> PathBuf {
        std::mem::take(&mut self.0)
    }
}

impl Drop for PreviewDir {
    fn drop(&mut self) {
        if !self.0.as_os_str().is_empty() { let _ = fs::remove_dir_all(&self.0); }
    }
}

struct AutosquashPlan {
    scratch: PreviewDir,
    token: String,
    rows: Vec<String>,
}

fn rebase_command(repo: &Path, range: &Range, autosquash: bool) -> Command {
    let mut git = cmd(repo);
    git.args(REBASE_CONFIG).args(REBASE_ARGS)
        .arg(if autosquash { "--autosquash" } else { "--no-autosquash" });
    match &range.parent {
        Some(parent) => git.arg(parent),
        None => git.arg("--root"),
    };
    git
}

fn validate_rebase_checkout(repo: &Path, range: &Range, action: &str) -> Result<()> {
    guard_checkout(repo, range, action)?;
    if run(repo, &["rev-parse", "--is-shallow-repository"])?.trim() == "true" {
        return Err(format!("{action} requires a complete history. Fetch the rest of this branch first."));
    }
    let replace_refs = env::var("GIT_REPLACE_REF_BASE").unwrap_or_else(|_| "refs/replace/".to_owned());
    if !run(repo, &["for-each-ref", "--count=1", "--format=%(refname)", "--", &replace_refs])?.is_empty() {
        return Err(format!("{action} is unavailable with replacement commits."));
    }
    let grafts = run(repo, &["rev-parse", "--path-format=absolute", "--git-path", "info/grafts"])?;
    if Path::new(grafts.trim_end_matches('\n')).exists() {
        return Err(format!("{action} is unavailable with grafted history."));
    }
    Ok(())
}

fn preview_autosquash(repo: &Path, range: &Range) -> Result<AutosquashPlan> {
    validate_rebase_checkout(repo, range, "Autosquash")?;
    let scratch = PreviewDir::create()?;
    let preview = &scratch.0;
    let git_path = |name: &str| -> Result<PathBuf> {
        Ok(PathBuf::from(run(repo, &["rev-parse", "--path-format=absolute", "--git-path", name])?
            .trim_end_matches('\n')))
    };
    let object_path = git_path("objects")?;
    let object_directory = object_path.to_str().ok_or("Autosquash requires a UTF-8 object directory.")?;
    // Git accepts C-quoted paths in alternates, including paths containing separators.
    let alternate = format!("\"{}\"\n", object_directory.replace('\\', "\\\\").replace('"', "\\\"")
        .replace('\n', "\\n").replace('\r', "\\r"));
    let object_format = run(repo, &["rev-parse", "--show-object-format"])?;
    let isolated = |mut git: Command| {
        git.env("GIT_CONFIG_NOSYSTEM", "1").env("GIT_CONFIG_GLOBAL", preview.join("no-global-config"))
            .env_remove("GIT_CONFIG_COUNT").env_remove("GIT_CONFIG_PARAMETERS")
            .env_remove("GIT_CONFIG_SYSTEM").env_remove("GIT_CONFIG").env_remove("GIT_ATTR_SOURCE");
        git
    };
    checked(isolated(cmd(preview)).args(["init", "--quiet", "--template=",
        &format!("--object-format={}", object_format.trim())]).output().map_err(|e| e.to_string())?)?;
    fs::write(preview.join(".git/objects/info/alternates"), alternate).map_err(|e| e.to_string())?;
    let preview_git = |args: &[&str]| {
        checked(isolated(cmd(preview)).args(args).output().map_err(|e| e.to_string())?)
    };
    preview_git(&["update-ref", "--no-deref", "HEAD", &range.head])?;
    preview_git(&["read-tree", &range.head])?;
    // A synthetic clean index lets Git build its todo without checking out any files.
    let files = preview_git(&["ls-files", "-z"])?;
    if !files.is_empty() {
        let mut child = isolated(cmd(preview)).args(["update-index", "--skip-worktree", "-z", "--stdin"])
            .stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped()).spawn()
            .map_err(|e| e.to_string())?;
        let written = child.stdin.take().unwrap().write_all(files.as_bytes());
        checked(child.wait_with_output().map_err(|e| e.to_string())?)?;
        written.map_err(|e| e.to_string())?;
    }
    let captured = preview.join("generated-todo");
    let out = isolated(rebase_command(preview, range, true))
        .env("GIT_AUTHOR_NAME", "Branchwork").env("GIT_AUTHOR_EMAIL", "preview@branchwork.invalid")
        .env("GIT_COMMITTER_NAME", "Branchwork").env("GIT_COMMITTER_EMAIL", "preview@branchwork.invalid")
        .env("GIT_SEQUENCE_EDITOR", r#"cat "$1" > "$BRANCHWORK_TODO" && false"#)
        .env("BRANCHWORK_TODO", &captured).output().map_err(|e| e.to_string())?;
    let generated = match fs::read_to_string(captured) {
        Ok(todo) if !out.status.success() => todo,
        _ => {
            let error = String::from_utf8_lossy(&out.stderr);
            return Err(format!("Git could not prepare an autosquash plan. {}", error.trim()));
        }
    };

    let span = match &range.parent {
        Some(parent) => format!("{parent}..{}", range.head),
        None => range.head.clone(),
    };
    let subjects = preview_git(&["log", "--no-notes", "--no-show-signature", "--first-parent",
        "--format=%H%x00%s", &span])?;
    let subjects: HashMap<_, _> = subjects.lines().filter_map(|line| line.split_once('\0')).collect();
    let mut remaining: std::collections::HashSet<_> = range.commits.iter().map(String::as_str).collect();
    let mut rows = Vec::new();
    let mut todo = String::new();
    let mut target = None;
    let mut has_fixups = false;
    for line in generated.lines() {
        if line.is_empty() || line.starts_with('#') { continue; }
        let mut fields = line.split_ascii_whitespace();
        let action = fields.next().ok_or("Git returned a blank autosquash instruction.")?;
        if !matches!(action, "pick" | "fixup" | "squash") {
            return Err(format!("Git's autosquash plan contains an unsupported action ({action})."));
        }
        let mut id = fields.next().ok_or("Git returned an incomplete autosquash plan.")?;
        let mut option = "";
        if action == "fixup" && matches!(id, "-C" | "-c") {
            option = id;
            id = fields.next().ok_or("Git returned an incomplete amend instruction.")?;
        }
        if !remaining.remove(id) {
            return Err("Git's autosquash plan does not match the selected commits.".into());
        }
        let subject = subjects.get(id).ok_or("Git did not return the commit subject.")?;
        let row_target = if action == "pick" {
            if ["fixup!", "squash!", "amend!"].iter().any(|prefix| {
                subject.strip_prefix(prefix).is_some_and(|suffix| suffix.is_empty() || suffix.starts_with(' '))
            }) {
                return Err(format!("Git could not match {subject} to an earlier commit in this range."));
            }
            target = Some(id);
            "null".to_owned()
        } else {
            has_fixups = true;
            json(target.ok_or("Git returned a fixup without a target.")?)
        };
        rows.push(format!("{{\"id\":{},\"subject\":{},\"action\":{},\"target\":{}}}",
            json(id), json(subject), json(if option.is_empty() { action } else { "amend" }), row_target));
        if option.is_empty() {
            todo.push_str(&format!("{action} {id}\n"));
        } else {
            todo.push_str(&format!("{action} {option} {id}\n"));
        }
    }
    if !remaining.is_empty() { return Err("Git's autosquash plan omitted selected commits.".into()); }
    if !has_fixups { return Err("There are no matching fixup, squash, or amend commits in this range.".into()); }
    let snapshot = format!("autosquash\0{}\0{}\0{}\0{todo}", range.head, range.branch,
        range.parent.as_deref().unwrap_or_default());
    let token = with_input(repo, &["hash-object", "--stdin"], snapshot.as_bytes())?.trim().to_owned();
    fs::write(preview.join("reviewed-todo"), todo).map_err(|e| e.to_string())?;
    Ok(AutosquashPlan { scratch, token, rows })
}

fn apply_reviewed_rebase(repo: &Path, range: &Range, todo: &Path, autosquash: bool, messages: &[String]) -> Result<Response> {
    let backup = backup_ref(&range.head);
    let mut transaction = format!("update {backup} {}\nverify {} {}\n", range.head, range.branch, range.head);
    for oid in messages {
        transaction.push_str(&format!("option no-deref\ncreate {SEQUENCE_MESSAGE_REFS}{oid} {oid}\n"));
    }
    with_input(repo, &["update-ref", "--stdin"], transaction.as_bytes())?;
    let out = rebase_command(repo, range, autosquash)
        .env("GIT_SEQUENCE_EDITOR", concat!(
            r#"test "$(git rev-parse --verify HEAD)" = "$BRANCHWORK_HEAD" && "#,
            r#"test "$(git symbolic-ref --quiet HEAD)" = "$BRANCHWORK_BRANCH" && "#,
            r#"cat "$BRANCHWORK_TODO" > "$1" && :"#,
        ))
        .env("BRANCHWORK_HEAD", &range.head).env("BRANCHWORK_BRANCH", &range.branch)
        .env("BRANCHWORK_TODO", todo)
        .env("GIT_EDITOR", "true")
        .output().map_err(|e| e.to_string());
    if !messages.is_empty() && actions::operation(repo).is_ok_and(|op| op.is_empty()) {
        let _ = discard_sequence_messages(repo);
    }
    let out = out?;
    let paused = !out.status.success() && actions::operation(repo)? == "rebase";
    if !paused {
        checked(out)?;
    }
    Ok(answer(JSON, format!("{{\"backup\":{},\"head\":{},\"paused\":{paused}}}",
        json(&backup), json(&revision(repo, "HEAD")?))))
}

fn sequence_rows(repo: &Path, range: &Range) -> Result<String> {
    let span = match &range.parent {
        Some(parent) => format!("{parent}..{}", range.head),
        None => range.head.clone(),
    };
    let subjects = run(repo, &["log", "--no-notes", "--no-show-signature", "--first-parent",
        "--format=%H%x00%s", &span])?;
    let subjects: HashMap<_, _> = subjects.lines().filter_map(|row| row.split_once('\0')).collect();
    range.commits.iter().map(|id| {
        let subject = subjects.get(id.as_str()).ok_or("Git did not return the commit subject.")?;
        Ok(format!("{{\"id\":{},\"subject\":{},\"action\":\"pick\"}}", json(id), json(subject)))
    }).collect::<Result<Vec<_>>>().map(|rows| rows.join(","))
}

struct SequenceStep<'a> {
    action: &'a str,
    id: &'a str,
    message: Option<String>,
}

fn reviewed_sequence<'a>(range: &Range, body: &'a [u8]) -> Result<Vec<SequenceStep<'a>>> {
    let input = std::str::from_utf8(body).map_err(|_| "The rebase plan must be UTF-8.")?;
    let mut unlisted: std::collections::HashSet<_> = range.commits.iter().map(String::as_str).collect();
    let mut kept = false;
    let mut changed = false;
    let mut steps = Vec::new();
    for (position, row) in input.lines().enumerate() {
        let (action, rest) = row.split_once(' ').ok_or("Invalid rebase plan row.")?;
        let (id, message) = if action == "reword" {
            let (id, encoded) = rest.split_once(' ').ok_or("Enter a commit message for every reword step.")?;
            let mut message = decode(encoded).map_err(|_| "Use a valid UTF-8 commit message.")?;
            if message.trim().is_empty() || message.contains('\0') {
                return Err("Enter a commit message for every reword step.".into());
            }
            if !message.ends_with('\n') { message.push('\n'); }
            (id, Some(message))
        } else { (rest, None) };
        if !unlisted.remove(id) {
            return Err("Each commit from the reviewed range must appear exactly once.".into());
        }
        match action {
            "pick" | "reword" => kept = true,
            "drop" => {}
            "fixup" | "squash" if kept => {}
            "fixup" | "squash" => return Err("Choose a commit to keep before folding or combining another commit.".into()),
            _ => return Err("Unknown rebase plan action.".into()),
        }
        changed |= action != "pick" || range.commits[position] != id;
        steps.push(SequenceStep { action, id, message });
    }
    if !unlisted.is_empty() {
        return Err("Each commit from the reviewed range must appear exactly once.".into());
    }
    if !kept { return Err("Keep at least one commit in the rebase plan.".into()); }
    if !changed { return Err("Move a commit or choose a different action before applying.".into()); }
    Ok(steps)
}

fn with_sequence_message(repo: &Path, id: &str, message: &str) -> Result<String> {
    let raw = run(repo, &["cat-file", "commit", id])?;
    let (header, _) = rewriteable_commit(&raw)?;
    let committer = run(repo, &["var", "GIT_COMMITTER_IDENT"])?;
    let mut content = String::new();
    for line in header.lines() {
        if line.starts_with("committer ") {
            content.push_str(&format!("committer {}\n", committer.trim_end()));
        } else {
            content.push_str(line);
            content.push('\n');
        }
    }
    content.push('\n');
    content.push_str(message);
    Ok(with_input(repo, &["hash-object", "-t", "commit", "-w", "--stdin"], content.as_bytes())?.trim().to_owned())
}

fn rewriteable_commit(raw: &str) -> Result<(&str, &str)> {
    let (header, message) = raw.split_once("\n\n").ok_or("Invalid commit object.")?;
    if header.lines().any(|line| !["author ", "committer ", "tree ", "parent "].iter().any(|name| line.starts_with(name))) {
        return Err("This range has signed commits or extended metadata. Use Git to rewrite it.".into());
    }
    Ok((header, message))
}

fn apply_sequence(repo: &Path, range: &Range, steps: &[SequenceStep<'_>]) -> Result<Response> {
    discard_sequence_messages(repo)?;
    let scratch = PreviewDir::create()?;
    let path = scratch.0.join("reviewed-todo");
    let mut messages = Vec::new();
    let mut todo = String::new();
    for step in steps {
        if let Some(message) = &step.message {
            let replacement = with_sequence_message(repo, step.id, message)?;
            // An explicit drop satisfies Git's missing-commit check. A pick
            // lets Git handle the replacement normally through conflicts or skip.
            todo.push_str(&format!("drop {}\npick {replacement}\n", step.id));
            if !messages.contains(&replacement) { messages.push(replacement); }
        } else {
            todo.push_str(&format!("{} {}\n", step.action, step.id));
        }
    }
    fs::write(&path, todo).map_err(|e| e.to_string())?;
    apply_reviewed_rebase(repo, range, &path, false, &messages)
}

fn inspect_sequence_selection(repo: &Path, selected: &str) -> Result<Range> {
    let ids: std::collections::HashSet<_> = selected.split(',').collect();
    if ids.len() < 2 || ids.len() > 50 || !ids.iter().all(|id| full_oid(id)) {
        return Err("Select between two and 50 commits in the log.".into());
    }
    let ancestry = run(repo, &["rev-list", "--first-parent", "--max-count=500", "HEAD"])?;
    let earliest = ancestry.lines().filter(|id| ids.contains(id)).last()
        .ok_or("Choose commits on the current branch within the last 500 commits.")?;
    let range = inspect(repo, earliest)?;
    if !ids.iter().all(|id| range.commits.iter().any(|commit| commit == id)) {
        return Err("Choose commits on the current branch within the last 500 commits.".into());
    }
    Ok(range)
}

pub(super) fn handle(repo: &Path, r: &Request) -> Result<Response> {
    if r.method == "GET" && r.query.get("op").is_some_and(|op| op == "backups") {
        if r.query.contains_key("page") { return backup_page(repo, r); }
        let rows = run(repo, &["for-each-ref", "--count=100", "--sort=-committerdate",
            "--format=%(objectname)%00%(subject)", "refs/branchwork/backups/"])?;
        let backups = rows.lines().filter_map(|row| row.split_once('\0'))
            .map(|(id, subject)| format!("{{\"id\":{},\"subject\":{}}}", json(id), json(subject)))
            .collect::<Vec<_>>();
        return Ok(answer(JSON, format!("[{}]", backups.join(","))));
    }
    let selection = r.query.get("commits").filter(|_| r.method == "GET" && r.query.get("op").is_some_and(|op| op == "sequence"));
    let range = match if let Some(selection) = selection {
        inspect_sequence_selection(repo, selection)
    } else { inspect(repo, r.get("ref")?) } {
        Ok(range) => range,
        Err(reason) if r.method == "GET" => return Ok(answer(JSON, format!("{{\"eligible\":false,\"reason\":{}}}", json(&reason)))),
        Err(reason) => return Err(reason),
    };
    if r.query.get("op").is_some_and(|op| op == "autosquash") {
        if r.method == "GET" {
            return Ok(answer(JSON, match preview_autosquash(repo, &range) {
                Ok(plan) => format!("{{\"eligible\":true,\"head\":{},\"branch\":{},\"token\":{},\"rows\":[{}]}}",
                    json(&range.head), json(&range.branch), json(&plan.token), plan.rows.join(",")),
                Err(reason) => format!("{{\"eligible\":false,\"reason\":{}}}", json(&reason)),
            }));
        }
        if !r.body.is_empty() { return Err("Autosquash does not take a request body.".into()); }
        if r.get("head")? != range.head || r.get("branch")? != range.branch {
            return Err(STALE_AUTOSQUASH.into());
        }
        let plan = preview_autosquash(repo, &range)?;
        if r.get("token")? != plan.token { return Err(STALE_AUTOSQUASH.into()); }
        return apply_reviewed_rebase(repo, &range, &plan.scratch.0.join("reviewed-todo"), true, &[]);
    }
    if r.query.get("op").is_some_and(|op| op == "sequence") {
        let eligible = || validate_rebase_checkout(repo, &range, "Interactive rebase");
        if r.method == "GET" {
            return Ok(answer(JSON, match eligible().and_then(|_| sequence_rows(repo, &range)) {
                Ok(rows) => format!("{{\"eligible\":true,\"head\":{},\"branch\":{},\"previous\":{},\"rows\":[{rows}]}}",
                    json(&range.head), json(&range.branch), range.parent.as_deref().map_or("null".into(), json)),
                Err(reason) => format!("{{\"eligible\":false,\"reason\":{}}}", json(&reason)),
            }));
        }
        if r.get("head")? != range.head || r.get("branch")? != range.branch {
            return Err("The checked-out branch changed. Reopen the rebase plan.".into());
        }
        let steps = reviewed_sequence(&range, &r.body)?;
        eligible()?;
        return apply_sequence(repo, &range, &steps);
    }
    if r.method == "GET" {
        let rows = if r.query.get("op").is_some_and(|op| op == "squash") {
            format!(",\"rows\":[{}]", sequence_rows(repo, &range)?)
        } else { String::new() };
        return Ok(answer(JSON, format!("{{\"eligible\":true,\"head\":{},\"branch\":{},\"count\":{},\"canDrop\":{},\"message\":{}{rows}}}",
            json(&range.head), json(&range.branch), range.commits.len(), range.parent.is_some(), json(range.message.trim_end_matches('\n')))));
    }
    if r.get("head")? != range.head || r.query.get("branch").is_some_and(|b| b != &range.branch) {
        return Err("The checked-out branch or its tip changed. Review the rewrite again.".into());
    }
    let op = r.get("op")?;
    let selected = range.commits[0].as_str();
    let backup = backup_ref(&range.head);
    let backup_line = format!("update {backup} {}\n", range.head);
    match op {
        "reword" | "squash" => {
            let message = std::str::from_utf8(&r.body).map_err(|_| "Use a UTF-8 commit message.")?;
            if message.trim().is_empty() || message.contains('\0') { return Err("Enter a commit message.".into()); }
            // Rebuilding an unchanged message can still replace every descendant's ID.
            if op == "reword" && message.trim_end_matches(['\r', '\n']).replace("\r\n", "\n")
                == range.message.trim_end_matches(['\r', '\n']).replace("\r\n", "\n") {
                return Err("Change the commit message before rewriting history.".into());
            }
            if op == "squash" && range.commits.len() < 2 { return Err("Choose at least two commits to squash.".into()); }
            let (new, replacement) = rebuild(repo, &range, op == "squash", message)?;
            let transaction = format!("{backup_line}update {} {new} {}\n", range.branch, range.head);
            with_input(repo, &["update-ref", "-m", &format!("Branchwork: {op} {selected}"), "--stdin"], transaction.as_bytes())?;
            return Ok(answer(JSON, format!("{{\"backup\":{},\"head\":{},\"replacement\":{}}}",
                json(&backup), json(&new), json(&replacement))));
        }
        "drop" => {
            let onto = range.parent.as_deref().ok_or("The initial commit cannot be dropped here.")?;
            guard_checkout(repo, &range, "Dropping commits")?;
            let transaction = format!("{backup_line}verify {} {}\n", range.branch, range.head);
            with_input(repo, &["update-ref", "--stdin"], transaction.as_bytes())?;
            // Git retains standard rebase state on a conflict, allowing Continue or Abort.
            run(repo, &["-c", "rebase.autoSquash=false", "-c", "rebase.updateRefs=false",
                "-c", "rebase.autoStash=false", "-c", "rebase.stat=false",
                "rebase", "--merge", "--no-autostash", "--no-fork-point", "--reapply-cherry-picks",
                "--empty=keep", "--onto", onto, selected])?;
        }
        _ => return Err("Unknown rewrite action.".into()),
    }
    Ok(answer(JSON, format!("{{\"backup\":{},\"head\":{}}}", json(&backup), json(&revision(repo, "HEAD")?))))
}

fn backup_page(repo: &Path, request: &Request) -> Result<Response> {
    const PAGE_SIZE: usize = 30;
    let requested = request.get("page")?.parse::<usize>().map_err(|_| "Invalid backup page.")?;
    let query = request.query.get("q").map_or("", String::as_str).trim().to_lowercase();
    read_git_stream(cmd(repo).args(["for-each-ref", "--sort=refname", "--sort=-committerdate",
        "--format=%(objectname)%00%(subject)", "refs/branchwork/backups/"]), None, |stdout| {
        use std::io::BufRead;
        let mut rows = Vec::new();
        let mut total = 0;
        for line in stdout.lines() {
            let line = line.map_err(|error| error.to_string())?;
            let Some((id, subject)) = line.split_once('\0') else { continue; };
            if !id.contains(&query) && !subject.to_lowercase().contains(&query) { continue; }
            // Retain the last page up to the requested one. If refs disappeared,
            // this returns the last available page without a second Git scan.
            if total / PAGE_SIZE <= requested {
                if total % PAGE_SIZE == 0 { rows.clear(); }
                rows.push(format!("{{\"id\":{},\"subject\":{}}}", json(id), json(subject)));
            }
            total += 1;
        }
        let pages = usize::max(total.div_ceil(PAGE_SIZE), 1);
        let page = requested.min(pages - 1);
        let start = page * PAGE_SIZE;
        let end = start + rows.len();
        Ok((answer(JSON, format!("{{\"backups\":[{}],\"total\":{total},\"page\":{page},\"pages\":{pages},\"start\":{start},\"end\":{end}}}", rows.join(","))), false))
    })
}
