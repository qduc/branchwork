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
            let mut args = vec!["status","--porcelain=v1","--no-renames","--ignore-submodules=all","-z"];
            args.push(if include_untracked { "--untracked-files=all" } else { "--untracked-files=no" });
            let paths = run(repo, &args)?;
            let files = nul_list(&paths);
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
            for cached in [true,false] {
                let mut args = diff_args();
                args.extend(["--binary","--full-index","--ignore-submodules=all"]);
                if cached { args.push("--cached"); }
                let output = cmd(repo).args(args).output().map_err(|e|e.to_string())?;
                if !output.status.success() { return Err(String::from_utf8_lossy(&output.stderr).into_owned()); }
                state.push(digest(repo,&output.stdout)?);
            }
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
            let listings = stash_listings(repo, id)?;
            let mut seen = std::collections::HashSet::new();
            let mut paths = Vec::new();
            for (listing, _) in &listings {
                for path in compare::file_paths(listing)? {
                    if seen.insert(path) { paths.push(path.to_owned()); }
                }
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
            Some("files") => return stash_files(repo, id),
            Some("file") => return stash_file(repo, r, id),
            _ => {}
        }
        let args = ["stash","show","--include-untracked","-p","--no-ext-diff","--no-textconv","--no-color",id];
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
        let mut args = vec!["--no-literal-pathspecs", "stash", "push"];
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

// The stash's first parent is its original HEAD. Its optional third
// parent records saved untracked files separately from tracked changes.
fn stash_diff_roots(repo: &Path, id: &str) -> Result<(String, Option<String>)> {
    let parents = commit_parents(repo, id)?;
    let base = parents.first().filter(|_| parents.len() >= 2).ok_or("Invalid stash commit.")?;
    Ok((base.clone(), parents.get(2).cloned()))
}

fn stash_listings(repo: &Path, id: &str) -> Result<Vec<(String, &'static str)>> {
    let (base, untracked) = stash_diff_roots(repo, id)?;
    let mut args = diff_args();
    args.extend(["--name-status", "-z", &base, id, "--"]);
    let mut listings = vec![(run(repo, &args)?, "tracked")];
    if let Some(untracked) = untracked {
        let empty = empty_tree(repo)?;
        let mut args = diff_args();
        args.extend(["--name-status", "-z", &empty, &untracked, "--"]);
        listings.push((run(repo, &args)?, "untracked"));
    }
    Ok(listings)
}

fn stash_files(repo: &Path, id: &str) -> Result<Response> {
    let mut rows = Vec::new();
    for (listing, source) in stash_listings(repo, id)? {
        rows.extend(compare::file_rows(&listing, Some(source))?);
    }
    Ok(answer(JSON, format!("{{\"files\":[{}]}}", rows.join(","))))
}

fn stash_file(repo: &Path, r: &Request, id: &str) -> Result<Response> {
    let path = safe_file(r.get("file")?)?;
    let (base, untracked) = stash_diff_roots(repo, id)?;
    let (from, to) = match r.get("source")? {
        "tracked" => (base, id),
        "untracked" => (empty_tree(repo)?, untracked.as_deref().ok_or("This stash has no untracked files.")?),
        _ => return Err("Choose a file from this stash.".into()),
    };
    let mut args = diff_args();
    let pathspecs = exact_file_pathspecs(path);
    args.extend([&from, to, "--"]);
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
