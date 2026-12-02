//! Git status, diffs and commit & push for the Changes tab (W9), via the
//! `git` CLI. Output is read with `-z` so paths with spaces or unicode are
//! exact. Every call is capped by a timeout.

use std::path::Path;
use std::process::Command;
use std::time::Duration;

use serde::Serialize;
use ts_rs::TS;

const TIMEOUT: Duration = Duration::from_secs(10);
const PUSH_TIMEOUT: Duration = Duration::from_secs(60);
const MAX_DIFF_LINES: usize = 2000;
/// Git's well-known empty tree, for diffs in a repo with no commits yet.
const EMPTY_TREE: &str = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[ts(export)]
pub enum ChangeStatus {
    Added,
    Modified,
    Deleted,
    Renamed,
    Untracked,
}

#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct FileChange {
    /// Relative to the folder.
    pub path: String,
    pub status: ChangeStatus,
    pub old_path: Option<String>,
    pub added: u32,
    pub removed: u32,
    pub binary: bool,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct FolderChanges {
    pub is_repo: bool,
    pub branch: Option<String>,
    pub ahead: u32,
    pub files: Vec<FileChange>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[ts(export)]
pub enum LineKind {
    Add,
    Del,
    Ctx,
}

#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct DiffLine {
    pub kind: LineKind,
    pub old_no: Option<u32>,
    pub new_no: Option<u32>,
    pub text: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Hunk {
    pub header: String,
    pub lines: Vec<DiffLine>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct FileDiff {
    pub hunks: Vec<Hunk>,
    pub truncated: bool,
    pub binary: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct CommitResult {
    pub commit: String,
    pub pushed: bool,
    pub push_error: Option<String>,
    /// The commit carries a signature (GitHub does the verifying).
    pub signed: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[ts(export)]
pub enum SigningFormat {
    Gpg,
    Ssh,
    X509,
}

/// How this repo's commits get signed, read from the effective git config.
/// Forge never signs: `git commit` does, through the user's setup.
#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct SigningInfo {
    /// `commit.gpgsign`
    pub enabled: bool,
    pub format: SigningFormat,
    /// The signing program, when configured (e.g. 1Password's op-ssh-sign).
    pub program: Option<String>,
    /// `user.signingkey` is set (the key itself is never read).
    pub key_configured: bool,
    pub one_password: bool,
}

pub fn signing(folder: &Path) -> SigningInfo {
    let get = |key: &str| git_text(folder, &["config", "--get", key]).filter(|v| !v.is_empty());
    let format = match get("gpg.format").as_deref() {
        Some("ssh") => SigningFormat::Ssh,
        Some("x509") => SigningFormat::X509,
        _ => SigningFormat::Gpg,
    };
    let program = match format {
        SigningFormat::Ssh => get("gpg.ssh.program"),
        SigningFormat::X509 => get("gpg.x509.program"),
        SigningFormat::Gpg => get("gpg.program"),
    };
    SigningInfo {
        // --type=bool so yes/on/1/True all read as true.
        enabled: git_text(
            folder,
            &["config", "--type=bool", "--get", "commit.gpgsign"],
        )
        .is_some_and(|v| v == "true"),
        format,
        one_password: program
            .as_deref()
            .is_some_and(|p| p.ends_with("op-ssh-sign")),
        program,
        key_configured: get("user.signingkey").is_some(),
    }
}

/// Whether a commit object carries a signature.
pub fn is_signed(folder: &Path, rev: &str) -> bool {
    git(folder, &["cat-file", "commit", rev], TIMEOUT)
        .filter(|o| o.ok)
        .is_some_and(|o| {
            String::from_utf8_lossy(&o.stdout)
                .lines()
                .take_while(|l| !l.is_empty())
                .any(|l| l.starts_with("gpgsig"))
        })
}

/// Turns git's signing failures into one clear message. A failing signer
/// often prints nothing itself; git then only says it couldn't write the
/// commit object, so that counts when signing is on.
fn signing_error(stderr: &str, signing_enabled: bool) -> Option<String> {
    let lower = stderr.to_lowercase();
    let named = ["failed to sign", "gpg failed", "ssh-keygen", "op-ssh-sign"]
        .iter()
        .any(|s| lower.contains(s));
    let object = signing_enabled && lower.contains("failed to write commit object");
    (named || object).then(|| {
        let detail = stderr
            .lines()
            .map(str::trim)
            .filter(|l| !l.is_empty() && *l != "error:")
            .collect::<Vec<_>>()
            .join(" ");
        format!(
            "Signing failed — the commit wasn't made. Check that your signing app (e.g. 1Password) is unlocked and allowed this commit. ({detail})"
        )
    })
}

struct Out {
    ok: bool,
    stdout: Vec<u8>,
    stderr: String,
}

fn git(folder: &Path, args: &[&str], timeout: Duration) -> Option<Out> {
    let mut cmd = Command::new("git");
    cmd.arg("-C")
        .arg(folder)
        .arg("--no-pager")
        .args(args)
        .env("GIT_OPTIONAL_LOCKS", "0")
        .env("GIT_TERMINAL_PROMPT", "0")
        // Paths are file names, never glob patterns ([id].tsx stays literal).
        .env("GIT_LITERAL_PATHSPECS", "1")
        // Hooks and credential helpers need the user's tools (node, gh).
        .env("PATH", crate::env::login_path());
    let (ok, stdout, stderr) = crate::env::run_with_timeout(&mut cmd, timeout)?;
    Some(Out { ok, stdout, stderr })
}

fn git_text(folder: &Path, args: &[&str]) -> Option<String> {
    git(folder, args, TIMEOUT)
        .filter(|o| o.ok)
        .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
}

fn is_repo(folder: &Path) -> bool {
    folder.is_dir()
        && git_text(folder, &["rev-parse", "--is-inside-work-tree"]).as_deref() == Some("true")
}

fn has_head(folder: &Path) -> bool {
    git(folder, &["rev-parse", "--verify", "-q", "HEAD"], TIMEOUT).is_some_and(|o| o.ok)
}

fn status_of(xy: &str) -> ChangeStatus {
    if xy.contains('R') || xy.contains('C') {
        ChangeStatus::Renamed
    } else if xy.contains('A') {
        ChangeStatus::Added
    } else if xy.contains('D') {
        ChangeStatus::Deleted
    } else {
        ChangeStatus::Modified
    }
}

/// Line count of an untracked file (0 and `binary` when it contains NUL).
fn untracked_lines(folder: &Path, rel: &str) -> (u32, bool) {
    match std::fs::read(folder.join(rel)) {
        Ok(bytes) if bytes.iter().take(8192).any(|b| *b == 0) => (0, true),
        Ok(bytes) => {
            let text = String::from_utf8_lossy(&bytes);
            (text.lines().count() as u32, false)
        }
        Err(_) => (0, false),
    }
}

pub fn changes(folder: &Path) -> FolderChanges {
    if !is_repo(folder) {
        return FolderChanges::default();
    }
    let mut out = FolderChanges {
        is_repo: true,
        ..Default::default()
    };
    // A folder inside a bigger repo: status paths are repo-relative, so limit
    // to this folder and strip its prefix.
    let prefix = git_text(folder, &["rev-parse", "--show-prefix"]).unwrap_or_default();
    let rel = |p: &str| p.strip_prefix(prefix.as_str()).unwrap_or(p).to_string();
    let Some(status) = git(
        folder,
        &[
            "status",
            "--porcelain=v2",
            "-z",
            "--branch",
            "--untracked-files=all",
            "--",
            ".",
        ],
        TIMEOUT,
    )
    .filter(|o| o.ok) else {
        return out;
    };
    let text = String::from_utf8_lossy(&status.stdout).into_owned();
    let mut fields = text.split('\0').filter(|f| !f.is_empty());
    while let Some(field) = fields.next() {
        if let Some(head) = field.strip_prefix("# branch.head ") {
            out.branch = (head != "(detached)").then(|| head.to_string());
        } else if let Some(ab) = field.strip_prefix("# branch.ab ") {
            out.ahead = ab
                .split_whitespace()
                .next()
                .and_then(|a| a.trim_start_matches('+').parse().ok())
                .unwrap_or(0);
        } else if let Some(path) = field.strip_prefix("? ") {
            let path = rel(path);
            let (added, binary) = untracked_lines(folder, &path);
            out.files.push(FileChange {
                path,
                status: ChangeStatus::Untracked,
                old_path: None,
                added,
                removed: 0,
                binary,
            });
        } else if field.starts_with("1 ") || field.starts_with("u ") {
            // 1 XY sub mH mI mW hH hI path   |   u XY sub m1 m2 m3 mW h1 h2 h3 path
            let skip = if field.starts_with("1 ") { 8 } else { 10 };
            let parts: Vec<&str> = field.splitn(skip + 1, ' ').collect();
            if let (Some(xy), Some(path)) = (parts.get(1), parts.get(skip)) {
                out.files.push(FileChange {
                    path: rel(path),
                    status: status_of(xy),
                    old_path: None,
                    added: 0,
                    removed: 0,
                    binary: false,
                });
            }
        } else if field.starts_with("2 ") {
            // 2 XY sub mH mI mW hH hI Xscore path, then the original path.
            let parts: Vec<&str> = field.splitn(10, ' ').collect();
            let old = fields.next().map(rel);
            if let Some(path) = parts.get(9) {
                out.files.push(FileChange {
                    path: rel(path),
                    status: ChangeStatus::Renamed,
                    old_path: old,
                    added: 0,
                    removed: 0,
                    binary: false,
                });
            }
        }
    }
    // Line counts for tracked changes (index + worktree against HEAD).
    let base = if has_head(folder) { "HEAD" } else { EMPTY_TREE };
    if let Some(numstat) = git(
        folder,
        &[
            "diff",
            base,
            "--numstat",
            "-z",
            "-M",
            "--relative",
            "--",
            ".",
        ],
        TIMEOUT,
    )
    .filter(|o| o.ok)
    {
        let text = String::from_utf8_lossy(&numstat.stdout).into_owned();
        let mut parts = text.split('\0');
        while let Some(rec) = parts.next() {
            if rec.is_empty() {
                continue;
            }
            let mut cols = rec.splitn(3, '\t');
            let (a, r, p) = (cols.next(), cols.next(), cols.next());
            let path = match p {
                Some("") => {
                    // Rename: old and new paths follow as separate fields.
                    let _old = parts.next();
                    parts.next().unwrap_or("").to_string()
                }
                Some(p) => p.to_string(),
                None => continue,
            };
            if let Some(f) = out.files.iter_mut().find(|f| f.path == path) {
                f.binary = a == Some("-");
                f.added = a.and_then(|v| v.parse().ok()).unwrap_or(0);
                f.removed = r.and_then(|v| v.parse().ok()).unwrap_or(0);
            }
        }
    }
    out
}

fn hunk_start(header: &str) -> (u32, u32) {
    // @@ -a,b +c,d @@
    let mut old = 0;
    let mut new = 0;
    for part in header.split_whitespace() {
        if let Some(v) = part.strip_prefix('-') {
            old = v
                .split(',')
                .next()
                .and_then(|n| n.parse().ok())
                .unwrap_or(0);
        } else if let Some(v) = part.strip_prefix('+') {
            new = v
                .split(',')
                .next()
                .and_then(|n| n.parse().ok())
                .unwrap_or(0);
        }
    }
    (old, new)
}

/// Parses unified diff text into hunks, keeping at most 2,000 lines.
pub fn parse_unified(diff: &str) -> FileDiff {
    let mut result = FileDiff::default();
    let mut count = 0;
    let (mut old_no, mut new_no) = (0u32, 0u32);
    for line in diff.lines() {
        if line.starts_with("Binary files") {
            result.binary = true;
            continue;
        }
        if line.starts_with("@@") {
            let (o, n) = hunk_start(line);
            old_no = o;
            new_no = n;
            result.hunks.push(Hunk {
                header: line.to_string(),
                lines: Vec::new(),
            });
            continue;
        }
        let Some(hunk) = result.hunks.last_mut() else {
            continue;
        };
        let (kind, text) = match line.chars().next() {
            Some('+') => (LineKind::Add, &line[1..]),
            Some('-') => (LineKind::Del, &line[1..]),
            Some(' ') => (LineKind::Ctx, &line[1..]),
            _ => continue, // "\ No newline at end of file"
        };
        if count >= MAX_DIFF_LINES {
            result.truncated = true;
            break;
        }
        count += 1;
        let (o, n) = match kind {
            LineKind::Add => (None, Some(new_no)),
            LineKind::Del => (Some(old_no), None),
            LineKind::Ctx => (Some(old_no), Some(new_no)),
        };
        if kind != LineKind::Add {
            old_no += 1;
        }
        if kind != LineKind::Del {
            new_no += 1;
        }
        hunk.lines.push(DiffLine {
            kind,
            old_no: o,
            new_no: n,
            text: text.to_string(),
        });
    }
    result
}

pub fn file_diff(folder: &Path, rel: &str) -> FileDiff {
    let tracked =
        git(folder, &["ls-files", "--error-unmatch", "--", rel], TIMEOUT).is_some_and(|o| o.ok);
    let out = if tracked {
        let base = if has_head(folder) { "HEAD" } else { EMPTY_TREE };
        git(folder, &["diff", base, "-M", "--", rel], TIMEOUT)
    } else {
        // Exit code 1 means "differences", so accept any status here.
        git(
            folder,
            &["diff", "--no-index", "--", "/dev/null", rel],
            TIMEOUT,
        )
    };
    out.map(|o| parse_unified(&String::from_utf8_lossy(&o.stdout)))
        .unwrap_or_default()
}

/// `commit_and_push`, but refuses up front — before staging anything — when
/// the workspace requires signed commits and this repo doesn't sign.
pub fn commit_and_push_checked(
    folder: &Path,
    paths: &[String],
    message: &str,
    require_signed: bool,
) -> Result<CommitResult, String> {
    if require_signed && !signing(folder).enabled {
        return Err(
            "This workspace requires signed commits, but signing isn't set up for this repo. See Settings › Git."
                .into(),
        );
    }
    commit_and_push(folder, paths, message)
}

/// Stages exactly `paths`, commits them with `message`, then pushes the
/// current branch. A failed push keeps the commit and reports the error.
pub fn commit_and_push(
    folder: &Path,
    paths: &[String],
    message: &str,
) -> Result<CommitResult, String> {
    let message = message.trim();
    if message.is_empty() {
        return Err("Write a commit message first.".into());
    }
    if paths.is_empty() {
        return Err("There are no changes to commit.".into());
    }
    // A rename is two paths: committing only the new name would leave the
    // old one's deletion behind.
    let mut paths: Vec<String> = paths.to_vec();
    for f in changes(folder).files {
        if let (true, Some(old)) = (paths.contains(&f.path), f.old_path) {
            if !paths.contains(&old) {
                paths.push(old);
            }
        }
    }
    // `git add` refuses a path that is neither on disk nor in the index (a
    // rename's source after `git mv`); it's still committed below.
    let tracked = |p: &str| {
        git(folder, &["ls-files", "--error-unmatch", "--", p], TIMEOUT).is_some_and(|o| o.ok)
    };
    let mut add: Vec<&str> = vec!["add", "-A", "--"];
    add.extend(
        paths
            .iter()
            .map(String::as_str)
            .filter(|p| folder.join(p).exists() || tracked(p)),
    );
    let added = git(folder, &add, TIMEOUT).ok_or("git add timed out")?;
    if !added.ok {
        return Err(added.stderr.trim().to_string());
    }
    let mut commit: Vec<&str> = vec!["commit", "-m", message, "--"];
    commit.extend(paths.iter().map(String::as_str));
    // Pre-commit hooks can take a while.
    let committed = git(folder, &commit, PUSH_TIMEOUT).ok_or("git commit timed out")?;
    if !committed.ok {
        return Err(signing_error(&committed.stderr, signing(folder).enabled)
            .unwrap_or_else(|| committed.stderr.trim().to_string()));
    }
    let hash = git_text(folder, &["rev-parse", "--short=7", "HEAD"]).unwrap_or_default();
    let signed = is_signed(folder, "HEAD");

    let has_upstream = git(
        folder,
        &["rev-parse", "--abbrev-ref", "@{upstream}"],
        TIMEOUT,
    )
    .is_some_and(|o| o.ok);
    let has_origin =
        git_text(folder, &["remote"]).is_some_and(|r| r.lines().any(|l| l == "origin"));
    let push = if has_upstream {
        Some(vec!["push".to_string()])
    } else if has_origin {
        git_text(folder, &["rev-parse", "--abbrev-ref", "HEAD"])
            .map(|b| vec!["push".into(), "-u".into(), "origin".into(), b])
    } else {
        None
    };
    let Some(push) = push else {
        return Ok(CommitResult {
            commit: hash,
            pushed: false,
            push_error: Some("No remote to push to.".into()),
            signed,
        });
    };
    let args: Vec<&str> = push.iter().map(String::as_str).collect();
    match git(folder, &args, PUSH_TIMEOUT) {
        Some(o) if o.ok => Ok(CommitResult {
            commit: hash,
            pushed: true,
            push_error: None,
            signed,
        }),
        Some(o) => Ok(CommitResult {
            commit: hash,
            pushed: false,
            push_error: Some(o.stderr.trim().to_string()),
            signed,
        }),
        None => Ok(CommitResult {
            commit: hash,
            pushed: false,
            push_error: Some("Push timed out.".into()),
            signed,
        }),
    }
}
