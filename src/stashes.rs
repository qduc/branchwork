use super::*;

fn list(repo: &Path) -> Result<Vec<(String,String,String)>> {
    let text = run(repo, &["stash","list","--format=%H%x00%gd%x00%gs"])?;
    text.lines().map(|line| {
        let mut fields = line.splitn(3,'\0');
        Ok((fields.next().unwrap_or("").into(), fields.next().ok_or("Missing stash reference.")?.into(),
            fields.next().ok_or("Missing stash summary.")?.into()))
    }).collect()
}

fn selected(repo: &Path, id: &str) -> Result<()> {
    if full_oid(id) && list(repo)?.iter().any(|(oid,_,_)| oid == id) { return Ok(()); }
    Err("This stash is no longer listed. Refresh and select a stash.".into())
}

fn selected_slot(repo: &Path, id: &str, slot: &str) -> Result<()> {
    if full_oid(id) && list(repo)?.iter().any(|(oid, current, _)| oid == id && current == slot) {
        return Ok(());
    }
    Err("The stash list changed. Refresh and select the stash again.".into())
}

fn digest(repo: &Path, bytes: &[u8]) -> Result<String> {
    Ok(with_input(repo, &["hash-object","--stdin"],bytes)?.trim().into())
}

struct Review { branch: String, token: String, files: Vec<String> }
fn review(repo: &Path, op: &str, id: &str, slot: &str, include_untracked: bool) -> Result<Review> {
    actions::require_idle(repo)?;
    let head = if op == "drop" {
        String::new()
    } else {
        run(repo, &["rev-parse", "--verify", "HEAD"])?
    };
    let branch = run(repo,&["symbolic-ref","-q","--short","HEAD"]).unwrap_or_else(|_| "Detached HEAD".into()).trim_end().to_owned();
    let mut state = vec![head, branch.clone(), op.into(), id.into(), slot.into()];
    let files = match op {
        "save" => {
            // Stash push resets even tracked files that status hides from the review.
            rewrite::protect_hidden_edits(repo, "Saving the stash")?;
            let mut args = vec!["-c","core.fsmonitor=false","status","--porcelain=v1","--no-renames","--ignore-submodules=all","-z"];
            args.push(if include_untracked { "--untracked-files=all" } else { "--untracked-files=no" });
            let paths = run(repo, &args)?;
            let mut files = nul_list(&paths);
            // Git ignores submodule-only changes when deciding whether to stash,
            // but moves staged links into the stash alongside ordinary edits.
            // Full index IDs capture those links without reading nested edits.
            let index = run(repo, &["diff", "--cached", "--raw", "--no-abbrev",
                "--no-renames", "--ignore-submodules=none", "-z", "--"])?;
            let mut entries = index.split_terminator('\0');
            while let Some(header) = entries.next() {
                let file = entries.next().ok_or("Git returned an incomplete index entry.")?;
                if header.split_ascii_whitespace().take(2).any(|mode| matches!(mode, ":160000" | "160000")) {
                    if files.is_empty() {
                        return Err(format!("Git cannot stash a submodule pointer alone. Commit or unstage {file} first."));
                    }
                    let code = header.split_ascii_whitespace().last().ok_or("Invalid index entry.")?;
                    files.push(format!("{code}  {file}"));
                }
            }
            state.push(index);
            // Stash push resets tracked paths to HEAD. A local file can
            // obstruct a tracked directory even if Git lists it as ignored.
            let tracked = files.iter().filter(|entry| !entry.starts_with("?? "))
                .filter_map(|entry| entry.get(3..)).collect::<Vec<_>>().join("\0");
            if !include_untracked { rewrite::guard_untracked_paths(repo, "Saving the stash", &tracked)?; }
            rewrite::guard_ignored_paths(repo, "Saving the stash", || Ok(tracked))?;
            state.push(paths);
            state.push(include_untracked.to_string());
            for entry in &files {
                let Some(file) = entry.strip_prefix("?? ") else { continue; };
                let path = repo.join(file);
                let metadata = fs::symlink_metadata(&path).map_err(|e| e.to_string())?;
                let fingerprint = if metadata.is_symlink() {
                    let destination = fs::read_link(path).map_err(|e| e.to_string())?;
                    digest(repo, destination.as_os_str().as_encoded_bytes())?
                } else if metadata.is_file() {
                    run(repo, &["hash-object", "--no-filters", "--", file])?.trim().to_owned()
                } else {
                    return Err(format!("Git cannot stash the untracked path {file}."));
                };
                state.push(fingerprint);
            }
            let mut args = diff_args();
            args.extend(["--binary", "--full-index", "--ignore-submodules=all", "--"]);
            let output = cmd(repo).args(["-c", "core.fsmonitor=false"]).args(args)
                .output().map_err(|e| e.to_string())?;
            if !output.status.success() { return Err(String::from_utf8_lossy(&output.stderr).into_owned()); }
            state.push(digest(repo, &output.stdout)?);
            files
        },
        "apply" | "pop" | "drop" => {
            if op == "apply" && slot.is_empty() {
                selected(repo, id)?;
            } else {
                selected_slot(repo, id, slot)?;
            }
            if op != "drop" && !run(repo, &[
                "status", "--porcelain=v1", "--untracked-files=all", "--ignore-submodules=none", "-z"
            ])?.is_empty() {
                return Err("Applying a stash requires a clean index and working tree, including untracked files.".into());
            }
            let listings = stash_listings(repo, id, true)?;
            let mut seen = std::collections::HashSet::new();
            let mut paths = Vec::new();
            for (listing, _) in &listings {
                for path in compare::file_paths(listing)? {
                    if seen.insert(path) { paths.push(path.to_owned()); }
                }
            }
            if op != "drop" {
                rewrite::guard_ignored_paths(repo, "Applying the stash", || {
                    let mut files = integration_paths::patch(repo, &format!("{id}^1"), id)?;
                    files.push_str(&paths.join("\0"));
                    Ok(files)
                })?;
            }
            paths
        },
        _ => return Err("Unknown stash operation.".into())
    };
    Ok(Review{branch,token:digest(repo,state.join("\0").as_bytes())?,files})
}

pub(super) fn handle(repo: &Path, r: &Request) -> Result<Response> {
    let op = r.query.get("op").map(String::as_str).unwrap_or("list");
    let id = r.query.get("id").map(String::as_str).unwrap_or("");
    if r.method == "GET" && op == "list" {
        let rows:Vec<_> = list(repo)?.iter().map(|(oid,slot,title)|
            format!("{{\"id\":{},\"slot\":{},\"title\":{}}}",json(oid),json(slot),json(title))).collect();
        return Ok(answer(JSON,format!("[{}]",rows.join(","))));
    }
    if r.method == "GET" && op == "show" {
        selected(repo,id)?;
        match r.query.get("mode").map(String::as_str) {
            Some("files") => return stash_files(repo, id, false),
            Some("split") => return stash_files(repo, id, true),
            Some("file") => return stash_file(repo, r, id),
            _ => {}
        }
        let args = ["stash","show","--include-untracked","-p","--no-ext-diff","--no-textconv","--no-color","--ignore-submodules=none",id];
        if patch_preview::requested(r) {
            return patch_preview::read(repo, &args, false, false);
        }
        let patch = run(repo,&args)?;
        return Ok(answer(JSON,json(&patch)));
    }
    let slot = r.query.get("slot").map(String::as_str).unwrap_or("");
    let include_untracked = r.query.get("includeUntracked").is_some_and(|value| value == "1");
    let preview = review(repo, op, id, slot, include_untracked)?;
    if r.method == "GET" {
        return Ok(answer(JSON,format!("{{\"branch\":{},\"token\":{},\"files\":{}}}",
            json(&preview.branch),json(&preview.token),strings(&preview.files))));
    }
    if r.get("token")? != preview.token { return Err("The repository changed. Review the stash action again.".into()); }
    if op == "save" {
        if preview.files.is_empty() { return Err("There are no changes in this stash review.".into()); }
        let name = std::str::from_utf8(&r.body).map_err(|_| "Invalid stash message.")?.trim();
        if name.contains(['\0','\r','\n']) { return Err("Use a single-line stash message.".into()); }
        // Stash builds its own pathspecs when it cleans the saved working tree.
        let mut args = vec!["--no-literal-pathspecs", "-c", "core.fsmonitor=false", "stash", "push"];
        if include_untracked { args.push("--include-untracked"); }
        if !name.is_empty() { args.extend(["-m",name]); }
        run(repo,&args)?;
    } else if op == "drop" {
        selected_slot(repo, id, slot)?;
        run(repo, &["stash", "drop", "--", slot])?;
    } else {
        let out = cmd(repo).args(["stash","apply","--index",id]).output().map_err(|e|e.to_string())?;
        if !out.status.success() {
            let detail=String::from_utf8_lossy(&out.stderr);
            return Err(format!("Git could not finish applying the stash. The stash is still saved. Review Local changes. {}",detail.trim()));
        }
        if op == "pop" {
            selected_slot(repo, id, slot)
                .and_then(|()| run(repo, &["stash", "drop", "--", slot]))
                .map_err(|error| format!("Applied the stash. Git could not remove it from the stash list. {error}"))?;
        }
    }
    Ok(answer(JSON,"{\"ok\":true}".into()))
}

// Apply uses --index. A staged edit can be reversed in the working tree and
// disappear entirely from a combined preview, even though Git restores both.
fn stash_diff_roots(repo: &Path, id: &str) -> Result<(String, String, Option<String>)> {
    let parents = commit_parents(repo, id)?;
    let [base, index, ..] = parents.as_slice() else { return Err("Invalid stash commit.".into()); };
    Ok((base.clone(), index.clone(), parents.get(2).cloned()))
}

fn stash_listings(repo: &Path, id: &str, split: bool) -> Result<Vec<(String, &'static str)>> {
    let (base, index, untracked) = stash_diff_roots(repo, id)?;
    let listing = |from: &str, to: &str| {
        let mut args = diff_args();
        args.extend(["--name-status", "--ignore-submodules=none", "-z", from, to, "--"]);
        run(repo, &args)
    };
    let mut listings = if split {
        vec![(listing(&base, &index)?, "staged"), (listing(&index, id)?, "unstaged")]
    } else {
        vec![(listing(&base, id)?, "tracked")]
    };
    if let Some(untracked) = untracked {
        listings.push((listing(&empty_tree(repo)?, &untracked)?, "untracked"));
    }
    Ok(listings)
}

fn stash_files(repo: &Path, id: &str, split: bool) -> Result<Response> {
    let mut rows = Vec::new();
    for (listing, source) in stash_listings(repo, id, split)? {
        rows.extend(compare::file_rows(&listing, Some(source))?);
    }
    Ok(answer(JSON, format!("{{\"files\":[{}]}}", rows.join(","))))
}

fn stash_file(repo: &Path, r: &Request, id: &str) -> Result<Response> {
    let path = safe_file(r.get("file")?)?;
    let (base, index, untracked) = stash_diff_roots(repo, id)?;
    let (from, to) = match r.get("source")? {
        "tracked" => (base, id),
        "staged" => (base, index.as_str()),
        "unstaged" => (index, id),
        "untracked" => (empty_tree(repo)?, untracked.as_deref().ok_or("This stash has no untracked files.")?),
        _ => return Err("Choose a file from this stash.".into()),
    };
    let mut args = diff_args();
    let pathspecs = exact_file_pathspecs(path);
    args.extend(["--ignore-submodules=none", &from, to, "--"]);
    use_file_pathspecs(&mut args, &pathspecs);
    patch_pages::read(repo, &args, r, false)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stash_cleans_reviewed_untracked_files_and_rejects_stale_content() {
        struct Fixture(PathBuf);
        impl Drop for Fixture {
            fn drop(&mut self) { let _ = fs::remove_dir_all(&self.0); }
        }
        let timestamp = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos();
        let path = std::env::temp_dir().join(format!("branchwork-stash-{}-{timestamp}", std::process::id()));
        fs::create_dir(&path).unwrap();
        let fixture = Fixture(path);
        let repo = fixture.0.as_path();
        run(repo, &["init", "-b", "main"]).unwrap();
        run(repo, &["config", "core.autocrlf", "false"]).unwrap();
        run(repo, &["-c", "user.name=Test", "-c", "user.email=test@example.test",
            "-c", "commit.gpgSign=false", "commit", "--allow-empty", "-m", "Base"]).unwrap();
        let file = repo.join("new draft [1].txt");
        fs::write(&file, "first\n").unwrap();
        let mut request = Request {
            method: "POST".into(), path: "/api/stashes".into(), body: Vec::new(),
            query: [("op".into(), "save".into()), ("includeUntracked".into(), "1".into())].into(),
        };
        request.query.insert("token".into(), review(repo, "save", "", "", true).unwrap().token);
        fs::write(&file, "second\n").unwrap();
        assert!(handle(repo, &request).is_err());
        assert!(list(repo).unwrap().is_empty());
        request.query.insert("token".into(), review(repo, "save", "", "", true).unwrap().token);
        assert!(handle(repo, &request).is_ok());
        assert!(!file.exists());
        let (id, slot, _) = list(repo).unwrap().pop().unwrap();
        request.query.extend([
            ("op".into(), "pop".into()), ("id".into(), id.clone()), ("slot".into(), slot.clone()),
            ("token".into(), review(repo, "pop", &id, &slot, false).unwrap().token),
        ]);
        assert!(handle(repo, &request).is_ok());
        assert_eq!(fs::read(&file).unwrap(), b"second\n");
        assert!(list(repo).unwrap().is_empty());
    }
}
