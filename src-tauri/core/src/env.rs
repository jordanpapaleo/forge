//! The environment spawned tools run in. A Finder-launched app gets a minimal
//! PATH, so Forge asks the user's login shell for theirs once.

use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::OnceLock;
use std::time::{Duration, Instant};

const FALLBACK: &str = "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin";

/// The user's login-shell PATH (cached), with the system dirs guaranteed.
pub fn login_path() -> String {
    static PATH: OnceLock<String> = OnceLock::new();
    PATH.get_or_init(|| {
        // Capped, so a login profile that waits for input can't hang Forge.
        let from_shell = output_with_timeout(
            Command::new("/bin/zsh").args(["-lc", "printf %s \"$PATH\""]),
            Duration::from_secs(5),
        )
        .map(|o| o.trim().to_string())
        .filter(|p| !p.is_empty())
        .or_else(|| std::env::var("PATH").ok())
        .unwrap_or_default();
        let mut dirs: Vec<&str> = from_shell.split(':').filter(|d| !d.is_empty()).collect();
        for d in FALLBACK.split(':') {
            if !dirs.contains(&d) {
                dirs.push(d);
            }
        }
        dirs.join(":")
    })
    .clone()
}

/// Runs a command and returns its stdout, or `None` if it fails or takes
/// longer than `timeout` (the process is killed).
pub fn output_with_timeout(cmd: &mut Command, timeout: Duration) -> Option<String> {
    use std::io::Read;
    use std::process::Stdio;
    let mut child = cmd
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;
    let mut stdout = child.stdout.take()?;
    let reader = std::thread::spawn(move || {
        let mut s = String::new();
        let _ = stdout.read_to_string(&mut s);
        s
    });
    let deadline = Instant::now() + timeout;
    loop {
        match child.try_wait() {
            Ok(Some(status)) => {
                let out = reader.join().ok()?;
                return status.success().then_some(out);
            }
            Ok(None) if Instant::now() < deadline => std::thread::sleep(Duration::from_millis(20)),
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return None;
            }
        }
    }
}

/// The first executable named `bin` on `path`.
pub fn which(bin: &str, path: &str) -> Option<PathBuf> {
    path.split(':')
        .filter(|d| !d.is_empty())
        .map(|d| Path::new(d).join(bin))
        .find(|p| {
            p.metadata()
                .map(|m| m.is_file() && m.permissions().mode() & 0o111 != 0)
                .unwrap_or(false)
        })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn which_finds_an_executable_on_the_path() {
        let dir = tempfile::tempdir().unwrap();
        let bin = dir.path().join("claude");
        std::fs::write(&bin, "#!/bin/sh\n").unwrap();
        std::fs::set_permissions(&bin, std::fs::Permissions::from_mode(0o755)).unwrap();
        let path = format!("/nonexistent:{}", dir.path().display());
        assert_eq!(which("claude", &path), Some(bin));
    }

    #[test]
    fn which_skips_non_executables_and_missing() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("claude"), "not exec").unwrap();
        assert_eq!(which("claude", &dir.path().display().to_string()), None);
        assert_eq!(which("claude", ""), None);
    }

    #[test]
    fn output_with_timeout_returns_stdout() {
        let out = output_with_timeout(
            Command::new("/bin/sh").args(["-c", "printf hello"]),
            Duration::from_secs(5),
        );
        assert_eq!(out.as_deref(), Some("hello"));
    }

    #[test]
    fn output_with_timeout_gives_up_on_a_hang() {
        let start = Instant::now();
        let out = output_with_timeout(
            Command::new("/bin/sh").args(["-c", "sleep 10; printf late"]),
            Duration::from_millis(200),
        );
        assert_eq!(out, None);
        assert!(start.elapsed() < Duration::from_secs(3));
    }

    #[test]
    fn login_path_includes_system_dirs() {
        let p = login_path();
        assert!(p.split(':').any(|d| d == "/usr/bin"), "{p}");
    }
}
