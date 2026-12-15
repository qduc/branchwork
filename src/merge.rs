use super::*;

// Git normalizes boolean aliases for us. Branch mergeOptions override merge.ff,
// and pull.ff is an explicit command-line choice when pulling.
fn mode(repo: &Path, reference: &str, pull: bool) -> Result<&'static str> {
    let branch = reference.strip_prefix("refs/heads/").ok_or("Check out a local branch first.")?;
    let key = format!("branch.{branch}.mergeoptions");
    let output = cmd(repo).args(["config", "--null", "--type=bool-or-str", "--get-regexp",
        r"^(merge\.ff|pull\.ff|branch\..*\.mergeoptions)$"]).output().map_err(|e| e.to_string())?;
    if output.status.code() == Some(1) { return Ok("--ff"); }
    let config = checked(output)?;
    let mut merge_ff = "true";
    let mut pull_ff = None;
    let mut options = "";
    for entry in config.split_terminator('\0') {
        let (name, value) = entry.split_once('\n').ok_or("Cannot read Git merge options.")?;
        match name {
            "merge.ff" => merge_ff = value,
            "pull.ff" if pull => pull_ff = Some(value),
            _ if name == key => options = value,
            _ => (),
        }
    }
    let mut ff = merge_ff;
    for option in options.split_ascii_whitespace() {
        match option {
            "--ff" => ff = "true",
            "--no-ff" => ff = "false",
            "--ff-only" => ff = "only",
            "--log" | "--no-log" | "--stat" | "--no-stat" | "--summary" | "--no-summary" |
            "--quiet" | "-q" | "--verbose" | "-v" | "--no-edit" | "--commit" | "--no-squash" |
            "--signoff" | "--no-signoff" | "--verify-signatures" | "--no-verify-signatures" => (),
            _ if option.starts_with("--log=") => (),
            _ => return Err(format!("Branchwork can't preview {option} in branch.{branch}.mergeOptions. Use Git to merge with these options.")),
        }
    }
    match pull_ff.unwrap_or(ff) {
        "true" => Ok("--ff"),
        "false" => Ok("--no-ff"),
        "only" => Ok("--ff-only"),
        _ => Err("Check merge.ff and pull.ff in your Git settings before merging.".into()),
    }
}

pub(super) fn review(repo: &Path, reference: &str, pull: bool) -> String {
    match mode(repo, reference, pull) {
        Ok(flag) => format!(",\"mergeMode\":{}", json(flag)),
        Err(reason) => format!(",\"mergeBlock\":{}", json(&reason)),
    }
}

pub(super) fn validate(repo: &Path, reference: &str, pull: bool, request: &Request) -> Result<&'static str> {
    let flag = mode(repo, reference, pull)?;
    if request.get("mergeMode")? != flag {
        return Err("Git merge settings changed. Review again before merging.".into());
    }
    Ok(flag)
}

pub(super) fn apply(repo: &Path, reference: &str, head: &str, target: &str, pull: bool, request: &Request) -> Result<()> {
    rewrite::guard_merge_checkout(repo, head, target)?;
    let mut flag = validate(repo, reference, pull, request)?;
    let mut commit = "--commit";
    let mut subject = None;
    if !pull {
        // Validate the reviewed Git default separately from this operation's override.
        if let Ok(choice) = request.get("mergeStrategy") {
            flag = match choice {
                "--ff" | "--no-ff" | "--ff-only" => choice,
                _ => return Err("Choose a valid fast-forward policy.".into()),
            };
        }
        if let Ok(choice) = request.get("mergeCommit") {
            if choice != "pause" || flag == "--ff-only" {
                return Err("Choose a merge commit to stop before committing.".into());
            }
            // --no-commit alone cannot stop a fast-forward.
            if flag == "--ff" && integration_paths::common_bases(repo, head, target)?.trim() == head {
                return Err("Choose Always create a merge commit to stop before committing.".into());
            }
            flag = "--no-ff";
            commit = "--no-commit";
        }
        // action_revision verified this exact ref. Use its name only for the message.
        let source = request.get("ref")?;
        if let Some(name) = source.strip_prefix("refs/heads/") {
            subject = Some(format!("Merge branch '{name}'"));
        } else if let Some(name) = source.strip_prefix("refs/remotes/") {
            subject = Some(format!("Merge remote-tracking branch '{name}'"));
        }
    }
    // Git can include a staged submodule pointer in a merge commit when
    // diff.ignoreSubmodules hides it from Git's own pre-merge check.
    if flag != "--ff-only" {
        let index = cmd(repo).args(["diff", "--cached", "--quiet", "--ignore-submodules=none", "--"])
            .output().map_err(|e| e.to_string())?;
        if index.status.code() == Some(1) {
            let bases = integration_paths::common_bases(repo, head, target)?;
            if bases.trim() != target && (flag == "--no-ff" || bases.trim() != head) {
                return Err("Commit or unstage your staged changes before creating a merge commit.".into());
            }
            flag = "--ff-only";
        } else {
            checked(index)?;
        }
    }
    let mut args = vec!["-c", "submodule.recurse=false", "merge", flag, "--no-edit",
        "--no-squash", commit, "--no-autostash", "--no-overwrite-ignore"];
    if let Some(message) = subject.as_deref() { args.extend(["-m", message]); }
    args.extend(["--", target]);
    actions::execute(repo, &args, None)
}
