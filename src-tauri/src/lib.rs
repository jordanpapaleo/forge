//! Forge.app: window and commands. Chats run in `tauri-plugin-voltron-chat`
//! with Forge's hooks (`hooks.rs`).

mod commands;
pub mod hooks;
mod state;
mod update_check;
mod workspace_files;

use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::time::Duration;

use tauri::menu::{Menu, MenuItem, MenuItemKind, Submenu};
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
        // Workspace images for Markdown previews (see `workspace_files`).
        .register_asynchronous_uri_scheme_protocol(
            workspace_files::SCHEME,
            |ctx, request, responder| {
                let app = ctx.app_handle().clone();
                let path = request.uri().path().to_string();
                tauri::async_runtime::spawn_blocking(move || {
                    let response = match app.try_state::<state::AppState>() {
                        Some(state) => {
                            let home = app.path().home_dir().ok();
                            let env_home = std::env::var_os("HOME").map(std::path::PathBuf::from);
                            let homes =
                                workspace_files::home_guards(home.as_deref(), env_home.as_deref());
                            workspace_files::respond(&state.store, &path, &homes)
                        }
                        None => tauri::http::Response::builder()
                            .status(tauri::http::StatusCode::SERVICE_UNAVAILABLE)
                            .body(Vec::new())
                            .expect("a valid response"),
                    };
                    responder.respond(response);
                });
            },
        )
        .setup(move |app| {
            let state = state::AppState::open(app.handle(), &app_hooks)?;
            app.manage(state);
            app.set_menu(app_menu(app.handle())?)?;
            Ok(())
        })
        .manage(QuitGate::default())
        .on_menu_event(|app, event| {
            if event.id() == CHECK_FOR_UPDATES {
                let _ = app.emit("check-for-updates", ());
            } else if event.id() == QUIT {
                request_quit(app);
            }
        })
        .invoke_handler(tauri::generate_handler![
            commands::theme_get,
            commands::theme_set,
            commands::workspaces_list,
            commands::workspace_create,
            commands::workspace_rename,
            commands::workspace_reorder,
            commands::workspace_set_pinned,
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
            commands::file_write,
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
            app_quit,
            quit_ack,
        ])
        .build(tauri::generate_context!())
        .expect("error while building Forge");
    app.run(|app, event| {
        // A programmatic exit (`AppHandle::exit`, the process plugin's `exit`)
        // asks the window about unsaved edits first, like Quit. Exits after the
        // last window closed (`code: None`) were already asked by the window.
        if let RunEvent::ExitRequested { code, api, .. } = &event {
            let confirmed = app.state::<QuitGate>().confirmed.load(Ordering::SeqCst);
            let has_window = app.get_webview_window("main").is_some();
            if should_ask_before_exit(*code, confirmed, has_window) {
                api.prevent_exit();
                request_quit(app);
            }
        }
    });
}

const QUIT: &str = "quit";
/// Sent to the window (with a request number): acknowledge with `quit_ack`,
/// ask about unsaved edits, then call `app_quit`.
const QUIT_REQUESTED: &str = "forge://quit-requested";

/// How long the window has to say it heard a quit request before Forge quits
/// anyway (its JS isn't listening yet, e.g. while booting or reloading: then
/// nothing can be unsaved).
const QUIT_ACK_TIMEOUT: Duration = Duration::from_millis(1500);

/// Quitting: `confirmed` once the window agreed (or there's no window to ask);
/// quit requests are numbered, and the window acknowledges each by number.
#[derive(Default)]
struct QuitGate {
    confirmed: AtomicBool,
    requested: AtomicU64,
    acked: AtomicU64,
}

/// Whether an exit must wait for the window's answer: only a programmatic
/// exit (it has a code), not yet confirmed, with a window there to answer. A
/// restart (the updater's relaunch) already asked before installing.
fn should_ask_before_exit(code: Option<i32>, confirmed: bool, has_window: bool) -> bool {
    match code {
        None | Some(tauri::RESTART_EXIT_CODE) => false,
        Some(_) => !confirmed && has_window,
    }
}

/// Whether quit request `request` went unacknowledged (the window isn't listening).
fn quit_unanswered(acked: u64, request: u64) -> bool {
    acked < request
}

/// Quit (⌘Q, the menu): the window acknowledges, asks about unsaved Files
/// edits and calls `app_quit`. With no window, or no acknowledgement within
/// `QUIT_ACK_TIMEOUT`, nothing can be asked, so it quits.
fn request_quit<R: tauri::Runtime>(app: &tauri::AppHandle<R>) {
    if app.get_webview_window("main").is_none() {
        return quit_now(app);
    }
    let request = app
        .state::<QuitGate>()
        .requested
        .fetch_add(1, Ordering::SeqCst)
        + 1;
    if app.emit_to("main", QUIT_REQUESTED, request).is_err() {
        return quit_now(app);
    }
    let app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(QUIT_ACK_TIMEOUT);
        let acked = app.state::<QuitGate>().acked.load(Ordering::SeqCst);
        if quit_unanswered(acked, request) {
            quit_now(&app);
        }
    });
}

fn quit_now<R: tauri::Runtime>(app: &tauri::AppHandle<R>) {
    app.state::<QuitGate>()
        .confirmed
        .store(true, Ordering::SeqCst);
    app.exit(0);
}

/// The window heard quit request `request` (it's asking the user now).
#[tauri::command]
fn quit_ack<R: tauri::Runtime>(app: tauri::AppHandle<R>, request: u64) {
    app.state::<QuitGate>()
        .acked
        .fetch_max(request, Ordering::SeqCst);
}

/// The window agreed to quit (nothing unsaved, or the user discarded it).
#[tauri::command]
fn app_quit<R: tauri::Runtime>(app: tauri::AppHandle<R>) {
    quit_now(&app);
}

const CHECK_FOR_UPDATES: &str = "check_for_updates";

/// The standard menu, with Check for Updates… after About in the app menu,
/// and Quit (⌘Q) as Forge's own item: the predefined one ends the app at once
/// (macOS `terminate:`), without asking about unsaved edits.
fn app_menu(app: &tauri::AppHandle) -> tauri::Result<Menu<tauri::Wry>> {
    let menu = Menu::default(app)?;
    for item in menu.items()? {
        if let Some(submenu) = item.as_submenu() {
            replace_quit(app, submenu)?;
        }
    }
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

/// Swaps a submenu's predefined Quit for a `QUIT` item in the same place.
fn replace_quit(app: &tauri::AppHandle, submenu: &Submenu<tauri::Wry>) -> tauri::Result<()> {
    for (index, item) in submenu.items()?.into_iter().enumerate() {
        let MenuItemKind::Predefined(predefined) = &item else {
            continue;
        };
        let text = predefined.text()?;
        if !text.starts_with("Quit") {
            continue;
        }
        submenu.remove(predefined)?;
        let quit = MenuItem::with_id(app, QUIT, text, true, Some("CmdOrCtrl+Q"))?;
        submenu.insert(&quit, index)?;
        return Ok(());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{quit_unanswered, should_ask_before_exit};

    #[test]
    fn only_unconfirmed_programmatic_exits_with_a_window_ask_first() {
        // `AppHandle::exit` / the process plugin's `exit` before the window agreed.
        assert!(should_ask_before_exit(Some(0), false, true));
        // After `app_quit` (the window agreed), the exit goes ahead.
        assert!(!should_ask_before_exit(Some(0), true, true));
        // No window to ask (it closed, or never opened): never block quitting.
        assert!(!should_ask_before_exit(Some(0), false, false));
        // The last window closed: its close was already asked.
        assert!(!should_ask_before_exit(None, false, true));
        // The updater's relaunch: asked before installing, so never twice.
        assert!(!should_ask_before_exit(
            Some(tauri::RESTART_EXIT_CODE),
            false,
            true
        ));
    }

    #[test]
    fn a_quit_request_the_window_never_acknowledged_falls_back_to_quitting() {
        assert!(quit_unanswered(0, 1));
        assert!(quit_unanswered(1, 2));
        assert!(!quit_unanswered(1, 1));
        // A later acknowledgement covers earlier requests.
        assert!(!quit_unanswered(3, 2));
    }
}
