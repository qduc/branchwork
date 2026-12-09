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

fn digest(repo: &Path, bytes: &[u8]) -> Result<String> {
    Ok(with_input(repo, &["hash-object","--stdin"],bytes)?.trim().into())
}

struct Review { branch: String, token: String, files: Vec<String> }
fn review(repo: &Path, op: &str, id: &str) -> Result<Review> {
    actions::require_idle(repo)?;
    let head = run(repo,&["rev-parse","--verify","HEAD"])?;
    let branch = run(repo,&["symbolic-ref","-q","--short","HEAD"]).unwrap_or_else(|_| "Detached HEAD".into()).trim_end().to_owned();
    let mut state = vec![head, branch.clone(),op.into(),id.into()];
    let files = match op {
        "save" => {
            let paths = run(repo,&["status","--porcelain=v1","--no-renames","--untracked-files=no","--ignore-submodules=all","-z"])?;
            if paths.is_empty() { return Err("There are no tracked changes to stash.".into()); }
            for cached in [true,false] {
                let mut args = diff_args();
                args.extend(["--binary","--full-index","--ignore-submodules=all"]);
                if cached { args.push("--cached"); }
                let output = cmd(repo).args(args).output().map_err(|e|e.to_string())?;
                if !output.status.success() { return Err(String::from_utf8_lossy(&output.stderr).into_owned()); }
                state.push(digest(repo,&output.stdout)?);
            }
            nul_list(&paths)
        },
        "apply" => {
            selected(repo,id)?;
            if !run(repo,&["status","--porcelain=v1","--untracked-files=all","--ignore-submodules=none","-z"])?.is_empty() {
                return Err("Applying a stash requires a clean index and working tree, including untracked files.".into());
            }
            nul_list(&run(repo,&["stash","show","--include-untracked","--name-only","-z",id])?)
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
        let patch = run(repo,&["stash","show","--include-untracked","-p","--no-ext-diff","--no-textconv","--no-color",id])?;
        return Ok(answer(JSON,json(&patch)));
    }
    let preview = review(repo,op,id)?;
    if r.method == "GET" {
        return Ok(answer(JSON,format!("{{\"branch\":{},\"token\":{},\"files\":{}}}",
            json(&preview.branch),json(&preview.token),strings(&preview.files))));
    }
    if r.get("token")? != preview.token { return Err("The repository changed. Review the stash action again.".into()); }
    if op == "save" {
        let name = std::str::from_utf8(&r.body).map_err(|_| "Invalid stash message.")?.trim();
        if name.contains(['\0','\r','\n']) { return Err("Use a single-line stash message.".into()); }
        let mut args = vec!["stash","push"];
        if !name.is_empty() { args.extend(["-m",name]); }
        run(repo,&args)?;
    } else {
        let out = cmd(repo).args(["stash","apply","--index",id]).output().map_err(|e|e.to_string())?;
        if !out.status.success() {
            let detail=String::from_utf8_lossy(&out.stderr);
            return Err(format!("Git could not finish applying the stash. The stash is still saved. Review Local changes. {}",detail.trim()));
        }
    }
    Ok(answer(JSON,"{\"ok\":true}".into()))
}
