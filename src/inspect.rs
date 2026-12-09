use super::*;

pub(super) fn inspect(repo: &Path, r: &Request) -> Result<Response> {
    let oid = revision(repo, r.get("ref")?)?;
    let file = r.query.get("path").map(String::as_str).unwrap_or("");
    let object = if file.is_empty() { oid.clone() } else { format!("{oid}:{}", safe_file(file)?) };
    match r.get("op")? {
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
            let base=comparison(repo,&oid)?;
            let mut args=diff_args();
            args.extend(["--binary","--full-index",&base,&oid,"--"]);
            let output=cmd(repo).args(args).output().map_err(|e|e.to_string())?;
            if !output.status.success(){return Err(String::from_utf8_lossy(&output.stderr).into_owned());}
            Ok(Response{kind:"application/octet-stream",code:"200 OK",data:output.stdout})
        }
        "working" => {
            let mut args=diff_args();
            args.extend([&oid,"--"]);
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
