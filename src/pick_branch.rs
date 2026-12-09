use super::*;

pub(super) fn destination(repo: &Path, reference: &str) -> Result<String> {
    let branch = reference.strip_prefix("refs/heads/").filter(|branch| !branch.is_empty())
        .ok_or("Choose a local branch.")?;
    if run(repo, &["check-ref-format", reference]).is_err()
        || run(repo, &["symbolic-ref", "--quiet", reference]).is_ok() {
        return Err("Choose a direct local branch.".into());
    }
    if actions::current_ref(repo) == reference {
        return Err("Use the regular cherry-pick for the current checkout.".into());
    }
    if !worktrees::branch_checkout(repo, branch)?.is_empty() {
        return Err(format!("{branch} is checked out in another worktree. Open that checkout to cherry-pick there."));
    }
    actions::action_revision(repo, reference)
}

pub(super) fn apply(repo: &Path, reference: &str, original: &str, commits: &[String]) -> Result<Response> {
    let scratch = rewrite::PreviewDir::create()?;
    let checkout = scratch.0.join("checkout");
    let path = checkout.to_str().ok_or("Git requires a UTF-8 path for the temporary checkout.")?;
    let branch = reference.strip_prefix("refs/heads/").ok_or("Choose a local branch.")?;
    let mut created = false;
    let result: Result<String> = (|| {
        run(repo, &["worktree", "add", "--detach", "--quiet", "--", path, original])?;
        created = true;
        let mut args = vec!["cherry-pick", "--allow-empty"];
        args.extend(commits.iter().map(String::as_str));
        actions::execute(&checkout, &args, None).map_err(|error| {
            let paths = run(&checkout, &["diff", "--name-only", "--diff-filter=U", "-z", "--"])
                .unwrap_or_default();
            if paths.is_empty() {
                return format!("Cherry-pick could not finish on {branch}. The destination branch is unchanged.\n{error}");
            }
            let mut files = paths.split_terminator('\0');
            let shown = files.by_ref().take(10).collect::<Vec<_>>().join(", ");
            let more = files.count();
            let extra = if more > 0 { format!(" and {more} more") } else { String::new() };
            format!("Cherry-pick conflicted on {branch}: {shown}{extra}. The destination branch is unchanged. To resolve the conflict while keeping your current edits, open or add a worktree for {branch} and cherry-pick there.")
        })?;
        let updated = actions::head(&checkout)?;
        run(repo, &["merge-base", "--is-ancestor", original, &updated])?;
        if destination(repo, reference)? != original {
            return Err("The destination branch moved during replay. No commits were applied to it.".into());
        }
        // Reserve the branch in the scratch checkout before updating its tip,
        // so Git prevents another worktree from checking it out during the update.
        actions::execute(&checkout, &["switch", "--no-guess", "--no-overwrite-ignore", "--", branch], None)?;
        if actions::current_ref(&checkout) != reference || actions::head(&checkout)? != original {
            return Err("The destination branch moved during replay. No commits were applied to it.".into());
        }
        run(&checkout, &["update-ref", "--no-deref", "-m", "Branchwork: cherry-pick to branch",
            reference, &updated, original])?;
        Ok(updated)
    })();
    let cleanup = if created || checkout.join(".git").exists() {
        run(repo, &["worktree", "remove", "--force", "--", path]).err()
    } else { None };
    let warning = cleanup.map(|detail| {
        let saved = scratch.preserve();
        format!("Git could not remove the temporary worktree at {}. {detail}", saved.join("checkout").display())
    });
    match result {
        Ok(updated) => Ok(answer(JSON, format!(
            "{{\"ok\":true,\"destination\":{},\"head\":{},\"warning\":{}}}",
            json(branch), json(&updated), warning.as_deref().map_or("null".into(), json)
        ))),
        Err(error) => Err(if let Some(warning) = warning { format!("{error}\n{warning}") } else { error }),
    }
}
