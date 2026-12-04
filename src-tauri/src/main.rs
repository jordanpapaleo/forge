// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // `Forge --voltron-chat-mcp`: the chat plugin's folder-access tool server.
    if tauri_plugin_voltron_chat::mcp::maybe_run() {
        return;
    }
    // `Forge --mcp-todos`: the To do tool server an agent starts (no window).
    if std::env::args().nth(1).as_deref() == Some(forge_core::mcp::ARG) {
        std::process::exit(forge_app_lib::run_todo_server());
    }
    forge_app_lib::run()
}
