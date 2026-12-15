#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use git_workbench::DesktopWorkspace;
use serde::{Deserialize, Serialize};
use std::{
    fs, io::{self, Write},
    path::{Path, PathBuf, MAIN_SEPARATOR},
    sync::{Arc, Mutex},
};
use tauri::{
    async_runtime::spawn_blocking,
    menu::{MenuItem, PredefinedMenuItem, Submenu},
    webview::NewWindowResponse,
    AppHandle, Emitter, Manager, State, WebviewWindowBuilder,
};
use tauri_plugin_dialog::{DialogExt, FilePath, MessageDialogKind};
use tauri_plugin_opener::OpenerExt;
use tauri_plugin_window_state::StateFlags;

#[cfg(target_os = "linux")]
const SYSTEM_TITLEBAR: &str = "system-titlebar";
const OPEN: &str = "open-repository";
const SWITCH: &str = "switch-repository";
const REVEAL: &str = "reveal-repository";
const RECENT_PREFIX: &str = "recent:";
const RECENT_LIMIT: usize = 10;

struct DesktopState {
    workspace: Arc<DesktopWorkspace>,
    recent_file: PathBuf,
    selection: Mutex<Selection>,
    #[cfg(target_os = "linux")]
    file_menu: Submenu<tauri::Wry>,
    #[cfg(target_os = "linux")]
    system_titlebar: tauri::menu::CheckMenuItem<tauri::Wry>,
    recent_menu: Submenu<tauri::Wry>,
    reveal_item: MenuItem<tauri::Wry>,
}

struct Selection {
    current: Option<String>,
    recent: Vec<String>,
}

#[derive(Deserialize)]
struct Repositories {
    repos: Vec<Repository>,
}

#[derive(Deserialize)]
struct Repository {
    id: String,
    name: String,
    path: String,
}

#[derive(Serialize)]
struct IpcResponse {
    status: u16,
    mime: &'static str,
    body: String,
}

#[derive(Serialize)]
struct DirectorySelection {
    path: String,
    separator: String,
}

#[tauri::command]
async fn desktop_request(
    app: AppHandle,
    state: State<'_, DesktopState>,
    method: String,
    path: String,
    body: Option<String>,
) -> Result<IpcResponse, String> {
    let workspace = state.workspace.clone();
    let workspace_mutation = method == "POST" && (path.starts_with("/api/workspace?")
        || path.split_once('?').is_some_and(|(target, query)|
            target.ends_with("/api/worktrees") && query.split('&').any(|item| item == "op=remove")));
    let response = spawn_blocking(move || {
        workspace.request(&method, &path, body.unwrap_or_default().into_bytes())
    })
    .await
    .map_err(|error| error.to_string())?;
    if workspace_mutation && response.status < 400 {
        schedule_menu_refresh(&app);
    }
    Ok(IpcResponse {
        status: response.status,
        mime: response.mime,
        body: String::from_utf8(response.body).map_err(|error| error.to_string())?,
    })
}

#[tauri::command]
async fn save_patch(
    app: AppHandle,
    state: State<'_, DesktopState>,
    checkout: String,
    commits: String,
) -> Result<bool, String> {
    let mut ids = commits.split(',');
    if !ids.clone().all(|id| matches!(id.len(), 40 | 64) && id.bytes().all(|byte| byte.is_ascii_hexdigit())) {
        return Err("Select commits by their full hashes.".into());
    }
    let first = ids.next().ok_or("Select a commit.")?;
    let series = ids.next().is_some();
    let (request, filename) = if series {
        (format!("action?op=export-series&mode=download&commits={commits}"), "patch-series.mbox".to_owned())
    } else {
        (format!("inspect?op=patch&ref={first}"), format!("{}.patch", &first[..12]))
    };
    let workspace = state.workspace.clone();
    spawn_blocking(move || {
        workspace.checkout_path(&checkout)?;
        let response = workspace.request("GET", &format!("/r/{checkout}/api/{request}"), Vec::new());
        if response.status != 200 {
            return Err(String::from_utf8_lossy(&response.body).into_owned());
        }
        save_patch_file(&app, &filename, &response.body)
    })
    .await
    .map_err(|error| error.to_string())?
}

fn save_patch_file(app: &AppHandle, filename: &str, contents: &[u8]) -> Result<bool, String> {
    let mut picker = app.dialog().file().set_title("Save Patch").set_file_name(filename);
    if let Some(window) = app.get_webview_window("main") {
        picker = picker.set_parent(&window);
    }
    let Some(selected) = picker.blocking_save_file() else { return Ok(false); };
    let path = selected.into_path().map_err(|error| error.to_string())?;
    let directory = path.parent().ok_or("Choose a destination folder.")?;
    let mut temporary = tempfile::NamedTempFile::new_in(directory).map_err(|error| error.to_string())?;
    temporary.write_all(contents).map_err(|error| error.to_string())?;
    temporary.persist(path).map_err(|error| error.to_string())?;
    Ok(true)
}

#[tauri::command]
async fn save_file_patch(
    app: AppHandle,
    state: State<'_, DesktopState>,
    checkout: String,
    area: String,
    paths: Vec<String>,
    token: String,
) -> Result<bool, String> {
    if !matches!(area.as_str(), "staged" | "unstaged" | "working")
        || !matches!(token.len(), 40 | 64) || !token.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return Err("Review the selected files before saving their patch.".into());
    }
    if paths.iter().any(|path| path.contains('\0')) { return Err("Invalid filename.".into()); }
    let workspace = state.workspace.clone();
    spawn_blocking(move || {
        workspace.checkout_path(&checkout)?;
        let request = format!("/r/{checkout}/api/file-patch?mode=download&area={area}&token={token}");
        let response = workspace.request("POST", &request, paths.join("\0").into_bytes());
        if response.status != 200 {
            return Err(String::from_utf8_lossy(&response.body).into_owned());
        }
        save_patch_file(&app, &format!("{area}-changes.patch"), &response.body)
    }).await.map_err(|error| error.to_string())?
}

#[tauri::command]
async fn open_repository(
    app: AppHandle,
    state: State<'_, DesktopState>,
) -> Result<Option<String>, String> {
    pick_repository(app, state.workspace.clone()).await
}

async fn pick_repository(
    app: AppHandle,
    workspace: Arc<DesktopWorkspace>,
) -> Result<Option<String>, String> {
    spawn_blocking(move || {
        let Some(folder) = pick_folder(&app, "Open Repository", None) else {
            return Ok(None);
        };
        let path = folder.into_path().map_err(|error| error.to_string())?;
        workspace.register(&path).map(Some)
    })
    .await
    .map_err(|error| error.to_string())?
}

fn pick_folder(app: &AppHandle, title: &str, initial_directory: Option<&Path>) -> Option<FilePath> {
    let mut picker = app.dialog().file().set_title(title);
    if let Some(window) = app.get_webview_window("main") {
        picker = picker.set_parent(&window);
    }
    if let Some(directory) = initial_directory {
        picker = picker.set_directory(directory);
    }
    picker.blocking_pick_folder()
}

#[tauri::command]
async fn choose_directory(
    app: AppHandle,
    purpose: String,
    initial_path: Option<String>,
) -> Result<Option<DirectorySelection>, String> {
    let title = match purpose.as_str() {
        "checkout" => "Choose Repository Folder",
        "discover" => "Choose Folder to Search",
        "clone-parent" => "Choose Parent Folder for Clone",
        "sample-parent" => "Choose Parent Folder for Sample",
        "worktree-parent" => "Choose Parent Folder for Worktree",
        _ => return Err(format!("Unknown folder picker purpose: {purpose}")),
    };

    spawn_blocking(move || {
        let initial_directory = initial_path
            .as_deref()
            .map(Path::new)
            .filter(|path| path.is_absolute())
            .and_then(|path| {
                path.ancestors()
                    .find(|ancestor| fs::read_dir(ancestor).is_ok())
            });
        let Some(folder) = pick_folder(&app, title, initial_directory) else {
            return Ok(None);
        };
        let path = folder
            .into_path()
            .map_err(|_| "The selected folder is not a local filesystem path".to_string())?;
        if !path.is_absolute() || !path.is_dir() {
            return Err("The selected path is not an existing local folder".to_string());
        }
        let path = path
            .into_os_string()
            .into_string()
            .map_err(|_| "The selected folder path is not valid Unicode".to_string())?;
        Ok(Some(DirectorySelection {
            path,
            separator: MAIN_SEPARATOR.to_string(),
        }))
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn remember_checkout(
    app: AppHandle,
    state: State<'_, DesktopState>,
    id: Option<String>,
) -> Result<(), String> {
    let handle = app.clone();
    let workspace = state.workspace.clone();
    spawn_blocking(move || {
        if let Some(id) = id.as_ref() {
            workspace.checkout_path(id)?;
        }
        let state = handle.state::<DesktopState>();
        let mut selection = state.selection.lock().map_err(|error| error.to_string())?;
        selection.remember(id, &state.recent_file);
        Ok::<_, String>(())
    })
    .await
    .map_err(|error| error.to_string())??;
    schedule_menu_refresh(&app);
    Ok(())
}

impl Selection {
    fn remember(&mut self, id: Option<String>, file: &Path) {
        self.current = id;
        let Some(id) = self.current.as_ref() else { return };
        if self.recent.first() == Some(id) {
            return;
        }
        self.recent.retain(|old| old != id);
        self.recent.insert(0, id.clone());
        self.recent.truncate(RECENT_LIMIT);
        // The menu cache is optional. Reveal must still follow the active
        // checkout and Open Recent must reflect this session if saving fails.
        if let Err(error) = write_recents(file, &self.recent) {
            eprintln!("Could not save recent repositories: {error}");
        }
    }
}

fn read_recents(file: &Path) -> Vec<String> {
    match fs::read(file) {
        Ok(bytes) => serde_json::from_slice(&bytes).unwrap_or_else(|error| {
            eprintln!("Could not read recent repositories: {error}");
            Vec::new()
        }),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Vec::new(),
        Err(error) => {
            eprintln!("Could not read recent repositories: {error}");
            Vec::new()
        }
    }
}

fn write_recents(file: &Path, recent: &[String]) -> io::Result<()> {
    let parent = file.parent().ok_or_else(|| io::Error::other("Missing app data directory."))?;
    let mut temporary = tempfile::NamedTempFile::new_in(parent)?;
    serde_json::to_writer(&mut temporary, recent)?;
    temporary.persist(file)?;
    Ok(())
}

#[tauri::command]
async fn reveal_repository(app: AppHandle, id: Option<String>) -> Result<(), String> {
    spawn_blocking(move || {
        let state = app.state::<DesktopState>();
        let id = match id {
            Some(id) => Some(id),
            None => state
                .selection
                .lock()
                .map_err(|error| error.to_string())?
                .current
                .clone(),
        }
        .ok_or("Select a repository first.")?;
        let path = state.workspace.checkout_path(&id)?;
        app.opener()
            .reveal_item_in_dir(path)
            .map_err(|error| error.to_string())
    })
    .await
    .map_err(|error| error.to_string())?
}

fn schedule_menu_refresh(app: &AppHandle) {
    let handle = app.clone();
    if let Err(error) = app.run_on_main_thread(move || {
        if let Err(error) = refresh_menu(&handle) {
            eprintln!("Could not refresh the repository menu: {error}");
        }
    }) {
        eprintln!("Could not schedule a repository menu refresh: {error}");
    }
}

fn recent_label(repo: &Repository) -> String {
    // Wide GTK menus can hide their parent menu and clip the checkout name.
    // For long labels use the containing folder instead of repeating the name.
    fn compact(text: &str, limit: usize) -> String {
        let count = text.chars().count();
        if count <= limit {
            return text.to_owned();
        }
        let edge = limit / 2;
        let left: String = text.chars().take(edge).collect();
        let right: String = text.chars().skip(count - edge).collect();
        format!("{left}…{right}")
    }

    let name = repo.name.replace(['\r', '\n', '\t'], " ");
    let path = repo.path.replace(['\r', '\n', '\t'], " ");
    let label = if name.chars().count() + path.chars().count() > 90 {
        let parent = Path::new(&path).parent().and_then(Path::to_str).unwrap_or(&path);
        format!("{}  ({})", compact(&name, 35), compact(parent, 55))
    } else {
        format!("{name}  ({path})")
    };
    label.replace('&', "&&")
}

fn refresh_menu(app: &AppHandle) -> Result<(), Box<dyn std::error::Error>> {
    let state = app.state::<DesktopState>();
    let response = state
        .workspace
        .request("GET", "/api/workspace?summary=0", vec![]);
    let saved: Repositories = serde_json::from_slice(&response.body)?;
    let selection = state
        .selection
        .lock()
        .map_err(|error| io::Error::other(error.to_string()))?;
    let recent: Vec<_> = selection
        .recent
        .iter()
        .filter_map(|id| saved.repos.iter().find(|repo| repo.id == *id))
        .collect();
    let current = selection
        .current
        .as_ref()
        .and_then(|id| saved.repos.iter().find(|repo| repo.id == *id));
    drop(selection);
    #[cfg(target_os = "linux")]
    if let Some(window) = app.get_webview_window("main") {
        if let Err(error) = window.set_title(&window_title(current, &saved.repos)) {
            eprintln!("Could not update window title: {error}");
        }
    }
    state.reveal_item.set_enabled(current.is_some())?;

    let labels: Vec<_> = recent.iter().map(|repo| recent_label(repo)).collect();
    let items: Vec<_> = recent
        .into_iter()
        .zip(&labels)
        .map(|(repo, label)| {
            // Never collapse distinct checkouts into indistinguishable commands.
            let label = if labels.iter().filter(|other| *other == label).count() > 1 {
                repo.path.replace('&', "&&")
            } else {
                label.clone()
            };
            MenuItem::with_id(
                app,
                format!("{RECENT_PREFIX}{}", repo.id),
                label,
                true,
                None::<&str>,
            )
        })
        .collect::<tauri::Result<_>>()?;
    for old in state.recent_menu.items()? {
        state.recent_menu.remove(&old)?;
    }
    for item in &items {
        state.recent_menu.append(item)?;
    }
    state.recent_menu.set_enabled(!items.is_empty())?;
    Ok(())
}

fn show_error(app: &AppHandle, error: String) {
    app.dialog()
        .message(error)
        .title("Branchwork")
        .kind(MessageDialogKind::Error)
        .show(|_| {});
}

fn handle_menu(app: &AppHandle, id: &str) {
    match id {
        #[cfg(target_os = "linux")]
        SYSTEM_TITLEBAR => {
            let state = app.state::<DesktopState>();
            let item = &state.system_titlebar;
            let result = (|| -> Result<(), Box<dyn std::error::Error>> {
                let path = app.path().app_data_dir()?.join(SYSTEM_TITLEBAR);
                if item.is_checked()? {
                    fs::write(&path, [])?;
                } else if path.try_exists()? {
                    fs::remove_file(&path)?;
                }
                Ok(())
            })();
            if let Err(error) = result {
                let _ = item.set_checked(!item.is_checked().unwrap_or_default());
                show_error(app, format!("Could not save title bar preference: {error}"));
            }
        }
        OPEN => {
            let handle = app.clone();
            let workspace = app.state::<DesktopState>().workspace.clone();
            tauri::async_runtime::spawn(async move {
                let result = pick_repository(handle.clone(), workspace)
                    .await
                    .and_then(|picked| {
                        if let Some(id) = picked {
                            handle
                                .emit("branchwork://open-repository", id)
                                .map_err(|error| error.to_string())?;
                        }
                        Ok(())
                    });
                if let Err(error) = result {
                    show_error(&handle, error);
                }
            });
        }
        SWITCH => {
            let _ = app.emit("branchwork://switch-repository", ());
        }
        REVEAL => {
            let handle = app.clone();
            tauri::async_runtime::spawn(async move {
                if let Err(error) = reveal_repository(handle.clone(), None).await {
                    show_error(&handle, error);
                }
            });
        }
        id => {
            if let Some(id) = id.strip_prefix(RECENT_PREFIX) {
                let _ = app.emit("branchwork://open-repository", id);
            }
        }
    }
}

#[cfg(target_os = "linux")]
fn window_title(current: Option<&Repository>, repos: &[Repository]) -> String {
    let Some(repo) = current else {
        return "Branchwork".into();
    };
    let label = if repos.iter().any(|other| other.id != repo.id && other.name == repo.name) {
        &repo.path
    } else {
        &repo.name
    };
    format!("{} — Branchwork", label.replace(['\r', '\n', '\t'], " "))
}

#[cfg(target_os = "linux")]
#[tauri::command]
fn show_file_menu(
    window: tauri::WebviewWindow,
    state: State<'_, DesktopState>,
    x: f64,
    y: f64,
) -> Result<(), String> {
    window.popup_menu_at(&state.file_menu, tauri::LogicalPosition::new(x, y))
        .map_err(|error| error.to_string())
}

fn setup(app: &mut tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    let data = app.path().app_data_dir()?;
    fs::create_dir_all(&data)?;
    let workspace =
        DesktopWorkspace::open(data.join("workspace"), None).map_err(io::Error::other)?;
    let recent_file = data.join("recent.json");
    let recent = read_recents(&recent_file);

    // GTK popup menus do not draw the accelerator column of a native menubar.
    let (open_label, switch_label) = if cfg!(target_os = "linux") {
        ("Open Repository…  (Ctrl+O)", "Switch Repository…  (Ctrl+K)")
    } else {
        ("Open Repository…", "Switch Repository…")
    };
    let open = MenuItem::with_id(app, OPEN, open_label, true, Some("CmdOrCtrl+O"))?;
    let recent_menu = Submenu::new(app, "Open Recent", false)?;
    let switch = MenuItem::with_id(app, SWITCH, switch_label, true, Some("CmdOrCtrl+K"))?;
    let reveal = if cfg!(target_os = "macos") {
        "Reveal in Finder"
    } else if cfg!(target_os = "windows") {
        "Reveal in File Explorer"
    } else {
        "Reveal in File Manager"
    };
    let reveal_item = MenuItem::with_id(app, REVEAL, reveal, false, None::<&str>)?;
    let separator = PredefinedMenuItem::separator(app)?;
    let file_menu = Submenu::with_items(
        app,
        "File",
        true,
        &[&open, &recent_menu, &switch, &separator, &reveal_item],
    )?;
    #[cfg(target_os = "linux")]
    let native = data.join(SYSTEM_TITLEBAR).exists();
    #[cfg(target_os = "linux")]
    let system_titlebar = {
        let item = tauri::menu::CheckMenuItem::with_id(
            app,
            SYSTEM_TITLEBAR,
            "Use System Title Bar (after restart)",
            true,
            native,
            None::<&str>,
        )?;
        file_menu.append(&PredefinedMenuItem::separator(app)?)?;
        file_menu.append(&item)?;
        item
    };
    #[cfg(target_os = "linux")]
    let integrated = !native && std::env::var_os("BRANCHWORK_NATIVE_TITLEBAR").is_none();
    #[cfg(not(target_os = "linux"))]
    let menu = tauri::menu::Menu::new(app)?;
    #[cfg(target_os = "macos")]
    menu.append(&Submenu::with_items(
        app,
        "Branchwork",
        true,
        &[
            &PredefinedMenuItem::about(app, Some("About Branchwork"), None)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::hide(app, None)?,
            &PredefinedMenuItem::hide_others(app, None)?,
            &PredefinedMenuItem::show_all(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::quit(app, None)?,
        ],
    )?)?;
    #[cfg(not(target_os = "linux"))]
    menu.append(&file_menu)?;
    #[cfg(target_os = "macos")]
    menu.append(&Submenu::with_items(
        app,
        "Edit",
        true,
        &[
            &PredefinedMenuItem::undo(app, None)?,
            &PredefinedMenuItem::redo(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::cut(app, None)?,
            &PredefinedMenuItem::copy(app, None)?,
            &PredefinedMenuItem::paste(app, None)?,
            &PredefinedMenuItem::select_all(app, None)?,
        ],
    )?)?;
    #[cfg(not(target_os = "linux"))]
    app.set_menu(menu)?;
    app.manage(DesktopState {
        workspace: Arc::new(workspace),
        recent_file,
        selection: Mutex::new(Selection {
            current: None,
            recent,
        }),
        #[cfg(target_os = "linux")]
        file_menu,
        #[cfg(target_os = "linux")]
        system_titlebar,
        recent_menu,
        reveal_item,
    });
    refresh_menu(app.handle())?;

    let window_config = app
        .config()
        .app
        .windows
        .iter()
        .find(|window| window.label == "main")
        .ok_or_else(|| io::Error::other("Missing the main desktop window configuration."))?;
    let builder = WebviewWindowBuilder::from_config(app, window_config)?;
    #[cfg(target_os = "linux")]
    // On Wayland GTK must choose its decoration mode before the first map.
    let builder = builder.visible(false).decorations(!integrated).initialization_script(format!(
        "window.__BRANCHWORK_FILE_MENU__ = true; window.__BRANCHWORK_TITLEBAR__ = {integrated};"
    ));
    let _window = builder
        .on_navigation(|url| {
            let app_origin = matches!(
                (url.scheme(), url.host_str(), url.port()),
                ("tauri", Some("localhost"), None) | ("http", Some("tauri.localhost"), None)
            );
            app_origin && matches!(url.path(), "/" | "/index.html" | "/workspace.html")
        })
        .on_new_window(|_, _| NewWindowResponse::Deny)
        .build()?;
    #[cfg(target_os = "linux")]
    {
        use gtk::prelude::*;
        // GTK only activates a menubar's shortcuts while the bar is visible.
        // Attach them to the window instead when File lives in the app header.
        let shortcuts = gtk::AccelGroup::new();
        for (key, id) in [('o', OPEN), ('k', SWITCH)] {
            let handle = app.handle().clone();
            shortcuts.connect_accel_group(
                key as u32,
                gtk::gdk::ModifierType::CONTROL_MASK,
                gtk::AccelFlags::VISIBLE,
                move |_, _, _, _| {
                    handle_menu(&handle, id);
                    true
                },
            );
        }
        _window.gtk_window()?.add_accel_group(&shortcuts);
        _window.show()?;
    }
    Ok(())
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(
            tauri_plugin_window_state::Builder::default()
                .with_state_flags(StateFlags::SIZE | StateFlags::POSITION | StateFlags::MAXIMIZED)
                .build(),
        )
        .invoke_handler(tauri::generate_handler![
            #[cfg(target_os = "linux")]
            show_file_menu,
            desktop_request,
            save_patch,
            save_file_patch,
            open_repository,
            choose_directory,
            remember_checkout,
            reveal_repository,
        ])
        .on_menu_event(|app, event| handle_menu(app, event.id().as_ref()))
        .setup(setup)
        .run(tauri::generate_context!())
        .expect("run Branchwork");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(target_os = "linux")]
    #[test]
    fn title_distinguishes_checkouts_without_menu_escaping() {
        let repos = ["one", "two"].map(|id| Repository {
            id: id.into(),
            name: "A&B".into(),
            path: format!("/{id}/A&B"),
        });
        assert_eq!(window_title(None, &repos), "Branchwork");
        assert_eq!(window_title(Some(&repos[0]), &repos[..1]), "A&B — Branchwork");
        assert_eq!(window_title(Some(&repos[1]), &repos), "/two/A&B — Branchwork");
    }

    #[test]
    fn recent_labels_fit_long_unicode_names_and_escape_menu_mnemonics() {
        let mut repo = Repository {
            id: "one".into(),
            name: "A&B".into(),
            path: "/home/A&B".into(),
        };
        assert_eq!(recent_label(&repo), "A&&B  (/home/A&&B)");
        repo.name = format!("start-{}-end", "東京".repeat(75));
        repo.path = format!("/home/{}\nfolder/{}", "x".repeat(100), repo.name);
        let label = recent_label(&repo);
        assert!(label.starts_with("start-") && label.contains("-end  (/home/"));
        assert!(label.ends_with(" folder)") && !label.contains('\n'));
        assert!(label.chars().count() <= 94);
    }

    #[test]
    fn menu_selection_survives_an_unavailable_recents_cache() {
        let data = tempfile::tempdir().unwrap();
        let file = data.path().join("recent.json");
        fs::create_dir(&file).unwrap();
        let mut selection = Selection { current: None, recent: read_recents(&file) };

        selection.remember(Some("one".into()), &file);
        selection.remember(Some("two".into()), &file);
        assert_eq!(selection.current.as_deref(), Some("two"));
        assert_eq!(selection.recent, ["two", "one"]);
        selection.remember(None, &file);
        assert_eq!(selection.current, None);
        assert_eq!(selection.recent, ["two", "one"]);
        assert!(file.is_dir());

        fs::remove_dir(&file).unwrap();
        selection.remember(Some("one".into()), &file);
        assert_eq!(read_recents(&file), ["one", "two"]);
    }
}
