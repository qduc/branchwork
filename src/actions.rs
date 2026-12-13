use super::*;
use std::{collections::HashSet, hash::{BuildHasher, BuildHasherDefault, DefaultHasher}};
#[path = "recovery.rs"]
mod recovery;
use recovery::{conflict_diff, inspect_conflict, recover, recoverable, recovery_review, resolve_conflict};

pub(super) fn head(repo: &Path) -> Result<String> {
    let out = cmd(repo).args(["rev-parse", "--verify", "--quiet", "HEAD"]).output()
        .map_err(|e| e.to_string())?;
    if out.status.code() == Some(1) { return Ok(String::new()); }
    Ok(checked(out)?.trim().to_owned())
}

pub(super) fn referenced_commit(repo: &Path, oid: &str) -> Result<bool> {
    Ok(!run(repo, &[
        "for-each-ref", "--count=1", "--contains", oid,
        "refs/heads", "refs/tags", "refs/remotes", "refs/branchwork/backups",
    ])?.is_empty())
}

pub(super) fn protect_detached_head(repo: &Path, current: &str, target: &str) -> Result<()> {
    if current != target && !current.is_empty() && !referenced_commit(repo, current)? {
        return Err("This detached commit could be lost. Create a branch at HEAD before switching.".into());
    }
    Ok(())
}

fn git_dir(repo: &Path) -> Result<PathBuf> {
    Ok(PathBuf::from(run(repo, &["rev-parse", "--absolute-git-dir"])?.trim_end_matches('\n')))
}

pub(super) fn operation(repo: &Path) -> Result<String> {
    operation_with_conflicts(repo, None)
}

pub(super) fn operation_with_conflicts(repo: &Path, unmerged: Option<bool>) -> Result<String> {
    let dir = git_dir(repo)?;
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
    let conflicts = match unmerged {
        Some(conflicts) => conflicts,
        None => !run(repo, &["ls-files","--unmerged","-z"])?.is_empty(),
    };
    if conflicts { return Ok("conflict resolution".into()); }
    Ok(String::new())
}

pub(super) fn require_idle(repo: &Path) -> Result<()> {
    let active = operation(repo)?;
    if !active.is_empty() { return Err(format!("Finish or abort the current {active} first.")); }
    Ok(())
}

pub(super) fn current_ref(repo: &Path) -> String {
    run(repo, &["symbolic-ref", "--quiet", "HEAD"]).unwrap_or_default().trim_end_matches('\n').to_owned()
}

fn branch_refs(repo: &Path, relation: &[&str]) -> Result<String> {
    let mut args = vec!["for-each-ref", "--format=%(refname)%00%(refname:short)%00%(symref)%00%(objectname)"];
    args.extend_from_slice(relation);
    args.extend(["refs/heads", "refs/remotes"]);
    run(repo, &args)
}

fn branch_targets(refs: &str, selected: impl Fn(&str) -> bool) -> String {
    let items = refs.lines().filter_map(|line| {
        let (reference, fields) = line.split_once('\0')?;
        let (name, fields) = fields.split_once('\0')?;
        let (symref, oid) = fields.split_once('\0')?;
        if !symref.is_empty() || !selected(oid) { return None; }
        let (kind, branch) = match reference.strip_prefix("refs/heads/") {
            Some(branch) => ("local", branch),
            None => ("remote", reference.strip_prefix("refs/remotes/")?),
        };
        Some(format!("{{\"ref\":{},\"name\":{},\"branch\":{},\"kind\":{},\"oid\":{}}}",
            json(reference), json(name), json(branch), json(kind), json(oid)))
    }).collect::<Vec<_>>();
    format!("[{}]", items.join(","))
}

fn branch_members(repo: &Path, target: &str) -> Result<String> {
    let refs = branch_refs(repo, &[])?;
    let mut tips: HashSet<&str> = refs.lines().filter_map(|line| {
        let (fields, tip) = line.rsplit_once('\0')?;
        fields.ends_with('\0').then_some(tip)
    }).collect();
    tips.remove(target);
    if tips.len() >= 128 {
        // Local heads are always commits. A manually configured tracking ref
        // can point at an annotated tag, which Git's per-ref check can peel.
        let all_commit_tips = !refs.lines().any(|row| row.starts_with("refs/remotes/")) ||
            run(repo, &["for-each-ref", "--format=%(objecttype)", "refs/remotes"])?
                .lines().all(|kind| kind == "commit");
        if all_commit_tips {
            if let Some(containing) = containing_tips(repo, target, tips) {
                return Ok(branch_targets(&refs, |tip| tip == target || containing.contains(tip)));
            }
        }
    }
    Ok(branch_targets(&branch_refs(repo, &["--contains", target])?, |_| true))
}

fn containing_tips<'a>(repo: &Path, target: &str, mut tips: HashSet<&'a str>) -> Option<HashSet<&'a str>> {
    // A wide list with distinct tips can make for-each-ref walk overlapping
    // history repeatedly. Send pinned tips through stdin and walk it once.
    let mut revisions = format!("^{target}\n");
    for tip in &tips {
        revisions.push_str(tip);
        revisions.push('\n');
    }
    let mut git = cmd(repo).args(["rev-list", "--ancestry-path", "--stdin"])
        .stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null()).spawn().ok()?;
    let written = git.stdin.take().unwrap().write_all(revisions.as_bytes());
    let mut containing = HashSet::new();
    let read = (|| -> io::Result<()> {
        for row in BufReader::new(git.stdout.take().unwrap()).lines() {
            if let Some(tip) = tips.take(row?.as_str()) {
                containing.insert(tip);
                if tips.is_empty() { break; }
            }
        }
        Ok(())
    })();
    if tips.is_empty() || read.is_err() { let _ = git.kill(); }
    let status = git.wait().ok()?;
    if written.is_ok() && read.is_ok() && (tips.is_empty() || status.success()) { Some(containing) } else { None }
}

// MERGE_HEAD can list several parents or name annotated tags. Peel all
// captured objects in one call. Local tips annotate IDs, never select them.
fn merge_sources(repo: &Path, marker: &[u8], refs: Option<&str>) -> String {
    let ids = std::str::from_utf8(marker).unwrap_or_default().lines().collect::<Vec<_>>();
    if ids.is_empty() || !ids.iter().all(|id| full_oid(id)) { return "[]".into(); }
    let revisions = ids.iter().map(|id| format!("{id}^{{commit}}")).collect::<Vec<_>>();
    let mut args = vec!["rev-parse", "--revs-only"];
    args.extend(revisions.iter().map(String::as_str));
    let commits = run(repo, &args).unwrap_or_default();
    if commits.lines().count() != ids.len() || !commits.lines().all(full_oid) { return "[]".into(); }
    let local;
    let refs = if let Some(refs) = refs { refs } else {
        local = run(repo, &["for-each-ref", "--format=%(refname)%00%(objectname)", "refs/heads"])
            .unwrap_or_default();
        &local
    };
    let sources = commits.lines().map(|oid| {
        let mut names = refs.lines().filter_map(|line| {
            let (reference, _) = line.split_once('\0')?;
            let (_, target) = line.rsplit_once('\0')?;
            if target != oid { return None; }
            reference.strip_prefix("refs/heads/")
        });
        let branch = match (names.next(), names.next()) {
            (Some(name), None) => json(name),
            _ => "null".into(),
        };
        format!("{{\"oid\":{},\"branch\":{branch}}}", json(oid))
    }).collect::<Vec<_>>();
    format!("[{}]", sources.join(","))
}

fn state(repo: &Path, r: &Request) -> Result<Response> {
    let include_branches = !r.query.get("scope").is_some_and(|scope| scope == "operation");
    let refs = if include_branches { branch_refs(repo, &[])? } else { String::new() };
    let version = if include_branches {
        format!("{:016x}", BuildHasherDefault::<DefaultHasher>::default().hash_one(&refs))
    } else { String::new() };
    let unchanged = include_branches && r.query.get("branchVersion") == Some(&version);
    let mut local = vec![];
    let mut remote = vec![];
    for line in (if unchanged { "" } else { &refs }).lines() {
        let Some((full, fields)) = line.split_once('\0') else { continue; };
        let Some((short, _)) = fields.split_once('\0') else { continue; };
        if full.starts_with("refs/heads/") { local.push(short.to_owned()); }
        else { remote.push(short.to_owned()); }
    }
    let entries = run(repo, &["ls-files", "--unmerged", "-z"])?;
    let mut conflicts = Vec::new();
    for entry in entries.split_terminator('\0') {
        let (_, path) = entry.split_once('\t').ok_or("Invalid unmerged index entry.")?;
        // Index stages for the same path are adjacent.
        if conflicts.last().map(String::as_str) != Some(path) { conflicts.push(path.to_owned()); }
    }
    let active = operation_with_conflicts(repo, Some(!conflicts.is_empty()))?;
    let cherry_pick = if active == "cherry-pick" { cherry_pick_head(repo) } else { String::new() };
    let head = head(repo)?;
    let current = current_ref(repo);
    let rebasing = if active == "rebase" {
        let dir = git_dir(repo)?;
        ["rebase-merge/head-name", "rebase-apply/head-name"].iter()
            .find_map(|path| fs::read_to_string(dir.join(path)).ok()
                .and_then(|name| name.trim_end().strip_prefix("refs/heads/").map(str::to_owned)))
    } else { None };
    let recovery = if recoverable(&active) {
        let include_index = !r.query.get("recovery").is_some_and(|mode| mode == "availability");
        let review = recovery_review(repo, &active, &head, &current, include_index)?;
        let stopped = review.token.as_ref().and_then(|_| recovery::replayed_revision(repo, &active)).unwrap_or_default();
        let merge = if active == "merge" && include_index {
            let sources = merge_sources(repo, &review.merge_head, include_branches.then_some(refs.as_str()));
            format!(",\"mergeHeads\":{sources},\"staged\":{}", strings(&review.staged))
        } else { String::new() };
        format!("{{\"stamp\":{},\"token\":{},\"abort\":true,\"continue\":{},\"skip\":{},\"paths\":{},\"stopped\":{}{merge}}}",
            json(&review.stamp), review.token.as_deref().map_or("null".into(), json), conflicts.is_empty(), active != "merge",
            strings(&review.paths), json(stopped.trim()))
    } else { "null".into() };
    let branches = if unchanged { "null".into() } else { branch_targets(&refs, |_| true) };
    Ok(answer(JSON, format!("{{\"operation\":{},\"rebasing\":{},\"head\":{},\"currentRef\":{},\"branchVersion\":{},\"branches\":{},\"localBranches\":{},\"remoteBranches\":{},\"conflicts\":{},\"cherryPickHead\":{},\"recovery\":{}}}",
        json(&active), rebasing.as_deref().map_or("null".into(), json), json(&head), json(&current), json(&version), branches,
        strings(&local), strings(&remote), strings(&conflicts), json(&cherry_pick), recovery)))
}

fn cherry_pick_head(repo: &Path) -> String {
    run(repo, &["rev-parse", "--verify", "--quiet", "CHERRY_PICK_HEAD"])
        .unwrap_or_default().trim().to_owned()
}

fn abort_cherry_pick(repo: &Path, r: &Request) -> Result<()> {
    let picked = cherry_pick_head(repo);
    if operation(repo)? != "cherry-pick" || picked.is_empty() ||
        picked != r.get("cherryPickHead")? || head(repo)? != r.get("head")? {
        return Err("The cherry-pick changed. Refresh and review it again.".into());
    }
    recovery::guard_recovery(repo, "cherry-pick", "--abort")?;
    execute(repo, &["cherry-pick", "--abort"], None)
}

pub(super) fn execute(repo: &Path, args: &[&str], input: Option<&[u8]>) -> Result<()> {
    let mut command = cmd(repo);
    command.env("GIT_EDITOR", "true");
    execute_command(command, args, input)
}

pub(super) fn execute_command(mut command: Command, args: &[&str], input: Option<&[u8]>) -> Result<()> {
    command.env("GIT_SEQUENCE_EDITOR", "true")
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

fn reset_if_index_clean(repo: &Path, target: &str, keep_staged: bool) -> Result<()> {
    // A diff preference can hide a staged submodule pointer that mixed reset would replace.
    let out = cmd(repo).args(["diff", "--cached", "--quiet", "--ignore-submodules=none", "--"])
        .status().map_err(|e| e.to_string())?;
    if !out.success() { return Err("Commit or unstage your staged changes before moving HEAD.".into()); }
    if keep_staged { return execute(repo, &["reset", "--soft", target], None); }
    execute(repo, &["reset", "--mixed", target, "--"], None)
}

fn local_branch(repo: &Path, name: &str) -> Result<String> {
    let refs = run(repo, &["for-each-ref", "--format=%(refname)%00%(refname:short)%00%(worktreepath)", "refs/heads"])?;
    for line in refs.lines() {
        let mut fields = line.split('\0');
        let full = fields.next().unwrap_or("");
        let short = fields.next().unwrap_or("");
        let worktree = fields.next().unwrap_or("");
        if name == full || (!name.starts_with("refs/heads/") && name == short) {
            if !worktree.is_empty() && Path::new(worktree) != repo {
                return Err("This branch is checked out in another worktree.".into());
            }
            return Ok(full.strip_prefix("refs/heads/").ok_or("Choose a local branch.")?.to_owned());
        }
    }
    Err("Choose an existing local branch.".into())
}

pub(super) fn action_revision(repo: &Path, reference: &str) -> Result<String> {
    if reference.starts_with("refs/heads/") || reference.starts_with("refs/remotes/") {
        let oid = run(repo, &["show-ref", "--verify", "--hash", reference])
            .map_err(|_| format!("Branch {reference} no longer exists."))?;
        return revision(repo, oid.trim());
    }
    revision(repo, reference)
}

fn delete_branch(repo: &Path, reference: &str, target: &str, head: &str, checkout: &str) -> Result<()> {
    let name = local_branch(repo, reference)?;
    delete_local_branch(repo, &name, target, head, checkout)
}

fn delete_local_branch(repo: &Path, name: &str, target: &str, head: &str, checkout: &str) -> Result<()> {
    if checkout.strip_prefix("refs/heads/") == Some(name) {
        return Err("This branch is checked out in the current worktree.".into());
    }
    if run(repo, &["merge-base", "--is-ancestor", target, head]).is_err() {
        return Err("This branch has commits that are not merged into HEAD.".into());
    }
    execute(repo, &["-c", "advice.forceDeleteBranch=false", "branch", "-d", "--", name], None)
}

fn mutate(repo: &Path, r: &Request, op: &str) -> Result<()> {
    require_idle(repo)?;
    let current = head(repo)?;
    if current.is_empty() && op != "switch" { return Err("Create the first commit before using this action.".into()); }
    if current != r.get("head")? { return Err("HEAD changed. Refresh and review this action again.".into()); }
    let checkout = current_ref(repo);
    if let Ok(expected) = r.get("currentRef") {
        if checkout != expected { return Err("The checked-out branch changed. Refresh and review this action again.".into()); }
    }
    let reference = r.get("ref")?;
    let target = action_revision(repo, reference)?;
    if target != r.get("oid")? { return Err("The selected revision moved. Refresh and review this action again.".into()); }
    if checkout.is_empty() && matches!(op, "switch" | "checkout") {
        protect_detached_head(repo, &current, &target)?;
    }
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
        "switch" => {
            if reference == checkout { return Ok(()); }
            let name = local_branch(repo, reference)?;
            execute(repo, &["switch", "--no-guess", "--no-overwrite-ignore", "--", &name], None)
        }
        "reword" | "undo" => {
            if target != current { return Err("This action applies to the current HEAD commit.".into()); }
            if op == "reword" {
                if body.trim().is_empty() { return Err("Enter a commit message.".into()); }
                return execute(repo, &["commit", "--amend", "--only", "--allow-empty", "--file=-"], Some(&r.body));
            }
            let parent = revision_parent(repo, &target)?;
            reset_if_index_clean(repo, &parent, r.get("keepStaged") == Ok("1"))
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
        "reset-mixed" => reset_if_index_clean(repo, &target, false),
        "reset-soft" => execute(repo, &["reset", "--soft", &target], None),
        "rename" => {
            let old = local_branch(repo, reference)?;
            if body.is_empty() || run(repo, &["check-ref-format", "--branch", body])?.trim_end_matches('\n') != body {
                return Err("Enter a valid literal branch name.".into());
            }
            execute(repo, &["branch", "-m", "--", &old, body], None)
        }
        "delete" => delete_branch(repo, reference, &target, &current, &checkout),
        "merge" | "rebase" | "cherry-pick" | "revert" => {
            if op == "merge" || op == "rebase" {
                if checkout.is_empty() {
                    return Err("Switch to a local branch first.".into());
                }
                if target == current { return Ok(()); }
            }
            clean_tracked(repo)?;
            match op {
                "merge" => merge::apply(repo, &checkout, &current, &target, false, r),
                "rebase" => {
                    rewrite::guard_rebase_checkout(repo, &current, &target)?;
                    execute(repo, &["rebase", "--no-autostash", "--no-update-refs", &target], None)
                }
                _ => {
                    let mut args = vec![op];
                    if op == "revert" { args.push("--no-edit"); }
                    let lineage = run(repo, &["rev-list", "--parents", "-n", "1", &target, "--"])?;
                    let mut parent = 1;
                    if lineage.split_whitespace().count() > 2 {
                        let mainline = r.get("mainline").map_err(|_| "Choose a mainline parent to act on a merge commit.")?;
                        parent = mainline.parse::<usize>().ok().filter(|n| *n > 0 && *n < lineage.split_whitespace().count())
                            .ok_or("Invalid mainline parent number.")?;
                        args.extend(["--mainline", mainline]);
                    }
                    rewrite::guard_ignored_paths(repo, if op == "revert" { "Revert" } else { "Cherry-pick" }, || {
                        match lineage.split_whitespace().nth(parent) {
                            Some(base) if op == "revert" => integration_paths::patch(repo, &target, base),
                            Some(base) => integration_paths::patch(repo, base, &target),
                            None => integration_paths::series(repo, &[&target], op == "revert"),
                        }
                    })?;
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

fn series_commits(repo: &Path, selection: &str, exporting: bool, minimum: usize) -> Result<(Vec<String>, HashMap<String, String>)> {
    const MAX_COMMITS: usize = 50;
    let commits: Vec<_> = selection.split(',').take(MAX_COMMITS + 1).map(str::to_ascii_lowercase).collect();
    if !(minimum..=MAX_COMMITS).contains(&commits.len()) {
        return Err(format!("Select between {minimum} and {MAX_COMMITS} commits."));
    }
    let mut unique = std::collections::HashSet::new();
    for oid in &commits {
        if !full_oid(oid) { return Err("Select commits by their full hashes.".into()); }
        if !unique.insert(oid) { return Err("Select each commit only once.".into()); }
    }

    let mut args = vec!["log", "--no-walk=unsorted", "--no-notes", "--no-show-signature",
        "-z", "--format=%H%x00%P%x00%s"];
    args.extend(commits.iter().map(String::as_str));
    args.push("--");
    let info = run(repo, &args).map_err(|error| format!("Unable to read the selected commits. {error}"))?;
    let mut fields = info.split_terminator('\0');
    let mut reviewed = HashMap::new();
    for oid in &commits {
        let (Some(resolved), Some(parents), Some(subject)) = (fields.next(), fields.next(), fields.next()) else {
            return Err("Select existing commits by their full hashes.".into());
        };
        if resolved != oid { return Err("Select existing commits by their full hashes.".into()); }
        if parents.split_whitespace().nth(1).is_some() {
            let help = if exporting { "Export its first-parent patch separately." }
                else { "Act on it separately to choose a mainline parent." };
            return Err(format!("Commit {} is a merge. {help}", &oid[..12]));
        }
        reviewed.insert(oid.clone(), format!("{{\"oid\":{},\"subject\":{}}}", json(oid), json(subject)));
    }
    if fields.next().is_some() { return Err("Unable to verify the selected commits.".into()); }
    Ok((commits, reviewed))
}

fn suggest_series_order(repo: &Path, selection: &[String], newest_first: bool) -> Result<Option<Vec<String>>> {
    // Bound the history walk even when the selected commits span unrelated long branches.
    let mut args = vec!["rev-list", "--topo-order", "--max-count=50000"];
    args.extend(selection.iter().map(String::as_str));
    args.push("--");
    let mut git = cmd(repo).args(&args).stdin(Stdio::null()).stdout(Stdio::piped())
        .stderr(Stdio::null()).spawn().map_err(|error| error.to_string())?;
    let ancestry = BufReader::new(git.stdout.take().unwrap());
    let mut remaining: std::collections::HashSet<_> = selection.iter().map(String::as_str).collect();
    let mut ordered = Vec::with_capacity(selection.len());
    for id in ancestry.lines().map_while(std::result::Result::ok) {
        if remaining.remove(id.as_str()) { ordered.push(id); }
        if remaining.is_empty() { break; }
    }
    let _ = git.kill();
    git.wait().map_err(|error| error.to_string())?;
    if !remaining.is_empty() { return Ok(None); }
    if !newest_first { ordered.reverse(); }
    Ok(Some(ordered))
}

fn export_series(repo: &Path, commits: &[String]) -> Result<Response> {
    // format-patch reverses an unsorted no-walk list before serializing it.
    let mut args = vec!["format-patch", "--stdout", "--root", "--no-walk=unsorted", "--always",
        "--binary", "--full-index", "--no-renames", "--no-stat", "--src-prefix=a/", "--dst-prefix=b/",
        "--no-ext-diff", "--no-textconv", "--no-notes", "--no-base", "--no-signature",
        "--no-cover-letter", "--no-numbered", "--no-thread", "--no-attach", "--no-signoff",
        "--no-add-header", "--no-to", "--no-cc", "--no-zero-commit"];
    args.extend(commits.iter().rev().map(String::as_str));
    args.push("--");
    let (output, abbreviated) = patch_preview::bounded_output(repo, &args, LIMIT)?;
    if abbreviated { return Err("The patch series exceeds 16 MiB. Export fewer commits at a time.".into()); }
    if !output.status.success() { return Err(String::from_utf8_lossy(&output.stderr).trim().to_owned()); }
    if output.stdout.is_empty() { return Err("Git produced an empty patch series.".into()); }
    Ok(Response { kind: PATCH_SERIES, data: output.stdout, code: "200 OK" })
}

fn commit_series(repo: &Path, r: &Request, op: &str) -> Result<Response> {
    let exporting = op == "export-series";
    let applying = r.method == "POST";
    if exporting && applying { return Err("Use a download request to export a patch series.".into()); }
    let to_branch = op == "cherry-pick-to-branch";
    let (commits, reviewed) = series_commits(repo, r.get("commits")?, exporting, if to_branch { 1 } else { 2 })?;
    let preview = || -> Result<(String, bool)> {
        let suggested = if r.query.get("order").is_some_and(|order| order == "dependency") {
            suggest_series_order(repo, &commits, op == "revert-series")?
        } else { None };
        let rows = suggested.as_ref().unwrap_or(&commits).iter()
            .map(|oid| reviewed[oid].as_str()).collect::<Vec<_>>().join(",");
        Ok((rows, suggested.is_some()))
    };
    if exporting {
        if r.query.get("mode").is_some_and(|value| value == "download") {
            return export_series(repo, &commits);
        }
        let (rows, suggested) = preview()?;
        return Ok(answer(JSON, format!("{{\"commits\":[{rows}],\"suggested\":{suggested}}}")));
    }

    let action = if op == "revert-series" { "revert" } else { "cherry-pick" };
    require_idle(repo)?;
    let head = head(repo)?;
    let current = current_ref(repo);
    if head.is_empty() { return Err("Create the first commit before applying a series.".into()); }
    if applying {
        if !r.body.is_empty() { return Err("Applying a commit series does not accept a request body.".into()); }
        if head != r.get("head")? || current != r.get("currentRef")? {
            return Err("The checkout changed. Refresh and review the series again.".into());
        }
    }
    if to_branch {
        let reference = r.get("destination")?;
        let destination = crate::pick_branch::destination(repo, reference)?;
        if applying {
            if destination != r.get("destinationOid")? {
                return Err("The destination branch moved. Open a new review before cherry-picking.".into());
            }
            return crate::pick_branch::apply(repo, reference, &destination, &commits);
        }
        let (rows, suggested) = preview()?;
        return Ok(answer(JSON, format!(
            "{{\"head\":{},\"currentRef\":{},\"destinationOid\":{},\"commits\":[{rows}],\"suggested\":{suggested}}}",
            json(&head), json(&current), json(&destination),
        )));
    }
    clean_tracked(repo)?;
    if applying {
        rewrite::guard_replay_paths(repo, "Applying the series", || {
            integration_paths::series(repo, &commits.iter().map(String::as_str).collect::<Vec<_>>(), action == "revert")
        })?;
        let mut args = vec![action];
        if action == "revert" { args.push("--no-edit"); }
        args.push("--");
        args.extend(commits.iter().map(String::as_str));
        let paused = match execute(repo, &args, None) {
            Ok(()) => false,
            Err(_) if operation(repo)? == action => true,
            Err(error) => return Err(error),
        };
        return Ok(answer(JSON, format!("{{\"ok\":true,\"paused\":{paused}}}")));
    }
    let (rows, suggested) = preview()?;
    Ok(answer(JSON, format!("{{\"head\":{},\"currentRef\":{},\"commits\":[{rows}],\"suggested\":{suggested}}}",
        json(&head), json(&current))))
}

struct CleanupBranch<'a> {
    reference: &'a str,
    name: &'a str,
    oid: &'a str,
    upstream: &'a str,
    date: &'a str,
    subject: &'a str,
}

fn cleanup_candidates<'a>(refs: &'a str, checkout: &str) -> Result<Vec<CleanupBranch<'a>>> {
    let mut candidates = Vec::new();
    // The final NUL separates records even if a worktree path contains a newline.
    for record in refs.split_terminator("\0\n") {
        let fields: Vec<_> = record.split('\0').collect();
        let [reference, name, oid, upstream, date, subject, symref, worktree] = fields.as_slice() else {
            return Err("Unable to read the branch cleanup candidates.".into());
        };
        if *reference != checkout && symref.is_empty() && worktree.is_empty() {
            candidates.push(CleanupBranch { reference, name, oid, upstream, date, subject });
        }
    }
    Ok(candidates)
}

fn cleanup_branches(repo: &Path, r: &Request) -> Result<Response> {
    const MAX_BRANCHES: usize = 25;
    const STALE_CHECKOUT: &str = "The checkout changed. Refresh and review the branches again.";
    let applying = r.method == "POST";
    if applying { require_idle(repo)?; }
    let reviewed_head = head(repo)?;
    let checkout = current_ref(repo);
    if applying && (reviewed_head != r.get("head")? || checkout != r.get("currentRef")?) {
        return Err(STALE_CHECKOUT.into());
    }
    let refs = if reviewed_head.is_empty() {
        String::new()
    } else {
        run(repo, &["for-each-ref", &format!("--merged={reviewed_head}"), "--sort=refname",
            "--format=%(refname)%00%(refname:short)%00%(objectname)%00%(upstream:short)%00%(committerdate:short)%00%(subject)%00%(symref)%00%(worktreepath)%00",
            "refs/heads"])?
    };
    let candidates = cleanup_candidates(&refs, &checkout)?;
    if !applying {
        let branches = candidates.iter().map(|branch| format!(
            "{{\"ref\":{},\"name\":{},\"oid\":{},\"upstream\":{},\"date\":{},\"subject\":{}}}",
            json(branch.reference), json(branch.name), json(branch.oid), json(branch.upstream), json(branch.date), json(branch.subject)
        )).collect::<Vec<_>>();
        return Ok(answer(JSON, format!("{{\"head\":{},\"currentRef\":{},\"branches\":[{}]}}",
            json(&reviewed_head), json(&checkout), branches.join(","))));
    }

    let body = std::str::from_utf8(&r.body).map_err(|_| "Enter UTF-8 branch selections.")?;
    let fields: Vec<_> = body.split('\0').take(2 * MAX_BRANCHES + 1).collect();
    let pairs = fields.chunks_exact(2);
    if !pairs.remainder().is_empty() || !(1..=MAX_BRANCHES).contains(&pairs.len()) {
        return Err(format!("Select between 1 and {MAX_BRANCHES} branches by full ref and hash."));
    }
    let mut distinct = std::collections::HashSet::new();
    for pair in pairs.clone() {
        let (reference, oid) = (pair[0], pair[1]);
        if !reference.starts_with("refs/heads/") || !full_oid(oid) {
            return Err("Select local branches by full ref and hash.".into());
        }
        if !distinct.insert(reference) { return Err("Select each branch only once.".into()); }
        if !candidates.iter().any(|branch| branch.reference == reference && branch.oid == oid) {
            return Err(format!("Branch {reference} changed or is no longer eligible. Refresh and review the branches again."));
        }
    }
    if head(repo)? != reviewed_head || current_ref(repo) != checkout {
        return Err(STALE_CHECKOUT.into());
    }

    let mut deleted = Vec::new();
    let mut failed = Vec::new();
    for pair in pairs {
        let (reference, oid) = (pair[0], pair[1]);
        let result = (|| {
            require_idle(repo)?;
            if head(repo)? != reviewed_head || current_ref(repo) != checkout {
                return Err(STALE_CHECKOUT.into());
            }
            if run(repo, &["symbolic-ref", "--quiet", reference]).is_ok()
                || action_revision(repo, reference)? != oid {
                return Err("The branch changed after review.".into());
            }
            let name = reference.strip_prefix("refs/heads/").ok_or("Choose a local branch.")?;
            delete_local_branch(repo, name, oid, &reviewed_head, &checkout)
        })();
        match result {
            Ok(()) => deleted.push(reference.to_owned()),
            Err(error) => failed.push(format!("{{\"ref\":{},\"error\":{}}}", json(reference), json(&error))),
        }
    }
    Ok(answer(JSON, format!("{{\"deleted\":{},\"failed\":[{}]}}", strings(&deleted), failed.join(","))))
}

pub(super) fn handle(repo: &Path, r: &Request) -> Result<Response> {
    let op = r.get("op")?;
    if matches!(op, "cherry-pick-series" | "cherry-pick-to-branch" | "revert-series" | "export-series") {
        return commit_series(repo, r, op);
    }
    if op == "cleanup-branches" { return cleanup_branches(repo, r); }
    if r.method == "GET" {
        return match op {
            "state" => state(repo, r),
            "conflict" => inspect_conflict(repo, r.get("file")?),
            "conflict-diff" => conflict_diff(repo, r),
            "branch-tips" | "branch-members" => {
                let reference = r.get("ref")?;
                if !full_oid(reference) { return Err("Choose a commit by its full hash.".into()); }
                let oid = revision(repo, reference)?;
                let branches = if op == "branch-members" { branch_members(repo, &oid)? }
                    else { branch_targets(&branch_refs(repo, &["--points-at", &oid])?, |_| true) };
                Ok(answer(JSON, format!("{{\"branches\":{branches}}}")))
            }
            "resolve" => {
                let oid = action_revision(repo, r.get("ref")?)?;
                let message = run(repo, &["show", "-s", "--format=%B", &oid, "--"])?;
                Ok(answer(JSON, format!("{{\"oid\":{},\"message\":{}}}", json(&oid), json(message.trim_end_matches('\n')))))
            }
            _ => Err("Unknown action query.".into()),
        };
    }
    match op {
        "abort-cherry-pick" => abort_cherry_pick(repo, r)?,
        "recover" => {
            if recover(repo, r)? {
                return Ok(answer(JSON, "{\"ok\":true,\"paused\":true}".into()));
            }
            if operation(repo)?.is_empty() { network::finish_rebase_progress(repo); }
        }
        "resolve-conflict" => resolve_conflict(repo, r)?,
        _ => mutate(repo, r, op)?,
    }
    Ok(answer(JSON, "{\"ok\":true}".into()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn deleting_a_branch_with_a_ref_prefix_preserves_its_short_namesake() {
        struct Fixture(PathBuf);
        impl Drop for Fixture {
            fn drop(&mut self) { let _ = fs::remove_dir_all(&self.0); }
        }
        let timestamp = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos();
        let path = std::env::temp_dir().join(format!("branchwork-cleanup-{}-{timestamp}", std::process::id()));
        fs::create_dir(&path).unwrap();
        let fixture = Fixture(path);
        let repo = fixture.0.as_path();
        run(repo, &["init", "-b", "main"]).unwrap();
        run(repo, &["-c", "user.name=Test", "-c", "user.email=test@example.test",
            "-c", "commit.gpgSign=false", "commit", "--allow-empty", "-m", "Base"]).unwrap();
        run(repo, &["branch", "topic"]).unwrap();
        run(repo, &["branch", "refs/heads/topic"]).unwrap();
        let target = head(repo).unwrap();
        let reference = "refs/heads/refs/heads/topic";
        delete_branch(repo, reference, &target, &target, &current_ref(repo)).unwrap();
        assert!(run(repo, &["show-ref", "--verify", "refs/heads/topic"]).is_ok());
        assert!(run(repo, &["show-ref", "--verify", reference]).is_err());
    }
}

// Two batched reads keep branch decoration independent of the number of rows.
// Match merged tips by object ID so a ref moving between reads cannot inherit
// another commit's reachability. Worktree paths may themselves contain newlines.
pub(super) fn branch_summary(repo: &Path) -> Result<Response> {
    let head = head(repo)?;
    let merged = if head.is_empty() { String::new() } else {
        run(repo, &["for-each-ref", "--merged", &head, "--format=%(objectname)", "refs/heads", "refs/remotes"])?
    };
    let merged: std::collections::HashSet<_> = merged.lines().collect();
    let rows = checked(cmd(repo).env("LC_ALL", "C").args([
        "for-each-ref", "--format=%(refname)%00%(objectname)%00%(symref)%00%(upstream)%00%(upstream:track,nobracket)%00%(worktreepath)%00",
        "refs/heads", "refs/remotes",
    ]).output().map_err(|e| e.to_string())?)?;
    let mut branches = Vec::new();
    for row in rows.split_terminator("\0\n") {
        let fields: Vec<_> = row.split('\0').collect();
        let [reference, oid, "", upstream, track, worktree] = fields.as_slice() else { continue };
        let mut counts = String::new();
        if !upstream.is_empty() && *track != "gone" {
            let (mut ahead, mut behind) = (0u64, 0u64);
            for part in track.split(", ") {
                if let Some(n) = part.strip_prefix("ahead ") { ahead = n.parse().unwrap_or_default(); }
                if let Some(n) = part.strip_prefix("behind ") { behind = n.parse().unwrap_or_default(); }
            }
            counts = format!(r#","ahead":{ahead},"behind":{behind}"#);
        }
        branches.push(format!(
            r#"{{"ref":{},"oid":{},"merged":{},"worktree":{}{counts}}}"#,
            json(reference), json(oid), merged.contains(oid), json(worktree)
        ));
    }
    Ok(answer(JSON, format!(r#"{{"head":{},"branches":[{}]}}"#, json(&head), branches.join(","))))
}
