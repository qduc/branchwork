use super::*;

#[derive(Default)]
struct Worktree<'a> {
    path: &'a str,
    head: Option<&'a str>,
    branch: Option<&'a str>,
    bare: bool,
    locked: bool,
    prunable: bool,
    main: bool,
}

fn parse_list(data: &str) -> impl Iterator<Item = Worktree<'_>> {
    data.split("\0\0").enumerate().filter_map(|(index, entry)| {
        let mut fields = entry.split('\0');
        let path = fields.next()?.strip_prefix("worktree ")?;
        let mut worktree = Worktree {
            path,
            main: index == 0,
            ..Worktree::default()
        };
        for field in fields {
            let (key, value) = field.split_once(' ').unwrap_or((field, ""));
            match key {
                "HEAD" => worktree.head = Some(value),
                "branch" => {
                    worktree.branch = Some(value.strip_prefix("refs/heads/").unwrap_or(value))
                }
                "bare" => worktree.bare = true,
                "locked" => worktree.locked = true,
                "prunable" => worktree.prunable = true,
                _ => {}
            }
        }
        Some(worktree)
    })
}

pub(super) fn branch_checkout(repo: &Path, branch: &str) -> Result<String> {
    let output = run(repo, &["worktree", "list", "--porcelain", "-z"])?;
    let checkout = parse_list(&output).find(|worktree| worktree.branch == Some(branch));
    Ok(checkout.map_or_else(String::new, |worktree| worktree.path.to_owned()))
}

pub(super) fn list(repo: &Path, allowed_root: Option<&Path>) -> Result<String> {
    let output = run(repo, &["worktree", "list", "--porcelain", "-z"])?;
    let optional = |value: Option<&str>| value.map(json).unwrap_or_else(|| "null".into());
    let rows: Vec<_> = parse_list(&output)
        .map(|worktree| {
            let canonical = fs::canonicalize(worktree.path);
            let current = canonical.as_deref().is_ok_and(|path| path == repo);
            let missing = worktree.prunable || canonical.as_ref().is_err_and(|error| error.kind() == io::ErrorKind::NotFound);
            let openable = !current && !worktree.bare && !worktree.prunable && canonical.as_ref()
                .is_ok_and(|path| allowed_root.is_none_or(|root| path.starts_with(root)));
            let removable = openable && !worktree.main && !worktree.locked;
            format!(
                "{{\"path\":{},\"head\":{},\"branch\":{},\"current\":{},\"main\":{},\"bare\":{},\"locked\":{},\"prunable\":{},\"missing\":{missing},\"openable\":{openable},\"removable\":{removable}}}",
                json(worktree.path),
                optional(worktree.head),
                optional(worktree.branch),
                current,
                worktree.main,
                worktree.bare,
                worktree.locked,
                worktree.prunable,
            )
        })
        .collect();
    Ok(format!("[{}]", rows.join(",")))
}

pub(super) fn destination_path(path: &str, allowed_root: Option<&Path>) -> Result<PathBuf> {
    let path = Path::new(path);
    let name = path
        .file_name()
        .filter(|name| !name.as_encoded_bytes().contains(&0))
        .ok_or("Enter the full path of a new folder.")?;
    if !path.is_absolute() || path.components().any(|part| part == Component::ParentDir) {
        return Err("Enter the full path of a new folder without '..'.".into());
    }
    let parent = path
        .parent()
        .ok_or("Enter the full path of a new folder.")?;
    let parent = fs::canonicalize(parent)
        .map_err(|error| format!("Could not open destination parent: {error}"))?;
    if !parent.is_dir() {
        return Err("The destination parent must be a folder.".into());
    }
    if let Some(root) = allowed_root.filter(|root| !parent.starts_with(root)) {
        return Err(format!("Choose a new folder inside {}.", root.display()));
    }
    let target = parent.join(name);
    match fs::symlink_metadata(&target) {
        Ok(_) => Err("Choose a destination that does not exist yet.".into()),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(target),
        Err(error) => Err(format!("Could not check destination: {error}")),
    }
}

pub(super) fn mutate(
    repo: &Path,
    request: &Request,
    allowed_root: Option<&Path>,
) -> Result<PathBuf> {
    let path = std::str::from_utf8(&request.body).map_err(|_| "Enter a UTF-8 worktree path.")?;
    match request.get("op")? {
        "add" => add(repo, path, request, allowed_root),
        "remove" => remove(repo, path, request, allowed_root),
        _ => return Err("Unknown worktree operation.".into()),
    }
}

fn add(repo: &Path, path: &str, request: &Request, allowed_root: Option<&Path>) -> Result<PathBuf> {
    let target = destination_path(path, allowed_root)?;
    let reference = request.get("ref")?;
    let mut operation = cmd(repo);
    operation.args(["worktree", "add", "--no-guess-remote"]);
    let mut local_branch = None;
    let tip = if let Some(name) = request.query.get("newBranch") {
        if name.is_empty()
            || name.starts_with('-')
            || name.contains('\0')
            || run(repo, &["check-ref-format", "--branch", name])?.strip_suffix('\n') != Some(name)
        {
            return Err("Enter a literal new branch name.".into());
        }
        operation.args(["-b", name]);
        revision(repo, reference)?
    } else {
        match request.query.get("detached").map(String::as_str) {
            Some("1") => {
                operation.arg("--detach");
                revision(repo, reference)?
            }
            None | Some("0") => {
                let name = reference.strip_prefix("refs/heads/").unwrap_or(reference);
                if name.is_empty() || name.starts_with('-') || name == "HEAD" || name.contains('\0')
                {
                    return Err("Select an existing local branch.".into());
                }
                local_branch = Some(name);
                run(repo, &["show-ref", "--verify", "--hash", "--", &format!("refs/heads/{name}")])
                    .map_err(|_| "Select an existing local branch.")?.trim().to_owned()
            }
            _ => return Err("Invalid detached worktree option.".into()),
        }
    };
    if request.query.get("expected").is_some_and(|expected| expected != &tip) {
        return Err("The starting revision moved. Refresh worktrees and check the new tip.".into());
    }
    checked(
        operation
            .arg("--")
            .arg(&target)
            .arg(local_branch.unwrap_or(&tip))
            .output()
            .map_err(|error| error.to_string())?,
    )?;
    Ok(target)
}

pub(super) fn reviewed_checkout(repo: &Path, target: &Path, request: &Request) -> Result<()> {
    workspace::validate_checkout(target)?;
    let current = commit_checkout(target)?;
    if target == repo || workspace::common_dir(target)? != workspace::common_dir(repo)?
        || current.reference != request.get("currentRef")? || current.head != request.get("head")?
    {
        return Err("The worktree changed. Refresh the list and review its branch and commit again.".into());
    }
    Ok(())
}

fn remove(
    repo: &Path,
    path: &str,
    request: &Request,
    allowed_root: Option<&Path>,
) -> Result<PathBuf> {
    if path.is_empty() || path != request.get("confirm")? {
        return Err("Enter the exact worktree path to confirm removal.".into());
    }
    let output = run(repo, &["worktree", "list", "--porcelain", "-z"])?;
    let worktree = parse_list(&output)
        .find(|worktree| worktree.path == path)
        .ok_or("Select a listed worktree.")?;
    if worktree.main || worktree.bare || worktree.locked || worktree.prunable {
        return Err("Only an available, unlocked linked worktree can be removed.".into());
    }
    let target =
        fs::canonicalize(path).map_err(|error| format!("Could not open worktree: {error}"))?;
    if target == repo {
        return Err("Switch to another checkout before removing this worktree.".into());
    }
    if allowed_root.is_some_and(|root| !target.starts_with(root)) {
        return Err("This worktree is outside the configured workspace root.".into());
    }
    reviewed_checkout(repo, &target, request)?;
    actions::require_idle(&target)?;
    rewrite::protect_hidden_edits(&target, "Removing this worktree")?;
    if !run(
        &target,
        &[
            "-c", "core.fsmonitor=false",
            "status",
            "--porcelain",
            "-z",
            "--untracked-files=all",
            "--ignored=matching",
            "--ignore-submodules=none",
        ],
    )?
    .is_empty()
    {
        return Err("The worktree has modified, untracked or ignored files. Move or remove them before removing the worktree.".into());
    }
    if request.get("currentRef")?.is_empty() && !actions::referenced_commit(repo, request.get("head")?)? {
        return Err("This detached commit could be lost. Open the worktree and create a branch here before removing it.".into());
    }
    run(repo, &["worktree", "remove", "--", path])?;
    Ok(target)
}
