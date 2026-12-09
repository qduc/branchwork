use super::*;

fn head(repo: &Path) -> Result<String> {
    let out = cmd(repo).args(["rev-parse", "--verify", "--quiet", "HEAD"]).output()
        .map_err(|e| e.to_string())?;
    if out.status.code() == Some(1) { return Ok(String::new()); }
    Ok(checked(out)?.trim().to_owned())
}

fn operation(repo: &Path) -> Result<String> {
    let dir = PathBuf::from(run(repo, &["rev-parse", "--absolute-git-dir"])?.trim_end_matches('\n'));
    let markers = [
        ("rebase-apply/applying", "am"), ("rebase-apply", "rebase"),
        ("rebase-merge", "rebase"), ("MERGE_HEAD", "merge"),
        ("CHERRY_PICK_HEAD", "cherry-pick"), ("REVERT_HEAD", "revert"),
        ("BISECT_START", "bisect"),
    ];
    for (file, op) in markers {
        if dir.join(file).exists() { return Ok(op.into()); }
    }
    if dir.join("sequencer").exists() {
        let todo = fs::read_to_string(dir.join("sequencer/todo")).unwrap_or_default();
        let op = match todo.split_whitespace().next() {
            Some("pick") => "cherry-pick",
            Some("revert") => "revert",
            _ => "sequencer",
        };
        return Ok(op.into());
    }
    if !run(repo, &["ls-files","--unmerged","-z"])?.is_empty() { return Ok("conflict resolution".into()); }
    Ok(String::new())
}

pub(super) fn require_idle(repo: &Path) -> Result<()> {
    let active = operation(repo)?;
    if !active.is_empty() { return Err(format!("Finish or abort the current {active} first.")); }
    Ok(())
}

fn state(repo: &Path) -> Result<Response> {
    let refs = run(repo, &["for-each-ref", "--format=%(refname)%00%(refname:short)",
        "refs/heads", "refs/remotes"])?;
    let mut local = vec![];
    let mut remote = vec![];
    for (full, short) in refs.lines().filter_map(|s| s.split_once('\0')) {
        if full.starts_with("refs/heads/") { local.push(short.to_owned()); }
        else { remote.push(short.to_owned()); }
    }
    Ok(answer(JSON, format!("{{\"operation\":{},\"head\":{},\"localBranches\":{},\"remoteBranches\":{}}}",
        json(&operation(repo)?), json(&head(repo)?), strings(&local), strings(&remote))))
}

fn execute(repo: &Path, args: &[&str], input: Option<&[u8]>) -> Result<()> {
    let mut command = cmd(repo);
    command.env("GIT_EDITOR", "true").env("GIT_SEQUENCE_EDITOR", "true")
        .env("GIT_TERMINAL_PROMPT", "0").args(args)
        .stdout(Stdio::piped()).stderr(Stdio::piped());
    command.stdin(if input.is_some() { Stdio::piped() } else { Stdio::null() });
    let mut child = command.spawn().map_err(|e| e.to_string())?;
    let written = match input {
        Some(bytes) => child.stdin.take().unwrap().write_all(bytes),
        None => Ok(()),
    };
    let out = child.wait_with_output().map_err(|e| e.to_string())?;
    if !out.status.success() {
        let stderr = String::from_utf8_lossy(&out.stderr);
        let stdout = String::from_utf8_lossy(&out.stdout);
        let msg = [stderr.trim(), stdout.trim()].into_iter().filter(|line| !line.is_empty())
            .collect::<Vec<_>>().join("\n");
        return Err(if msg.is_empty() { format!("Git exited with {}.", out.status) } else { msg });
    }
    written.map_err(|e| e.to_string())
}

fn clean_tracked(repo: &Path) -> Result<()> {
    if !run(repo, &["status", "--porcelain", "-z", "--untracked-files=no"])?.is_empty() {
        return Err("Commit or stash your tracked changes before starting this operation.".into());
    }
    Ok(())
}

fn reset_mixed(repo: &Path, target: &str) -> Result<()> {
    let out = cmd(repo).args(["diff", "--cached", "--quiet", "--"]).status().map_err(|e| e.to_string())?;
    if !out.success() { return Err("Review and commit or unstage your staged changes before a mixed reset.".into()); }
    execute(repo, &["reset", "--mixed", target, "--"], None)
}

fn local_branch(repo: &Path, name: &str) -> Result<String> {
    let refs = run(repo, &["for-each-ref", "--format=%(refname)%00%(refname:short)%00%(worktreepath)", "refs/heads"])?;
    for line in refs.lines() {
        let mut fields = line.split('\0');
        let full = fields.next().unwrap_or("");
        let short = fields.next().unwrap_or("");
        let worktree = fields.next().unwrap_or("");
        if name == short || name == full {
            if !worktree.is_empty() && Path::new(worktree) != repo {
                return Err("This branch is checked out in another worktree.".into());
            }
            return Ok(full.trim_start_matches("refs/heads/").to_owned());
        }
    }
    Err("Choose an existing local branch.".into())
}

fn mutate(repo: &Path, r: &Request, op: &str) -> Result<()> {
    require_idle(repo)?;
    let current = head(repo)?;
    if current.is_empty() { return Err("Create the first commit before using this action.".into()); }
    if current != r.get("head")? { return Err("HEAD changed. Refresh and review this action again.".into()); }
    let reference = r.get("ref")?;
    let target = revision(repo, reference)?;
    if target != r.get("oid")? { return Err("The selected revision moved. Refresh and review this action again.".into()); }
    let body = std::str::from_utf8(&r.body).map_err(|_| "Enter UTF-8 text.")?;
    if body.contains('\0') { return Err("Invalid text.".into()); }
    match op {
        "tag" => {
            let full = format!("refs/tags/{body}");
            if body.is_empty() || body.starts_with('-') || run(repo, &["check-ref-format", &full]).is_err() {
                return Err("Enter a valid tag name.".into());
            }
            execute(repo, &["tag", "--", body, &target], None)
        }
        "checkout" => execute(repo, &["switch", "--detach", "--no-overwrite-ignore", &target], None),
        "reword" | "undo" => {
            if target != current { return Err("This action applies to the current HEAD commit.".into()); }
            if op == "reword" {
                if body.trim().is_empty() { return Err("Enter a commit message.".into()); }
                return execute(repo, &["commit", "--amend", "--only", "--allow-empty", "--file=-"], Some(&r.body));
            }
            let parent = revision_parent(repo, &target)?;
            reset_mixed(repo, &parent)
        }
        "fixup" | "squash" => {
            if run(repo, &["merge-base", "--is-ancestor", &target, &current]).is_err() {
                return Err("Choose a commit reachable from HEAD.".into());
            }
            let staged = tree(repo)?;
            if staged != r.get("tree")? {
                return Err("The index changed. Review the staged changes again.".into());
            }
            let committed = run(repo, &["rev-parse", "HEAD^{tree}"])?;
            if staged == committed.trim() { return Err("Stage changes before creating an autosquash commit.".into()); }
            let flag = format!("--{op}={target}");
            execute(repo, &["commit", "--no-edit", &flag], None)
        }
        "reset-mixed" => reset_mixed(repo, &target),
        "reset-soft" => execute(repo, &["reset", "--soft", &target], None),
        "rename" => {
            let old = local_branch(repo, reference)?;
            if body.is_empty() || run(repo, &["check-ref-format", "--branch", body])?.trim_end_matches('\n') != body {
                return Err("Enter a valid literal branch name.".into());
            }
            execute(repo, &["branch", "-m", "--", &old, body], None)
        }
        "delete" => {
            let name = local_branch(repo, reference)?;
            if run(repo, &["merge-base", "--is-ancestor", &target, &current]).is_err() {
                return Err("This branch has commits that are not merged into HEAD.".into());
            }
            execute(repo, &["branch", "-d", "--", &name], None)
        }
        "merge" | "rebase" | "cherry-pick" | "revert" => {
            clean_tracked(repo)?;
            if op == "merge" || op == "rebase" {
                if run(repo, &["symbolic-ref", "--quiet", "HEAD"]).is_err() {
                    return Err("Switch to a local branch first.".into());
                }
            }
            match op {
                "merge" => execute(repo, &["merge", "--no-edit", "--no-autostash", "--no-overwrite-ignore", &target], None),
                "rebase" => execute(repo, &["rebase", "--no-autostash", "--no-update-refs", &target], None),
                _ => {
                    let mut args = vec![op];
                    if op == "revert" { args.push("--no-edit"); }
                    let lineage = run(repo, &["rev-list", "--parents", "-n", "1", &target, "--"])?;
                    if lineage.split_whitespace().count() > 2 {
                        let mainline = r.get("mainline").map_err(|_| "Choose a mainline parent to act on a merge commit.")?;
                        if mainline.parse::<usize>().ok().filter(|n| *n > 0 && *n < lineage.split_whitespace().count()).is_none() {
                            return Err("Invalid mainline parent number.".into());
                        }
                        args.extend(["--mainline", mainline]);
                    }
                    args.push(&target);
                    execute(repo, &args, None)
                }
            }
        }
        _ => Err("Unknown Git action.".into()),
    }
}

fn revision_parent(repo: &Path, target: &str) -> Result<String> {
    let lineage = run(repo, &["rev-list", "--parents", "-n", "1", target, "--"])?;
    lineage.split_whitespace().nth(1).map(str::to_owned)
        .ok_or_else(|| "The first commit has no parent to undo to.".into())
}

pub(super) fn handle(repo: &Path, r: &Request) -> Result<Response> {
    let op = r.get("op")?;
    if r.method == "GET" {
        return match op {
            "state" => state(repo),
            "resolve" => {
                let oid = revision(repo, r.get("ref")?)?;
                let message = run(repo, &["show", "-s", "--format=%B", &oid, "--"])?;
                Ok(answer(JSON, format!("{{\"oid\":{},\"message\":{}}}", json(&oid), json(message.trim_end_matches('\n')))))
            }
            _ => Err("Unknown action query.".into()),
        };
    }
    mutate(repo, r, op)?;
    Ok(answer(JSON, "{\"ok\":true}".into()))
}
