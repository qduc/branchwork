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
    menu::{Menu, MenuItem, PredefinedMenuItem, Submenu},
    webview::NewWindowResponse,
    AppHandle, Emitter, Manager, State, WebviewWindowBuilder,
};
use tauri_plugin_dialog::{DialogExt, FilePath, MessageDialogKind};
use tauri_plugin_opener::OpenerExt;
use tauri_plugin_window_state::StateFlags;

const OPEN: &str = "open-repository";
const SWITCH: &str = "switch-repository";
const REVEAL: &str = "reveal-repository";
const RECENT_PREFIX: &str = "recent:";
const RECENT_LIMIT: usize = 10;

struct DesktopState {
    workspace: Arc<DesktopWorkspace>,
    recent_file: PathBuf,
    selection: Mutex<Selection>,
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
        if let Some(id) = id
            .as_ref()
            .filter(|id| selection.recent.first() != Some(id))
        {
            let recent: Vec<_> = std::iter::once(id.clone())
                .chain(selection.recent.iter().filter(|old| *old != id).cloned())
                .take(RECENT_LIMIT)
                .collect();
            write_recents(&state.recent_file, &recent).map_err(|error| error.to_string())?;
            selection.recent = recent;
        }
        selection.current = id;
        Ok::<_, String>(())
    })
    .await
    .map_err(|error| error.to_string())??;
    schedule_menu_refresh(&app);
    Ok(())
}

fn write_recents(file: &Path, recent: &[String]) -> io::Result<()> {
    let temporary = file.with_extension(format!("{}.tmp", std::process::id()));
    let contents = serde_json::to_vec(recent)?;
    let result = fs::write(&temporary, contents).and_then(|()| fs::rename(&temporary, file));
    if result.is_err() {
        let _ = fs::remove_file(temporary);
    }
    result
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
    let can_reveal = selection
        .current
        .as_ref()
        .is_some_and(|id| saved.repos.iter().any(|repo| repo.id == *id));
    drop(selection);
    state.reveal_item.set_enabled(can_reveal)?;

    let items: Vec<_> = recent
        .into_iter()
        .map(|repo| {
            let label = format!("{}  ({})", repo.name, repo.path).replace('&', "&&");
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

fn setup(app: &mut tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    let data = app.path().app_data_dir()?;
    fs::create_dir_all(&data)?;
    let workspace =
        DesktopWorkspace::open(data.join("workspace"), None).map_err(io::Error::other)?;
    let recent_file = data.join("recent.json");
    let recent = match fs::read(&recent_file) {
        Ok(bytes) => serde_json::from_slice(&bytes).unwrap_or_else(|error| {
            eprintln!("Could not read recent repositories: {error}");
            Vec::new()
        }),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Vec::new(),
        Err(error) => return Err(error.into()),
    };

    let open = MenuItem::with_id(app, OPEN, "Open Repository…", true, Some("CmdOrCtrl+O"))?;
    let recent_menu = Submenu::new(app, "Open Recent", false)?;
    let switch = MenuItem::with_id(app, SWITCH, "Switch Repository…", true, Some("CmdOrCtrl+K"))?;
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
    let menu = Menu::new(app)?;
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
    app.set_menu(menu)?;
    app.manage(DesktopState {
        workspace: Arc::new(workspace),
        recent_file,
        selection: Mutex::new(Selection {
            current: None,
            recent,
        }),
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
    WebviewWindowBuilder::from_config(app, window_config)?
        .on_navigation(|url| {
            let app_origin = matches!(
                (url.scheme(), url.host_str(), url.port()),
                ("tauri", Some("localhost"), None) | ("http", Some("tauri.localhost"), None)
            );
            app_origin && matches!(url.path(), "/" | "/index.html" | "/workspace.html")
        })
        .on_new_window(|_, _| NewWindowResponse::Deny)
        .build()?;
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
