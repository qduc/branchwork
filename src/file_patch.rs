use super::*;

const MAX_PATCH_BYTES: usize = 64 * 1024 * 1024;

fn append_patch(repo: &Path, args: &[&str], untracked: bool, patch: &mut Vec<u8>) -> Result<()> {
    let (mut output, oversized) = patch_preview::bounded_output(repo, args, MAX_PATCH_BYTES - patch.len())?;
    if oversized { return Err("This patch exceeds 64 MiB. Export fewer files at a time.".into()); }
    if !(output.status.success() || untracked && output.status.code() == Some(1)) {
        return Err(String::from_utf8_lossy(&output.stderr).trim().into());
    }
    if untracked && args.last() == Some(&"./-") {
        // Git treats the bare '-' operand as stdin in --no-index mode.
        for (original, normalized) in [
            (&b"diff --git a/./- b/./-\n"[..], &b"diff --git a/- b/-\n"[..]),
            (&b"+++ b/./-\n"[..], &b"+++ b/-\n"[..]),
        ] {
            if let Some(line) = output.stdout.split_inclusive(|byte| *byte == b'\n').take(8)
                .scan(0, |offset, line| {
                    let start = *offset;
                    *offset += line.len();
                    Some((start, line))
                }).find_map(|(start, line)| (line == original).then_some(start)) {
                output.stdout.splice(line..line + original.len(), normalized.iter().copied());
            }
        }
    }
    if patch.is_empty() {
        *patch = output.stdout;
    } else {
        patch.extend(output.stdout);
    }
    Ok(())
}

fn tracked_patch(repo: &Path, paths: &[&str], area: &str, base: Option<&str>, patch: &mut Vec<u8>) -> Result<()> {
    let pathspecs: Vec<_> = paths.iter().flat_map(|path| exact_file_pathspecs(path)).collect();
    let mut args = diff_args();
    args.extend(["--binary", "--full-index", "--ignore-submodules=dirty"]);
    if area == "staged" { args.push("--cached"); }
    if let Some(base) = base { args.push(base); }
    args.push("--");
    use_file_pathspecs(&mut args, &pathspecs);
    append_patch(repo, &args, false, patch)
}

pub(super) fn handle(repo: &Path, request: &Request) -> Result<Response> {
    let area = request.get("area")?;
    let mut changed = read_status(repo, None, true)?;
    let available = match area {
        "staged" => &changed.staged,
        "unstaged" => &changed.unstaged,
        "working" => {
            changed.staged.extend(changed.unstaged);
            &changed.staged
        }
        _ => return Err("Choose staged, unstaged, or combined changes.".into()),
    };
    let files = index_ops::selected_files(&request.body, available)?;
    let new: std::collections::HashSet<_> = changed.new.iter().map(String::as_str).collect();
    let untracked = files.iter().copied().filter(|file| area != "staged" && new.contains(file));
    // A recreated file can be both a tracked deletion and a new file. The
    // combined patch emits the deletion from HEAD before the new file patch.
    let tracked: Vec<_> = files.iter().copied().filter(|file| area != "unstaged" || !new.contains(file)).collect();
    let base = if area == "working" {
        Some(match run(repo, &["rev-parse", "--verify", "--quiet", "HEAD"]) {
            Ok(head) => head.trim().to_owned(),
            Err(_) => empty_tree(repo)?,
        })
    } else { None };
    let mut patch = Vec::new();
    let (replaced, regular): (Vec<_>, Vec<_>) = tracked.iter().copied().partition(|path| {
        let prefix = format!("{path}/");
        tracked.iter().any(|other| other.starts_with(&prefix))
    });
    // Separately review a file replaced by a directory so its pathspec does
    // not exclude a selected descendant from the ordinary batch.
    for file in replaced {
        tracked_patch(repo, &[file], area, base.as_deref(), &mut patch)?;
    }
    if !regular.is_empty() {
        tracked_patch(repo, &regular, area, base.as_deref(), &mut patch)?;
    }
    for file in untracked {
        let mut args = diff_args();
        args.extend(["--binary", "--full-index", "--no-index", "--", "/dev/null", untracked_diff_path(repo, file)?]);
        let start = patch.len();
        append_patch(repo, &args, true, &mut patch)?;
        if patch.len() == start { return Err("An untracked file changed. Review the selection again.".into()); }
    }
    if patch.is_empty() { return Err("The selected files contain no exportable changes.".into()); }
    let token = with_input(repo, &["hash-object", "--stdin"], &patch)?;
    let token = token.trim();
    match request.get("mode")? {
        "review" => Ok(answer(JSON, format!("{{\"token\":{},\"bytes\":{}}}", json(token), patch.len()))),
        "download" if request.get("token")? == token => Ok(Response {
            kind: "application/octet-stream", code: "200 OK", data: patch,
        }),
        "download" => Err("The selected patch changed. Review the files again before exporting.".into()),
        _ => Err("Unknown patch export action.".into()),
    }
}
