use std::path::Path;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::Duration;

use forge_core::files;
use forge_core::watch::Watcher;

fn write(root: &Path, rel: &str, bytes: &[u8]) {
    let p = root.join(rel);
    std::fs::create_dir_all(p.parent().unwrap()).unwrap();
    std::fs::write(p, bytes).unwrap();
}

fn git_init(root: &Path) {
    assert!(std::process::Command::new("git")
        .args(["init", "-q"])
        .current_dir(root)
        .status()
        .unwrap()
        .success());
}

#[test]
fn hidden_and_gitignored_entries_are_listed_and_ignored_ones_marked() {
    let dir = tempfile::tempdir().unwrap();
    git_init(dir.path());
    write(dir.path(), ".gitignore", b"node_modules/\n.env\n");
    write(dir.path(), "node_modules/x/index.js", b"x");
    write(dir.path(), ".env", b"x");
    write(dir.path(), ".github/ci.yml", b"x");
    write(dir.path(), "src/app.ts", b"x");
    let entries = files::list_dir(dir.path(), "").unwrap();
    let get = |n: &str| entries.iter().find(|e| e.name == n);
    assert!(!get("src").unwrap().ignored, "{entries:?}");
    assert!(!get(".github").unwrap().ignored, "{entries:?}");
    assert!(get("node_modules").unwrap().ignored, "{entries:?}");
    assert!(get(".env").unwrap().ignored, "{entries:?}");
    // Git's own internals stay out of the tree.
    assert!(get(".git").is_none(), "{entries:?}");
    // An ignored folder can still be opened (the UI dims what's inside).
    let inner = files::list_dir(dir.path(), "node_modules").unwrap();
    assert_eq!(inner.len(), 1);
}

#[test]
fn dirs_first_sorted_and_one_level() {
    let dir = tempfile::tempdir().unwrap();
    write(dir.path(), "b.txt", b"x");
    write(dir.path(), "A.txt", b"x");
    write(dir.path(), "zdir/inner.txt", b"x");
    write(dir.path(), "adir/inner.txt", b"x");
    let entries = files::list_dir(dir.path(), "").unwrap();
    let names: Vec<&str> = entries.iter().map(|e| e.name.as_str()).collect();
    assert_eq!(names, vec!["adir", "zdir", "A.txt", "b.txt"]);
    let inner = files::list_dir(dir.path(), "adir").unwrap();
    assert_eq!(inner[0].rel_path, "adir/inner.txt");
    assert!(!inner[0].is_dir);
}

#[test]
fn preview_caps_and_detects_binary() {
    let dir = tempfile::tempdir().unwrap();
    write(dir.path(), "small.txt", b"hello");
    write(dir.path(), "mid.txt", &vec![b'a'; 300 * 1024]);
    write(dir.path(), "big.txt", &vec![b'a'; 1200 * 1024]);
    write(dir.path(), "img.bin", &[0u8, 1, 2, 3]);
    let small = files::preview(dir.path(), "small.txt").unwrap();
    assert_eq!(small.text.as_deref(), Some("hello"));
    assert!(!small.truncated && !small.lossy);
    // Up to 1 MB comes whole, so the editor can save it.
    let mid = files::preview(dir.path(), "mid.txt").unwrap();
    assert!(!mid.truncated);
    assert_eq!(mid.text.unwrap().len(), 300 * 1024);
    let big = files::preview(dir.path(), "big.txt").unwrap();
    assert!(big.truncated);
    assert_eq!(big.text.unwrap().len(), 1024 * 1024);
    let bin = files::preview(dir.path(), "img.bin").unwrap();
    assert!(bin.binary && bin.text.is_none());
}

#[test]
fn preview_rejects_parent_escape() {
    let dir = tempfile::tempdir().unwrap();
    std::fs::create_dir_all(dir.path().join("root")).unwrap();
    write(dir.path(), "secret.txt", b"nope");
    assert!(files::preview(&dir.path().join("root"), "../secret.txt").is_err());
    assert!(files::list_dir(&dir.path().join("root"), "..").is_err());
}

#[test]
fn preview_marks_text_that_is_not_utf8() {
    let dir = tempfile::tempdir().unwrap();
    write(dir.path(), "latin1.txt", b"caf\xe9");
    let p = files::preview(dir.path(), "latin1.txt").unwrap();
    assert!(!p.binary);
    assert!(p.lossy);
}

/// Names in `dir`, sorted (to spot leftover temp files).
fn names_in(dir: &Path) -> Vec<String> {
    let mut names: Vec<String> = std::fs::read_dir(dir)
        .unwrap()
        .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
        .collect();
    names.sort();
    names
}

#[test]
fn write_replaces_a_files_contents_and_leaves_no_temp_file() {
    let dir = tempfile::tempdir().unwrap();
    write(dir.path(), "src/app.ts", b"const a = 1;\n");
    files::write(dir.path(), "src/app.ts", "const a = 2;\n", None).unwrap();
    assert_eq!(
        std::fs::read_to_string(dir.path().join("src/app.ts")).unwrap(),
        "const a = 2;\n"
    );
    assert_eq!(names_in(&dir.path().join("src")), vec!["app.ts"]);
}

#[cfg(unix)]
#[test]
fn write_keeps_the_files_permissions() {
    use std::os::unix::fs::PermissionsExt;
    let dir = tempfile::tempdir().unwrap();
    write(dir.path(), "run.sh", b"echo hi\n");
    let path = dir.path().join("run.sh");
    std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755)).unwrap();
    files::write(dir.path(), "run.sh", "echo bye\n", None).unwrap();
    let mode = std::fs::metadata(&path).unwrap().permissions().mode();
    assert_eq!(mode & 0o777, 0o755);
}

#[test]
fn write_refuses_paths_that_escape_the_folder() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().join("root");
    write(&root, "inside.txt", b"in");
    write(dir.path(), "secret.txt", b"nope");
    for rel in [
        "../secret.txt",
        "sub/../../secret.txt",
        dir.path().join("secret.txt").to_str().unwrap(),
        "",
    ] {
        assert!(
            files::write(&root, rel, "pwned", None).is_err(),
            "{rel} was written"
        );
    }
    assert_eq!(
        std::fs::read_to_string(dir.path().join("secret.txt")).unwrap(),
        "nope"
    );
}

#[cfg(unix)]
#[test]
fn write_refuses_symlinks_that_lead_outside_the_folder() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().join("root");
    std::fs::create_dir_all(&root).unwrap();
    write(dir.path(), "outside/secret.txt", b"nope");
    // A linked folder and a linked file, both pointing out of the root.
    std::os::unix::fs::symlink(dir.path().join("outside"), root.join("linked")).unwrap();
    std::os::unix::fs::symlink(dir.path().join("outside/secret.txt"), root.join("s.txt")).unwrap();
    assert!(files::write(&root, "linked/secret.txt", "pwned", None).is_err());
    assert!(files::write(&root, "s.txt", "pwned", None).is_err());
    assert_eq!(
        std::fs::read_to_string(dir.path().join("outside/secret.txt")).unwrap(),
        "nope"
    );
    assert_eq!(names_in(&dir.path().join("outside")), vec!["secret.txt"]);
}

#[cfg(unix)]
#[test]
fn write_through_a_symlink_inside_the_folder_updates_its_target() {
    let dir = tempfile::tempdir().unwrap();
    write(dir.path(), "real.txt", b"old");
    std::os::unix::fs::symlink(dir.path().join("real.txt"), dir.path().join("alias.txt")).unwrap();
    files::write(dir.path(), "alias.txt", "new", None).unwrap();
    assert_eq!(
        std::fs::read_to_string(dir.path().join("real.txt")).unwrap(),
        "new"
    );
    assert!(std::fs::symlink_metadata(dir.path().join("alias.txt"))
        .unwrap()
        .file_type()
        .is_symlink());
}

#[test]
fn write_only_saves_existing_files() {
    let dir = tempfile::tempdir().unwrap();
    write(dir.path(), "src/app.ts", b"x");
    assert!(files::write(dir.path(), "new.txt", "x", None).is_err());
    assert!(!dir.path().join("new.txt").exists());
    assert!(files::write(dir.path(), "src", "x", None).is_err());
}

#[test]
fn preview_has_a_version_that_changes_with_the_contents() {
    let dir = tempfile::tempdir().unwrap();
    write(dir.path(), "a.txt", b"one");
    let v1 = files::preview(dir.path(), "a.txt")
        .unwrap()
        .version
        .unwrap();
    assert_eq!(
        files::preview(dir.path(), "a.txt")
            .unwrap()
            .version
            .unwrap(),
        v1
    );
    write(dir.path(), "a.txt", b"two");
    assert_ne!(
        files::preview(dir.path(), "a.txt")
            .unwrap()
            .version
            .unwrap(),
        v1
    );
    // A cut preview can't be saved, so it has no version.
    write(dir.path(), "big.txt", &vec![b'a'; 1200 * 1024]);
    assert!(files::preview(dir.path(), "big.txt")
        .unwrap()
        .version
        .is_none());
}

#[test]
fn write_checks_the_expected_version() {
    let dir = tempfile::tempdir().unwrap();
    write(dir.path(), "a.txt", b"mine");
    let loaded = files::preview(dir.path(), "a.txt")
        .unwrap()
        .version
        .unwrap();
    // Someone else (an agent) changes it after it was loaded.
    write(dir.path(), "a.txt", b"theirs");
    let err = files::write(dir.path(), "a.txt", "mine 2", Some(&loaded)).unwrap_err();
    assert_eq!(err, files::CHANGED_ON_DISK);
    assert_eq!(
        std::fs::read_to_string(dir.path().join("a.txt")).unwrap(),
        "theirs"
    );
    // The current version saves, and returns the new contents' version.
    let current = files::preview(dir.path(), "a.txt")
        .unwrap()
        .version
        .unwrap();
    let saved = files::write(dir.path(), "a.txt", "mine 3", Some(&current)).unwrap();
    assert_eq!(
        Some(saved.clone()),
        files::preview(dir.path(), "a.txt").unwrap().version
    );
    // No expected version overwrites whatever is there.
    files::write(dir.path(), "a.txt", "forced", None).unwrap();
    assert_eq!(
        std::fs::read_to_string(dir.path().join("a.txt")).unwrap(),
        "forced"
    );
    assert!(files::write(dir.path(), "a.txt", "x", Some(&saved)).is_err());
}

#[test]
fn a_file_grown_past_the_preview_cap_counts_as_changed() {
    let dir = tempfile::tempdir().unwrap();
    write(dir.path(), "a.txt", b"small");
    let loaded = files::preview(dir.path(), "a.txt")
        .unwrap()
        .version
        .unwrap();
    write(dir.path(), "a.txt", &vec![b'a'; 1200 * 1024]);
    assert_eq!(
        files::write(dir.path(), "a.txt", "x", Some(&loaded)).unwrap_err(),
        files::CHANGED_ON_DISK
    );
}

#[test]
fn write_refuses_anything_inside_git() {
    let dir = tempfile::tempdir().unwrap();
    write(dir.path(), ".git/config", b"[core]");
    write(dir.path(), "sub/.git/HEAD", b"ref");
    write(dir.path(), "real.txt", b"x");
    for rel in [
        ".git/config",
        "sub/.git/HEAD",
        "./.git/config",
        // Case-insensitive file systems (APFS) reach .git through any case.
        ".GIT/config",
        ".Git/config",
    ] {
        assert!(
            files::write(dir.path(), rel, "pwned", None).is_err(),
            "{rel}"
        );
    }
    assert_eq!(
        std::fs::read_to_string(dir.path().join(".git/config")).unwrap(),
        "[core]"
    );
    // A symlink whose target is inside .git is refused too.
    #[cfg(unix)]
    {
        std::os::unix::fs::symlink(dir.path().join(".git/config"), dir.path().join("cfg")).unwrap();
        assert!(files::write(dir.path(), "cfg", "pwned", None).is_err());
    }
    // Names that merely contain ".git" are fine.
    write(dir.path(), ".github/ci.yml", b"on: push");
    write(dir.path(), ".gitignore", b"node_modules");
    files::write(dir.path(), ".github/ci.yml", "on: pull_request", None).unwrap();
    files::write(dir.path(), ".gitignore", "dist", None).unwrap();
}

#[cfg(unix)]
#[test]
fn write_refuses_a_read_only_file() {
    use std::os::unix::fs::PermissionsExt;
    let dir = tempfile::tempdir().unwrap();
    write(dir.path(), "locked.txt", b"keep");
    let path = dir.path().join("locked.txt");
    std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o444)).unwrap();
    let err = files::write(dir.path(), "locked.txt", "x", None).unwrap_err();
    assert!(err.contains("read-only"), "{err}");
    assert_eq!(std::fs::read_to_string(&path).unwrap(), "keep");
}

fn watcher_count(root: &Path) -> (Watcher, Arc<AtomicUsize>) {
    let count = Arc::new(AtomicUsize::new(0));
    let c = count.clone();
    let w = Watcher::new(
        vec![root.to_path_buf()],
        Duration::from_millis(300),
        move || {
            c.fetch_add(1, Ordering::SeqCst);
        },
    )
    .unwrap();
    std::thread::sleep(Duration::from_millis(300));
    (w, count)
}

#[test]
fn watcher_debounces_bursts_into_one_event() {
    let dir = tempfile::tempdir().unwrap();
    let (_w, count) = watcher_count(dir.path());
    for i in 0..20 {
        write(dir.path(), &format!("f{i}.txt"), b"x");
    }
    std::thread::sleep(Duration::from_millis(1200));
    assert_eq!(count.load(Ordering::SeqCst), 1);
}

#[test]
fn watcher_ignores_git_internals_and_ignored_paths() {
    let dir = tempfile::tempdir().unwrap();
    git_init(dir.path());
    write(dir.path(), ".gitignore", b"node_modules/\n");
    let (_w, count) = watcher_count(dir.path());
    write(dir.path(), ".git/objects/ab/cdef", b"x");
    write(dir.path(), "node_modules/pkg/index.js", b"x");
    std::thread::sleep(Duration::from_millis(1000));
    assert_eq!(
        count.load(Ordering::SeqCst),
        0,
        "ignored paths triggered a refresh"
    );
    write(dir.path(), "src/app.ts", b"x");
    std::thread::sleep(Duration::from_millis(1000));
    assert_eq!(count.load(Ordering::SeqCst), 1);
}

#[test]
fn watcher_noise_in_ignored_paths_does_not_delay_real_changes() {
    let dir = tempfile::tempdir().unwrap();
    git_init(dir.path());
    write(dir.path(), ".gitignore", b"target/\n");
    let (_w, count) = watcher_count(dir.path());
    write(dir.path(), "src/app.ts", b"x");
    // A build keeps writing into target/ for 2 s.
    let root = dir.path().to_path_buf();
    let noise = std::thread::spawn(move || {
        for i in 0..40 {
            write(&root, &format!("target/f{i}"), b"x");
            std::thread::sleep(Duration::from_millis(50));
        }
    });
    std::thread::sleep(Duration::from_millis(1200));
    assert_eq!(
        count.load(Ordering::SeqCst),
        1,
        "real change was held back by noise"
    );
    noise.join().unwrap();
}

/// Two threads save `rel_a` and `rel_b` (the same file, maybe via an alias)
/// against the same expected version at once, 20 rounds. Exactly one may win
/// each round, and the file must hold the winner's contents.
fn race_saves(root: &Path, rel_a: &str, rel_b: &str, target: &str) {
    for round in 0..20 {
        let start = format!("start {round}\n");
        std::fs::write(root.join(target), &start).unwrap();
        let expected = files::version_of(start.as_bytes());
        let barrier = Arc::new(std::sync::Barrier::new(2));
        let handles: Vec<_> = [(rel_a, "A"), (rel_b, "B")]
            .into_iter()
            .map(|(rel, who)| {
                let (root, rel, expected, barrier) = (
                    root.to_path_buf(),
                    rel.to_string(),
                    expected.clone(),
                    barrier.clone(),
                );
                let contents = format!("{who} {round}\n");
                std::thread::spawn(move || {
                    barrier.wait();
                    let r = files::write(&root, &rel, &contents, Some(&expected));
                    (contents, r)
                })
            })
            .collect();
        let results: Vec<_> = handles.into_iter().map(|h| h.join().unwrap()).collect();
        let wins: Vec<_> = results.iter().filter(|(_, r)| r.is_ok()).collect();
        assert_eq!(wins.len(), 1, "round {round}: {results:?}");
        let loser = results.iter().find(|(_, r)| r.is_err()).unwrap();
        assert_eq!(
            loser.1.as_ref().unwrap_err(),
            files::CHANGED_ON_DISK,
            "round {round}"
        );
        assert_eq!(
            std::fs::read_to_string(root.join(target)).unwrap(),
            wins[0].0,
            "round {round}: the file holds the winner's save"
        );
    }
}

#[test]
fn concurrent_saves_with_same_expected_version_one_wins() {
    let dir = tempfile::tempdir().unwrap();
    race_saves(dir.path(), "a.txt", "a.txt", "a.txt");
}

#[cfg(unix)]
#[test]
fn symlink_alias_shares_the_lock() {
    let dir = tempfile::tempdir().unwrap();
    write(dir.path(), "real.txt", b"x");
    std::os::unix::fs::symlink(dir.path().join("real.txt"), dir.path().join("alias.txt")).unwrap();
    race_saves(dir.path(), "real.txt", "alias.txt", "real.txt");
}

#[test]
fn case_variants_share_the_lock_on_a_case_insensitive_volume() {
    let dir = tempfile::tempdir().unwrap();
    write(dir.path(), "real.txt", b"x");
    if !dir.path().join("REAL.TXT").exists() {
        return; // A case-sensitive volume: these are different files.
    }
    race_saves(dir.path(), "real.txt", "REAL.TXT", "real.txt");
}
