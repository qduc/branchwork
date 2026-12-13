use super::{actions, checked, cmd, inspect, json, merge, revision, rewrite, run, strings, with_input, worktrees, Request, Result};
use std::collections::{HashMap, HashSet};
use std::io::{BufRead, BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Output, Stdio};
use std::sync::{Mutex, MutexGuard, OnceLock};
use std::time::Instant;

struct Operation {
    kind: &'static str,
    branch: String,
    remote: String,
    message: String,
    finished: Option<(Instant, Completion)>,
}

#[derive(Clone, Copy)]
enum Completion { Succeeded, Failed, Paused }

fn operations() -> MutexGuard<'static, HashMap<PathBuf, Operation>> {
    static OPERATIONS: OnceLock<Mutex<HashMap<PathBuf, Operation>>> = OnceLock::new();
    OPERATIONS.get_or_init(Mutex::default).lock().unwrap_or_else(|error| error.into_inner())
}

fn retain_recent(operations: &mut HashMap<PathBuf, Operation>) {
    let mut finished: Vec<_> = operations.iter().filter_map(|(path, op)| {
        op.finished.map(|(time, _)| (time, path.clone()))
    }).collect();
    if finished.len() <= 128 { return; }
    finished.sort_unstable_by_key(|(time, _)| *time);
    let excess = finished.len() - 128;
    for (_, path) in finished.into_iter().take(excess) { operations.remove(&path); }
}

pub(super) fn dismiss_progress(repo: &Path) {
    let mut entries = operations();
    if entries.get(repo).is_some_and(|entry| entry.finished.is_some()) {
        entries.remove(repo);
    }
}

pub(super) fn finish_rebase_progress(repo: &Path) {
    let mut entries = operations();
    if entries.get(repo).is_some_and(|entry| matches!(entry.finished, Some((_, Completion::Paused)))) {
        entries.remove(repo);
    }
}

pub(super) fn progress(repo: &Path) -> String {
    let mut operations = operations();
    retain_recent(&mut operations);
    operations.get(repo).map_or_else(|| "null".into(), |op| {
        let state = match op.finished {
            None => "active",
            Some((_, Completion::Succeeded)) => "succeeded",
            Some((_, Completion::Failed)) => "failed",
            Some((_, Completion::Paused)) => "paused",
        };
        format!("{{\"operation\":{},\"branch\":{},\"remote\":{},\"message\":{},\"state\":{}}}",
            json(op.kind), json(&op.branch), json(&op.remote), json(&op.message), json(state))
    })
}

struct ActiveOperation<'a>(&'a Path);

impl<'a> ActiveOperation<'a> {
    fn start(repo: &'a Path, kind: &'static str, branch: &str, remote: &str, message: &str) -> Self {
        let mut operations = operations();
        retain_recent(&mut operations);
        operations.insert(repo.to_owned(), Operation {
            kind, branch: branch.into(), remote: remote.into(), message: message.into(), finished: None,
        });
        Self(repo)
    }

    fn message(&self, message: &str) {
        if let Some(op) = operations().get_mut(self.0) {
            message.clone_into(&mut op.message);
        }
    }

    fn run(self, success: &str, failure: &str, work: impl FnOnce(&Self) -> Result<()>) -> Result<()> {
        let result = work(&self);
        match &result {
            Ok(()) => self.finish(Completion::Succeeded, success),
            Err(error) => self.finish(Completion::Failed, transfer_failure(error, failure)),
        }
        result
    }

    fn finish(&self, result: Completion, message: &str) {
        if let Some(op) = operations().get_mut(self.0) {
            op.finished = Some((Instant::now(), result));
            // Keep remote-provided stderr in the request error, out of the workspace summary.
            message.clone_into(&mut op.message);
        }
    }
}

impl Drop for ActiveOperation<'_> {
    fn drop(&mut self) {
        let mut operations = operations();
        if operations.get(self.0).is_some_and(|op| op.finished.is_none()) {
            operations.remove(self.0);
        }
    }
}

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
    fetch: bool,
    force_fetch: bool,
    update: bool,
    current: bool,
    worktree: String,
    push: bool,
    publish: bool,
    delete_remote: bool,
    push_url: String,
    ticket: String,
    fetch_identity: String,
    fetch_url: String,
}

fn selection(repo: &Path, name: &str) -> Result<Selection> {
    let mut args = vec!["for-each-ref",
        "--format=%(refname:short)%00%(refname)%00%(objectname)%00%(symref)%00%(upstream)%00%(upstream:remotename)%00%(upstream:remoteref)",
        "--"];
    if name.starts_with("refs/heads/") || name.starts_with("refs/remotes/") {
        args.push(name);
    } else {
        args.extend(["refs/heads", "refs/remotes"]);
    }
    let rows = run(repo, &args)?;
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
        let local = parts[1].trim_start_matches("refs/heads/");
        s.publish = current.trim_end() == parts[1] && parts[4].is_empty() && !remote_names.is_empty() &&
            run(repo, &["config", "--get", &format!("branch.{local}.merge")]).is_err();
        s.remote = parts[5].into();
        s.source = parts[6].into();
        s.tracking = parts[4].into();
        if remote_names.lines().any(|r| r == s.remote) && s.source.starts_with("refs/heads/") &&
            s.tracking.starts_with("refs/remotes/") && parts[3].is_empty() && !s.remote.starts_with('-') {
            s.current = current.trim_end() == parts[1];
            if !s.current {
                s.worktree = worktrees::branch_checkout(repo, parts[1].trim_start_matches("refs/heads/"))?;
            }
            s.update = s.current || s.worktree.is_empty();
            s.fetch = true;
            s.push = true;
        }
    } else {
        s.kind = "remote";
        // Git itself resolves fetch refspecs (including custom mappings) during switch --track.
        // Expose the conventional mapping when the remote and branch are unambiguous.
        let mut matches = 0;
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
                    matches += 1;
                    if matches == 1 {
                        s.checkout = true;
                        s.remote = remote.into();
                        s.source = source;
                        s.tracking = parts[1].into();
                    }
                }
            }
        }
        s.delete_remote = matches == 1 && valid_branch_ref(&s.source);
        s.fetch = s.delete_remote;
    }
    if s.update || s.push || s.checkout {
        let fetch = run(repo, &["remote", "get-url", "--all", "--", &s.remote])?;
        let push = run(repo, &["remote", "get-url", "--push", "--all", "--", &s.remote])?;
        let mirror = run(repo, &["config", "--bool", "--get", &format!("remote.{}.mirror",s.remote)]).unwrap_or_default();
        let mappings = run(repo, &["config", "--get-all", &format!("remote.{}.fetch", s.remote)]).unwrap_or_default();
        let excludes = mappings.lines().any(|mapping| mapping.starts_with('^'));
        s.force_fetch = !excludes && mappings.lines().any(|mapping| {
            mapping == format!("+{}:{}", s.source, s.tracking) ||
                mapping == format!("+refs/heads/*:refs/remotes/{}/*", s.remote) &&
                s.source.strip_prefix("refs/heads/") == s.tracking.strip_prefix(&format!("refs/remotes/{}/", s.remote))
        });
        if s.kind == "remote" && excludes { s.fetch = false; }
        let single_push_destination = push.lines().count() == 1 && mirror.trim_end() != "true";
        s.push &= single_push_destination;
        s.delete_remote &= single_push_destination;
        if single_push_destination { s.push_url = push.trim_end_matches('\n').into(); }
        if s.current && s.fetch {
            s.fetch_url = display_url(fetch.lines().next().unwrap_or_default());
            s.fetch_identity = with_input(repo, &["hash-object", "--stdin"], fetch.as_bytes())?.trim_end().into();
        }
        let snapshot = [s.reference.as_str(), &s.head, &s.oid, &s.remote, &s.source, &s.tracking,
            &s.worktree, &fetch, &push, &mirror, &mappings].join("\0");
        s.ticket = with_input(repo, &["hash-object", "--stdin"], snapshot.as_bytes())?.trim_end().into();
    }
    Ok(s)
}

fn report_transfer(operation: &ActiveOperation<'_>, line: &[u8]) {
    let line = String::from_utf8_lossy(line);
    let line = line.strip_prefix("remote: ").unwrap_or(&line).trim_start();
    for phase in ["Enumerating objects", "Counting objects", "Compressing objects", "Receiving objects",
        "Writing objects", "Resolving deltas", "Unpacking objects", "Updating files"] {
        if let Some(detail) = line.strip_prefix(phase).and_then(|tail| tail.strip_prefix(':')) {
            let percent = detail.trim_start().split_once('%').map(|(number, _)| number);
            let message = match percent.and_then(|number| number.parse::<u8>().ok()).filter(|&n| n <= 100) {
                Some(number) => format!("{phase} · {number}%"),
                None => format!("{phase}…"),
            };
            operation.message(&message);
            break;
        }
    }
}

pub(super) fn noninteractive_transport(command: &mut Command) {
    command.env("GIT_TERMINAL_PROMPT","0").env("GCM_INTERACTIVE","never")
        .env("GIT_ASKPASS","false").env("SSH_ASKPASS","false")
        .env("SSH_ASKPASS_REQUIRE","force").stdin(Stdio::null());
}

fn transport_command(repo: &Path) -> Command {
    let mut command = cmd(repo);
    noninteractive_transport(&mut command);
    command.env("GIT_SSH_COMMAND","ssh -o BatchMode=yes");
    command
}

const HTTPS_CREDENTIALS: &str = "Git could not authenticate over HTTPS. Sign in through your Git credential helper in a terminal, then retry in Branchwork.";
const SSH_CREDENTIALS: &str = "Git could not authenticate over SSH. Load the correct key into your SSH agent or configure it for this host, verify access from a terminal, then retry in Branchwork.";
const SSH_HOST_KEY: &str = "Git could not verify the SSH host key. Verify the host fingerprint and update your known hosts in a terminal, then retry in Branchwork.";
const PUSH_BEHIND: &str = "The upstream has commits that are missing locally. Fetch and update the branch, or review Pull with rebase if the branches diverged, then retry Push.";
const PUSH_LEASE_STALE: &str = "The remote branch moved since you reviewed it. Fetch and review the new commits before force-pushing.";
const PUSH_TIP_CHANGED: &str = "The push destination differs from the reviewed tip. Fetch and review the commits again.";
const DESTINATION_CHANGED: &str = "The branch or its upstream changed. Please review the destination again.";

fn transfer_failure<'a>(error: &str, fallback: &'a str) -> &'a str {
    [HTTPS_CREDENTIALS, SSH_CREDENTIALS, SSH_HOST_KEY, PUSH_BEHIND, PUSH_LEASE_STALE].into_iter()
        .find(|message| *message == error).unwrap_or(fallback)
}

pub(super) fn checked_transport(output: Output) -> Result<String> {
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).to_ascii_lowercase();
        if stderr.contains("permission denied (publickey") || stderr.contains("permission denied (keyboard-interactive") {
            return Err(SSH_CREDENTIALS.into());
        }
        if stderr.contains("host key verification failed") {
            return Err(SSH_HOST_KEY.into());
        }
        if stderr.contains("could not read username for 'http") || stderr.contains("could not read password for 'http") ||
            stderr.contains("authentication failed for 'http") || stderr.contains("requested url returned error: 401") {
            return Err(HTTPS_CREDENTIALS.into());
        }
        let stdout = String::from_utf8_lossy(&output.stdout);
        if stdout.lines().any(|line| line.starts_with("!\t") && line.ends_with("\t[rejected] (stale info)")) {
            return Err(PUSH_LEASE_STALE.into());
        }
        if stdout.lines().any(|line| {
            line.starts_with("!\t") && (line.ends_with("\t[rejected] (fetch first)") ||
                line.ends_with("\t[rejected] (non-fast-forward)"))
        }) {
            return Err(PUSH_BEHIND.into());
        }
    }
    checked(output)
}

fn transport(operation: &ActiveOperation<'_>, args: &[&str]) -> Result<String> {
    let mut child = transport_command(operation.0)
        .args(args).stdout(Stdio::piped()).stderr(Stdio::piped())
        .spawn().map_err(|e| e.to_string())?;
    let mut stderr = child.stderr.take().unwrap();
    std::thread::scope(|scope| {
        let reader = scope.spawn(|| -> std::io::Result<Vec<u8>> {
            let mut all = Vec::new();
            let mut line = Vec::new();
            let mut chunk = [0; 8192];
            loop {
                let count = stderr.read(&mut chunk)?;
                if count == 0 { break; }
                all.extend_from_slice(&chunk[..count]);
                for &byte in &chunk[..count] {
                    if matches!(byte, b'\r' | b'\n') {
                        report_transfer(operation, &line);
                        line.clear();
                    } else if line.len() < 1024 {
                        line.push(byte);
                    }
                }
            }
            report_transfer(operation, &line);
            Ok(all)
        });
        // Drain stdout while the worker collects errors and publishes stderr progress.
        let output = child.wait_with_output();
        let stderr = reader.join().map_err(|_| "Git progress reader stopped.")?;
        let mut output = output.map_err(|e| e.to_string())?;
        output.stderr = stderr.map_err(|e| e.to_string())?;
        checked_transport(output)
    })
}

struct Settings {
    remotes: Vec<String>,
    refs: String,
    head: String,
    config: String,
    ticket: String,
}

impl Settings {
    fn read(repo: &Path) -> Result<Self> {
        let remote_names = run(repo, &["remote"])?;
        let refs = run(repo, &["for-each-ref", "--format=%(refname)%00%(symref)%00%(objectname)%00%(upstream)",
            "refs/heads", "refs/remotes"])?;
        let head = run(repo, &["symbolic-ref", "-q", "HEAD"]).unwrap_or_default();
        let config = run(repo, &["config", "--null", "--list"])?;
        let snapshot = format!("{remote_names}\0{refs}\0{head}\0{config}");
        let ticket = with_input(repo, &["hash-object", "--stdin"], snapshot.as_bytes())?.trim_end().into();
        Ok(Self { remotes: remote_names.lines().map(str::to_owned).collect(), refs,
            head: head.trim_end().into(), config, ticket })
    }

    fn refs(&self) -> impl Iterator<Item = (&str, &str)> {
        self.refs.lines().filter_map(|line| {
            let mut fields = line.split('\0');
            let name = fields.next()?;
            let symbolic = fields.next()?;
            let upstream = fields.nth(1)?;
            if !symbolic.is_empty() { return None; }
            Some((name, upstream))
        })
    }

    fn response(&self, repo: &Path) -> Result<String> {
        let mut remotes = Vec::new();
        for name in &self.remotes {
            let fetch = run(repo, &["remote", "get-url", "--all", "--", name]).unwrap_or_default();
            let push = run(repo, &["remote", "get-url", "--push", "--all", "--", name]).unwrap_or_default();
            remotes.push(format!("{{\"name\":{},\"fetch\":{},\"push\":{}}}", json(name),
                strings(&fetch.lines().map(display_url).collect::<Vec<_>>()),
                strings(&push.lines().map(display_url).collect::<Vec<_>>())));
        }
        let known_refs: HashSet<_> = self.refs.lines()
            .filter_map(|line| line.split_once('\0').map(|(reference, _)| reference)).collect();
        let mut local = Vec::new();
        let mut remote = Vec::new();
        for (reference, upstream) in self.refs() {
            if let Some(name) = reference.strip_prefix("refs/heads/") {
                let missing_upstream = upstream.starts_with("refs/remotes/") && !known_refs.contains(upstream);
                local.push(format!("{{\"name\":{},\"ref\":{},\"upstream\":{},\"missingUpstream\":{missing_upstream}}}",
                    json(name), json(reference), json(upstream)));
            } else if reference.starts_with("refs/remotes/") {
                remote.push(reference.to_owned());
            }
        }
        Ok(format!("{{\"remotes\":[{}],\"localBranches\":[{}],\"remoteBranches\":{},\"head\":{},\"ticket\":{}}}",
            remotes.join(","), local.join(","), strings(&remote), json(&self.head), json(&self.ticket)))
    }
}

fn display_url(url: &str) -> String {
    let Some((scheme, rest)) = url.split_once("://") else { return url.into(); };
    let rest = rest.split(['?', '#']).next().unwrap_or_default();
    let (authority, path) = rest.split_once('/').unwrap_or((rest, ""));
    let authority = authority.rsplit('@').next().unwrap_or_default();
    format!("{scheme}://{authority}{}{path}", if rest.contains('/') { "/" } else { "" })
}

fn remote_name(repo: &Path, name: &str) -> Result<()> {
    if name.is_empty() || name.starts_with('-') || name.chars().any(char::is_control) ||
        run(repo, &["check-ref-format", &format!("refs/remotes/{name}/branch")]).is_err() {
        return Err("Enter a valid Git remote name.".into());
    }
    Ok(())
}

fn remote_url(value: &str) -> Result<()> {
    if value.is_empty() || value.trim() != value || value.starts_with('-') || value.chars().any(char::is_control) {
        return Err("Enter a valid Git URL or local path.".into());
    }
    if let Some((scheme, _)) = value.split_once("://") {
        if !matches!(scheme, "http" | "https" | "ssh" | "git" | "file" | "git+ssh" | "ssh+git") {
            return Err("Use an HTTP, SSH, Git, or file URL, or a local path.".into());
        }
    } else if value.split_once("::").is_some_and(|(helper, _)|
        helper.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '+' | '-' | '.' | '_'))) {
        return Err("Use a Git URL or local path without a custom transport helper.".into());
    }
    Ok(())
}

fn settings_api(repo: &Path, r: &Request, op: &str) -> Result<String> {
    let settings = Settings::read(repo)?;
    if r.method == "GET" && op == "settings" { return settings.response(repo); }
    if r.method != "POST" { return Err("This remote action requires confirmation.".into()); }
    if r.get("ticket")? != settings.ticket {
        if op == "publish" {
            return Err("The branch or remote configuration changed. Review publishing again.".into());
        }
        return Err("The repository settings or branch list changed. Reopen Remotes and review the settings.".into());
    }
    let body = std::str::from_utf8(&r.body).map_err(|_| "Enter UTF-8 text.")?;
    match op {
        "save-remote" => {
            let name = r.get("name")?;
            remote_name(repo, name)?;
            remote_url(body)?;
            match r.get("kind")? {
                "new" if !settings.remotes.iter().any(|remote| remote == name) => {
                    run(repo, &["remote", "add", "--", name, body])?;
                }
                "fetch" | "push" if settings.remotes.iter().any(|remote| remote == name) => {
                    let mut args = vec!["remote", "set-url"];
                    if r.get("kind")? == "push" { args.push("--push"); }
                    args.extend(["--", name, body]);
                    run(repo, &args)?;
                }
                _ => return Err("Choose an existing remote to edit, or a new remote name.".into()),
            }
        }
        "set-upstream" => {
            let reference = r.get("ref")?;
            let local = reference.strip_prefix("refs/heads/").ok_or("Choose a local branch.")?;
            if !settings.refs().any(|(name, _)| name == reference) ||
                !body.starts_with("refs/remotes/") || !settings.refs().any(|(name, _)| name == body) {
                return Err("Choose an existing local branch and a fetched remote-tracking branch.".into());
            }
            run(repo, &["branch", &format!("--set-upstream-to={body}"), "--", local])?;
        }
        "publish" => return publish_branch(repo, r, &settings),
        "fetch-remote" => {
            let remote = r.get("name")?;
            remote_name(repo, remote)?;
            if !settings.remotes.iter().any(|name| name == remote) {
                return Err("Choose an existing remote.".into());
            }
            let prefix = format!("{remote}/");
            if settings.remotes.iter().any(|name| name.starts_with(&prefix) || remote.starts_with(&format!("{name}/"))) {
                return Err("The selected remote shares a ref namespace with another remote. Fetch its configured branch instead.".into());
            }
            let mappings = run(repo, &["config", "--get-all", &format!("remote.{remote}.fetch")]).unwrap_or_default();
            let namespace = format!("refs/remotes/{remote}/");
            let mut refspecs: Vec<&str> = mappings.lines().filter(|line| {
                line.trim_start_matches('+').split_once(':').is_some_and(|(source, target)| {
                    source.starts_with("refs/heads/") && target.starts_with(&namespace)
                })
            }).collect();
            if refspecs.is_empty() {
                return Err("This remote needs a branch fetch mapping into its remote-tracking namespace.".into());
            }
            refspecs.extend(mappings.lines().filter(|line| line.starts_with('^')));
            ActiveOperation::start(repo, "fetch", "", remote, "Contacting remote…")
                .run("Remote branches fetched.", "Git could not fetch the remote branches.", |operation| {
                    let mut args = vec!["fetch", "--progress", "--no-tags", "--no-prune", "--no-recurse-submodules",
                        "--refmap=", "--", remote];
                    args.extend(refspecs);
                    transport(operation, &args)?;
                    Ok(())
                })?;
        }
        _ => return Err("Unknown remote action.".into()),
    }
    Ok("{\"ok\":true}".into())
}

fn validate_prune_mapping(settings: &Settings, remote: &str, namespace: &str) -> Result<()> {
    let folded_namespace = namespace.to_lowercase();
    if settings.remotes.iter().filter(|name| name.as_str() != remote).any(|name| {
        let other = format!("refs/remotes/{name}/").to_lowercase();
        other.starts_with(&folded_namespace) || folded_namespace.starts_with(&other)
    }) {
        return Err("The selected remote shares a ref namespace with another remote.".into());
    }

    let expected = format!("refs/heads/*:{namespace}*");
    let fetch_key = format!("remote.{remote}.fetch");
    let url_key = format!("remote.{remote}.url");
    let mut selected = 0;
    let mut has_fetch_url = false;
    for entry in settings.config.split_terminator('\0') {
        let (key, value) = entry.split_once('\n').unwrap_or((entry, ""));
        if key == url_key { has_fetch_url |= !value.is_empty(); }
        let Some(owner) = key.strip_prefix("remote.").and_then(|key| key.strip_suffix(".fetch")) else {
            continue;
        };
        let spec = value.strip_prefix('+').unwrap_or(value);
        if key == fetch_key {
            if spec != expected {
                return Err("Reviewing stale refs requires the standard branch fetch mapping.".into());
            }
            selected += 1;
        } else if let Some((_, target)) = spec.split_once(':') {
            if target.is_empty() { continue; }
            let target = target.to_lowercase();
            let literal = target.split('*').next().unwrap_or_default();
            if !target.starts_with("refs/") || target.starts_with(&folded_namespace) ||
                (target.contains('*') && folded_namespace.starts_with(literal)) {
                return Err(format!("The fetch mapping for remote {owner} may overlap this remote's tracking refs."));
            }
        }
    }
    if !has_fetch_url {
        return Err("The selected remote needs a configured fetch URL.".into());
    }
    if selected != 1 {
        return Err("Reviewing stale refs requires one standard branch fetch mapping.".into());
    }
    Ok(())
}

fn valid_branch_ref(reference: &str) -> bool {
    reference.strip_prefix("refs/heads/").is_some_and(|branch| {
        !branch.contains("..") && !branch.contains("@{") && !branch.ends_with('.') &&
            !branch.bytes().any(|byte| byte <= b' ' || byte == 127 || b"~^:?*[\\".contains(&byte)) &&
            branch.split('/').all(|part| !part.is_empty() && !part.starts_with('.') && !part.ends_with(".lock"))
    })
}

fn advertised_heads(repo: &Path, remote: &str) -> Result<HashSet<String>> {
    let format = run(repo, &["rev-parse", "--show-object-format"])?;
    let oid_len = match format.trim_end() {
        "sha1" => 40,
        "sha256" => 64,
        _ => return Err("Unsupported Git object format.".into()),
    };
    let output = checked_transport(transport_command(repo).args(["ls-remote", "--heads", "--", remote])
        .output().map_err(|e| e.to_string())?).map_err(|error| {
            if error.is_empty() { "Git could not list the remote branches.".into() } else { error }
        })?;
    let malformed = "The remote returned an invalid branch list. No tracking refs were removed.";
    if !output.is_empty() && !output.ends_with('\n') { return Err(malformed.into()); }
    let mut heads = HashSet::new();
    for row in output.split_terminator('\n') {
        let (oid, reference) = row.split_once('\t').ok_or(malformed)?;
        if oid.len() != oid_len || !oid.bytes().all(|b| b.is_ascii_hexdigit()) ||
            oid.bytes().all(|b| b == b'0') || !valid_branch_ref(reference) ||
            !heads.insert(reference.to_owned()) {
            return Err(malformed.into());
        }
    }
    Ok(heads)
}

struct StaleRef<'a> {
    reference: &'a str,
    oid: &'a str,
    tracked_by: Vec<String>,
}

fn stale_refs<'a>(settings: &'a Settings, namespace: &str, heads: &HashSet<String>) -> Vec<StaleRef<'a>> {
    // Loose refs can share a filesystem path when their names differ only in case.
    let advertised: HashSet<_> = heads.iter().map(|reference| reference.to_lowercase()).collect();
    let mut upstreams: HashMap<&str, Vec<String>> = HashMap::new();
    for (reference, upstream) in settings.refs() {
        if let Some(branch) = reference.strip_prefix("refs/heads/") {
            upstreams.entry(upstream).or_default().push(branch.to_owned());
        }
    }
    settings.refs.split_terminator('\n').filter_map(|line| {
        let mut fields = line.split('\0');
        let reference = fields.next()?;
        let symbolic = fields.next()?;
        let oid = fields.next()?;
        let branch = reference.strip_prefix(namespace)?;
        if branch.eq_ignore_ascii_case("HEAD") || !symbolic.is_empty() ||
            advertised.contains(&format!("refs/heads/{}", branch.to_lowercase())) {
            return None;
        }
        Some(StaleRef { reference, oid, tracked_by: upstreams.remove(reference).unwrap_or_default() })
    }).collect()
}

fn delete_stale_refs(repo: &Path, settings: &Settings, selected: &[&StaleRef<'_>]) -> Result<()> {
    let mut commands = String::from("start\0");
    for entry in selected {
        commands.push_str(&format!("option no-deref\0delete {}\0{}\0", entry.reference, entry.oid));
    }
    commands.push_str("prepare\0");
    let mut child = cmd(repo).env("LC_ALL", "C").args(["update-ref", "--stdin", "-z", "-m", "branchwork: prune stale remote-tracking refs"])
        .stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped())
        .spawn().map_err(|e| e.to_string())?;
    let mut input = child.stdin.take().unwrap();
    let mut output = BufReader::new(child.stdout.take().unwrap());
    let mut stderr = child.stderr.take().unwrap();
    std::thread::scope(|scope| {
        let diagnostics = scope.spawn(move || -> std::io::Result<Vec<u8>> {
            let mut bytes = Vec::new();
            stderr.by_ref().take(64 * 1024).read_to_end(&mut bytes)?;
            std::io::copy(&mut stderr, &mut std::io::sink())?;
            Ok(bytes)
        });
        let result = (|| {
            input.write_all(commands.as_bytes()).map_err(|e| e.to_string())?;
            let mut line = String::new();
            for expected in ["start: ok\n", "prepare: ok\n"] {
                line.clear();
                output.read_line(&mut line).map_err(|e| e.to_string())?;
                if line != expected { return Err("Git could not prepare the tracking ref transaction.".into()); }
            }

            // Git's no-deref old-OID check also accepts a symref with that OID. Check
            // the snapshot again after prepare has locked the selected ref names.
            if Settings::read(repo)?.ticket != settings.ticket {
                return Err("The repository settings or branch list changed. Review stale tracking refs again.".into());
            }
            input.write_all(b"commit\0").map_err(|e| e.to_string())
        })();
        drop(input);
        let mut finished = child.wait_with_output().map_err(|e| e.to_string())?;
        finished.stderr = diagnostics.join().map_err(|_| "Could not read Git diagnostics.")?
            .map_err(|e| e.to_string())?;
        match (result, checked(finished)) {
            (Err(review), Err(detail)) if !detail.is_empty() => Err(format!("{review} {detail}")),
            (Err(review), _) => Err(review),
            (Ok(()), status) => status.map(|_| ()),
        }
    })
}

fn stale_tracking_api(repo: &Path, r: &Request) -> Result<String> {
    let remote = r.get("name")?;
    remote_name(repo, remote)?;
    let settings = Settings::read(repo)?;
    if !settings.remotes.iter().any(|name| name == remote) {
        return Err("Choose an existing remote.".into());
    }
    let namespace = format!("refs/remotes/{remote}/");
    validate_prune_mapping(&settings, remote, &namespace)?;
    let selected = if r.method == "POST" {
        let body = std::str::from_utf8(&r.body).map_err(|_| "Choose valid tracking refs.")?;
        let refs = body.split('\0').map(str::to_owned).collect::<Vec<_>>();
        let distinct: HashSet<_> = refs.iter().collect();
        if refs.len() > 100 || refs.len() != distinct.len() || refs.iter().any(|name| !name.starts_with(&namespace)) {
            return Err("Choose up to 100 distinct full remote-tracking refs.".into());
        }
        refs
    } else if r.method == "GET" {
        Vec::new()
    } else {
        return Err("This action requires a review or confirmation.".into());
    };

    let heads = advertised_heads(repo, remote)?;
    let stale = stale_refs(&settings, &namespace, &heads);
    let mut snapshot = format!("stale-tracking\0{remote}\0{}\0", settings.ticket);
    for entry in &stale {
        snapshot.push_str(&format!("{}\0{}\0", entry.reference, entry.oid));
    }
    let ticket = with_input(repo, &["hash-object", "--stdin"], snapshot.as_bytes())?;
    let ticket = ticket.trim_end();
    if r.method == "GET" {
        let rows = stale.iter().map(|entry| format!("{{\"ref\":{},\"oid\":{},\"trackedBy\":{}}}",
            json(entry.reference), json(entry.oid), strings(&entry.tracked_by))).collect::<Vec<_>>();
        return Ok(format!("{{\"remote\":{},\"ticket\":{},\"refs\":[{}]}}",
            json(remote), json(ticket), rows.join(",")));
    }

    let changed = "The stale tracking refs changed. Review them again before removing any.";
    if r.get("ticket")? != ticket || Settings::read(repo)?.ticket != settings.ticket {
        return Err(changed.into());
    }
    let entries = selected.iter().map(|name| stale.iter().find(|entry| entry.reference == *name).ok_or(changed))
        .collect::<std::result::Result<Vec<_>, _>>()?;
    delete_stale_refs(repo, &settings, &entries)?;
    Ok(format!("{{\"deleted\":{}}}", strings(&selected)))
}

fn require_clean_tree(repo: &Path) -> Result<()> {
    let output = run(repo, &["status", "--porcelain=v1", "--untracked-files=no", "--ignore-submodules=none"])?;
    if !output.is_empty() { return Err("Commit or stash tracked changes before pulling with rebase.".into()); }
    Ok(())
}

fn reviewed_selection(r: &Request, s: &Selection) -> Result<()> {
    if r.get("head")? != s.head || r.get("oid")? != s.oid || r.get("ticket")? != s.ticket {
        return Err(DESTINATION_CHANGED.into());
    }
    Ok(())
}

struct DeletionTarget {
    tip: String,
    alias: String,
    url: String,
    push_url: String,
}

fn pinned_push_destination(repo: &Path, address: &str) -> Result<(String, String, String)> {
    // An ephemeral alias keeps a literal address distinct from configured remote names.
    let names = run(repo, &["remote"])?;
    let alias = (0..).map(|n| format!("branchwork-review-{n}"))
        .find(|name| !names.lines().any(|configured| configured == name))
        .ok_or("Could not select a temporary remote name.")?;
    let url = format!("remote.{alias}.url={address}");
    let push_url = format!("remote.{alias}.pushurl={address}");
    // Explicit pushurl also keeps pushInsteadOf from re-routing this alias.
    let destination = run(repo, &["-c", &url, "ls-remote", "--get-url", "--", &alias])?;
    if destination.strip_suffix('\n') != Some(address) {
        return Err("The push destination is rewritten more than once. Review the remote configuration.".into());
    }
    Ok((alias, url, push_url))
}

fn publish_branch(repo: &Path, r: &Request, settings: &Settings) -> Result<String> {
    let reference = r.get("ref")?;
    let local = reference.strip_prefix("refs/heads/").ok_or("Choose a local branch.")?;
    if settings.head != reference || !valid_branch_ref(reference) ||
        run(repo, &["config", "--get", &format!("branch.{local}.merge")]).is_ok() {
        return Err("Publish the checked-out branch before it has an upstream.".into());
    }
    let oid = settings.refs.lines().find_map(|line| {
        let mut fields = line.split('\0');
        if fields.next()? != reference { return None; }
        fields.nth(1)
    }).ok_or("Commit on this branch before publishing.")?;
    if oid != r.get("oid")? {
        return Err("The branch tip changed. Review publishing again.".into());
    }
    let remote = r.get("name")?;
    if !settings.remotes.iter().any(|name| name == remote) {
        return Err("Choose a configured remote.".into());
    }
    let namespace = format!("refs/remotes/{remote}/");
    validate_prune_mapping(settings, remote, &namespace)
        .map_err(|_| "Publishing requires a standard, unambiguous branch fetch mapping.")?;
    let tracking = format!("{namespace}{local}");
    if run(repo, &["symbolic-ref", "--quiet", &tracking]).is_ok() {
        return Err("The destination would overlap a symbolic tracking reference.".into());
    }
    let old_tracking = revision(repo, &tracking).unwrap_or_else(|_| "0".repeat(oid.len()));
    let address = run(repo, &["remote", "get-url", "--push", "--all", "--", remote])?;
    let mirror = run(repo, &["config", "--bool", "--get", &format!("remote.{remote}.mirror")]).unwrap_or_default();
    if address.lines().count() != 1 || mirror.trim_end() == "true" {
        return Err("Publishing requires a remote with one push destination and mirroring disabled.".into());
    }
    let (alias, url, push_url) = pinned_push_destination(repo, address.trim_end_matches('\n'))?;
    let lease = format!("--force-with-lease={reference}:");
    let spec = format!("{oid}:{reference}");
    let operation = ActiveOperation::start(repo, "push", local, remote, "Checking the push destination…");
    let created = (|| -> Result<bool> {
        let existing = transport(&operation, &["-c", &url, "ls-remote", "--heads", "--", &alias, reference])?;
        if existing.lines().any(|row| row.split_once('\t').is_some_and(|(_, name)| name == reference)) {
            return Ok(false);
        }
        if Settings::read(repo)?.ticket != settings.ticket {
            return Err("The branch or remote configuration changed. Review publishing again.".into());
        }
        operation.message("Creating the remote branch…");
        let output = transport(&operation, &["-c", &url, "-c", &push_url, "push", "--progress",
            "--porcelain", "--no-follow-tags", "--recurse-submodules=no", &lease, "--", &alias, &spec])?;
        if output.lines().any(|line| line.starts_with("*\t")) {
            return Ok(true);
        }
        // Git can report “up to date” if another writer creates the same tip first.
        if output.lines().any(|line| line.starts_with("=\t")) {
            return Ok(false);
        }
        Err("Git did not confirm that the remote branch was created. Review Remotes.".into())
    })();
    match created {
        Ok(true) => operation.finish(Completion::Succeeded, "Branch published."),
        Ok(false) => {
            operation.finish(Completion::Succeeded, "Existing remote branch found.");
            return Ok(format!("{{\"ok\":false,\"existing\":true,\"trackingRef\":{}}}", json(&tracking)));
        }
        Err(error) => {
            operation.finish(Completion::Failed, transfer_failure(&error, "Git could not publish the branch."));
            return Err(error);
        }
    }
    // Publishing succeeded even if updating the local tracking configuration fails.
    let tracked = Settings::read(repo).is_ok_and(|after| after.ticket == settings.ticket) &&
        run(repo, &["update-ref", "--no-deref", &tracking, oid, &old_tracking]).is_ok() &&
        run(repo, &["branch", &format!("--set-upstream-to={tracking}"), "--", local]).is_ok();
    Ok(format!("{{\"ok\":true,\"tracked\":{tracked}}}"))
}

fn deletion_target(repo: &Path, s: &Selection) -> Result<DeletionTarget> {
    let (alias, url, push_url) = pinned_push_destination(repo, &s.push_url)?;
    let output = checked_transport(transport_command(repo).args(["-c", &url, "ls-remote", "--symref",
        "--", &alias, "HEAD", &s.source]).output().map_err(|error| error.to_string())?)?;
    let mut tip = None;
    for line in output.lines() {
        let (value, reference) = line.split_once('\t').ok_or("The remote returned an invalid branch listing.")?;
        if reference == "HEAD" && value.strip_prefix("ref: ") == Some(&s.source) {
            return Err("The remote's default branch cannot be deleted here.".into());
        }
        if reference == s.source {
            if tip.is_some() || value.len() != s.oid.len() ||
                !value.bytes().all(|byte| byte.is_ascii_hexdigit()) ||
                value.bytes().all(|byte| byte == b'0') {
                return Err("The remote returned an invalid branch tip.".into());
            }
            tip = Some(value);
        }
    }
    let tip = tip.ok_or("That branch is already absent at the push destination. You can review stale tracking branches in Remotes.")?;
    if !tip.eq_ignore_ascii_case(&s.oid) {
        return Err("The server branch differs from the local tracking ref. Fetch the remote branch and review it again.".into());
    }
    Ok(DeletionTarget { tip: tip.to_ascii_lowercase(), alias, url, push_url })
}

fn delete_remote_branch(repo: &Path, r: &Request, s: &Selection) -> Result<String> {
    if !s.delete_remote { return Err("Choose a tracking branch with one unambiguous push destination.".into()); }
    reviewed_selection(r, s)?;
    let branch = s.source.strip_prefix("refs/heads/").ok_or("Choose a remote branch.")?;
    let DeletionTarget { tip, alias, url, push_url } = deletion_target(repo, s)?;
    let snapshot = format!("delete-remote\0{}\0{tip}", s.ticket);
    let token = with_input(repo, &["hash-object", "--stdin"], snapshot.as_bytes())?;
    let token = token.trim_end();
    if r.method == "GET" {
        return Ok(format!("{{\"branch\":{},\"remote\":{},\"destination\":{},\"remoteOid\":{},\"token\":{}}}",
            json(branch), json(&s.remote), json(&display_url(&s.push_url)), json(&tip), json(token)));
    }
    if !r.body.is_empty() || r.get("token")? != token {
        return Err("The remote branch review changed. Open it again before deleting.".into());
    }
    let after = selection(repo, &s.reference)?;
    if after.ticket != s.ticket || !after.delete_remote {
        return Err("The remote configuration or tracking branch changed. Review it again.".into());
    }
    let lease = format!("--force-with-lease={}:{}", s.source, tip);
    let spec = format!(":{}", s.source);
    ActiveOperation::start(repo, "delete", branch, &s.remote, "Deleting the reviewed branch…")
        .run("Remote branch deleted.", "Git could not delete the remote branch.", |operation| {
            transport(operation, &["-c", &url, "-c", &push_url, "push", "--progress",
                "--porcelain", "--no-follow-tags", "--recurse-submodules=no", &lease, "--", &alias, &spec])?;
            Ok(())
        })?;
    // The push used a pinned, ephemeral destination without a tracking mapping.
    // Only remove the local tracking ref if it still has the exact reviewed tip.
    let removed = run(repo, &["update-ref", "--no-deref", "-d", &s.tracking, &tip]).is_ok();
    Ok(format!("{{\"ok\":true,\"trackingRemoved\":{removed}}}"))
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum UpstreamAction { Fetch, Update, PullRebase, PullMerge, SwitchUpdate, SwitchRebase }

impl UpstreamAction {
    fn switches(self) -> bool { matches!(self, Self::SwitchUpdate | Self::SwitchRebase) }
    fn rebases(self) -> bool { matches!(self, Self::PullRebase | Self::SwitchRebase) }
    fn merges(self) -> bool { matches!(self, Self::PullMerge) }
}

enum UpdateOutcome { Complete, ReviewChanged, Diverged, Paused, StoppedAfterSwitch(String) }

fn ancestor(repo: &Path, older: &str, newer: &str) -> Result<bool> {
    let out = cmd(repo).args(["merge-base", "--is-ancestor", older, newer]).output()
        .map_err(|error| error.to_string())?;
    if out.status.code() == Some(1) { return Ok(false); }
    checked(out).map(|_| true)
}

fn integrate_upstream(repo: &Path, active: &ActiveOperation<'_>, s: &Selection, action: UpstreamAction, request: &Request) -> Result<UpdateOutcome> {
    let reviewed = request.query.get("reviewedUpstream").map(String::as_str);
    if action.merges() { merge::validate(repo, &s.reference, true, request)?; }
    if action.rebases() { require_clean_tree(repo)?; }
    if !valid_branch_ref(&s.source) || run(repo, &["symbolic-ref", "--quiet", &s.tracking]).is_ok() {
        return Err("Choose a branch with a direct upstream tracking ref.".into());
    }
    let force = if s.force_fetch { "+" } else { "" };
    let spec = format!("{force}{}:{}", s.source, s.tracking);
    transport(active, &["fetch", "--progress", "--no-tags", "--no-prune", "--no-prune-tags",
        "--no-recurse-submodules", "--refmap=", "--", &s.remote, &spec])?;
    if action == UpstreamAction::Fetch { return Ok(UpdateOutcome::Complete); }

    active.message("Checking the fetched branch…");
    let tip = revision(repo, &s.tracking)?;
    let after = selection(repo, &s.reference)?;
    if after.ticket != s.ticket || !after.update {
        return Err("The branch, checkout, or upstream changed during fetch. Review the branch before updating.".into());
    }
    if reviewed.is_some_and(|expected| expected != tip) {
        return Ok(UpdateOutcome::ReviewChanged);
    }
    actions::require_idle(repo)?;
    if action.rebases() {
        require_clean_tree(repo)?;
        rewrite::guard_rebase_checkout(repo, &s.oid, &tip)?;
    }
    if !action.rebases() && !action.merges() {
        let already_contains_upstream = ancestor(repo, &tip, &s.oid)?;
        if !already_contains_upstream && !ancestor(repo, &s.oid, &tip)? {
            return Ok(UpdateOutcome::Diverged);
        }
        if already_contains_upstream && !s.current && !action.switches() {
            return Ok(UpdateOutcome::Complete);
        }
    }
    if action.switches() {
        let local = s.reference.strip_prefix("refs/heads/").ok_or("Choose a local branch.")?;
        if actions::current_ref(repo).is_empty() {
            actions::protect_detached_head(repo, &actions::head(repo)?, &s.oid)?;
        }
        active.message("Switching to the selected branch…");
        run(repo, &["switch", "--no-guess", "--no-overwrite-ignore", "--", local])?;
    }

    let integrated = (|| {
        if action.switches() {
            if run(repo, &["symbolic-ref", "--quiet", "HEAD"])?.trim_end() != s.reference
                || revision(repo, "HEAD")? != s.oid {
                return Err("The selected checkout changed before integration.".into());
            }
            actions::require_idle(repo)?;
        }
        if action.rebases() {
            if action.switches() {
                // The new branch may have different ignore rules.
                require_clean_tree(repo)?;
                rewrite::guard_rebase_checkout(repo, &s.oid, &tip)?;
            }
            active.message("Rebasing the local branch…");
            run(repo, &["-c", "rebase.autoSquash=false", "-c", "rebase.updateRefs=false", "rebase",
                "--merge", "--no-autostash", "--no-fork-point", "--no-rebase-merges", "--", &tip])?;
        } else if action.merges() {
            active.message("Merging upstream into the local branch…");
            merge::apply(repo, &s.reference, &s.oid, &tip, true, request)?;
        } else if s.current || action.switches() {
            active.message("Fast-forwarding the local branch…");
            run(repo, &["merge", "--ff-only", "--no-squash", "--commit", "--no-autostash",
                "--no-overwrite-ignore", "--", &tip])?;
        } else {
            active.message("Fast-forwarding the unchecked-out branch…");
            let local = format!("{tip}:{}", s.reference);
            // Fetch rejects checked-out branches and diverged tips without
            // touching any working files.
            run(repo, &["-c", "protocol.file.allow=always", "fetch", "--no-write-fetch-head",
                "--no-auto-maintenance", "--no-tags", "--no-prune", "--no-prune-tags",
                "--no-recurse-submodules", "--refmap=", "--", ".", &local])?;
        }
        Ok(())
    })();
    match integrated {
        Ok(()) => Ok(UpdateOutcome::Complete),
        Err(_) if action.rebases() && actions::operation(repo).is_ok_and(|op| op == "rebase") => Ok(UpdateOutcome::Paused),
        Err(_) if action.merges() && actions::operation(repo).is_ok_and(|op| op == "merge") => Ok(UpdateOutcome::Paused),
        Err(reason) if action.switches() => Ok(UpdateOutcome::StoppedAfterSwitch(reason)),
        Err(reason) => Err(reason),
    }
}

fn update_from_upstream(repo: &Path, s: &Selection, action: UpstreamAction, request: &Request) -> Result<String> {
    let branch = s.source.strip_prefix("refs/heads/").unwrap_or("");
    let local = s.reference.strip_prefix("refs/heads/").unwrap_or("");
    let (kind, success, failure) = match action {
        UpstreamAction::Fetch => ("fetch", "Remote-tracking branch fetched.", "Git could not fetch the branch."),
        UpstreamAction::PullRebase => ("pull", "Branch rebased onto its upstream.", "Git could not complete the pull with rebase."),
        UpstreamAction::PullMerge => ("pull", "Upstream merged into local branch.", "Git could not complete the pull with merge."),
        UpstreamAction::SwitchRebase => ("pull", "Switched and rebased onto upstream.", "Git could not switch and pull with rebase."),
        UpstreamAction::SwitchUpdate => ("fetch", "Switched and updated from upstream.", "Git could not switch and update the branch."),
        UpstreamAction::Update => ("fetch", "Local branch updated.", "Git could not update the local branch."),
    };
    let active = ActiveOperation::start(repo, kind, branch, &s.remote, "Contacting remote…");
    let (ok, paused, message) = match integrate_upstream(repo, &active, s, action, request) {
        Ok(UpdateOutcome::Complete) => {
            active.finish(Completion::Succeeded, success);
            (true, false, success.to_owned())
        }
        Ok(UpdateOutcome::ReviewChanged) => {
            let message = "The upstream changed. Review the fetched commits before pulling again.";
            active.finish(Completion::Succeeded, message);
            return Ok(format!(r#"{{"ok":false,"reviewedUpstreamChanged":true,"message":{}}}"#, json(message)));
        }
        Ok(UpdateOutcome::Diverged) => {
            let message = if s.current {
                "The branches have diverged. Use Pull with rebase or Pull with merge to integrate upstream commits."
            } else {
                "The branches have diverged. Use Switch and pull with rebase in Remote actions to replay local commits."
            };
            active.finish(Completion::Failed, message);
            return Err(message.into());
        }
        Ok(UpdateOutcome::Paused) => {
            let message = if action.merges() {
                "Merge paused. Review Local Changes to continue or abort."
            } else {
                "Rebase paused. Review Local Changes to continue or abort."
            };
            active.finish(Completion::Paused, message);
            (true, true, message.to_owned())
        }
        Ok(UpdateOutcome::StoppedAfterSwitch(reason)) => {
            active.finish(Completion::Failed, "Switched to the selected branch. Integration stopped.");
            (false, false, reason)
        }
        Err(error) => {
            active.finish(Completion::Failed, transfer_failure(&error, failure));
            return Err(error);
        }
    };
    Ok(format!("{{\"ok\":{ok},\"paused\":{paused},\"switched\":{},\"branch\":{},\"message\":{}}}",
        action.switches(), json(local), json(&message)))
}

fn push_reviewed(repo: &Path, r: &Request, s: &Selection, branch: &str, force: bool) -> Result<()> {
    let expected = if force {
        let expected = r.get("expectedUpstream")?;
        let tracking = revision(repo, &s.tracking)
            .map_err(|_| "The local upstream tracking ref is missing. Fetch the branch before force-pushing.")?;
        if !expected.eq_ignore_ascii_case(&tracking) { return Err(PUSH_LEASE_STALE.into()); }
        Some(expected)
    } else {
        r.query.get("expectedUpstream").map(String::as_str)
    };
    let (success, failure) = if force {
        ("Branch force-pushed with lease.", "Git could not force-push the branch.")
    } else {
        ("Branch pushed.", "Git could not push the branch.")
    };
    ActiveOperation::start(repo, "push", branch, &s.remote, "Checking the upstream branch…")
        .run(success, failure, |operation| {
            let (alias, url, push_url) = pinned_push_destination(repo, &s.push_url)?;
            let existing = transport(operation, &["-c", &url, "ls-remote", "--symref", "--", &alias, "HEAD", &s.source])?;
            let mut live_tip = None;
            for line in existing.lines() {
                let (value, reference) = line.split_once('\t')
                    .ok_or("The remote returned an invalid branch listing.")?;
                if force && reference == "HEAD" && value.strip_prefix("ref: ") == Some(&s.source) {
                    return Err("The remote’s default branch cannot be force-pushed here.".into());
                }
                if reference == s.source { live_tip = Some(value); }
            }
            let tip = live_tip.ok_or("The upstream branch no longer exists at the push destination.")?;
            if expected.is_some_and(|value| !value.eq_ignore_ascii_case(tip)) {
                return Err(if force { PUSH_LEASE_STALE } else { PUSH_TIP_CHANGED }.into());
            }
            let protection = if force { format!("--force-with-lease={}:{}", s.source, tip) } else { "--no-force".into() };
            let spec = format!("{}:{}", s.oid, s.source);

            // Keep the real remote name for hooks and Git's tracking updates when Git
            // supports resetting a multi-valued pushurl. Older versions append instead.
            let reset = format!("remote.{}.pushurl=", s.remote);
            let pinned = format!("{reset}{}", s.push_url);
            let mirror = format!("remote.{}.mirror=false", s.remote);
            let tracking = format!("remote.{alias}.fetch=+{}:{}", s.source, s.tracking);
            let probe = format!("{reset}branchwork-reset-probe");
            let resets_urls = run(repo, &["-c", &probe, "-c", &reset, "-c", &pinned,
                "remote", "get-url", "--push", "--all", "--", &s.remote])
                .is_ok_and(|urls| urls.strip_suffix('\n') == Some(s.push_url.as_str()));
            let (remote, config) = if resets_urls {
                (&s.remote, [&reset, &pinned, &mirror])
            } else {
                (&alias, [&url, &push_url, &tracking])
            };
            // Configuration or the selected branch may have changed during ls-remote.
            reviewed_selection(r, &selection(repo, &s.reference)?)?;
            operation.message("Contacting the push destination…");
            transport(operation, &["-c", config[0], "-c", config[1], "-c", config[2],
                "push", "--progress", "--porcelain", "--no-follow-tags", "--recurse-submodules=no",
                &protection, "--", remote, &spec])?;
            Ok(())
        })
}

pub(super) fn handle(repo: &Path, r: &Request) -> Result<super::Response> {
    match api(repo, r) {
        Ok(body) => Ok(super::answer(super::JSON, body)),
        Err(error) => {
            // A moved remote tip calls for Fetch. Changed checkout settings need
            // a fresh local review before contacting any destination.
            let code = match error.as_str() {
                PUSH_TIP_CHANGED | PUSH_BEHIND | PUSH_LEASE_STALE => "409 Conflict",
                DESTINATION_CHANGED => "412 Precondition Failed",
                _ => return Err(error),
            };
            Ok(super::Response { kind: super::TEXT, data: error.into_bytes(), code })
        }
    }
}

fn api(repo: &Path, r: &Request) -> Result<String> {
    let op = r.query.get("op").map(String::as_str).unwrap_or_default();
    if op == "stale-tracking" { return stale_tracking_api(repo, r); }
    if matches!(op, "settings" | "save-remote" | "set-upstream" | "fetch-remote" | "publish") {
        return settings_api(repo, r, op);
    }
    let s = selection(repo, r.get("ref")?)?;
    if op == "delete-remote" { return delete_remote_branch(repo, r, &s); }
    let branch = s.source.strip_prefix("refs/heads/").unwrap_or("");
    if r.method == "GET" {
        let can_switch = s.kind == "local" && s.update && !s.current;
        let upstream_oid = if s.push || s.current {
            revision(repo, &s.tracking).ok()
        } else {
            None
        };
        let counts = if s.current && r.query.get("counts").is_some_and(|value| value == "1") {
            upstream_oid.as_deref().and_then(|upstream| {
                inspect::divergence_counts(repo, &format!("{}...{upstream}", s.oid)).ok()
            })
        } else {
            None
        };
        let counts = counts.map_or_else(|| "null".into(), |(ahead, behind)| {
            format!("{{\"ahead\":{ahead},\"behind\":{behind}}}")
        });
        let push_lease = s.push && upstream_oid.is_some();
        let policy = if s.current { merge::review(repo, &s.reference, true) } else { String::new() };
        return Ok(format!(concat!("{{\"kind\":{},\"checkout\":{},\"fetch\":{},\"update\":{},\"current\":{},\"worktree\":{},",
            "\"switch-update\":{},\"switch-rebase\":{},",
            "\"pull-rebase\":{},\"pull-merge\":{},\"push\":{},\"push-lease\":{},\"publish\":{},\"delete-remote\":{},\"head\":{},\"oid\":{},\"upstreamOid\":{},\"remote\":{},\"branch\":{},\"ticket\":{},\"fetchIdentity\":{},\"fetchUrl\":{},\"pushUrl\":{},\"counts\":{}{}}}"),
            json(s.kind), s.checkout, s.fetch, s.update, s.current, json(&s.worktree), can_switch, can_switch,
            s.current, s.current, s.push, push_lease, s.publish, s.delete_remote, json(&s.head), json(&s.oid),
            json(upstream_oid.as_deref().unwrap_or("")), json(&s.remote), json(branch), json(&s.ticket), json(&s.fetch_identity), json(&s.fetch_url), json(&display_url(&s.push_url)), counts, policy));
    }
    reviewed_selection(r, &s)?;
    match r.get("op")? {
        "checkout" if s.checkout => {
            let name = std::str::from_utf8(&r.body).map_err(|_| "Invalid branch name.")?;
            if name.is_empty() || name.contains(['\n','\r','\0']) ||
                run(repo, &["check-ref-format","--branch",name])?.strip_suffix('\n') != Some(name) {
                return Err("Enter a literal local branch name.".into());
            }
            if actions::current_ref(repo).is_empty() {
                actions::protect_detached_head(repo, &actions::head(repo)?, &s.oid)?;
            }
            run(repo, &["switch","--no-overwrite-ignore","--track=direct","-c", name,"--",&s.reference])?;
        }
        "fetch" if s.fetch => return update_from_upstream(repo, &s, UpstreamAction::Fetch, r),
        "update" if s.update => return update_from_upstream(repo, &s, UpstreamAction::Update, r),
        "pull-rebase" if s.current => return update_from_upstream(repo, &s, UpstreamAction::PullRebase, r),
        "pull-merge" if s.current => return update_from_upstream(repo, &s, UpstreamAction::PullMerge, r),
        "switch-update" if s.update && !s.current => return update_from_upstream(repo, &s, UpstreamAction::SwitchUpdate, r),
        "switch-rebase" if s.update && !s.current => return update_from_upstream(repo, &s, UpstreamAction::SwitchRebase, r),
        "push" | "push-lease" if s.push => push_reviewed(repo, r, &s, branch, op == "push-lease")?,
        _ => return Err("This action is unavailable for the selected branch.".into()),
    }
    Ok("{\"ok\":true}".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stale_tracking_preserves_case_variants_and_rejects_overlapping_mappings() {
        let namespace = "refs/remotes/origin/";
        let mut settings = Settings {
            remotes: vec!["origin".into(), "backup".into()],
            refs: format!("{namespace}topic\0\0{}\0\n", "a".repeat(40)),
            head: String::new(),
            config: format!("remote.origin.url\nsource.git\0remote.origin.fetch\n+refs/heads/*:{namespace}*\0"),
            ticket: String::new(),
        };
        assert!(validate_prune_mapping(&settings, "origin", namespace).is_ok());
        let advertised = HashSet::from(["refs/heads/Topic".to_owned()]);
        assert!(stale_refs(&settings, namespace, &advertised).is_empty());
        settings.config.push_str("remote.backup.fetch\n+refs/heads/*:refs/remotes/ORIGIN/*\0");
        assert!(validate_prune_mapping(&settings, "origin", namespace).is_err());
    }
}
