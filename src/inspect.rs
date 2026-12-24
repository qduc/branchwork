use super::*;
use std::hash::{BuildHasher, BuildHasherDefault, DefaultHasher};

const DIVERGENCE_PAGE_SIZE: usize = 100;

pub(super) fn inspect(repo: &Path, r: &Request) -> Result<Response> {
    let operation = r.get("op")?;
    if operation == "tracking" || (operation == "unique" && r.query.contains_key("mode")) {
        return divergence(repo, r, operation == "tracking");
    }
    if matches!(operation, "blame" | "line-history") {
        return inspect_lines(repo, r, operation);
    }
    if operation == "object" {
        return blob_text(repo, r.get("id")?);
    }
    let oid = revision(repo, r.get("ref")?)?;
    let file = r.query.get("path").map(String::as_str).unwrap_or("");
    let object = if file.is_empty() { oid.clone() } else { format!("{oid}:{}", safe_file(file)?) };
    if operation == "tree" && r.query.get("mode").is_some_and(|mode| mode == "page") {
        return tree_page(repo, r, &oid, file, &object);
    }
    match operation {
        "tree" => {
            let output = run(repo, &["ls-tree", "-z", &object])?;
            let mut entries = Vec::new();
            for row in output.split_terminator('\0') {
                let (info, name) = row.split_once('\t').ok_or("Unexpected tree record.")?;
                let kind = info.split_whitespace().nth(1).ok_or("Missing object type.")?;
                entries.push(format!("{{\"name\":{},\"kind\":{}}}",json(name),json(kind)));
            }
            Ok(answer(JSON,format!("[{}]",entries.join(","))))
        }
        "blob" => {
            if run(repo,&["cat-file","-t",&object])?.trim() != "blob" {return Err("Choose a file.".into());}
            if run(repo,&["cat-file","-s",&object])?.trim().parse::<usize>().unwrap_or(usize::MAX)>1024*1024 {
                return Err("This file exceeds the 1 MiB preview limit.".into());
            }
            let file = run(repo,&["cat-file","blob",&object])?;
            if file.contains('\0') {return Err("Binary file. A text preview is unavailable.".into());}
            Ok(answer(JSON,json(&file)))
        }
        "containing" => Ok(answer(JSON,strings(&run(repo,&["for-each-ref","--contains",&oid,"--format=%(refname:short)","refs/heads","refs/remotes"])?.lines().map(str::to_owned).collect::<Vec<_>>()))),
        "patch" => {
            let base=comparison(repo,&oid,None)?;
            let mut args=diff_args();
            args.extend(["--binary","--full-index",&base,&oid,"--"]);
            let output=cmd(repo).args(args).output().map_err(|e|e.to_string())?;
            if !output.status.success(){return Err(String::from_utf8_lossy(&output.stderr).into_owned());}
            if output.stdout.is_empty() {
                return Err("This commit has no file changes to export.".into());
            }
            Ok(Response{kind:"application/octet-stream",code:"200 OK",data:output.stdout})
        }
        "working" => {
            let mut args=diff_args();
            let mode = r.query.get("mode").map(String::as_str);
            if mode == Some("files") {
                let rows = compare::working_files(repo, &oid)?;
                return Ok(answer(JSON, format!("{{\"revision\":{},\"files\":[{}]}}",
                    json(&oid), rows.join(","))));
            }
            args.extend([&oid,"--"]);
            if mode == Some("file") {
                let pathspecs = exact_file_pathspecs(safe_file(r.get("file")?)?);
                use_file_pathspecs(&mut args, &pathspecs);
                return patch_pages::read(repo, &args, r, false);
            }
            if patch_preview::requested(r) {
                return patch_preview::read(repo, &args, false, false);
            }
            Ok(answer(JSON,json(&run(repo,&args)?)))
        }
        "unique" => {
            let range=format!("HEAD...{oid}");
            let text=run(repo,&["log","--left-right","--topo-order","-500","--format=%m%x09%h%x09%s",&range,"--"])?;
            Ok(answer(JSON,json(&text)))
        }
        _=>Err("Unknown inspection.".into())
    }
}

// The blob named by a patch's index line. Null tells the client to manage
// without the whole file, which is expected for binary and very large files.
fn blob_text(repo: &Path, id: &str) -> Result<Response> {
    const MAX_BYTES: u64 = 1024 * 1024;
    if !matches!(id.len(), 4..=64) || !id.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return Err("Choose an exact file object.".into());
    }
    let mut git = cmd(repo);
    git.args(["cat-file", "blob", id]);
    let bytes = read_git_stream(&mut git, None, |stdout| {
        let mut bytes = Vec::new();
        stdout.take(MAX_BYTES + 1).read_to_end(&mut bytes).map_err(|error| error.to_string())?;
        let too_large = bytes.len() as u64 > MAX_BYTES;
        Ok((bytes, too_large))
    })?;
    let text = String::from_utf8(bytes).ok()
        .filter(|text| text.len() as u64 <= MAX_BYTES && !text.contains('\0'));
    Ok(answer(JSON, text.map_or_else(|| "null".into(), |text| json(&text))))
}

fn tree_page(repo: &Path, r: &Request, oid: &str, directory: &str, object: &str) -> Result<Response> {
    const PAGE_SIZE: usize = 50;
    let query = r.query.get("q").map_or("", String::as_str).trim().to_lowercase();
    let scope = format!("{:016x}", BuildHasherDefault::<DefaultHasher>::default()
        .hash_one((oid, directory, &query)));
    let cursor = r.query.get("cursor").map_or("", String::as_str);
    let offset = if cursor.is_empty() {
        0
    } else {
        let (previous, index) = cursor.split_once(':').ok_or("Invalid file list cursor.")?;
        if previous != scope { return Err("The revision, folder, or search changed. Reopen the file list.".into()); }
        index.parse::<usize>().ok().filter(|&value| value <= i32::MAX as usize)
            .ok_or("Invalid file list cursor.")?
    };
    let mut git = cmd(repo);
    git.args(["ls-tree", "-z", "--full-tree"]);
    if !query.is_empty() { git.args(["-r", "-t"]); }
    git.args([object, "--"]);
    let (entries, next) = read_git_stream(&mut git, None, |mut stdout| {
        let mut record = Vec::new();
        let mut entries = Vec::new();
        let mut index = 0;
        loop {
            record.clear();
            if stdout.read_until(0, &mut record).map_err(|error| error.to_string())? == 0 {
                return Ok(((entries, None), false));
            }
            if record.pop() != Some(0) { return Err("Incomplete Git tree listing.".into()); }
            let row_index = index;
            index += 1;
            if row_index < offset { continue; }
            // A repository can contain names that cannot be represented in
            // the UTF-8 UI. Keep the rest of the directory browsable.
            let Ok(row) = std::str::from_utf8(&record) else { continue; };
            let (info, name) = row.split_once('\t').ok_or("Unexpected Git tree record.")?;
            let kind = info.split_whitespace().nth(1).ok_or("Missing Git tree entry type.")?;
            let path = if directory.is_empty() { name.to_owned() } else { format!("{directory}/{name}") };
            if !query.is_empty() && !path.to_lowercase().contains(&query) { continue; }
            if entries.len() == PAGE_SIZE {
                return Ok(((entries, Some(row_index)), true));
            }
            entries.push(format!("{{\"path\":{},\"kind\":{}}}", json(&path), json(kind)));
        }
    })?;
    let cursor = next.map_or_else(|| "null".into(), |offset| json(&format!("{scope}:{offset}")));
    Ok(answer(JSON, format!("{{\"revision\":{},\"entries\":[{}],\"nextCursor\":{cursor}}}",
        json(oid), entries.join(","))))
}

fn inspect_lines(repo: &Path, request: &Request, operation: &str) -> Result<Response> {
    const MAX_LINES: usize = 200;
    const MAX_FILE_SIZE: usize = 1024 * 1024;
    let reference = request.get("ref")?;
    if !full_oid(reference) {
        return Err("Choose an exact commit for this line range.".into());
    }
    let oid = revision(repo, reference)?;
    if !oid.eq_ignore_ascii_case(reference) {
        return Err("Choose an exact commit for this line range.".into());
    }
    let path = safe_file(request.get("path")?)?;
    let number = |name| {
        request
            .get(name)?
            .parse::<usize>()
            .ok()
            .filter(|&n| n > 0)
            .ok_or_else(|| "Enter a line number of 1 or higher.".to_owned())
    };
    let start = number("start")?;
    let end = number("end")?;
    if end < start || end - start >= MAX_LINES {
        return Err(format!(
            "Choose an ordered range of up to {MAX_LINES} lines."
        ));
    }
    let object = format!("{oid}:{path}");
    if run(repo, &["cat-file", "-t", &object])?.trim() != "blob" {
        return Err("Choose a text file at this commit.".into());
    }
    let size = run(repo, &["cat-file", "-s", &object])?;
    if size.trim().parse::<usize>().unwrap_or(usize::MAX) > MAX_FILE_SIZE {
        return Err("Line inspection supports text files up to 1 MiB.".into());
    }
    let contents = run(repo, &["cat-file", "blob", &object])?;
    if contents.contains('\0') {
        return Err("Line inspection requires a text file.".into());
    }
    if end > contents.lines().count() {
        return Err("This line range is outside the file at the selected commit.".into());
    }
    let range = format!("{start},{end}");
    if operation == "blame" {
        let output = line_output(
            repo,
            &[
                "blame",
                "--line-porcelain",
                "--no-textconv",
                "--encoding=UTF-8",
                "-L",
                &range,
                &oid,
                "--",
                path,
            ],
        )?;
        return blame_rows(&output);
    }
    line_history(repo, &oid, path, &range)
}

fn line_output(repo: &Path, args: &[&str]) -> Result<String> {
    const MAX_OUTPUT: u64 = 2 * 1024 * 1024;
    let mut child = cmd(repo)
        .args(args)
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| e.to_string())?;
    let mut bytes = Vec::new();
    let read = child
        .stdout
        .take()
        .unwrap()
        .take(MAX_OUTPUT + 1)
        .read_to_end(&mut bytes);
    let too_large = bytes.len() as u64 > MAX_OUTPUT;
    if read.is_err() || too_large {
        let _ = child.kill();
    }
    let status = child.wait().map_err(|e| e.to_string())?;
    read.map_err(|e| e.to_string())?;
    if too_large {
        return Err("Line inspection output exceeds 2 MiB. Choose a smaller range.".into());
    }
    if !status.success() {
        return Err("Git could not inspect this line range at the selected commit.".into());
    }
    String::from_utf8(bytes).map_err(|_| "This view requires UTF-8 text.".into())
}

fn blame_rows(output: &str) -> Result<Response> {
    let mut records = output.lines();
    let mut rows = Vec::new();
    while let Some(header) = records.next() {
        let mut fields = header.split_whitespace();
        let id = fields
            .next()
            .filter(|id| full_oid(id))
            .ok_or("Missing blame commit.")?;
        let mut number = || {
            fields
                .next()
                .and_then(|field| field.parse::<usize>().ok())
                .ok_or("Missing blame line number.")
        };
        let original_line = number()?;
        let line = number()?;
        let mut author = "";
        let mut subject = "";
        let text = loop {
            let field = records.next().ok_or("Missing blamed text.")?;
            if let Some(text) = field.strip_prefix('\t') {
                break text;
            }
            if let Some(name) = field.strip_prefix("author ") {
                author = name;
            }
            if let Some(summary) = field.strip_prefix("summary ") {
                subject = summary;
            }
        };
        rows.push(format!(
            "{{\"id\":{},\"line\":{line},\"originalLine\":{original_line},\"author\":{},\"subject\":{},\"text\":{}}}",
            json(id), json(author), json(subject), json(text)
        ));
    }
    Ok(answer(JSON, format!("{{\"rows\":[{}]}}", rows.join(","))))
}

fn line_history(repo: &Path, oid: &str, path: &str, range: &str) -> Result<Response> {
    const MAX_COMMITS: usize = 50;
    let selection = format!("{range}:{path}");
    let limit = format!("--max-count={}", MAX_COMMITS + 1);
    let output = line_output(
        repo,
        &[
            "log",
            "--no-patch",
            "--no-ext-diff",
            "--no-textconv",
            "--no-show-signature",
            "--encoding=UTF-8",
            "-z",
            "--format=%H%x00%an%x00%s",
            &limit,
            "-L",
            &selection,
            oid,
            "--",
        ],
    )?;
    let fields: Vec<_> = output.split_terminator('\0').collect();
    let rows = fields
        .chunks_exact(3)
        .take(MAX_COMMITS)
        .map(|row| {
            format!(
                "{{\"id\":{},\"author\":{},\"subject\":{}}}",
                json(row[0]),
                json(row[1]),
                json(row[2])
            )
        })
        .collect::<Vec<_>>();
    let truncated = fields.len() / 3 > MAX_COMMITS;
    Ok(answer(
        JSON,
        format!(
            "{{\"rows\":[{}],\"truncated\":{truncated}}}",
            rows.join(",")
        ),
    ))
}

pub(super) fn divergence_counts(repo: &Path, range: &str) -> Result<(u64, u64)> {
    let counts = run(repo, &["rev-list", "--left-right", "--count", range, "--"])?;
    let mut counts = counts
        .split_whitespace()
        .filter_map(|count| count.parse::<u64>().ok());
    Ok((
        counts.next().ok_or("Missing left commit count.")?,
        counts.next().ok_or("Missing right commit count.")?,
    ))
}

fn divergence(repo: &Path, request: &Request, tracking: bool) -> Result<Response> {
    let mode = request.query.get("mode").map_or("summary", String::as_str);
    let from = revision(
        repo,
        request.query.get("from").map_or("HEAD", String::as_str),
    )?;
    let upstream = "@{upstream}";
    let target = request.query.get("ref").map(String::as_str);
    let to = match target {
        Some(reference) => revision(repo, reference)?,
        None if tracking => run(
            repo,
            &[
                "rev-parse",
                "--verify",
                "--end-of-options",
                "@{upstream}^{commit}",
            ],
        )
        .map_err(|_| "The current branch has no upstream branch.".to_owned())?
        .trim()
        .to_owned(),
        None => return Err("Missing ref.".into()),
    };
    let range = format!("{from}...{to}");
    match mode {
        "summary" => {
            let (left, right) = divergence_counts(repo, &range)?;
            let from_label = run(repo, &["symbolic-ref", "-q", "--short", "HEAD"])
                .unwrap_or_else(|_| "Detached HEAD".into());
            let to_label = match target {
                Some(reference) => reference.to_owned(),
                None => run(
                    repo,
                    &[
                        "rev-parse",
                        "--abbrev-ref",
                        "--symbolic-full-name",
                        upstream,
                    ],
                )?,
            };
            Ok(answer(JSON, format!(
                "{{\"from\":{},\"to\":{},\"fromLabel\":{},\"toLabel\":{},\"leftCount\":{left},\"rightCount\":{right},\"pageSize\":{DIVERGENCE_PAGE_SIZE}}}",
                json(&from), json(&to), json(from_label.trim()), json(to_label.trim())
            )))
        }
        "commits" => divergence_page(repo, request, &range, &from, &to),
        _ => Err("Unknown history comparison mode.".into()),
    }
}

fn divergence_page(
    repo: &Path,
    request: &Request,
    range: &str,
    from: &str,
    to: &str,
) -> Result<Response> {
    let offset = request
        .query
        .get("offset")
        .map_or("0", String::as_str)
        .parse::<usize>()
        .ok()
        .filter(|&offset| offset <= i32::MAX as usize - DIVERGENCE_PAGE_SIZE)
        .ok_or("Invalid history offset.")?;
    let skip = format!("--skip={offset}");
    let limit = format!("--max-count={}", DIVERGENCE_PAGE_SIZE + 1);
    let mut args = vec![
        "log",
        "--left-right",
        "--topo-order",
        "-z",
        "--format=%m%x00%H%x00%s",
        &skip,
        &limit,
    ];
    match request.query.get("side").map(String::as_str) {
        None => (),
        Some("left") => args.push("--left-only"),
        Some("right") => args.push("--right-only"),
        Some(_) => return Err("Unknown history comparison side.".into()),
    }
    args.extend([range, "--"]);
    let output = run(repo, &args)?;
    let fields: Vec<_> = output.split_terminator('\0').collect();
    let rows = fields
        .chunks_exact(3)
        .take(DIVERGENCE_PAGE_SIZE)
        .map(|row| {
            let side = if row[0] == "<" { "left" } else { "right" };
            format!(
                "{{\"side\":{},\"id\":{},\"subject\":{}}}",
                json(side),
                json(row[1]),
                json(row[2])
            )
        })
        .collect::<Vec<_>>();
    let next = if fields.len() / 3 > DIVERGENCE_PAGE_SIZE {
        (offset + DIVERGENCE_PAGE_SIZE).to_string()
    } else {
        "null".into()
    };
    Ok(answer(
        JSON,
        format!(
            "{{\"from\":{},\"to\":{},\"rows\":[{}],\"nextOffset\":{next}}}",
            json(from),
            json(to),
            rows.join(",")
        ),
    ))
}
