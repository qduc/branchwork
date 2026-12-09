use super::*;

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
    if !run(repo, &["status", "--porcelain=v1", "-z", "--untracked-files=normal", "--ignore-submodules=none"])?.is_empty() {
        return Err("Commit or stash your changes, including untracked files, before rewriting history.".into());
    }
    let shared = run(repo, &["for-each-ref", "--contains", selected, "--count=1",
        "--format=%(refname:short)", "refs/remotes", "refs/tags"])?;
    if !shared.trim().is_empty() {
        return Err(format!("{} already contains this commit.", shared.trim()));
    }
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
fn rebuild(repo: &Path, range: &Range, squash: bool, message: &str) -> Result<String> {
    let tree = run(repo, &["rev-parse", &format!("{}^{{tree}}", range.head)])?;
    let committer = run(repo, &["var", "GIT_COMMITTER_IDENT"])?;
    let mut parent = range.parent.clone();
    for (i, id) in range.commits.iter().enumerate() {
        let raw = run(repo, &["cat-file", "commit", id])?;
        let (header, original_message) = raw.split_once("\n\n").ok_or("Invalid commit object.")?;
        // Even commits absorbed by a squash need the same metadata checks.
        if header.lines().any(|line| !["author ", "committer ", "tree ", "parent "].iter().any(|s| line.starts_with(s))) {
            return Err("This range has signed commits or extended metadata. Use Git to rewrite it.".into());
        }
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
    }
    parent.ok_or_else(|| "Empty rewrite range.".into())
}

fn guard_drop(repo: &Path, range: &Range) -> Result<()> {
    let flags = run(repo, &["ls-files", "-v", "-z"])?;
    if nul_list(&flags).iter().any(|p| p.starts_with('S') || p.as_bytes()[0].is_ascii_lowercase()) {
        return Err("Dropping commits requires a full checkout without hidden index changes.".into());
    }
    let ignored = nul_list(&run(repo, &["ls-files", "-z", "--others", "--ignored", "--exclude-standard"])?);
    if !ignored.is_empty() {
        let span = format!("{}..{}", range.parent.as_deref().ok_or("The initial commit cannot be dropped here.")?, range.head);
        let files = run(repo, &["log", "--format=", "--no-renames", "--name-only", "-z", &span])?;
        let mut paths: Vec<&str> = files.split('\0').filter(|s| !s.is_empty()).collect();
        paths.sort_unstable();
        for item in &ignored {
            let mut path = Path::new(item);
            while let Some(name) = path.to_str().filter(|s| !s.is_empty()) {
                if paths.binary_search(&name).is_ok() { return Err(format!("Move the ignored file {item} before dropping this commit.")); }
                path = match path.parent() { Some(p) => p, None => break };
            }
            let prefix = format!("{item}/");
            let i = paths.partition_point(|p| *p < prefix.as_str());
            if paths.get(i).map_or(false, |p| p.starts_with(&prefix)) {
                return Err(format!("Move the ignored file {item} before dropping this commit."));
            }
        }
    }
    Ok(())
}

pub(super) fn handle(repo: &Path, r: &Request) -> Result<Response> {
    let selected = r.get("ref")?;
    let range = match inspect(repo, selected) {
        Ok(range) => range,
        Err(reason) if r.method == "GET" => return Ok(answer(JSON, format!("{{\"eligible\":false,\"reason\":{}}}", json(&reason)))),
        Err(reason) => return Err(reason),
    };
    if r.method == "GET" {
        return Ok(answer(JSON, format!("{{\"eligible\":true,\"head\":{},\"branch\":{},\"count\":{},\"canDrop\":{},\"message\":{}}}",
            json(&range.head), json(&range.branch), range.commits.len(), range.parent.is_some(), json(range.message.trim_end_matches('\n')))));
    }
    if r.get("head")? != range.head || r.query.get("branch").is_some_and(|b| b != &range.branch) {
        return Err("The checked-out branch changed. Reopen the rewrite dialog.".into());
    }
    let op = r.get("op")?;
    let backup = format!("refs/branchwork/backups/{}", range.head);
    let backup_line = format!("update {backup} {}\n", range.head);
    match op {
        "reword" | "squash" => {
            let message = std::str::from_utf8(&r.body).map_err(|_| "Use a UTF-8 commit message.")?;
            if message.trim().is_empty() || message.contains('\0') { return Err("Enter a commit message.".into()); }
            if op == "squash" && range.commits.len() < 2 { return Err("Choose at least two commits to squash.".into()); }
            let new = rebuild(repo, &range, op == "squash", message)?;
            let transaction = format!("{backup_line}update {} {new} {}\n", range.branch, range.head);
            with_input(repo, &["update-ref", "-m", &format!("Branchwork: {op} {selected}"), "--stdin"], transaction.as_bytes())?;
        }
        "drop" => {
            let onto = range.parent.as_deref().ok_or("The initial commit cannot be dropped here.")?;
            guard_drop(repo, &range)?;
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
