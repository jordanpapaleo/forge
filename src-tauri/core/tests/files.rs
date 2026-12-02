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
    write(dir.path(), "big.txt", &vec![b'a'; 300 * 1024]);
    write(dir.path(), "img.bin", &[0u8, 1, 2, 3]);
    let small = files::preview(dir.path(), "small.txt").unwrap();
    assert_eq!(small.text.as_deref(), Some("hello"));
    let big = files::preview(dir.path(), "big.txt").unwrap();
    assert!(big.truncated);
    assert_eq!(big.text.unwrap().len(), 256 * 1024);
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
