//! Tauri commands. Each is a thin wrapper over `forge_core`; errors are
//! returned to the UI as plain strings.

use std::path::PathBuf;
use std::sync::Arc;

use forge_core::connections::{self, Connection, ConnectionCheck, ConnectionDraft, ConnectionView};
use forge_core::events::Attachment;
use forge_core::store::{Chat, NewFolder, NewTodo, NewWorkspace, StoredEvent, Todo, TodoStatus};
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

/// Sets which agent runs a chat (`claude-code` or `codex`), before its first
/// message.
#[tauri::command(async)]
pub fn chat_set_runtime(
    state: State<'_, AppState>,
    chat_id: String,
    runtime: String,
) -> CmdResult<forge_core::store::Chat> {
    state
        .store
        .set_chat_runtime(&chat_id, &runtime)
        .map_err(err)?;
    state.store.get_chat(&chat_id).map_err(err)
}

/// Codex CLI status and the account's OpenAI models.
#[tauri::command(async)]
pub fn codex_status() -> forge_core::runtime::codex::status::CodexStatus {
    forge_core::runtime::codex::status::check(&forge_core::env::login_path())
}

/// A workspace's To do items: open ones, or all with `include_closed`.
#[tauri::command(async)]
pub fn todos_list(
    state: State<'_, AppState>,
    workspace_id: String,
    include_closed: bool,
) -> CmdResult<Vec<Todo>> {
    state
        .store
        .list_todos(&workspace_id, include_closed)
        .map_err(err)
}

/// Adds a To do item by hand (no source chat).
#[tauri::command(async)]
pub fn todo_add(
    state: State<'_, AppState>,
    workspace_id: String,
    item: NewTodo,
) -> CmdResult<Todo> {
    state.store.add_todo(&workspace_id, None, item).map_err(err)
}

/// Resolves, dismisses or reopens a To do item.
#[tauri::command(async)]
pub fn todo_set_status(
    state: State<'_, AppState>,
    id: String,
    status: TodoStatus,
    note: Option<String>,
) -> CmdResult<Todo> {
    state
        .store
        .set_todo_status(&id, status, note.as_deref())
        .map_err(err)
}

/// A folder picked as a workspace's project notes: does it exist, and is it
/// a Helm project?
#[tauri::command(async)]
pub fn notes_inspect(path: String) -> forge_core::notes::NotesInspect {
    forge_core::notes::inspect(std::path::Path::new(&path))
}

/// Saved model connections (never their keys).
#[tauri::command(async)]
pub fn connections_list(state: State<'_, AppState>) -> Vec<ConnectionView> {
    connections::views(&state.store, &*state.secrets)
}

/// Lists an endpoint's models. A typed key is used as is; without one, the
/// saved key of `draft.id` while the address stays on its host. Never
/// errors: a failure is `reachable: false`.
#[tauri::command(async)]
pub fn connection_test(state: State<'_, AppState>, draft: ConnectionDraft) -> ConnectionCheck {
    let key = connections::key_for_test(&state.store, &*state.secrets, &draft);
    connections::check(&draft, key.as_deref(), &forge_core::env::login_path())
}

/// Adds or replaces a connection; a non-empty `key` goes to the Keychain.
#[tauri::command(async)]
pub fn connection_save(
    state: State<'_, AppState>,
    connection: Connection,
    key: Option<String>,
) -> CmdResult<ConnectionView> {
    let saved = connections::save(&state.store, &*state.secrets, connection, key)?;
    let has_key =
        saved.sign_in != connections::SignIn::None && state.secrets.get(&saved.id).is_some();
    Ok(ConnectionView {
        connection: saved,
        has_key,
    })
}

/// Removes a connection and its Keychain key.
#[tauri::command(async)]
pub fn connection_delete(state: State<'_, AppState>, id: String) -> CmdResult<()> {
    connections::delete(&state.store, &*state.secrets, &id)
}

/// Signs in with ChatGPT (`codex login` opens the browser), then re-checks.
#[tauri::command(async)]
pub fn codex_sign_in(
    state: State<'_, AppState>,
) -> CmdResult<forge_core::runtime::codex::status::CodexStatus> {
    use forge_core::runtime::codex::status;
    let path = forge_core::env::login_path();
    let login = status::start_login(&path)?;
    if let Some(old) = state.codex_login.lock().unwrap().replace(login.clone()) {
        old.cancel();
    }
    let result = login.wait(status::LOGIN_WAIT);
    {
        let mut current = state.codex_login.lock().unwrap();
        if current.as_ref().is_some_and(|c| Arc::ptr_eq(c, &login)) {
            current.take();
        }
    }
    result?;
    Ok(status::check(&path))
}

/// Cancels the sign-in in progress.
#[tauri::command(async)]
pub fn codex_sign_in_cancel(state: State<'_, AppState>) {
    if let Some(login) = state.codex_login.lock().unwrap().take() {
        login.cancel();
    }
}

/// The sign-in page of the sign-in in progress (in case the browser didn't open).
#[tauri::command(async)]
pub fn codex_sign_in_url(state: State<'_, AppState>) -> Option<String> {
    state
        .codex_login
        .lock()
        .unwrap()
        .as_ref()
        .and_then(|l| l.url())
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
            signing: forge_core::git::signing(&f.path),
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
    let workspace_id = state.store.folder_workspace(&folder_id).map_err(err)?;
    let require_signed = state
        .store
        .get_workspace(&workspace_id)
        .map_err(err)?
        .require_signed;
    forge_core::git::commit_and_push_checked(
        &folder_path(&state, &folder_id)?,
        &paths,
        &message,
        require_signed,
    )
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

/// `gh` on the login PATH (a missing path reads as "not installed").
fn gh_bin() -> PathBuf {
    forge_core::env::which("gh", &forge_core::env::login_path())
        .unwrap_or_else(|| PathBuf::from("/nonexistent/gh"))
}

#[tauri::command(async)]
pub fn gh_status(
    state: State<'_, AppState>,
    folder_id: String,
) -> CmdResult<forge_core::github::GhStatus> {
    Ok(forge_core::github::status(
        &folder_path(&state, &folder_id)?,
        &gh_bin(),
    ))
}

#[tauri::command(async)]
pub fn gh_pr(
    state: State<'_, AppState>,
    folder_id: String,
) -> CmdResult<Option<forge_core::github::PullRequest>> {
    forge_core::github::pr_for_branch(&folder_path(&state, &folder_id)?, &gh_bin())
}

#[tauri::command(async)]
pub fn gh_recent_prs(
    state: State<'_, AppState>,
    folder_id: String,
) -> CmdResult<Vec<forge_core::github::PrSummary>> {
    forge_core::github::recent_prs(&folder_path(&state, &folder_id)?, &gh_bin(), 5)
}

#[tauri::command(async)]
pub fn gh_review_comments(
    state: State<'_, AppState>,
    folder_id: String,
    pr_url: String,
) -> CmdResult<Vec<forge_core::github::ReviewComment>> {
    forge_core::github::review_comments(&folder_path(&state, &folder_id)?, &gh_bin(), &pr_url)
}

/// Opens a PR for the folder's branch and, when a chat is given, links them.
#[tauri::command(async)]
pub fn gh_create_pr(
    state: State<'_, AppState>,
    folder_id: String,
    title: String,
    body: String,
    draft: bool,
    base: Option<String>,
    chat_id: Option<String>,
) -> CmdResult<Option<forge_core::github::PullRequest>> {
    let folder = folder_path(&state, &folder_id)?;
    // A PR needs the branch on the remote.
    let info = forge_core::github::branch_info(&folder);
    if !info.has_upstream || info.ahead > 0 {
        forge_core::github::push(&folder)?;
    }
    forge_core::github::create_pr(&folder, &gh_bin(), &title, &body, draft, base.as_deref())?;
    let pr = forge_core::github::pr_for_branch(&folder, &gh_bin())?;
    if let (Some(chat), Some(pr)) = (chat_id, &pr) {
        let state_name = format!("{:?}", pr.state);
        state
            .store
            .set_chat_pr(&chat, pr.number as i64, &pr.url, &state_name)
            .map_err(err)?;
    }
    Ok(pr)
}

#[tauri::command(async)]
pub fn git_push(state: State<'_, AppState>, folder_id: String) -> CmdResult<bool> {
    forge_core::github::push(&folder_path(&state, &folder_id)?)
}

#[tauri::command(async)]
pub fn git_branch_info(
    state: State<'_, AppState>,
    folder_id: String,
) -> CmdResult<forge_core::github::BranchInfo> {
    Ok(forge_core::github::branch_info(&folder_path(
        &state, &folder_id,
    )?))
}

#[tauri::command(async)]
pub fn git_commits_since(
    state: State<'_, AppState>,
    folder_id: String,
    base: String,
) -> CmdResult<Vec<String>> {
    Ok(forge_core::github::commits_since(
        &folder_path(&state, &folder_id)?,
        &base,
    ))
}

/// Runs `gh auth login` for a host in a Terminal tab session (browser flow).
#[tauri::command(async)]
pub fn gh_sign_in(
    state: State<'_, AppState>,
    workspace_id: String,
    host: String,
) -> CmdResult<forge_core::pty::SessionInfo> {
    let ws = state.store.get_workspace(&workspace_id).map_err(err)?;
    let primary = ws
        .folders
        .first()
        .ok_or("This workspace has no folders.")?
        .path
        .clone();
    let host = host.trim();
    if host.is_empty()
        || !host
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || ".-".contains(c))
    {
        return Err("Invalid GitHub host.".into());
    }
    state.pty.open(forge_core::pty::OpenSpec {
        workspace_id,
        cwd: primary,
        kind: forge_core::pty::TermKind::User,
        command: Some(format!("gh auth login --hostname {host} --web")),
        shell: None,
        path_env: forge_core::env::login_path(),
    })
}

/// Updates a chat's linked PR state (e.g. after it merges).
#[tauri::command(async)]
pub fn chat_set_pr(
    state: State<'_, AppState>,
    chat_id: String,
    number: i64,
    url: String,
    pr_state: String,
) -> CmdResult<()> {
    state
        .store
        .set_chat_pr(&chat_id, number, &url, &pr_state)
        .map_err(err)
}
