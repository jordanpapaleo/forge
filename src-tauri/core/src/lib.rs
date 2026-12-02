//! Forge core: store, agent runtimes and the event model. No Tauri dependency.

pub mod agents_config;
pub mod attachments;
pub mod env;
pub mod events;
pub mod family_theme;
pub mod files;
pub mod folder_meta;
pub mod git;
pub mod github;
pub mod pty;
pub mod runtime;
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
    #[test]
    fn version_matches_cargo() {
        assert_eq!(super::version(), "0.1.0");
    }
}
