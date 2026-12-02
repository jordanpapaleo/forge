//! What the UI shows next to a folder: whether it still exists and its git branch.

use std::path::Path;
use std::process::Command;

use serde::Serialize;
use ts_rs::TS;

#[derive(Debug, Clone, Serialize, TS, PartialEq)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct FolderMeta {
    pub exists: bool,
    pub git_branch: Option<String>,
}

/// Inspects a folder. `git_branch` is `None` for non-repos, missing folders,
/// or when `git` isn't available.
pub fn inspect(path: &Path) -> FolderMeta {
    if !path.is_dir() {
        return FolderMeta {
            exists: false,
            git_branch: None,
        };
    }
    // `symbolic-ref` works on a fresh repo with no commits; a detached HEAD
    // falls back to the short commit hash.
    let branch = git_out(path, &["symbolic-ref", "--short", "-q", "HEAD"])
        .or_else(|| git_out(path, &["rev-parse", "--short", "HEAD"]));
    FolderMeta {
        exists: true,
        git_branch: branch,
    }
}

fn git_out(dir: &Path, args: &[&str]) -> Option<String> {
    let out = Command::new("git")
        .arg("-C")
        .arg(dir)
        .args(args)
        .output()
        .ok()?;
    if !out.status.success() {
        return None;
    }
    let text = String::from_utf8_lossy(&out.stdout).trim().to_string();
    (!text.is_empty()).then_some(text)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn git(dir: &Path, args: &[&str]) {
        let ok = Command::new("git")
            .arg("-C")
            .arg(dir)
            .args(args)
            .output()
            .unwrap()
            .status
            .success();
        assert!(ok, "git {args:?} failed");
    }

    #[test]
    fn non_git_dir_has_no_branch() {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(
            inspect(dir.path()),
            FolderMeta {
                exists: true,
                git_branch: None
            }
        );
    }

    #[test]
    fn git_dir_reports_branch() {
        let dir = tempfile::tempdir().unwrap();
        git(dir.path(), &["init", "-q"]);
        git(dir.path(), &["checkout", "-q", "-b", "feature-x"]);
        assert_eq!(inspect(dir.path()).git_branch.as_deref(), Some("feature-x"));
    }

    #[test]
    fn missing_dir_exists_false() {
        let dir = tempfile::tempdir().unwrap();
        let meta = inspect(&dir.path().join("nope"));
        assert!(!meta.exists);
        assert_eq!(meta.git_branch, None);
    }
}
