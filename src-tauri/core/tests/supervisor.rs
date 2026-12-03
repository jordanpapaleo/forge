use std::path::{Path, PathBuf};
use std::sync::{Arc, Condvar, Mutex};
use std::time::{Duration, Instant};

use forge_core::connections::{self, ApiStyle, Connection, ConnectionModel, SignIn};
use forge_core::events::{Attachment, ForgeEvent, StepStatus};
use forge_core::secrets::MemorySecrets;
use forge_core::store::{Chat, ChatStatus, NewFolder, NewWorkspace, Store, StoredEvent};
use forge_core::supervisor::{SendOptions, Sink, Supervisor};

#[derive(Default)]
struct Collector {
    events: Mutex<Vec<(String, StoredEvent)>>,
    chats: Mutex<Vec<Chat>>,
    cv: Condvar,
    /// Delay recording user messages (widens send()'s race windows).
    slow_user_messages: std::sync::atomic::AtomicBool,
}

impl Sink for Collector {
    fn event(&self, chat_id: &str, event: &StoredEvent) {
        if matches!(event.event, ForgeEvent::UserMessage { .. })
            && self
                .slow_user_messages
                .load(std::sync::atomic::Ordering::SeqCst)
        {
            std::thread::sleep(Duration::from_millis(150));
        }
        self.events
            .lock()
            .unwrap()
            .push((chat_id.into(), event.clone()));
        self.cv.notify_all();
    }
    fn chat(&self, chat: &Chat) {
        self.chats.lock().unwrap().push(chat.clone());
        self.cv.notify_all();
    }
}

impl Collector {
    fn wait_for(&self, what: &str, pred: impl Fn(&[(String, StoredEvent)]) -> bool) {
        let deadline = Instant::now() + Duration::from_secs(10);
        let mut events = self.events.lock().unwrap();
        while !pred(&events) {
            let left = deadline.saturating_duration_since(Instant::now());
            assert!(!left.is_zero(), "timed out waiting for {what}: {events:#?}");
            events = self.cv.wait_timeout(events, left).unwrap().0;
        }
    }
    fn kinds(&self) -> Vec<String> {
        self.events
            .lock()
            .unwrap()
            .iter()
            .map(|(_, e)| {
                serde_json::to_value(&e.event).unwrap()["type"]
                    .as_str()
                    .unwrap()
                    .to_string()
            })
            .collect()
    }
}

fn turns(events: &[(String, StoredEvent)]) -> usize {
    events
        .iter()
        .filter(|(_, e)| matches!(e.event, ForgeEvent::TurnFinished { .. }))
        .count()
}

struct Env {
    dir: tempfile::TempDir,
    store: Arc<Store>,
    sink: Arc<Collector>,
    sup: Supervisor,
    chat: Chat,
    secrets: Arc<MemorySecrets>,
}

impl Env {
    fn new(mode: &str, fixture: &str) -> Env {
        Self::with_idle(mode, fixture, Duration::from_secs(600))
    }

    fn with_idle(mode: &str, fixture: &str, idle: Duration) -> Env {
        let dir = tempfile::tempdir().unwrap();
        let ws_dir = dir.path().join("ws");
        std::fs::create_dir_all(&ws_dir).unwrap();
        let store = Arc::new(Store::open(&dir.path().join("forge.db")).unwrap());
        let w = store
            .create_workspace(NewWorkspace {
                name: "w".into(),
                folders: vec![NewFolder {
                    path: ws_dir,
                    read_only: false,
                }],
                model_override: None,
                dev_command: None,
                require_signed: false,
                notes: None,
            })
            .unwrap();
        let chat = store.create_chat(&w.id, "New chat").unwrap();
        let sink = Arc::new(Collector::default());
        let manifest = env!("CARGO_MANIFEST_DIR");
        let envs = vec![
            ("FAKE_MODE".to_string(), mode.to_string()),
            (
                "FAKE_FIXTURE".to_string(),
                format!("{manifest}/tests/fixtures/claude/{fixture}"),
            ),
            (
                "FAKE_ARGS".to_string(),
                dir.path().join("args.log").display().to_string(),
            ),
            (
                "FAKE_STDIN".to_string(),
                dir.path().join("stdin.log").display().to_string(),
            ),
            (
                "FAKE_BGPID".to_string(),
                dir.path().join("bg.pid").display().to_string(),
            ),
            (
                "FAKE_ENV".to_string(),
                dir.path().join("env.log").display().to_string(),
            ),
        ];
        let secrets = Arc::new(MemorySecrets::default());
        let sup = Supervisor::new(store.clone(), sink.clone())
            .with_claude_path(PathBuf::from(format!("{manifest}/tests/fake-claude.sh")))
            .with_env(envs)
            .with_secrets(secrets.clone())
            .with_idle_timeout(idle);
        Env {
            dir,
            store,
            sink,
            sup,
            chat,
            secrets,
        }
    }

    fn file(&self, name: &str) -> String {
        std::fs::read_to_string(self.dir.path().join(name)).unwrap_or_default()
    }

    /// A Codex chat driven by `fake-codex.py` replaying a Codex fixture.
    fn codex(mode: &str) -> Env {
        let env = Self::new(mode, "simple_read.jsonl");
        env.store.set_chat_runtime(&env.chat.id, "codex").unwrap();
        let manifest = env!("CARGO_MANIFEST_DIR");
        let d = env.dir.path();
        let sup = Supervisor::new(env.store.clone(), env.sink.clone())
            .with_codex_path(PathBuf::from(format!("{manifest}/tests/fake-codex.py")))
            .with_env(vec![
                ("FAKE_MODE".into(), mode.into()),
                (
                    "FAKE_CODEX_FIXTURE".into(),
                    format!("{manifest}/tests/fixtures/codex/edit-and-run.jsonl"),
                ),
                ("FAKE_ARGS".into(), d.join("args.log").display().to_string()),
                (
                    "FAKE_STDIN".into(),
                    d.join("stdin.log").display().to_string(),
                ),
                ("FAKE_BGPID".into(), d.join("bg.pid").display().to_string()),
                ("FAKE_ENV".into(), d.join("env.log").display().to_string()),
            ])
            .with_secrets(env.secrets.clone());
        Env { sup, ..env }
    }

    fn send(&self, text: &str) {
        self.sup
            .send(&self.chat.id, text, vec![], SendOptions::default())
            .unwrap();
    }
}

#[test]
fn replaying_a_turn_stores_events_and_ends_idle() {
    let env = Env::new("replay", "simple_read.jsonl");
    env.send("read the readme");
    env.sink.wait_for("turn end", |e| turns(e) == 1);
    // The status is saved just after the turn's events are delivered.
    wait_status(&env, ChatStatus::Idle);
    let stored = env.store.list_events(&env.chat.id, None).unwrap();
    assert!(matches!(
        stored[0].event,
        ForgeEvent::UserMessage { queued: false, .. }
    ));
    assert!(matches!(
        stored.last().unwrap().event,
        ForgeEvent::TurnFinished { .. }
    ));
    let chat = env.store.get_chat(&env.chat.id).unwrap();
    assert_eq!(chat.status, ChatStatus::Idle);
    assert!(chat.runtime_session_id.is_some());
    assert!(env
        .sink
        .chats
        .lock()
        .unwrap()
        .iter()
        .any(|c| c.status == ChatStatus::Running));
}

#[test]
fn new_chat_spawns_with_session_id_and_saves_it() {
    let env = Env::new("replay", "two_messages.jsonl");
    env.send("hi");
    env.sink.wait_for("turn end", |e| turns(e) == 1);
    let args = env.file("args.log");
    let id = args
        .split("--session-id ")
        .nth(1)
        .and_then(|rest| rest.split_whitespace().next())
        .expect("spawned with --session-id");
    assert!(uuid::Uuid::parse_str(id).is_ok(), "{id}");
    assert!(!args.contains("--resume"), "{args}");
    // Saved before spawning (then confirmed by the session's init event).
    assert!(env
        .store
        .get_chat(&env.chat.id)
        .unwrap()
        .runtime_session_id
        .is_some());
}

#[test]
fn second_send_while_running_is_queued_on_the_same_process() {
    let env = Env::new("hang", "simple_read.jsonl");
    env.send("first");
    env.sink.wait_for("step start", |e| {
        e.iter()
            .any(|(_, x)| matches!(x.event, ForgeEvent::StepStarted { .. }))
    });
    env.send("second");
    env.sink.wait_for("queued message", |e| {
        e.iter().any(|(_, x)| {
            matches!(&x.event, ForgeEvent::UserMessage { queued: true, text, .. } if text == "second")
        })
    });
    assert_eq!(env.file("args.log").lines().count(), 1, "one process");
    env.sup.shutdown_all();
}

#[test]
fn attachment_is_sent_as_a_base64_image_block() {
    let env = Env::new("replay", "image_input.jsonl");
    let img = env.dir.path().join("red.png");
    std::fs::write(&img, b"\x89PNGfake").unwrap();
    let att = Attachment {
        path: img.display().to_string(),
        media_type: "image/png".into(),
        width: 1,
        height: 1,
    };
    env.sup
        .send(
            &env.chat.id,
            "what color?",
            vec![att],
            SendOptions::default(),
        )
        .unwrap();
    env.sink.wait_for("turn end", |e| turns(e) == 1);
    let line: serde_json::Value =
        serde_json::from_str(env.file("stdin.log").lines().next().unwrap()).unwrap();
    let content = &line["message"]["content"];
    assert_eq!(content[0]["type"], "text");
    assert_eq!(content[0]["text"], "what color?");
    assert_eq!(content[1]["type"], "image");
    assert_eq!(content[1]["source"]["media_type"], "image/png");
    assert_eq!(content[1]["source"]["data"], "iVBOR2Zha2U=");
}

#[test]
fn crash_mid_turn_fails_steps_reports_error_and_next_send_resumes() {
    let env = Env::new("crash", "simple_read.jsonl");
    env.send("build it");
    env.sink.wait_for("runtime error", |e| {
        e.iter()
            .any(|(_, x)| matches!(x.event, ForgeEvent::RuntimeError { .. }))
    });
    let events = env.store.list_events(&env.chat.id, None).unwrap();
    assert!(events.iter().any(|e| matches!(
        e.event,
        ForgeEvent::StepFinished {
            status: StepStatus::Failed,
            ..
        }
    )));
    assert!(events.iter().any(
        |e| matches!(&e.event, ForgeEvent::RuntimeError { message, .. } if message.contains("something broke"))
    ));
    // The status update follows the error event.
    wait_status(&env, ChatStatus::Error);
    env.send("try again");
    let deadline = Instant::now() + Duration::from_secs(5);
    while env.file("args.log").lines().count() < 2 {
        assert!(Instant::now() < deadline, "no respawn");
        std::thread::sleep(Duration::from_millis(20));
    }
    // The crash came before Claude Code started a session, so there is nothing
    // to resume: the retry starts a fresh session instead of a dead --resume.
    let second = env.file("args.log").lines().nth(1).unwrap().to_string();
    assert!(second.contains("--session-id"), "{second}");
    assert!(!second.contains("--resume"), "{second}");
}

#[test]
fn stop_interrupts_and_the_turn_ends_stopped() {
    let env = Env::new("hang", "simple_read.jsonl");
    env.send("long task");
    env.sink.wait_for("step start", |e| {
        e.iter()
            .any(|(_, x)| matches!(x.event, ForgeEvent::StepStarted { .. }))
    });
    env.sup.stop(&env.chat.id).unwrap();
    env.sink.wait_for("stopped turn", |e| {
        e.iter()
            .any(|(_, x)| matches!(x.event, ForgeEvent::TurnFinished { stopped: true, .. }))
    });
    assert!(!env.sink.kinds().contains(&"runtimeError".to_string()));
    wait_status(&env, ChatStatus::Idle);
    env.sup.shutdown_all();
}

#[test]
fn shutdown_all_leaves_no_child_running() {
    let env = Env::new("hang", "simple_read.jsonl");
    env.send("long task");
    env.sink.wait_for("step start", |e| {
        e.iter()
            .any(|(_, x)| matches!(x.event, ForgeEvent::StepStarted { .. }))
    });
    let pids = env.sup.child_pids();
    assert_eq!(pids.len(), 1);
    env.sup.shutdown_all();
    assert!(!alive(pids[0]), "child {} still alive", pids[0]);
}

#[test]
fn idle_process_is_reaped_and_next_send_resumes() {
    let env = Env::with_idle("replay", "simple_read.jsonl", Duration::from_millis(50));
    env.send("hi");
    env.sink.wait_for("turn end", |e| turns(e) == 1);
    let pid = env.sup.child_pids()[0];
    std::thread::sleep(Duration::from_millis(120));
    env.sup.reap_idle();
    assert!(env.sup.child_pids().is_empty());
    assert!(!alive(pid));
    env.send("again");
    env.sink.wait_for("second turn", |e| turns(e) == 2);
    let second = env.file("args.log").lines().nth(1).unwrap().to_string();
    assert!(second.contains("--resume"), "{second}");
}

fn wait_status(env: &Env, status: ChatStatus) {
    let deadline = Instant::now() + Duration::from_secs(5);
    while env.store.get_chat(&env.chat.id).unwrap().status != status {
        assert!(Instant::now() < deadline, "status never became {status:?}");
        std::thread::sleep(Duration::from_millis(10));
    }
}

fn alive(pid: u32) -> bool {
    std::thread::sleep(Duration::from_millis(100));
    std::process::Command::new("kill")
        .args(["-0", &pid.to_string()])
        .status()
        .map(|s| s.success())
        .unwrap_or(false)
}

#[allow(dead_code)]
fn _unused(_: &Path) {}

#[test]
fn first_send_titles_a_new_chat_and_later_sends_do_not() {
    let env = Env::new("replay", "simple_read.jsonl");
    env.send("Fix the login redirect\nand add a test");
    env.sink.wait_for("turn end", |e| turns(e) == 1);
    assert_eq!(
        env.store.get_chat(&env.chat.id).unwrap().title,
        "Fix the login redirect"
    );
    env.send("Something else entirely");
    env.sink.wait_for("second turn", |e| turns(e) == 2);
    assert_eq!(
        env.store.get_chat(&env.chat.id).unwrap().title,
        "Fix the login redirect"
    );
}

fn find_turns(env: &Env) -> Vec<bool> {
    env.sink
        .events
        .lock()
        .unwrap()
        .iter()
        .filter_map(|(_, e)| match e.event {
            ForgeEvent::TurnFinished { stopped, .. } => Some(stopped),
            _ => None,
        })
        .collect()
}

#[test]
fn queued_follow_up_keeps_the_chat_busy_after_the_first_result() {
    let env = Env::with_idle(
        "first-then-hang",
        "simple_read.jsonl",
        Duration::from_millis(0),
    );
    env.send("first");
    env.send("second");
    env.sink.wait_for("first turn", |e| turns(e) == 1);
    std::thread::sleep(Duration::from_millis(100));
    // Claude is now working on the follow-up.
    assert_eq!(
        env.store.get_chat(&env.chat.id).unwrap().status,
        ChatStatus::Running
    );
    env.sup.reap_idle();
    assert_eq!(env.sup.child_pids().len(), 1, "busy process was reaped");
    env.sup.stop(&env.chat.id).unwrap();
    env.sink.wait_for("stopped follow-up", |e| turns(e) == 2);
    assert_eq!(find_turns(&env), vec![false, true]);
    wait_status(&env, ChatStatus::Idle);
    env.sup.shutdown_all();
}

#[test]
fn missing_claude_records_the_message_and_an_inline_error() {
    let env = Env::new("replay", "simple_read.jsonl");
    let sup = Supervisor::new(env.store.clone(), env.sink.clone()).with_path_env(String::new());
    sup.send(&env.chat.id, "hello", vec![], SendOptions::default())
        .unwrap();
    let events = env.store.list_events(&env.chat.id, None).unwrap();
    let kinds: Vec<_> = events
        .iter()
        .map(|e| {
            serde_json::to_value(&e.event).unwrap()["type"]
                .as_str()
                .unwrap()
                .to_string()
        })
        .collect();
    assert_eq!(kinds, vec!["userMessage", "runtimeError", "turnFinished"]);
    assert_eq!(
        env.store.get_chat(&env.chat.id).unwrap().status,
        ChatStatus::Error
    );
}

#[test]
fn missing_primary_folder_is_reported_and_no_session_is_saved() {
    let env = Env::new("replay", "simple_read.jsonl");
    std::fs::remove_dir_all(env.dir.path().join("ws")).unwrap();
    env.send("hello");
    let events = env.store.list_events(&env.chat.id, None).unwrap();
    assert!(events.iter().any(
        |e| matches!(&e.event, ForgeEvent::RuntimeError { message, .. } if message.contains("Folder missing"))
    ));
    assert!(matches!(events[0].event, ForgeEvent::UserMessage { .. }));
    assert!(env
        .store
        .get_chat(&env.chat.id)
        .unwrap()
        .runtime_session_id
        .is_none());
    assert!(env.file("args.log").is_empty(), "claude should not start");
}

#[test]
fn shutdown_kills_the_agents_children_too() {
    let env = Env::new("hang", "simple_read.jsonl");
    env.send("start a dev server");
    env.sink.wait_for("step start", |e| {
        e.iter()
            .any(|(_, x)| matches!(x.event, ForgeEvent::StepStarted { .. }))
    });
    let deadline = Instant::now() + Duration::from_secs(5);
    while env.file("bg.pid").trim().is_empty() {
        assert!(Instant::now() < deadline, "no background child");
        std::thread::sleep(Duration::from_millis(20));
    }
    let bg: u32 = env.file("bg.pid").trim().parse().unwrap();
    assert!(alive(bg));
    env.sup.shutdown_all();
    assert!(!alive(bg), "background child {bg} survived");
}

#[test]
fn close_chat_ends_an_idle_process_but_not_a_busy_one() {
    let env = Env::new("replay", "simple_read.jsonl");
    env.send("hi");
    env.sink.wait_for("turn end", |e| turns(e) == 1);
    wait_status(&env, ChatStatus::Idle);
    assert!(env.sup.close_if_idle(&env.chat.id));
    assert!(env.sup.child_pids().is_empty());

    let busy = Env::new("hang", "simple_read.jsonl");
    busy.send("long");
    busy.sink.wait_for("step", |e| {
        e.iter()
            .any(|(_, x)| matches!(x.event, ForgeEvent::StepStarted { .. }))
    });
    assert!(!busy.sup.close_if_idle(&busy.chat.id));
    assert_eq!(busy.sup.child_pids().len(), 1);
    busy.sup.close_chat(&busy.chat.id);
    assert!(busy.sup.child_pids().is_empty());
}

#[test]
fn spawns_with_the_agents_plugin_when_agents_has_unlinked_items() {
    let env0 = tempfile::tempdir().unwrap();
    let agents = env0.path().join(".agents");
    let claude = env0.path().join(".claude");
    std::fs::create_dir_all(agents.join("skills/new-skill")).unwrap();
    std::fs::write(agents.join("skills/new-skill/SKILL.md"), "x").unwrap();
    std::fs::write(agents.join("AGENTS.md"), "# rules").unwrap();
    std::fs::create_dir_all(&claude).unwrap();
    let plugin_out = env0.path().join("app/agents-plugin");

    let env = Env::new("replay", "simple_read.jsonl");
    let manifest = env!("CARGO_MANIFEST_DIR");
    let sup = Supervisor::new(env.store.clone(), env.sink.clone())
        .with_claude_path(PathBuf::from(format!("{manifest}/tests/fake-claude.sh")))
        .with_env(vec![
            ("FAKE_MODE".into(), "replay".into()),
            (
                "FAKE_FIXTURE".into(),
                format!("{manifest}/tests/fixtures/claude/simple_read.jsonl"),
            ),
            (
                "FAKE_ARGS".into(),
                env.dir.path().join("args.log").display().to_string(),
            ),
            (
                "FAKE_STDIN".into(),
                env.dir.path().join("stdin.log").display().to_string(),
            ),
        ])
        .with_agents_config(agents.clone(), claude, plugin_out.clone());
    sup.send(&env.chat.id, "hi", vec![], SendOptions::default())
        .unwrap();
    env.sink.wait_for("turn end", |e| turns(e) == 1);
    let args = env.file("args.log");
    assert!(
        args.contains(&format!("--plugin-dir {}", plugin_out.display())),
        "{args}"
    );
    assert!(
        args.contains(&format!(
            "--append-system-prompt-file {}",
            agents.join("AGENTS.md").display()
        )),
        "{args}"
    );
    assert!(plugin_out.join("skills/new-skill/SKILL.md").exists());
    sup.shutdown_all();
}

#[test]
fn close_idle_chats_restarts_only_idle_processes() {
    let idle = Env::new("replay", "simple_read.jsonl");
    idle.send("hi");
    idle.sink.wait_for("turn end", |e| turns(e) == 1);
    wait_status(&idle, ChatStatus::Idle);
    assert_eq!(idle.sup.close_idle_chats(), 1);
    assert!(idle.sup.child_pids().is_empty());
}

#[test]
fn codex_first_send_saves_the_thread_and_finishes_the_turn() {
    let env = Env::codex("replay");
    env.send("edit something");
    env.sink.wait_for("turn end", |e| turns(e) == 1);
    wait_status(&env, ChatStatus::Idle);
    let chat = env.store.get_chat(&env.chat.id).unwrap();
    assert_eq!(chat.runtime_session_id.as_deref(), Some("thread-fake-1"));
    let kinds = env.sink.kinds();
    assert!(kinds.contains(&"textDone".to_string()), "{kinds:?}");
    assert!(env.file("args.log").starts_with("app-server"));
}

#[test]
fn codex_new_process_resumes_the_saved_thread() {
    let env = Env::codex("replay");
    env.send("one");
    env.sink.wait_for("first turn", |e| turns(e) == 1);
    env.sup.close_chat(&env.chat.id);
    env.send("two");
    env.sink.wait_for("second turn", |e| turns(e) == 2);
    let stdin = env.file("stdin.log");
    assert!(stdin.contains("\"thread/resume\""), "{stdin}");
    assert!(stdin.contains("thread-fake-1"));
}

#[test]
fn codex_stop_interrupts_and_the_process_stays_up() {
    let env = Env::codex("hang");
    env.send("long job");
    env.sink.wait_for("step", |e| {
        e.iter()
            .any(|(_, s)| matches!(s.event, ForgeEvent::StepStarted { .. }))
    });
    let pids = env.sup.child_pids();
    env.sup.stop(&env.chat.id).unwrap();
    env.sink.wait_for("stopped turn", |e| turns(e) == 1);
    assert_eq!(find_turns(&env), vec![true]);
    assert_eq!(env.sup.child_pids(), pids);
    env.sup.shutdown_all();
}

#[test]
fn codex_crash_mid_turn_reports_an_error() {
    let env = Env::codex("crash");
    env.send("build");
    env.sink.wait_for("turn end", |e| turns(e) == 1);
    wait_status(&env, ChatStatus::Error);
    let stored = env.store.list_events(&env.chat.id, None).unwrap();
    assert!(stored.iter().any(|e| matches!(&e.event,
        ForgeEvent::RuntimeError { message, .. } if message.starts_with("Codex exited") && message.contains("something broke"))));
}

#[test]
fn codex_thread_that_cannot_resume_ends_the_turn_with_an_error() {
    let env = Env::codex("resume-missing");
    env.store
        .set_chat_session(&env.chat.id, "old-thread")
        .unwrap();
    env.send("hello");
    env.sink.wait_for("turn end", |e| turns(e) == 1);
    let stored = env.store.list_events(&env.chat.id, None).unwrap();
    assert!(stored.iter().any(|e| matches!(&e.event,
        ForgeEvent::RuntimeError { message, retryable: false } if message.contains("can't be resumed"))));
}

#[test]
fn missing_codex_records_the_message_and_an_inline_error() {
    let env = Env::new("replay", "simple_read.jsonl");
    env.store.set_chat_runtime(&env.chat.id, "codex").unwrap();
    let sup = Supervisor::new(env.store.clone(), env.sink.clone()).with_path_env(String::new());
    sup.send(&env.chat.id, "hello", vec![], SendOptions::default())
        .unwrap();
    let events = env.store.list_events(&env.chat.id, None).unwrap();
    assert!(matches!(&events[1].event,
        ForgeEvent::RuntimeError { message, .. } if message.contains("brew install codex")));
    assert!(matches!(events[2].event, ForgeEvent::TurnFinished { .. }));
}

#[test]
fn codex_turns_never_leave_the_chat_looking_busy() {
    // The fake answers instantly, so the turn can finish on the reader thread
    // while send() is still returning. The next message must not be "queued".
    for _ in 0..20 {
        let env = Env::codex("replay");
        env.send("one");
        env.sink.wait_for("turn end", |e| turns(e) == 1);
        wait_status(&env, ChatStatus::Idle);
        env.send("two");
        env.sink.wait_for("second turn", |e| turns(e) == 2);
        let stored = env.store.list_events(&env.chat.id, None).unwrap();
        let queued: Vec<bool> = stored
            .iter()
            .filter_map(|e| match e.event {
                ForgeEvent::UserMessage { queued, .. } => Some(queued),
                _ => None,
            })
            .collect();
        assert_eq!(queued, vec![false, false]);
        env.sup.shutdown_all();
    }
}

#[test]
fn codex_after_a_failed_resume_the_next_message_errors_instead_of_hanging() {
    let env = Env::codex("resume-missing");
    env.store
        .set_chat_session(&env.chat.id, "old-thread")
        .unwrap();
    env.send("hello");
    env.sink.wait_for("first turn", |e| turns(e) == 1);
    env.send("hello again");
    env.sink.wait_for("second turn", |e| turns(e) == 2);
    wait_status(&env, ChatStatus::Error);
    env.sup.shutdown_all();
}

#[test]
fn codex_stop_while_starting_up_ends_the_waiting_turn() {
    let env = Env::codex("slow-start");
    env.send("hello");
    wait_status(&env, ChatStatus::Running);
    env.sup.stop(&env.chat.id).unwrap();
    env.sink.wait_for("stopped", |e| turns(e) == 1);
    assert_eq!(find_turns(&env), vec![true]);
    wait_status(&env, ChatStatus::Idle);
    env.sup.shutdown_all();
}

#[test]
fn codex_that_exits_at_once_reports_an_error_instead_of_hanging() {
    let env = Env::codex("replay");
    let sup = Supervisor::new(env.store.clone(), env.sink.clone())
        .with_codex_path(PathBuf::from("/usr/bin/false"));
    for n in 1..=2 {
        sup.send(&env.chat.id, "hello", vec![], SendOptions::default())
            .unwrap();
        env.sink.wait_for("turn end", |e| turns(e) == n);
        wait_status(&env, ChatStatus::Error);
    }
}

#[test]
fn codex_whose_first_write_fails_is_not_reused() {
    let env = Env::codex("replay");
    let manifest = env!("CARGO_MANIFEST_DIR");
    let sup = Supervisor::new(env.store.clone(), env.sink.clone()).with_codex_path(PathBuf::from(
        format!("{manifest}/tests/fake-codex-closed-stdin.sh"),
    ));
    for n in 1..=2 {
        sup.send(&env.chat.id, "hello", vec![], SendOptions::default())
            .unwrap();
        env.sink.wait_for("turn end", |e| turns(e) == n);
        wait_status(&env, ChatStatus::Error);
    }
    sup.shutdown_all();
}

#[test]
fn a_follow_up_never_shows_idle_while_it_runs() {
    // first-then-hang: the first message finishes at once, the second hangs.
    for _ in 0..30 {
        let env = Env::new("first-then-hang", "simple_read.jsonl");
        env.sink
            .slow_user_messages
            .store(true, std::sync::atomic::Ordering::SeqCst);
        env.send("one");
        env.send("two");
        env.sink.wait_for("second step", |e| {
            e.iter()
                .filter(|(_, s)| matches!(s.event, ForgeEvent::StepStarted { .. }))
                .count()
                >= 2
        });
        std::thread::sleep(Duration::from_millis(50));
        assert_eq!(
            env.store.get_chat(&env.chat.id).unwrap().status,
            ChatStatus::Running
        );
        env.sup.shutdown_all();
    }
}

fn on(connection: Option<&str>, model: Option<&str>) -> SendOptions {
    SendOptions {
        connection: connection.map(str::to_string),
        model: model.map(str::to_string),
        ..SendOptions::default()
    }
}

impl Env {
    fn add(&self, id: &str, style: ApiStyle, sign_in: SignIn, key: Option<&str>) {
        connections::save(
            &self.store,
            &*self.secrets,
            Connection {
                id: id.into(),
                name: id.into(),
                style,
                base_url: "https://ep.test/v1".into(),
                sign_in,
                models: vec![ConnectionModel {
                    id: "m1".into(),
                    label: "M1".into(),
                    context_window: Some(64000),
                }],
                preset: None,
            },
            key.map(str::to_string),
        )
        .unwrap();
    }

    fn error_contains(&self, text: &str) -> bool {
        wait_status(self, ChatStatus::Error);
        self.store
            .list_events(&self.chat.id, None)
            .unwrap()
            .iter()
            .any(|e| matches!(&e.event, ForgeEvent::RuntimeError { message, .. } if message.contains(text)))
    }
}

#[test]
fn the_migrated_gateway_runs_claude_with_the_v020_env() {
    let env = Env::new("replay", "simple_read.jsonl");
    env.store
        .set_setting("gateway.url", "https://gw.test")
        .unwrap();
    connections::migrate_gateway(&env.store);
    env.sup
        .send(&env.chat.id, "hi", vec![], on(Some("gateway"), None))
        .unwrap();
    env.sink.wait_for("turn end", |e| turns(e) == 1);
    assert_eq!(
        env.file("env.log").trim(),
        "BASE=https://gw.test/anthropic KEY=unused TOKEN=unset"
    );
}

#[test]
fn a_bearer_connection_passes_its_key_as_the_auth_token() {
    let env = Env::new("replay", "simple_read.jsonl");
    env.add("or", ApiStyle::Anthropic, SignIn::Bearer, Some("sk-or-1"));
    env.sup
        .send(&env.chat.id, "hi", vec![], on(Some("or"), Some("m1")))
        .unwrap();
    env.sink.wait_for("turn end", |e| turns(e) == 1);
    assert_eq!(
        env.file("env.log").trim(),
        "BASE=https://ep.test/v1 KEY= TOKEN=sk-or-1"
    );
    assert!(!env.file("args.log").contains("sk-or-1"));
}

#[test]
fn a_chat_without_a_connection_gets_no_connection_env() {
    let env = Env::new("replay", "simple_read.jsonl");
    env.add("or", ApiStyle::Anthropic, SignIn::Bearer, Some("sk-or-1"));
    env.send("hi");
    env.sink.wait_for("turn end", |e| turns(e) == 1);
    assert_eq!(
        env.file("env.log").trim(),
        "BASE=unset KEY=unset TOKEN=unset"
    );
}

#[test]
fn switching_connection_between_turns_respawns_with_the_new_env() {
    let env = Env::new("replay", "simple_read.jsonl");
    env.add("gw", ApiStyle::Anthropic, SignIn::None, None);
    env.sup
        .send(&env.chat.id, "one", vec![], on(None, None))
        .unwrap();
    env.sink.wait_for("first turn", |e| turns(e) == 1);
    env.sup
        .send(&env.chat.id, "two", vec![], on(Some("gw"), None))
        .unwrap();
    env.sink.wait_for("second turn", |e| turns(e) == 2);
    let log = env.file("env.log");
    let lines: Vec<&str> = log.lines().collect();
    assert_eq!(
        lines,
        [
            "BASE=unset KEY=unset TOKEN=unset",
            "BASE=https://ep.test/v1 KEY=unused TOKEN=unset"
        ]
    );
}

#[test]
fn a_removed_connection_explains_and_does_not_start() {
    let env = Env::new("replay", "simple_read.jsonl");
    env.sup
        .send(&env.chat.id, "hi", vec![], on(Some("gone"), None))
        .unwrap();
    assert!(env.error_contains("That connection was removed"));
    assert!(env.file("args.log").is_empty(), "claude should not start");
}

#[test]
fn a_connection_missing_its_key_explains_and_does_not_start() {
    let env = Env::new("replay", "simple_read.jsonl");
    env.add("or", ApiStyle::Anthropic, SignIn::Bearer, None);
    env.sup
        .send(&env.chat.id, "hi", vec![], on(Some("or"), None))
        .unwrap();
    assert!(env.error_contains("or needs its API key"));
    assert!(env.file("args.log").is_empty());
}

#[test]
fn an_openai_connection_in_a_claude_chat_is_refused() {
    let env = Env::new("replay", "simple_read.jsonl");
    env.add("xai", ApiStyle::Openai, SignIn::Bearer, Some("k"));
    env.sup
        .send(&env.chat.id, "hi", vec![], on(Some("xai"), None))
        .unwrap();
    assert!(env.error_contains("xai uses the OpenAI API, so it runs in OpenAI chats"));
    assert!(env.file("args.log").is_empty());
}

#[test]
fn an_anthropic_connection_in_a_codex_chat_is_refused() {
    let env = Env::codex("replay");
    env.add("gw", ApiStyle::Anthropic, SignIn::None, None);
    env.sup
        .send(&env.chat.id, "hi", vec![], on(Some("gw"), None))
        .unwrap();
    assert!(env.error_contains("gw uses the Anthropic API, so it runs in Claude chats"));
    assert!(env.file("args.log").is_empty());
}

#[test]
fn a_codex_chat_on_an_openai_connection_gets_provider_flags_and_the_key_env() {
    let env = Env::codex("replay");
    env.add("xai", ApiStyle::Openai, SignIn::Bearer, Some("sk-xai-1"));
    env.sup
        .send(&env.chat.id, "hi", vec![], on(Some("xai"), Some("m1")))
        .unwrap();
    env.sink.wait_for("turn end", |e| turns(e) == 1);
    let args = env.file("args.log");
    assert!(
        args.trim().starts_with("-c model_provider=\"forge\" -c model_providers.forge={name=\"xai\", base_url=\"https://ep.test/v1\", wire_api=\"responses\", env_key=\"FORGE_PROVIDER_API_KEY\"} -c model_context_window=64000 app-server"),
        "{args}"
    );
    assert!(!args.contains("sk-xai-1"));
    assert!(
        env.file("env.log").contains("PROVIDER_KEY=sk-xai-1"),
        "{}",
        env.file("env.log")
    );
}

#[test]
fn a_codex_chat_without_a_connection_has_no_provider_flags() {
    let env = Env::codex("replay");
    env.send("hi");
    env.sink.wait_for("turn end", |e| turns(e) == 1);
    assert_eq!(env.file("args.log").trim(), "app-server");
}

#[test]
fn a_send_records_the_chats_model_and_connection() {
    let env = Env::new("replay", "simple_read.jsonl");
    env.add("gw", ApiStyle::Anthropic, SignIn::None, None);
    env.sup
        .send(&env.chat.id, "hi", vec![], on(Some("gw"), Some("m1")))
        .unwrap();
    env.sink.wait_for("turn end", |e| turns(e) == 1);
    let chat = env.store.get_chat(&env.chat.id).unwrap();
    assert_eq!(chat.model.as_deref(), Some("m1"));
    assert_eq!(chat.connection.as_deref(), Some("gw"));
    env.sup
        .send(&env.chat.id, "again", vec![], on(None, None))
        .unwrap();
    env.sink.wait_for("turn end", |e| turns(e) == 2);
    let chat = env.store.get_chat(&env.chat.id).unwrap();
    assert_eq!((chat.model, chat.connection), (None, None));
}

#[test]
fn the_workspace_model_override_is_not_passed_as_a_model() {
    let env = Env::new("replay", "simple_read.jsonl");
    let ws = env.store.get_workspace(&env.chat.workspace_id).unwrap();
    env.store
        .update_workspace(
            &ws.id,
            NewWorkspace {
                name: ws.name.clone(),
                folders: ws
                    .folders
                    .iter()
                    .map(|f| NewFolder {
                        path: f.path.clone(),
                        read_only: f.read_only,
                    })
                    .collect(),
                model_override: Some("codex|gpt-x|".into()),
                dev_command: None,
                require_signed: false,
                notes: None,
            },
        )
        .unwrap();
    env.send("hi");
    env.sink.wait_for("turn end", |e| turns(e) == 1);
    assert!(
        !env.file("args.log").contains("gpt-x"),
        "{}",
        env.file("args.log")
    );
}

fn link_notes(env: &Env, helm: bool) -> PathBuf {
    let notes = env.dir.path().join("notes");
    std::fs::create_dir_all(&notes).unwrap();
    if helm {
        std::fs::write(
            notes.join("helm-project.json"),
            r#"{"id":"P1","name":"Forge"}"#,
        )
        .unwrap();
    }
    let ws = env.store.get_workspace(&env.chat.workspace_id).unwrap();
    env.store
        .update_workspace(
            &ws.id,
            NewWorkspace {
                name: ws.name.clone(),
                folders: ws
                    .folders
                    .iter()
                    .map(|f| NewFolder {
                        path: f.path.clone(),
                        read_only: f.read_only,
                    })
                    .collect(),
                model_override: None,
                dev_command: None,
                require_signed: false,
                notes: Some(forge_core::store::ProjectNotes {
                    path: notes.clone(),
                    helm,
                }),
            },
        )
        .unwrap();
    notes
}

#[test]
fn a_linked_notes_folder_is_writable_and_explained_to_claude() {
    let env = Env::new("replay", "simple_read.jsonl");
    let notes = link_notes(&env, true);
    env.send("hi");
    env.sink.wait_for("turn end", |e| turns(e) == 1);
    let args = env.file("args.log");
    assert!(
        args.contains(&format!("--add-dir {}", notes.display())),
        "{args}"
    );
    assert!(args.contains("--append-system-prompt"), "{args}");
    assert!(args.contains("Helm project \"Forge\""), "{args}");
}

#[test]
fn a_linked_notes_folder_is_writable_and_explained_to_codex() {
    let env = Env::codex("replay");
    let notes = link_notes(&env, false);
    env.send("hi");
    env.sink.wait_for("turn end", |e| turns(e) == 1);
    let stdin = env.file("stdin.log");
    let start = stdin
        .lines()
        .find(|l| l.contains("thread/start"))
        .expect("thread/start");
    let v: serde_json::Value = serde_json::from_str(start).unwrap();
    let roots = v["params"]["sandboxPolicy"]["writableRoots"].to_string()
        + &v["params"]["config"].to_string()
        + &v["params"].to_string();
    assert!(roots.contains(&notes.display().to_string()), "{start}");
    let dev = v["params"]["developerInstructions"]
        .as_str()
        .unwrap_or_default();
    assert!(dev.contains("project notes"), "{start}");
    assert!(dev.contains(&notes.display().to_string()), "{start}");
}

#[test]
fn notes_that_are_the_workspace_folder_still_get_the_instruction_without_a_second_add_dir() {
    let env = Env::new("replay", "simple_read.jsonl");
    let ws = env.store.get_workspace(&env.chat.workspace_id).unwrap();
    let primary = ws.folders[0].path.clone();
    env.store
        .update_workspace(
            &ws.id,
            NewWorkspace {
                name: ws.name.clone(),
                folders: vec![NewFolder {
                    path: primary.clone(),
                    read_only: false,
                }],
                model_override: None,
                dev_command: None,
                require_signed: false,
                notes: Some(forge_core::store::ProjectNotes {
                    path: primary.clone(),
                    helm: false,
                }),
            },
        )
        .unwrap();
    env.send("hi");
    env.sink.wait_for("turn end", |e| turns(e) == 1);
    let args = env.file("args.log");
    assert!(args.contains("--append-system-prompt"), "{args}");
    assert!(!args.contains("--add-dir"), "{args}");
}

#[test]
fn claude_chats_get_the_forge_todo_server_preapproved_and_explained() {
    let env = Env::new("replay", "simple_read.jsonl");
    let db = env.dir.path().join("forge.db");
    let sup = Supervisor::new(env.store.clone(), env.sink.clone())
        .with_claude_path(PathBuf::from(format!(
            "{}/tests/fake-claude.sh",
            env!("CARGO_MANIFEST_DIR")
        )))
        .with_env(vec![
            ("FAKE_MODE".into(), "replay".into()),
            (
                "FAKE_FIXTURE".into(),
                format!(
                    "{}/tests/fixtures/claude/simple_read.jsonl",
                    env!("CARGO_MANIFEST_DIR")
                ),
            ),
            (
                "FAKE_ARGS".into(),
                env.dir.path().join("args.log").display().to_string(),
            ),
            (
                "FAKE_STDIN".into(),
                env.dir.path().join("stdin.log").display().to_string(),
            ),
        ])
        .with_todo_server(PathBuf::from("/Apps/Forge"), db.clone());
    sup.send(&env.chat.id, "hi", vec![], SendOptions::default())
        .unwrap();
    env.sink.wait_for("turn end", |e| turns(e) == 1);
    let args = env.file("args.log");
    assert!(args.contains("--mcp-config"), "{args}");
    assert!(args.contains(r#""command":"/Apps/Forge""#), "{args}");
    assert!(args.contains(r#""args":["--mcp-todos"]"#), "{args}");
    assert!(
        args.contains(&format!(r#""FORGE_WORKSPACE":"{}""#, env.chat.workspace_id)),
        "{args}"
    );
    assert!(
        args.contains(&format!(r#""FORGE_CHAT":"{}""#, env.chat.id)),
        "{args}"
    );
    assert!(args.contains("--allowedTools mcp__forge"), "{args}");
    assert!(args.contains("To do list"), "{args}");
}

#[test]
fn codex_chats_get_the_forge_todo_server() {
    let env = Env::codex("replay");
    let manifest = env!("CARGO_MANIFEST_DIR");
    let d = env.dir.path();
    let sup = Supervisor::new(env.store.clone(), env.sink.clone())
        .with_codex_path(PathBuf::from(format!("{manifest}/tests/fake-codex.py")))
        .with_env(vec![
            ("FAKE_MODE".into(), "replay".into()),
            (
                "FAKE_CODEX_FIXTURE".into(),
                format!("{manifest}/tests/fixtures/codex/edit-and-run.jsonl"),
            ),
            ("FAKE_ARGS".into(), d.join("args.log").display().to_string()),
            (
                "FAKE_STDIN".into(),
                d.join("stdin.log").display().to_string(),
            ),
        ])
        .with_todo_server(PathBuf::from("/Apps/Forge"), d.join("forge.db"));
    sup.send(&env.chat.id, "hi", vec![], SendOptions::default())
        .unwrap();
    env.sink.wait_for("turn end", |e| turns(e) == 1);
    let args = env.file("args.log");
    assert!(
        args.contains(r#"mcp_servers.forge.command="/Apps/Forge""#),
        "{args}"
    );
    assert!(
        args.contains(r#"mcp_servers.forge.args=["--mcp-todos"]"#),
        "{args}"
    );
    assert!(args.contains("mcp_servers.forge.env={FORGE_DB="), "{args}");
    // Codex runs with approvals "never", so Forge's own tools are pre-approved.
    assert!(
        args.contains(r#"mcp_servers.forge.default_tools_approval_mode="approve""#),
        "{args}"
    );
    let start = env.file("stdin.log");
    assert!(start.contains("To do list"), "{start}");
}

#[test]
fn without_the_todo_server_nothing_is_added() {
    let env = Env::new("replay", "simple_read.jsonl");
    env.send("hi");
    env.sink.wait_for("turn end", |e| turns(e) == 1);
    let args = env.file("args.log");
    assert!(!args.contains("--mcp-config"), "{args}");
    assert!(!args.contains("To do list"), "{args}");
}

#[test]
fn a_steered_message_does_not_leave_the_chat_working() {
    let env = Env::new("steer", "simple_read.jsonl");
    env.send("one");
    wait_status(&env, ChatStatus::Running);
    env.send("two");
    env.sink.wait_for("turn end", |e| turns(e) == 1);
    wait_status(&env, ChatStatus::Idle);
    let events = env.store.list_events(&env.chat.id, None).unwrap();
    assert!(events
        .iter()
        .any(|e| matches!(e.event, ForgeEvent::MessageSteered)));
}
