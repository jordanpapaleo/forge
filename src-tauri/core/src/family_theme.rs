//! The theme shared by Forge, Helm and Judgement: one small JSON file,
//! `{ "themeId": "<id>" }`, so picking a theme in one app matches the others.

use std::io;
use std::path::Path;

/// Reads the shared theme id. `None` when the file is missing or unreadable,
/// so callers fall back to their default and never crash on a bad file.
pub fn read(path: &Path) -> Option<String> {
    let text = std::fs::read_to_string(path).ok()?;
    let value: serde_json::Value = serde_json::from_str(&text).ok()?;
    let id = value.get("themeId")?.as_str()?.trim();
    (!id.is_empty()).then(|| id.to_string())
}

/// Writes the shared theme id atomically (temp file + rename), creating the
/// parent directory when needed.
pub fn write(path: &Path, theme_id: &str) -> io::Result<()> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let body = serde_json::json!({ "themeId": theme_id }).to_string();
    let tmp = path.with_extension("json.tmp");
    std::fs::write(&tmp, body)?;
    std::fs::rename(&tmp, path)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn read_missing_returns_none() {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(read(&dir.path().join("theme.json")), None);
    }

    #[test]
    fn read_garbage_returns_none() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("theme.json");
        std::fs::write(&p, "not json {").unwrap();
        assert_eq!(read(&p), None);
    }

    #[test]
    fn write_then_read_roundtrips() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("theme.json");
        write(&p, "nord").unwrap();
        assert_eq!(read(&p), Some("nord".to_string()));
    }

    #[test]
    fn write_creates_parent_dir() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("family").join("theme.json");
        write(&p, "dracula").unwrap();
        assert_eq!(read(&p), Some("dracula".to_string()));
    }
}
