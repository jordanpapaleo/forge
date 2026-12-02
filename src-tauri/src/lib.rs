//! Forge.app: window, commands and the agent process supervisor.

mod commands;
mod state;

use tauri::{Manager, RunEvent};

pub fn run() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            let state = state::AppState::open(app.handle())?;
            app.manage(state);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::theme_get,
            commands::theme_set,
            commands::workspaces_list,
            commands::workspace_create,
            commands::workspace_rename,
            commands::workspace_update,
            commands::workspace_delete,
            commands::folder_add,
            commands::folder_remove,
            commands::folder_set_read_only,
            commands::chat_delete,
            commands::chats_list,
            commands::chat_create,
            commands::chat_rename,
            commands::settings_get,
            commands::settings_set,
            commands::attachment_save,
            commands::chat_send,
            commands::chat_stop,
            commands::chat_events,
            commands::workspace_open_in_vscode,
            commands::claude_status,
            commands::codex_status,
            commands::chat_set_runtime,
            commands::codex_sign_in,
            commands::codex_sign_in_cancel,
            commands::codex_sign_in_url,
            commands::git_changes,
            commands::git_file_diff,
            commands::git_commit_push,
            commands::term_open,
            commands::term_write,
            commands::term_resize,
            commands::term_close,
            commands::term_list,
            commands::term_buffer,
            commands::files_list,
            commands::file_preview,
            commands::file_open_in_vscode,
            commands::workspace_watch,
            commands::workspace_unwatch,
            commands::agents_config,
            commands::agents_reload,
            commands::gh_status,
            commands::gh_pr,
            commands::gh_recent_prs,
            commands::gh_review_comments,
            commands::gh_create_pr,
            commands::git_push,
            commands::git_branch_info,
            commands::git_commits_since,
            commands::gh_sign_in,
            commands::chat_set_pr,
        ])
        .build(tauri::generate_context!())
        .expect("error while building Forge");
    app.run(|app, event| {
        // No orphaned `claude` processes when Forge quits.
        if let RunEvent::Exit = event {
            if let Some(state) = app.try_state::<state::AppState>() {
                state.supervisor.shutdown_all();
                state.pty.close_all();
                if let Some(login) = state.codex_login.lock().unwrap().take() {
                    login.cancel();
                }
            }
        }
    });
}
