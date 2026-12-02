//! The Files tab (W11): one directory level at a time (lazy), every file
//! including hidden and `.gitignore`d ones (marked `ignored`), plus a capped
//! read-only preview. Git's own `.git` folder stays out.

use std::io::Read;
use std::path::{Path, PathBuf};

use serde::Serialize;
use ts_rs::TS;

const PREVIEW_BYTES: usize = 256 * 1024;

#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Entry {
    pub name: String,
    /// Relative to the folder root, `/`-separated.
    pub rel_path: String,
    pub is_dir: bool,
    /// Matched by a `.gitignore` (the UI dims it).
    pub ignored: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Preview {
    pub text: Option<String>,
    pub binary: bool,
    pub truncated: bool,
}

/// `root/rel`, refusing anything that resolves outside `root`.
fn inside(root: &Path, rel: &str) -> Result<PathBuf, String> {
    let root = root.canonicalize().map_err(|e| e.to_string())?;
    let path = root
        .join(rel)
        .canonicalize()
        .map_err(|e| format!("{rel}: {e}"))?;
    if path.starts_with(&root) {
        Ok(path)
    } else {
        Err("That path is outside the folder.".into())
    }
}

pub fn list_dir(root: &Path, rel: &str) -> Result<Vec<Entry>, String> {
    let dir = inside(root, rel)?;
    let real_root = root.canonicalize().map_err(|e| e.to_string())?;
    let level = |filtered: bool| {
        ignore::WalkBuilder::new(&dir)
            .max_depth(Some(1))
            .standard_filters(filtered)
            .hidden(false)
            .filter_entry(|e| e.file_name() != ".git")
            .build()
            .filter_map(Result::ok)
            .filter(|e| e.depth() == 1)
    };
    // What git would show; everything else at this level is ignored.
    let kept: std::collections::HashSet<PathBuf> =
        level(true).map(|e| e.path().to_path_buf()).collect();
    let mut entries: Vec<Entry> = level(false)
        .map(|e| {
            let rel_path = e
                .path()
                .strip_prefix(&real_root)
                .unwrap_or(e.path())
                .to_string_lossy()
                .replace('\\', "/");
            Entry {
                name: e.file_name().to_string_lossy().into_owned(),
                rel_path,
                is_dir: e.file_type().is_some_and(|t| t.is_dir()),
                ignored: !kept.contains(e.path()),
            }
        })
        .collect();
    entries.sort_by(|a, b| {
        b.is_dir
            .cmp(&a.is_dir)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });
    Ok(entries)
}

pub fn preview(root: &Path, rel: &str) -> Result<Preview, String> {
    let path = inside(root, rel)?;
    let mut file = std::fs::File::open(&path).map_err(|e| e.to_string())?;
    let mut buf = Vec::with_capacity(PREVIEW_BYTES.min(64 * 1024));
    file.by_ref()
        .take(PREVIEW_BYTES as u64 + 1)
        .read_to_end(&mut buf)
        .map_err(|e| e.to_string())?;
    if buf.iter().take(8192).any(|b| *b == 0) {
        return Ok(Preview {
            text: None,
            binary: true,
            truncated: false,
        });
    }
    let truncated = buf.len() > PREVIEW_BYTES;
    buf.truncate(PREVIEW_BYTES);
    Ok(Preview {
        text: Some(String::from_utf8_lossy(&buf).into_owned()),
        binary: false,
        truncated,
    })
}
