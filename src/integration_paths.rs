//! Paths a three-way integration can write, including Git's inferred directory moves.
use super::*;

#[derive(Default)]
struct Changes<'a> {
    moves: HashMap<&'a str, HashSet<&'a str>>,
    additions: HashSet<&'a str>,
}

impl<'a> Changes<'a> {
    fn record_move(&mut self, mut from: &'a str, mut to: &'a str) {
        while let Some((left, _)) = from.rsplit_once('/') {
            let right = to.rsplit_once('/').map_or("", |(dir, _)| dir);
            if left == right { break; }
            self.moves.entry(left).or_default().insert(right);
            // old/sub/a -> new/sub/a can also move old/b -> new/b.
            if left.rsplit('/').next() != right.rsplit('/').next() { break; }
            (from, to) = (left, right);
        }
    }

    fn read(listing: &'a str, mut paths: Option<&mut String>, reversible: bool) -> Result<Self> {
        let mut changes = Self::default();
        for file in compare::files_in_text(listing) {
            let file = file?;
            if let Some(ref mut paths) = paths {
                for path in file.old_path.into_iter().chain([file.path]) {
                    paths.push_str(path);
                    paths.push('\0');
                }
            }
            if file.path.contains('/') && (file.status == "A" || file.old_path.is_some()) {
                changes.additions.insert(file.path);
            }
            if let Some(old) = file.old_path {
                changes.record_move(old, file.path);
                // Dropping or reordering a move can replay later additions
                // into the original directory instead of the new one.
                if reversible { changes.record_move(file.path, old); }
            }
        }
        Ok(changes)
    }
}

// --format=%x00 with -z separates commits with empty fields. Neither a
// status nor a path can be empty. Newlines within paths stay untouched.
fn steps(listing: &str) -> impl Iterator<Item = &str> {
    listing.split("\0\0").map(|part| part.trim_start_matches(['\0', '\n'])).filter(|part| !part.is_empty())
}

// Candidates survive each step because a directory move can split or be
// skipped. Look up only paths under the moved prefix, including destinations
// inferred in earlier commits. Never feed a move back into its own step.
#[derive(Default)]
struct Candidates {
    paths: std::collections::BTreeSet<String>,
    bytes: usize,
}

impl Candidates {
    fn include(&mut self, changes: &Changes) {
        self.paths.extend(changes.additions.iter().map(|path| path.to_string()));
    }

    fn project(&mut self, changes: &Changes, paths: &mut String) -> Result<()> {
        let mut next = HashSet::new();
        for (from, dirs) in &changes.moves {
            let prefix = format!("{from}/");
            for path in self.paths.range(prefix.clone()..).take_while(|p| p.starts_with(&prefix)) {
                let rest = &path[prefix.len()..];
                for dir in dirs {
                    let dest = if dir.is_empty() { rest.to_owned() } else { format!("{dir}/{rest}") };
                    if self.paths.contains(&dest) || next.contains(&dest) { continue; }
                    // Repeated splits can expand exponentially. Fail before writing
                    // instead of truncating the list of possible destinations.
                    self.bytes += dest.len() + 1;
                    if self.bytes > 16 * 1024 * 1024 {
                        return Err("Too many possible directory moves to check safely. Review a smaller series or use Git.".into());
                    }
                    paths.push_str(&dest);
                    paths.push('\0');
                    next.insert(dest);
                }
            }
        }
        self.paths.extend(next);
        Ok(())
    }
}

fn directory_renames(repo: &Path) -> bool {
    // Git's default "conflict" still writes the suggested destination.
    !run(repo, &["config", "--bool", "--get", "merge.directoryRenames"])
        .is_ok_and(|value| value.trim() == "false")
}

// An addition under old/ can land under new/ even in a conflict. Neither
// tree need contain new/file before the merge. Include each candidate
// destination when a directory has split, leaving Git's rename rules alone.
fn destinations(repo: &Path, changes: &str, series: bool, context: impl FnOnce() -> Result<String>) -> Result<String> {
    let mut paths = String::new();
    let incoming = steps(changes).map(|step| Changes::read(step, Some(&mut paths), false))
        .collect::<Result<Vec<_>>>()?;
    if incoming.iter().all(|change| change.moves.is_empty() && change.additions.is_empty()) { return Ok(paths); }
    let context = context()?;
    let current = Changes::read(&context, None, false)?;
    let incoming_moves = incoming.iter().any(|change| !change.moves.is_empty());
    if current.moves.is_empty() && !incoming_moves { return Ok(paths); }
    if !directory_renames(repo) { return Ok(paths); }
    let mut candidates = Candidates::default();
    if !current.moves.is_empty() || series {
        for change in &incoming { candidates.include(change); }
        candidates.project(&current, &mut paths)?;
    }
    // A single merge projects only across sides. During replay, a file
    // added by one patch can move again in a later patch.
    if incoming_moves {
        if !series { candidates = Candidates::default(); }
        candidates.include(&current);
        for change in &incoming { candidates.project(change, &mut paths)?; }
    }
    Ok(paths)
}

// Git normally checks more inexact rename candidates in a merge than in
// a diff (7000 vs 1000). Use the merge budget on every preflight scan.
// A higher configured merge limit or ort pruning irrelevant candidates
// can still find moves diff misses. Git only reports truncation on stderr.
fn scan(repo: &Path, args: &[&str], input: Option<&[u8]>) -> Result<String> {
    let mut command = cmd(repo);
    command.env("LC_ALL", "C").args(["-c", "diff.renameLimit=7000"]).args(args);
    let output = match input {
        Some(data) => output_with_input(&mut command, data)?,
        None => command.output().map_err(|e| e.to_string())?,
    };
    let skipped = String::from_utf8_lossy(&output.stderr).lines().any(|line|
        line.contains("rename detection was skipped") || line.contains("diff.renameLimit"));
    let listing = checked(output)?;
    if skipped && directory_renames(repo) {
        // Missing a rename between two root-level files cannot move a directory.
        // Rewrites can replay a move backwards, so check both ends.
        for file in steps(&listing).flat_map(compare::files_in_text) {
            let file = file?;
            if matches!(file.status, "A" | "D") && file.path.contains('/') {
                return Err("Too many changed files to check directory moves safely. Review a smaller change or use Git.".into());
            }
        }
    }
    Ok(listing)
}

fn diff(repo: &Path, from: &str, to: &str) -> Result<String> {
    scan(repo, &["diff", "--no-ext-diff", "--no-textconv", "--name-status", "--find-renames", "-z", from, to, "--"], None)
}

pub(super) fn patch(repo: &Path, base: &str, incoming: &str) -> Result<String> {
    let changes = diff(repo, base, incoming)?;
    destinations(repo, &changes, false, || diff(repo, base, "HEAD"))
}

pub(super) fn common_bases(repo: &Path, branch: &str, incoming: &str) -> Result<String> {
    let out = cmd(repo).args(["merge-base", "--all", branch, incoming]).output().map_err(|e| e.to_string())?;
    if out.status.code() == Some(1) { return Ok(String::new()); }
    checked(out)
}

pub(super) fn merge(repo: &Path, branch: &str, incoming: &str) -> Result<String> {
    let bases = common_bases(repo, branch, incoming)?;
    // No three-way integration for unrelated or fast-forward tips.
    if bases.is_empty() || bases.trim() == branch || bases.trim() == incoming {
        return run(repo, &["diff", "--no-renames", "--name-only", "-z", branch, incoming, "--"]);
    }
    let mut paths = String::new();
    for base in bases.lines() {
        paths.push_str(&destinations(repo, &diff(repo, base, incoming)?, false, || diff(repo, base, branch))?);
    }
    Ok(paths)
}

fn history(repo: &Path, span: &str) -> Result<String> {
    scan(repo, &["log", "--no-show-signature", "--format=%x00", "--name-status", "--find-renames", "--root", "-m", "--reverse", "--topo-order", "-z", span, "--"], None)
}

pub(super) fn rewrite(repo: &Path, span: &str) -> Result<String> {
    let listing = history(repo, span)?;
    let mut paths = String::new();
    let mut changes = Changes::default();
    let mut moves = 0;
    for step in steps(&listing) {
        let change = Changes::read(step, Some(&mut paths), true)?;
        if !change.moves.is_empty() { moves += 1; }
        changes.additions.extend(change.additions);
        for (from, dirs) in change.moves { changes.moves.entry(from).or_default().extend(dirs); }
    }
    if moves > 0 && directory_renames(repo) {
        let mut candidates = Candidates::default();
        candidates.include(&changes);
        // A rewrite can reorder or drop any move. Follow either direction,
        // at most once per replayed commit even for cycles that grow a path.
        for _ in 0..moves {
            let before = paths.len();
            candidates.project(&changes, &mut paths)?;
            if paths.len() == before { break; }
        }
    }
    Ok(paths)
}

pub(super) fn rebase(repo: &Path, branch: &str, onto: &str) -> Result<String> {
    let changes = history(repo, &format!("{onto}..{branch}"))?;
    destinations(repo, &changes, true, || {
        let mut context = String::new();
        for base in common_bases(repo, branch, onto)?.lines() {
            if base != onto { context.push_str(&diff(repo, base, onto)?); }
        }
        Ok(context)
    })
}

// Keep even full SHA-256 arguments within Windows' command-line limit, but
// evaluate the whole series together so a move can cross a batch boundary.
fn series_log(repo: &Path, commits: &[&str], options: &[&str]) -> Result<String> {
    let mut listing = String::new();
    for batch in commits.chunks(256) {
        let mut args = vec!["log", "--no-walk=unsorted", "--no-show-signature"];
        args.extend_from_slice(options);
        args.extend_from_slice(batch);
        args.push("--");
        listing.push_str(&scan(repo, &args, None)?);
    }
    Ok(listing)
}

pub(super) fn series(repo: &Path, commits: &[&str], revert: bool) -> Result<String> {
    if commits.is_empty() { return Ok(String::new()); }
    let mut options = vec!["--format=%x00", "--name-status", "--find-renames", "--root", "-m", "-z"];
    if revert { options.push("-R"); }
    let listing = series_log(repo, commits, &options)?;
    destinations(repo, &listing, true, || series_context(repo, commits, revert))
}

// A series can have gaps. Compare HEAD with the base of each contiguous
// run, batching comparisons rather than spawning Git for every commit.
fn series_context(repo: &Path, commits: &[&str], revert: bool) -> Result<String> {
    let graph = series_log(repo, commits, &["--format=%H %P", "-s"])?;
    let (mut tips, mut parents) = (HashSet::new(), HashSet::new());
    for row in graph.lines() {
        let mut ids = row.split_whitespace();
        tips.insert(ids.next().ok_or("Missing commit ID.")?);
        parents.extend(ids);
    }
    let roots = if revert { tips.difference(&parents) } else { parents.difference(&tips) };
    let head = actions::head(repo)?;
    // Recovery can commit a staged directory move before the next pick.
    let mut context = scan(repo, &["diff", "--cached", "--name-status", "--find-renames", "-z", "--"], None)?;
    // Keep the input below 4 KiB even for pairs of SHA-256 IDs. output_with_input
    // writes it in full before reading the potentially large diff output.
    for chunk in roots.filter(|base| **base != head).collect::<Vec<_>>().chunks(30) {
        let input = chunk.iter().map(|base| format!("{head} {base}\n")).collect::<String>();
        context.push_str(&scan(repo, &["diff-tree", "--stdin", "-r", "--no-commit-id",
            "--name-status", "--find-renames", "-z"], Some(input.as_bytes()))?);
    }
    Ok(context)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn incomplete_inexact_rename_scans_only_block_possible_directory_moves() {
        let fixture = rewrite::PreviewDir::create().unwrap();
        let repo = &fixture.0;
        run(repo, &["init", "-b", "main"]).unwrap();
        run(repo, &["config", "merge.directoryRenames", "true"]).unwrap();
        let files = [("first", "one"), ("second", "two")];
        for (from, _) in files {
            fs::write(repo.join(from), format!("{from}\n").repeat(50)).unwrap();
        }
        run(repo, &["add", "."]).unwrap();
        let base = run(repo, &["write-tree"]).unwrap();
        for (from, to) in files {
            run(repo, &["mv", from, to]).unwrap();
            fs::write(repo.join(to), format!("{from}\n").repeat(50) + "updated\n").unwrap();
        }
        run(repo, &["add", "."]).unwrap();
        let limited = || scan(repo, &["diff", "--cached", "--name-status", "--find-renames", "-l1", "-z", base.trim(), "--"], None);
        assert!(limited().unwrap().contains("A\0one\0"));
        fs::create_dir(repo.join("nested")).unwrap();
        run(repo, &["mv", "one", "two", "nested/"]).unwrap();
        assert!(limited().unwrap_err().contains("directory moves"));
        run(repo, &["config", "merge.directoryRenames", "false"]).unwrap();
        assert!(limited().unwrap().contains("A\0nested/one\0"));
    }

    #[test]
    fn replay_follows_nested_moves_in_order_and_bounds_growing_cycles() {
        let mut candidates = Candidates::default();
        candidates.include(&Changes::read("A\0a/sub/line\nbreak\0A\0another/local\0", None, false).unwrap());
        let mut paths = String::new();
        // b/ -> a/x/ precedes a/ -> b/y/. Only the later return to
        // a/ can move the new path. Each move applies at most once.
        let log = concat!(
            "\0\0\nR100\0b/f\0a/x/f\0",
            "\0\0\nR100\0a/f\0b/y/f\0",
            "\0\0", // empty commit
            "\0\0\nR100\0b/f\0a/z/f\0",
        );
        for step in steps(log) {
            candidates.project(&Changes::read(step, None, false).unwrap(), &mut paths).unwrap();
        }
        assert_eq!(paths, "b/y/sub/line\nbreak\0a/z/y/sub/line\nbreak\0");
    }

    #[test]
    fn pending_moves_cross_git_argument_batches() {
        let fixture = rewrite::PreviewDir::create().unwrap();
        let repo = &fixture.0;
        run(repo, &["init", "-b", "main"]).unwrap();
        run(repo, &["config", "merge.directoryRenames", "true"]).unwrap();
        let mut input = String::new();
        for i in 0..=257 {
            let branch = if i == 0 { "main" } else { "topic" };
            input.push_str(&format!("commit refs/heads/{branch}\ncommitter Test <test@example.test> 1234567890 +0000\ndata 1\nx\n"));
            match i {
                0 => input.push_str("M 100644 inline old/tracked\ndata 1\nt\n"),
                1 => input.push_str("from refs/heads/main\nM 100644 inline old/local\ndata 1\nu\n"),
                256 => input.push_str("R old/tracked middle/tracked\n"),
                257 => input.push_str("R middle/tracked new/tracked\n"),
                _ => (),
            }
            input.push('\n');
        }
        with_input(repo, &["fast-import", "--quiet"], input.as_bytes()).unwrap();
        let ids = run(repo, &["rev-list", "--reverse", "main..topic"]).unwrap();
        let commits = ids.lines().collect::<Vec<_>>();
        assert_eq!(commits.len(), 257);
        let paths = series(repo, &commits, false).unwrap();
        assert!(paths.split_terminator('\0').any(|path| path == "new/local"));
    }
}
