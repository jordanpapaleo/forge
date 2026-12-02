//! Tauri commands. Each is a thin wrapper over `forge_core`; errors are
//! returned to the UI as plain strings.

use std::path::PathBuf;

use forge_core::events::Attachment;
use forge_core::store::{Chat, NewFolder, NewWorkspace, StoredEvent};
use forge_core::supervisor::SendOptions;
use forge_core::views::WorkspaceView;
use forge_core::{attachments, family_theme};
use tauri::{AppHandle, Manager, Runtime, State};

use crate::state::AppState;

type CmdResult<T> = Result<T, String>;

fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}

fn family_theme_path<R: Runtime>(app: &AppHandle<R>) -> CmdResult<PathBuf> {
    let data = app.path().data_dir().map_err(err)?;
    Ok(data.join("com.jordanpapaleo.family").join("theme.json"))
}

#[tauri::command(async)]
pub fn theme_get<R: Runtime>(app: AppHandle<R>) -> CmdResult<Option<String>> {
    Ok(family_theme::read(&family_theme_path(&app)?))
}

#[tauri::command(async)]
pub fn theme_set<R: Runtime>(app: AppHandle<R>, theme_id: String) -> CmdResult<()> {
    family_theme::write(&family_theme_path(&app)?, &theme_id).map_err(err)
}

#[tauri::command(async)]
pub fn workspaces_list(state: State<'_, AppState>) -> CmdResult<Vec<WorkspaceView>> {
    Ok(state
        .store
        .list_workspaces()
        .map_err(err)?
        .into_iter()
        .map(Into::into)
        .collect())
}

#[tauri::command(async)]
pub fn workspace_create(
    state: State<'_, AppState>,
    input: NewWorkspace,
) -> CmdResult<WorkspaceView> {
    Ok(state.store.create_workspace(input).map_err(err)?.into())
}

#[tauri::command(async)]
pub fn workspace_rename(state: State<'_, AppState>, id: String, name: String) -> CmdResult<()> {
    state.store.rename_workspace(&id, &name).map_err(err)
}

#[tauri::command(async)]
pub fn workspace_delete(state: State<'_, AppState>, id: String) -> CmdResult<()> {
    for chat in state.store.list_chats(&id).map_err(err)? {
        state.supervisor.close_chat(&chat.id);
    }
    // Its shells and dev server, and its folder watcher.
    state.pty.close_workspace(&id);
    state.watchers.lock().unwrap().remove(&id);
    state.store.delete_workspace(&id).map_err(err)
}

/// After a folder change: idle agents in the workspace restart on their next
/// message (resuming their session) so they see the new folders.
fn workspace_changed(state: &AppState, workspace_id: &str) -> CmdResult<WorkspaceView> {
    for chat in state.store.list_chats(workspace_id).map_err(err)? {
        state.supervisor.close_if_idle(&chat.id);
    }
    Ok(state.store.get_workspace(workspace_id).map_err(err)?.into())
}

#[tauri::command(async)]
pub fn workspace_update(
    state: State<'_, AppState>,
    id: String,
    input: NewWorkspace,
) -> CmdResult<WorkspaceView> {
    state.store.update_workspace(&id, input).map_err(err)?;
    workspace_changed(&state, &id)
}

#[tauri::command(async)]
pub fn folder_add(
    state: State<'_, AppState>,
    workspace_id: String,
    folder: NewFolder,
) -> CmdResult<WorkspaceView> {
    state.store.add_folder(&workspace_id, folder).map_err(err)?;
    workspace_changed(&state, &workspace_id)
}

#[tauri::command(async)]
pub fn folder_remove(state: State<'_, AppState>, folder_id: String) -> CmdResult<WorkspaceView> {
    let workspace_id = state.store.folder_workspace(&folder_id).map_err(err)?;
    state.store.remove_folder(&folder_id).map_err(err)?;
    workspace_changed(&state, &workspace_id)
}

#[tauri::command(async)]
pub fn folder_set_read_only(
    state: State<'_, AppState>,
    folder_id: String,
    read_only: bool,
) -> CmdResult<WorkspaceView> {
    let workspace_id = state.store.folder_workspace(&folder_id).map_err(err)?;
    state
        .store
        .set_folder_read_only(&folder_id, read_only)
        .map_err(err)?;
    workspace_changed(&state, &workspace_id)
}

#[tauri::command(async)]
pub fn chat_delete(state: State<'_, AppState>, id: String) -> CmdResult<()> {
    state.supervisor.close_chat(&id);
    state.store.delete_chat(&id).map_err(err)
}

#[tauri::command(async)]
pub fn chats_list(state: State<'_, AppState>, workspace_id: String) -> CmdResult<Vec<Chat>> {
    state.store.list_chats(&workspace_id).map_err(err)
}

#[tauri::command(async)]
pub fn chat_create(
    state: State<'_, AppState>,
    workspace_id: String,
    title: String,
) -> CmdResult<Chat> {
    state.store.create_chat(&workspace_id, &title).map_err(err)
}

#[tauri::command(async)]
pub fn chat_rename(state: State<'_, AppState>, id: String, title: String) -> CmdResult<()> {
    state.store.rename_chat(&id, &title).map_err(err)
}

#[tauri::command(async)]
pub fn settings_get(state: State<'_, AppState>, key: String) -> CmdResult<Option<String>> {
    state.store.get_setting(&key).map_err(err)
}

#[tauri::command(async)]
pub fn settings_set(state: State<'_, AppState>, key: String, value: String) -> CmdResult<()> {
    state.store.set_setting(&key, &value).map_err(err)
}

#[tauri::command(async)]
pub fn attachment_save(
    state: State<'_, AppState>,
    chat_id: String,
    media_type: String,
    bytes: Vec<u8>,
) -> CmdResult<Attachment> {
    attachments::save(
        &state.data_dir.join("attachments"),
        &chat_id,
        &media_type,
        &bytes,
    )
}

#[tauri::command(async)]
pub fn chat_send(
    state: State<'_, AppState>,
    chat_id: String,
    text: String,
    attachments: Vec<Attachment>,
    options: SendOptions,
) -> CmdResult<()> {
    if attachments.len() > attachments::MAX_PER_MESSAGE {
        return Err(format!(
            "Attach at most {} images per message.",
            attachments::MAX_PER_MESSAGE
        ));
    }
    state.supervisor.send(&chat_id, &text, attachments, options)
}

#[tauri::command(async)]
pub fn chat_stop(state: State<'_, AppState>, chat_id: String) -> CmdResult<()> {
    state.supervisor.stop(&chat_id)
}

#[tauri::command(async)]
pub fn chat_events(
    state: State<'_, AppState>,
    chat_id: String,
    after_seq: Option<u64>,
) -> CmdResult<Vec<StoredEvent>> {
    state.store.list_events(&chat_id, after_seq).map_err(err)
}

#[tauri::command(async)]
pub fn workspace_open_in_vscode(state: State<'_, AppState>, workspace_id: String) -> CmdResult<()> {
    let ws = state.store.get_workspace(&workspace_id).map_err(err)?;
    forge_core::vscode::open(
        &ws,
        &state.data_dir.join("workspaces"),
        &forge_core::env::login_path(),
    )
}

#[tauri::command(async)]
pub fn claude_status() -> forge_core::runtime::claude::status::ClaudeStatus {
    forge_core::runtime::claude::status::check(&forge_core::env::login_path())
}

fn folder_path(state: &AppState, folder_id: &str) -> CmdResult<PathBuf> {
    let ws = state
        .store
        .get_workspace(&state.store.folder_workspace(folder_id).map_err(err)?)
        .map_err(err)?;
    ws.folders
        .into_iter()
        .find(|f| f.id == folder_id)
        .map(|f| f.path)
        .ok_or_else(|| format!("folder {folder_id} not found"))
}

#[tauri::command(async)]
pub fn git_changes(
    state: State<'_, AppState>,
    workspace_id: String,
) -> CmdResult<Vec<forge_core::views::FolderChangesView>> {
    let ws = state.store.get_workspace(&workspace_id).map_err(err)?;
    Ok(ws
        .folders
        .iter()
        .map(|f| forge_core::views::FolderChangesView {
            folder_id: f.id.clone(),
            name: f
                .path
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or_default(),
            path: f.path.display().to_string(),
            changes: forge_core::git::changes(&f.path),
        })
        .collect())
}

#[tauri::command(async)]
pub fn git_file_diff(
    state: State<'_, AppState>,
    folder_id: String,
    path: String,
) -> CmdResult<forge_core::git::FileDiff> {
    Ok(forge_core::git::file_diff(
        &folder_path(&state, &folder_id)?,
        &path,
    ))
}

#[tauri::command(async)]
pub fn git_commit_push(
    state: State<'_, AppState>,
    folder_id: String,
    paths: Vec<String>,
    message: String,
) -> CmdResult<forge_core::git::CommitResult> {
    forge_core::git::commit_and_push(&folder_path(&state, &folder_id)?, &paths, &message)
}

#[tauri::command(async)]
pub fn term_open(
    state: State<'_, AppState>,
    workspace_id: String,
    kind: forge_core::pty::TermKind,
) -> CmdResult<forge_core::pty::SessionInfo> {
    let ws = state.store.get_workspace(&workspace_id).map_err(err)?;
    let primary = ws
        .folders
        .first()
        .ok_or("This workspace has no folders.")?
        .path
        .clone();
    let command = match kind {
        forge_core::pty::TermKind::Dev => Some(
            ws.dev_command
                .clone()
                .filter(|c| !c.trim().is_empty())
                .ok_or("This workspace has no dev server command.")?,
        ),
        forge_core::pty::TermKind::User => None,
    };
    state.pty.open(forge_core::pty::OpenSpec {
        workspace_id,
        cwd: primary,
        kind,
        command,
        shell: None,
        path_env: forge_core::env::login_path(),
    })
}

#[tauri::command(async)]
pub fn term_write(state: State<'_, AppState>, id: String, data: String) -> CmdResult<()> {
    state.pty.write(&id, &data)
}

#[tauri::command(async)]
pub fn term_resize(state: State<'_, AppState>, id: String, cols: u16, rows: u16) -> CmdResult<()> {
    state.pty.resize(&id, cols, rows)
}

#[tauri::command(async)]
pub fn term_close(state: State<'_, AppState>, id: String) -> CmdResult<()> {
    state.pty.close(&id)
}

#[tauri::command(async)]
pub fn term_list(
    state: State<'_, AppState>,
    workspace_id: String,
) -> CmdResult<Vec<forge_core::pty::SessionInfo>> {
    Ok(state.pty.list(&workspace_id))
}

#[tauri::command(async)]
pub fn term_buffer(state: State<'_, AppState>, id: String) -> CmdResult<String> {
    state.pty.buffer(&id)
}

#[tauri::command(async)]
pub fn files_list(
    state: State<'_, AppState>,
    folder_id: String,
    dir: Option<String>,
) -> CmdResult<Vec<forge_core::files::Entry>> {
    forge_core::files::list_dir(
        &folder_path(&state, &folder_id)?,
        dir.as_deref().unwrap_or(""),
    )
}

#[tauri::command(async)]
pub fn file_preview(
    state: State<'_, AppState>,
    folder_id: String,
    path: String,
) -> CmdResult<forge_core::files::Preview> {
    forge_core::files::preview(&folder_path(&state, &folder_id)?, &path)
}

#[tauri::command(async)]
pub fn file_open_in_vscode(
    state: State<'_, AppState>,
    folder_id: String,
    path: String,
) -> CmdResult<()> {
    let full = folder_path(&state, &folder_id)?.join(&path);
    let path_env = forge_core::env::login_path();
    let ok = match forge_core::env::which("code", &path_env) {
        Some(code) => std::process::Command::new(code)
            .arg("-g")
            .arg(&full)
            .env("PATH", &path_env)
            .status()
            .map(|s| s.success())
            .unwrap_or(false),
        None => std::process::Command::new("/usr/bin/open")
            .args(["-a", "Visual Studio Code"])
            .arg(&full)
            .status()
            .map(|s| s.success())
            .unwrap_or(false),
    };
    if ok {
        Ok(())
    } else {
        Err("VS Code isn't installed.".into())
    }
}

#[derive(serde::Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct FilesChanged {
    workspace_id: String,
}

/// Starts watching a workspace's folders (replacing any previous watcher).
#[tauri::command(async)]
pub fn workspace_watch<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
    workspace_id: String,
) -> CmdResult<()> {
    use tauri::Emitter;
    let ws = state.store.get_workspace(&workspace_id).map_err(err)?;
    let roots = ws.folders.iter().map(|f| f.path.clone()).collect();
    let id = workspace_id.clone();
    let watcher =
        forge_core::watch::Watcher::new(roots, std::time::Duration::from_millis(300), move || {
            let _ = app.emit(
                "workspace-files-changed",
                FilesChanged {
                    workspace_id: id.clone(),
                },
            );
        })?;
    state.watchers.lock().unwrap().insert(workspace_id, watcher);
    Ok(())
}

#[tauri::command(async)]
pub fn workspace_unwatch(state: State<'_, AppState>, workspace_id: String) -> CmdResult<()> {
    state.watchers.lock().unwrap().remove(&workspace_id);
    Ok(())
}

fn agents_scan<R: Runtime>(
    app: &AppHandle<R>,
) -> CmdResult<forge_core::agents_config::AgentsConfig> {
    let home = app.path().home_dir().map_err(err)?;
    Ok(forge_core::agents_config::scan(
        &home.join(".agents"),
        &home.join(".claude"),
    ))
}

#[tauri::command(async)]
pub fn agents_config<R: Runtime>(
    app: AppHandle<R>,
) -> CmdResult<forge_core::agents_config::AgentsConfig> {
    agents_scan(&app)
}

/// Restarts idle chats so their next message reloads ~/.agents. Busy chats
/// pick it up when they next start.
#[tauri::command(async)]
pub fn agents_reload<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
) -> CmdResult<forge_core::agents_config::AgentsConfig> {
    state.supervisor.close_idle_chats();
    agents_scan(&app)
}
