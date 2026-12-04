//! Forge.app: window and commands. Chats run in `tauri-plugin-voltron-chat`
//! with Forge's hooks (`hooks.rs`).

mod commands;
pub mod hooks;
mod state;
mod update_check;

use tauri::menu::{Menu, MenuItem};
use tauri::{Emitter, Manager};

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
    // Forge's hooks reach the chat plugin before Forge's store is open (plugins
    // are set up first); `AppState::open` fills them in.
    let hooks = std::sync::Arc::new(hooks::LateHooks::default());
    let app_hooks = hooks.clone();
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        // Shells for the Terminal tool; it ends every session itself when Forge quits.
        .plugin(tauri_plugin_voltron_terminal::init())
        // Chats: runtimes, supervisor and chats.sqlite. It ends every agent
        // itself when Forge quits.
        .plugin(tauri_plugin_voltron_chat::init_with(hooks))
        .setup(move |app| {
            let state = state::AppState::open(app.handle(), &app_hooks)?;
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
            commands::settings_get,
            commands::settings_set,
            commands::workspace_open_in_vscode,
            commands::notes_inspect,
            commands::todos_list,
            commands::todo_add,
            commands::todo_set_status,
            commands::git_changes,
            commands::git_file_diff,
            commands::git_commit_push,
            commands::files_list,
            commands::file_preview,
            commands::file_open_in_vscode,
            commands::workspace_watch,
            commands::workspace_unwatch,
            commands::gh_status,
            commands::gh_pr,
            commands::gh_recent_prs,
            commands::gh_review_comments,
            commands::gh_create_pr,
            commands::git_push,
            commands::git_branch_info,
            commands::git_commits_since,
            commands::gh_sign_in,
            update_check::fetch_update_document,
        ])
        .build(tauri::generate_context!())
        .expect("error while building Forge");
    app.run(|_, _| {});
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
