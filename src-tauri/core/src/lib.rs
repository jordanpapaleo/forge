//! Forge core: store, agent runtimes and the event model. No Tauri dependency.

pub mod agents_config;
pub mod attachments;
pub mod connections;
pub mod env;
pub mod events;
pub mod family_theme;
pub mod files;
pub mod folder_meta;
pub mod git;
pub mod github;
pub mod mcp;
pub mod notes;
pub mod pty;
pub mod runtime;
pub mod secrets;
pub mod store;
pub mod supervisor;
pub mod views;
pub mod vscode;
pub mod watch;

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
