use super::*;

pub(super) struct ChangedFile<T> {
    pub(super) status: T,
    pub(super) path: T,
    pub(super) old_path: Option<T>,
}

impl<T: AsRef<str>> ChangedFile<T> {
    fn json(&self, source: &str) -> String {
        let previous = self.old_path.as_ref().map_or_else(String::new, |path| {
            format!(",\"oldPath\":{}", json(path.as_ref()))
        });
        format!("{{\"path\":{},\"status\":{}{previous}{source}}}", json(self.path.as_ref()), json(self.status.as_ref()))
    }
}

fn changed_files<T: AsRef<str>>(mut fields: impl Iterator<Item = Result<T>>) -> impl Iterator<Item = Result<ChangedFile<T>>> {
    std::iter::from_fn(move || {
        let status = fields.next()?;
        Some((|| {
            let status = status?;
            let path = fields.next().ok_or("Missing changed-file path.")??;
            let (path, old_path) = if status.as_ref().starts_with(['R', 'C']) {
                (fields.next().ok_or("Missing destination path.")??, Some(path))
            } else {
                (path, None)
            };
            Ok(ChangedFile { status, path, old_path })
        })())
    })
}

pub(super) fn files_in_text(output: &str) -> impl Iterator<Item = Result<ChangedFile<&str>>> {
    changed_files(output.split_terminator('\0').map(Ok))
}

pub(super) fn file_rows(output: &str, source: Option<&str>) -> Result<Vec<String>> {
    let source = source.map_or_else(String::new, |name| format!(",\"source\":{}", json(name)));
    files_in_text(output).map(|file| Ok(file?.json(&source))).collect()
}

/// A stat-only change can appear as M because read commands disable Git's
/// automatic index refresh. Verify the actual content without rewriting the
/// user's index. With renames disabled each numstat record has one literal path.
pub(super) fn working_files(repo: &Path, revision: &str) -> Result<Vec<String>> {
    let mut args = diff_args();
    args.extend(["--name-status", "-z", revision, "--"]);
    let listing = run(repo, &args)?;
    let files = files_in_text(&listing).collect::<Result<Vec<_>>>()?;
    if !files.iter().any(|file| file.status == "M") {
        return Ok(files.iter().map(|file| file.json("")).collect());
    }
    let output = run(repo, &[
        "diff", "--no-ext-diff", "--no-textconv", "--no-color", "--no-renames",
        "--numstat", "--diff-filter=M", "-z", revision, "--",
    ])?;
    let modified = output.split_terminator('\0')
        .map(|row| row.splitn(3, '\t').nth(2).ok_or_else(|| "Missing changed-file path.".to_owned()))
        .collect::<Result<HashSet<_>>>()?;
    Ok(files.iter().filter(|file| file.status != "M" || modified.contains(file.path))
        .map(|file| file.json("")).collect())
}

pub(super) fn file_paths(output: &str) -> Result<Vec<&str>> {
    files_in_text(output).map(|file| Ok(file?.path)).collect()
}

fn list_changes(repo: &Path, from: &str, to: &str) -> Command {
    let mut args = diff_args();
    args.extend(["--find-renames", "--name-status", "-z", from, to, "--"]);
    let mut git = cmd(repo);
    git.args(args);
    git
}

pub(super) fn page_files(
    workspace: &workspace::Workspace, repo: &Path, git: &mut Command, request: &Request,
) -> Result<String> {
    const PAGE_SIZE: usize = 50;
    let mut page = request.get("filePage")?.parse::<usize>()
        .ok().filter(|page| *page <= usize::MAX / PAGE_SIZE - 1)
        .ok_or("Invalid changed-file page.")?;
    let locate = request.query.get("locateFile").map(|path| safe_file(path)).transpose()?;
    let directory = request.query.get("directory").map(|path| safe_file(path)).transpose()?;
    let prefix = directory.map_or_else(String::new, |path| format!("{path}/"));
    let folder_page = request.query.get("folderPage").map(|page| {
        page.parse::<usize>().ok().filter(|page| *page <= usize::MAX / PAGE_SIZE - 1)
            .ok_or("Invalid folder page.")
    }).transpose()?;
    let query = request.query.get("q").map_or("", String::as_str).trim().to_lowercase();
    let job = workspace.file_list_jobs.for_request(repo, request)?;
    let untracked = GitRead::default();
    let task = job.as_ref().map_or(&untracked, |job| job.process());
    read_cancellable_git_stream(git, None, task, |stdout| {
        let names = stdout.split(0).map(|field| {
            String::from_utf8(field.map_err(|error| error.to_string())?)
                .map_err(|_| "This view requires UTF-8 text.".into())
        });
        let mut all = 0;
        let mut total = 0;
        let mut rows = Vec::new();
        let mut located = None;
        let mut folders = std::collections::BTreeMap::<String, usize>::new();
        for file in changed_files(names) {
            let file = file?;
            all += 1;
            let paths = [Some(file.path.as_str()), file.old_path.as_deref()];
            let within = paths.map(|path| path.and_then(|path| path.strip_prefix(&prefix)));
            if within.iter().all(Option::is_none) { continue; }
            if !query.is_empty() && !paths.into_iter().flatten()
                .any(|path| path.to_lowercase().contains(&query)) {
                continue;
            }
            if folder_page.is_some() {
                let children = within.map(|path| path.and_then(|path| path.split_once('/')).map(|(name, _)| name));
                for child in children[0].into_iter().chain(children[1].filter(|child| Some(*child) != children[0])) {
                    *folders.entry(child.to_owned()).or_default() += 1;
                }
                total += 1;
                continue;
            }
            let file_page = total / PAGE_SIZE;
            if let Some(path) = locate {
                if located.is_none() && file_page != page {
                    page = file_page;
                    rows.clear();
                }
                if file.path == path || file.old_path.as_deref() == Some(path) { located = Some(total); }
            }
            if file_page == page { rows.push(file); }
            total += 1;
        }
        if let Some(page) = folder_page {
            let count = folders.len();
            let pages = usize::max(count.div_ceil(PAGE_SIZE), 1);
            let page = page.min(pages - 1);
            let start = page * PAGE_SIZE;
            let end = (start + PAGE_SIZE).min(count);
            let items = folders.into_iter().skip(start).take(PAGE_SIZE).map(|(name, count)| {
                format!("{{\"name\":{},\"count\":{count}}}", json(&name))
            }).collect::<Vec<_>>().join(",");
            return Ok((format!("\"folders\":[{items}],\"total\":{count},\"changed\":{total},\"page\":{page},\"pages\":{pages},\"start\":{start},\"end\":{end}"), false));
        }
        if locate.is_some() && located.is_none() {
            page = 0;
            rows.clear();
        }
        let pages = usize::max(total.div_ceil(PAGE_SIZE), 1);
        if page >= pages { return Err("This changed-file page is no longer available.".into()); }
        let start = page * PAGE_SIZE;
        let end = start + rows.len();
        let located = located.map_or_else(|| "null".to_owned(), |index| index.to_string());
        let files = rows.iter().map(|file| file.json("")).collect::<Vec<_>>().join(",");
        Ok((format!("\"files\":[{files}],\"all\":{all},\"total\":{total},\"page\":{page},\"pages\":{pages},\"start\":{start},\"end\":{end},\"located\":{located}"), false))
    })
}

pub(super) fn file_patch(repo: &Path, request: &Request, from: &str, to: &str, path: &str, old_path: Option<&str>) -> Result<Response> {
    let mut args = diff_args();
    if old_path.is_some() { args.push("--find-renames"); }
    let nested = old_path.is_some_and(|old| path.strip_prefix(old).is_some_and(|suffix| suffix.starts_with('/'))
        || old.strip_prefix(path).is_some_and(|suffix| suffix.starts_with('/')));
    // Excluding an ancestor's descendants would hide one side of this rename.
    if nested { args.push("--diff-filter=R"); }
    args.extend([from, to, "--"]);
    let pathspecs;
    if nested {
        args.push(path);
        args.extend(old_path);
    } else {
        pathspecs = std::iter::once(path).chain(old_path).flat_map(exact_file_pathspecs).collect::<Vec<_>>();
        use_file_pathspecs(&mut args, &pathspecs);
    }
    if patch_pages::requested(request) { return patch_pages::read(repo, &args, request, false); }
    if patch_preview::requested(request) { return patch_preview::read(repo, &args, false, false); }
    Ok(answer(TEXT, run(repo, &args)?))
}

fn relationship(repo: &Path, from: &str, to: &str, r: &Request) -> Result<Response> {
    let output = cmd(repo).args(["merge-base", "--all", from, to])
        .output().map_err(|error| error.to_string())?;
    let relation = if output.status.code() == Some(1) && output.stdout.is_empty() {
        "no-common-ancestor"
    } else {
        let bases = checked(output)?;
        if bases.lines().any(|base| base == to) {
            "already-merged"
        } else if bases.lines().any(|base| base == from) {
            "fast-forward"
        } else {
            "diverged"
        }
    };
    let policy = r.query.get("mergeRef").map(|reference| merge::review(repo, reference, false)).unwrap_or_default();
    Ok(answer(JSON, format!("{{\"relationship\":{}{policy}}}", json(relation))))
}

pub(super) fn handle(workspace: &workspace::Workspace, repo: &Path, r: &Request) -> Result<Response> {
    let from = revision(repo, r.get("from")?)?;
    let to = revision(repo, r.get("to")?)?;
    match r.query.get("mode").map(String::as_str) {
        Some("relationship") => relationship(repo, &from, &to, r),
        Some("stats") => {
            // Keep the summary independent of path pagination and avoid collecting
            // every file name or materializing the patch on large comparisons.
            let stats = checked(cmd(repo).env("LC_ALL", "C").args([
                "diff", "--no-ext-diff", "--no-textconv", "--no-color", "--find-renames",
                "--shortstat", &from, &to, "--",
            ]).output().map_err(|error| error.to_string())?)?;
            let mut added = 0u64;
            let mut removed = 0u64;
            for field in stats.split(',').skip(1) {
                let count = field.split_whitespace().next().and_then(|n| n.parse::<u64>().ok())
                    .ok_or("Unexpected line count.")?;
                if field.contains("(+)") { added = count; }
                if field.contains("(-)") { removed = count; }
            }
            Ok(answer(JSON, format!(r#"{{"added":{added},"removed":{removed}}}"#)))
        }
        None | Some("") => {
            let mut args = diff_args();
            args.extend([&from, &to, "--"]);
            Ok(answer(TEXT, run(repo, &args)?))
        }
        Some("files") => {
            let base = match r.query.get("base").map(String::as_str) {
                None | Some("tip") => from.clone(),
                Some("merge-base") => {
                    let bases =
                        run(repo, &["merge-base", "--all", &from, &to]).map_err(|error| {
                            if error.is_empty() {
                                "These revisions have no common ancestor.".into()
                            } else {
                                error
                            }
                        })?;
                    let base = bases.trim();
                    if !full_oid(base) {
                        return Err("These revisions have multiple merge bases. Select a base commit or use the tip comparison.".into());
                    }
                    base.to_owned()
                }
                _ => return Err("Unknown comparison base.".into()),
            };
            let mut git = list_changes(repo, &base, &to);
            let files = if r.query.contains_key("filePage") {
                page_files(workspace, repo, &mut git, r)?
            } else {
                let output = checked(git.output().map_err(|error| error.to_string())?)?;
                format!("\"files\":[{}]", file_rows(&output, None)?.join(","))
            };
            Ok(answer(
                JSON,
                format!(
                    "{{\"from\":{},\"to\":{},\"base\":{},{files}}}",
                    json(&from),
                    json(&to),
                    json(&base),
                ),
            ))
        }
        Some("file") => {
            let path = safe_file(r.get("file")?)?;
            let output;
            let old_path = if let Some(path) = r.query.get("oldPath") {
                if path.is_empty() {
                    None
                } else {
                    Some(safe_file(path)?)
                }
            } else {
                // Resolve a rename's source before path filtering hides it from Git.
                output = checked(list_changes(repo, &from, &to).output().map_err(|error| error.to_string())?)?;
                let file = files_in_text(&output).collect::<Result<Vec<_>>>()?.into_iter()
                    .find(|file| file.path == path);
                let Some(file) = file else {
                    if patch_pages::requested(r) { return patch_pages::empty(r); }
                    if patch_preview::requested(r) {
                        return Ok(patch_preview::response("", false, false));
                    }
                    return Ok(answer(TEXT, String::new()));
                };
                file.old_path
            };
            file_patch(repo, r, &from, &to, path, old_path)
        }
        Some(_) => Err("Unknown comparison mode.".into()),
    }
}
