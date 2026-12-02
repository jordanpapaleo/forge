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
