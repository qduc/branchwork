use super::*;

// For binary changes the text preview contains a blob ID instead of patch data.
// Git reads the file through its normal conversion filters when writing the blob.
fn stage_binary(repo: &Path, file: &str, preview: &str) -> Result<()> {
    let index = preview.lines().find_map(|line| line.strip_prefix("index "))
        .and_then(|line| line.split_whitespace().next())
        .and_then(|ids| ids.split_once("..")).ok_or("Missing binary blob IDs.")?;
    if preview.lines().any(|line| line.starts_with("deleted file mode ")) {
        run(repo, &["update-index", "--force-remove", "--", file])?;
        return Ok(());
    }
    let path = repo.join(file);
    if !fs::symlink_metadata(&path).map_err(|e| e.to_string())?.is_file() {
        return Err("Choose a regular binary file.".into());
    }
    let parent = path.parent().ok_or("Invalid file path.")?.canonicalize().map_err(|e| e.to_string())?;
    if !parent.starts_with(repo) { return Err("File is outside the repository.".into()); }
    let blob = run(repo, &["hash-object", "-w", "--", file])?;
    let blob = blob.trim();
    if !blob.starts_with(index.1) {
        return Err("The binary content changed since preview. Refresh and try again.".into());
    }
    let mode = preview.lines().find_map(|line| line.strip_prefix("new file mode ")
        .or_else(|| line.strip_prefix("new mode "))).or_else(|| preview.lines()
        .find_map(|line| line.strip_prefix("index ")).and_then(|line| line.split_whitespace().nth(1)))
        .ok_or("Missing binary file mode.")?;
    if !matches!(mode, "100644" | "100755") { return Err("Unsupported binary file mode.".into()); }
    run(repo, &["update-index", "--add", "--cacheinfo", mode, blob, file])?;
    Ok(())
}

fn unstage_binary(repo: &Path, file: &str) -> Result<()> {
    // A staged addition on an unborn branch has no corresponding HEAD object.
    let has_head = cmd(repo).args(["rev-parse", "--verify", "--quiet", "HEAD"])
        .output().map_err(|e| e.to_string())?;
    let entry = if has_head.status.code() == Some(1) { String::new() } else {
        checked(has_head)?;
        run(repo, &["ls-tree", "-z", "HEAD", "--", file])?
    };
    if entry.is_empty() {
        run(repo, &["update-index", "--force-remove", "--", file])?;
    } else {
        let (info, name) = entry.trim_end_matches('\0').split_once('\t').ok_or("Invalid HEAD entry.")?;
        let fields = info.split_whitespace().collect::<Vec<_>>();
        if fields.len() != 3 || fields[1] != "blob" || name != file {
            return Err("The selected path is not a single file.".into());
        }
        run(repo, &["update-index", "--add", "--cacheinfo", fields[0], fields[2], file])?;
    }
    Ok(())
}

pub(super) fn handle(repo: &Path, r: &Request) -> Result<Response> {
    actions::require_idle(repo)?;
    if tree(repo)? != r.get("tree")? {
        return Err("The index changed. Refresh and review this file again.".into());
    }
    let op = r.get("op")?;
    let area = match op {
        "stage-file" => "unstaged",
        "unstage-file" | "unstage-hunk" => "staged",
        _ => return Err("Unknown index action.".into()),
    };
    let file = safe_file(r.get("file")?)?;
    let full = patch(repo, file, area)?;
    if full.as_bytes() != r.body {
        return Err("This patch changed. Refresh and review the file again.".into());
    }
    if full.lines().filter(|line| line.starts_with("diff --git ")).count() != 1 {
        return Err("This action requires a single file patch.".into());
    }
    let binary = full.lines().any(|line| line.starts_with("Binary files ") && line.ends_with(" differ"));
    if binary && op == "stage-file" {
        stage_binary(repo, file, &full)?;
    } else if binary && op == "unstage-file" {
        unstage_binary(repo, file)?;
    } else {
        let patch = if op == "unstage-hunk" {
            let index = r.get("hunk")?.parse().map_err(|_| "Invalid hunk number.")?;
            one_hunk(&full, index)?
        } else { full };
        let mut args = vec!["apply", "--cached", "--whitespace=nowarn"];
        if op != "stage-file" { args.push("--reverse"); }
        args.push("-");
        with_input(repo, &args, patch.as_bytes())?;
    }
    Ok(answer(JSON, "{\"ok\":true}".into()))
}
