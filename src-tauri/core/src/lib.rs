//! Forge core: workspaces, To do, Git, GitHub and files. No Tauri dependency.
//! Chats (runtimes, events, supervisor) live in `tauri-plugin-voltron-chat`.

pub mod family_theme;
pub mod files;
pub mod folder_meta;
pub mod git;
pub mod github;
pub mod mcp;
pub mod notes;
pub mod store;
pub mod views;
pub mod vscode;
pub mod watch;

/// The login-shell PATH helpers, shared with Voltron UI.
pub use voltron_env as env;

/// The crate version, shared by the app and its tests.
pub fn version() -> &'static str {
    env!("CARGO_PKG_VERSION")
}

#[cfg(test)]
mod tests {
    /// release.sh bumps package.json, tauri.conf.json and Cargo.toml together.
    #[test]
    fn version_matches_package_json_and_tauri_conf() {
        for (file, text) in [
            ("package.json", include_str!("../../../package.json")),
            ("tauri.conf.json", include_str!("../../tauri.conf.json")),
        ] {
            let json: serde_json::Value = serde_json::from_str(text).unwrap();
            assert_eq!(json["version"], super::version(), "{file}");
        }
    }
}
