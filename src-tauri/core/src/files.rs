//! The Files tab (W11): one directory level at a time (lazy), every file
//! including hidden and `.gitignore`d ones (marked `ignored`), a capped
//! preview, and saving an existing file inside its folder (the editor's ⌘S).
//! Git's own `.git` folder stays out.

use std::io::Read;
use std::path::{Component, Path, PathBuf};

use serde::Serialize;
use ts_rs::TS;

/// `write`'s error when the file isn't the version the editor loaded.
/// KEEP IN SYNC with `CHANGED_ON_DISK` in `src/lib/code-backend.ts`.
pub const CHANGED_ON_DISK: &str = "The file changed on disk since it was opened.";

/// One lock per canonical file, so concurrent saves (also through symlink
/// aliases) run the version check, temp write and rename one at a time.
fn save_lock(canonical: &Path) -> std::sync::Arc<std::sync::Mutex<()>> {
    use std::collections::HashMap;
    use std::sync::{Arc, Mutex, OnceLock};
    static LOCKS: OnceLock<Mutex<HashMap<PathBuf, Arc<Mutex<()>>>>> = OnceLock::new();
    let mut locks = LOCKS
        .get_or_init(Default::default)
        .lock()
        .unwrap_or_else(|e| e.into_inner());
    // Drop locks no save holds any more, so the map stays small.
    locks.retain(|_, lock| Arc::strong_count(lock) > 1);
    // Lowercased, so case variants share a lock on case-insensitive volumes
    // (macOS's canonicalize already returns the on-disk case; Linux casefold
    // folders don't). On case-sensitive ones, `A` and `a` merely share one.
    let key = PathBuf::from(canonical.to_string_lossy().to_lowercase());
    locks.entry(key).or_default().clone()
}

/// Files up to this size come whole (and can be edited); larger ones are cut.
const PREVIEW_BYTES: usize = 1024 * 1024;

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
    /// Not valid UTF-8, so `text` replaced some bytes (the editor won't save it).
    pub lossy: bool,
    /// The whole file's version (see `version_of`); none when cut or binary.
    pub version: Option<String>,
}

/// A file's version: its length and FNV-1a hash, so a save can tell whether
/// the file changed since it was read (mtimes can repeat within a tick).
pub fn version_of(bytes: &[u8]) -> String {
    let hash = bytes.iter().fold(0xcbf2_9ce4_8422_2325_u64, |h, b| {
        (h ^ u64::from(*b)).wrapping_mul(0x0000_0100_0000_01b3)
    });
    format!("{}-{hash:016x}", bytes.len())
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
            lossy: false,
            version: None,
        });
    }
    let truncated = buf.len() > PREVIEW_BYTES;
    buf.truncate(PREVIEW_BYTES);
    let version = (!truncated).then(|| version_of(&buf));
    let (text, lossy) = match String::from_utf8(buf) {
        Ok(text) => (text, false),
        // A cut can split a character; only a whole file counts as lossy.
        Err(e) => (
            String::from_utf8_lossy(e.as_bytes()).into_owned(),
            !truncated,
        ),
    };
    Ok(Preview {
        text: Some(text),
        binary: false,
        truncated,
        lossy,
        version,
    })
}

/// Saves `contents` over an existing file at `root/rel`. Refuses anything that
/// isn't a plain relative path (absolute, `..`) or that resolves outside
/// `root` (symlinks), and never creates files. Atomic: writes a temp file
/// beside the target (keeping its permissions), then renames it over.
/// A symlink inside `root` to a file inside `root` updates that file.
///
/// With `expected` (a `Preview::version`), refuses with `CHANGED_ON_DISK` when
/// the file no longer matches it; `None` overwrites. Returns the new version.
pub fn write(
    root: &Path,
    rel: &str,
    contents: &str,
    expected: Option<&str>,
) -> Result<String, String> {
    let plain = !rel.is_empty()
        && Path::new(rel)
            .components()
            .all(|c| matches!(c, Component::Normal(_) | Component::CurDir));
    if !plain {
        return Err("That path is outside the folder.".into());
    }
    let target = inside(root, rel)?;
    // Git's internals stay out, as in `list_dir` (also through a symlink).
    let real_root = root.canonicalize().map_err(|e| e.to_string())?;
    // Any case: on case-insensitive file systems `.GIT` is the same folder.
    let in_git = |p: &Path| {
        p.components()
            .any(|c| c.as_os_str().to_string_lossy().eq_ignore_ascii_case(".git"))
    };
    if in_git(Path::new(rel)) || in_git(target.strip_prefix(&real_root).unwrap_or(&target)) {
        return Err("Files inside .git can't be edited here.".into());
    }
    // `target` is canonical, so every alias of the file takes the same lock.
    let lock = save_lock(&target);
    let _guard = lock.lock().unwrap_or_else(|e| e.into_inner());
    let meta = std::fs::metadata(&target).map_err(|e| e.to_string())?;
    if !meta.is_file() {
        return Err(format!("{rel} isn't a file."));
    }
    if meta.permissions().readonly() {
        return Err(format!("{rel} is read-only on disk."));
    }
    if let Some(expected) = expected {
        // Only files up to the preview cap have versions; a bigger one changed.
        if meta.len() > PREVIEW_BYTES as u64 {
            return Err(CHANGED_ON_DISK.into());
        }
        let on_disk = std::fs::read(&target).map_err(|e| e.to_string())?;
        if version_of(&on_disk) != expected {
            return Err(CHANGED_ON_DISK.into());
        }
    }
    let dir = target.parent().ok_or("That path has no folder.")?;
    let name = target
        .file_name()
        .ok_or("That path has no file name.")?
        .to_string_lossy();
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let tmp = dir.join(format!(".{name}.forge-{}-{stamp}.tmp", std::process::id()));
    let result = (|| {
        let mut file = std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&tmp)?;
        std::io::Write::write_all(&mut file, contents.as_bytes())?;
        file.set_permissions(meta.permissions())?;
        file.sync_all()?;
        std::fs::rename(&tmp, &target)
    })();
    if result.is_err() {
        let _ = std::fs::remove_file(&tmp);
    }
    result.map_err(|e| e.to_string())?;
    Ok(version_of(contents.as_bytes()))
}
