mod index_ops;
mod stashes;
mod rewrite;
mod network;
mod inspect;
mod actions;

use std::{
    collections::HashMap,
    env, fs,
    io::{self, BufRead, BufReader, Read, Write},
    net::{IpAddr, SocketAddr, TcpListener, TcpStream},
    path::{Component, Path, PathBuf},
    process::{Command, Output, Stdio},
    sync::{Arc, Mutex},
    thread,
    time::Duration,
};

type Result<T> = std::result::Result<T, String>;
const LIMIT: usize = 16 * 1024 * 1024;

fn json(s: &str) -> String {
    let mut out = String::from("\"");
    for c in s.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if c < ' ' => out.push_str(&format!("\\u{:04x}", c as u32)),
            c => out.push(c),
        }
    }
    out.push('"');
    out
}
fn strings(items: &[String]) -> String {
    format!("[{}]", items.iter().map(|s| json(s)).collect::<Vec<_>>().join(","))
}
fn cmd(repo: &Path) -> Command {
    let mut git = Command::new("git");
    git.current_dir(repo).args(["--no-pager", "--literal-pathspecs", "-c", "color.ui=false"]);
    git
}
fn checked(out: Output) -> Result<String> {
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_owned());
    }
    String::from_utf8(out.stdout).map_err(|_| "This view requires UTF-8 text.".into())
}
fn run(repo: &Path, args: &[&str]) -> Result<String> {
    checked(cmd(repo).args(args).output().map_err(|e| e.to_string())?)
}
fn with_input(repo: &Path, args: &[&str], input: &[u8]) -> Result<String> {
    let mut child = cmd(repo).args(args).stdin(Stdio::piped()).stdout(Stdio::piped())
        .stderr(Stdio::piped()).spawn().map_err(|e| e.to_string())?;
    let written = child.stdin.take().unwrap().write_all(input);
    let result = checked(child.wait_with_output().map_err(|e| e.to_string())?)?;
    written.map_err(|e| e.to_string())?;
    Ok(result)
}
fn nul_list(data: &str) -> Vec<String> {
    data.split_terminator('\0').map(str::to_owned).collect()
}
fn branches(repo: &Path) -> Result<Vec<String>> {
    Ok(run(repo, &["for-each-ref", "--format=%(refname:short)", "refs/heads", "refs/remotes"])?
        .lines().map(str::to_owned).collect())
}
fn full_oid(s: &str) -> bool {
    matches!(s.len(), 40 | 64) && s.bytes().all(|x| x.is_ascii_hexdigit())
}

fn revision(repo: &Path, name: &str) -> Result<String> {
    let reference = if name == "HEAD" || full_oid(name) {
        name.to_owned()
    } else {
        let refs = run(repo, &["for-each-ref", "--format=%(refname:short)%00%(refname)",
            "refs/heads", "refs/remotes"])?;
        refs.lines()
            .filter_map(|line| line.split_once('\0'))
            .find(|(short, full)| name == *short || name == *full)
            .map(|(_, full)| full.to_owned())
            .ok_or_else(|| format!("Unknown branch or commit: {name}"))?
    };
    let expression = format!("{reference}^{{commit}}");
    Ok(run(repo, &["rev-parse", "--verify", "--end-of-options", &expression])?.trim().to_owned())
}

fn valid_date(date: &str) -> bool {
    let bytes = date.as_bytes();
    if bytes.len() != 10 || bytes[4] != b'-' || bytes[7] != b'-' ||
        !bytes.iter().enumerate().all(|(i, c)| i == 4 || i == 7 || c.is_ascii_digit()) {
        return false;
    }
    let year: u32 = date[..4].parse().unwrap();
    let month: u32 = date[5..7].parse().unwrap();
    let day: u32 = date[8..].parse().unwrap();
    let leap = year % 4 == 0 && (year % 100 != 0 || year % 400 == 0);
    let days = match month {
        2 if leap => 29,
        2 => 28,
        4 | 6 | 9 | 11 => 30,
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        _ => 0,
    };
    year > 0 && day > 0 && day <= days
}

fn history(repo: &Path, r: &Request) -> Result<String> {
    let param = |key| r.query.get(key).map(String::as_str).unwrap_or("");
    let mut args = vec!["log", "--topo-order", "-n", "500", "-z", "--decorate=short",
        "--format=%H%x00%P%x00%s%x00%an%x00%cI%x00%D"];
    let author = format!("--author={}", param("author"));
    if !param("author").is_empty() {
        if param("author").contains(['\n', '\r', '\0']) { return Ok("[]".into()); }
        args.extend(["--fixed-strings", "--regexp-ignore-case", &author]);
    }
    let since = param("since");
    let until = param("until");
    if [since, until].iter().any(|s| !s.is_empty() && !valid_date(s)) {
        return Err("Enter a valid date in YYYY-MM-DD format.".into());
    }
    if !since.is_empty() && !until.is_empty() && since > until {
        return Err("The start date must be on or before the end date.".into());
    }
    let lower = format!("--since-as-filter={since}T00:00:00Z");
    let upper = format!("--until={until}T23:59:59Z");
    if !since.is_empty() && since >= "1970-01-01" { args.push(&lower); }
    if !until.is_empty() {
        if until < "1970-01-01" { return Ok("[]".into()); }
        args.push(&upper);
    }
    match param("merges") {
        "" => (),
        "only" => args.push("--merges"),
        "exclude" => args.push("--no-merges"),
        _ => return Err("Invalid merge filter.".into()),
    }
    let branch = param("branch");
    let selected;
    if branch.is_empty() || branch == "--all" {
        args.push("--all");
        if run(repo, &["rev-parse", "--verify", "HEAD"]).is_ok() { args.push("HEAD"); }
    } else {
        selected = revision(repo, branch)?;
        args.push(&selected);
    }
    args.push("--");
    if !param("path").is_empty() { args.push(safe_file(param("path"))?); }
    let data = run(repo, &args)?;
    let fields: Vec<_> = data.split_terminator('\0').collect();
    let mut rows = Vec::new();
    for row in fields.chunks_exact(6) {
        let parents = row[1].split_whitespace().map(str::to_owned).collect::<Vec<_>>();
        rows.push(format!("{{\"id\":{},\"parents\":{},\"subject\":{},\"author\":{},\"date\":{},\"refs\":{}}}",
            json(row[0]), strings(&parents), json(row[2]), json(row[3]), json(row[4]), json(row[5])));
    }
    Ok(format!("[{}]", rows.join(",")))
}
fn comparison(repo: &Path, id: &str) -> Result<String> {
    if !full_oid(id) {
        return Err("Invalid commit ID.".into());
    }
    let lineage = run(repo, &["rev-list", "--parents", "-n", "1", id, "--"])?;
    match lineage.split_whitespace().nth(1) {
        Some(parent) => Ok(parent.to_owned()),
        None => with_input(repo, &["hash-object", "-t", "tree", "--stdin"], b"").map(|s| s.trim().to_owned()),
    }
}
fn safe_file(name: &str) -> Result<&str> {
    if name.is_empty() || name.contains('\0') ||
        !Path::new(name).components().all(|c| matches!(c, Component::Normal(p) if !p.eq_ignore_ascii_case(".git"))) {
        return Err("Invalid repository-relative filename.".into());
    }
    Ok(name)
}
fn diff_args() -> Vec<&'static str> {
    vec!["diff", "--no-ext-diff", "--no-textconv", "--no-renames", "--src-prefix=a/", "--dst-prefix=b/",
        "--no-color", "--submodule=short", "--unified=3"]
}
struct Status { staged: Vec<String>, unstaged: Vec<String>, new: Vec<String> }
fn status(repo: &Path) -> Result<Status> {
    let raw = run(repo, &["status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=all"])?;
    let mut s = Status { staged: vec![], unstaged: vec![], new: vec![] };
    for item in raw.split_terminator('\0') {
        let xy = item.as_bytes();
        let file = item.get(3..).ok_or("Invalid Git status entry.")?;
        if xy[0] == b'?' { s.new.push(file.to_owned()); }
        else if xy[0] != b' ' { s.staged.push(file.to_owned()); }
        if xy[1] != b' ' { s.unstaged.push(file.to_owned()); }
    }
    Ok(s)
}
fn tree(repo: &Path) -> Result<String> {
    Ok(run(repo, &["write-tree"])?.trim().to_owned())
}
fn patch(repo: &Path, file: &str, area: &str) -> Result<String> {
    let file = safe_file(file)?;
    let s = status(repo)?;
    let mut args = diff_args();
    match area {
        "staged" if s.staged.iter().any(|s| s == file) => args.push("--cached"),
        "unstaged" if s.unstaged.iter().any(|s| s == file) => {
            if s.new.iter().any(|s| s == file) {
                let path = repo.join(file);
                let parent = path.parent().ok_or("Invalid file path.")?.canonicalize().map_err(|e| e.to_string())?;
                let meta = fs::symlink_metadata(&path).map_err(|e| e.to_string())?;
                if !parent.starts_with(repo) || !(meta.is_file() || meta.is_symlink()) {
                    return Err("Select a regular file or symbolic link.".into());
                }
                args.extend(["--no-index", "--", "/dev/null", file]);
                let mut out = cmd(repo).args(args).output().map_err(|e| e.to_string())?;
                if out.status.code() == Some(1) && !out.stdout.is_empty() {
                    return String::from_utf8(std::mem::take(&mut out.stdout)).map_err(|_| "This view requires UTF-8 text.".into());
                }
                return checked(out);
            }
        }
        "unstaged" | "staged" => return Err("This file changed. Refresh its status.".into()),
        _ => return Err("Invalid staging area.".into())
    }
    args.extend(["--", file]);
    run(repo, &args)
}
fn one_hunk(full: &str, index: usize) -> Result<String> {
    let mut header = String::new();
    let mut hunks: Vec<String> = Vec::new();
    for line in full.split_inclusive('\n') {
        if line.starts_with("@@ ") { hunks.push(String::new()); }
        if let Some(hunk) = hunks.last_mut() { hunk.push_str(line); } else { header.push_str(line); }
    }
    let hunk = hunks.get(index).ok_or("This patch has no such text hunk.")?;
    // A mode change is separate from the chosen lines. Preserve the index mode.
    let header = header.split_inclusive('\n').filter(|l| !l.starts_with("old mode ") && !l.starts_with("new mode ")).collect::<String>();
    Ok(header + hunk)
}

fn decode(s: &str) -> Result<String> {
    let bytes = s.as_bytes();
    let mut out = Vec::new();
    let mut i = 0;
    while i < bytes.len() {
        match bytes[i] {
            b'%' => {
                let hex = s.get(i+1..i+3).ok_or("Invalid query encoding.")?;
                out.push(u8::from_str_radix(hex, 16).map_err(|_| "Invalid query encoding.")?);
                i += 3;
            }
            b'+' => { out.push(b' '); i += 1; }
            c => { out.push(c); i += 1; }
        }
    }
    String::from_utf8(out).map_err(|_| "Invalid UTF-8 in query.".into())
}
struct Request {
    method: String, path: String, query: HashMap<String,String>, body: Vec<u8>,
}
impl Request {
    fn get(&self, key: &str) -> Result<&str> {
        self.query.get(key).map(String::as_str).ok_or_else(|| format!("Missing {key}."))
    }
}
fn local_host(host: &str) -> bool {
    if let Ok(address) = host.parse::<SocketAddr>() {
        return address.ip().is_loopback();
    }
    let host = host.strip_prefix('[').and_then(|s| s.strip_suffix(']')).unwrap_or(host);
    if let Ok(address) = host.parse::<IpAddr>() {
        return address.is_loopback();
    }
    let name = match host.split_once(':') {
        Some((name, port)) if port.parse::<u16>().is_ok() => name,
        _ => host,
    };
    name.trim_end_matches('.').eq_ignore_ascii_case("localhost")
}
fn request(stream: &TcpStream, only_local: bool) -> Result<Request> {
    let mut reader = BufReader::new(stream);
    let mut first = String::new();
    (&mut reader).take(32768).read_line(&mut first).map_err(|e| e.to_string())?;
    if !first.ends_with('\n') { return Err("Invalid request line.".into()); }
    let mut words = first.split_whitespace();
    let method = words.next().ok_or("Missing method.")?.to_string();
    let target = words.next().ok_or("Missing request target.")?;
    let mut size = 0;
    let mut client = false;
    let mut host = None;
    let mut headers = 0;
    loop {
        let mut line = String::new();
        (&mut reader).take(32768).read_line(&mut line).map_err(|e| e.to_string())?;
        headers += line.len();
        if headers > 32768 || !line.ends_with('\n') { return Err("Invalid HTTP headers.".into()); }
        if line.trim_end().is_empty() { break; }
        let (key,value) = line.split_once(':').ok_or("Invalid HTTP header.")?;
        if key.eq_ignore_ascii_case("Host") && host.replace(value.trim().to_owned()).is_some() {
            return Err("Duplicate Host header.".into());
        }
        if key.eq_ignore_ascii_case("Content-Length") { size = value.trim().parse::<usize>().map_err(|_| "Invalid body length.")?; }
        if key.eq_ignore_ascii_case("X-Client") { client = value.trim() == "workbench"; }
        if key.eq_ignore_ascii_case("Transfer-Encoding") { return Err("Unsupported transfer encoding.".into()); }
    }
    if only_local && !host.as_deref().map(local_host).unwrap_or(false) {
        return Err("Use the localhost address printed at startup.".into());
    }
    if method == "POST" && !client { return Err("Missing client header.".into()); }
    if size > LIMIT { return Err("Patch or message exceeds the 16 MiB request limit.".into()); }
    let mut body = vec![0; size];
    reader.read_exact(&mut body).map_err(|e| e.to_string())?;
    let (path, query) = target.split_once('?').unwrap_or((target, ""));
    let mut params = HashMap::new();
    for pair in query.split('&').filter(|s| !s.is_empty()) {
        let (key,value) = pair.split_once('=').unwrap_or((pair,""));
        params.insert(decode(key)?, decode(value)?);
    }
    Ok(Request { method, path: path.to_owned(), query: params, body })
}
struct Response { kind: &'static str, data: Vec<u8>, code: &'static str }
fn answer(kind: &'static str, data: String) -> Response {
    Response { kind, data: data.into_bytes(), code: "200 OK" }
}
const JSON: &str = "application/json; charset=utf-8";
const TEXT: &str = "text/plain; charset=utf-8";

fn api(repo: &Path, r: Request, lock: &Mutex<()>) -> Result<Response> {
    let _guard = if r.method == "POST" {
        Some(lock.lock().map_err(|_| "Repository lock failed.")?)
    } else { None };
    if r.method == "POST" {
        actions::require_idle(repo)?;
    }
    match (r.method.as_str(), r.path.as_str()) {
        ("GET" | "POST", "/api/action") => actions::handle(repo, &r),
        ("GET", "/") | ("GET", "/index.html") => Ok(answer("text/html; charset=utf-8", include_str!("../index.html").to_owned())),
        ("GET", "/download.zip") if env::var_os("BRANCHWORK_DOWNLOAD").is_some() => {
            let data = fs::read(env::var_os("BRANCHWORK_DOWNLOAD").unwrap()).map_err(|e| e.to_string())?;
            Ok(Response {kind: "application/zip", data, code:"200 OK"})
        }
        ("GET" | "POST", "/api/network") => { if r.method=="POST" {actions::require_idle(repo)?;} Ok(answer(JSON, network::api(repo,&r)?)) },
        ("GET" | "POST", "/api/rewrite") => rewrite::handle(repo,&r),
        ("GET", "/rewrite.js") => Ok(answer("text/javascript; charset=utf-8",include_str!("../rewrite.js").to_owned())),
        ("GET", "/network.js") => Ok(answer("text/javascript; charset=utf-8",include_str!("../network.js").to_owned())),
        ("GET", "/actions.txt") => Ok(answer(TEXT,include_str!("../ACTIONS.md").to_owned())),
        ("GET", "/objects.js") => Ok(answer("text/javascript; charset=utf-8",include_str!("../objects.js").to_owned())),
        ("GET", "/tags.js") => Ok(answer("text/javascript; charset=utf-8",include_str!("../tags.js").to_owned())),
        ("GET", "/stashes.js") => Ok(answer("text/javascript; charset=utf-8",include_str!("../stashes.js").to_owned())),
        ("GET" | "POST", "/api/stashes") => stashes::handle(repo,&r),
        ("POST", "/api/index") => index_ops::handle(repo,&r),
        ("GET", "/workspace.js") => Ok(answer("text/javascript; charset=utf-8",include_str!("../workspace.js").to_owned())),
        ("GET", "/api/tags") => {
            let data=run(repo,&["for-each-ref","--sort=-creatordate","--format=%(refname:lstrip=2)%00%(objecttype)%00%(objectname)%00%(*objecttype)%00%(*objectname)%00%(subject)","refs/tags"])?;
            let mut tags=Vec::new();
            for line in data.lines(){
                let f:Vec<_>=line.splitn(6,'\0').collect();
                if f.len()!=6 {continue;}
                let id=match (f[1],f[3]) {("commit",_)=>f[2],("tag","commit")=>f[4],_=>continue};
                tags.push(format!("{{\"name\":{},\"id\":{},\"subject\":{}}}",json(f[0]),json(id),json(f[5])));
            }
            Ok(answer(JSON,format!("[{}]",tags.join(","))))
        }
        ("GET", "/inspect.js") => Ok(answer("text/javascript; charset=utf-8",include_str!("../inspect.js").to_owned())),
        ("GET", "/api/inspect") => inspect::inspect(repo,&r),
        ("GET", "/api/history") => Ok(answer(JSON, history(repo,&r)?)),
        ("GET", "/api/branches") => Ok(answer(JSON, strings(&branches(repo)?))),
        ("GET", "/api/compare") => {
            let from = revision(repo, r.get("from")?)?;
            let to = revision(repo, r.get("to")?)?;
            let mut args = diff_args();
            args.extend([&from, &to, "--"]);
            Ok(answer(TEXT, run(repo, &args)?))
        }
        ("POST", "/api/switch") => {
            let name = std::str::from_utf8(&r.body).map_err(|_| "Invalid branch name.")?;
            let reference = format!("refs/heads/{name}");
            if name.is_empty() || name.contains('\0') ||
                run(repo, &["show-ref", "--verify", "--quiet", &reference]).is_err() {
                return Err("Choose an existing local branch.".into());
            }
            run(repo, &["switch", "--no-guess", "--no-overwrite-ignore", "--", name])?;
            Ok(answer(JSON, "{\"ok\":true}".into()))
        }
        ("POST", "/api/branch") => {
            let at = revision(repo, r.get("at")?)?;
            let name = std::str::from_utf8(&r.body).map_err(|_| "Invalid branch name.")?;
            if name.is_empty() || name.contains(['\n', '\r', '\0']) {
                return Err("Enter a valid branch name.".into());
            }
            let checked = run(repo, &["check-ref-format", "--branch", name])?;
            if checked.strip_suffix('\n') != Some(name) { return Err("Enter a literal branch name.".into()); }
            run(repo, &["branch", "--no-track", "--", name, &at])?;
            Ok(answer(JSON, "{\"ok\":true}".into()))
        }
        ("GET", "/api/files") | ("GET", "/api/diff") => {
            let id = r.get("id")?;
            let base = comparison(repo,id)?;
            let mut args = diff_args();
            let list = r.path == "/api/files";
            if list { args.extend(["--name-only","-z"]); }
            args.extend([&base,id,"--"]);
            if !list { args.push(safe_file(r.get("file")?)?); }
            let out = run(repo,&args)?;
            if list { Ok(answer(JSON, strings(&nul_list(&out)))) } else { Ok(answer(TEXT,out)) }
        }
        ("GET", "/api/status") => {
            let s = status(repo)?;
            let branch = run(repo,&["symbolic-ref","--short","-q","HEAD"]).unwrap_or_else(|_| "Detached HEAD".into());
            let name = repo.file_name().unwrap_or_default().to_string_lossy();
            // Unmerged index entries have no writable tree. The UI may still inspect them.
            Ok(answer(JSON, format!("{{\"root\":{},\"repo\":{},\"branch\":{},\"tree\":{},\"staged\":{},\"unstaged\":{}}}",
                json(&repo.to_string_lossy()),json(&name), json(branch.trim()), json(&tree(repo).unwrap_or_default()),strings(&s.staged),strings(&s.unstaged))))
        }
        ("GET", "/api/patch") => Ok(answer(TEXT,patch(repo,r.get("file")?,r.get("area")?)?)),
        ("POST", "/api/stage") => {
            let full = patch(repo,r.get("file")?,"unstaged")?;
            if full.as_bytes() != r.body { return Err("The file changed since this preview. Refresh and choose the hunk again.".into()); }
            let index = r.get("hunk")?.parse().map_err(|_| "Invalid hunk number.")?;
            let hunk = one_hunk(&full,index)?;
            with_input(repo,&["apply","--cached","--whitespace=nowarn","-"],hunk.as_bytes())?;
            Ok(answer(JSON,"{\"ok\":true}".into()))
        }
        ("POST", "/api/commit") => {
            let message = std::str::from_utf8(&r.body).map_err(|_| "Invalid commit message.")?;
            if message.trim().is_empty() || message.contains('\0') { return Err("Enter a commit message.".into()); }
            if tree(repo)? != r.get("tree")? { return Err("The staged changes have changed. Review them before committing.".into()); }
            with_input(repo,&["commit","--file=-"],&r.body)?;
            Ok(answer(JSON,"{\"ok\":true}".into()))
        }
        _ => Ok(Response { kind: TEXT, data: b"Not found.".to_vec(), code:"404 Not Found" }),
    }
}
fn handle(mut stream: TcpStream, repo: &Path, lock: &Mutex<()>, only_local: bool) -> io::Result<()> {
    stream.set_read_timeout(Some(Duration::from_secs(15)))?;
    let result = request(&stream, only_local).and_then(|r| api(repo,r,lock));
    let res = result.unwrap_or_else(|e| Response {kind: TEXT, data:e.into_bytes(), code:"400 Bad Request"});
    let disposition = if res.kind == "application/zip" { "Content-Disposition: attachment; filename=branchwork.zip\r\n" } else { "" };
    write!(stream,"HTTP/1.1 {}\r\nContent-Type: {}\r\nContent-Length: {}\r\n{}Cache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\nConnection: close\r\n\r\n",res.code,res.kind,res.data.len(),disposition)?;
    stream.write_all(&res.data)
}
fn main() -> std::result::Result<(), Box<dyn std::error::Error>> {
    let dir = env::args_os().nth(1).map(PathBuf::from).unwrap_or(env::current_dir()?);
    let top = run(&dir,&["rev-parse","--show-toplevel"])?;
    let repo = Arc::new(PathBuf::from(top.trim_end_matches('\n')).canonicalize()?);
    let bind: IpAddr = env::var("BIND_ADDR").unwrap_or_else(|_| "127.0.0.1".into()).parse()?;
    let port: u16 = env::var("PORT").unwrap_or_else(|_| "8080".into()).parse()?;
    let listener = TcpListener::bind((bind,port))?;
    let lock = Arc::new(Mutex::new(()));
    eprintln!("Open http://{} for {}",listener.local_addr()?,repo.display());
    for stream in listener.incoming() {
        let stream = stream?;
        let repo = Arc::clone(&repo);
        let lock = Arc::clone(&lock);
        thread::spawn(move || { let _ = handle(stream,&repo,&lock,bind.is_loopback()); });
    }
    Ok(())
}
