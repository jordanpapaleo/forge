use std::path::Path;
use std::process::Command;

use forge_core::git::{self, ChangeStatus, LineKind};

fn sh(dir: &Path, args: &[&str]) {
    let out = Command::new("git")
        .arg("-C")
        .arg(dir)
        .args(args)
        .output()
        .unwrap();
    assert!(
        out.status.success(),
        "git {args:?}: {}",
        String::from_utf8_lossy(&out.stderr)
    );
}

fn repo() -> tempfile::TempDir {
    let dir = tempfile::tempdir().unwrap();
    sh(dir.path(), &["init", "-q", "-b", "main"]);
    sh(dir.path(), &["config", "user.name", "Test"]);
    sh(dir.path(), &["config", "user.email", "test@example.com"]);
    dir
}

fn write(dir: &Path, rel: &str, text: &str) {
    let p = dir.join(rel);
    std::fs::create_dir_all(p.parent().unwrap()).unwrap();
    std::fs::write(p, text).unwrap();
}

fn commit_all(dir: &Path) {
    sh(dir, &["add", "-A"]);
    sh(dir, &["commit", "-q", "-m", "init"]);
}

#[test]
fn non_repo_reports_is_repo_false() {
    let dir = tempfile::tempdir().unwrap();
    let c = git::changes(dir.path());
    assert!(!c.is_repo);
    assert!(c.files.is_empty());
}

#[test]
fn no_commits_yet_lists_files_as_added() {
    let dir = repo();
    write(dir.path(), "a.txt", "one\ntwo\n");
    let c = git::changes(dir.path());
    assert!(c.is_repo);
    assert_eq!(c.branch.as_deref(), Some("main"));
    assert_eq!(c.files.len(), 1);
    assert_eq!(c.files[0].path, "a.txt");
    assert_eq!(c.files[0].status, ChangeStatus::Untracked);
    assert_eq!(c.files[0].added, 2);
}

#[test]
fn modified_and_untracked_with_line_counts() {
    let dir = repo();
    write(dir.path(), "a.txt", "one\ntwo\nthree\n");
    commit_all(dir.path());
    write(dir.path(), "a.txt", "one\n2\nthree\nfour\n");
    write(dir.path(), "new/b.txt", "x\n");
    let c = git::changes(dir.path());
    let a = c.files.iter().find(|f| f.path == "a.txt").unwrap();
    assert_eq!(a.status, ChangeStatus::Modified);
    assert_eq!((a.added, a.removed), (2, 1));
    let b = c.files.iter().find(|f| f.path == "new/b.txt").unwrap();
    assert_eq!(b.status, ChangeStatus::Untracked);
    assert_eq!(b.added, 1);
}

#[test]
fn deleted_file_is_reported() {
    let dir = repo();
    write(dir.path(), "gone.txt", "a\nb\n");
    commit_all(dir.path());
    std::fs::remove_file(dir.path().join("gone.txt")).unwrap();
    let c = git::changes(dir.path());
    assert_eq!(c.files[0].status, ChangeStatus::Deleted);
    assert_eq!(c.files[0].removed, 2);
}

#[test]
fn paths_with_spaces_and_unicode() {
    let dir = repo();
    write(dir.path(), "base.txt", "x\n");
    commit_all(dir.path());
    write(dir.path(), "my notes/café é.md", "hi\n");
    let c = git::changes(dir.path());
    assert!(
        c.files.iter().any(|f| f.path == "my notes/café é.md"),
        "{:?}",
        c.files
    );
}

#[test]
fn rename_detected_with_old_path() {
    let dir = repo();
    write(dir.path(), "old.txt", "same content\nline 2\nline 3\n");
    commit_all(dir.path());
    sh(dir.path(), &["mv", "old.txt", "new.txt"]);
    let c = git::changes(dir.path());
    let f = c.files.iter().find(|f| f.path == "new.txt").unwrap();
    assert_eq!(f.status, ChangeStatus::Renamed);
    assert_eq!(f.old_path.as_deref(), Some("old.txt"));
}

#[test]
fn file_diff_parses_hunks_and_line_numbers() {
    let dir = repo();
    write(dir.path(), "a.txt", "one\ntwo\nthree\n");
    commit_all(dir.path());
    write(dir.path(), "a.txt", "one\nTWO\nthree\n");
    let d = git::file_diff(dir.path(), "a.txt");
    assert!(!d.truncated);
    let lines = &d.hunks[0].lines;
    let del = lines.iter().find(|l| l.kind == LineKind::Del).unwrap();
    assert_eq!((del.old_no, del.text.as_str()), (Some(2), "two"));
    let add = lines.iter().find(|l| l.kind == LineKind::Add).unwrap();
    assert_eq!((add.new_no, add.text.as_str()), (Some(2), "TWO"));
}

#[test]
fn untracked_file_diff_shows_every_line_added() {
    let dir = repo();
    write(dir.path(), "base.txt", "x\n");
    commit_all(dir.path());
    write(dir.path(), "n.txt", "a\nb\n");
    let d = git::file_diff(dir.path(), "n.txt");
    let adds = d.hunks[0]
        .lines
        .iter()
        .filter(|l| l.kind == LineKind::Add)
        .count();
    assert_eq!(adds, 2);
}

#[test]
fn diff_over_2000_lines_is_truncated() {
    let dir = repo();
    write(dir.path(), "base.txt", "x\n");
    commit_all(dir.path());
    let big: String = (0..3000).map(|i| format!("line {i}\n")).collect();
    write(dir.path(), "big.txt", &big);
    let d = git::file_diff(dir.path(), "big.txt");
    assert!(d.truncated);
    let total: usize = d.hunks.iter().map(|h| h.lines.len()).sum();
    assert!(total <= 2000, "{total}");
}

#[test]
fn commit_stages_only_given_paths() {
    let dir = repo();
    write(dir.path(), "a.txt", "1\n");
    write(dir.path(), "b.txt", "1\n");
    commit_all(dir.path());
    write(dir.path(), "a.txt", "2\n");
    write(dir.path(), "b.txt", "2\n");
    write(dir.path(), "c.txt", "new\n");
    let r = git::commit_and_push(
        dir.path(),
        &["a.txt".into(), "c.txt".into()],
        "Change a and add c",
    )
    .unwrap();
    assert_eq!(r.commit.len(), 7);
    let left: Vec<_> = git::changes(dir.path())
        .files
        .into_iter()
        .map(|f| f.path)
        .collect();
    assert_eq!(left, vec!["b.txt"]);
}

#[test]
fn push_without_remote_commits_and_reports_push_error() {
    let dir = repo();
    write(dir.path(), "a.txt", "1\n");
    let r = git::commit_and_push(dir.path(), &["a.txt".into()], "First").unwrap();
    assert!(!r.pushed);
    assert!(r.push_error.unwrap().contains("No remote"));
}

#[test]
fn empty_message_is_rejected() {
    let dir = repo();
    write(dir.path(), "a.txt", "1\n");
    assert!(git::commit_and_push(dir.path(), &["a.txt".into()], "   ").is_err());
}

#[test]
fn committing_a_rename_includes_the_old_path() {
    let dir = repo();
    write(dir.path(), "top.txt", "a\nb\nc\n");
    commit_all(dir.path());
    sh(dir.path(), &["mv", "top.txt", "moved.txt"]);
    git::commit_and_push(dir.path(), &["moved.txt".into()], "Move").unwrap();
    assert!(
        git::changes(dir.path()).files.is_empty(),
        "rename half-committed"
    );
}

#[test]
fn paths_are_literal_not_globs() {
    let dir = repo();
    write(dir.path(), "x.txt", "1\n");
    write(dir.path(), "[x].txt", "1\n");
    commit_all(dir.path());
    write(dir.path(), "x.txt", "2\n");
    write(dir.path(), "[x].txt", "2\n");
    git::commit_and_push(dir.path(), &["[x].txt".into()], "Only brackets").unwrap();
    let left: Vec<_> = git::changes(dir.path())
        .files
        .into_iter()
        .map(|f| f.path)
        .collect();
    assert_eq!(left, vec!["x.txt"]);
}

#[test]
fn folder_inside_a_bigger_repo_sees_only_its_files_with_relative_paths() {
    let dir = repo();
    write(dir.path(), "top.txt", "1\n");
    write(dir.path(), "sub/x.txt", "1\n");
    commit_all(dir.path());
    write(dir.path(), "top.txt", "2\n");
    write(dir.path(), "sub/x.txt", "2\n");
    write(dir.path(), "sub/new.txt", "n\n");
    let sub = dir.path().join("sub");
    let c = git::changes(&sub);
    let mut paths: Vec<_> = c.files.iter().map(|f| f.path.clone()).collect();
    paths.sort();
    assert_eq!(paths, vec!["new.txt", "x.txt"]);
    let x = c.files.iter().find(|f| f.path == "x.txt").unwrap();
    assert_eq!((x.added, x.removed), (1, 1));
    assert!(!git::file_diff(&sub, "x.txt").hunks.is_empty());
    git::commit_and_push(&sub, &["x.txt".into()], "Sub only").unwrap();
    let left: Vec<_> = git::changes(dir.path())
        .files
        .into_iter()
        .map(|f| f.path)
        .collect();
    assert!(
        left.contains(&"top.txt".to_string()) && !left.contains(&"sub/x.txt".to_string()),
        "{left:?}"
    );
}

/// A repo that signs commits with a fresh SSH key (no agent, no passphrase).
fn signing_repo() -> tempfile::TempDir {
    let dir = repo();
    let key = dir.path().join(".testkey");
    let out = Command::new("ssh-keygen")
        .args(["-q", "-t", "ed25519", "-N", "", "-f"])
        .arg(&key)
        .output()
        .unwrap();
    assert!(out.status.success());
    // Keep the key out of the commits under test.
    write(dir.path(), ".git/info/exclude", ".testkey\n.testkey.pub\n");
    sh(dir.path(), &["config", "gpg.format", "ssh"]);
    sh(
        dir.path(),
        &["config", "user.signingkey", key.to_str().unwrap()],
    );
    sh(dir.path(), &["config", "commit.gpgsign", "true"]);
    dir
}

#[test]
fn signing_reports_ssh_with_key() {
    let dir = signing_repo();
    let s = git::signing(dir.path());
    assert!(s.enabled && s.key_configured && !s.one_password);
    assert_eq!(s.format, git::SigningFormat::Ssh);
}

#[test]
fn signing_detects_1password_program() {
    let dir = repo();
    sh(dir.path(), &["config", "gpg.format", "ssh"]);
    sh(dir.path(), &["config", "commit.gpgsign", "true"]);
    sh(
        dir.path(),
        &[
            "config",
            "gpg.ssh.program",
            "/Applications/1Password.app/Contents/MacOS/op-ssh-sign",
        ],
    );
    sh(
        dir.path(),
        &["config", "user.signingkey", "ssh-ed25519 AAAAexample"],
    );
    let s = git::signing(dir.path());
    assert!(s.one_password && s.enabled && s.key_configured);
}

#[test]
fn unsigned_repo_reports_signing_off_and_unsigned_commits() {
    let dir = repo();
    write(dir.path(), "a.txt", "1\n");
    let r = git::commit_and_push(dir.path(), &["a.txt".into()], "Plain").unwrap();
    assert!(!r.signed);
    assert!(!git::is_signed(dir.path(), "HEAD"));
    assert!(!git::signing(dir.path()).enabled);
}

#[test]
fn ssh_signed_commit_has_signature() {
    let dir = signing_repo();
    write(dir.path(), "a.txt", "1\n");
    let r = git::commit_and_push(dir.path(), &["a.txt".into()], "Signed").unwrap();
    assert!(r.signed, "commit should be signed");
    assert!(git::is_signed(dir.path(), "HEAD"));
}

#[test]
fn failing_signer_errors_and_commits_nothing() {
    let dir = signing_repo();
    sh(dir.path(), &["config", "gpg.ssh.program", "/usr/bin/false"]);
    write(dir.path(), "a.txt", "1\n");
    let err = git::commit_and_push(dir.path(), &["a.txt".into()], "Should fail").unwrap_err();
    assert!(err.starts_with("Signing failed"), "{err}");
    let head = Command::new("git")
        .args([
            "-C",
            dir.path().to_str().unwrap(),
            "rev-parse",
            "--verify",
            "-q",
            "HEAD",
        ])
        .status()
        .unwrap();
    assert!(!head.success(), "an unsigned commit was made");
}

#[test]
fn gpgsign_yes_counts_as_on() {
    let dir = repo();
    sh(dir.path(), &["config", "commit.gpgsign", "yes"]);
    assert!(git::signing(dir.path()).enabled);
}

#[test]
fn require_signed_refuses_before_staging_when_signing_is_off() {
    let dir = repo();
    write(dir.path(), "a.txt", "1\n");
    let err = git::commit_and_push_checked(dir.path(), &["a.txt".into()], "x", true).unwrap_err();
    assert!(err.contains("requires signed commits"), "{err}");
    let staged = Command::new("git")
        .args([
            "-C",
            dir.path().to_str().unwrap(),
            "diff",
            "--cached",
            "--name-only",
        ])
        .output()
        .unwrap();
    assert!(
        String::from_utf8_lossy(&staged.stdout).trim().is_empty(),
        "something was staged"
    );
}
