use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use forge_core::pty::{OpenSpec, PtyManager, TermKind, TermSink};

#[derive(Default)]
struct Collect {
    out: Mutex<String>,
    exits: Mutex<Vec<(String, Option<i32>)>>,
}

impl TermSink for Collect {
    fn output(&self, _id: &str, data: &str) {
        self.out.lock().unwrap().push_str(data);
    }
    fn exit(&self, id: &str, code: Option<i32>) {
        self.exits.lock().unwrap().push((id.to_string(), code));
    }
}

fn wait(what: &str, f: impl Fn() -> bool) {
    let deadline = Instant::now() + Duration::from_secs(10);
    while !f() {
        assert!(Instant::now() < deadline, "timed out waiting for {what}");
        std::thread::sleep(Duration::from_millis(20));
    }
}

fn spec(dir: &std::path::Path, kind: TermKind, command: Option<&str>) -> OpenSpec {
    OpenSpec {
        workspace_id: "w1".into(),
        cwd: dir.to_path_buf(),
        kind,
        command: command.map(str::to_string),
        shell: Some("/bin/sh".into()),
        path_env: "/usr/bin:/bin".into(),
    }
}

#[test]
fn echo_round_trip() {
    let dir = tempfile::tempdir().unwrap();
    let sink = Arc::new(Collect::default());
    let pty = PtyManager::new(sink.clone());
    let s = pty.open(spec(dir.path(), TermKind::User, None)).unwrap();
    pty.write(&s.id, "echo forge-$((40+2))\n").unwrap();
    wait("echo output", || {
        sink.out.lock().unwrap().contains("forge-42")
    });
    pty.close_all();
}

#[test]
fn buffer_keeps_last_1mb() {
    let dir = tempfile::tempdir().unwrap();
    let sink = Arc::new(Collect::default());
    let pty = PtyManager::new(sink.clone());
    let s = pty
        .open(spec(
            dir.path(),
            TermKind::Dev,
            Some("head -c 1500000 /dev/zero | tr '\\0' 'a'; printf END"),
        ))
        .unwrap();
    wait("exit", || !sink.exits.lock().unwrap().is_empty());
    let buf = pty.buffer(&s.id).unwrap();
    assert!(buf.len() <= 1024 * 1024, "{}", buf.len());
    assert!(buf.len() > 900_000, "{}", buf.len());
    assert!(
        buf.ends_with("END"),
        "tail: {:?}",
        &buf[buf.len().saturating_sub(10)..]
    );
}

#[test]
fn exit_reports_code() {
    let dir = tempfile::tempdir().unwrap();
    let sink = Arc::new(Collect::default());
    let pty = PtyManager::new(sink.clone());
    let s = pty
        .open(spec(dir.path(), TermKind::Dev, Some("exit 3")))
        .unwrap();
    wait("exit", || !sink.exits.lock().unwrap().is_empty());
    assert_eq!(sink.exits.lock().unwrap()[0], (s.id.clone(), Some(3)));
    assert!(!pty
        .list("w1")
        .into_iter()
        .any(|x| x.id == s.id && x.running));
}

#[test]
fn dev_command_runs_in_primary_folder() {
    let dir = tempfile::tempdir().unwrap();
    let sink = Arc::new(Collect::default());
    let pty = PtyManager::new(sink.clone());
    let s = pty
        .open(spec(dir.path(), TermKind::Dev, Some("pwd")))
        .unwrap();
    assert_eq!(s.title, "pwd");
    wait("exit", || !sink.exits.lock().unwrap().is_empty());
    let real = dir.path().canonicalize().unwrap().display().to_string();
    assert!(
        sink.out.lock().unwrap().contains(&real),
        "{}",
        sink.out.lock().unwrap()
    );
}

#[test]
fn resize_does_not_error_and_list_is_per_workspace() {
    let dir = tempfile::tempdir().unwrap();
    let sink = Arc::new(Collect::default());
    let pty = PtyManager::new(sink.clone());
    let s = pty.open(spec(dir.path(), TermKind::User, None)).unwrap();
    pty.resize(&s.id, 120, 40).unwrap();
    assert_eq!(pty.list("w1").len(), 1);
    assert!(pty.list("w2").is_empty());
    pty.close_all();
}

#[test]
fn close_all_kills_children() {
    let dir = tempfile::tempdir().unwrap();
    let sink = Arc::new(Collect::default());
    let pty = PtyManager::new(sink.clone());
    let s = pty
        .open(spec(dir.path(), TermKind::Dev, Some("sleep 300")))
        .unwrap();
    let pid = s.pid.expect("pid");
    pty.close_all();
    std::thread::sleep(Duration::from_millis(200));
    let alive = std::process::Command::new("kill")
        .args(["-0", &pid.to_string()])
        .status()
        .unwrap()
        .success();
    assert!(!alive, "pid {pid} survived");
}

#[test]
fn close_workspace_ends_only_that_workspaces_sessions() {
    let dir = tempfile::tempdir().unwrap();
    let sink = Arc::new(Collect::default());
    let pty = PtyManager::new(sink.clone());
    let a = pty
        .open(spec(dir.path(), TermKind::Dev, Some("sleep 300")))
        .unwrap();
    let mut other = spec(dir.path(), TermKind::Dev, Some("sleep 300"));
    other.workspace_id = "w2".into();
    let b = pty.open(other).unwrap();
    pty.close_workspace("w1");
    assert!(pty.list("w1").is_empty());
    assert_eq!(pty.list("w2").len(), 1);
    std::thread::sleep(Duration::from_millis(200));
    let alive = |pid: u32| {
        std::process::Command::new("kill")
            .args(["-0", &pid.to_string()])
            .status()
            .unwrap()
            .success()
    };
    assert!(!alive(a.pid.unwrap()));
    assert!(alive(b.pid.unwrap()));
    pty.close_all();
}

#[test]
fn a_user_session_can_run_a_command() {
    let dir = tempfile::tempdir().unwrap();
    let sink = Arc::new(Collect::default());
    let pty = PtyManager::new(sink.clone());
    let s = pty
        .open(spec(
            dir.path(),
            TermKind::User,
            Some("echo signed-in-$((1+1))"),
        ))
        .unwrap();
    assert_eq!(s.kind, TermKind::User);
    assert_eq!(s.title, "echo signed-in-$((1+1))");
    wait("output", || {
        sink.out.lock().unwrap().contains("signed-in-2")
    });
    pty.close_all();
}
