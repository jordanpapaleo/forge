//! Forge.app: window, commands and the agent process supervisor.

mod commands;
mod state;
mod update_check;

use tauri::menu::{Menu, MenuItem};
use tauri::{Emitter, Manager, RunEvent};

/// Serves Forge's To do tools on stdin/stdout for one workspace (see
/// `forge_core::mcp`). Returns the process exit code.
pub fn run_todo_server() -> i32 {
    use forge_core::mcp;
    let (Ok(db), Ok(workspace_id)) = (
        std::env::var(mcp::ENV_DB),
        std::env::var(mcp::ENV_WORKSPACE),
    ) else {
        eprintln!(
            "forge: {} and {} must be set",
            mcp::ENV_DB,
            mcp::ENV_WORKSPACE
        );
        return 2;
    };
    let store = match forge_core::store::Store::open(std::path::Path::new(&db)) {
        Ok(s) => s,
        Err(e) => {
            eprintln!("forge: can't open {db}: {e}");
            return 1;
        }
    };
    let scope = mcp::Scope {
        workspace_id,
        chat_id: std::env::var(mcp::ENV_CHAT).ok().filter(|c| !c.is_empty()),
    };
    mcp::serve(
        &store,
        &scope,
        std::io::stdin().lock(),
        std::io::stdout().lock(),
    );
    0
}

pub fn run() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(|app| {
            let state = state::AppState::open(app.handle())?;
            app.manage(state);
            app.set_menu(app_menu(app.handle())?)?;
            Ok(())
        })
        .on_menu_event(|app, event| {
            if event.id() == CHECK_FOR_UPDATES {
                let _ = app.emit("check-for-updates", ());
            }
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
            commands::notes_inspect,
            commands::todos_list,
            commands::todo_add,
            commands::todo_set_status,
            commands::connections_list,
            commands::connection_test,
            commands::connection_save,
            commands::connection_delete,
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
            update_check::fetch_update_document,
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

const CHECK_FOR_UPDATES: &str = "check_for_updates";

/// The standard menu, with Check for Updates… after About in the app menu.
fn app_menu(app: &tauri::AppHandle) -> tauri::Result<Menu<tauri::Wry>> {
    let menu = Menu::default(app)?;
    if let Some(app_submenu) = menu.items()?.first().and_then(|i| i.as_submenu().cloned()) {
        let item = MenuItem::with_id(
            app,
            CHECK_FOR_UPDATES,
            "Check for Updates…",
            true,
            None::<&str>,
        )?;
        app_submenu.insert(&item, 1)?;
    }
    Ok(menu)
}
