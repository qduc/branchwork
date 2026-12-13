use super::*;

enum Mode { Soft, Mixed, Keep, Hard }

impl Mode {
    fn parse(mode: &str) -> Result<Self> {
        match mode {
            "soft" => Ok(Self::Soft),
            "mixed" => Ok(Self::Mixed),
            "keep" => Ok(Self::Keep),
            "hard" => Ok(Self::Hard),
            _ => Err("Choose a reset mode.".into()),
        }
    }

    fn flag(&self) -> &str {
        match self {
            Self::Soft => "--soft", Self::Mixed => "--mixed",
            Self::Keep => "--keep", Self::Hard => "--hard",
        }
    }
}

struct Review {
    head: String, branch: String, target: String, token: String,
    changed: Vec<String>, local: Vec<String>, staged: usize, unstaged: usize, staged_after: usize,
}

fn guard_worktree(repo: &Path, target: &str) -> Result<()> {
    rewrite::require_full_checkout(repo, "Reset")?;
    let mut paths = String::new();
    for cached in [true, false] {
        let mut args = diff_args();
        args.insert(0, "core.fsmonitor=false");
        args.insert(0, "-c");
        args.extend(["--no-patch", "--raw", "-z", "--ignore-submodules=dirty"]);
        if cached { args.push("--cached"); }
        args.extend([target, "--"]);
        let raw = run(repo, &args)?;
        let mut entries = raw.split_terminator('\0');
        while let Some(header) = entries.next() {
            if header.split_ascii_whitespace().take(2).any(|mode| matches!(mode, "160000" | ":160000")) {
                return Err("This reset changes a submodule link. Reset the submodule separately before changing its parent checkout.".into());
            }
            let path = entries.next().ok_or("Git returned an incomplete path.")?;
            paths.push_str(path);
            paths.push('\0');
        }
    }
    rewrite::guard_untracked_paths(repo, "Reset", &paths)?;
    rewrite::guard_ignored_paths(repo, "Reset", || Ok(paths))
}

fn review(repo: &Path, reference: &str, mode: &Mode) -> Result<Review> {
    actions::require_idle(repo)?;
    let head = actions::head(repo)?;
    if head.is_empty() { return Err("Create the first commit before resetting the checkout.".into()); }
    let branch = actions::current_ref(repo);
    let target = actions::action_revision(repo, reference)?;
    let mut status_command = cmd(repo);
    status_command.args(["-c", "core.fsmonitor=false"]);
    let status = read_status_command(status_command, None, true)?;
    let staged = status.staged.len();
    let unstaged = status.unstaged.len().saturating_sub(status.new.len());
    let untracked: std::collections::HashSet<_> = status.new.into_iter().collect();
    let local: std::collections::BTreeSet<_> = status.staged.into_iter()
        .chain(status.unstaged.into_iter().filter(|path| !untracked.contains(path))).collect();
    // --keep protects worktree edits, but can still replace a staged-only
    // version of a file even when it is outside the reset's changed paths.
    if matches!(mode, Mode::Mixed | Mode::Keep) && staged > 0 {
        let name = if matches!(mode, Mode::Keep) { "Keep" } else { "Mixed" };
        return Err(format!("{name} reset replaces the staging area. Commit or stash your staged changes first, or use Soft to keep them staged."));
    }
    if matches!(mode, Mode::Keep | Mode::Hard) { guard_worktree(repo, &target)?; }
    let changed = nul_list(&run(repo, &["diff", "--no-renames", "--name-only", "-z", &head, &target, "--"])?);
    let staged_after = if matches!(mode, Mode::Soft) {
        let paths = run(repo, &["diff", "--cached", "--no-renames", "--name-only", "-z", "--ignore-submodules=dirty", &target, "--"])?;
        paths.split_terminator('\0').count()
    } else { 0 };
    let mut scope = vec![repo.to_string_lossy().into_owned(), head.clone(), branch.clone(), target.clone(), mode.flag().to_owned(),
        staged.to_string(), unstaged.to_string()];
    if matches!(mode, Mode::Hard) {
        for cached in [true, false] {
            let mut args = diff_args();
            args.insert(0, "core.fsmonitor=false");
            args.insert(0, "-c");
            args.extend(["--binary", "--full-index", "--ignore-submodules=dirty"]);
            if cached { args.push("--cached"); }
            args.push("--");
            scope.push(patch_pages::diff_token(repo, &args)?);
        }
    }
    let token = with_input(repo, &["hash-object", "--stdin"], scope.join("\0").as_bytes())?.trim().to_owned();
    Ok(Review {head, branch, target, token, changed, local:local.into_iter().collect(), staged, unstaged, staged_after})
}

fn save_local_edits(repo: &Path, reference: &str, mode: &Mode, plan: &Review) -> Result<Option<String>> {
    if !matches!(mode, Mode::Hard) || plan.staged + plan.unstaged == 0 { return Ok(None); }
    // Create the rescue commit first, without cleaning the user's checkout.
    let label = format!("Before Branchwork reset to {}", &plan.target[..12]);
    let stash = run(repo, &["--no-literal-pathspecs", "-c", "core.fsmonitor=false", "stash", "create", &label])?;
    let stash = stash.trim();
    if !full_oid(stash) { return Err("Git could not save the tracked edits. Reset stopped before changing any files.".into()); }
    if review(repo, reference, mode)?.token != plan.token {
        return Err("Tracked files changed while saving the backup. Review the reset again.".into());
    }
    run(repo, &["stash", "store", "-m", &label, stash])?;
    Ok(Some(stash.to_owned()))
}

pub(super) fn handle(repo: &Path, request: &Request) -> Result<Response> {
    let mode = Mode::parse(request.get("mode")?)?;
    let reference = request.get("ref")?;
    let mut plan = review(repo, reference, &mode)?;
    if request.method == "GET" {
        let count = plan.changed.len();
        let local_count = plan.local.len();
        plan.changed.truncate(100);
        plan.local.truncate(100);
        return Ok(answer(JSON, format!(
            "{{\"head\":{},\"branch\":{},\"target\":{},\"token\":{},\"changed\":{},\"count\":{count},\"local\":{},\"localCount\":{local_count},\"staged\":{},\"unstaged\":{},\"stagedAfter\":{}}}",
            json(&plan.head), json(&plan.branch), json(&plan.target), json(&plan.token), strings(&plan.changed),
            strings(&plan.local), plan.staged, plan.unstaged, plan.staged_after,
        )));
    }
    if !request.body.is_empty() || request.get("token")? != plan.token {
        return Err("The checkout changed. Review this reset again.".into());
    }
    let stash = save_local_edits(repo, reference, &mode, &plan)?;
    let stashed = stash.is_some();
    if actions::head(repo)? != plan.head || actions::current_ref(repo) != plan.branch
        || actions::action_revision(repo, reference)? != plan.target {
        return Err("The checkout changed. Review this reset again.".into());
    }
    let backed_up = plan.head != plan.target;
    if backed_up {
        let backup = rewrite::backup_ref(&plan.head);
        let transaction = format!("option no-deref\nupdate {backup} {}\nverify HEAD {}\n", plan.head, plan.head);
        with_input(repo, &["update-ref", "--stdin"], transaction.as_bytes())?;
    }
    let args = ["reset", mode.flag(), "--no-recurse-submodules", &plan.target];
    actions::execute(repo, &args, None).map_err(|error| {
        if stashed { format!("{error}\nThe saved tracked edits are available in Stashes.") } else { error }
    })?;
    let stash = stash.as_deref().map_or("null".to_owned(), json);
    Ok(answer(JSON, format!("{{\"backedUp\":{backed_up},\"stashed\":{stashed},\"stash\":{stash}}}")))
}
