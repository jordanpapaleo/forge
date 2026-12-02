//! Forge core: store, agent runtimes and the event model. No Tauri dependency.

pub mod attachments;
pub mod env;
pub mod events;
pub mod family_theme;
pub mod folder_meta;
pub mod runtime;
pub mod store;
pub mod supervisor;
pub mod views;
pub mod vscode;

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
