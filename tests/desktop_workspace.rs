use git_workbench::{DesktopResponse, DesktopWorkspace};
use std::env;
use std::fmt::Write as _;
use std::fs;
use std::io::{self, Write as _};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{SystemTime, UNIX_EPOCH};

const FIXTURE: &str = "BRANCHWORK_DESKTOP_TEST_FIXTURE";

struct Scratch(PathBuf);

impl Scratch {
    fn new() -> Self {
        let stamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        for attempt in 0..100 {
            let path = env::temp_dir().join(format!(
                "branchwork-desktop-{}-{stamp}-{attempt}",
                std::process::id()
            ));
            match fs::create_dir(&path) {
                Ok(()) => return Self(path),
                Err(error) if error.kind() == io::ErrorKind::AlreadyExists => continue,
                Err(error) => panic!("could not create {}: {error}", path.display()),
            }
        }
        panic!("could not allocate a desktop workspace fixture");
    }
}

impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn git(repo: &Path, args: &[&str]) -> String {
    let output = Command::new("git")
        .current_dir(repo)
        .args(args)
        .output()
        .expect("could not run Git");
    assert!(
        output.status.success(),
        "git {args:?} in {} failed: {}",
        repo.display(),
        String::from_utf8_lossy(&output.stderr)
    );
    String::from_utf8(output.stdout).unwrap()
}

fn git_batch(repo: &Path, args: &[&str], commands: &str) {
    let mut child = Command::new("git")
        .current_dir(repo)
        .args(args)
        .stdin(Stdio::piped())
        .spawn()
        .expect("could not run Git");
    let written = child.stdin.take().unwrap().write_all(commands.as_bytes());
    let status = child.wait().expect("could not wait for Git");
    assert!(status.success(), "git {args:?} in {}: {status}", repo.display());
    written.expect("could not write Git commands");
}

// The fixture commits inherit the first parent's tree, so one fast-import can
// build the full graph without starting Git separately for each commit.
fn append_fixture_commit(commands: &mut String, reference: &str, subject: &str, parents: &[&str]) {
    // Keep these commits newer than the initial fixtures even within the same second.
    let timestamp = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_secs() + 1;
    writeln!(
        commands,
        "commit {reference}\ncommitter Branchwork Test <branchwork@example.test> {timestamp} +0000\ndata {}\n{subject}",
        subject.len()
    ).unwrap();
    if let Some((first, rest)) = parents.split_first() {
        writeln!(commands, "from {first}").unwrap();
        for parent in rest {
            writeln!(commands, "merge {parent}").unwrap();
        }
    }
    commands.push('\n');
}

fn create_checkout(root: &Path, name: &str, files: &[&str]) -> PathBuf {
    let repo = root.join(name);
    fs::create_dir(&repo).unwrap();
    git(
        &repo,
        &["init", "--quiet", "--template=", "--initial-branch=main"],
    );
    git(&repo, &["config", "user.name", "Branchwork Test"]);
    git(&repo, &["config", "user.email", "branchwork@example.test"]);
    git(&repo, &["config", "core.autocrlf", "false"]);
    for file in files {
        fs::write(repo.join(file), "initial\n").unwrap();
    }
    git(&repo, &["add", "--", "."]);
    git(&repo, &["commit", "--quiet", "-m", "Initial fixture"]);
    for file in files {
        fs::write(repo.join(file), "edited contents\n").unwrap();
    }
    repo
}

fn json(response: DesktopResponse) -> String {
    let body = String::from_utf8(response.body).unwrap();
    assert_eq!(response.status, 200, "{body}");
    assert_eq!(response.mime, "application/json; charset=utf-8");
    body
}

fn object_id<'a>(body: &'a str, name: &str) -> &'a str {
    let oid = body
        .split_once(&format!("\"{name}\":\""))
        .unwrap()
        .1
        .split('"')
        .next()
        .unwrap();
    assert!(matches!(oid.len(), 40 | 64), "{body}");
    assert!(oid.bytes().all(|byte| byte.is_ascii_hexdigit()), "{body}");
    oid
}

fn network_review(path: &str, state: &str) -> String {
    let head = state.split_once("\"head\":\"").unwrap().1.split('"').next().unwrap();
    format!("{path}&head={}&oid={}&ticket={}", head.replace('@', "%40"),
        object_id(state, "oid"), object_id(state, "ticket"))
}

fn reviewed_commit(workspace: &DesktopWorkspace, checkout: &str) -> String {
    let status = json(workspace.request("GET", &format!("/r/{checkout}/api/status"), vec![]));
    commit_request(checkout, &status)
}

fn commit_request(checkout: &str, status: &str) -> String {
    let field = |name| status.split_once(&format!("\"{name}\":\"")).unwrap().1.split('"').next().unwrap();
    format!("/r/{checkout}/api/commit?tree={}&currentRef={}&head={}",
        object_id(status, "tree"), field("currentRef"), field("head"))
}

#[test]
fn desktop_searches_history_backups_beyond_the_first_hundred() {
    let scratch = Scratch::new();
    let repo = create_checkout(&scratch.0, "history backups", &["base.txt"]);
    let older = git(&repo, &["rev-parse", "HEAD"]);
    let older = older.trim();
    let mut commits = String::new();
    for number in 1..=105 {
        append_fixture_commit(
            &mut commits, &format!("refs/fixture/backups/{number:03}"),
            &format!("Saved topic {number:03}"), &[older],
        );
    }
    git_batch(&repo, &["fast-import", "--quiet"], &commits);
    let mut refs = format!("create refs/branchwork/backups/{older} {older}\n");
    for line in git(&repo, &["for-each-ref", "--format=%(refname) %(objectname)", "refs/fixture/backups"]).lines() {
        let (reference, oid) = line.split_once(' ').unwrap();
        writeln!(refs, "create refs/branchwork/backups/{oid} {oid}\ndelete {reference} {oid}").unwrap();
    }
    git_batch(&repo, &["update-ref", "--stdin"], &refs);
    let workspace = DesktopWorkspace::open(scratch.0.join("state"), None).unwrap();
    let id = workspace.register(&repo).unwrap();
    let route = format!("/r/{id}/api/rewrite?op=backups");
    let get = |params: &str| json(workspace.request("GET", &format!("{route}{params}"), vec![]));
    let first = get("&page=0");
    assert!(first.contains(r#""total":106,"page":0,"pages":4,"start":0,"end":30"#), "{first}");
    assert_eq!(first.matches("\"id\":").count(), 30);
    let last = get("&page=9");
    assert!(last.contains(r#""total":106,"page":3,"pages":4,"start":90,"end":106"#), "{last}");
    assert_eq!(last.matches("\"id\":").count(), 16);
    assert!(last.contains(&format!(r#""id":"{older}","subject":"Initial fixture""#)), "{last}");
    let searched = get(&format!("&page=0&q={}", older[..12].to_uppercase()));
    assert!(searched.contains(&format!(r#""id":"{older}","subject":"Initial fixture""#)), "{searched}");
    assert!(searched.contains(r#""total":1,"page":0,"pages":1"#), "{searched}");
}

#[test]
fn desktop_amends_reviewed_staged_paths_and_backs_up_the_previous_tip() {
    let scratch = Scratch::new();
    let repo = create_checkout(&scratch.0, "amend checkout", &["staged.txt", "local.txt"]);
    git(&repo, &["add", "--", "staged.txt"]);
    fs::write(repo.join("staged.txt"), "later unstaged edit\n").unwrap();
    let workspace = DesktopWorkspace::open(scratch.0.join("state"), None).unwrap();
    let id = workspace.register(&repo).unwrap();
    let old = git(&repo, &["rev-parse", "HEAD"]);
    let old = old.trim();
    let route = |state: &str| format!("{}&amend=1", commit_request(&id, state));
    let status = || json(workspace.request("GET", &format!("/r/{id}/api/status"), vec![]));
    let message = b"Amended fixture\n\nAdd the reviewed edit.".to_vec();
    let url = route(&status());
    let read = workspace.request("GET", &url, vec![]);
    assert_eq!(json(read), r#"{"message":"Initial fixture","paths":["staged.txt"],"count":1}"#);

    git(&repo, &["update-ref", "refs/remotes/origin/main", "HEAD"]);
    let published = workspace.request("POST", &url, message.clone());
    assert_ne!(published.status, 200);
    assert!(String::from_utf8(published.body).unwrap().contains("origin/main"));
    assert_eq!(git(&repo, &["rev-parse", "HEAD"]).trim(), old);
    git(&repo, &["update-ref", "-d", "refs/remotes/origin/main"]);

    git(&repo, &["add", "--", "local.txt"]);
    assert_ne!(workspace.request("POST", &url, message.clone()).status, 200);
    git(&repo, &["restore", "--staged", "--", "local.txt"]);
    let result = json(workspace.request("POST", &route(&status()), message));
    let new = git(&repo, &["rev-parse", "HEAD"]);
    assert_ne!(new.trim(), old);
    assert_eq!(object_id(&result, "id"), new.trim());
    assert_eq!(git(&repo, &["rev-parse", &format!("refs/branchwork/backups/{old}")]).trim(), old);
    assert_eq!(git(&repo, &["rev-list", "--count", "HEAD"]).trim(), "1");
    assert_eq!(git(&repo, &["show", "HEAD:staged.txt"]), "edited contents\n");
    assert_eq!(git(&repo, &["show", "HEAD:local.txt"]), "initial\n");
    assert_eq!(fs::read_to_string(repo.join("staged.txt")).unwrap(), "later unstaged edit\n");
    assert_eq!(git(&repo, &["diff", "--name-only"]), "local.txt\nstaged.txt\n");
}

#[test]
fn desktop_amends_only_the_message_of_an_empty_commit_with_unstaged_edits() {
    let scratch = Scratch::new();
    let repo = create_checkout(&scratch.0, "message only", &["guide.txt"]);
    git(&repo, &["commit", "--allow-empty", "-m", "Original empty commit"]);
    let workspace = DesktopWorkspace::open(scratch.0.join("state"), None).unwrap();
    let id = workspace.register(&repo).unwrap();
    let previous = git(&repo, &["rev-parse", "HEAD"]);
    let tree = git(&repo, &["rev-parse", "HEAD^{tree}"]);
    let parent = git(&repo, &["rev-parse", "HEAD^"]);
    let backup = format!("refs/branchwork/backups/{}", previous.trim());
    let url = format!("{}&amend=1", reviewed_commit(&workspace, &id));

    assert_eq!(json(workspace.request("GET", &url, vec![])),
        r#"{"message":"Original empty commit","paths":[],"count":0}"#);
    assert_ne!(workspace.request("POST", &url, b"Original empty commit\n".to_vec()).status, 200);
    assert!(git(&repo, &["for-each-ref", &backup]).is_empty());

    let result = json(workspace.request("POST", &url, b"New message".to_vec()));
    assert_ne!(object_id(&result, "id"), previous.trim());
    assert_eq!(git(&repo, &["show", "-s", "--format=%s", "HEAD"]), "New message\n");
    assert_eq!(git(&repo, &["rev-parse", "HEAD^{tree}"]), tree);
    assert_eq!(git(&repo, &["rev-parse", "HEAD^"]), parent);
    assert_eq!(git(&repo, &["rev-parse", &backup]), previous);
    assert_eq!(git(&repo, &["diff", "--name-only"]), "guide.txt\n");
    assert_eq!(fs::read_to_string(repo.join("guide.txt")).unwrap(), "edited contents\n");
}

#[test]
fn desktop_amends_only_the_message_and_keeps_staged_changes() {
    let scratch = Scratch::new();
    let repo = create_checkout(&scratch.0, "keep staged", &["guide.txt"]);
    git(&repo, &["add", "--", "guide.txt"]);
    fs::write(repo.join("guide.txt"), "another working edit\n").unwrap();
    let workspace = DesktopWorkspace::open(scratch.0.join("state"), None).unwrap();
    let id = workspace.register(&repo).unwrap();
    let previous = git(&repo, &["rev-parse", "HEAD"]);
    let commit_tree = git(&repo, &["rev-parse", "HEAD^{tree}"]);
    let staged_tree = git(&repo, &["write-tree"]);
    let backup = format!("refs/branchwork/backups/{}", previous.trim());
    let url = format!("{}&amend=message", reviewed_commit(&workspace, &id));

    assert_ne!(workspace.request("POST", &url, b"Initial fixture".to_vec()).status, 200);
    assert!(git(&repo, &["for-each-ref", &backup]).is_empty());
    let result = json(workspace.request("POST", &url, b"Correct just the message".to_vec()));
    assert_ne!(object_id(&result, "id"), previous.trim());
    assert_eq!(git(&repo, &["show", "-s", "--format=%s", "HEAD"]), "Correct just the message\n");
    assert_eq!(git(&repo, &["rev-parse", "HEAD^{tree}"]), commit_tree);
    assert_eq!(git(&repo, &["write-tree"]), staged_tree);
    assert_eq!(git(&repo, &["rev-parse", &backup]), previous);
    assert_eq!(fs::read_to_string(repo.join("guide.txt")).unwrap(), "another working edit\n");
}

#[test]
fn desktop_commit_rejects_a_changed_branch_head_and_tree() {
    let scratch = Scratch::new();
    let repo = create_checkout(&scratch.0, "commit-review", &["guide.txt"]);
    git(&repo, &["branch", "same-tip"]);
    git(&repo, &["add", "guide.txt"]);
    let workspace = DesktopWorkspace::open(scratch.0.join("state"), None).unwrap();
    let checkout = workspace.register(&repo).unwrap();
    let reviewed = reviewed_commit(&workspace, &checkout);
    let initial = git(&repo, &["rev-parse", "HEAD"]);
    let staged = git(&repo, &["write-tree"]);
    let commit = |path| workspace.request("POST", path, b"Reviewed change".to_vec());

    git(&repo, &["switch", "same-tip"]);
    assert_eq!(git(&repo, &["rev-parse", "HEAD"]), initial);
    assert_eq!(git(&repo, &["write-tree"]), staged);
    let wrong_branch = commit(&reviewed);
    assert_ne!(wrong_branch.status, 200);
    assert!(String::from_utf8_lossy(&wrong_branch.body).contains("branch or HEAD changed"));
    assert_eq!(git(&repo, &["rev-parse", "HEAD"]), initial);

    git(&repo, &["switch", "main"]);
    let initial_tree = git(&repo, &["rev-parse", "HEAD^{tree}"]);
    let new_head = git(&repo, &["commit-tree", initial_tree.trim(), "-p", initial.trim(), "-m", "External update"]);
    git(&repo, &["update-ref", "refs/heads/main", new_head.trim()]);
    assert_eq!(git(&repo, &["write-tree"]), staged);
    let wrong_head = commit(&reviewed);
    assert_ne!(wrong_head.status, 200);
    assert!(String::from_utf8_lossy(&wrong_head.body).contains("branch or HEAD changed"));
    assert_eq!(git(&repo, &["rev-parse", "HEAD"]), new_head);

    let reviewed = reviewed_commit(&workspace, &checkout);
    fs::write(repo.join("guide.txt"), "new staging\n").unwrap();
    git(&repo, &["add", "guide.txt"]);
    let wrong_tree = commit(&reviewed);
    assert_ne!(wrong_tree.status, 200);
    assert!(String::from_utf8_lossy(&wrong_tree.body).contains("staged changes have changed"));
    assert_eq!(git(&repo, &["rev-parse", "HEAD"]), new_head);

    let success = json(commit(&reviewed_commit(&workspace, &checkout)));
    assert!(success.contains("\"currentRef\":\"refs/heads/main\""), "{success}");
    assert_eq!(object_id(&success, "id"), git(&repo, &["rev-parse", "HEAD"]).trim());
    assert_eq!(git(&repo, &["rev-parse", "HEAD^"]), new_head);
}

#[test]
fn desktop_commit_supports_unborn_and_detached_head() {
    let scratch = Scratch::new();
    let repo = create_checkout(&scratch.0, "commit-checkouts", &["guide.txt"]);
    git(&repo, &["update-ref", "-d", "refs/heads/main"]);
    git(&repo, &["add", "guide.txt"]);
    let workspace = DesktopWorkspace::open(scratch.0.join("state"), None).unwrap();
    let checkout = workspace.register(&repo).unwrap();
    let commit = || json(workspace.request("POST", &reviewed_commit(&workspace, &checkout), b"Reviewed change".to_vec()));

    let root = commit();
    assert!(root.contains("\"currentRef\":\"refs/heads/main\""), "{root}");
    assert_eq!(object_id(&root, "id"), git(&repo, &["rev-parse", "HEAD"]).trim());
    assert_eq!(git(&repo, &["rev-list", "--count", "HEAD"]).trim(), "1");

    git(&repo, &["switch", "--detach"]);
    fs::write(repo.join("guide.txt"), "detached staging\n").unwrap();
    git(&repo, &["add", "guide.txt"]);
    let detached = commit();
    assert!(detached.contains("\"currentRef\":\"\""), "{detached}");
    assert_eq!(object_id(&detached, "id"), git(&repo, &["rev-parse", "HEAD"]).trim());
    assert_eq!(object_id(&root, "id"), git(&repo, &["rev-parse", "refs/heads/main"]).trim());
}

#[cfg(unix)]
#[test]
fn desktop_commit_preserves_hooks_and_reports_the_written_commit() {
    use std::os::unix::fs::PermissionsExt;

    let scratch = Scratch::new();
    let repo = create_checkout(&scratch.0, "commit-hooks", &["guide.txt"]);
    git(&repo, &["branch", "same-tip"]);
    git(&repo, &["add", "guide.txt"]);
    git(&repo, &["config", "core.abbrev", "4"]);
    fs::create_dir_all(repo.join(".git/hooks")).unwrap();
    let hook = |name, body| {
        let path = repo.join(".git/hooks").join(name);
        fs::write(&path, body).unwrap();
        fs::set_permissions(&path, fs::Permissions::from_mode(0o755)).unwrap();
    };
    hook("pre-commit", "#!/bin/sh\necho 'staged by hook' > hook.txt\ngit add hook.txt\n");
    hook("post-commit", "#!/bin/sh\ngit switch same-tip\n");
    let workspace = DesktopWorkspace::open(scratch.0.join("state"), None).unwrap();
    let checkout = workspace.register(&repo).unwrap();
    let success = json(workspace.request("POST", &reviewed_commit(&workspace, &checkout), b"Run the hooks".to_vec()));
    assert_eq!(git(&repo, &["symbolic-ref", "HEAD"]).trim(), "refs/heads/same-tip");
    assert_eq!(git(&repo, &["show", "refs/heads/main:hook.txt"]), "staged by hook\n");
    assert!(success.contains("\"currentRef\":\"refs/heads/main\""), "{success}");
    assert_eq!(object_id(&success, "id"), git(&repo, &["rev-parse", "refs/heads/main"]).trim());

    fs::remove_file(repo.join(".git/hooks/post-commit")).unwrap();
    hook("pre-commit", "#!/bin/sh\ngit switch another-same-tip\n");
    git(&repo, &["branch", "another-same-tip"]);
    fs::write(repo.join("guide.txt"), "new reviewed staging\n").unwrap();
    git(&repo, &["add", "guide.txt"]);
    let uncertain = json(workspace.request("POST", &reviewed_commit(&workspace, &checkout), b"Switch during hook".to_vec()));
    assert_eq!(git(&repo, &["symbolic-ref", "HEAD"]).trim(), "refs/heads/another-same-tip");
    assert!(uncertain.contains("\"id\":\"\"") && uncertain.contains("\"currentRef\":null"), "{uncertain}");
}

#[test]
fn desktop_workspace_reuses_observed_status_until_the_next_live_check() {
    let scratch = Scratch::new();
    let repo = create_checkout(&scratch.0, "releases", &["guide.txt"]);
    git(&repo, &["restore", "."]);
    let initial = git(&repo, &["rev-parse", "HEAD"]);
    let tree = git(&repo, &["rev-parse", "HEAD^{tree}"]);
    let ahead = git(&repo, &["commit-tree", tree.trim(), "-p", initial.trim(), "-m", "Unpushed release"]);
    let behind = git(&repo, &["commit-tree", tree.trim(), "-p", initial.trim(), "-m", "Remote release"]);
    git(&repo, &["update-ref", "refs/heads/main", ahead.trim()]);
    git(&repo, &["remote", "add", "origin", repo.to_str().unwrap()]);
    git(&repo, &["update-ref", "refs/remotes/origin/main", behind.trim()]);
    git(&repo, &["branch", "--set-upstream-to=origin/main", "main"]);
    fs::write(repo.join("guide.txt"), "staged release notes\n").unwrap();
    git(&repo, &["add", "guide.txt"]);
    fs::write(repo.join("guide.txt"), "working release notes\n").unwrap();
    fs::write(repo.join("new.txt"), "untracked release note\n").unwrap();
    let workspace=DesktopWorkspace::open(scratch.0.join("state"), None).unwrap();
    let id=workspace.register(&repo).unwrap();
    let cached=||json(workspace.request("GET", "/api/workspace?summary=0&cached=1", vec![]));
    let live=||json(workspace.request("GET", &format!("/api/workspace?summary={id}"), vec![]));
    let network=||json(workspace.request("GET",
        &format!("/r/{id}/api/network?ref=refs/heads/main&counts=1"), vec![]));
    assert!(cached().contains("\"checkedAt\":null"));
    let checked=live();
    assert!(checked.contains("\"branch\":\"main\",\"changed\":2,\"ahead\":1,\"behind\":1,\"tracking\":\"known\""), "{checked}");
    assert!(!checked.contains("\"checkedAt\":null"));
    assert!(cached().contains("\"ahead\":1,\"behind\":1"));
    assert!(network().contains("\"counts\":{\"ahead\":1,\"behind\":1}"));
    assert!(json(workspace.request("GET", "/api/workspace?summary=0", vec![])).contains("\"checkedAt\":null"));
    git(&repo, &["update-ref", "-d", "refs/remotes/origin/main"]);
    assert!(network().contains("\"counts\":null"));
    fs::remove_file(repo.join("new.txt")).unwrap();
    assert!(cached().contains("\"changed\":2,\"ahead\":1"));
    let refreshed=live();
    assert!(refreshed.contains("\"changed\":1,\"ahead\":null,\"behind\":null,\"tracking\":\"unavailable\""), "{refreshed}");
    assert!(cached().contains("\"tracking\":\"unavailable\""));
}

#[test]
fn desktop_pages_tag_refs_and_resolves_only_the_visible_targets() {
    let scratch = Scratch::new();
    let repo = create_checkout(&scratch.0, "release tags", &["notes.txt"]);
    let head = git(&repo, &["rev-parse", "HEAD"]);
    let mut tags = String::new();
    for i in 1..=105 {
        writeln!(tags, "create refs/tags/release/v{i} {}", head.trim()).unwrap();
    }
    git_batch(&repo, &["update-ref", "--stdin"], &tags);
    git(&repo, &["tag", "-a", "release/annotated", "-m", "Annotated release"]);
    git(&repo, &["tag", "-a", "release/nested", "refs/tags/release/annotated", "-m", "Nested release"]);
    let blob = git(&repo, &["rev-parse", "HEAD:notes.txt"]);
    git(&repo, &["tag", "object-only", blob.trim()]);
    let workspace = DesktopWorkspace::open(scratch.0.join("state"), None).unwrap();
    let id = workspace.register(&repo).unwrap();
    let api = format!("/r/{id}/api/tags");
    let get = |query: &str| json(workspace.request("GET", &format!("{api}?{query}"), vec![]));
    assert_eq!(get("mode=count"), "{\"total\":108}");

    let first = get("mode=page&sort=version&q=release/v");
    assert!(first.starts_with("{\"items\":[{\"name\":\"release/v105\""), "{first}");
    assert_eq!(first.matches("\"name\":").count(), 50);
    assert!(first.contains("\"matches\":105,\"offset\":0"));
    let version = first.split_once("\"version\":\"").unwrap().1.split('"').next().unwrap();
    let last = get(&format!("mode=page&sort=version&q=release/v&offset=100&version={version}"));
    assert_eq!(last.matches("\"name\":").count(), 5);
    assert!(last.contains("\"offset\":100"));
    assert_eq!(object_id(&last, "id"), head.trim());
    assert!(get("mode=page&q=release/nested").contains(head.trim()));
    assert!(get("mode=page&q=object-only").contains("\"id\":null"));
    let exact = get("mode=page&q=release/v1&match=exact");
    assert_eq!(exact.matches("\"name\":").count(), 1);
    let prefix = get("mode=page&sort=version&q=release/v1");
    assert!(prefix.contains("\"exact\":{\"name\":\"release/v1\""));
    assert!(get(&format!("mode=page&at={}&q=release/annotated", head.trim())).contains("release/annotated"));
    git(&repo, &["tag", "-d", "release/v105"]);
    assert_eq!(get(&format!("mode=page&sort=version&q=release/v&offset=50&version={version}")), "{\"changed\":true}");
    let legacy = json(workspace.request("GET", &api, vec![]));
    assert!(legacy.starts_with('[') && legacy.contains("Annotated release"));
}

#[test]
fn desktop_cherry_picks_to_an_inactive_branch_without_touching_the_checkout() {
    let Some(root) = isolated_fixture("desktop_cherry_picks_to_an_inactive_branch_without_touching_the_checkout") else {
        return;
    };
    let repo = create_checkout(&root, "pick to branch", &["guide.txt", "draft.txt"]);
    git(&repo, &["restore", "."]);
    let base = git(&repo, &["rev-parse", "HEAD"]);
    let base = base.trim();
    git(&repo, &["branch", "release"]);
    git(&repo, &["branch", "busy"]);
    let linked = root.join("destination checkout");
    git(&repo, &["worktree", "add", linked.to_str().unwrap(), "busy"]);
    git(&repo, &["switch", "-c", "conflict"]);
    fs::write(repo.join("guide.txt"), "different destination text\n").unwrap();
    git(&repo, &["commit", "-am", "Conflicting destination"]);
    let conflict_tip = git(&repo, &["rev-parse", "HEAD"]);
    git(&repo, &["switch", "main"]);
    fs::write(repo.join("notes.txt"), "new notes\n").unwrap();
    git(&repo, &["add", "notes.txt"]);
    git(&repo, &["commit", "-m", "First source change"]);
    let first = git(&repo, &["rev-parse", "HEAD"]);
    fs::write(repo.join("guide.txt"), "source guide\n").unwrap();
    git(&repo, &["commit", "-am", "Second source change"]);
    let head = git(&repo, &["rev-parse", "HEAD"]);
    fs::write(repo.join("draft.txt"), "staged draft\n").unwrap();
    git(&repo, &["add", "draft.txt"]);
    fs::write(repo.join("draft.txt"), "unstaged draft\n").unwrap();
    fs::write(repo.join("private.txt"), "untracked draft\n").unwrap();
    let index = git(&repo, &["write-tree"]);
    let status = git(&repo, &["status", "--porcelain", "-z"]);
    let worktrees = git(&repo, &["worktree", "list", "--porcelain", "-z"]);
    let workspace = DesktopWorkspace::open(root.join("state"), None).unwrap();
    let id = workspace.register(&repo).unwrap();
    let route = |branch: &str| format!("/r/{id}/api/action?op=cherry-pick-to-branch&commits={},{}&destination=refs/heads/{branch}", first.trim(), head.trim());
    let apply = |branch: &str, original: &str| workspace.request("POST",
        &format!("{}&head={}&currentRef=refs/heads/main&destinationOid={original}", route(branch), head.trim()), vec![]);
    let preview = json(workspace.request("GET", &route("release"), vec![]));
    assert_eq!(object_id(&preview, "destinationOid"), base);
    assert_ne!(workspace.request("GET", &route("busy"), vec![]).status, 200);
    assert_ne!(workspace.request("GET", &route("main"), vec![]).status, 200);
    git(&repo, &["update-ref", "refs/heads/release", first.trim()]);
    assert_ne!(apply("release", base).status, 200);
    assert_eq!(git(&repo, &["rev-parse", "release"]), first);
    git(&repo, &["update-ref", "refs/heads/release", base]);
    let stopped = apply("conflict", conflict_tip.trim());
    assert_ne!(stopped.status, 200);
    assert!(String::from_utf8_lossy(&stopped.body).contains("The destination branch is unchanged"));
    assert_eq!(git(&repo, &["rev-parse", "conflict"]), conflict_tip);
    assert!(!git(&repo, &["ls-tree", "-r", "--name-only", "conflict"]).contains("notes.txt"));
    let applied = json(apply("release", base));
    assert!(applied.contains("\"warning\":null"), "{applied}");
    assert_eq!(git(&repo, &["log", "-2", "--format=%s", "release"]), "Second source change\nFirst source change\n");
    assert_eq!(git(&repo, &["show", "release:guide.txt"]), "source guide\n");
    assert_eq!(git(&repo, &["rev-parse", "HEAD"]), head);
    assert_eq!(git(&repo, &["write-tree"]), index);
    assert_eq!(git(&repo, &["status", "--porcelain", "-z"]), status);
    assert_eq!(git(&repo, &["worktree", "list", "--porcelain", "-z"]), worktrees);
    assert_eq!(fs::read(repo.join("draft.txt")).unwrap(), b"unstaged draft\n");
    assert_eq!(fs::read(repo.join("private.txt")).unwrap(), b"untracked draft\n");
}

#[test]
fn desktop_reset_review_preserves_work_and_saves_recovery_points() {
    let Some(root) = isolated_fixture("desktop_reset_review_preserves_work_and_saves_recovery_points") else {
        return;
    };
    let repo = create_checkout(&root, "reset", &["guide.txt", "local.txt", "collision.txt"]);
    git(&repo, &["restore", "."]);
    let base = git(&repo, &["rev-parse", "HEAD"]);
    let base = base.trim();
    fs::write(repo.join("guide.txt"), "published guide\n").unwrap();
    git(&repo, &["rm", "--", "collision.txt"]);
    git(&repo, &["add", "--", "guide.txt"]);
    git(&repo, &["commit", "-m", "Published guide"]);
    let tip = git(&repo, &["rev-parse", "HEAD"]);
    let tip = tip.trim();
    let workspace = DesktopWorkspace::open(root.join("state"), None).unwrap();
    let id = workspace.register(&repo).unwrap();
    let reset = |mode: &str| format!("/r/{id}/api/reset?ref={base}&mode={mode}");
    let review = |mode: &str| json(workspace.request("GET", &reset(mode), vec![]));
    let apply = |mode: &str, plan: &str| workspace.request("POST",
        &format!("{}&token={}", reset(mode), object_id(plan, "token")), vec![]);

    fs::write(repo.join("local.txt"), "draft outside the reset\n").unwrap();
    let keep = review("keep");
    assert!(keep.contains("\"count\":2") && keep.contains("\"unstaged\":1"));
    assert!(json(apply("keep", &keep)).contains("\"backedUp\":true"));
    assert_eq!(git(&repo, &["rev-parse", "HEAD"]).trim(), base);
    assert_eq!(fs::read(repo.join("local.txt")).unwrap(), b"draft outside the reset\n");
    assert_eq!(git(&repo, &["rev-parse", &format!("refs/branchwork/backups/{tip}")]).trim(), tip);
    git(&repo, &["reset", "--keep", tip]);

    fs::create_dir_all(repo.join(".git/info")).unwrap();
    fs::write(repo.join(".git/info/exclude"), "collision.txt\n").unwrap();
    fs::write(repo.join("collision.txt"), "private ignored file\n").unwrap();
    let blocked = workspace.request("GET", &reset("hard"), vec![]);
    assert_ne!(blocked.status, 200);
    assert!(String::from_utf8_lossy(&blocked.body).contains("ignored"));
    assert_eq!(fs::read(repo.join("collision.txt")).unwrap(), b"private ignored file\n");
    fs::remove_file(repo.join("collision.txt")).unwrap();

    fs::write(repo.join("guide.txt"), "staged draft\n").unwrap();
    git(&repo, &["add", "--", "guide.txt"]);
    fs::write(repo.join("guide.txt"), "working draft\n").unwrap();
    fs::write(repo.join("notes.txt"), "untracked notes\n").unwrap();
    assert_ne!(workspace.request("GET", &reset("mixed"), vec![]).status, 200);
    let hard = review("hard");
    fs::write(repo.join("guide.txt"), "working draft edited after review\n").unwrap();
    assert_ne!(apply("hard", &hard).status, 200);
    assert!(git(&repo, &["stash", "list"]).is_empty());
    assert_eq!(git(&repo, &["rev-parse", "HEAD"]).trim(), tip);
    let latest = review("hard");
    assert!(json(apply("hard", &latest)).contains("\"stashed\":true"));
    assert_eq!(git(&repo, &["rev-parse", "HEAD"]).trim(), base);
    assert_eq!(fs::read(repo.join("guide.txt")).unwrap(), b"initial\n");
    assert_eq!(fs::read(repo.join("notes.txt")).unwrap(), b"untracked notes\n");
    assert_eq!(git(&repo, &["show", "stash@{0}:guide.txt"]), "working draft edited after review\n");
    assert_eq!(git(&repo, &["show", "stash@{0}^2:guide.txt"]), "staged draft\n");
    assert_eq!(git(&repo, &["show", "stash@{0}:local.txt"]), "draft outside the reset\n");
}

#[test]
fn desktop_exports_reviewed_file_patches_without_mutating_the_checkout() {
    let scratch = Scratch::new();
    let repo = create_checkout(&scratch.0, "patch source", &["guide.txt", "other.txt", "data.bin", "swap", "recreate"]);
    git(&repo, &["restore", "."]);
    fs::write(repo.join("guide.txt"), "staged guide\n").unwrap();
    fs::write(repo.join("data.bin"), b"\0\x81\xffstaged data\0").unwrap();
    git(&repo, &["add", "--", "guide.txt", "data.bin"]);
    fs::write(repo.join("guide.txt"), "working guide\n").unwrap();
    fs::write(repo.join("other.txt"), "do not export\n").unwrap();
    fs::write(repo.join("-"), "untracked dash\n").unwrap();
    fs::remove_file(repo.join("swap")).unwrap();
    fs::create_dir(repo.join("swap")).unwrap();
    fs::write(repo.join("swap/child.txt"), "directory replacement\n").unwrap();
    git(&repo, &["rm", "--cached", "--", "recreate"]);
    fs::write(repo.join("recreate"), "recreated untracked\n").unwrap();

    let workspace = DesktopWorkspace::open(scratch.0.join("state"), None).unwrap();
    let id = workspace.register(&repo).unwrap();
    let status = json(workspace.request("GET", &format!("/r/{id}/api/status"), vec![]));
    assert!(status.contains("\"staged\":[\"data.bin\",\"guide.txt\",\"recreate\"]"), "{status}");
    assert!(status.contains("\"unstaged\":[\"guide.txt\",\"other.txt\",\"swap\",\"-\",\"recreate\",\"swap/child.txt\"]"), "{status}");
    assert!(status.contains("\"stagedCodes\":\"MMD\""), "{status}");
    assert!(status.contains("\"unstagedCodes\":\"MMD???\""), "{status}");
    let route = format!("/r/{id}/api/file-patch");
    let review = |area: &str, paths: &str| json(workspace.request("POST",
        &format!("{route}?mode=review&area={area}"), paths.as_bytes().to_vec()));
    let download = |area: &str, token: &str, paths: &str| workspace.request("POST",
        &format!("{route}?mode=download&area={area}&token={token}"), paths.as_bytes().to_vec());
    let staged = "guide.txt\0data.bin";
    let unstaged = "guide.txt\0-\0swap\0swap/child.txt";
    let review_staged = review("staged", staged);
    let review_unstaged = review("unstaged", unstaged);
    let staged_token = object_id(&review_staged, "token");
    let unstaged_token = object_id(&review_unstaged, "token");
    let before = git(&repo, &["status", "--porcelain=v1", "-z"]);
    let stage_patch = download("staged", staged_token, staged);
    assert_eq!(stage_patch.status, 200, "{:?}", String::from_utf8_lossy(&stage_patch.body));
    assert!(String::from_utf8_lossy(&stage_patch.body).contains("GIT binary patch"));
    let work_patch = download("unstaged", unstaged_token, unstaged);
    assert_eq!(work_patch.status, 200, "{:?}", String::from_utf8_lossy(&work_patch.body));
    assert_eq!(git(&repo, &["status", "--porcelain=v1", "-z"]), before);

    let destination = scratch.0.join("patch target");
    git(&scratch.0, &["clone", "--quiet", "-c", "core.autocrlf=false", repo.to_str().unwrap(), destination.to_str().unwrap()]);
    let staged_path = scratch.0.join("staged.patch");
    let unstaged_path = scratch.0.join("unstaged.patch");
    fs::write(&staged_path, stage_patch.body).unwrap();
    fs::write(&unstaged_path, work_patch.body).unwrap();
    git(&destination, &["apply", "--index", staged_path.to_str().unwrap()]);
    git(&destination, &["apply", unstaged_path.to_str().unwrap()]);
    assert_eq!(git(&destination, &["show", ":guide.txt"]), "staged guide\n");
    assert_eq!(fs::read(destination.join("guide.txt")).unwrap(), b"working guide\n");
    assert_eq!(fs::read(destination.join("data.bin")).unwrap(), b"\0\x81\xffstaged data\0");
    assert_eq!(fs::read(destination.join("-")).unwrap(), b"untracked dash\n");
    assert_eq!(fs::read(destination.join("swap/child.txt")).unwrap(), b"directory replacement\n");
    assert_eq!(fs::read(destination.join("other.txt")).unwrap(), b"initial\n");

    let combined = "guide.txt\0-\0data.bin\0swap\0swap/child.txt\0recreate";
    let review_combined = review("working", combined);
    let combined_patch = download("working", object_id(&review_combined, "token"), combined);
    assert_eq!(combined_patch.status, 200, "{:?}", String::from_utf8_lossy(&combined_patch.body));
    let clean = scratch.0.join("combined target");
    git(&scratch.0, &["clone", "--quiet", "-c", "core.autocrlf=false", repo.to_str().unwrap(), clean.to_str().unwrap()]);
    let combined_path = scratch.0.join("working.patch");
    fs::write(&combined_path, combined_patch.body).unwrap();
    git(&clean, &["apply", "--index", combined_path.to_str().unwrap()]);
    for file in ["guide.txt", "-", "data.bin", "swap/child.txt", "recreate"] {
        assert_eq!(fs::read(clean.join(file)).unwrap(), fs::read(repo.join(file)).unwrap(), "{file}");
    }
    assert_eq!(fs::read(clean.join("other.txt")).unwrap(), b"initial\n");

    fs::write(repo.join("guide.txt"), "changed after review\n").unwrap();
    let stale = download("unstaged", unstaged_token, unstaged);
    assert_ne!(stale.status, 200);
    assert!(String::from_utf8_lossy(&stale.body).contains("changed"));
    assert_eq!(download("staged", staged_token, staged).status, 200);
}

#[test]
fn desktop_status_summary_counts_paths_without_loading_the_index_tree() {
    let scratch = Scratch::new();
    let repo = create_checkout(&scratch.0, "status", &["mixed.txt", "staged.txt", "worktree.txt"]);
    git(&repo, &["add", "--", "mixed.txt", "staged.txt"]);
    fs::write(repo.join("mixed.txt"), "change after staging\n").unwrap();
    fs::write(repo.join("untracked.txt"), "untracked\n").unwrap();
    let workspace = DesktopWorkspace::open(scratch.0.join("state"), None).unwrap();
    let checkout = workspace.register(&repo).unwrap();
    let status = |query| json(workspace.request("GET", &format!("/r/{checkout}/api/status{query}"), vec![]));
    let summary = status("?summary=1");
    let full = status("");
    for body in [&summary, &full] {
        assert!(body.contains("\"changedCount\":4") && body.contains("\"stagedCount\":2"), "{body}");
        assert!(body.contains("\"trackedChanges\":true"), "{body}");
    }
    assert!(!summary.contains("\"tree\":") && !summary.contains(".txt"), "{summary}");
    assert!(full.contains("\"tree\":\"") && full.contains("\"staged\":[\"mixed.txt\",\"staged.txt\"]"), "{full}");

    git(&repo, &["restore", "--staged", "--worktree", "--", "."]);
    let untracked_only = status("?summary=1");
    assert!(untracked_only.contains("\"changedCount\":1") && untracked_only.contains("\"trackedChanges\":false"),
        "{untracked_only}");
}

#[test]
fn desktop_publishes_a_new_branch_and_leaves_existing_remote_branches_alone() {
    let scratch = Scratch::new();
    let repo = create_checkout(&scratch.0, "publish", &["guide.txt"]);
    let remote = scratch.0.join("upstream.git");
    git(&scratch.0, &["init", "--bare", remote.to_str().unwrap()]);
    git(&repo, &["remote", "add", "origin", remote.to_str().unwrap()]);
    git(&repo, &["push", "origin", "HEAD:refs/heads/existing"]);
    git(&repo, &["switch", "-c", "existing"]);
    let workspace = DesktopWorkspace::open(scratch.0.join("state"), None).unwrap();
    let id = workspace.register(&repo).unwrap();
    let route = format!("/r/{id}/api/network");
    let settings = || json(workspace.request("GET", &format!("{route}?op=settings"), vec![]));
    let publish = |branch, ticket, oid| workspace.request("POST",
        &format!("{route}?op=publish&ref=refs/heads/{branch}&name=origin&ticket={ticket}&oid={oid}"), vec![]);
    let base = git(&repo, &["rev-parse", "HEAD"]);
    let review = settings();
    let existing = json(publish("existing", object_id(&review, "ticket"), base.trim()));
    assert!(existing.contains("\"existing\":true"), "{existing}");
    assert!(existing.contains("\"trackingRef\":\"refs/remotes/origin/existing\""), "{existing}");
    assert_eq!(git(&remote, &["rev-parse", "refs/heads/existing"]), base);
    assert_eq!(git(&repo, &["for-each-ref", "--format=%(upstream)", "refs/heads/existing"]), "\n");

    git(&repo, &["switch", "-c", "topic/new"]);
    let review = settings();
    git(&repo, &["commit", "--allow-empty", "-m", "Advance after review"]);
    let stale = publish("topic/new", object_id(&review, "ticket"), base.trim());
    assert_ne!(stale.status, 200);
    assert!(git(&remote, &["for-each-ref", "refs/heads/topic/new"]).is_empty());
    let tip = git(&repo, &["rev-parse", "HEAD"]);
    let review = settings();
    let result = json(publish("topic/new", object_id(&review, "ticket"), tip.trim()));
    assert!(result.contains("\"tracked\":true"), "{result}");
    assert_eq!(git(&remote, &["rev-parse", "refs/heads/topic/new"]), tip);
    assert_eq!(git(&repo, &["rev-parse", "@{upstream}"]), tip);
    assert_eq!(git(&repo, &["rev-parse", "--symbolic-full-name", "@{upstream}"]),
        "refs/remotes/origin/topic/new\n");
    assert_eq!(fs::read_to_string(repo.join("guide.txt")).unwrap(), "edited contents\n");
}

#[test]
fn desktop_counts_each_changed_path_once_across_staging_areas() {
    let scratch = Scratch::new();
    let (recreated, expected_json) = if cfg!(windows) {
        (" recreated file.txt", " recreated file.txt")
    } else {
        (" recreated\tfile.txt", r#" recreated\tfile.txt"#)
    };
    let repo = create_checkout(&scratch.0, "status", &[recreated, "mixed.txt"]);
    git(&repo, &["rm", "--cached", "--", recreated]);
    git(&repo, &["add", "--", "mixed.txt"]);
    fs::write(repo.join("mixed.txt"), "change after staging\n").unwrap();
    fs::write(repo.join("another.txt"), "separate untracked file\n").unwrap();
    let workspace = DesktopWorkspace::open(scratch.0.join("state"), None).unwrap();
    let id = workspace.register(&repo).unwrap();

    let overview = json(workspace.request("GET", &format!("/api/workspace?summary={id}"), vec![]));
    let summary = json(workspace.request("GET", &format!("/r/{id}/api/status?summary=1"), vec![]));
    let full = json(workspace.request("GET", &format!("/r/{id}/api/status"), vec![]));
    assert!(overview.contains("\"changed\":3"), "{overview}");
    for body in [&summary, &full] {
        assert!(body.contains("\"changedCount\":3") && body.contains("\"stagedCount\":2"), "{body}");
    }
    assert!(full.contains(&format!(r#""staged":["{expected_json}","mixed.txt"]"#)), "{full}");
    assert!(full.contains(&format!(r#""unstaged":["mixed.txt","{expected_json}","another.txt"]"#)), "{full}");
    assert!(full.contains(r#""stagedCodes":"DM""#), "{full}");
    assert!(full.contains(r#""unstagedCodes":"M??""#), "{full}");
}

#[test]
fn desktop_cancels_history_requests_only_in_the_target_checkout() {
    let scratch = Scratch::new();
    let first = create_checkout(&scratch.0, "first", &["guide.txt"]);
    let second = create_checkout(&scratch.0, "second", &["guide.txt"]);
    let workspace = DesktopWorkspace::open(scratch.0.join("state"), None).unwrap();
    let first = workspace.register(&first).unwrap();
    let second = workspace.register(&second).unwrap();
    let id = "0123456789abcdef0123456789abcdef";
    let cancel = format!("/r/{first}/api/history/cancel?requestId={id}");
    json(workspace.request("POST", &cancel, vec![]));
    let history = |checkout| format!("/r/{checkout}/api/history?paged=1&requestId={id}");
    let cancelled = workspace.request("GET", &history(&first), vec![]);
    assert_eq!(cancelled.status, 400);
    assert_eq!(cancelled.body, b"History request cancelled.");
    assert!(json(workspace.request("GET", &history(&second), vec![])).contains("Initial fixture"));
    let fresh = format!("/r/{first}/api/history?paged=1&requestId={:032x}", 1);
    assert!(json(workspace.request("GET", &fresh, vec![])).contains("Initial fixture"));
}

#[test]
fn desktop_cancels_file_lists_in_their_checkout_without_cancelling_history() {
    let scratch = Scratch::new();
    let first = create_checkout(&scratch.0, "first", &["guide.txt"]);
    let second = create_checkout(&scratch.0, "second", &["guide.txt"]);
    let first_tip = git(&first, &["rev-parse", "HEAD"]);
    let second_tip = git(&second, &["rev-parse", "HEAD"]);
    let workspace = DesktopWorkspace::open(scratch.0.join("state"), None).unwrap();
    let first = workspace.register(&first).unwrap();
    let second = workspace.register(&second).unwrap();
    let id = "0123456789abcdef0123456789abcdef";
    let file_page = |checkout: &str, tip: &str| format!("/r/{checkout}/api/files?id={}&filePage=0&requestId={id}", tip.trim());
    let compare = format!("/r/{first}/api/compare?mode=files&from=HEAD&to=HEAD&filePage=0&requestId={id}");
    json(workspace.request("POST", &format!("/r/{first}/api/file-list/cancel?requestId={id}"), vec![]));
    for path in [file_page(&first, &first_tip), compare] {
        let cancelled = workspace.request("GET", &path, vec![]);
        assert_eq!(cancelled.status, 400);
        assert_eq!(cancelled.body, b"Changed-file request cancelled.");
    }
    assert!(json(workspace.request("GET", &file_page(&second, &second_tip), vec![])).contains("guide.txt"));
    let history = format!("/r/{first}/api/history?paged=1&requestId={id}");
    assert!(json(workspace.request("GET", &history, vec![])).contains("Initial fixture"));
}

#[test]
fn desktop_locates_an_older_commit_in_its_existing_history() {
    let scratch = Scratch::new();
    let repo = create_checkout(&scratch.0, "history", &["guide.txt"]);
    let initial = git(&repo, &["rev-parse", "HEAD"]);
    git(&repo, &["branch", "initial", initial.trim()]);
    let mut history = String::new();
    append_fixture_commit(&mut history, "refs/heads/main", "Fixture 1", &[initial.trim()]);
    for i in 2..=310 {
        append_fixture_commit(&mut history, "refs/heads/main", &format!("Fixture {i}"), &[]);
    }
    git_batch(&repo, &["fast-import", "--quiet"], &history);
    let commits = git(&repo, &["rev-list", "--reverse", "HEAD"]);
    let commits = commits.lines().collect::<Vec<_>>();

    let workspace = DesktopWorkspace::open(scratch.0.join("state"), None).unwrap();
    let checkout = workspace.register(&repo).unwrap();
    let history = format!("/r/{checkout}/api/history?paged=1");
    let request = |query: &str| json(workspace.request("GET", &format!("{history}&{query}"), vec![]));
    let main = format!("branch=refs/heads/main&locate={}", commits[65]);
    let found = request(&main);
    assert!(found.contains("\"page\":2") && found.contains(&commits[65]));
    assert_eq!(object_id(&found, "id"), commits[110]);
    let previous = found.split_once("\"previousCursor\":\"").unwrap().1.split('"').next().unwrap();
    let neighbor = request(&format!("branch=refs/heads/main&cursor={previous}"));
    assert_eq!(object_id(&neighbor, "id"), commits[210]);
    let jumped = request("branch=refs/heads/main&page=3");
    assert!(jumped.contains("\"found\":true,\"page\":2"));
    assert_eq!(object_id(&jumped, "id"), commits[110]);
    let next = jumped.split_once("\"nextCursor\":\"").unwrap().1.split('"').next().unwrap();
    assert_eq!(object_id(&request(&format!("branch=refs/heads/main&cursor={next}")), "id"), commits[10]);
    assert_eq!(request("branch=refs/heads/main&page=6"), "{\"found\":false}");
    let filtered_jump = workspace.request("GET", &format!("{history}&branch=refs/heads/main&page=3&q=Fixture"), vec![]);
    assert_ne!(filtered_jump.status, 200);
    assert_eq!(request(&format!("branch=initial&locate={}", commits[65])), "{\"found\":false}");
    git(&repo, &["tag", "history-marker", commits[65]]);
    let stale = workspace.request("GET",
        &format!("{history}&branch=refs/heads/main&cursor={previous}"), vec![]);
    assert_ne!(stale.status, 200);
}

fn isolated_fixture(test: &str) -> Option<PathBuf> {
    let Some(root) = env::var_os(FIXTURE) else {
        // Give the router's Git subprocesses isolated configuration without
        // mutating the environment of the parent test harness.
        let scratch = Scratch::new();
        let config = scratch.0.join("empty.gitconfig");
        fs::write(&config, "").unwrap();
        let mut child = Command::new(env::current_exe().unwrap());
        for (key, _) in env::vars_os() {
            if key
                .to_string_lossy()
                .to_ascii_uppercase()
                .starts_with("GIT_")
            {
                child.env_remove(key);
            }
        }
        let output = child
            .args(["--exact", test, "--nocapture"])
            .env(FIXTURE, &scratch.0)
            .env("GIT_CONFIG_NOSYSTEM", "1")
            .env("GIT_CONFIG_GLOBAL", config)
            .output()
            .unwrap();
        let stdout = String::from_utf8_lossy(&output.stdout);
        assert!(
            output.status.success() && stdout.contains("running 1 test"),
            "{stdout}\n{}",
            String::from_utf8_lossy(&output.stderr)
        );
        return None;
    };
    Some(PathBuf::from(root))
}

#[test]
fn discarding_unstaged_changes_preserves_the_index_and_untracked_files() {
    let scratch = Scratch::new();
    let repo = create_checkout(&scratch.0, "discard edits", &["tracked[edit].txt", "unrelated.txt"]);
    let tracked = repo.join("tracked[edit].txt");
    fs::write(&tracked, "staged contents\n").unwrap();
    git(&repo, &["add", "--", "tracked[edit].txt"]);
    fs::write(&tracked, "unstaged contents\n").unwrap();
    fs::write(repo.join("new.txt"), "untracked contents\n").unwrap();
    let workspace = DesktopWorkspace::open(scratch.0.join("state"), None).unwrap();
    let id = workspace.register(&repo).unwrap();
    let api = format!("/r/{id}/api");
    let state = json(workspace.request("GET", &format!("{api}/status"), vec![]));
    let route = format!("{api}/discard-unstaged?tree={}&head={}&currentRef=refs%2Fheads%2Fmain",
        object_id(&state, "tree"), object_id(&state, "head"));
    let file = format!("{route}&file=tracked%5Bedit%5D.txt");
    let review = |url: &str| json(workspace.request("GET", url, vec![]));
    let apply = |review: &str| {
        let token = review.split_once("\"token\":\"").unwrap().1.split('"').next().unwrap();
        workspace.request("POST", &format!("{file}&token={token}"), vec![])
    };
    let original = review(&file);
    assert!(original.contains("\"staged\":true"), "{original}");
    assert!(original.contains("\"restoreFrom\":\"staged\""), "{original}");
    fs::write(&tracked, "newer contents\n").unwrap();
    assert_ne!(apply(&original).status, 200);
    assert_eq!(fs::read_to_string(&tracked).unwrap(), "newer contents\n");
    fs::remove_file(&tracked).unwrap();
    assert_eq!(json(apply(&review(&file))), "{\"ok\":true}");
    assert_eq!(fs::read_to_string(tracked).unwrap(), "staged contents\n");
    assert_eq!(git(&repo, &["write-tree"]).trim(), object_id(&state, "tree"));
    assert_eq!(fs::read_to_string(repo.join("unrelated.txt")).unwrap(), "edited contents\n");
    assert_ne!(workspace.request("GET", &format!("{route}&file=new.txt"), vec![]).status, 200);
    assert_eq!(fs::read_to_string(repo.join("new.txt")).unwrap(), "untracked contents\n");
}

#[test]
fn discarding_multiple_unstaged_files_reports_restore_targets_and_preserves_index() {
    let scratch = Scratch::new();
    let repo = create_checkout(&scratch.0, "batch discard", &["partial.txt", "head-only.txt", "keep.txt"]);
    fs::write(repo.join("partial.txt"), "staged version\n").unwrap();
    git(&repo, &["add", "--", "partial.txt"]);
    fs::write(repo.join("partial.txt"), "unstaged extra\n").unwrap();
    fs::write(repo.join("head-only.txt"), "unstaged edit\n").unwrap();
    fs::write(repo.join("untracked.txt"), "brand new\n").unwrap();

    let workspace = DesktopWorkspace::open(scratch.0.join("state"), None).unwrap();
    let id = workspace.register(&repo).unwrap();
    let api = format!("/r/{id}/api");
    let state = json(workspace.request("GET", &format!("{api}/status"), vec![]));
    let base = format!("{api}/discard-unstaged?tree={}&head={}&currentRef=refs%2Fheads%2Fmain",
        object_id(&state, "tree"), object_id(&state, "head"));

    // Untracked paths in a batch must be rejected.
    let with_untracked = workspace.request("POST", &format!("{base}&mode=review"), b"partial.txt\0untracked.txt".to_vec());
    assert_ne!(with_untracked.status, 200);

    let selection = b"partial.txt\0head-only.txt".to_vec();
    let reviewed = json(workspace.request("POST", &format!("{base}&mode=review"), selection.clone()));
    assert!(reviewed.contains(r#"{"path":"partial.txt","restoreFrom":"staged","status":"M"}"#), "{reviewed}");
    assert!(reviewed.contains(r#"{"path":"head-only.txt","restoreFrom":"head","status":"M"}"#), "{reviewed}");

    let token = reviewed.split_once("\"token\":\"").unwrap().1.split('"').next().unwrap();
    fs::write(repo.join("head-only.txt"), "changed after review\n").unwrap();
    assert_ne!(workspace.request("POST", &format!("{base}&mode=apply&token={token}"), selection.clone()).status, 200);

    let refreshed = json(workspace.request("POST", &format!("{base}&mode=review"), selection.clone()));
    let refreshed_token = refreshed.split_once("\"token\":\"").unwrap().1.split('"').next().unwrap();
    assert_eq!(
        json(workspace.request("POST", &format!("{base}&mode=apply&token={refreshed_token}"), selection)),
        "{\"ok\":true}"
    );
    assert_eq!(fs::read_to_string(repo.join("partial.txt")).unwrap(), "staged version\n");
    assert_eq!(fs::read_to_string(repo.join("head-only.txt")).unwrap(), "initial\n");
    assert_eq!(git(&repo, &["write-tree"]).trim(), object_id(&state, "tree"));
    assert_eq!(fs::read_to_string(repo.join("keep.txt")).unwrap(), "edited contents\n");
    assert_eq!(fs::read_to_string(repo.join("untracked.txt")).unwrap(), "brand new\n");
}

#[test]
fn bulk_staging_changes_only_the_listed_paths_across_pages() {
    let Some(root) = isolated_fixture("bulk_staging_changes_only_the_listed_paths_across_pages") else {
        return;
    };
    let repo = create_checkout(&root, "bulk staging", &["unrelated.txt"]);
    let mut paths: Vec<_> = (0..205).map(|index| format!("match-{index:03}.txt")).collect();
    paths.push(if cfg!(windows) { "match-[literal] name.txt" } else { "match-[literal]\nname.txt" }.to_owned());
    for path in &paths {
        fs::write(repo.join(path), "new file\n").unwrap();
    }
    let workspace = DesktopWorkspace::open(root.join("state/repositories"), None).unwrap();
    let id = workspace.register(&repo).unwrap();
    let api = format!("/r/{id}/api");
    let status = || json(workspace.request("GET", &format!("{api}/status"), vec![]));
    let apply = |op, state: &str| {
        json(workspace.request(
            "POST",
            &format!("{api}/index?op={op}&tree={}&head={}&currentRef=refs%2Fheads%2Fmain",
                object_id(state, "tree"), object_id(state, "head")),
            paths.join("\0").into_bytes(),
        ))
    };
    assert_eq!(apply("stage-batch", &status()), "{\"ok\":true}");
    let staged: std::collections::HashSet<_> = paths.iter().map(String::as_str).collect();
    let actual = git(&repo, &["diff", "--cached", "--name-only", "-z"]);
    assert_eq!(actual.split_terminator('\0').collect::<std::collections::HashSet<_>>(), staged);
    assert_eq!(git(&repo, &["diff", "--name-only"]), "unrelated.txt\n");

    assert_eq!(apply("unstage-batch", &status()), "{\"ok\":true}");
    assert!(git(&repo, &["diff", "--cached", "--name-only"]).is_empty());
    assert_eq!(git(&repo, &["diff", "--name-only"]), "unrelated.txt\n");
    for path in paths {
        assert_eq!(fs::read_to_string(repo.join(path)).unwrap(), "new file\n");
    }
}

#[test]
fn desktop_workspace_routes_requests_to_the_selected_checkout() {
    let Some(root) = isolated_fixture("desktop_workspace_routes_requests_to_the_selected_checkout")
    else {
        return;
    };
    let first = create_checkout(&root, "first checkout", &["reviewed file.txt", "later.txt"]);
    let second = create_checkout(&root, "second checkout", &["second.txt"]);
    let second_head = git(&second, &["rev-parse", "HEAD"]);
    let second_status = git(&second, &["status", "--porcelain=v1"]);

    let state = root.join("state").join("repositories");
    let workspace = DesktopWorkspace::open(state.clone(), None).unwrap();
    let first_id = workspace.register(&first).unwrap();
    let second_id = workspace.register(&second).unwrap();
    assert_ne!(first_id, second_id);
    assert_eq!(
        workspace.checkout_path(&first_id).unwrap(),
        first.canonicalize().unwrap()
    );
    assert_eq!(
        workspace.checkout_path(&second_id).unwrap(),
        second.canonicalize().unwrap()
    );

    let first_api = format!("/r/{first_id}/api");
    let second_api = format!("/r/{second_id}/api");
    let first_status = json(workspace.request("GET", &format!("{first_api}/status"), vec![]));
    let other_status = json(workspace.request("GET", &format!("{second_api}/status"), vec![]));
    assert!(
        first_status.contains("\"unstaged\":[\"later.txt\",\"reviewed file.txt\"]"),
        "{first_status}"
    );
    assert!(
        other_status.contains("\"unstaged\":[\"second.txt\"]"),
        "{other_status}"
    );

    let staged = json(workspace.request(
        "POST",
        &format!(
            "{first_api}/index?op=stage-batch&tree={}",
            object_id(&first_status, "tree")
        ),
        b"reviewed file.txt".to_vec(),
    ));
    assert_eq!(staged, "{\"ok\":true}");
    let staged_status = json(workspace.request("GET", &format!("{first_api}/status"), vec![]));
    assert!(
        staged_status.contains("\"staged\":[\"reviewed file.txt\"]"),
        "{staged_status}"
    );
    assert!(
        staged_status.contains("\"unstaged\":[\"later.txt\"]"),
        "{staged_status}"
    );
    assert_eq!(
        git(&first, &["diff", "--cached", "--name-only"]),
        "reviewed file.txt\n"
    );

    let committed = json(workspace.request(
        "POST",
        &commit_request(&first_id, &staged_status),
        b"Commit the reviewed subset".to_vec(),
    ));
    let first_head = git(&first, &["rev-parse", "HEAD"]);
    assert!(
        committed.contains(&format!("\"id\":\"{}\"", first_head.trim())),
        "{committed}"
    );
    assert_eq!(
        git(
            &first,
            &["diff-tree", "--no-commit-id", "--name-only", "-r", "HEAD"]
        ),
        "reviewed file.txt\n"
    );
    assert_eq!(git(&first, &["status", "--porcelain=v1"]), " M later.txt\n");
    assert_eq!(git(&second, &["rev-parse", "HEAD"]), second_head);
    assert_eq!(git(&second, &["status", "--porcelain=v1"]), second_status);
    assert_eq!(
        json(workspace.request("GET", &format!("{second_api}/status"), vec![])),
        other_status
    );

    drop(workspace);
    let reopened = DesktopWorkspace::open(state, None).unwrap();
    let list = json(reopened.request("GET", "/api/workspace?summary=0", vec![]));
    for (id, path) in [(first_id, first), (second_id, second)] {
        assert!(list.contains(&format!("\"id\":\"{id}\"")), "{list}");
        assert_eq!(
            reopened.checkout_path(&id).unwrap(),
            path.canonicalize().unwrap()
        );
    }
    assert_eq!(
        json(reopened.request("GET", &format!("{second_api}/status"), vec![])),
        other_status
    );
    let missing = reopened.request("GET", "/r/repo-missing/api/status", vec![]);
    assert_eq!(missing.status, 400);
    assert_eq!(
        missing.body,
        b"This checkout is no longer in the workspace."
    );
}

#[test]
fn desktop_autosquash_applies_only_the_reviewed_range() {
    let Some(root) = isolated_fixture("desktop_autosquash_applies_only_the_reviewed_range") else {
        return;
    };
    let repo = create_checkout(&root, "autosquash checkout", &["a.txt"]);
    git(&repo, &["commit", "-am", "Topic A"]);
    let target = git(&repo, &["rev-parse", "HEAD"]);
    fs::write(repo.join("b.txt"), "independent change\n").unwrap();
    git(&repo, &["add", "--", "b.txt"]);
    git(&repo, &["commit", "-m", "Topic B"]);
    fs::write(repo.join("a.txt"), "updated topic\n").unwrap();
    git(&repo, &["add", "--", "a.txt"]);
    git(&repo, &["commit", &format!("--fixup={}", target.trim())]);
    let before = git(&repo, &["rev-parse", "HEAD"]);
    let tree_before = git(&repo, &["rev-parse", "HEAD^{tree}"]);

    let workspace = DesktopWorkspace::open(root.join("state"), None).unwrap();
    let checkout = workspace.register(&repo).unwrap();
    let route = format!(
        "/r/{checkout}/api/rewrite?op=autosquash&ref={}",
        target.trim()
    );
    let plan = json(workspace.request("GET", &route, vec![]));
    assert!(plan.contains("\"eligible\":true"), "{plan}");
    assert!(
        plan.contains(&format!(
            "\"action\":\"fixup\",\"target\":\"{}\"",
            target.trim()
        )),
        "{plan}"
    );
    assert!(
        plan.find("fixup! Topic A").unwrap() < plan.find("Topic B").unwrap(),
        "{plan}"
    );
    assert_eq!(git(&repo, &["rev-parse", "HEAD"]), before);
    assert!(git(&repo, &["status", "--porcelain=v1"]).is_empty());

    let applied = json(workspace.request(
        "POST",
        &format!(
            "{route}&head={}&branch=refs/heads/main&token={}",
            before.trim(),
            object_id(&plan, "token")
        ),
        vec![],
    ));
    assert!(applied.contains("\"paused\":false"), "{applied}");
    assert_eq!(
        git(&repo, &["log", "--format=%s"]),
        "Topic B\nTopic A\nInitial fixture\n"
    );
    assert_eq!(git(&repo, &["rev-parse", "HEAD^{tree}"]), tree_before);
    assert_eq!(
        git(
            &repo,
            &[
                "rev-parse",
                &format!("refs/branchwork/backups/{}", before.trim())
            ]
        ),
        before
    );
}

#[test]
fn desktop_interactive_rebase_applies_the_ordered_plan() {
    let Some(root) = isolated_fixture("desktop_interactive_rebase_applies_the_ordered_plan") else {
        return;
    };
    let repo = create_checkout(&root, "sequence checkout", &["base.txt"]);
    git(&repo, &["restore", "base.txt"]);
    let base = git(&repo, &["rev-parse", "HEAD"]);
    let mut ids = Vec::new();
    for (file, subject) in [
        ("a.txt", "Topic A"),
        ("b.txt", "Topic B"),
        ("c.txt", "Remove this change"),
        ("d.txt", "Details for topic A"),
        ("e.txt", "Fold without this message"),
    ] {
        fs::write(repo.join(file), file).unwrap();
        git(&repo, &["add", "--", file]);
        git(&repo, &["commit", "-m", subject]);
        ids.push(git(&repo, &["rev-parse", "HEAD"]).trim().to_owned());
    }
    let [a, b, c, d, e] = ids.as_slice() else { unreachable!() };
    let workspace = DesktopWorkspace::open(root.join("state"), None).unwrap();
    let checkout = workspace.register(&repo).unwrap();
    let route = format!("/r/{checkout}/api/rewrite?op=sequence&ref={a}");
    let plan = json(workspace.request("GET", &route, vec![]));
    assert!(plan.contains("\"eligible\":true"), "{plan}");
    let mut rest = plan.as_str();
    for id in &ids {
        rest = rest.split_once(&format!("\"id\":\"{id}\"")).unwrap().1;
    }
    let apply_url = |head: &str| format!("{route}&head={head}&branch=refs/heads/main");
    let reviewed = format!("pick {b}\ndrop {c}\npick {a}\nsquash {d}\nfixup {e}");
    for (url, todo) in [
        (apply_url(base.trim()), reviewed.clone()),
        (apply_url(e), format!("pick {a}\npick {a}\ndrop {c}\nsquash {d}\nfixup {e}")),
        (apply_url(e), format!("drop {c}\nsquash {a}\npick {b}\npick {d}\npick {e}")),
        (apply_url(e), format!("pick {a}\npick {b}\ndrop {c}\npick {d}")),
        (apply_url(e), ids.iter().map(|id| format!("pick {id}\n")).collect()),
    ] {
        let rejected = workspace.request("POST", &url, todo.into_bytes());
        assert_ne!(rejected.status, 200);
        assert_eq!(git(&repo, &["rev-parse", "HEAD"]).trim(), e);
    }
    assert!(git(&repo, &["for-each-ref", "refs/branchwork/backups/"]).is_empty());

    let applied = json(workspace.request("POST", &apply_url(e), reviewed.into_bytes()));
    assert!(applied.contains("\"paused\":false"), "{applied}");
    assert_eq!(git(&repo, &["log", "--format=%s"]), "Topic A\nTopic B\nInitial fixture\n");
    assert_eq!(git(&repo, &["log", "-1", "--format=%B"]).trim(), "Topic A\n\nDetails for topic A");
    assert_eq!(git(&repo, &["ls-tree", "--name-only", "HEAD"]), "a.txt\nb.txt\nbase.txt\nd.txt\ne.txt\n");
    assert_eq!(git(&repo, &["rev-parse", &format!("refs/branchwork/backups/{e}")]).trim(), e);
    assert!(git(&repo, &["status", "--porcelain=v1"]).is_empty());
}

#[test]
fn desktop_pages_changed_revision_paths_and_searches_both_names_of_a_rename() {
    let scratch = Scratch::new();
    let repo = create_checkout(&scratch.0, "comparison paths", &["prior-guide.txt"]);
    git(&repo, &["restore", "."]);
    let base = git(&repo, &["rev-parse", "HEAD"]);
    fs::rename(repo.join("prior-guide.txt"), repo.join("z-guide.txt")).unwrap();
    for number in 0..107 {
        fs::write(repo.join(format!("chapter-{number:03}.txt")), format!("chapter {number}\n")).unwrap();
    }
    git(&repo, &["add", "-A"]);
    git(&repo, &["commit", "-m", "Add chapters and rename the guide"]);
    let tip = git(&repo, &["rev-parse", "HEAD"]);
    let workspace = DesktopWorkspace::open(scratch.0.join("state"), None).unwrap();
    let checkout = workspace.register(&repo).unwrap();
    let route = format!("/r/{checkout}/api/compare?mode=files&from={}&to={}", base.trim(), tip.trim());
    let get = |params: &str| json(workspace.request("GET", &format!("{route}{params}"), vec![]));
    let stats = format!("/r/{checkout}/api/compare?mode=stats&from={}&to={}", base.trim(), tip.trim());
    assert_eq!(json(workspace.request("GET", &stats, vec![])), r#"{"added":107,"removed":0}"#);
    let first = get("&filePage=0");
    assert!(first.contains("\"all\":108,\"total\":108,\"page\":0,\"pages\":3,\"start\":0,\"end\":50"), "{first}");
    assert_eq!(first.matches("\"path\":").count(), 50);
    assert!(first.contains("chapter-049.txt") && !first.contains("chapter-050.txt"));
    let last = get("&filePage=2");
    assert_eq!(last.matches("\"path\":").count(), 8);
    assert!(last.contains("chapter-106.txt") && !last.contains("chapter-099.txt"));
    let filtered = get("&filePage=0&q=PRIOR-GUIDE");
    assert!(filtered.contains("\"all\":108,\"total\":1"), "{filtered}");
    assert!(filtered.contains("\"path\":\"z-guide.txt\",\"status\":\"R100\",\"oldPath\":\"prior-guide.txt\""), "{filtered}");
    assert_eq!(get("").matches("\"path\":").count(), 108);

    let commit_route = format!("/r/{checkout}/api/files?id={}&filePage=0", tip.trim());
    let locate = |params: &str| json(workspace.request("GET", &format!("{commit_route}{params}"), vec![]));
    let selected = locate("&locateFile=chapter-099.txt");
    assert!(selected.contains("\"all\":108,\"total\":108,\"page\":1,\"pages\":3,\"start\":50,\"end\":100,\"located\":99"), "{selected}");
    assert!(selected.contains("chapter-099.txt") && !selected.contains("chapter-100.txt"));
    assert_eq!(selected.matches("\"path\":").count(), 50);
    let filtered = locate("&q=CHAPTER-10&locateFile=chapter-106.txt");
    assert!(filtered.contains("\"all\":108,\"total\":7,\"page\":0,\"pages\":1,\"start\":0,\"end\":7,\"located\":6"), "{filtered}");
    let excluded = locate("&q=CHAPTER-10&locateFile=chapter-001.txt");
    assert!(excluded.contains("\"files\":[],\"all\":108") && excluded.contains("\"located\":null"), "{excluded}");
    let rename = locate("&q=PRIOR-GUIDE&locateFile=prior-guide.txt");
    assert!(rename.contains("\"path\":\"z-guide.txt\",\"status\":\"R100\",\"oldPath\":\"prior-guide.txt\""), "{rename}");
    assert!(rename.contains("\"located\":0"), "{rename}");
    let patch = format!("/r/{checkout}/api/diff?id={}&file=z-guide.txt&oldPath=prior-guide.txt&patchPage=0", tip.trim());
    let patch = json(workspace.request("GET", &patch, vec![]));
    assert!(patch.contains("rename from prior-guide.txt") && patch.contains("rename to z-guide.txt"), "{patch}");
}

#[test]
fn desktop_browses_changed_folders_and_scopes_renames_to_both_sides() {
    let scratch = Scratch::new();
    let repo = create_checkout(&scratch.0, "changed folders", &["guide.txt"]);
    git(&repo, &["restore", "."]);
    for directory in ["docs/api", "docs-old", "reference"] {
        fs::create_dir_all(repo.join(directory)).unwrap();
    }
    fs::rename(repo.join("guide.txt"), repo.join("docs/api/guide.txt")).unwrap();
    for path in ["docs/readme.md", "docs-old/outside.md", "reference/guide.md"] {
        fs::write(repo.join(path), "new\n").unwrap();
    }
    git(&repo, &["add", "-A"]);
    git(&repo, &["commit", "-m", "Update documentation"]);
    fs::rename(repo.join("docs/api/guide.txt"), repo.join("reference/guide.txt")).unwrap();
    fs::write(repo.join("docs/readme.md"), "updated\n").unwrap();
    fs::write(repo.join("docs-old/outside.md"), "unrelated\n").unwrap();
    git(&repo, &["add", "-A"]);
    git(&repo, &["commit", "-m", "Move the guide"]);
    let workspace = DesktopWorkspace::open(scratch.0.join("state"), None).unwrap();
    let id = workspace.register(&repo).unwrap();
    let tip = git(&repo, &["rev-parse", "HEAD"]);
    let route = format!("/r/{id}/api/files?id={}&filePage=0", tip.trim());
    let get = |params: &str| json(workspace.request("GET", &format!("{route}{params}"), vec![]));
    let root = get("&folderPage=0");
    assert!(root.contains(r#""folders":[{"name":"docs","count":2},{"name":"docs-old","count":1},{"name":"reference","count":1}]"#), "{root}");
    let nested = get("&folderPage=0&directory=docs");
    assert!(nested.contains(r#""folders":[{"name":"api","count":1}],"total":1,"changed":2"#), "{nested}");
    let matching_folders = get("&folderPage=0&q=GUIDE");
    assert!(matching_folders.contains(r#""folders":[{"name":"docs","count":1},{"name":"reference","count":1}],"total":2,"changed":1"#),
        "{matching_folders}");
    let filtered_nested = get("&folderPage=0&directory=docs&q=guide");
    assert!(filtered_nested.contains(r#""folders":[{"name":"api","count":1}],"total":1,"changed":1"#),
        "{filtered_nested}");
    let scoped = get("&directory=docs");
    assert!(scoped.contains(r#""all":3,"total":2"#), "{scoped}");
    assert!(!scoped.contains("docs-old"), "{scoped}");
    let located = get("&directory=docs%2Fapi&q=guide&locateFile=docs%2Fapi%2Fguide.txt");
    assert!(located.contains(r#""path":"reference/guide.txt","status":"R100","oldPath":"docs/api/guide.txt"#), "{located}");
    assert!(located.contains(r#""located":0"#), "{located}");
}

#[test]
fn desktop_reviews_a_replaced_file_without_including_its_new_directory() {
    let scratch = Scratch::new();
    let repo = create_checkout(&scratch.0, "file replacement", &["guide[old]"]);
    let base = git(&repo, &["rev-parse", "HEAD"]);
    fs::remove_file(repo.join("guide[old]")).unwrap();
    fs::create_dir(repo.join("guide[old]")).unwrap();
    fs::write(repo.join("guide[old]/chapter.txt"), "new chapter contents\n").unwrap();
    git(&repo, &["add", "-A"]);

    let workspace = DesktopWorkspace::open(scratch.0.join("state"), None).unwrap();
    let checkout = workspace.register(&repo).unwrap();
    let file = "guide%5Bold%5D";
    let assert_single_patch = |route: &str| {
        let response = workspace.request("GET", &format!("/r/{checkout}/api/{route}"), vec![]);
        let patch = String::from_utf8(response.body).unwrap();
        assert_eq!(response.status, 200, "{patch}");
        assert!(patch.contains("deleted file mode") && patch.contains("-initial"), "{patch}");
        assert!(!patch.contains("chapter.txt") && !patch.contains("new chapter contents"), "{patch}");
    };
    assert_single_patch(&format!("patch?area=staged&file={file}&patchPage=0"));
    git(&repo, &["commit", "-m", "Replace guide with a directory"]);
    let tip = git(&repo, &["rev-parse", "HEAD"]);
    assert_single_patch(&format!("diff?id={}&file={file}&patchPage=0", tip.trim()));
    let comparison = format!("compare?mode=file&from={}&to={}&file={file}", base.trim(), tip.trim());
    assert_single_patch(&format!("{comparison}&oldPath=&patchPage=0"));
    assert_single_patch(&comparison);

    let rename_repo = create_checkout(&scratch.0, "nested rename", &["guide"]);
    git(&rename_repo, &["restore", "."]);
    fs::rename(rename_repo.join("guide"), rename_repo.join("original")).unwrap();
    fs::create_dir(rename_repo.join("guide")).unwrap();
    fs::rename(rename_repo.join("original"), rename_repo.join("guide/introduction.txt")).unwrap();
    fs::write(rename_repo.join("guide/chapter.txt"), "separate new file\n").unwrap();
    git(&rename_repo, &["add", "-A"]);
    git(&rename_repo, &["commit", "-m", "Move guide into a new folder"]);
    let id = git(&rename_repo, &["rev-parse", "HEAD"]);
    let checkout = workspace.register(&rename_repo).unwrap();
    let route = format!("/r/{checkout}/api/diff?id={}&file=guide%2Fintroduction.txt&oldPath=guide&patchPage=0", id.trim());
    let patch = json(workspace.request("GET", &route, vec![]));
    assert!(patch.contains("rename from guide") && patch.contains("rename to guide/introduction.txt"), "{patch}");
    assert!(!patch.contains("guide/chapter.txt"), "{patch}");
}

#[test]
fn desktop_compares_merge_relationships_between_pinned_revisions() {
    let scratch = Scratch::new();
    let repo = create_checkout(&scratch.0, "merge review", &["guide.txt"]);
    let base = git(&repo, &["rev-parse", "HEAD"]);
    let tree = git(&repo, &["rev-parse", "HEAD^{tree}"]);
    let first = git(&repo, &["commit-tree", tree.trim(), "-p", base.trim(), "-m", "First tip"]);
    let second = git(&repo, &["commit-tree", tree.trim(), "-p", base.trim(), "-m", "Second tip"]);
    let other = git(&repo, &["commit-tree", tree.trim(), "-m", "Independent root"]);
    let workspace = DesktopWorkspace::open(scratch.0.join("state"), None).unwrap();
    let checkout = workspace.register(&repo).unwrap();
    for (from, to, expected) in [
        (&base, &first, "fast-forward"),
        (&first, &base, "already-merged"),
        (&first, &first, "already-merged"),
        (&first, &second, "diverged"),
        (&first, &other, "no-common-ancestor"),
    ] {
        let route = format!("/r/{checkout}/api/compare?mode=relationship&from={}&to={}", from.trim(), to.trim());
        assert_eq!(json(workspace.request("GET", &route, vec![])),
            format!("{{\"relationship\":\"{expected}\"}}"));
    }
    assert_eq!(git(&repo, &["rev-parse", "HEAD"]), base);
}

#[test]
fn removing_a_linked_worktree_also_updates_the_saved_workspace() {
    let scratch = Scratch::new();
    let repo = create_checkout(&scratch.0, "main", &["guide.txt"]);
    let linked = scratch.0.join("linked");
    git(&repo, &["worktree", "add", "--detach", linked.to_str().unwrap()]);
    let state = scratch.0.join("state");
    let workspace = DesktopWorkspace::open(state.clone(), None).unwrap();
    let owner = workspace.register(&repo).unwrap();
    let child = workspace.register(&linked).unwrap();
    let worktrees = format!("/r/{owner}/api/worktrees");
    let list = json(workspace.request("GET", &worktrees, vec![]));
    assert!(list.contains("\"openable\":true,\"removable\":true"));
    let canonical = linked.canonicalize().unwrap();
    let entries = git(&repo, &["worktree", "list", "--porcelain", "-z"]);
    let path = entries.split('\0').filter_map(|field| field.strip_prefix("worktree "))
        .find(|path| Path::new(path).canonicalize().is_ok_and(|path| path == canonical)).unwrap();
    let raw_path = path.as_bytes();
    let encoded_path = raw_path.iter().map(|byte| format!("%{byte:02X}")).collect::<String>();
    let remove = format!("{worktrees}?op=remove&confirm={encoded_path}");
    fs::write(linked.join("guide.txt"), "uncommitted edit\n").unwrap();
    assert_ne!(workspace.request("POST", &remove, raw_path.to_vec()).status, 200);
    assert!(json(workspace.request("GET", "/api/workspace?summary=0", vec![])).contains(&child));
    git(&linked, &["restore", "--", "guide.txt"]);
    let removed = json(workspace.request("POST", &remove, raw_path.to_vec()));
    assert!(removed.contains("\"workspaceWarning\":null"));
    assert!(!linked.exists());
    let restored = DesktopWorkspace::open(state, None).unwrap();
    let saved = json(restored.request("GET", "/api/workspace?summary=0", vec![]));
    assert!(saved.contains(&owner) && !saved.contains(&child), "{saved}");
}

#[test]
fn desktop_conflict_review_and_operation_review_use_their_own_index_scope() {
    let scratch = Scratch::new();
    let repo = create_checkout(&scratch.0, "merge", &["guide.txt", "other.txt"]);
    git(&repo, &["restore", "--", "."]);
    git(&repo, &["switch", "-c", "topic"]);
    fs::write(repo.join("guide.txt"), "topic version\n").unwrap();
    git(&repo, &["commit", "-am", "Topic edit"]);
    git(&repo, &["switch", "main"]);
    fs::write(repo.join("guide.txt"), "main version\n").unwrap();
    git(&repo, &["commit", "-am", "Main edit"]);
    let merge = Command::new("git").current_dir(&repo).args(["merge", "topic"]).output().unwrap();
    assert!(!merge.status.success());

    let workspace = DesktopWorkspace::open(scratch.0.join("state"), None).unwrap();
    let checkout = workspace.register(&repo).unwrap();
    let action = format!("/r/{checkout}/api/action");
    let get = |query| json(workspace.request("GET", &format!("{action}?{query}"), vec![]));
    let availability = get("op=state&recovery=availability");
    assert!(availability.contains("\"token\":null") && availability.contains("\"conflicts\":[\"guide.txt\"]"));
    let whole = get("op=state");
    assert_eq!(object_id(&availability, "stamp"), object_id(&whole, "stamp"));
    let token = object_id(&whole, "token");
    let file = get("op=conflict&file=guide.txt");
    let file_token = object_id(&file, "token");

    fs::write(repo.join("other.txt"), "unrelated staged edit\n").unwrap();
    git(&repo, &["add", "--", "other.txt"]);
    assert_eq!(get("op=state&recovery=availability"), availability);
    assert_eq!(object_id(&get("op=conflict&file=guide.txt"), "token"), file_token);
    let abort = format!("{action}?op=recover&decision=abort&token={token}");
    assert_ne!(workspace.request("POST", &abort, vec![]).status, 200);
    let stage = format!("{action}?op=resolve-conflict&file=guide.txt&choice=theirs&token={file_token}");
    json(workspace.request("POST", &stage, vec![]));
    assert_eq!(git(&repo, &["show", ":other.txt"]), "unrelated staged edit\n");
    assert_eq!(git(&repo, &["show", ":guide.txt"]), "topic version\n");
}

#[test]
fn desktop_continue_rebase_reports_the_next_conflict() {
    let scratch = Scratch::new();
    let repo = create_checkout(&scratch.0, "rebase", &["first.txt", "second.txt"]);
    git(&repo, &["restore", "--", "."]);
    git(&repo, &["switch", "-c", "topic"]);
    for file in ["first.txt", "second.txt"] {
        fs::write(repo.join(file), "topic change\n").unwrap();
        git(&repo, &["commit", "-am", file]);
    }
    git(&repo, &["switch", "main"]);
    for file in ["first.txt", "second.txt"] {
        fs::write(repo.join(file), "main change\n").unwrap();
    }
    git(&repo, &["commit", "-am", "Edit both files on main"]);
    git(&repo, &["switch", "topic"]);
    let initial = Command::new("git").current_dir(&repo).args(["rebase", "main"]).output().unwrap();
    assert!(!initial.status.success());
    assert_eq!(git(&repo, &["diff", "--name-only", "--diff-filter=U"]).trim(), "first.txt");

    let workspace = DesktopWorkspace::open(scratch.0.join("state"), None).unwrap();
    let checkout = workspace.register(&repo).unwrap();
    let action = format!("/r/{checkout}/api/action");
    let resume = || {
        let state = json(workspace.request("GET", &format!("{action}?op=state"), vec![]));
        let token = object_id(&state, "token");
        workspace.request("POST", &format!("{action}?op=recover&decision=continue&token={token}"), vec![])
    };
    assert_ne!(resume().status, 200);
    git(&repo, &["checkout", "--theirs", "--", "first.txt"]);
    git(&repo, &["add", "--", "first.txt"]);
    assert!(json(resume()).contains("\"paused\":true"));
    assert_eq!(git(&repo, &["diff", "--name-only", "--diff-filter=U"]).trim(), "second.txt");
    git(&repo, &["checkout", "--theirs", "--", "second.txt"]);
    git(&repo, &["add", "--", "second.txt"]);
    assert_eq!(json(resume()), "{\"ok\":true}");
    assert!(git(&repo, &["status", "--porcelain"]).is_empty());
}

#[test]
fn desktop_rebase_keeps_edited_messages_through_conflict_recovery() {
    let Some(root) = isolated_fixture("desktop_rebase_keeps_edited_messages_through_conflict_recovery") else {
        return;
    };
    let repo = create_checkout(&root, "message plan", &["guide.txt"]);
    git(&repo, &["restore", "guide.txt"]);
    let mut commits = Vec::new();
    for (name, content, message) in [
        ("guide.txt", "middle\n", "First change"),
        ("guide.txt", "final\n", "Second change"),
        ("notes.txt", "notes\n", "Third change"),
    ] {
        fs::write(repo.join(name), content).unwrap();
        git(&repo, &["add", "--", name]);
        git(&repo, &["commit", "-m", message]);
        commits.push(git(&repo, &["rev-parse", "HEAD"]).trim().to_owned());
    }
    let [first, second, tip] = commits.as_slice() else { unreachable!() };
    let workspace = DesktopWorkspace::open(root.join("state"), None).unwrap();
    let checkout = workspace.register(&repo).unwrap();
    let api = format!("/r/{checkout}/api");
    let route = format!("{api}/rewrite?op=sequence&ref={first}&head={tip}&branch=refs/heads/main");
    let selected = json(workspace.request("GET", &format!("{api}/rewrite?op=sequence&commits={tip},{first}"), vec![]));
    assert!(selected.contains("\"eligible\":true"));
    assert_eq!(object_id(&selected, "id"), first);
    assert!(selected.contains(second), "The review must include intervening commits.");
    let action = format!("{api}/action");
    let backup = format!("refs/branchwork/backups/{tip}");
    let pins = "refs/worktree/branchwork/rebase-messages/";
    for bad in ["", "%00", "%ZZ"] {
        let invalid = format!("drop {first}\nreword {second} {bad}\npick {tip}");
        assert_ne!(workspace.request("POST", &route, invalid.into_bytes()).status, 200);
    }
    assert!(git(&repo, &["for-each-ref", &backup]).is_empty());
    let plan = format!("drop {first}\nreword {second} R%C3%A9sum%C3%A9%20%2B%20guide%0A%0A%23%20Preserve%20me\nreword {tip} Final%20notes");
    for decision in ["abort", "continue"] {
        let paused = json(workspace.request("POST", &route, plan.clone().into_bytes()));
        assert!(paused.contains("\"paused\":true"), "{paused}");
        assert_eq!(git(&repo, &["for-each-ref", pins]).lines().count(), 2);
        let history = json(workspace.request("GET", &format!("{api}/history?paged=1&q=Final%20notes"), vec![]));
        assert!(history.contains("\"rows\":[]"), "{history}");
        if decision == "continue" {
            git(&repo, &["gc", "--prune=now"]);
            fs::write(repo.join("guide.txt"), "final\n").unwrap();
            git(&repo, &["add", "--", "guide.txt"]);
        }
        let state = json(workspace.request("GET", &format!("{action}?op=state"), vec![]));
        let recover = format!("{action}?op=recover&decision={decision}&token={}", object_id(&state, "token"));
        json(workspace.request("POST", &recover, vec![]));
        assert!(git(&repo, &["for-each-ref", pins]).is_empty());
        assert!(git(&repo, &["status", "--porcelain"]).is_empty());
        if decision == "abort" {
            assert_eq!(git(&repo, &["rev-parse", "HEAD"]).trim(), tip);
        }
    }
    assert_eq!(git(&repo, &["log", "-1", "--format=%B", "HEAD^"]).trim(), "Résumé + guide\n\n# Preserve me");
    assert_eq!(git(&repo, &["log", "-1", "--format=%s"]).trim(), "Final notes");
    assert_eq!(git(&repo, &["rev-parse", "HEAD^{tree}"]), git(&repo, &["rev-parse", &format!("{tip}^{{tree}}")]));
    assert_eq!(git(&repo, &["rev-parse", &backup]).trim(), tip);
}

#[test]
fn desktop_reviews_and_applies_ordered_commit_series() {
    let Some(root) = isolated_fixture("desktop_reviews_and_applies_ordered_commit_series") else {
        return;
    };
    let repo = create_checkout(&root, "series checkout", &["guide.txt"]);
    git(&repo, &["restore", "guide.txt"]);
    let base = git(&repo, &["rev-parse", "HEAD"]);
    let base_tree = git(&repo, &["rev-parse", "HEAD^{tree}"]);
    fs::write(repo.join("guide.txt"), "first revision\n").unwrap();
    fs::write(repo.join("data.bin"), b"\0\x01\x02\x03").unwrap();
    git(&repo, &["add", "."]);
    git(&repo, &["commit", "-m", "First revision"]);
    let first = git(&repo, &["rev-parse", "HEAD"]);
    fs::write(repo.join("guide.txt"), "second revision\n").unwrap();
    git(&repo, &["commit", "-am", "Second revision"]);
    let second = git(&repo, &["rev-parse", "HEAD"]);
    let expected_tree = git(&repo, &["rev-parse", "HEAD^{tree}"]);
    let (base, first, second) = (base.trim(), first.trim(), second.trim());
    let workspace = DesktopWorkspace::open(root.join("state"), None).unwrap();
    let checkout = workspace.register(&repo).unwrap();
    let action = format!("/r/{checkout}/api/action");
    let series = |op: &str, ids: [&str; 2]| format!("{action}?op={op}&commits={},{}", ids[0], ids[1]);
    let applying = |target: &str, branch: &str, head: &str| format!("{target}&head={head}&currentRef=refs/heads/{branch}");

    git(&repo, &["config", "format.to", "private@example.test"]);
    git(&repo, &["config", "format.coverLetter", "true"]);
    fs::write(repo.join("guide.txt"), "uncommitted edit\n").unwrap();
    let export = series("export-series", [first, second]);
    let preview = json(workspace.request("GET", &export, vec![]));
    assert!(preview.find("First revision").unwrap() < preview.find("Second revision").unwrap());
    let reversed_export = series("export-series", [second, first]);
    let suggested = json(workspace.request("GET", &format!("{reversed_export}&order=dependency"), vec![]));
    assert!(suggested.contains("\"suggested\":true"));
    assert!(suggested.find("First revision").unwrap() < suggested.find("Second revision").unwrap());
    let patch = workspace.request("GET", &format!("{export}&mode=download"), vec![]);
    assert_eq!(patch.status, 200, "{}", String::from_utf8_lossy(&patch.body));
    assert_eq!(patch.mime, "application/mbox");
    let contents = std::str::from_utf8(&patch.body).unwrap();
    assert!(contents.starts_with(&format!("From {first} ")), "{contents}");
    assert!(contents.contains(&format!("\nFrom {second} ")));
    assert!(contents.contains("GIT binary patch"));
    assert!(!contents.contains("private@example.test"));
    assert_eq!(fs::read(repo.join("guide.txt")).unwrap(), b"uncommitted edit\n");
    git(&repo, &["restore", "guide.txt"]);
    let destination = root.join("series.mbox");
    fs::write(&destination, patch.body).unwrap();
    git(&repo, &["switch", "-c", "mailed", base]);
    git(&repo, &["am", "--", destination.to_str().unwrap()]);
    assert_eq!(git(&repo, &["rev-parse", "HEAD^{tree}"]), expected_tree);

    git(&repo, &["switch", "main"]);
    let oldest_first = series("revert-series", [first, second]);
    let suggested = json(workspace.request("GET", &format!("{oldest_first}&order=dependency"), vec![]));
    assert!(suggested.find("Second revision").unwrap() < suggested.find("First revision").unwrap());
    let rejected = workspace.request("POST", &applying(&oldest_first, "main", base), vec![]);
    assert_ne!(rejected.status, 200);
    assert_eq!(git(&repo, &["rev-parse", "HEAD"]).trim(), second);
    let paused = json(workspace.request("POST", &applying(&oldest_first, "main", second), vec![]));
    assert_eq!(paused, "{\"ok\":true,\"paused\":true}");
    let state = json(workspace.request("GET", &format!("{action}?op=state"), vec![]));
    assert!(state.contains("\"operation\":\"revert\""));
    assert!(state.contains("\"conflicts\":[\"guide.txt\"]"));
    let conflict = json(workspace.request("GET", &format!("{action}?op=conflict&file=guide.txt"), vec![]));
    assert!(conflict.contains(&format!("Before {} · First revision", &first[..10])), "{conflict}");
    json(workspace.request("POST", &format!("{action}?op=recover&decision=abort&token={}", object_id(&state, "token")), vec![]));
    assert_eq!(git(&repo, &["rev-parse", "HEAD"]).trim(), second);

    let newest_first = series("revert-series", [second, first]);
    let result = json(workspace.request("POST", &applying(&newest_first, "main", second), vec![]));
    assert_eq!(result, "{\"ok\":true,\"paused\":false}");
    assert_eq!(git(&repo, &["rev-parse", "HEAD^{tree}"]), base_tree);

    git(&repo, &["switch", "-c", "picked", base]);
    let pick = series("cherry-pick-series", [first, second]);
    let result = json(workspace.request("POST", &applying(&pick, "picked", base), vec![]));
    assert_eq!(result, "{\"ok\":true,\"paused\":false}");
    assert_eq!(git(&repo, &["rev-parse", "HEAD^{tree}"]), expected_tree);
}

#[test]
fn desktop_remote_branch_reviews_are_scoped_and_stale_safe() {
    let Some(root) = isolated_fixture("desktop_remote_branch_reviews_are_scoped_and_stale_safe") else {
        return;
    };
    let repo = create_checkout(&root, "checkout", &["guide.txt"]);
    git(&repo, &["restore", "guide.txt"]);
    let base = git(&repo, &["rev-parse", "HEAD"]);
    git(&repo, &["branch", "topic"]);
    git(&repo, &["branch", "busy"]);
    let fetch = root.join("fetch.git");
    let push = root.join("push.git");
    for remote in [&fetch, &push] {
        git(&repo, &["clone", "--bare", ".", remote.to_str().unwrap()]);
    }
    git(&repo, &["remote", "add", "origin", fetch.to_str().unwrap()]);
    git(&repo, &["remote", "set-url", "--push", "origin", push.to_str().unwrap()]);
    git(&repo, &["fetch", "origin"]);
    for name in ["topic", "busy"] {
        git(&repo, &["branch", "--set-upstream-to", &format!("origin/{name}"), name]);
    }
    fs::write(repo.join("guide.txt"), "canonical next\n").unwrap();
    git(&repo, &["commit", "-am", "Upstream next"]);
    let next = git(&repo, &["rev-parse", "HEAD"]);
    git(&repo, &["push", fetch.to_str().unwrap(), "HEAD:refs/heads/topic"]);
    git(&repo, &["push", fetch.to_str().unwrap(), "HEAD:refs/heads/busy"]);
    git(&repo, &["push", push.to_str().unwrap(), "HEAD:refs/heads/topic"]);
    git(&repo, &["reset", "--hard", base.trim()]);
    fs::write(repo.join("guide.txt"), "uncommitted local work\n").unwrap();

    let workspace = DesktopWorkspace::open(root.join("state"), None).unwrap();
    let checkout = workspace.register(&repo).unwrap();
    let route = |reference: &str| format!("/r/{checkout}/api/network?ref={reference}");
    let topic = route("refs/heads/topic");
    let review = json(workspace.request("GET", &topic, vec![]));
    assert!(review.contains("\"update\":true") && review.contains("\"current\":false"), "{review}");
    let update = network_review(&format!("{topic}&op=update"), &review);
    json(workspace.request("POST", &update, vec![]));
    assert_eq!(git(&repo, &["rev-parse", "topic"]), next);
    assert_eq!(git(&repo, &["rev-parse", "HEAD"]), base);
    assert_eq!(fs::read(repo.join("guide.txt")).unwrap(), b"uncommitted local work\n");

    let fork = git(&repo, &["commit-tree", "HEAD^{tree}", "-p", base.trim(), "-m", "Local divergence"]);
    git(&repo, &["branch", "--track", "diverged", "origin/topic"]);
    git(&repo, &["update-ref", "refs/heads/diverged", fork.trim()]);
    let diverged = route("refs/heads/diverged");
    let review = json(workspace.request("GET", &diverged, vec![]));
    let update_diverged = network_review(&format!("{diverged}&op=update"), &review);
    assert_ne!(workspace.request("POST", &update_diverged, vec![]).status, 200);
    assert_eq!(git(&repo, &["rev-parse", "diverged"]), fork);

    let busy = route("refs/heads/busy");
    let before_checkout = json(workspace.request("GET", &busy, vec![]));
    let linked = root.join("linked");
    git(&repo, &["worktree", "add", linked.to_str().unwrap(), "busy"]);
    let after_checkout = json(workspace.request("GET", &busy, vec![]));
    assert!(after_checkout.contains("\"update\":false") && after_checkout.contains("linked"), "{after_checkout}");
    let update_busy = network_review(&format!("{busy}&op=update"), &before_checkout);
    assert_ne!(workspace.request("POST", &update_busy, vec![]).status, 200);
    assert_eq!(git(&linked, &["rev-parse", "HEAD"]), base);
    assert_eq!(git(&fetch, &["rev-parse", "refs/heads/busy"]), next);

    let remote_topic = route("refs/remotes/origin/topic");
    let review = json(workspace.request("GET", &remote_topic, vec![]));
    assert!(review.contains("\"delete-remote\":true"), "{review}");
    let delete = network_review(&format!("{remote_topic}&op=delete-remote"), &review);
    let deletion = json(workspace.request("GET", &delete, vec![]));
    assert!(deletion.contains("push.git"));
    let apply = format!("{delete}&token={}", object_id(&deletion, "token"));
    git(&push, &["update-ref", "refs/heads/topic", base.trim()]);
    assert_ne!(workspace.request("POST", &apply, vec![]).status, 200);
    assert_eq!(git(&push, &["rev-parse", "refs/heads/topic"]), base);
    git(&push, &["update-ref", "refs/heads/topic", next.trim()]);
    let default = route("refs/remotes/origin/main");
    let review = json(workspace.request("GET", &default, vec![]));
    let protected = network_review(&format!("{default}&op=delete-remote"), &review);
    let blocked = workspace.request("GET", &protected, vec![]);
    assert_ne!(blocked.status, 200);
    assert!(String::from_utf8_lossy(&blocked.body).contains("default branch"));
    let success = json(workspace.request("POST", &apply, vec![]));
    assert!(success.contains("\"trackingRemoved\":true"), "{success}");
    assert!(git(&push, &["for-each-ref", "refs/heads/topic"]).is_empty());
    assert!(git(&repo, &["for-each-ref", "refs/remotes/origin/topic"]).is_empty());
    assert_eq!(git(&fetch, &["rev-parse", "refs/heads/topic"]), next);
    assert_eq!(git(&repo, &["rev-parse", "refs/heads/topic"]), next);
    assert_eq!(git(&repo, &["rev-parse", "HEAD"]), base);
}

#[test]
fn desktop_branch_catalog_tracks_tip_changes_and_excludes_non_branches() {
    let Some(root) = isolated_fixture("desktop_branch_catalog_tracks_tip_changes_and_excludes_non_branches") else {
        return;
    };
    let repo = create_checkout(&root, "branch catalog checkout", &["guide.txt"]);
    let base = git(&repo, &["rev-parse", "HEAD"]);
    git(&repo, &["commit", "-am", "Next revision"]);
    let next = git(&repo, &["rev-parse", "HEAD"]);
    git(&repo, &["branch", "team/guide", base.trim()]);
    git(&repo, &["update-ref", "refs/remotes/origin/guide", next.trim()]);
    git(&repo, &["symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/guide"]);
    git(&repo, &["tag", "release-guide", base.trim()]);

    let workspace = DesktopWorkspace::open(root.join("state"), None).unwrap();
    let checkout = workspace.register(&repo).unwrap();
    let action = format!("/r/{checkout}/api/action");
    let state = format!("{action}?op=state");
    let first = json(workspace.request("GET", &state, vec![]));
    let version = first.split_once("\"branchVersion\":\"").unwrap().1.split('"').next().unwrap();
    assert!(first.contains(&format!("\"kind\":\"local\",\"oid\":\"{}\"", base.trim())));
    let same_version = format!("{state}&branchVersion={version}");
    let unchanged = json(workspace.request("GET", &same_version, vec![]));
    assert!(unchanged.contains("\"branches\":null"));
    let operation = json(workspace.request("GET", &format!("{state}&scope=operation"), vec![]));
    assert!(operation.contains("\"branches\":[]"));
    assert!(!operation.contains("team/guide"));

    let routes = |op: &str| format!("{action}?op={op}&ref={}",base.trim());
    let tips = json(workspace.request("GET", &routes("branch-tips"), vec![]));
    assert!(tips.contains("team/guide"));
    assert!(!tips.contains("refs/heads/main"));
    let members = json(workspace.request("GET", &routes("branch-members"), vec![]));
    assert!(members.contains("refs/heads/main"));
    assert!(members.contains("refs/remotes/origin/guide"));
    assert!(!members.contains("origin/HEAD") && !members.contains("release-guide"));

    git(&repo, &["update-ref", "refs/heads/team/guide", next.trim()]);
    let changed = json(workspace.request("GET", &same_version, vec![]));
    assert!(!changed.contains(&format!("\"branchVersion\":\"{version}\"")));
    assert!(changed.contains(&format!("\"kind\":\"local\",\"oid\":\"{}\"",next.trim())));
    assert_eq!(json(workspace.request("GET", &routes("branch-tips"), vec![])), "{\"branches\":[]}");
    let mut decorations = String::new();
    for i in 0..12 {
        writeln!(decorations, "create refs/heads/decoration-{i:02} {}", next.trim()).unwrap();
    }
    git_batch(&repo, &["update-ref", "--stdin"], &decorations);
    let history = format!("/r/{checkout}/api/history?paged=1&q=decoration-11");
    let found = json(workspace.request("GET", &history, vec![]));
    assert!(found.contains("Next revision"));
    let hidden = found.split_once("\"hiddenRefs\":").unwrap().1.split('}').next().unwrap();
    assert!(hidden.parse::<usize>().unwrap() > 0);

    let tree = git(&repo, &["rev-parse","HEAD^{tree}"]);
    let independent = git(&repo, &["commit-tree",tree.trim(),"-m","Independent root"]);
    let mut commits = String::new();
    for i in 0..130 {
        let name = format!("wide-{i:03}");
        let parent = if i % 2 == 0 { next.trim() } else { independent.trim() };
        let mut parents = vec![parent];
        if i % 6 == 3 {
            parents.push(next.trim());
        }
        append_fixture_commit(&mut commits, &format!("refs/heads/{name}"), &name, &parents);
    }
    git_batch(&repo, &["fast-import", "--quiet"], &commits);
    let expected = git(&repo, &["for-each-ref","--format=%(refname)%00%(symref)","--contains",next.trim(),"refs/heads","refs/remotes"]);
    let wide = json(workspace.request("GET", &format!("{action}?op=branch-members&ref={}", next.trim()), vec![]));
    let refs = expected.lines().filter_map(|line| line.strip_suffix('\0')).collect::<Vec<_>>();
    assert_eq!(wide.matches("\"ref\":").count(),refs.len());
    assert!(refs.iter().all(|reference| wide.contains(&format!("\"ref\":\"{reference}\""))));
}

#[test]
fn desktop_revision_tree_pages_and_searches_a_pinned_snapshot() {
    let Some(root) = isolated_fixture("desktop_revision_tree_pages_and_searches_a_pinned_snapshot") else {
        return;
    };
    let repo = create_checkout(&root, "tree checkout", &["README.md"]);
    fs::create_dir_all(repo.join("manuals/field notes")).unwrap();
    fs::create_dir_all(repo.join("archive")).unwrap();
    for i in 0..130 {
        fs::write(repo.join(format!("manuals/Guide-{i:03}.md")), "guide\n").unwrap();
    }
    fs::write(repo.join("manuals/field notes/Release Manifest.md"), "reviewed release\n").unwrap();
    fs::write(repo.join("archive/manifest.md"), "archived release\n").unwrap();
    git(&repo, &["add", "--", "."]);
    git(&repo, &["commit", "-m", "Add documentation"]);
    let head = git(&repo, &["rev-parse", "HEAD"]);
    let workspace = DesktopWorkspace::open(root.join("state"), None).unwrap();
    let checkout = workspace.register(&repo).unwrap();
    let api = format!("/r/{checkout}/api/inspect");
    let directory = format!("{api}?op=tree&mode=page&path=manuals");
    let first = json(workspace.request("GET", &format!("{directory}&ref=HEAD"), vec![]));
    assert_eq!(object_id(&first,"revision"),head.trim());
    assert_eq!(first.matches("\"path\":").count(),50);
    assert!(first.contains("manuals/Guide-049.md") && !first.contains("manuals/Guide-050.md"));
    let cursor = first.split_once("\"nextCursor\":\"").unwrap().1.split('"').next().unwrap();
    let second = json(workspace.request("GET", &format!("{directory}&ref=HEAD&cursor={cursor}"),vec![]));
    assert_eq!(second.matches("\"path\":").count(),50);
    assert!(second.contains("manuals/Guide-050.md") && !second.contains("manuals/Guide-049.md"));
    assert_ne!(workspace.request("GET", &format!("{directory}&ref=HEAD&q=Guide&cursor={cursor}"),vec![]).status,200);

    let scoped = json(workspace.request("GET", &format!("{directory}&ref=HEAD&q=MANIFEST"),vec![]));
    assert_eq!(scoped.matches("\"path\":").count(),1);
    assert!(scoped.contains("manuals/field notes/Release Manifest.md"));
    let global = json(workspace.request("GET", &format!("{api}?op=tree&mode=page&ref=HEAD&q=manifest"),vec![]));
    assert_eq!(global.matches("\"path\":").count(),2);
    assert!(global.contains("archive/manifest.md"));

    let preview = format!("{api}?op=blob&ref={}&path=manuals/field%20notes/Release%20Manifest.md",head.trim());
    fs::write(repo.join("manuals/field notes/Release Manifest.md"), "later release\n").unwrap();
    git(&repo, &["commit", "-am", "Update release notes"]);
    let moved = workspace.request("GET", &format!("{directory}&ref=HEAD&cursor={cursor}"),vec![]);
    assert_ne!(moved.status,200);
    assert_eq!(json(workspace.request("GET", &preview,vec![])),"\"reviewed release\\n\"");
    let pinned = json(workspace.request("GET", &format!("{directory}&ref={}&cursor={cursor}",head.trim()),vec![]));
    assert_eq!(pinned,second);
}

#[test]
fn desktop_patch_pages_keep_hunk_indices_and_reject_stale_edits() {
    let Some(root) = isolated_fixture("desktop_patch_pages_keep_hunk_indices_and_reject_stale_edits") else {
        return;
    };
    let repo = create_checkout(&root, "patch checkout", &["notes.txt", "wide.txt"]);
    let original = (0..950).map(|i| format!("line {i:04} before\n")).collect::<String>();
    let edited = (0..950).map(|i| format!("line {i:04} {}\n",
        if i % 12 == 5 { "after" } else { "before" })).collect::<String>();
    fs::write(repo.join("notes.txt"), &original).unwrap();
    fs::write(repo.join("wide.txt"), "base\n").unwrap();
    git(&repo, &["add", "."]);
    git(&repo, &["commit", "-m", "Prepare wide changes"]);
    fs::write(repo.join("notes.txt"), edited).unwrap();
    fs::write(repo.join("wide.txt"), format!("{}\n", "🌿".repeat(20000))).unwrap();

    let workspace = DesktopWorkspace::open(root.join("state"), None).unwrap();
    let checkout = workspace.register(&repo).unwrap();
    let api = format!("/r/{checkout}/api");
    let route = format!("{api}/patch?area=unstaged&file=notes.txt");
    let first = json(workspace.request("GET", &format!("{route}&patchPage=0"), vec![]));
    assert!(first.contains("\"next\":true") && first.contains("\"hunkOffset\":0"));
    let token = first.split_once("\"token\":\"").unwrap().1.split('"').next().unwrap();
    let search = |params: &str| {
        json(workspace.request("GET", &format!("{route}&expectedPatch={token}&{params}"), vec![]))
    };
    let hit = search("patchPage=0&patchQuery=0941%20AFTER");
    assert!(hit.contains("+line 0941 after") && !hit.contains("\"page\":0") && hit.contains("\"matchingPages\":1"));
    let forward = search("patchPage=0&patchQuery=after&patchDirection=1");
    assert!(forward.contains("\"page\":1"), "{forward}");
    let wrapped = search("patchPage=0&patchQuery=after&patchDirection=-1");
    assert!(!wrapped.contains("\"page\":0") && wrapped.contains("\"next\":false"));
    let absent = search("patchPage=0&patchQuery=missing-needle");
    assert!(absent.contains("\"page\":0") && absent.contains("\"matchingPages\":0"));
    let second = json(workspace.request("GET", &format!("{route}&patchPage=1&expectedPatch={token}"), vec![]));
    let hunk: usize = second.split_once("\"hunkOffset\":").unwrap().1.split(',').next().unwrap().parse().unwrap();
    assert!(hunk > 0);
    let line = hunk * 12 + 5;
    assert!(second.contains(&format!("+line {line:04} after")));
    let status = json(workspace.request("GET", &format!("{api}/status"), vec![]));
    let tree = object_id(&status, "tree");
    let stage = format!("{api}/stage?file=notes.txt&hunk={hunk}&snapshot={token}");
    json(workspace.request("POST", &stage, vec![]));
    let cached = git(&repo, &["diff", "--cached", "--", "notes.txt"]);
    assert_eq!(cached.matches("\n@@ ").count(), 1);
    assert!(cached.contains(&format!("+line {line:04} after")));
    assert_ne!(workspace.request("POST", &stage, vec![]).status, 200);
    assert_ne!(workspace.request("GET", &format!("{route}&patchPage=1&expectedPatch={token}"), vec![]).status, 200);
    let new_status = json(workspace.request("GET", &format!("{api}/status"), vec![]));
    assert_ne!(object_id(&new_status, "tree"), tree);

    let raw = json(workspace.request("GET", &format!("{api}/patch?area=unstaged&file=wide.txt&patchPage=0"), vec![]));
    assert!(raw.contains("\"raw\":true") && raw.contains("\"hunk\":0") && raw.contains("\"next\":true"));
    let continuation = json(workspace.request("GET", &format!("{api}/patch?area=unstaged&file=wide.txt&patchPage=1"), vec![]));
    assert!(continuation.contains("\"hunk\":0") && continuation.contains("🌿"));
    let wide_token = raw.split_once("\"token\":\"").unwrap().1.split('"').next().unwrap();
    let copied = format!("{api}/patch?area=unstaged&file=wide.txt&patchPage=1&copyHunk=0&expectedPatch={wide_token}");
    assert_eq!(json(workspace.request("GET", &copied, vec![])).matches('🌿').count(), 20000);
    let head = git(&repo, &["rev-parse", "HEAD"]);
    let diff = json(workspace.request("GET", &format!("{api}/diff?id={}&file=notes.txt&patchPage=0",head.trim()), vec![]));
    assert!(diff.contains("\"next\":true") && diff.contains("\"page\":0"));
}

#[test]
fn desktop_stash_and_worktree_reviews_load_patches_by_file() {
    let Some(root) = isolated_fixture("desktop_stash_and_worktree_reviews_load_patches_by_file") else {
        return;
    };
    let repo = create_checkout(&root, "file review checkout", &["guide.txt", "same.txt", "node[1]"]);
    git(&repo, &["restore", "--", "node[1]"]);
    let revision = git(&repo, &["rev-parse", "HEAD"]);
    let revised = (0..950).map(|i| format!("stored line {i:04}\n")).collect::<String>();
    fs::write(repo.join("guide.txt"), &revised).unwrap();
    git(&repo, &["add", "guide.txt"]);
    git(&repo, &["rm", "--cached", "same.txt"]);
    fs::write(repo.join("same.txt"), "saved separately\n").unwrap();
    fs::write(repo.join("scratch notes.txt"), "private draft\n").unwrap();
    git(&repo, &["stash", "push", "--include-untracked", "-m", "Review snapshot"]);
    let stash = git(&repo, &["rev-parse", "refs/stash"]);
    let workspace = DesktopWorkspace::open(root.join("state"), None).unwrap();
    let checkout = workspace.register(&repo).unwrap();
    let api = format!("/r/{checkout}/api");
    let show = format!("{api}/stashes?op=show&id={}", stash.trim());
    let files = json(workspace.request("GET", &format!("{show}&mode=files"), vec![]));
    assert!(files.contains("\"path\":\"guide.txt\",\"status\":\"M\",\"source\":\"tracked\""), "{files}");
    assert!(files.contains("\"path\":\"same.txt\",\"status\":\"M\",\"source\":\"tracked\""), "{files}");
    assert!(files.contains("\"path\":\"same.txt\",\"status\":\"A\",\"source\":\"untracked\""), "{files}");
    let review = json(workspace.request("GET", &format!("{api}/stashes?op=drop&id={}&slot=stash%40%7B0%7D",stash.trim()), vec![]));
    assert_eq!(review.matches("\"same.txt\"").count(), 1);
    let page = json(workspace.request("GET", &format!("{show}&mode=file&file=guide.txt&source=tracked&patchPage=1"), vec![]));
    assert!(page.contains("\"page\":1") && page.contains("stored line") && !page.contains("saved separately"));
    let raw = json(workspace.request("GET", &format!("{show}&mode=file&file=scratch%20notes.txt&source=untracked&patchPage=0"), vec![]));
    assert!(raw.contains("+private draft") && raw.contains("new file mode"));
    assert!(!raw.contains("stored line"));

    fs::write(repo.join("guide.txt"), &revised).unwrap();
    fs::write(repo.join("live untracked.txt"), "roaming work\n").unwrap();
    let working = format!("{api}/inspect?op=working");
    let live = json(workspace.request("GET", &format!("{working}&mode=files&ref=main"), vec![]));
    assert_eq!(object_id(&live, "revision"),revision.trim());
    assert!(live.contains("\"path\":\"guide.txt\"") && !live.contains("live untracked.txt"), "{live}");
    let file = format!("{working}&mode=file&ref={}&file=guide.txt", revision.trim());
    let first = json(workspace.request("GET", &format!("{file}&patchPage=0"), vec![]));
    let token = first.split_once("\"token\":\"").unwrap().1.split('"').next().unwrap();
    assert!(first.contains("\"next\":true"));
    fs::write(repo.join("guide.txt"), format!("{revised}new work\n")).unwrap();
    let stale = workspace.request("GET", &format!("{file}&patchPage=1&expectedPatch={token}"), vec![]);
    assert_ne!(stale.status,200);
    fs::remove_file(repo.join("node[1]")).unwrap();
    fs::create_dir(repo.join("node[1]")).unwrap();
    fs::write(repo.join("node[1]/child.txt"), "new descendant\n").unwrap();
    git(&repo, &["--literal-pathspecs", "add", "-A", "--", "node[1]"]);
    let replaced = json(workspace.request("GET", &format!("{working}&mode=files&ref=main"),vec![]));
    assert!(replaced.contains("\"path\":\"node[1]\",\"status\":\"D\""));
    assert!(replaced.contains("\"path\":\"node[1]/child.txt\",\"status\":\"A\""));
    let removed = json(workspace.request("GET", &format!("{working}&mode=file&ref=main&file=node%5B1%5D&patchPage=0"),vec![]));
    assert!(removed.contains("deleted file mode") && !removed.contains("new descendant"), "{removed}");
    assert_eq!(git(&repo, &["rev-parse", "refs/stash"]), stash);
}

#[test]
fn desktop_switch_and_integrate_reports_the_actual_checkout_and_protects_local_files() {
    let Some(root) = isolated_fixture("desktop_switch_and_integrate_reports_the_actual_checkout_and_protects_local_files") else {
        return;
    };
    let repo = create_checkout(&root, "switch checkout", &["guide.txt", "draft.txt"]);
    git(&repo, &["restore", "."]);
    let base = git(&repo, &["rev-parse", "HEAD"]);
    for branch in ["even", "topic", "blocked"] { git(&repo, &["branch", branch]); }
    let remote = root.join("remote.git");
    git(&repo, &["clone", "--bare", ".", remote.to_str().unwrap()]);
    git(&repo, &["remote", "add", "origin", remote.to_str().unwrap()]);
    git(&repo, &["fetch", "origin"]);
    for branch in ["even", "topic", "blocked"] {
        git(&repo, &["branch", "--set-upstream-to", &format!("origin/{branch}"), branch]);
    }

    fs::write(repo.join("guide.txt"), "upstream text\n").unwrap();
    git(&repo, &["commit", "-am", "Upstream guide"]);
    let upstream = git(&repo, &["rev-parse", "HEAD"]);
    git(&repo, &["push", remote.to_str().unwrap(), "HEAD:refs/heads/even", "HEAD:refs/heads/topic"]);
    fs::write(repo.join("ignored.txt"), "server settings\n").unwrap();
    git(&repo, &["add", "ignored.txt"]);
    git(&repo, &["commit", "-m", "Track settings upstream"]);
    git(&repo, &["push", remote.to_str().unwrap(), "HEAD:refs/heads/blocked"]);
    git(&repo, &["reset", "--hard", base.trim()]);
    git(&repo, &["switch", "topic"]);
    fs::write(repo.join("guide.txt"), "local topic text\n").unwrap();
    git(&repo, &["commit", "-am", "Local guide rewrite"]);
    let topic = git(&repo, &["rev-parse", "HEAD"]);
    git(&repo, &["switch", "main"]);

    let workspace = DesktopWorkspace::open(root.join("state"), None).unwrap();
    let checkout = workspace.register(&repo).unwrap();
    let api = format!("/r/{checkout}/api");
    let review = |name: &str| format!("{api}/network?ref=refs/heads/{name}");
    let apply = |name, op| {
        let route = review(name);
        let plan = json(workspace.request("GET", &route, vec![]));
        workspace.request("POST", &network_review(&format!("{route}&op={op}"), &plan), vec![])
    };

    fs::write(repo.join("draft.txt"), "private draft\n").unwrap();
    let moved = json(apply("even", "switch-update"));
    assert!(moved.contains("\"ok\":true") && moved.contains("\"switched\":true"), "{moved}");
    assert_eq!(git(&repo, &["branch", "--show-current"]).trim(), "even");
    assert_eq!(git(&repo, &["rev-parse", "HEAD"]), upstream);
    assert_eq!(fs::read(repo.join("draft.txt")).unwrap(), b"private draft\n");
    git(&repo, &["restore", "draft.txt"]);
    git(&repo, &["switch", "main"]);

    let diverged = apply("topic", "switch-update");
    assert_ne!(diverged.status, 200);
    assert!(String::from_utf8_lossy(&diverged.body).contains("diverged"));
    assert_eq!(git(&repo, &["rev-parse", "HEAD"]), base);
    assert_eq!(git(&repo, &["branch", "--show-current"]).trim(), "main");

    fs::create_dir_all(repo.join(".git/info")).unwrap();
    fs::write(repo.join(".git/info/exclude"), "ignored.txt\n").unwrap();
    fs::write(repo.join("ignored.txt"), "my settings\n").unwrap();
    let protected = apply("blocked", "switch-rebase");
    assert_ne!(protected.status, 200);
    assert!(String::from_utf8_lossy(&protected.body).contains("ignored.txt"));
    assert_eq!(git(&repo, &["branch", "--show-current"]).trim(), "main");
    let stopped = json(apply("blocked", "switch-update"));
    assert!(stopped.contains("\"ok\":false") && stopped.contains("\"switched\":true"), "{stopped}");
    assert_eq!(git(&repo, &["branch", "--show-current"]).trim(), "blocked");
    assert_eq!(git(&repo, &["rev-parse", "HEAD"]), base);
    assert_eq!(fs::read(repo.join("ignored.txt")).unwrap(), b"my settings\n");
    git(&repo, &["switch", "main"]);

    let paused = json(apply("topic", "switch-rebase"));
    assert!(paused.contains("\"paused\":true") && paused.contains("\"switched\":true"), "{paused}");
    let action = format!("{api}/action");
    let status = json(workspace.request("GET", &format!("{action}?op=state&scope=operation"), vec![]));
    assert!(status.contains("\"rebasing\":\"topic\"") && status.contains("\"conflicts\":[\"guide.txt\"]"));
    let progress = format!("{api}/network-progress");
    assert!(json(workspace.request("GET", &progress, vec![])).contains("\"state\":\"paused\""));
    let abort = format!("{action}?op=recover&decision=abort&token={}", object_id(&status, "token"));
    json(workspace.request("POST", &abort, vec![]));
    assert_eq!(json(workspace.request("GET", &progress, vec![])), "null");
    assert_eq!(git(&repo, &["branch", "--show-current"]).trim(), "topic");
    assert_eq!(git(&repo, &["rev-parse", "HEAD"]), topic);
    assert_eq!(fs::read(repo.join("ignored.txt")).unwrap(), b"my settings\n");
}

#[test]
fn desktop_force_push_with_lease_protects_default_branch_and_stale_tips() {
    let scratch = Scratch::new();
    let remote = scratch.0.join("origin.git");
    fs::create_dir(&remote).unwrap();
    git(&remote, &["init", "--bare", "--initial-branch=main"]);
    let repo = create_checkout(&scratch.0, "lease-push", &["guide.txt"]);
    git(&repo, &["checkout", "--", "guide.txt"]);
    git(&repo, &["remote", "add", "origin", remote.to_str().unwrap()]);
    git(&repo, &["push", "-u", "origin", "main"]);

    // Create a pushed feature branch and then rewrite it locally so it diverges.
    git(&repo, &["switch", "-c", "topic"]);
    fs::write(repo.join("guide.txt"), "first topic commit\n").unwrap();
    git(&repo, &["commit", "-am", "Original topic"]);
    git(&repo, &["push", "-u", "origin", "topic"]);
    let pushed_topic = git(&repo, &["rev-parse", "HEAD"]).trim().to_owned();

    fs::write(repo.join("guide.txt"), "amended topic commit\n").unwrap();
    git(&repo, &["commit", "--amend", "-am", "Amended topic"]);
    let amended_topic = git(&repo, &["rev-parse", "HEAD"]).trim().to_owned();
    assert_ne!(pushed_topic, amended_topic);

    let workspace = DesktopWorkspace::open(scratch.0.join("state"), None).unwrap();
    let id = workspace.register(&repo).unwrap();
    let api = format!("/r/{id}/api/network");
    let review_branch = |name: &str| {
        json(workspace.request("GET", &format!("{api}?ref=refs%2Fheads%2F{name}&counts=1"), vec![]))
    };

    // Normal push on diverged topic is rejected; review advertises push-lease and upstreamOid.
    let topic_review = review_branch("topic");
    assert!(topic_review.contains("\"push-lease\":true"), "{topic_review}");
    assert!(topic_review.contains(&format!("\"upstreamOid\":\"{pushed_topic}\"")), "{topic_review}");
    let normal_push = network_review(&format!("{api}?ref=refs%2Fheads%2Ftopic&op=push"), &topic_review);
    let rejected = workspace.request("POST", &normal_push, vec![]);
    assert_ne!(rejected.status, 200);
    assert!(String::from_utf8_lossy(&rejected.body).contains("commits that are missing locally"));

    // Simulate another collaborator pushing to origin/topic so the lease is stale.
    let tree = git(&remote, &["rev-parse", &format!("{pushed_topic}^{{tree}}")]);
    let collaborator = git(&remote, &[
        "-c", "user.name=Test", "-c", "user.email=test@example.com",
        "commit-tree", tree.trim(), "-p", &pushed_topic, "-m", "Collaborator update",
    ]);
    git(&remote, &["update-ref", "refs/heads/topic", collaborator.trim()]);
    let stale_push = workspace.request("POST", &format!("{normal_push}&expectedUpstream={pushed_topic}"), vec![]);
    assert_ne!(stale_push.status, 200);
    assert!(String::from_utf8_lossy(&stale_push.body).contains("differs from the reviewed tip"));
    assert_eq!(git(&remote, &["rev-parse", "topic"]), collaborator);
    let stale_lease = format!(
        "{}&expectedUpstream={pushed_topic}",
        network_review(&format!("{api}?ref=refs%2Fheads%2Ftopic&op=push-lease"), &topic_review)
    );
    let stale_res = workspace.request("POST", &stale_lease, vec![]);
    assert_ne!(stale_res.status, 200);
    assert!(String::from_utf8_lossy(&stale_res.body).contains("remote branch moved"));
    assert_eq!(git(&remote, &["rev-parse", "refs/heads/topic"]).trim(), collaborator.trim());

    // Restore remote topic to the reviewed tip; lease push now succeeds.
    git(&remote, &["update-ref", "refs/heads/topic", &pushed_topic]);
    assert_eq!(json(workspace.request("POST", &stale_lease, vec![])), "{\"ok\":true}");
    assert_eq!(git(&remote, &["rev-parse", "refs/heads/topic"]).trim(), amended_topic);

    // The remote's default branch (main) must never be force-pushed here.
    git(&repo, &["switch", "main"]);
    let pushed_main = git(&repo, &["rev-parse", "HEAD"]).trim().to_owned();
    git(&repo, &["commit", "--amend", "--allow-empty", "-m", "Rewritten main"]);
    let main_review = review_branch("main");
    let main_lease = format!(
        "{}&expectedUpstream={pushed_main}",
        network_review(&format!("{api}?ref=refs%2Fheads%2Fmain&op=push-lease"), &main_review)
    );
    let blocked_main = workspace.request("POST", &main_lease, vec![]);
    assert_ne!(blocked_main.status, 200);
    assert!(String::from_utf8_lossy(&blocked_main.body).contains("default branch cannot be force-pushed"));
    assert_eq!(git(&remote, &["rev-parse", "refs/heads/main"]).trim(), pushed_main);
}

#[test]
fn desktop_discards_single_hunk_preserving_other_hunks_and_index() {
    let scratch = Scratch::new();
    let repo = create_checkout(&scratch.0, "discard-hunk", &["notes.txt"]);
    let base: String = (1..=15).map(|i| format!("line {i}\n")).collect();
    fs::write(repo.join("notes.txt"), &base).unwrap();
    git(&repo, &["commit", "-am", "Baseline"]);

    // Edit both top and bottom so Git produces two distinct hunks.
    let edited = base
        .replace("line 1\n", "line 1 staged-and-edited\n")
        .replace("line 15\n", "line 15 keep-me\n");
    fs::write(repo.join("notes.txt"), &edited).unwrap();
    let workspace = DesktopWorkspace::open(scratch.0.join("state"), None).unwrap();
    let id = workspace.register(&repo).unwrap();
    let api = format!("/r/{id}/api");
    let state = json(workspace.request("GET", &format!("{api}/status"), vec![]));
    let patch = json(workspace.request("GET", &format!("{api}/patch?file=notes.txt&area=unstaged&mode=snapshot&patchPage=0"), vec![]));
    let snapshot = patch.split_once("\"token\":\"").unwrap().1.split('"').next().unwrap().replace(':', "%3A");
    let route = format!(
        "{api}/discard-hunk?file=notes.txt&hunk=0&tree={}&head={}&currentRef=refs%2Fheads%2Fmain&snapshot={snapshot}",
        object_id(&state, "tree"), object_id(&state, "head")
    );
    let reviewed = json(workspace.request("GET", &route, vec![]));
    assert!(reviewed.contains("\"staged\":false") && reviewed.contains("\"header\":\"@@ "), "{reviewed}");
    let token = reviewed.split_once("\"token\":\"").unwrap().1.split('"').next().unwrap();
    assert_eq!(json(workspace.request("POST", &format!("{route}&token={token}"), vec![])), "{\"ok\":true}");

    let after = fs::read_to_string(repo.join("notes.txt")).unwrap();
    assert!(after.starts_with("line 1\n"), "{after}");
    assert!(after.ends_with("line 15 keep-me\n"), "{after}");
    assert_eq!(git(&repo, &["write-tree"]).trim(), object_id(&state, "tree"));
}

#[test]
fn desktop_deletes_reviewed_untracked_files_and_rejects_tracked_or_stale() {
    let scratch = Scratch::new();
    let repo = create_checkout(&scratch.0, "delete-untracked", &["tracked.txt"]);
    fs::write(repo.join("scratch-a.txt"), "alpha\n").unwrap();
    fs::write(repo.join("scratch-b.txt"), "beta\n").unwrap();
    let workspace = DesktopWorkspace::open(scratch.0.join("state"), None).unwrap();
    let id = workspace.register(&repo).unwrap();
    let api = format!("/r/{id}/api");
    let state = json(workspace.request("GET", &format!("{api}/status"), vec![]));
    let base = format!(
        "{api}/delete-untracked?tree={}&head={}&currentRef=refs%2Fheads%2Fmain",
        object_id(&state, "tree"), object_id(&state, "head")
    );

    // Tracked files must be rejected.
    assert_ne!(workspace.request("GET", &format!("{base}&file=tracked.txt"), vec![]).status, 200);

    // Single-file review rejects deletion if file content changes before apply.
    let single_url = format!("{base}&file=scratch-a.txt");
    let reviewed = json(workspace.request("GET", &single_url, vec![]));
    assert!(reviewed.contains("\"path\":\"scratch-a.txt\"") && reviewed.contains("\"bytes\":6"), "{reviewed}");
    let stale_token = reviewed.split_once("\"token\":\"").unwrap().1.split('"').next().unwrap();
    fs::write(repo.join("scratch-a.txt"), "modified after review\n").unwrap();
    assert_ne!(workspace.request("POST", &format!("{single_url}&token={stale_token}"), vec![]).status, 200);
    assert!(repo.join("scratch-a.txt").exists());

    // Batch review + apply deletes both untracked files and leaves tracked file intact.
    let selection = b"scratch-a.txt\0scratch-b.txt".to_vec();
    let batch = json(workspace.request("POST", &format!("{base}&mode=review"), selection.clone()));
    let batch_token = batch.split_once("\"token\":\"").unwrap().1.split('"').next().unwrap();
    assert_eq!(
        json(workspace.request("POST", &format!("{base}&mode=apply&token={batch_token}"), selection)),
        "{\"ok\":true}"
    );
    assert!(!repo.join("scratch-a.txt").exists());
    assert!(!repo.join("scratch-b.txt").exists());
    assert_eq!(fs::read_to_string(repo.join("tracked.txt")).unwrap(), "edited contents\n");
}

#[test]
fn desktop_pull_merge_integrates_diverged_upstream_and_pauses_on_conflict() {
    let scratch = Scratch::new();
    let remote = scratch.0.join("origin.git");
    fs::create_dir(&remote).unwrap();
    git(&remote, &["init", "--bare", "--initial-branch=main"]);
    let repo = create_checkout(&scratch.0, "pull-merge", &["shared.txt"]);
    git(&repo, &["checkout", "--", "shared.txt"]);
    git(&repo, &["remote", "add", "origin", remote.to_str().unwrap()]);
    git(&repo, &["push", "-u", "origin", "main"]);

    // Create a clean diverged commit on remote (different file) and local commit.
    let other = scratch.0.join("other");
    git(&scratch.0, &["clone", remote.to_str().unwrap(), other.to_str().unwrap()]);
    fs::write(other.join("remote-only.txt"), "from remote\n").unwrap();
    git(&other, &["add", "--", "remote-only.txt"]);
    git(&other, &["-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-m", "Remote commit"]);
    git(&other, &["push", "origin", "main"]);

    fs::write(repo.join("local-only.txt"), "from local\n").unwrap();
    git(&repo, &["add", "--", "local-only.txt"]);
    git(&repo, &["commit", "-m", "Local commit"]);

    let workspace = DesktopWorkspace::open(scratch.0.join("state"), None).unwrap();
    let id = workspace.register(&repo).unwrap();
    let api = format!("/r/{id}/api/network");
    let review = json(workspace.request("GET", &format!("{api}?ref=refs%2Fheads%2Fmain&counts=1"), vec![]));
    assert!(review.contains("\"pull-merge\":true"), "{review}");
    let merge_url = network_review(&format!("{api}?ref=refs%2Fheads%2Fmain&op=pull-merge"), &review);
    let original = git(&repo, &["rev-parse", "HEAD"]);
    let changed = json(workspace.request("POST", &format!("{merge_url}&reviewedUpstream={}", object_id(&review, "upstreamOid")), vec![]));
    assert!(changed.contains(r#""reviewedUpstreamChanged":true"#), "{changed}");
    assert_eq!(git(&repo, &["rev-parse", "HEAD"]), original);
    assert!(!repo.join("remote-only.txt").exists());
    let tip = git(&repo, &["rev-parse", "origin/main"]);
    let merged = json(workspace.request("POST", &format!("{merge_url}&reviewedUpstream={}", tip.trim()), vec![]));
    assert!(merged.contains("\"ok\":true") && merged.contains("\"paused\":false"), "{merged}");
    assert!(repo.join("remote-only.txt").exists() && repo.join("local-only.txt").exists());
    git(&repo, &["push", "origin", "main"]);

    // Now create a conflicting diverged edit on shared.txt and verify pull-merge pauses for conflict recovery.
    git(&other, &["pull", "origin", "main"]);
    fs::write(other.join("shared.txt"), "remote conflict side\n").unwrap();
    git(&other, &["-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-am", "Remote conflict"]);
    git(&other, &["push", "origin", "main"]);

    fs::write(repo.join("shared.txt"), "local conflict side\n").unwrap();
    git(&repo, &["commit", "-am", "Local conflict"]);
    let review2 = json(workspace.request("GET", &format!("{api}?ref=refs%2Fheads%2Fmain&counts=1"), vec![]));
    let merge_conflict = network_review(&format!("{api}?ref=refs%2Fheads%2Fmain&op=pull-merge"), &review2);
    let paused = json(workspace.request("POST", &merge_conflict, vec![]));
    assert!(paused.contains("\"ok\":true") && paused.contains("\"paused\":true"), "{paused}");
    let op_state = json(workspace.request("GET", &format!("/r/{id}/api/action?op=state&scope=operation"), vec![]));
    assert!(op_state.contains("\"operation\":\"merge\"") && op_state.contains("\"conflicts\":[\"shared.txt\"]"), "{op_state}");
}

#[test]
fn displayed_patch_guards_batch_staging_and_undo_revision() {
    let Some(root) = isolated_fixture("displayed_patch_guards_batch_staging_and_undo_revision") else { return };
    let repo = create_checkout(&root, "preview", &["one", "two"]);
    let workspace = DesktopWorkspace::open(root.join("state/repositories"), None).unwrap();
    let id = workspace.register(&repo).unwrap();
    let api = format!("/r/{id}/api");
    let state = json(workspace.request("GET", &format!("{api}/status"), vec![]));
    let preview = || {
        let patch = json(workspace.request("GET", &format!("{api}/patch?file=one&area=unstaged&mode=snapshot"), vec![]));
        patch.split_once("\"token\":\"").unwrap().1.split('"').next().unwrap().replace(':', "%3A")
    };
    let stage = |token: &str| workspace.request("POST",
        &format!("{api}/index?op=stage-batch&file=one&snapshot={token}&tree={}&head={}&currentRef=refs%2Fheads%2Fmain&returnTree=1",
            object_id(&state, "tree"), object_id(&state, "head")), b"one\0two".to_vec());
    let old = preview();
    fs::write(repo.join("one"), "outside edit\n").unwrap();
    assert_ne!(stage(&old).status, 200);
    assert!(git(&repo, &["diff", "--cached", "--name-only"]).is_empty());
    let staged = json(stage(&preview()));
    assert_eq!(object_id(&staged, "tree"), git(&repo, &["write-tree"]).trim());
    let undo = format!("{api}/index?op=unstage-batch&tree={}&head={}&currentRef=refs%2Fheads%2Fmain",
        object_id(&staged, "tree"), object_id(&state, "head"));
    fs::write(repo.join("one"), "another edit\n").unwrap();
    git(&repo, &["add", "one"]);
    assert_ne!(workspace.request("POST", &undo, b"one\0two".to_vec()).status, 200);
    assert_eq!(git(&repo, &["show", ":one"]), "another edit\n");
}

#[test]
fn branch_summary_includes_tracking_and_reachability() {
    let Some(root) = isolated_fixture("branch_summary_includes_tracking_and_reachability") else { return };
    let repo = create_checkout(&root, "branches", &["notes"]);
    git(&repo, &["branch", "base"]);
    git(&repo, &["branch", "--set-upstream-to=base", "main"]);
    git(&repo, &["commit", "--allow-empty", "-m", "advance main"]);
    let workspace = DesktopWorkspace::open(root.join("state/repositories"), None).unwrap();
    let id = workspace.register(&repo).unwrap();
    let result = json(workspace.request("GET", &format!("/r/{id}/api/branches?summary=1"), vec![]));
    assert!(result.contains("\"ahead\":1,\"behind\":0"), "{result}");
    assert!(result.contains("\"merged\":true"), "{result}");
    assert!(result.contains("refs/heads/base"), "{result}");
}

#[test]
fn desktop_compares_two_arbitrary_commits_in_a_diff_tab() {
    let scratch = Scratch::new();
    let repo = create_checkout(&scratch.0, "comparison tab", &["guide.txt"]);
    git(&repo, &["restore", "."]);
    let first = git(&repo, &["rev-parse", "HEAD"]).trim().to_owned();
    for (file, message) in [("one.txt", "Add one"), ("two.txt", "Add two")] {
        fs::write(repo.join(file), "new\n").unwrap();
        git(&repo, &["add", "-A"]);
        git(&repo, &["commit", "-m", message]);
    }
    let tip = git(&repo, &["rev-parse", "HEAD"]).trim().to_owned();
    let workspace = DesktopWorkspace::open(scratch.0.join("state"), None).unwrap();
    let id = workspace.register(&repo).unwrap();

    let files = json(workspace.request("GET", &format!("/r/{id}/api/files?id={tip}&base={first}&filePage=0"), vec![]));
    assert!(files.contains("one.txt") && files.contains("two.txt"), "{files}");
    let patch = json(workspace.request("GET", &format!("/r/{id}/api/diff?id={tip}&base={first}&file=one.txt&patchPage=0"), vec![]));
    assert!(patch.contains("+new"), "{patch}");

    let rejected = |query: &str| {
        let response = workspace.request("GET", &format!("/r/{id}/api/files?id={tip}&{query}&filePage=0"), vec![]);
        assert_ne!(response.status, 200);
        String::from_utf8(response.body).unwrap()
    };
    assert!(rejected(&format!("parent={first}")).contains("actual parent"), "A merge-parent selection still rejects non-parents");
    assert!(rejected("base=HEAD").contains("full commit IDs"));
}
