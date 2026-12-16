//! Tauri commands. Each is a thin wrapper over `forge_core`; errors are
//! returned to the UI as plain strings. Chat commands are the chat plugin's
//! (`plugin:voltron-chat|…`).

use std::path::PathBuf;

use forge_core::family_theme;
use forge_core::store::{NewFolder, NewTodo, NewWorkspace, Todo, TodoStatus};
use forge_core::views::WorkspaceView;
use tauri::{AppHandle, Manager, Runtime, State};
use tauri_plugin_voltron_chat::Chats;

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

/// Sets the workspace list order (ids top first).
#[tauri::command(async)]
pub fn workspace_reorder(state: State<'_, AppState>, ids: Vec<String>) -> CmdResult<()> {
    state.store.reorder_workspaces(&ids).map_err(err)
}

/// Pins a workspace to the top of the list, or unpins it.
#[tauri::command(async)]
pub fn workspace_set_pinned(state: State<'_, AppState>, id: String, pinned: bool) -> CmdResult<()> {
    state.store.set_workspace_pinned(&id, pinned).map_err(err)
}

#[tauri::command(async)]
pub fn workspace_delete(
    state: State<'_, AppState>,
    chats: State<'_, Chats>,
    terminals: State<'_, tauri_plugin_voltron_terminal::Terminals>,
    id: String,
) -> CmdResult<()> {
    delete_workspace_cascade(&state.store, &chats, &terminals.0, &state.watchers, &id)
}

/// Deletes a workspace with everything scoped to it: its chats (through the
/// plugin, so their events and to-dos go too), its shells and dev server, and
/// its folder watcher. Other workspaces are untouched.
pub(crate) fn delete_workspace_cascade(
    store: &forge_core::store::Store,
    chats: &Chats,
    terminals: &tauri_plugin_voltron_terminal::pty::PtyManager,
    watchers: &std::sync::Mutex<std::collections::HashMap<String, forge_core::watch::Watcher>>,
    id: &str,
) -> CmdResult<()> {
    for chat in chats.1.list_chats(id).map_err(err)? {
        chats.0.delete_chat(&chat.id)?;
    }
    terminals.close_scope(id);
    watchers.lock().unwrap().remove(id);
    store.delete_workspace(id).map_err(err)
}

/// After a folder change: idle agents in the workspace restart on their next
/// message (resuming their session) so they see the new folders.
fn workspace_changed(
    state: &AppState,
    chats: &Chats,
    workspace_id: &str,
) -> CmdResult<WorkspaceView> {
    for chat in chats.1.list_chats(workspace_id).map_err(err)? {
        chats.0.close_if_idle(&chat.id);
    }
    Ok(state.store.get_workspace(workspace_id).map_err(err)?.into())
}

#[tauri::command(async)]
pub fn workspace_update(
    state: State<'_, AppState>,
    chats: State<'_, Chats>,
    id: String,
    input: NewWorkspace,
) -> CmdResult<WorkspaceView> {
    state.store.update_workspace(&id, input).map_err(err)?;
    workspace_changed(&state, &chats, &id)
}

#[tauri::command(async)]
pub fn folder_add(
    state: State<'_, AppState>,
    chats: State<'_, Chats>,
    workspace_id: String,
    folder: NewFolder,
) -> CmdResult<WorkspaceView> {
    state.store.add_folder(&workspace_id, folder).map_err(err)?;
    workspace_changed(&state, &chats, &workspace_id)
}

#[tauri::command(async)]
pub fn folder_remove(
    state: State<'_, AppState>,
    chats: State<'_, Chats>,
    folder_id: String,
) -> CmdResult<WorkspaceView> {
    let workspace_id = state.store.folder_workspace(&folder_id).map_err(err)?;
    state.store.remove_folder(&folder_id).map_err(err)?;
    workspace_changed(&state, &chats, &workspace_id)
}

#[tauri::command(async)]
pub fn folder_set_read_only(
    state: State<'_, AppState>,
    chats: State<'_, Chats>,
    folder_id: String,
    read_only: bool,
) -> CmdResult<WorkspaceView> {
    let workspace_id = state.store.folder_workspace(&folder_id).map_err(err)?;
    state
        .store
        .set_folder_read_only(&folder_id, read_only)
        .map_err(err)?;
    workspace_changed(&state, &chats, &workspace_id)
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
pub fn workspace_open_in_vscode(state: State<'_, AppState>, workspace_id: String) -> CmdResult<()> {
    let ws = state.store.get_workspace(&workspace_id).map_err(err)?;
    forge_core::vscode::open(
        &ws,
        &state.data_dir.join("workspaces"),
        &forge_core::env::login_path(),
    )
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

/// Saves a file of a workspace folder (Files' editor). The folder must belong
/// to `workspace_id` and be writable; `files::write` keeps the path inside it
/// and checks `expected_version`. Returns the saved file's version.
fn write_workspace_file(
    store: &forge_core::store::Store,
    workspace_id: &str,
    folder_id: &str,
    path: &str,
    contents: &str,
    expected_version: Option<&str>,
) -> CmdResult<String> {
    let folder = store
        .get_workspace(workspace_id)
        .map_err(err)?
        .folders
        .into_iter()
        .find(|f| f.id == folder_id)
        .ok_or("That folder isn't in this workspace.")?;
    if folder.read_only {
        return Err("That folder is read-only in this workspace.".into());
    }
    forge_core::files::write(&folder.path, path, contents, expected_version)
}

#[tauri::command(async)]
pub fn file_write(
    state: State<'_, AppState>,
    workspace_id: String,
    folder_id: String,
    path: String,
    contents: String,
    expected_version: Option<String>,
) -> CmdResult<String> {
    write_workspace_file(
        &state.store,
        &workspace_id,
        &folder_id,
        &path,
        &contents,
        expected_version.as_deref(),
    )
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
#[allow(clippy::too_many_arguments)]
pub fn gh_create_pr(
    state: State<'_, AppState>,
    folder_id: String,
    title: String,
    body: String,
    draft: bool,
    base: Option<String>,
    chat_id: Option<String>,
    chats: State<'_, Chats>,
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
        // The chat's PR badge lives in its `extra` (`chat_set_extra` updates
        // it). The PR exists either way, so a chat that is gone (or a failed
        // write) doesn't turn this into an error.
        if let Err(e) = link_pr(&chats.1, &chat, pr) {
            eprintln!("forge: couldn't link the PR to chat {chat}: {e}");
        }
    }
    Ok(pr)
}

/// Merges the PR's number, URL and state into the chat's `extra`.
fn link_pr(
    chats: &tauri_plugin_voltron_chat::store::ChatStore,
    chat_id: &str,
    pr: &forge_core::github::PullRequest,
) -> CmdResult<()> {
    let mut extra = chats.get_chat(chat_id).map_err(err)?.extra;
    if !extra.is_object() {
        extra = serde_json::json!({});
    }
    extra["prNumber"] = pr.number.into();
    extra["prUrl"] = pr.url.clone().into();
    extra["prState"] = format!("{:?}", pr.state).into();
    chats.set_extra(chat_id, &extra).map_err(err)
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
    terminals: State<'_, tauri_plugin_voltron_terminal::Terminals>,
    workspace_id: String,
    host: String,
) -> CmdResult<tauri_plugin_voltron_terminal::pty::SessionInfo> {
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
    // A shared-terminal session in the workspace's scope; the UI opens a Terminal tab on it.
    terminals
        .0
        .open(tauri_plugin_voltron_terminal::pty::OpenSpec {
            scope: workspace_id,
            cwd: primary,
            command: Some(format!("gh auth login --hostname {host} --web")),
            shell: None,
            path_env: forge_core::env::login_path(),
        })
}

#[cfg(test)]
mod tests {
    use super::*;
    use forge_core::github::{PrState, PullRequest};
    use tauri_plugin_voltron_chat::store::ChatStore;

    fn pr() -> PullRequest {
        PullRequest {
            number: 142,
            title: "t".into(),
            url: "https://x/pull/142".into(),
            state: PrState::Open,
            head: "h".into(),
            base: "main".into(),
            author: "a".into(),
            additions: 0,
            deletions: 0,
            changed_files: 0,
            review_decision: None,
            updated_at: String::new(),
            checks: Vec::new(),
            reviews: Vec::new(),
        }
    }

    #[test]
    fn linking_a_pr_merges_it_into_the_chats_extra() {
        let dir = tempfile::tempdir().unwrap();
        let chats = ChatStore::open(&dir.path().join("chats.sqlite")).unwrap();
        let chat = chats.create_chat("w", "claude-code", None, &[]).unwrap();
        chats
            .set_extra(&chat.id, &serde_json::json!({"review": true}))
            .unwrap();
        link_pr(&chats, &chat.id, &pr()).unwrap();
        assert_eq!(
            chats.get_chat(&chat.id).unwrap().extra,
            serde_json::json!({"review": true, "prNumber": 142,
                "prUrl": "https://x/pull/142", "prState": "Open"})
        );
    }

    fn workspace(
        store: &forge_core::store::Store,
        name: &str,
        path: &std::path::Path,
        read_only: bool,
    ) -> forge_core::store::Workspace {
        store
            .create_workspace(NewWorkspace {
                name: name.into(),
                folders: vec![NewFolder {
                    path: path.to_path_buf(),
                    read_only,
                }],
                model_override: None,
                dev_command: None,
                require_signed: false,
                notes: Vec::new(),
            })
            .unwrap()
    }

    #[test]
    fn saving_a_file_needs_a_writable_folder_of_that_workspace() {
        let dir = tempfile::tempdir().unwrap();
        let store = forge_core::store::Store::open(&dir.path().join("forge.sqlite")).unwrap();
        let (a, b, c) = (
            dir.path().join("a"),
            dir.path().join("b"),
            dir.path().join("c"),
        );
        for (d, text) in [(&a, "a"), (&b, "b"), (&c, "c")] {
            std::fs::create_dir_all(d).unwrap();
            std::fs::write(d.join("f.txt"), text).unwrap();
        }
        let wa = workspace(&store, "A", &a, false);
        let wb = workspace(&store, "B", &b, false);
        let wc = workspace(&store, "C", &c, true);
        let (fa, fb, fc) = (&wa.folders[0].id, &wb.folders[0].id, &wc.folders[0].id);

        write_workspace_file(&store, &wa.id, fa, "f.txt", "saved", None).unwrap();
        assert_eq!(std::fs::read_to_string(a.join("f.txt")).unwrap(), "saved");
        // Another workspace's folder, a read-only folder, and an escaping path.
        assert!(write_workspace_file(&store, &wa.id, fb, "f.txt", "x", None).is_err());
        assert!(write_workspace_file(&store, &wc.id, fc, "f.txt", "x", None).is_err());
        assert!(write_workspace_file(&store, &wa.id, fa, "../b/f.txt", "x", None).is_err());
        assert_eq!(std::fs::read_to_string(b.join("f.txt")).unwrap(), "b");
        assert_eq!(std::fs::read_to_string(c.join("f.txt")).unwrap(), "c");
    }

    #[test]
    fn linking_a_pr_to_a_chat_that_is_gone_is_an_error_gh_create_pr_ignores() {
        let dir = tempfile::tempdir().unwrap();
        let chats = ChatStore::open(&dir.path().join("chats.sqlite")).unwrap();
        // `gh_create_pr` logs this and still returns the PR.
        assert!(link_pr(&chats, "gone", &pr()).is_err());
    }

    // ---- Deleting a workspace (CONF-2) ----

    struct NoSink;
    impl tauri_plugin_voltron_chat::supervisor::Sink for NoSink {
        fn event(&self, _: &str, _: &tauri_plugin_voltron_chat::store::StoredEvent) {}
        fn chat(&self, _: &tauri_plugin_voltron_chat::store::Chat) {}
        fn access(&self, _: &str, _: &tauri_plugin_voltron_chat::supervisor::AccessRequest) {}
        fn access_resolved(&self, _: &str, _: &str) {}
    }
    impl tauri_plugin_voltron_terminal::pty::TermSink for NoSink {
        fn output(&self, _: &str, _: &str, _: u64) {}
        fn exit(&self, _: &str, _: Option<i32>) {}
    }

    #[test]
    fn delete_workspace_cascade_removes_scoped_chats_and_events_only() {
        use std::sync::Arc;
        use tauri_plugin_voltron_chat::events::ChatEvent;
        use tauri_plugin_voltron_terminal::pty::{OpenSpec, PtyManager};
        let dir = tempfile::tempdir().unwrap();
        let store = forge_core::store::Store::open(&dir.path().join("forge.db")).unwrap();
        let workspace = |name: &str| {
            store
                .create_workspace(NewWorkspace {
                    name: name.into(),
                    folders: vec![NewFolder {
                        path: dir.path().to_path_buf(),
                        read_only: false,
                    }],
                    model_override: None,
                    dev_command: None,
                    require_signed: false,
                    notes: Vec::new(),
                })
                .unwrap()
                .id
        };
        let (gone, kept) = (workspace("Gone"), workspace("Kept"));
        let chat_store = Arc::new(ChatStore::open(&dir.path().join("chats.sqlite")).unwrap());
        let supervisor = tauri_plugin_voltron_chat::supervisor::Supervisor::new(
            chat_store.clone(),
            Arc::new(NoSink),
            Arc::new(tauri_plugin_voltron_chat::hooks::DefaultHooks),
        );
        let chats = Chats(Arc::new(supervisor), chat_store.clone());
        let said = ChatEvent::TextDone { text: "hi".into() };
        let mut ids = std::collections::HashMap::new();
        for ws in [&gone, &kept] {
            let a = chat_store
                .create_chat(ws, "claude-code", None, &[])
                .unwrap();
            let b = chat_store.create_chat(ws, "codex", None, &[]).unwrap();
            for c in [&a, &b] {
                chat_store.append_event(&c.id, &said).unwrap();
            }
            ids.insert(ws.clone(), [a.id, b.id]);
        }
        let terminals = PtyManager::new(Arc::new(NoSink));
        // No `sleep 300` is left behind, even if an assertion fails.
        struct CloseAll<'a>(&'a PtyManager);
        impl Drop for CloseAll<'_> {
            fn drop(&mut self) {
                self.0.close_all();
            }
        }
        let _cleanup = CloseAll(&terminals);
        let open = |scope: &str| {
            terminals
                .open(OpenSpec {
                    scope: scope.into(),
                    cwd: dir.path().to_path_buf(),
                    command: Some("sleep 300".into()),
                    shell: Some("/bin/sh".into()),
                    path_env: "/usr/bin:/bin".into(),
                })
                .unwrap()
        };
        let (shell_gone, shell_kept) = (open(&gone), open(&kept));
        let watchers = std::sync::Mutex::new(std::collections::HashMap::new());

        delete_workspace_cascade(&store, &chats, &terminals, &watchers, &gone).unwrap();

        assert!(store.get_workspace(&gone).is_err(), "workspace kept");
        assert!(chat_store.list_chats(&gone).unwrap().is_empty());
        for id in &ids[&gone] {
            assert!(chat_store.get_chat(id).is_err());
            assert!(chat_store.events_after(id, 0).unwrap().is_empty());
        }
        assert!(store.get_workspace(&kept).is_ok());
        assert_eq!(chat_store.list_chats(&kept).unwrap().len(), 2);
        for id in &ids[&kept] {
            assert_eq!(chat_store.events_after(id, 0).unwrap().len(), 1);
        }
        assert!(terminals.list(&gone).is_empty());
        assert_eq!(terminals.list(&kept).len(), 1);
        let _ = (shell_gone, shell_kept);
    }
}
