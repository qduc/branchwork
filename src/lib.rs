mod index_ops;
mod stashes;
mod rewrite;
mod integration_paths;
mod network;
mod inspect;
mod actions;
mod merge;
mod clone_repo;
mod worktrees;
mod workspace;
mod history;
mod read_jobs;
mod compare;
mod patch_preview;
mod patch_pages;
mod file_patch;
mod reset;
mod pick_branch;
mod tags;

include!(concat!(env!("OUT_DIR"), "/frontend_assets.rs"));

use std::{
    collections::{HashMap, HashSet},
    env, fs,
    io::{self, BufRead, BufReader, Read, Write},
    net::{IpAddr, SocketAddr, TcpListener, TcpStream},
    path::{Component, Path, PathBuf},
    process::{Child, Command, Output, Stdio},
    sync::{Arc, Mutex},
    thread,
    time::Duration,
};

type Result<T> = std::result::Result<T, String>;
const LIMIT: usize = 16 * 1024 * 1024;

fn json(s: &str) -> String {
    let mut out = String::from("\"");
    for c in s.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if c < ' ' => out.push_str(&format!("\\u{:04x}", c as u32)),
            c => out.push(c),
        }
    }
    out.push('"');
    out
}
fn strings(items: &[String]) -> String {
    format!("[{}]", items.iter().map(|s| json(s)).collect::<Vec<_>>().join(","))
}
fn cmd(repo: &Path) -> Command {
    let mut git = Command::new("git");
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        git.creation_flags(CREATE_NO_WINDOW);
    }
    git.current_dir(repo)
        .env("GIT_OPTIONAL_LOCKS", "0")
        .args([
            "--no-pager", "--literal-pathspecs",
            "-c", "color.ui=false", "-c", "diff.autoRefreshIndex=false",
        ]);
    for variable in ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_COMMON_DIR",
        "GIT_NAMESPACE", "GIT_OBJECT_DIRECTORY", "GIT_ALTERNATE_OBJECT_DIRECTORIES",
        "GIT_PREFIX", "GIT_QUARANTINE_PATH"] {
        git.env_remove(variable);
    }
    git
}
fn checked(out: Output) -> Result<String> {
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_owned());
    }
    String::from_utf8(out.stdout).map_err(|_| "This view requires UTF-8 text.".into())
}
fn run(repo: &Path, args: &[&str]) -> Result<String> {
    checked(cmd(repo).args(args).output().map_err(|e| e.to_string())?)
}

#[derive(Default)]
struct GitRead(Mutex<GitReadState>);

#[derive(Default)]
struct GitReadState {
    cancelled: Option<&'static str>,
    child: Option<Child>,
}

impl GitRead {
    fn cancel(&self, message: &'static str) {
        let mut state = self.0.lock().unwrap_or_else(|error| error.into_inner());
        state.cancelled = Some(message);
        if let Some(child) = state.child.as_mut() { let _ = child.kill(); }
    }

    fn check(&self) -> Result<()> {
        if let Some(message) = self.0.lock().unwrap_or_else(|error| error.into_inner()).cancelled {
            return Err(message.into());
        }
        Ok(())
    }
}

fn read_git_stream<T>(
    git: &mut Command,
    allowed_exit: Option<i32>,
    read: impl FnOnce(BufReader<std::process::ChildStdout>) -> Result<(T, bool)>,
) -> Result<T> {
    read_cancellable_git_stream(git, allowed_exit, &GitRead::default(), read)
}

fn read_cancellable_git_stream<T>(
    git: &mut Command,
    allowed_exit: Option<i32>,
    task: &GitRead,
    read: impl FnOnce(BufReader<std::process::ChildStdout>) -> Result<(T, bool)>,
) -> Result<T> {
    let (stdout, mut stderr) = {
        let mut state = task.0.lock().unwrap_or_else(|error| error.into_inner());
        if let Some(message) = state.cancelled { return Err(message.into()); }
        let mut child = git.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped())
            .spawn().map_err(|error| error.to_string())?;
        let pipes = (child.stdout.take().unwrap(), child.stderr.take().unwrap());
        state.child = Some(child);
        pipes
    };
    let diagnostics = thread::spawn(move || {
        let mut bytes = Vec::new();
        stderr.read_to_end(&mut bytes).map(|_| bytes)
    });
    let result = read(BufReader::new(stdout));
    let stopped = result.as_ref().is_ok_and(|(_, stopped)| *stopped);
    let mut child = task.0.lock().unwrap_or_else(|error| error.into_inner()).child.take().unwrap();
    if stopped || result.is_err() { let _ = child.kill(); }
    let status = child.wait().map_err(|error| error.to_string());
    let errors = diagnostics.join().map_err(|_| "Could not read Git diagnostics.")?
        .map_err(|error| error.to_string())?;
    task.check()?;
    let (value, _) = result?;
    let status = status?;
    if !stopped && !status.success() && !allowed_exit.is_some_and(|code| status.code() == Some(code)) {
        let message = String::from_utf8_lossy(&errors).trim().to_owned();
        return Err(if message.is_empty() { format!("Git exited with {status}.") } else { message });
    }
    Ok(value)
}
fn with_input(repo: &Path, args: &[&str], input: &[u8]) -> Result<String> {
    checked(output_with_input(cmd(repo).args(args), input)?)
}
fn output_with_input(command: &mut Command, input: &[u8]) -> Result<Output> {
    let mut child = command.stdin(Stdio::piped()).stdout(Stdio::piped())
        .stderr(Stdio::piped()).spawn().map_err(|e| e.to_string())?;
    let written = child.stdin.take().unwrap().write_all(input);
    let result = child.wait_with_output().map_err(|e| e.to_string())?;
    if result.status.success() { written.map_err(|e| e.to_string())?; }
    Ok(result)
}
fn nul_list(data: &str) -> Vec<String> {
    data.split_terminator('\0').map(str::to_owned).collect()
}
fn branches(repo: &Path) -> Result<Vec<String>> {
    Ok(run(repo, &["for-each-ref", "--format=%(refname:short)", "refs/heads", "refs/remotes"])?
        .lines().map(str::to_owned).collect())
}
fn full_oid(s: &str) -> bool {
    matches!(s.len(), 40 | 64) && s.bytes().all(|x| x.is_ascii_hexdigit())
}

fn revision(repo: &Path, name: &str) -> Result<String> {
    let reference = if name == "HEAD" || full_oid(name) {
        name.to_owned()
    } else {
        let mut args = vec!["for-each-ref", "--format=%(refname:short)%00%(refname)", "--"];
        if name.starts_with("refs/heads/") || name.starts_with("refs/remotes/") {
            args.push(name);
        } else {
            args.extend(["refs/heads", "refs/remotes"]);
        }
        let refs = run(repo, &args)?;
        refs.lines()
            .filter_map(|line| line.split_once('\0'))
            .find(|(short, full)| name == *short || name == *full)
            .map(|(_, full)| full.to_owned())
            .ok_or_else(|| format!("Unknown branch or commit: {name}"))?
    };
    let expression = format!("{reference}^{{commit}}");
    Ok(run(repo, &["rev-parse", "--verify", "--end-of-options", &expression])?.trim().to_owned())
}

fn valid_date(date: &str) -> bool {
    let bytes = date.as_bytes();
    if bytes.len() != 10 || bytes[4] != b'-' || bytes[7] != b'-' ||
        !bytes.iter().enumerate().all(|(i, c)| i == 4 || i == 7 || c.is_ascii_digit()) {
        return false;
    }
    let year: u32 = date[..4].parse().unwrap();
    let month: u32 = date[5..7].parse().unwrap();
    let day: u32 = date[8..].parse().unwrap();
    let leap = year % 4 == 0 && (year % 100 != 0 || year % 400 == 0);
    let days = match month {
        2 if leap => 29,
        2 => 28,
        4 | 6 | 9 | 11 => 30,
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        _ => 0,
    };
    year > 0 && day > 0 && day <= days
}

fn history(repo: &Path, r: &Request, workspace: &workspace::Workspace) -> Result<String> {
    let param = |key| r.query.get(key).map(String::as_str).unwrap_or("");
    let paged = param("paged") == "1";
    let job = if paged { workspace.history_jobs.for_request(repo, r)? } else { None };
    let locate = param("locate");
    let empty = || Ok(if !paged { "[]" } else if locate.is_empty() && param("page").is_empty() {
        "{\"rows\":[],\"nextCursor\":null}"
    } else { "{\"found\":false}" }.into());
    let mut args = Vec::new();
    let author = format!("--author={}", param("author"));
    if !param("author").is_empty() {
        if param("author").contains(['\n', '\r', '\0']) { return empty(); }
        args.extend(["--fixed-strings", "--regexp-ignore-case", &author]);
    }
    let since = param("since");
    let until = param("until");
    if [since, until].iter().any(|s| !s.is_empty() && !valid_date(s)) {
        return Err("Enter a valid date in YYYY-MM-DD format.".into());
    }
    if !since.is_empty() && !until.is_empty() && since > until {
        return Err("The start date must be on or before the end date.".into());
    }
    let lower = format!("--since-as-filter={since}T00:00:00Z");
    let upper = format!("--until={until}T23:59:59Z");
    if !since.is_empty() && since >= "1970-01-01" { args.push(&lower); }
    if !until.is_empty() {
        if until < "1970-01-01" { return empty(); }
        args.push(&upper);
    }
    match param("merges") {
        "" => (),
        "only" => args.push("--merges"),
        "exclude" => args.push("--no-merges"),
        _ => return Err("Invalid merge filter.".into()),
    }
    match param("firstParent") {
        "" => (),
        "1" => args.push("--first-parent"),
        _ => return Err("Invalid first-parent filter.".into()),
    }
    let branch = param("branch");
    let selected;
    let pending_messages = format!("--exclude={}*", rewrite::SEQUENCE_MESSAGE_REFS);
    if branch.is_empty() || branch == "--all" {
        args.extend(["--exclude=refs/stash", "--exclude=refs/branchwork/backups/*", &pending_messages, "--all"]);
        if run(repo, &["rev-parse", "--verify", "HEAD"]).is_ok() { args.push("HEAD"); }
    } else {
        selected = revision(repo, branch)?;
        args.push(&selected);
    }
    args.push("--");
    if !param("path").is_empty() { args.push(safe_file(param("path"))?); }
    if paged {
        return history::page(repo, &args, r, &workspace.history_cache, job.as_ref().map(read_jobs::Job::process));
    }
    let mut legacy = vec!["log", "--topo-order", "-z", "--decorate=short", history::FORMAT, "-n", "500"];
    legacy.extend(args);
    let data = run(repo, &legacy)?;
    let fields: Vec<_> = data.split_terminator('\0').collect();
    let rows: Vec<_> = fields.chunks_exact(6).map(history::row_json).collect();
    Ok(format!("[{}]", rows.join(",")))
}
fn commit_parents(repo: &Path, id: &str) -> Result<Vec<String>> {
    if !full_oid(id) {
        return Err("Invalid commit ID.".into());
    }
    let lineage = run(repo, &["rev-list", "--parents", "-n", "1", id, "--"])?;
    let mut commits = lineage.split_whitespace();
    commits.next().ok_or("Unknown commit.")?;
    Ok(commits.map(str::to_owned).collect())
}
fn empty_tree(repo: &Path) -> Result<String> {
    Ok(with_input(repo, &["hash-object", "-t", "tree", "--stdin"], b"")?.trim().to_owned())
}
fn comparison(repo: &Path, id: &str, parent: Option<&str>) -> Result<String> {
    let parents = commit_parents(repo, id)?;
    if let Some(parent) = parent {
        return parents.into_iter().find(|oid| oid.eq_ignore_ascii_case(parent))
            .ok_or_else(|| "Choose an actual parent of this commit.".into());
    }
    parents.into_iter().next().map_or_else(
        || empty_tree(repo),
        Ok,
    )
}
fn create_private_dir(path: &Path) -> std::io::Result<()> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        fs::DirBuilder::new().mode(0o700).create(path)
    }
    #[cfg(not(unix))]
    fs::create_dir(path)
}
fn safe_file(name: &str) -> Result<&str> {
    if name.is_empty() || name.contains('\0') ||
        !Path::new(name).components().all(|c| matches!(c, Component::Normal(p) if !p.eq_ignore_ascii_case(".git"))) {
        return Err("Invalid repository-relative filename.".into());
    }
    Ok(name)
}
fn diff_args() -> Vec<&'static str> {
    vec!["diff", "--no-ext-diff", "--no-textconv", "--no-renames", "--src-prefix=a/", "--dst-prefix=b/",
        "--no-color", "--submodule=short", "--unified=3"]
}
fn exact_file_pathspecs(path: &str) -> [String; 2] {
    // A literal path can match descendants when a file becomes a directory.
    // Excluding "path/" also excludes a submodule at path, so match only
    // descendants and keep any glob characters in the filename literal.
    let mut escaped = String::with_capacity(path.len());
    for c in path.chars() {
        if matches!(c, '\\' | '*' | '?' | '[' | ']') { escaped.push('\\'); }
        escaped.push(c);
    }
    [format!(":(top,literal){path}"), format!(":(top,exclude,glob){escaped}/**")]
}
fn use_file_pathspecs<'a>(args: &mut Vec<&'a str>, pathspecs: &'a [String]) {
    args.insert(0, "--no-literal-pathspecs");
    args.extend(pathspecs.iter().map(String::as_str));
}

/// Count distinct changed paths in porcelain order. Git emits tracked records
/// first and can emit a second, untracked record for a staged deletion.
#[derive(Default)]
struct ChangedPathCount {
    total: usize,
    staged_deletions: HashSet<Vec<u8>>,
}

impl ChangedPathCount {
    fn tracked(&mut self, staged_deletion: Option<&[u8]>) {
        self.total += 1;
        if let Some(path) = staged_deletion {
            self.staged_deletions.insert(path.to_vec());
        }
    }

    fn untracked(&mut self, path: &[u8]) {
        self.total += usize::from(!self.staged_deletions.remove(path));
    }
}

#[derive(Default)]
struct Status {
    staged: Vec<String>,
    unstaged: Vec<String>,
    // One porcelain status code per path, in the same order as each area.
    staged_codes: String,
    unstaged_codes: String,
    new: Vec<String>,
    staged_count: usize,
    unmerged: bool,
    changed_count: usize,
    tracked_changes: bool,
}
fn status(repo: &Path) -> Result<Status> {
    status_for(repo, None)
}
fn status_for(repo: &Path, file: Option<&str>) -> Result<Status> {
    read_status(repo, file, false)
}
fn read_status(repo: &Path, file: Option<&str>, ignore_dirty_submodules: bool) -> Result<Status> {
    read_status_command(cmd(repo), file, ignore_dirty_submodules)
}
fn read_status_command(command: Command, file: Option<&str>, ignore_dirty_submodules: bool) -> Result<Status> {
    scan_status(command, file, ignore_dirty_submodules, true)
}
// Unmerged XY codes describe the two sides of a conflict, not a
// resolution in the index. Keep the toolbar and merge review in sync.
fn staged_change(index: u8, worktree: u8) -> bool {
    !matches!((index, worktree),
        (b' ' | b'?' | b'U', _) | (_, b'U') | (b'A', b'A') | (b'D', b'D'))
}
fn scan_status(
    mut command: Command, file: Option<&str>, ignore_dirty_submodules: bool, include_paths: bool,
) -> Result<Status> {
    command.env("GIT_OPTIONAL_LOCKS", "0")
        .args(["status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=all"]);
    if ignore_dirty_submodules { command.arg("--ignore-submodules=dirty"); }
    if let Some(file) = file { command.args(["--", file]); }
    read_git_stream(&mut command, None, |mut stdout| {
        let mut status = Status::default();
        let mut changed = ChangedPathCount::default();
        let mut record = Vec::new();
        loop {
            record.clear();
            if stdout.read_until(0, &mut record).map_err(|error| error.to_string())? == 0 { break; }
            if record.pop() != Some(0) { return Err("Incomplete Git status output.".into()); }
            let [index, worktree, b' ', path @ ..] = record.as_slice() else {
                return Err("Invalid Git status entry.".into());
            };
            let new = *index == b'?';
            let staged = !new && *index != b' ';
            let unstaged = *worktree != b' ';
            if new {
                changed.untracked(path);
            } else {
                changed.tracked((*index == b'D').then_some(path));
            }
            if staged_change(*index, *worktree) {
                status.staged_count += 1;
            } else if staged {
                status.unmerged = true;
            }
            status.tracked_changes |= !new && (staged || unstaged);
            if include_paths {
                let path = std::str::from_utf8(path).map_err(|_| "This view requires UTF-8 text.")?;
                if new { status.new.push(path.to_owned()); }
                if staged {
                    status.staged.push(path.to_owned());
                    status.staged_codes.push(char::from(*index));
                }
                if unstaged {
                    status.unstaged.push(path.to_owned());
                    status.unstaged_codes.push(char::from(*worktree));
                }
            }
        }
        status.changed_count = changed.total;
        Ok((status, false))
    })
}
fn tree(repo: &Path) -> Result<String> {
    Ok(run(repo, &["write-tree"])?.trim().to_owned())
}

fn copy_index(source: &Path, destination: &Path) -> io::Result<()> {
    let metadata = match fs::symlink_metadata(source) {
        // A new checkout may not have an index yet. Git expects an absent file, not an empty one.
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(()),
        Err(e) => return Err(e),
        Ok(meta) if meta.is_symlink() => fs::metadata(source)?,
        Ok(meta) => meta,
    };
    if !metadata.is_file() {
        return Err(io::Error::other("Expected a regular Git index file."));
    }
    let mut index = fs::File::open(source)?;
    let mut copy = fs::File::create_new(destination)?;
    io::copy(&mut index, &mut copy)?;
    // Git detects same-size edits made in the index's timestamp window using this mtime.
    copy.set_modified(index.metadata()?.modified()?)
}

// Even with optional locks disabled, write-tree locks its index to cache the result.
// Both reads must see the same staging, including when another program runs git add.
fn status_snapshot(repo: &Path) -> Result<(Status, String)> {
    // --path-format=absolute resolves the final symlink, hiding a dangling index link.
    let path = run(repo, &["rev-parse", "--git-path", "index"])?;
    let source = repo.join(path.trim_end_matches('\n'));
    let temp = std::path::absolute(env::temp_dir()).map_err(|e| e.to_string())?;
    // Don't report our own snapshot as an untracked file when TMPDIR is in this checkout.
    // Use canonical paths only for the comparison: Git needs ordinary Windows paths.
    let parent = if temp.canonicalize().map_err(|e| e.to_string())?.starts_with(repo) {
        source.parent().ok_or("Missing Git index directory.")?
    } else { &temp };
    let scratch = rewrite::PreviewDir::create_in(parent)?;
    let index = scratch.0.join("index");
    copy_index(&source, &index).map_err(|e| format!("Could not copy the Git index for review: {e}"))?;
    // Keep any cache update local to the copy and don't fire a post-index-change hook.
    let mut hooks = std::ffi::OsString::from("core.hooksPath=");
    hooks.push(&scratch.0);
    let snapshot = || {
        let mut git = cmd(repo);
        git.env("GIT_INDEX_FILE", &index)
            .args(["-c", "core.splitIndex=false", "-c"]).arg(&hooks);
        git
    };
    let status = read_status_command(snapshot(), None, false)?;
    // Conflicts still need to be inspectable, but have no committable tree.
    let staged = if status.unmerged { String::new() } else {
        checked(snapshot().arg("write-tree").output().map_err(|e| e.to_string())?)?.trim().to_owned()
    };
    Ok((status, staged))
}

#[derive(PartialEq, Eq)]
struct CommitCheckout {
    reference: String,
    head: String,
}

fn commit_checkout(repo: &Path) -> Result<CommitCheckout> {
    let head = actions::head(repo)?;
    let output = cmd(repo).args(["symbolic-ref", "--quiet", "HEAD"]).output()
        .map_err(|error| error.to_string())?;
    let reference = if output.status.code() == Some(1) {
        String::new()
    } else {
        checked(output)?.trim_end_matches('\n').to_owned()
    };
    Ok(CommitCheckout { reference, head })
}

fn reviewed_commit_checkout(repo: &Path, request: &Request) -> Result<CommitCheckout> {
    let reviewed = CommitCheckout {
        reference: request.get("currentRef")?.to_owned(),
        head: request.get("head")?.to_owned(),
    };
    if tree(repo)? != request.get("tree")? {
        return Err("Staged files changed. Review them before committing.".into());
    }
    if commit_checkout(repo)? != reviewed {
        return Err("The branch or HEAD changed. Refresh and review the staged changes before committing.".into());
    }
    Ok(reviewed)
}

fn amend_paths(repo: &Path, head: &str) -> Result<Vec<String>> {
    actions::require_idle(repo)?;
    if head.is_empty() { return Err("Create the first commit before amending.".into()); }
    rewrite::require_unshared(repo, head)?;
    Ok(nul_list(&run(repo, &["diff", "--cached", "--name-only", "--no-renames",
        "--ignore-submodules=none", "-z", head, "--"])?))
}

fn patch_token(patch: &str) -> String {
    use std::hash::{Hash, Hasher};
    let mut hasher = std::collections::hash_map::DefaultHasher::new();
    patch.hash(&mut hasher);
    format!("{:016x}:{}", hasher.finish(), patch.len())
}

fn patch_matches(request: &Request, patch: &str) -> bool {
    match request.query.get("snapshot") {
        Some(token) if token.starts_with("pg:") => token == &patch_pages::token(patch.as_bytes()),
        Some(token) => token == &patch_token(patch),
        None => request.body == patch.as_bytes(),
    }
}
fn patch(repo: &Path, file: &str, area: &str) -> Result<String> {
    with_patch_args(repo, file, area, |args, untracked| patch_preview::read_full(repo, args, untracked))
}
fn reviewed_patch(repo: &Path, r: &Request, file: &str, area: &str, hunk: Option<usize>) -> Result<(String, usize)> {
    if let (Some(index), Some(token)) = (hunk, r.query.get("snapshot").filter(|t| t.starts_with("pg:"))) {
        return with_patch_args(repo, file, area, |args, untracked| {
            Ok((patch_pages::review_hunk(repo, args, untracked, index, token)?, 0))
        });
    }
    let full = patch(repo, file, area)?;
    if !patch_matches(r, &full) { return Err("This patch changed. Refresh and review the file again.".into()); }
    Ok((full, hunk.unwrap_or(0)))
}
fn untracked_diff_path<'a>(repo: &Path, file: &'a str) -> Result<&'a str> {
    let path = repo.join(file);
    let parent = path.parent().ok_or("Invalid file path.")?.canonicalize().map_err(|e| e.to_string())?;
    let meta = fs::symlink_metadata(&path).map_err(|e| e.to_string())?;
    if !parent.starts_with(repo) || !(meta.is_file() || meta.is_symlink()) {
        return Err("Select a regular file or symbolic link.".into());
    }
    Ok(if file == "-" { "./-" } else { file })
}

fn with_patch_args<T>(repo: &Path, file: &str, area: &str, read: impl FnOnce(&[&str], bool) -> Result<T>) -> Result<T> {
    let file = safe_file(file)?;
    let s = status_for(repo, Some(file))?;
    let mut args = diff_args();
    match area {
        "staged" if s.staged.iter().any(|s| s == file) => args.extend(["--cached", "--ignore-submodules=none"]),
        "unstaged" if s.unstaged.iter().any(|s| s == file) => {
            if s.new.iter().any(|s| s == file) {
                args.extend(["--no-index", "--", "/dev/null", untracked_diff_path(repo, file)?]);
                return read(&args, true);
            }
        }
        "unstaged" | "staged" => return Err("This file changed. Refresh its status.".into()),
        _ => return Err("Invalid staging area.".into())
    }
    let pathspecs = exact_file_pathspecs(file);
    args.push("--");
    use_file_pathspecs(&mut args, &pathspecs);
    read(&args, false)
}
fn one_hunk(full: &str, index: usize) -> Result<String> {
    let mut header = String::new();
    let mut hunks: Vec<String> = Vec::new();
    for line in full.split_inclusive('\n') {
        if line.starts_with("@@ ") { hunks.push(String::new()); }
        if let Some(hunk) = hunks.last_mut() { hunk.push_str(line); } else { header.push_str(line); }
    }
    let hunk = hunks.get(index).ok_or("This patch has no such text hunk.")?;
    // A mode change is separate from the chosen lines. Preserve the index mode.
    let header = header.split_inclusive('\n').filter(|l| !l.starts_with("old mode ") && !l.starts_with("new mode ")).collect::<String>();
    Ok(header + hunk)
}

fn decode(s: &str) -> Result<String> {
    let bytes = s.as_bytes();
    let mut out = Vec::new();
    let mut i = 0;
    while i < bytes.len() {
        match bytes[i] {
            b'%' => {
                let hex = s.get(i+1..i+3).ok_or("Invalid query encoding.")?;
                out.push(u8::from_str_radix(hex, 16).map_err(|_| "Invalid query encoding.")?);
                i += 3;
            }
            b'+' => { out.push(b' '); i += 1; }
            c => { out.push(c); i += 1; }
        }
    }
    String::from_utf8(out).map_err(|_| "Invalid UTF-8 in query.".into())
}
struct Request {
    method: String, path: String, query: HashMap<String,String>, body: Vec<u8>,
}
impl Request {
    fn get(&self, key: &str) -> Result<&str> {
        self.query.get(key).map(String::as_str).ok_or_else(|| format!("Missing {key}."))
    }
}
fn local_host(host: &str) -> bool {
    if let Ok(address) = host.parse::<SocketAddr>() {
        return address.ip().is_loopback();
    }
    let host = host.strip_prefix('[').and_then(|s| s.strip_suffix(']')).unwrap_or(host);
    if let Ok(address) = host.parse::<IpAddr>() {
        return address.is_loopback();
    }
    let name = match host.split_once(':') {
        Some((name, port)) if port.parse::<u16>().is_ok() => name,
        _ => host,
    };
    name.trim_end_matches('.').eq_ignore_ascii_case("localhost")
}
fn request(stream: &TcpStream, only_local: bool) -> Result<Request> {
    let mut reader = BufReader::new(stream);
    let mut first = String::new();
    (&mut reader).take(32768).read_line(&mut first).map_err(|e| e.to_string())?;
    if !first.ends_with('\n') { return Err("Invalid request line.".into()); }
    let mut words = first.split_whitespace();
    let method = words.next().ok_or("Missing method.")?.to_string();
    let target = words.next().ok_or("Missing request target.")?;
    let mut size = 0;
    let mut client = false;
    let mut host = None;
    let mut headers = 0;
    loop {
        let mut line = String::new();
        (&mut reader).take(32768).read_line(&mut line).map_err(|e| e.to_string())?;
        headers += line.len();
        if headers > 32768 || !line.ends_with('\n') { return Err("Invalid HTTP headers.".into()); }
        if line.trim_end().is_empty() { break; }
        let (key,value) = line.split_once(':').ok_or("Invalid HTTP header.")?;
        if key.eq_ignore_ascii_case("Host") && host.replace(value.trim().to_owned()).is_some() {
            return Err("Duplicate Host header.".into());
        }
        if key.eq_ignore_ascii_case("Content-Length") { size = value.trim().parse::<usize>().map_err(|_| "Invalid body length.")?; }
        if key.eq_ignore_ascii_case("X-Client") { client = value.trim() == "workbench"; }
        if key.eq_ignore_ascii_case("Transfer-Encoding") { return Err("Unsupported transfer encoding.".into()); }
    }
    if only_local && !host.as_deref().map(local_host).unwrap_or(false) {
        return Err("Use the localhost address printed at startup.".into());
    }
    if method == "POST" && !client { return Err("Missing client header.".into()); }
    if size > LIMIT { return Err("Patch or message exceeds the 16 MiB request limit.".into()); }
    let mut body = vec![0; size];
    reader.read_exact(&mut body).map_err(|e| e.to_string())?;
    request_target(method, target, body)
}

fn request_target(method: String, target: &str, body: Vec<u8>) -> Result<Request> {
    let (path, query) = target.split_once('?').unwrap_or((target, ""));
    let mut params = HashMap::new();
    for pair in query.split('&').filter(|s| !s.is_empty()) {
        let (key,value) = pair.split_once('=').unwrap_or((pair,""));
        params.insert(decode(key)?, decode(value)?);
    }
    Ok(Request { method, path: path.to_owned(), query: params, body })
}
struct Response { kind: &'static str, data: Vec<u8>, code: &'static str }
fn answer(kind: &'static str, data: String) -> Response {
    Response { kind, data: data.into_bytes(), code: "200 OK" }
}
const JSON: &str = "application/json; charset=utf-8";
const TEXT: &str = "text/plain; charset=utf-8";
const PATCH_SERIES: &str = "application/mbox";

fn api(workspace: &workspace::Workspace, repo: &Path, r: Request) -> Result<Response> {
    if r.path == "/api/history/cancel" && r.method == "POST" {
        workspace.history_jobs.cancel(repo, r.get("requestId")?)?;
        return Ok(answer(JSON, "{\"ok\":true}".into()));
    }
    if r.path == "/api/file-list/cancel" && r.method == "POST" {
        workspace.file_list_jobs.cancel(repo, r.get("requestId")?)?;
        return Ok(answer(JSON, "{\"ok\":true}".into()));
    }
    if r.path == "/api/network-progress" && r.method == "POST" {
        network::dismiss_progress(repo);
        return Ok(answer(JSON, "{\"ok\":true}".into()));
    }
    // Keep full reviews consistent across Branchwork's multi-step mutations.
    let snapshots_index = match r.path.as_str() {
        "/api/status" => r.query.get("summary").is_none_or(|mode| mode != "1"),
        "/api/commit" => r.query.get("amend").is_some_and(|mode| mode == "1"),
        "/api/discard-unstaged" | "/api/discard-hunk" | "/api/delete-untracked" => true,
        _ => false,
    };
    let lock = if r.method == "POST" || snapshots_index {
        Some(workspace.mutation_lock(repo)?)
    } else {
        None
    };
    let _guard = lock.as_ref().map(|lock| lock.lock().map_err(|_| "Repository lock failed.")).transpose()?;
    let recovery = r.path == "/api/action" && matches!(
        r.query.get("op").map(String::as_str), Some("abort-cherry-pick" | "recover" | "resolve-conflict")
    );
    if r.method == "POST" && !recovery {
        actions::require_idle(repo)?;
    }
    match (r.method.as_str(), r.path.as_str()) {
        ("GET" | "POST", "/api/action") => actions::handle(repo, &r),
        ("GET", "/api/network-progress") => Ok(answer(JSON, network::progress(repo))),
        ("GET" | "POST", "/api/network") => network::handle(repo, &r),
        ("GET" | "POST", "/api/rewrite") => rewrite::handle(repo,&r),
        ("GET" | "POST", "/api/stashes") => stashes::handle(repo,&r),
        ("GET" | "POST", "/api/discard-unstaged") => index_ops::discard_unstaged(repo,&r),
        ("GET" | "POST", "/api/discard-hunk") => index_ops::discard_hunk(repo,&r),
        ("GET" | "POST", "/api/delete-untracked") => index_ops::delete_untracked(repo,&r),
        ("POST", "/api/index") => index_ops::handle(repo,&r),
        ("POST", "/api/file-patch") => file_patch::handle(repo,&r),
        ("GET" | "POST", "/api/reset") => reset::handle(repo,&r),
        ("GET", "/api/tags") => tags::handle(repo, &r),
        ("GET", "/api/inspect") => inspect::inspect(repo,&r),
        ("GET", "/api/history") => Ok(answer(JSON, history(repo,&r,workspace)?)),
        ("GET", "/api/branches") if r.query.get("summary").is_some_and(|v| v == "1") => actions::branch_summary(repo),
        ("GET", "/api/branches") => Ok(answer(JSON, strings(&branches(repo)?))),
        ("GET", "/api/compare") => compare::handle(workspace, repo, &r),
        ("POST", "/api/switch") => {
            let name = std::str::from_utf8(&r.body).map_err(|_| "Invalid branch name.")?;
            let reference = format!("refs/heads/{name}");
            if name.is_empty() || name.contains('\0') ||
                run(repo, &["show-ref", "--verify", "--quiet", &reference]).is_err() {
                return Err("Choose an existing local branch.".into());
            }
            if actions::current_ref(repo).is_empty() {
                actions::protect_detached_head(repo, &actions::head(repo)?, &revision(repo, &reference)?)?;
            }
            run(repo, &["switch", "--no-guess", "--no-overwrite-ignore", "--", name])?;
            Ok(answer(JSON, "{\"ok\":true}".into()))
        }
        ("POST", "/api/branch") => {
            let at = revision(repo, r.get("at")?)?;
            if r.query.get("expected").is_some_and(|expected| expected != &at) {
                return Err("The selected branch tip changed. Review it again.".into());
            }
            let name = std::str::from_utf8(&r.body).map_err(|_| "Invalid branch name.")?;
            if name.is_empty() || name.contains(['\n', '\r', '\0']) {
                return Err("Enter a valid branch name.".into());
            }
            let checked = run(repo, &["check-ref-format", "--branch", name])?;
            if checked.strip_suffix('\n') != Some(name) { return Err("Enter a literal branch name.".into()); }
            if r.query.get("switch").is_some_and(|value| value == "1") {
                let current = actions::current_ref(repo);
                let head = actions::head(repo)?;
                if (r.query.contains_key("head") || r.query.contains_key("currentRef"))
                    && (r.get("head")? != head || r.get("currentRef")? != current) {
                    return Ok(Response { kind: TEXT, code: "412 Precondition Failed",
                        data: b"The checkout changed. Review the starting point before switching branches.".to_vec() });
                }
                if current.is_empty() {
                    actions::protect_detached_head(repo, &head, &at)?;
                }
                run(repo, &["switch", "--no-track", "--no-overwrite-ignore", "-c", name, &at])?;
            } else {
                run(repo, &["branch", "--no-track", "--", name, &at])?;
            }
            Ok(answer(JSON, "{\"ok\":true}".into()))
        }
        ("GET", "/api/files") | ("GET", "/api/diff") => {
            let id = r.get("id")?;
            let list = r.path == "/api/files";
            if list && r.query.get("mode").is_some_and(|mode| mode == "parents") {
                let parents = commit_parents(repo, id)?;
                let subjects = if parents.len() > 1 && r.query.get("details").is_some_and(|v| v == "1") {
                    let mut args = vec!["show", "--no-patch", "--format=%H%x00%s"];
                    args.extend(parents.iter().take(20).map(String::as_str));
                    args.push("--");
                    run(repo,&args)?.lines().filter_map(|line| line.split_once('\0'))
                        .map(|(id,subject)| format!("{}:{}",json(id),json(subject))).collect::<Vec<_>>().join(",")
                } else { String::new() };
                return Ok(answer(JSON, format!("{{\"parents\":{},\"subjects\":{{{}}}}}", strings(&parents),subjects)));
            }
            let parent = r.query.get("parent").map(String::as_str);
            // A comparison tab diffs two arbitrary commits; both must be full commit IDs.
            let base = match r.query.get("base").filter(|base| !base.is_empty()) {
                Some(base) if full_oid(base) && full_oid(id) => {
                    revision(repo, id)?;
                    revision(repo, base)?
                }
                Some(_) => return Err("Compare full commit IDs.".into()),
                None => comparison(repo, id, parent)?,
            };
            if !list {
                let path = safe_file(r.get("file")?)?;
                let old_path = r.query.get("oldPath").filter(|path| !path.is_empty())
                    .map(|path| safe_file(path)).transpose()?;
                return compare::file_patch(repo, &r, &base, id, path, old_path);
            }
            let mut args = diff_args();
            let paged = r.query.contains_key("filePage");
            if paged { args.extend(["--find-renames", "--name-status", "-z"]); }
            else { args.extend(["--name-only", "-z"]); }
            args.extend([&base,id,"--"]);
            if paged {
                let listing = compare::page_files(workspace, repo, cmd(repo).args(&args), &r)?;
                return Ok(answer(JSON, format!("{{{listing}}}")));
            }
            let out = run(repo,&args)?;
            Ok(answer(JSON, strings(&nul_list(&out))))
        }
        ("GET", "/api/status") => {
            let summary = r.query.get("summary").is_some_and(|mode| mode == "1");
            let checkout = if summary { None } else { Some(commit_checkout(repo)?) };
            let (s, staged_tree) = if summary {
                (scan_status(cmd(repo), None, false, false)?, String::new())
            } else { status_snapshot(repo)? };
            let name = repo.file_name().unwrap_or_default().to_string_lossy();
            let (branch, details) = if let Some(checkout) = checkout {
                if checkout != commit_checkout(repo)? {
                    return Err("The checkout changed while loading staged changes. Refresh to review them.".into());
                }
                let branch = if checkout.reference.is_empty() { "Detached HEAD" } else {
                    checkout.reference.strip_prefix("refs/heads/").unwrap_or(&checkout.reference)
                };
                let details = format!(",\"tree\":{},\"currentRef\":{},\"head\":{},\"staged\":{},\"unstaged\":{},\"untracked\":{},\"stagedCodes\":{},\"unstagedCodes\":{}",
                    json(&staged_tree), json(&checkout.reference), json(&checkout.head),
                    strings(&s.staged), strings(&s.unstaged), strings(&s.new),
                    json(&s.staged_codes), json(&s.unstaged_codes));
                (branch.to_owned(), details)
            } else {
                let branch = run(repo,&["symbolic-ref","--short","-q","HEAD"]).unwrap_or_else(|_| "Detached HEAD".into());
                (branch, String::new())
            };
            Ok(answer(JSON, format!(
                "{{\"root\":{},\"repo\":{},\"branch\":{},\"changedCount\":{},\"stagedCount\":{},\"trackedChanges\":{}{details}}}",
                json(&repo.to_string_lossy()), json(&name), json(branch.trim()), s.changed_count,
                s.staged_count, s.tracked_changes)))
        }
        ("GET", "/api/patch") => {
            let file = r.get("file")?;
            let area = r.get("area")?;
            if patch_pages::requested(&r) {
                return with_patch_args(repo, file, area, |args, untracked| patch_pages::read(repo, args, &r, untracked));
            }
            if patch_preview::requested(&r) {
                return with_patch_args(repo, file, area, |args, untracked| patch_preview::read(repo, args, untracked, true));
            }
            let patch=patch(repo,file,area)?;
            if r.query.get("mode").is_some_and(|mode| mode == "snapshot") {
                Ok(answer(JSON,format!("{{\"text\":{},\"token\":{}}}",json(&patch),json(&patch_token(&patch)))))
            } else {
                Ok(answer(TEXT,patch))
            }
        }
        ("POST", "/api/stage") => {
            let index = r.get("hunk")?.parse().map_err(|_| "Invalid hunk number.")?;
            let (full,index) = reviewed_patch(repo, &r, r.get("file")?, "unstaged", Some(index))?;
            let hunk = one_hunk(&full,index)?;
            with_input(repo,&["apply","--cached","--whitespace=nowarn","-"],hunk.as_bytes())?;
            Ok(answer(JSON,"{\"ok\":true}".into()))
        }
        ("GET", "/api/commit") if r.query.get("amend").is_some_and(|value| value == "1") => {
            let reviewed = reviewed_commit_checkout(repo, &r)?;
            let mut paths = amend_paths(repo, &reviewed.head)?;
            let message = run(repo, &["show", "-s", "--format=%B", &reviewed.head, "--"])?;
            reviewed_commit_checkout(repo, &r)?;
            let count = paths.len();
            paths.truncate(100);
            Ok(answer(JSON, format!("{{\"message\":{},\"paths\":{},\"count\":{count}}}", json(message.trim_end_matches('\n')), strings(&paths))))
        }
        ("POST", "/api/commit") => {
            let message = std::str::from_utf8(&r.body).map_err(|_| "Invalid commit message.")?;
            if message.trim().is_empty() || message.contains('\0') { return Err("Enter a commit message.".into()); }
            let reviewed = reviewed_commit_checkout(repo, &r)?;
            let amend = r.query.get("amend").map(String::as_str);
            if !matches!(amend, None | Some("1" | "message")) {
                return Err("Choose a valid amend mode.".into());
            }
            let mut args = vec!["commit", "--file=-"];
            let parents = if amend.is_some() {
                let paths = amend_paths(repo, &reviewed.head)?;
                if amend == Some("message") || paths.is_empty() {
                    let previous = run(repo, &["show", "-s", "--format=%B", &reviewed.head, "--"])?;
                    if message.trim() == previous.trim() {
                        return Err("Edit the commit message or stage changes before amending.".into());
                    }
                    args.extend(["--only", "--allow-empty"]);
                }
                let parents = commit_parents(repo, &reviewed.head)?;
                let backup = rewrite::backup_ref(&reviewed.head);
                let transaction = format!("option no-deref\nupdate {backup} {}\nverify HEAD {}\n", reviewed.head, reviewed.head);
                with_input(repo, &["update-ref", "--stdin"], transaction.as_bytes())?;
                reviewed_commit_checkout(repo, &r)?;
                args.push("--amend");
                parents
            } else {
                (!reviewed.head.is_empty()).then(|| reviewed.head.clone()).into_iter().collect()
            };
            let output = with_input(repo, &args, &r.body)?;
            // A hook or another process can move HEAD after Git creates the commit.
            // Only report a destination when its tip is consistent with this commit.
            let reference = if reviewed.reference.is_empty() { "HEAD" } else { &reviewed.reference };
            let id = run(repo, &["rev-parse", "--verify", reference]).unwrap_or_default();
            let id = id.trim();
            let destination_matches = if reviewed.reference.is_empty() {
                commit_checkout(repo).is_ok_and(|checkout| checkout.reference.is_empty() && checkout.head == id)
            } else { true };
            let summary_contains_id = full_oid(id) && output.lines()
                .filter(|line| line.starts_with('['))
                .flat_map(|line| line.match_indices("] ").map(move |(end, _)| &line[..end]))
                .filter_map(|header| header.split_whitespace().last())
                .any(|abbr| abbr.len() >= 4 && id.starts_with(abbr));
            let (id, current_ref) = if destination_matches && summary_contains_id
                && commit_parents(repo, id).is_ok_and(|actual| actual == parents)
            {
                (json(id), json(&reviewed.reference))
            } else {
                (json(""), "null".into())
            };
            Ok(answer(JSON, format!("{{\"ok\":true,\"id\":{id},\"currentRef\":{current_ref}}}")))
        }
        _ => Ok(not_found()),
    }
}
fn not_found() -> Response {
    Response { kind: TEXT, data: b"Not found.".to_vec(), code: "404 Not Found" }
}

fn frontend_response(path: &str) -> Option<Response> {
    let (kind, data) = get_asset(path)?;
    Some(Response { kind, data: data.to_vec(), code: "200 OK" })
}

fn immutable_asset(path: &str) -> bool {
    let Some(file) = path.strip_prefix("/assets/").and_then(|path| path.rsplit('/').next()) else {
        return false;
    };
    let stem = file.split('.').next().unwrap_or(file);
    let Some((_, hash)) = stem.rsplit_once('-') else { return false; };
    hash.len() >= 8 && hash.bytes().all(|byte| byte.is_ascii_alphanumeric() || byte == b'_' || byte == b'-')
}

fn route(workspace: &workspace::Workspace, mut request: Request) -> Result<Response> {
    if request.path == "/api/workspace" {
        return workspace.api(&request);
    }
    if request.method == "GET" {
        match request.path.as_str() {
            "/" | "/index.html" | "/workspace.html" => {
                if let Some(response) = frontend_response("/index.html") {
                    return Ok(response);
                }
                return Ok(not_found());
            }
            "/actions.txt" => return Ok(answer(TEXT, include_str!("../ACTIONS.md").to_owned())),
            "/download.zip" => {
                let Some(path) = env::var_os("BRANCHWORK_DOWNLOAD") else { return Ok(not_found()); };
                let data = fs::read(path).map_err(|e| e.to_string())?;
                return Ok(Response { kind: "application/zip", data, code: "200 OK" });
            }
            _ => {
                if let Some(response) = frontend_response(&request.path) {
                    return Ok(response);
                }
            }
        }
    }

    if let Some(scoped) = request.path.strip_prefix("/r/") {
        let (id, suffix) = scoped.split_once('/').unwrap_or((scoped, ""));
        if request.method == "GET" && !id.is_empty() && suffix.is_empty() {
            // The shell provides recovery when a bookmark outlives its checkout.
            // Every repository API below still validates the registered checkout.
            return Ok(frontend_response("/index.html").unwrap_or_else(not_found));
        }
        if !suffix.starts_with("api/") { return Ok(not_found()); }
        let checkout = workspace.get(Some(id))?;
        request.path = format!("/{suffix}");
        if request.path == "/api/worktrees" {
            return workspace.worktree_request(&checkout, &request);
        }
        return api(workspace, &checkout.root, request);
    }
    if request.path.starts_with("/api/") {
        let checkout = workspace.get(None)?;
        if request.path == "/api/worktrees" {
            return workspace.worktree_request(&checkout, &request);
        }
        return api(workspace, &checkout.root, request);
    }
    Ok(not_found())
}

#[test]
fn stale_browser_bookmark_opens_the_shell_but_cannot_read_or_write_a_checkout() {
    let workspace = workspace::Workspace::open(None, None, None, false).unwrap();
    let request = |method: &str, path: &str| {
        route(&workspace, request_target(method.to_owned(), path, vec![]).unwrap())
    };
    let shell = request("GET", "/r/repo-missing/?view=changes").unwrap();
    let index = request("GET", "/index.html").unwrap();
    assert_eq!(shell.code, index.code);
    assert_eq!(shell.data, index.data);
    assert!(request("GET", "/r/repo-missing/api/status").is_err());
    assert!(request("POST", "/r/repo-missing/api/commit").is_err());
}

fn handle(mut stream: TcpStream, workspace: &workspace::Workspace, only_local: bool) -> io::Result<()> {
    stream.set_read_timeout(Some(Duration::from_secs(15)))?;
    let (res, cache_control) = request(&stream, only_local).and_then(|r| {
        let cache_control = if r.method == "GET"
            && immutable_asset(&r.path)
            && get_asset(&r.path).is_some()
        {
            "public, max-age=31536000, immutable"
        } else {
            "no-store"
        };
        route(workspace, r).map(|response| (response, cache_control))
    }).unwrap_or_else(|e| {
        (Response { kind: TEXT, data: e.into_bytes(), code: "400 Bad Request" }, "no-store")
    });
    let disposition = match res.kind {
        "application/zip" => "Content-Disposition: attachment; filename=branchwork.zip\r\n",
        PATCH_SERIES => "Content-Disposition: attachment; filename=branchwork-series.mbox\r\n",
        _ => "",
    };
    write!(stream,"HTTP/1.1 {}\r\nContent-Type: {}\r\nContent-Length: {}\r\n{}Cache-Control: {}\r\nContent-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; object-src 'none'; base-uri 'none'\r\nX-Content-Type-Options: nosniff\r\nConnection: close\r\n\r\n",res.code,res.kind,res.data.len(),disposition,cache_control)?;
    stream.write_all(&res.data)
}

fn startup_checkout(path: Option<PathBuf>) -> Result<Option<PathBuf>> {
    let (directory, required) = match path {
        Some(path) => (path, true),
        None => (env::current_dir().map_err(|error| error.to_string())?, false),
    };
    match run(&directory, &["rev-parse", "--show-toplevel"]) {
        Ok(top) => PathBuf::from(top.strip_suffix('\n').unwrap_or(&top)).canonicalize()
            .map(Some).map_err(|error| error.to_string()),
        Err(error) if required => Err(format!("Cannot open {}: {error}", directory.display())),
        Err(_) => Ok(None),
    }
}

fn workspace_file(local: bool) -> Option<PathBuf> {
    if let Some(path) = env::var_os("BRANCHWORK_WORKSPACE") {
        return Some(PathBuf::from(path));
    }
    let state = env::var_os("XDG_STATE_HOME").filter(|value| !value.is_empty()).map(PathBuf::from)
        .or_else(|| env::var_os("HOME").map(|home| PathBuf::from(home).join(".local/state")))?;
    Some(state.join("branchwork").join(if local { "repositories" } else { "hosted-repositories" }))
}

pub fn serve() -> std::result::Result<(), Box<dyn std::error::Error>> {
    let bind: IpAddr = env::var("BIND_ADDR").unwrap_or_else(|_| "127.0.0.1".into()).parse()?;
    let port: u16 = env::var("PORT").unwrap_or_else(|_| "8080".into()).parse()?;
    let local = bind.is_loopback();
    let allowed_root = env::var_os("BRANCHWORK_WORKSPACE_ROOT").map(PathBuf::from);
    let file = if local || allowed_root.is_some() { workspace_file(local) } else { None };
    let can_manage = file.is_some();
    let startup = startup_checkout(env::args_os().nth(1).map(PathBuf::from))?;
    let workspace = Arc::new(workspace::Workspace::open(file, startup, allowed_root, can_manage)?);
    let listener = TcpListener::bind((bind,port))?;
    eprintln!("Open http://{} for the Branchwork workspace", listener.local_addr()?);
    for stream in listener.incoming() {
        let stream = stream?;
        let workspace = Arc::clone(&workspace);
        thread::spawn(move || { let _ = handle(stream, &workspace, local); });
    }
    Ok(())
}

/// The same checkout router used by the browser server, without an HTTP listener.
pub struct DesktopWorkspace {
    workspace: workspace::Workspace,
}

pub struct DesktopResponse {
    pub status: u16,
    pub mime: &'static str,
    pub body: Vec<u8>,
}

impl DesktopWorkspace {
    pub fn open(file: PathBuf, startup: Option<PathBuf>) -> Result<Self> {
        let startup = match startup {
            Some(path) => startup_checkout(Some(path))?,
            None => None,
        };
        Ok(Self { workspace: workspace::Workspace::open(Some(file), startup, None, true)? })
    }

    pub fn register(&self, path: &Path) -> Result<String> {
        self.workspace.add(path)
    }

    pub fn checkout_path(&self, id: &str) -> Result<PathBuf> {
        Ok(self.workspace.get(Some(id))?.root.clone())
    }

    pub fn request(&self, method: &str, target: &str, body: Vec<u8>) -> DesktopResponse {
        let response = (|| {
            if !matches!(method, "GET" | "POST") {
                return Err("Unsupported request method.".into());
            }
            if target.len() > 32768 || body.len() > LIMIT {
                return Err("Request exceeds the size limit.".into());
            }
            let request = request_target(method.to_owned(), target, body)?;
            let scoped = request.path.strip_prefix("/r/").and_then(|path| path.split_once('/'));
            if request.path != "/api/workspace"
                && !scoped.is_some_and(|(id, path)| !id.is_empty() && path.starts_with("api/"))
            {
                return Ok(not_found());
            }
            route(&self.workspace, request)
        })().unwrap_or_else(|error: String| Response {
            kind: TEXT, data: error.into_bytes(), code: "400 Bad Request",
        });
        DesktopResponse {
            status: response.code.split_whitespace().next().and_then(|code| code.parse().ok()).unwrap_or(500),
            mime: response.kind,
            body: response.data,
        }
    }
}
