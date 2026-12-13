use super::*;
use std::{
    collections::{HashSet, VecDeque},
    sync::{atomic::{AtomicU64, Ordering}, Weak},
    time::{Instant, SystemTime, UNIX_EPOCH},
};

const STATE_HEADER: &str = "branchwork-workspace-v1\0";
const SCAN_DEPTH: usize = 5;
const SCAN_LIMIT: usize = 512;
const SCAN_ENTRIES: usize = 4096;
const SCAN_RESULTS: usize = 100;
static NEXT_TEMP: AtomicU64 = AtomicU64::new(0);

pub(super) struct Checkout {
    pub(super) root: PathBuf,
    id: String,
    checking: Mutex<()>,
    last_summary: Mutex<Option<CheckedSummary>>,
}

impl Checkout {
    fn new(root: PathBuf) -> Self {
        // Stable FNV-1a over the canonical UTF-8 path. Registration rejects collisions.
        let mut hash = 0xcbf29ce484222325_u64;
        for byte in root.as_os_str().as_encoded_bytes() {
            hash = (hash ^ u64::from(*byte)).wrapping_mul(0x100000001b3);
        }
        Self {
            root, id:format!("repo-{hash:016x}"), checking:Mutex::new(()), last_summary:Mutex::new(None)
        }
    }

    fn last_summary(&self) -> Option<CheckedSummary> {
        self.last_summary.lock().ok()?.clone()
    }

    fn check_summary(&self) -> CheckedSummary {
        let started = Instant::now();
        let _check = self.checking.lock().unwrap_or_else(|error| error.into_inner());
        if let Some(prior) = self.last_summary().filter(|prior| prior.completed >= started) {
            return prior;
        }
        let snapshot = CheckedSummary {
            summary:Summary::read(self), completed:Instant::now(),
            checked_at:SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_millis(),
        };
        if let Ok(mut last) = self.last_summary.lock() { *last = Some(snapshot.clone()); }
        snapshot
    }
}

struct Registry {
    saved: Vec<Arc<Checkout>>,
    checkouts: HashMap<PathBuf, Weak<Checkout>>,
}

impl Registry {
    fn checkout(&mut self, root: PathBuf) -> Result<Arc<Checkout>> {
        self.checkouts.retain(|_, checkout| checkout.strong_count() > 0);
        if let Some(checkout) = self.checkouts.get(&root).and_then(Weak::upgrade) {
            return Ok(checkout);
        }
        let checkout = Arc::new(Checkout::new(root));
        if self.checkouts.values().filter_map(Weak::upgrade).any(|old| old.id == checkout.id) {
            return Err("This checkout has the same workspace ID as another checkout.".into());
        }
        self.checkouts.insert(checkout.root.clone(), Arc::downgrade(&checkout));
        Ok(checkout)
    }
}

pub(super) struct Workspace {
    file: Option<PathBuf>,
    startup: Option<Arc<Checkout>>,
    allowed_root: Option<PathBuf>,
    can_manage: bool,
    registry: Mutex<Registry>,
    mutation_locks: Mutex<HashMap<PathBuf, Weak<Mutex<()>>>>,
    pub(super) history_cache: Mutex<history::Cache>,
    pub(super) history_jobs: read_jobs::Jobs,
    pub(super) file_list_jobs: read_jobs::Jobs,
}

impl Workspace {
    pub(super) fn open(
        file: Option<PathBuf>,
        startup: Option<PathBuf>,
        allowed_root: Option<PathBuf>,
        can_manage: bool,
    ) -> Result<Self> {
        let allowed_root = allowed_root.map(|root| directory(&root)).transpose()?;
        let mut registry = Registry { saved: Vec::new(), checkouts: HashMap::new() };
        let startup = startup.map(|root| registry.checkout(root)).transpose()?;
        let stored = file.as_deref().map(read_state).transpose()?.flatten();
        if let Some(paths) = stored {
            for path in paths {
                let checkout = registry.checkout(path)?;
                if !registry.saved.iter().any(|old| Arc::ptr_eq(old, &checkout)) {
                    registry.saved.push(checkout);
                }
            }
        }
        let seed_startup = startup.as_ref().is_some_and(|checkout| {
            if registry.saved.iter().any(|old| Arc::ptr_eq(old, checkout)) {
                return false;
            }
            registry.saved.push(Arc::clone(checkout));
            true
        });
        let workspace = Self {
            file, startup, allowed_root, can_manage, registry: Mutex::new(registry),
            mutation_locks: Mutex::new(HashMap::new()),
            history_cache: Mutex::new(history::Cache::default()),
            history_jobs: read_jobs::Jobs::new("History request cancelled."),
            file_list_jobs: read_jobs::Jobs::new("Changed-file request cancelled."),
        };
        if seed_startup && workspace.can_manage {
            workspace.persist(&workspace.registry()?.saved)?;
        }
        Ok(workspace)
    }

    fn within_root(&self, path: &Path) -> bool {
        self.allowed_root.as_ref().is_none_or(|root| path.starts_with(root))
    }

    fn visible(&self, checkout: &Checkout) -> bool {
        self.within_root(&checkout.root)
            || self.startup.as_ref().is_some_and(|start| start.root == checkout.root)
    }

    fn registry(&self) -> Result<std::sync::MutexGuard<'_, Registry>> {
        self.registry.lock().map_err(|_| "Workspace lock failed.".into())
    }

    fn saved_checkout(&self, id: &str) -> Result<Arc<Checkout>> {
        self.registry()?.saved.iter()
            .find(|checkout| checkout.id == id && self.visible(checkout)).cloned()
            .ok_or_else(|| "This checkout is no longer in the workspace.".into())
    }

    pub(super) fn get(&self, id: Option<&str>) -> Result<Arc<Checkout>> {
        let checkout = if let Some(id) = id {
            self.saved_checkout(id)?
        } else {
            self.startup.clone().ok_or("Select a checkout in the workspace first.")?
        };
        validate_checkout(&checkout.root)?;
        Ok(checkout)
    }

    pub(super) fn api(&self, request: &Request) -> Result<Response> {
        let data = match request.method.as_str() {
            "GET" if request.query.contains_key("check") => {
                let checkout = self.get(Some(request.get("check")?))?;
                format!("{{\"id\":{}}}", json(&checkout.id))
            }
            "GET" => match request.query.get("summary").map(String::as_str) {
                None | Some("1") => self.list(true, false)?,
                Some("0") => self.list(false, request.query.get("cached").is_some_and(|cached| cached=="1"))?,
                Some(id) => {
                    let checkout = self.saved_checkout(id)?;
                    checkout_row(&checkout, true, false)
                }
            },
            "POST" if !self.can_manage => return Err("Workspace changes are disabled on this server.".into()),
            "POST" => match request.get("op")? {
                "add" => {
                    let path = self.selected_directory(request)?;
                    if let Some(owner) = request.query.get("worktreeOf") {
                        let source = self.get(Some(owner))?;
                        worktrees::reviewed_checkout(&source.root, &path, request)?;
                    }
                    format!("{{\"id\":{}}}", json(&self.add(&path)?))
                }
                "discover" => self.discover(self.selected_directory(request)?)?,
                "remove" => self.remove(request.get("id")?)?,
                "clone" => {
                    let source = std::str::from_utf8(&request.body).map_err(|_| "Enter a UTF-8 Git URL or source path.")?;
                    let path = clone_repo::clone_repository(source, request.get("destination")?, self.allowed_root.as_deref())?;
                    let id = self.add(&path).map_err(|error| format!("Cloned to {}. Add the checkout again to save it. {error}", path.display()))?;
                    format!("{{\"id\":{}}}",json(&id))
                }
                "sample" => {
                    let destination = std::str::from_utf8(&request.body).map_err(|_| "Enter a UTF-8 folder path.")?;
                    let path = worktrees::destination_path(destination, self.allowed_root.as_deref())?;
                    create_sample(&path)?;
                    let id = self.add(&path).map_err(|error| format!("Created a sample at {}. Add the checkout again to save it. {error}", path.display()))?;
                    format!("{{\"id\":{}}}", json(&id))
                }
                _ => return Err("Unknown workspace operation.".into()),
            },
            _ => return Err("Unsupported workspace request.".into()),
        };
        Ok(answer(JSON, data))
    }

    pub(super) fn worktree_request(&self, checkout: &Checkout, request: &Request) -> Result<Response> {
        let allowed_root = self.allowed_root.as_deref();
        let data = match request.method.as_str() {
            "GET" => worktrees::list(&checkout.root, allowed_root)?,
            "POST" if self.can_manage => {
                let lock = self.mutation_lock(&checkout.root)?;
                let _guard = lock.lock().map_err(|_| "Repository lock failed.")?;
                actions::require_idle(&checkout.root)?;
                let target = worktrees::mutate(&checkout.root, request, allowed_root)?;
                let warning = if request.get("op")? == "remove" {
                    self.forget_removed_worktree(&target).err()
                } else { None };
                format!("{{\"path\":{},\"workspaceWarning\":{}}}",
                    json(&target.to_string_lossy()), optional(warning.as_deref()))
            }
            "POST" => return Err("Workspace changes are disabled on this server.".into()),
            _ => return Err("Unsupported worktree request.".into()),
        };
        Ok(answer(JSON, data))
    }

    pub(super) fn mutation_lock(&self, root: &Path) -> Result<Arc<Mutex<()>>> {
        let path = common_dir(root)?;
        let mut locks = self.mutation_locks.lock().map_err(|_| "Repository lock registry failed.")?;
        locks.retain(|_, lock| lock.strong_count()>0);
        if let Some(lock) = locks.get(&path).and_then(Weak::upgrade) {
            return Ok(lock);
        }
        let lock = Arc::new(Mutex::new(()));
        locks.insert(path, Arc::downgrade(&lock));
        Ok(lock)
    }

    fn selected_directory(&self, request: &Request) -> Result<PathBuf> {
        let raw = std::str::from_utf8(&request.body).map_err(|_| "Enter a UTF-8 folder path.")?;
        if raw.is_empty() || raw.contains('\0') {
            return Err("Enter a folder path.".into());
        }
        let path = directory(Path::new(raw))?;
        if !self.within_root(&path) {
            return Err("Choose a folder inside the configured workspace root.".into());
        }
        Ok(path)
    }

    fn list(&self, with_summary: bool, cached: bool) -> Result<String> {
        let saved: Vec<_> = self.registry()?.saved.iter()
            .filter(|checkout| self.visible(checkout)).cloned().collect();
        let default = self.startup.as_ref()
            .and_then(|startup| saved.iter().find(|checkout| checkout.id == startup.id))
            .or_else(|| saved.first()).map(|checkout| checkout.id.as_str());
        let repos: Vec<_> = saved.iter().map(|checkout| checkout_row(checkout, with_summary, cached)).collect();
        Ok(format!("{{\"repos\":[{}],\"defaultId\":{},\"canAdd\":{}}}",
            repos.join(","), optional(default), self.can_manage))
    }

    pub(super) fn add(&self, selected: &Path) -> Result<String> {
        if !self.can_manage {
            return Err("Workspace changes are disabled on this server.".into());
        }
        let root = worktree_root(selected)?;
        if !self.within_root(&root) {
            return Err("Choose a Git checkout inside the configured workspace root.".into());
        }
        let mut registry = self.registry()?;
        if !root.is_dir() { return Err("The checkout folder is no longer available.".into()); }
        let checkout = registry.checkout(root)?;
        if !registry.saved.iter().any(|old| Arc::ptr_eq(old, &checkout)) {
            let mut updated = registry.saved.clone();
            updated.push(Arc::clone(&checkout));
            self.persist(&updated)?;
            registry.saved = updated;
        }
        Ok(checkout.id.clone())
    }

    fn discover(&self, folder: PathBuf) -> Result<String> {
        let saved: HashSet<_> = self.registry()?.saved.iter().map(|checkout| checkout.root.clone()).collect();
        let mut pending = VecDeque::from([(folder, 0)]);
        let mut scanned = 0;
        let mut entries = 0;
        let mut roots = Vec::new();
        while let Some((path, depth)) = pending.pop_front() {
            scanned += 1;
            if directory(&path).as_deref() != Ok(path.as_path()) {
                continue;
            }
            if path.join(".git").exists() {
                if let Ok(root) = worktree_root(&path) {
                    if root == path && self.within_root(&root) {
                        roots.push(root);
                        if roots.len() == SCAN_RESULTS { break; }
                    }
                }
            }
            if depth >= SCAN_DEPTH || scanned + pending.len() >= SCAN_LIMIT || entries >= SCAN_ENTRIES {
                continue;
            }
            let children = match fs::read_dir(&path) {
                Ok(children) => children,
                Err(e) if depth == 0 => return Err(format!("Could not read {}: {e}", path.display())),
                Err(_) => continue,
            };
            let mut dirs = Vec::new();
            let space = SCAN_LIMIT - scanned - pending.len();
            for child in children.take(SCAN_ENTRIES - entries) {
                entries += 1;
                let Ok(child) = child else { continue; };
                if child.file_name() != ".git" && child.file_type().is_ok_and(|kind| kind.is_dir()) {
                    dirs.push(child.path());
                    if dirs.len() == space { break; }
                }
            }
            dirs.sort();
            pending.extend(dirs.into_iter().map(|path| (path, depth + 1)));
        }
        roots.sort();
        let repos = roots.iter().map(|root| format!(
            "{{\"name\":{},\"path\":{},\"saved\":{}}}",
            json(&name(root)), json(&root.to_string_lossy()), saved.contains(root),
        )).collect::<Vec<_>>();
        Ok(format!("{{\"repos\":[{}]}}", repos.join(",")))
    }

    fn remove(&self, id: &str) -> Result<String> {
        let mut registry = self.registry()?;
        let mut updated = registry.saved.clone();
        let index = updated.iter().position(|checkout| checkout.id == id && self.visible(checkout))
            .ok_or("This checkout is no longer in the workspace.")?;
        updated.remove(index);
        self.persist(&updated)?;
        registry.saved = updated;
        Ok("{\"ok\":true}".into())
    }

    fn forget_removed_worktree(&self, path: &Path) -> Result<()> {
        let mut registry = self.registry()?;
        let Some(index) = registry.saved.iter().position(|checkout| checkout.root == path) else {
            return Ok(());
        };
        let mut updated = registry.saved.clone();
        updated.remove(index);
        self.persist(&updated)?;
        registry.saved = updated;
        Ok(())
    }

    fn persist(&self, saved: &[Arc<Checkout>]) -> Result<()> {
        if let Some(file) = &self.file {
            write_state(file, saved).map_err(|e| format!("Could not save workspace at {}: {e}", file.display()))?;
        }
        Ok(())
    }
}

fn create_sample(path: &Path) -> Result<()> {
    use std::io::Seek;

    const NAME: &str = "Branchwork Sample";
    const EMAIL: &str = "sample@example.invalid";
    const GUIDE: &str = "
## Explore the history

1. Open the Log.
2. Select the first commit to see how this guide started.
3. Compare it with the next commit to find the new file.

## Make a commit

1. Open Local Changes and select README.md.
2. Stage one hunk and review the staged diff.
3. Write a message describing the staged edit and commit it.
";
    create_private_dir(path).map_err(|error| format!("Could not create the sample folder: {error}"))?;

    let git = |args: &[&str]| {
        let mut command = cmd(path);
        command.env("GIT_CONFIG_NOSYSTEM", "1")
            .env("GIT_CONFIG_GLOBAL", "")
            .env_remove("GIT_CONFIG")
            .env_remove("GIT_CONFIG_PARAMETERS")
            .env_remove("GIT_TEMPLATE_DIR")
            .env_remove("GIT_AUTHOR_DATE")
            .env_remove("GIT_COMMITTER_DATE")
            .env("GIT_CONFIG_COUNT", "0")
            .env("GIT_AUTHOR_NAME", NAME)
            .env("GIT_AUTHOR_EMAIL", EMAIL)
            .env("GIT_COMMITTER_NAME", NAME)
            .env("GIT_COMMITTER_EMAIL", EMAIL)
            .args(args);
        checked(command.output().map_err(|error| error.to_string())?)
    };
    let create_file = |name, content: &[u8]| -> Result<fs::File> {
        let mut file = fs::OpenOptions::new().create_new(true).write(true).open(path.join(name))
            .map_err(|error| error.to_string())?;
        file.write_all(content).map_err(|error| error.to_string())?;
        Ok(file)
    };
    let initialize = || -> Result<()> {
        git(&["init", "--initial-branch=main", "--template="])?;
        git(&["config", "--local", "user.name", NAME])?;
        git(&["config", "--local", "user.email", EMAIL])?;
        let initial = format!("# Branchwork sample\n{GUIDE}");
        let mut readme = create_file("README.md", initial.as_bytes())?;
        git(&["add", "--", "README.md"])?;
        git(&["commit", "-m", "Introduce the sample repository"])?;
        create_file("notes.md", b"# Things to try\n\n- Browse this commit.\n- Compare it with the previous commit.\n")?;
        git(&["add", "--", "notes.md"])?;
        git(&["commit", "-m", "Add Git exercises"])?;
        git(&["branch", "practice"])?;
        // Keep the title edit and the last step far enough apart to stage independently.
        let edited = format!("# Branchwork practice guide\n{GUIDE}4. Check that the other hunk is still unstaged.\n");
        readme.rewind().and_then(|_| readme.write_all(edited.as_bytes()))
            .map_err(|error| error.to_string())?;
        Ok(())
    };
    initialize().map_err(|error| {
        if fs::remove_dir(path).is_ok() {
            return format!("Could not create the sample. {error}");
        }
        // Keep a partially initialized checkout at the selected path.
        format!("Could not finish creating the sample at {}. Choose a different new folder to retry. {error}", path.display())
    })
}

fn directory(path: &Path) -> Result<PathBuf> {
    let canonical = path.canonicalize().map_err(|error| {
        if error.kind() == io::ErrorKind::NotFound {
            format!("Folder not found at {}.", path.display())
        } else {
            format!("Could not open folder {}: {error}", path.display())
        }
    })?;
    if !canonical.is_dir() {
        return Err(format!("{} is not a folder.", canonical.display()));
    }
    if canonical.to_str().is_none() {
        return Err("Checkout paths must be UTF-8.".into());
    }
    Ok(canonical)
}

fn worktree_root(path: &Path) -> Result<PathBuf> {
    let raw = run(path, &["rev-parse", "--show-toplevel"])
        .map_err(|e| format!("Could not open a Git checkout at {}: {e}", path.display()))?;
    directory(Path::new(raw.strip_suffix('\n').unwrap_or(&raw)))
}

pub(super) fn common_dir(root: &Path) -> Result<PathBuf> {
    let common = run(root, &["rev-parse", "--path-format=absolute", "--git-common-dir"])?;
    Path::new(common.strip_suffix('\n').unwrap_or(&common))
        .canonicalize().map_err(|error| error.to_string())
}

pub(super) fn validate_checkout(root: &Path) -> Result<()> {
    if directory(root)? != root || worktree_root(root)? != root {
        return Err(format!("{} no longer points to the saved Git checkout.", root.display()));
    }
    Ok(())
}

fn name(path: &Path) -> String {
    path.file_name().unwrap_or(path.as_os_str()).to_string_lossy().into_owned()
}

fn optional(value: Option<&str>) -> String {
    value.map(json).unwrap_or_else(|| "null".into())
}

fn number(value: Option<u64>) -> String {
    value.map(|n| n.to_string()).unwrap_or_else(|| "null".into())
}

fn checkout_row(checkout: &Checkout, with_summary: bool, cached: bool) -> String {
    let root = &checkout.root;
    let snapshot = if with_summary { Some(checkout.check_summary()) }
        else if cached { checkout.last_summary() } else { None };
    let observed = snapshot.as_ref().map(|sample| sample.checked_at.to_string()).unwrap_or_else(|| "null".into());
    let summary = snapshot.map(|sample| sample.summary).unwrap_or_default();
    format!(
        "{{\"id\":{},\"name\":{},\"path\":{},\"branch\":{},\"changed\":{},\"ahead\":{},\"behind\":{},\"tracking\":{},\"operation\":{},\"error\":{},\"progress\":{},\"checkedAt\":{observed}}}",
        json(&checkout.id), json(&name(root)), json(&root.to_string_lossy()),
        optional(summary.branch.as_deref()), summary.changed,
        number(summary.ahead), number(summary.behind), optional(summary.tracking),
        optional(summary.operation.as_deref()), optional(summary.error.as_deref()), network::progress(root),
    )
}

#[derive(Clone)]
struct CheckedSummary {
    summary: Summary,
    completed: Instant,
    checked_at: u128,
}

#[derive(Clone, Default)]
struct Summary {
    branch: Option<String>,
    changed: usize,
    ahead: Option<u64>,
    behind: Option<u64>,
    tracking: Option<&'static str>,
    operation: Option<String>,
    error: Option<String>,
}

#[derive(Default)]
struct WorktreeStatus {
    branch: Option<String>,
    changed: usize,
    upstream: bool,
    ahead: Option<u64>,
    behind: Option<u64>,
    unmerged: bool,
}

impl WorktreeStatus {
    fn read(repo: &Path, ahead_behind: bool) -> Result<Self> {
        let mut git = cmd(repo);
        git.env("GIT_OPTIONAL_LOCKS", "0").env("GIT_NO_LAZY_FETCH", "1")
            .args(["status", "--porcelain=v2", "--branch", "-z", "--no-renames", "--untracked-files=all",
                if ahead_behind { "--ahead-behind" } else { "--no-ahead-behind" }]);
        read_git_stream(&mut git, None, |mut stdout| {
            let mut status = Self::default();
            let mut changed = ChangedPathCount::default();
            let mut record = Vec::new();
            loop {
                record.clear();
                if stdout.read_until(0, &mut record).map_err(|error| error.to_string())? == 0 { break; }
                if record.pop() != Some(0) { return Err("Incomplete Git status output.".into()); }
                if let Some(name) = record.strip_prefix(b"# branch.head ") {
                    let name = std::str::from_utf8(name).map_err(|_| "Invalid branch name.")?;
                    if name != "(detached)" { status.branch = Some(name.to_owned()); }
                } else if record.starts_with(b"# branch.upstream ") {
                    status.upstream = true;
                } else if let Some(counts) = record.strip_prefix(b"# branch.ab ") {
                    if let Ok(counts) = std::str::from_utf8(counts) {
                        let mut counts = counts.split_ascii_whitespace();
                        status.ahead = counts.next().and_then(|count| count.strip_prefix('+')?.parse().ok());
                        status.behind = counts.next().and_then(|count| count.strip_prefix('-')?.parse().ok());
                    }
                } else {
                    match record.as_slice() {
                        [b'1', b' ', b'D', ..] => {
                            // Split only the metadata fields. The path can contain spaces.
                            let path = record.splitn(9, |byte| *byte == b' ').nth(8)
                                .ok_or("Invalid Git status entry.")?;
                            changed.tracked(Some(path));
                        }
                        [b'1', b' ', ..] => changed.tracked(None),
                        [b'?', b' ', path @ ..] => changed.untracked(path),
                        [b'u', b' ', ..] => {
                            changed.tracked(None);
                            status.unmerged = true;
                        }
                        _ => {}
                    }
                }
            }
            status.changed = changed.total;
            Ok((status, false))
        })
    }
}

impl Summary {
    fn read(checkout: &Checkout) -> Self {
        let mut summary = Self::default();
        if let Err(error) = summary.populate(checkout) {
            summary.error = Some(error);
        }
        summary
    }

    fn populate(&mut self, checkout: &Checkout) -> Result<()> {
        let root = &checkout.root;
        validate_checkout(root)?;
        let status = WorktreeStatus::read(root, true).or_else(|original| {
            // Still surface the checkout state when an incomplete or missing
            // upstream prevents Git from comparing the two histories.
            WorktreeStatus::read(root, false).map_err(|_| original)
        })?;
        self.branch = status.branch.or_else(|| {
            // Porcelain's detached sentinel can also be a valid ref name.
            let current = actions::current_ref(root);
            current.strip_prefix("refs/heads/").map(str::to_owned)
        });
        self.changed = status.changed;
        let operation = actions::operation_with_conflicts(root, Some(status.unmerged))?;
        if !operation.is_empty() {
            self.operation = Some(operation);
        }
        if let Some(branch) = &self.branch {
            if status.ahead.is_some() && status.behind.is_some() {
                self.ahead = status.ahead;
                self.behind = status.behind;
                self.tracking = Some("known");
            } else if status.upstream {
                self.tracking = Some("unavailable");
            } else {
                let key=format!("branch.{branch}.merge");
                let configured=cmd(root).args(["config","--get",&key])
                    .output().map_err(|error| error.to_string())?;
                self.tracking = Some(if configured.status.success() {
                    "unavailable"
                } else if run(root, &["remote"]).is_ok_and(|remotes| remotes.is_empty()) {
                    "no-remote"
                } else {
                    "unconfigured"
                });
            }
        }
        Ok(())
    }
}

fn read_state(file: &Path) -> Result<Option<Vec<PathBuf>>> {
    let state = match fs::read_to_string(file) {
        Ok(state) => state,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(format!("Could not read workspace at {}: {e}", file.display())),
    };
    let invalid = || format!("Invalid workspace file at {}.", file.display());
    let paths = state.strip_prefix(STATE_HEADER).ok_or_else(invalid)?;
    if !paths.is_empty() && !paths.ends_with('\0') {
        return Err(invalid());
    }
    let paths = paths.split_terminator('\0').map(PathBuf::from).collect::<Vec<_>>();
    if paths.iter().any(|path| !path.is_absolute() || path.components().any(|component| component == Component::ParentDir)) {
        return Err(invalid());
    }
    Ok(Some(paths))
}

fn write_state(file: &Path, saved: &[Arc<Checkout>]) -> io::Result<()> {
    let parent = file.parent().filter(|path| !path.as_os_str().is_empty()).unwrap_or(Path::new("."));
    fs::create_dir_all(parent)?;
    let (temp, mut writer) = loop {
        let serial = NEXT_TEMP.fetch_add(1, Ordering::Relaxed);
        let temp = parent.join(format!(".branchwork-{}-{serial}.tmp", std::process::id()));
        let mut options = fs::OpenOptions::new();
        options.write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        match options.open(&temp) {
            Ok(writer) => break (temp, writer),
            Err(e) if e.kind() == io::ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(e),
        }
    };
    let complete = (|| {
        writer.write_all(STATE_HEADER.as_bytes())?;
        for checkout in saved {
            writer.write_all(checkout.root.as_os_str().as_encoded_bytes())?;
            writer.write_all(b"\0")?;
        }
        writer.sync_all()?;
        drop(writer);
        fs::rename(&temp, file)
    })();
    if complete.is_err() {
        let _ = fs::remove_file(temp);
    }
    complete
}
