use super::*;

pub(super) fn discard_unstaged(repo: &Path, request: &Request) -> Result<Response> {
    actions::require_idle(repo)?;
    let single = request.query.get("file").map(String::as_str);
    let mode = request.query.get("mode").map(String::as_str);
    let review_only = if single.is_some() {
        let is_get = request.method == "GET";
        if !is_get && !request.body.is_empty() {
            return Err("The file or checkout changed. Refresh and review the changes again.".into());
        }
        is_get
    } else {
        if request.method != "POST" {
            return Err("Missing file parameter.".into());
        }
        match mode {
            Some("review") => true,
            Some("apply") => false,
            _ => return Err("Unknown discard mode.".into()),
        }
    };
    let checkout = commit_checkout(repo)?;
    let index = tree(repo)?;
    if request.get("tree")? != index || request.get("head")? != checkout.head || request.get("currentRef")? != checkout.reference {
        return Err("The index or checkout changed. Refresh and review the changes again.".into());
    }
    let state = match single {
        Some(file) => status_for(repo, Some(safe_file(file)?))?,
        None => status(repo)?,
    };
    let files = match single {
        Some(file) => vec![safe_file(file)?],
        None => selected_files(&request.body, &state.unstaged)?,
    };
    let untracked: std::collections::HashSet<_> = state.new.iter().map(String::as_str).collect();
    let staged_set: std::collections::HashSet<_> = state.staged.iter().map(String::as_str).collect();
    let unstaged_codes: std::collections::HashMap<_, _> = state.unstaged.iter().map(String::as_str)
        .zip(state.unstaged_codes.chars()).collect();

    let mut pathspecs = Vec::with_capacity(files.len() * 2);
    for &file in &files {
        if !unstaged_codes.contains_key(file) || untracked.contains(file) {
            return Err(if single.is_some() {
                "Select a tracked file with unstaged changes."
            } else {
                "Select tracked files with unstaged changes."
            }.into());
        }
        // Restore must never remove an untracked file, directory, or symlink
        // obstructing an ancestor of a reviewed path.
        let path = Path::new(file);
        for ancestor in path.ancestors().skip(1).take_while(|path| !path.as_os_str().is_empty()) {
            match fs::symlink_metadata(repo.join(ancestor)) {
                Ok(meta) if meta.is_dir() => (),
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => (),
                _ => return Err("Move the item blocking this file’s parent folder before restoring it.".into()),
            }
        }
        match fs::symlink_metadata(repo.join(file)) {
            Ok(meta) if meta.is_file() || meta.is_symlink() => (),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => (),
            _ => return Err("Move the item blocking this file before restoring it.".into()),
        }
        pathspecs.extend(exact_file_pathspecs(file));
    }

    let mut entries = vec!["ls-files", "--stage", "-z", "--"];
    use_file_pathspecs(&mut entries, &pathspecs);
    let stage_output = run(repo, &entries)?;
    let mut tracked_entries = 0usize;
    for entry in stage_output.split_terminator('\0') {
        if !entry.starts_with("100644 ") && !entry.starts_with("100755 ") && !entry.starts_with("120000 ") {
            return Err("Discard supports tracked files and symbolic links.".into());
        }
        tracked_entries += 1;
    }
    if tracked_entries != files.len() {
        return Err("Discard supports tracked files and symbolic links.".into());
    }

    let mut diff = diff_args();
    if let Some(snapshot) = request.query.get("snapshot") {
        if single.is_some() {
            let mut displayed = diff.clone();
            displayed.push("--");
            use_file_pathspecs(&mut displayed, &pathspecs);
            if snapshot != &patch_pages::diff_token(repo, &displayed)? {
                return Err("The displayed patch changed. Refresh and review the changes again.".into());
            }
        }
    }
    diff.extend(["--full-index", "--"]);
    use_file_pathspecs(&mut diff, &pathspecs);
    let patch = patch_pages::diff_token(repo, &diff)?;
    if patch.ends_with(":0") || index != tree(repo)? || checkout != commit_checkout(repo)? {
        return Err("The file or checkout changed. Refresh and review the changes again.".into());
    }
    let mut token_parts: Vec<&str> = files.clone();
    token_parts.extend([checkout.reference.as_str(), checkout.head.as_str(), index.as_str(), patch.as_str()]);
    let token = patch_pages::token(token_parts.join("\0").as_bytes());
    if review_only {
        let any_staged = files.iter().any(|file| staged_set.contains(file));
        let head_short: String = checkout.head.chars().take(8).collect();
        let reviewed = files.iter().map(|&file| {
            let restore_from = if staged_set.contains(file) { "staged" } else { "head" };
            let status_code = unstaged_codes.get(file).copied().unwrap_or('M').to_string();
            format!(
                "{{\"path\":{},\"restoreFrom\":{},\"status\":{}}}",
                json(file), json(restore_from), json(&status_code)
            )
        }).collect::<Vec<_>>().join(",");
        return Ok(answer(JSON, format!(
            "{{\"token\":{},\"staged\":{any_staged},\"head\":{},\"files\":[{reviewed}]}}",
            json(&token), json(&head_short)
        )));
    }
    if request.get("token")? != token {
        return Err("The file or checkout changed. Refresh and review the changes again.".into());
    }
    if single.is_some() {
        let mut restore = vec!["restore", "--worktree", "--"];
        use_file_pathspecs(&mut restore, &pathspecs);
        run(repo, &restore)?;
    } else {
        with_input(
            repo,
            &["restore", "--worktree", "--pathspec-from-file=-", "--pathspec-file-nul"],
            files.join("\0").as_bytes(),
        )?;
    }
    Ok(answer(JSON, "{\"ok\":true}".into()))
}

pub(super) fn discard_hunk(repo: &Path, request: &Request) -> Result<Response> {
    actions::require_idle(repo)?;
    let review_only = request.method == "GET";
    if !review_only && !request.body.is_empty() {
        return Err("The file or checkout changed. Refresh and review the changes again.".into());
    }
    let file = safe_file(request.get("file")?)?;
    let hunk: usize = request.get("hunk")?.parse().map_err(|_| "Invalid hunk number.")?;
    let checkout = commit_checkout(repo)?;
    let index = tree(repo)?;
    if request.get("tree")? != index || request.get("head")? != checkout.head || request.get("currentRef")? != checkout.reference {
        return Err("The index or checkout changed. Refresh and review the changes again.".into());
    }
    let state = status_for(repo, Some(file))?;
    if !state.unstaged.iter().any(|path| path == file) || state.new.iter().any(|path| path == file) {
        return Err("Select a tracked file with unstaged changes.".into());
    }
    let (full, patch_index) = reviewed_patch(repo, request, file, "unstaged", Some(hunk))?;
    if full.lines().filter(|line| line.starts_with("diff --git ")).count() != 1 {
        return Err("This action requires a single file patch.".into());
    }
    let header = full.split_once("\n@@ ").map(|(h, _)| h).unwrap_or(&full);
    if header.lines().any(|line| {
        line.starts_with("Binary files ")
            || line.starts_with("old mode ")
            || line.starts_with("new mode ")
            || line.starts_with("--- /dev/null")
            || line.starts_with("+++ /dev/null")
    }) {
        return Err("Discard hunk supports modified tracked text files. Discard the whole file instead.".into());
    }
    let patch = one_hunk(&full, patch_index)?;
    let hunk_header = patch.lines().find(|line| line.starts_with("@@ ")).unwrap_or("");
    if index != tree(repo)? || checkout != commit_checkout(repo)? {
        return Err("The file or checkout changed. Refresh and review the changes again.".into());
    }
    let hunk_str = hunk.to_string();
    let token = patch_pages::token([
        file, &hunk_str, &checkout.reference, &checkout.head, &index, &patch,
    ].join("\0").as_bytes());
    if review_only {
        let staged = state.staged.iter().any(|path| path == file);
        let head_short: String = checkout.head.chars().take(8).collect();
        return Ok(answer(JSON, format!(
            "{{\"token\":{},\"staged\":{staged},\"head\":{},\"header\":{}}}",
            json(&token), json(&head_short), json(hunk_header)
        )));
    }
    if request.get("token")? != token {
        return Err("The file or checkout changed. Refresh and review the changes again.".into());
    }
    with_input(repo, &["apply", "--reverse", "--whitespace=nowarn", "-"], patch.as_bytes())?;
    Ok(answer(JSON, "{\"ok\":true}".into()))
}

pub(super) fn delete_untracked(repo: &Path, request: &Request) -> Result<Response> {
    actions::require_idle(repo)?;
    let single = request.query.get("file").map(String::as_str);
    let mode = request.query.get("mode").map(String::as_str);
    let review_only = if single.is_some() {
        let is_get = request.method == "GET";
        if !is_get && !request.body.is_empty() {
            return Err("The file or checkout changed. Refresh and review the changes again.".into());
        }
        is_get
    } else {
        if request.method != "POST" {
            return Err("Missing file parameter.".into());
        }
        match mode {
            Some("review") => true,
            Some("apply") => false,
            _ => return Err("Unknown delete mode.".into()),
        }
    };
    let checkout = commit_checkout(repo)?;
    let index = tree(repo)?;
    if request.get("tree")? != index || request.get("head")? != checkout.head || request.get("currentRef")? != checkout.reference {
        return Err("The index or checkout changed. Refresh and review the changes again.".into());
    }
    let state = match single {
        Some(file) => status_for(repo, Some(safe_file(file)?))?,
        None => status(repo)?,
    };
    let files = match single {
        Some(file) => vec![safe_file(file)?],
        None => selected_files(&request.body, &state.new)?,
    };
    let untracked: std::collections::HashSet<_> = state.new.iter().map(String::as_str).collect();
    let repo_root = repo.canonicalize().map_err(|e| e.to_string())?;
    let mut fingerprints = Vec::with_capacity(files.len());
    let mut details = Vec::with_capacity(files.len());
    for &file in &files {
        if !untracked.contains(file) {
            return Err(if single.is_some() {
                "Select an untracked file to delete."
            } else {
                "Select untracked files to delete."
            }.into());
        }
        let target = repo.join(file);
        let meta = fs::symlink_metadata(&target)
            .map_err(|_| "The untracked file no longer exists. Refresh and review again.")?;
        let is_symlink = meta.file_type().is_symlink();
        if !meta.is_file() && !is_symlink {
            return Err("Delete supports untracked files and symbolic links.".into());
        }
        let parent = target.parent().ok_or("Invalid file path.")?.canonicalize().map_err(|e| e.to_string())?;
        if !parent.starts_with(&repo_root) {
            return Err("File is outside the repository.".into());
        }
        let content_token = if is_symlink {
            let link = fs::read_link(&target).map_err(|e| e.to_string())?;
            patch_pages::token(link.to_string_lossy().as_bytes())
        } else {
            let bytes = fs::read(&target).map_err(|e| e.to_string())?;
            patch_pages::token(&bytes)
        };
        fingerprints.push(format!("{file}\t{is_symlink}\t{content_token}"));
        details.push((file, meta.len(), is_symlink));
    }
    if index != tree(repo)? || checkout != commit_checkout(repo)? {
        return Err("The file or checkout changed. Refresh and review the changes again.".into());
    }
    let mut token_parts: Vec<&str> = fingerprints.iter().map(String::as_str).collect();
    token_parts.extend([checkout.reference.as_str(), checkout.head.as_str(), index.as_str()]);
    let token = patch_pages::token(token_parts.join("\0").as_bytes());
    if review_only {
        let items = details.iter().map(|(file, bytes, symlink)| {
            format!("{{\"path\":{},\"bytes\":{bytes},\"symlink\":{symlink}}}", json(file))
        }).collect::<Vec<_>>().join(",");
        return Ok(answer(JSON, format!("{{\"token\":{},\"files\":[{items}]}}", json(&token))));
    }
    if request.get("token")? != token {
        return Err("The untracked file changed after review. Refresh and review again.".into());
    }
    for &file in &files {
        fs::remove_file(repo.join(file)).map_err(|e| format!("Could not delete {file}: {e}"))?;
    }
    Ok(answer(JSON, "{\"ok\":true}".into()))
}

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
    if matches!(op, "stage-batch" | "unstage-batch") {
        return batch(repo, r, op == "stage-batch");
    }
    if r.query.contains_key("head") { reviewed_checkout(repo, r)?; }
    let area = match op {
        "stage-file" | "stage-lines" => "unstaged",
        "unstage-file" | "unstage-hunk" | "unstage-lines" => "staged",
        _ => return Err("Unknown index action.".into()),
    };
    let file = safe_file(r.get("file")?)?;
    let hunk = if matches!(op, "stage-lines" | "unstage-lines" | "unstage-hunk") {
        Some(r.get("hunk")?.parse().map_err(|_| "Invalid hunk number.")?)
    } else { None };
    let (full,index) = reviewed_patch(repo, r, file, area, hunk)?;
    if full.lines().filter(|line| line.starts_with("diff --git ")).count() != 1 {
        return Err("This action requires a single file patch.".into());
    }
    if matches!(op, "stage-lines" | "unstage-lines") {
        let patch = selected_lines(&full, index, r.get("lines")?, op == "unstage-lines")?;
        with_input(repo, &["apply", "--cached", "--whitespace=nowarn", "-"], patch.as_bytes())?;
        return Ok(answer(JSON, "{\"ok\":true}".into()));
    }
    let binary = full.lines().any(|line| line.starts_with("Binary files ") && line.ends_with(" differ"));
    if binary && op == "stage-file" {
        stage_binary(repo, file, &full)?;
    } else if binary && op == "unstage-file" {
        unstage_binary(repo, file)?;
    } else {
        let patch = if op == "unstage-hunk" {
            one_hunk(&full, index)?
        } else { full };
        let mut args = vec!["apply", "--cached", "--whitespace=nowarn"];
        if op != "stage-file" { args.push("--reverse"); }
        args.push("-");
        with_input(repo, &args, patch.as_bytes())?;
    }
    index_result(repo, r)
}

// Record the post-write tree for a guarded undo. A successful index mutation
// stays successful even when its optional undo snapshot cannot be recorded.
fn index_result(repo: &Path, r: &Request) -> Result<Response> {
    if r.query.get("returnTree").is_some_and(|value| value == "1") {
        if let Ok(oid) = tree(repo) {
            return Ok(answer(JSON, format!(r#"{{"ok":true,"tree":{}}}"#, json(&oid))));
        }
    }
    Ok(answer(JSON, r#"{"ok":true}"#.into()))
}

pub(super) fn selected_files<'a>(body: &'a [u8], available: &[String]) -> Result<Vec<&'a str>> {
    let files = matching_files(body, available)?;
    if files.len() > 200 {
        return Err("Choose between 1 and 200 files.".into());
    }
    Ok(files)
}

fn matching_files<'a>(body: &'a [u8], available: &[String]) -> Result<Vec<&'a str>> {
    let selection = std::str::from_utf8(body).map_err(|_| "Choose UTF-8 file paths.")?;
    let files = selection.split('\0').map(safe_file).collect::<Result<Vec<_>>>()?;
    let available: std::collections::HashSet<_> = available.iter().map(String::as_str).collect();
    let mut unique = std::collections::HashSet::new();
    for file in &files {
        if !available.contains(file) || !unique.insert(*file) {
            return Err("The selected files changed. Refresh and review the selection again.".into());
        }
    }
    Ok(files)
}

fn reviewed_checkout(repo: &Path, request: &Request) -> Result<CommitCheckout> {
    let checkout = commit_checkout(repo)?;
    if let Some(head) = request.query.get("head") {
        if head != &checkout.head || request.get("currentRef")? != checkout.reference {
            return Err("The branch or HEAD changed. Refresh and review the files again.".into());
        }
    }
    Ok(checkout)
}

fn batch(repo: &Path, request: &Request, stage: bool) -> Result<Response> {
    let changed = status(repo)?;
    let available = if stage { changed.unstaged } else { changed.staged };
    let files = matching_files(&request.body, &available)?;
    if let Some(path) = request.query.get("file") {
        if !files.contains(&path.as_str()) {
            return Err("The reviewed file is no longer selected.".into());
        }
        reviewed_patch(repo, request, path, if stage { "unstaged" } else { "staged" }, None)?;
    }
    let checkout = reviewed_checkout(repo, request)?;
    let selected: HashSet<_> = files.iter().copied().collect();
    if stage {
        if files.iter().any(|file| fs::symlink_metadata(repo.join(file)).is_ok_and(|metadata| metadata.is_dir())) {
            return Err("Stage directories or submodules individually.".into());
        }
        // Adding a file can silently evict its indexed ancestors or descendants.
        // Compare against the actual index, including staged-only versions.
        // "ls-files --killed" can miss an ancestor several directories above.
        let mut roots = changed.new.iter().filter(|path| selected.contains(path.as_str()))
            .filter_map(|path| path.split('/').next());
        if let Some(root) = roots.next() {
            let parents: HashSet<_> = files.iter()
                .flat_map(|path| path.match_indices('/').map(|(i, _)| &path[..i])).collect();
            // A literal top-level path includes every possible conflict below
            // it. Limit the index scan for a file or group under one root.
            let mut args = vec!["ls-files", "--cached", "-z"];
            if roots.all(|other| other == root) { args.extend(["--", root]); }
            let index = run(repo, &args)?;
            for path in index.split_terminator('\0') {
                if selected.contains(path) { continue; }
                if parents.contains(path) || path.match_indices('/').any(|(i, _)| selected.contains(&path[..i])) {
                    return Err(format!("Staging this selection would remove {path}. Review and stage its deletion first."));
                }
            }
        }
        with_input(repo, &["add", "-A", "--pathspec-from-file=-", "--pathspec-file-nul"], &request.body)?;
    } else {
        // A directory-to-file replacement has to be unstaged as a unit. A
        // literal restore pathspec for its parent can also match its children.
        let staged: std::collections::HashSet<_> = available.iter().map(String::as_str).collect();
        for path in &available {
            for (separator, _) in path.match_indices('/') {
                let ancestor = &path[..separator];
                if staged.contains(ancestor) && selected.contains(ancestor) != selected.contains(path.as_str()) {
                    return Err("Unstage the file and directory replacement together.".into());
                }
            }
        }
        let source = if checkout.head.is_empty() {
            with_input(repo, &["mktree"], b"")?.trim().to_owned()
        } else {
            checkout.head
        };
        with_input(repo, &["restore", "--staged", "--source", &source, "--pathspec-from-file=-", "--pathspec-file-nul"], &request.body)?;
    }
    index_result(repo, request)
}

fn selected_lines(full: &str, hunk: usize, indices: &str, reverse: bool) -> Result<String> {
    let header = full.split_once("\n@@ ").map(|(header, _)| header).unwrap_or(full);
    let unsupported = || "Select a whole hunk for new, deleted, or mode-changing files.".to_owned();
    if !header.lines().any(|line| line.starts_with("index ") &&
        matches!(line.split_whitespace().last(), Some("100644" | "100755"))) ||
       header.lines().any(|line| line.starts_with("old mode ") || line.starts_with("new mode ") ||
           line.starts_with("--- /dev/null") || line.starts_with("+++ /dev/null")) {
        return Err(unsupported());
    }
    let selected = indices.split(',').map(|index| index.parse::<usize>().map_err(|_| "Invalid selected patch line."))
        .collect::<std::result::Result<std::collections::BTreeSet<_>, _>>()?;
    if selected.len() > 200 { return Err("Choose up to 200 changed lines.".into()); }
    let patch = one_hunk(full, hunk)?;
    let mut lines = patch.split_inclusive('\n');
    let prefix = lines.by_ref().take_while(|line| !line.starts_with("--- "))
        .filter(|line| !line.starts_with("index ")).collect::<String>();
    // The paths stay on their original sides. This operation only accepts same-path text diffs.
    let paths = header.lines().filter(|line| line.starts_with("--- ") || line.starts_with("+++ "))
        .collect::<Vec<_>>();
    if paths.len() != 2 { return Err(unsupported()); }
    let header = lines.find(|line| line.starts_with("@@ ")).ok_or("Missing text hunk.")?;
    let range = header.split_whitespace().nth(if reverse { 2 } else { 1 }).ok_or("Invalid text hunk.")?;
    let start = range.get(1..).and_then(|value| value.split(',').next())
        .and_then(|value| value.parse::<usize>().ok()).ok_or("Invalid text hunk position.")?;
    let mut old_count = 0;
    let mut new_count = 0;
    let mut applied = 0;
    let mut body = String::new();
    for (index, line) in lines.enumerate() {
        let (marker, text) = line.split_at_checked(1).ok_or("Invalid text hunk.")?;
        let marker = match (marker, reverse) {
            ("+", true) | ("-", false) => '-',
            ("-", true) | ("+", false) => '+',
            (" ", _) => ' ',
            _ => return Err("Select a whole hunk when the patch has no final newline.".into()),
        };
        let chosen = selected.contains(&index);
        if chosen {
            if marker == ' ' { return Err("Choose added or removed lines.".into()); }
            applied += 1;
        }
        let output = match (marker, chosen) {
            ('+', false) => continue,
            ('-', false) => ' ',
            _ => marker,
        };
        old_count += usize::from(output != '+');
        new_count += usize::from(output != '-');
        body.push(output);
        body.push_str(text);
    }
    if applied == 0 || applied != selected.len() {
        return Err("The selected lines no longer match this hunk.".into());
    }
    let new_start = if old_count == 0 { start.saturating_add(1) }
        else if new_count == 0 { start.saturating_sub(1) } else { start };
    Ok(format!("{prefix}{}\n{}\n@@ -{start},{old_count} +{new_start},{new_count} @@\n{body}", paths[0], paths[1]))
}
