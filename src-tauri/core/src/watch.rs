//! Watches a workspace's folders and calls back (debounced) when files
//! change, so the Changes and Files tabs refresh. Git internals and
//! `.gitignore`d paths don't count, except `.git/HEAD` and `.git/index`
//! (branch switches and staging).

use std::path::{Path, PathBuf};
use std::sync::mpsc;
use std::time::Duration;

use ignore::gitignore::{Gitignore, GitignoreBuilder};
use notify::{RecommendedWatcher, RecursiveMode, Watcher as _};

/// The longest a refresh waits while relevant changes keep coming.
const MAX_WAIT: Duration = Duration::from_secs(2);

pub struct Watcher {
    _inner: RecommendedWatcher,
}

fn matcher(root: &Path) -> Gitignore {
    let mut b = GitignoreBuilder::new(root);
    let _ = b.add(root.join(".gitignore"));
    b.build().unwrap_or_else(|_| Gitignore::empty())
}

fn relevant(path: &Path, roots: &[(PathBuf, Gitignore)]) -> bool {
    for (root, ignore) in roots {
        let Ok(rel) = path.strip_prefix(root) else {
            continue;
        };
        let mut parts = rel.components();
        if let Some(first) = parts.next() {
            if first.as_os_str() == ".git" {
                let rest: PathBuf = parts.collect();
                return rest == Path::new("HEAD") || rest == Path::new("index");
            }
        }
        return !ignore
            .matched_path_or_any_parents(rel, path.is_dir())
            .is_ignore();
    }
    false
}

impl Watcher {
    pub fn new(
        roots: Vec<PathBuf>,
        debounce: Duration,
        on_change: impl Fn() + Send + 'static,
    ) -> Result<Watcher, String> {
        let roots: Vec<(PathBuf, Gitignore)> = roots
            .into_iter()
            .filter_map(|r| r.canonicalize().ok())
            .map(|r| {
                let m = matcher(&r);
                (r, m)
            })
            .collect();
        let (tx, rx) = mpsc::channel::<notify::Result<notify::Event>>();
        let mut inner = notify::recommended_watcher(tx).map_err(|e| e.to_string())?;
        for (root, _) in &roots {
            inner
                .watch(root, RecursiveMode::Recursive)
                .map_err(|e| e.to_string())?;
        }
        std::thread::spawn(move || {
            let is_relevant = |e: &notify::Result<notify::Event>| {
                e.as_ref()
                    .is_ok_and(|e| e.paths.iter().any(|p| relevant(p, &roots)))
            };
            loop {
                // Wait for a change that matters; noise (build output in
                // ignored folders) is dropped here.
                loop {
                    match rx.recv() {
                        Ok(e) if is_relevant(&e) => break,
                        Ok(_) => continue,
                        Err(_) => return,
                    }
                }
                // Debounce: quiet for `debounce` after the last relevant
                // change, but never longer than MAX_WAIT in total.
                let start = std::time::Instant::now();
                let mut last = start;
                loop {
                    let quiet_until = last + debounce;
                    let cap = start + MAX_WAIT;
                    let deadline = quiet_until.min(cap);
                    let now = std::time::Instant::now();
                    if now >= deadline {
                        break;
                    }
                    match rx.recv_timeout(deadline - now) {
                        Ok(e) if is_relevant(&e) => last = std::time::Instant::now(),
                        Ok(_) => {}
                        Err(mpsc::RecvTimeoutError::Timeout) => break,
                        Err(mpsc::RecvTimeoutError::Disconnected) => return,
                    }
                }
                on_change();
            }
        });
        Ok(Watcher { _inner: inner })
    }
}
