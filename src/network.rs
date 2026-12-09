use super::{checked, cmd, json, run, with_input, Request, Result};
use std::path::Path;
use std::process::Stdio;

#[derive(Default)]
struct Selection {
    kind: &'static str,
    reference: String,
    oid: String,
    head: String,
    remote: String,
    source: String,
    tracking: String,
    checkout: bool,
    update: bool,
    push: bool,
    ticket: String,
}

fn selection(repo: &Path, name: &str) -> Result<Selection> {
    let rows = run(repo, &["for-each-ref",
        "--format=%(refname:short)%00%(refname)%00%(objectname)%00%(symref)%00%(upstream)%00%(upstream:remotename)%00%(upstream:remoteref)",
        "refs/heads", "refs/remotes"])?;
    let parts = rows.lines().map(|line| line.split('\0').collect::<Vec<_>>())
        .find(|p| p.len() == 7 && (p[0] == name || p[1] == name))
        .ok_or("Choose an existing branch.")?;
    let current = run(repo, &["symbolic-ref", "-q", "HEAD"]).unwrap_or_default();
    let tip = run(repo, &["rev-parse", "--verify", "HEAD"]).unwrap_or_default();
    let mut s = Selection {
        head: format!("{}@{}", current.trim_end(), tip.trim_end()),
        reference: parts[1].into(), oid: parts[2].into(), ..Selection::default()
    };
    let remote_names = run(repo, &["remote"])?;
    if parts[1].starts_with("refs/heads/") {
        s.kind = "local";
        s.remote = parts[5].into();
        s.source = parts[6].into();
        s.tracking = parts[4].into();
        if remote_names.lines().any(|r| r == s.remote) && s.source.starts_with("refs/heads/") &&
            s.tracking.starts_with("refs/remotes/") && parts[3].is_empty() && !s.remote.starts_with('-') {
            s.update = current.trim_end() == parts[1];
            s.push = true;
        }
    } else {
        s.kind = "remote";
        // Git itself resolves fetch refspecs (including custom mappings) during switch --track.
        // Expose the conventional mapping when the remote and branch are unambiguous.
        for remote in remote_names.lines().filter(|r| !r.starts_with('-')) {
            let prefix = format!("refs/remotes/{remote}/");
            if let Some(branch) = parts[1].strip_prefix(&prefix) {
                let fetch = run(repo, &["config", "--get-all", &format!("remote.{remote}.fetch")]).unwrap_or_default();
                let source = format!("refs/heads/{branch}");
                let usual = format!("refs/heads/*:{prefix}*");
                let exact = format!("{source}:{}", parts[1]);
                if parts[3].is_empty() && fetch.lines().any(|l| {
                    let spec = l.trim_start_matches('+');
                    spec == usual || spec == exact
                }) {
                    s.checkout = true;
                    s.remote = remote.into();
                    s.source = source;
                    break;
                }
            }
        }
    }
    if s.update || s.push || s.checkout {
        let fetch = run(repo, &["remote", "get-url", "--all", "--", &s.remote])?;
        let push = run(repo, &["remote", "get-url", "--push", "--all", "--", &s.remote])?;
        let mirror = run(repo, &["config", "--bool", "--get", &format!("remote.{}.mirror",s.remote)]).unwrap_or_default();
        s.push &= push.lines().count() == 1 && mirror.trim_end() != "true";
        let snapshot = [s.reference.as_str(), &s.head, &s.oid, &s.remote, &s.source, &s.tracking, &fetch, &push].join("\0");
        s.ticket = with_input(repo, &["hash-object", "--stdin"], snapshot.as_bytes())?.trim_end().into();
    }
    Ok(s)
}

fn transport(repo: &Path, args: &[&str]) -> Result<String> {
    let output = cmd(repo).env("GIT_TERMINAL_PROMPT","0").env("GCM_INTERACTIVE","never")
        .env("GIT_ASKPASS","false").env("SSH_ASKPASS","false")
        .env("GIT_SSH_COMMAND","ssh -o BatchMode=yes")
        .args(args).stdin(Stdio::null()).output().map_err(|e| e.to_string())?;
    checked(output)
}

pub(super) fn api(repo: &Path, r: &Request) -> Result<String> {
    let s = selection(repo, r.get("ref")?)?;
    let branch = s.source.strip_prefix("refs/heads/").unwrap_or("");
    if r.method == "GET" {
        return Ok(format!(concat!("{{\"kind\":{},\"checkout\":{},\"update\":{},\"push\":{},",
            "\"head\":{},\"oid\":{},\"remote\":{},\"branch\":{},\"ticket\":{}}}"),
            json(s.kind), s.checkout, s.update, s.push, json(&s.head), json(&s.oid),
            json(&s.remote), json(branch), json(&s.ticket)));
    }
    if r.get("head")? != s.head || r.get("oid")? != s.oid || r.get("ticket")? != s.ticket {
        return Err("The branch or its upstream changed. Reopen the menu and review the destination.".into());
    }
    match r.get("op")? {
        "checkout" if s.checkout => {
            let name = std::str::from_utf8(&r.body).map_err(|_| "Invalid branch name.")?;
            if name.is_empty() || name.contains(['\n','\r','\0']) ||
                run(repo, &["check-ref-format","--branch",name])?.strip_suffix('\n') != Some(name) {
                return Err("Enter a literal local branch name.".into());
            }
            run(repo, &["switch","--no-overwrite-ignore","--track=direct","-c", name,"--",&s.reference])?;
        }
        "update" if s.update => {
            let spec = format!("{}:{}", s.source, s.tracking);
            transport(repo, &["fetch","--no-tags","--no-prune","--no-recurse-submodules","--refmap=","--",&s.remote,&spec])?;
            let tip = run(repo, &["rev-parse","--verify",&s.tracking])?;
            let after = selection(repo, r.get("ref")?)?;
            if after.ticket != s.ticket || !after.update {
                return Err("The checked-out branch changed during fetch. Review it before updating.".into());
            }
            run(repo, &["merge","--ff-only","--no-squash","--commit","--no-autostash","--no-overwrite-ignore","--",tip.trim_end()])?;
        }
        "push" if s.push => {
            let address = run(repo,&["remote","get-url","--push","--",&s.remote])?;
            let existing = transport(repo, &["ls-remote","--heads","--",address.trim_end(),&s.source])?;
            if !existing.lines().any(|row| row.split_once('\t').is_some_and(|(_, reference)| reference == s.source)) {
                return Err("The upstream branch no longer exists at the push destination.".into());
            }
            let spec = format!("{}:{}", s.oid, s.source);
            transport(repo,&["push","--porcelain","--no-force","--no-follow-tags","--recurse-submodules=no",
                "--",&s.remote,&spec])?;
        }
        _ => return Err("This action is unavailable for the selected branch.".into()),
    }
    Ok("{\"ok\":true}".into())
}
