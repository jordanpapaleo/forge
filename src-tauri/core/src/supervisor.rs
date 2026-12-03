//! Owns one long-lived agent process per active chat: `claude` (Claude Code)
//! or `codex app-server` (OpenAI models), chosen by the chat's runtime.
//!
//! Sending records the user's message, then writes the runtime's message
//! lines to the chat's process (spawning it, or resuming its saved session,
//! when needed). A reader thread feeds stdout to the runtime's `AgentDriver`,
//! stores the resulting `ForgeEvent`s, hands them to the `Sink` (the app emits
//! them to the window), and writes the driver's replies back. Each message is
//! one turn; a message sent while a turn runs is steered into it when the
//! agent takes it mid-turn (`MessageSteered`), else queued for its own turn. Processes outlive chat switches;
//! idle ones are reaped and resumed on the next message.

use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::os::unix::process::CommandExt;
use std::path::PathBuf;
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, Weak};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use serde_json::Value;
use ts_rs::TS;

use crate::connections::{self, ApiStyle};
use crate::env;
use crate::events::{Attachment, ForgeEvent};
use crate::runtime::claude::driver::ClaudeDriver;
use crate::runtime::claude::launch::{self, AgentMode, LaunchSpec, SessionMode};
use crate::runtime::codex::driver::CodexDriver;
use crate::runtime::AgentDriver;
use crate::secrets::{MemorySecrets, Secrets};
use crate::store::{Chat, ChatStatus, Store, StoredEvent};

const STDERR_TAIL: usize = 2000;
/// How long a closing process gets after stdin closes, then after SIGTERM.
const EXIT_GRACE: Duration = Duration::from_millis(1500);
const TERM_GRACE: Duration = Duration::from_millis(500);
/// The title the UI gives new chats; the first message replaces it.
pub const NEW_CHAT_TITLE: &str = "New chat";

/// Where stored and streaming events go (the app emits them to the window).
pub trait Sink: Send + Sync {
    fn event(&self, chat_id: &str, event: &StoredEvent);
    fn chat(&self, chat: &Chat);
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct SendOptions {
    pub model: Option<String>,
    pub mode: AgentMode,
    /// The model connection to run on (`connections::Connection` id); `None`
    /// is the agent's own login.
    #[serde(default)]
    pub connection: Option<String>,
}

struct Proc {
    child: Mutex<Child>,
    stdin: Mutex<Option<ChildStdin>>,
    driver: Mutex<Box<dyn AgentDriver>>,
    /// "Claude Code" or "Codex", for messages.
    label: &'static str,
    /// Turns sent but not yet finished (a queued follow-up counts too).
    pending: AtomicUsize,
    /// Set when Forge ends the process on purpose (quit, idle reap, respawn).
    closed: AtomicBool,
    /// Set once the process's exit has been handled (reader or watcher).
    ended: AtomicBool,
    /// Set when the process ended with no turn waiting: a later send must
    /// fail instead of waiting on it.
    abandoned: AtomicBool,
    /// Held while a turn is counted and the chat's status changes with it, so
    /// "count + Running" and "finish + Idle" never interleave.
    turns: Mutex<()>,
    last_activity: Mutex<Instant>,
    opts: SendOptions,
    pid: u32,
}

impl Proc {
    fn busy(&self) -> bool {
        self.pending.load(Ordering::SeqCst) > 0
    }

    /// One turn finished. Returns the turns still outstanding.
    fn finish_turn(&self) -> usize {
        let prev = self
            .pending
            .fetch_update(Ordering::SeqCst, Ordering::SeqCst, |n| {
                Some(n.saturating_sub(1))
            })
            .unwrap_or(0);
        prev.saturating_sub(1)
    }

    fn write_line(&self, value: &Value) -> std::io::Result<()> {
        let mut guard = self.stdin.lock().unwrap_or_else(|e| e.into_inner());
        let stdin = guard
            .as_mut()
            .ok_or_else(|| std::io::Error::other("stdin closed"))?;
        writeln!(stdin, "{value}")?;
        stdin.flush()
    }

    fn exited_within(&self, grace: Duration) -> bool {
        let deadline = Instant::now() + grace;
        loop {
            let done = self
                .child
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .try_wait()
                .map(|s| s.is_some())
                .unwrap_or(true);
            if done {
                return true;
            }
            if Instant::now() >= deadline {
                return false;
            }
            std::thread::sleep(Duration::from_millis(20));
        }
    }

    /// Ends the process and everything it started (it runs in its own
    /// process group): close stdin and let Claude Code exit, then SIGTERM the
    /// group, then SIGKILL it.
    fn close(&self) {
        self.closed.store(true, Ordering::SeqCst);
        self.stdin.lock().unwrap_or_else(|e| e.into_inner()).take();
        let exited = self.exited_within(EXIT_GRACE);
        if !exited {
            signal_group(self.pid, "TERM");
            if !self.exited_within(TERM_GRACE) {
                signal_group(self.pid, "KILL");
            }
        }
        // Children (MCP servers, background jobs) may outlive a clean exit.
        signal_group(self.pid, "TERM");
        let mut child = self.child.lock().unwrap_or_else(|e| e.into_inner());
        let _ = child.kill();
        let _ = child.wait();
    }
}

fn signal_group(pgid: u32, signal: &str) {
    let _ = Command::new("/bin/kill")
        .args([format!("-{signal}"), format!("-{pgid}")])
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status();
}

struct Inner {
    store: Arc<Store>,
    sink: Arc<dyn Sink>,
    claude_path: Option<PathBuf>,
    codex_path: Option<PathBuf>,
    path_env: Option<String>,
    env: Vec<(String, String)>,
    idle_timeout: Duration,
    procs: Mutex<HashMap<String, Arc<Proc>>>,
    /// (~/.agents, ~/.claude, plugin output folder) when Forge loads ~/.agents.
    agents_config: Option<(PathBuf, PathBuf, PathBuf)>,
    /// Connection keys (the Keychain in the app).
    secrets: Arc<dyn Secrets>,
    /// (Forge binary, database) for the To do tool server (`mcp.rs`).
    todo_server: Option<(PathBuf, PathBuf)>,
}

pub struct Supervisor {
    inner: Arc<Inner>,
}

impl Supervisor {
    pub fn new(store: Arc<Store>, sink: Arc<dyn Sink>) -> Supervisor {
        Supervisor {
            inner: Arc::new(Inner {
                store,
                sink,
                claude_path: None,
                codex_path: None,
                path_env: None,
                env: Vec::new(),
                idle_timeout: Duration::from_secs(600),
                procs: Mutex::new(HashMap::new()),
                agents_config: None,
                secrets: Arc::new(MemorySecrets::default()),
                todo_server: None,
            }),
        }
    }

    fn inner_mut(&mut self) -> &mut Inner {
        Arc::get_mut(&mut self.inner).expect("configure the supervisor before use")
    }

    /// Use a specific `codex` binary (tests use a fake).
    pub fn with_codex_path(mut self, path: PathBuf) -> Self {
        self.inner_mut().codex_path = Some(path);
        self
    }

    /// Use a specific `claude` binary (tests use a fake).
    pub fn with_claude_path(mut self, path: PathBuf) -> Self {
        self.inner_mut().claude_path = Some(path);
        self
    }

    /// Use this PATH instead of the login shell's (tests).
    pub fn with_path_env(mut self, path: String) -> Self {
        self.inner_mut().path_env = Some(path);
        self
    }

    pub fn with_env(mut self, vars: Vec<(String, String)>) -> Self {
        self.inner_mut().env = vars;
        self
    }

    /// Load the user's ~/.agents config into every chat (see `agents_config`).
    pub fn with_agents_config(
        mut self,
        agents_root: PathBuf,
        claude_root: PathBuf,
        plugin_out: PathBuf,
    ) -> Self {
        self.inner_mut().agents_config = Some((agents_root, claude_root, plugin_out));
        self
    }

    /// Where connection keys come from (the Keychain in the app).
    pub fn with_secrets(mut self, secrets: Arc<dyn Secrets>) -> Self {
        self.inner_mut().secrets = secrets;
        self
    }

    /// Give every chat Forge's To do tool server: `exe --mcp-todos` on `db`.
    pub fn with_todo_server(mut self, exe: PathBuf, db: PathBuf) -> Self {
        self.inner_mut().todo_server = Some((exe, db));
        self
    }

    pub fn with_idle_timeout(mut self, timeout: Duration) -> Self {
        self.inner_mut().idle_timeout = timeout;
        self
    }

    /// Sends a user message. The message is recorded first, so it is never
    /// lost; anything that stops it reaching Claude Code is shown inline.
    pub fn send(
        &self,
        chat_id: &str,
        text: &str,
        attachments: Vec<Attachment>,
        opts: SendOptions,
    ) -> Result<(), String> {
        let inner = &self.inner;
        inner.title_new_chat(chat_id, text);
        let user = |queued: bool| ForgeEvent::UserMessage {
            text: text.to_string(),
            queued,
            attachments: attachments.clone(),
        };
        let proc = match self.process_for(chat_id, &opts) {
            Ok(p) => {
                // Reopening the chat offers the same model again.
                let _ = inner.store.set_chat_choice(
                    chat_id,
                    opts.model.as_deref(),
                    opts.connection.as_deref(),
                );
                p
            }
            Err(message) => {
                // The message is still recorded, so it is never lost.
                inner.record(chat_id, vec![user(false)]);
                inner.fail_turn(chat_id, message);
                return Ok(());
            }
        };
        // Count the turn before the driver sees the message (a runtime can
        // start, and even finish, a queued turn from the reader thread), and
        // set Running in the same step as counting.
        {
            let _turns = proc.turns.lock().unwrap_or_else(|e| e.into_inner());
            if proc.abandoned.load(Ordering::SeqCst) {
                drop(_turns);
                inner.record(chat_id, vec![user(false)]);
                inner.fail_turn(
                    chat_id,
                    format!("{} stopped before it could start.", proc.label),
                );
                return Ok(());
            }
            let queued = proc.pending.fetch_add(1, Ordering::SeqCst) > 0;
            inner.record(chat_id, vec![user(queued)]);
            if !queued {
                inner.set_status(chat_id, ChatStatus::Running);
            }
        }
        *proc.last_activity.lock().unwrap() = Instant::now();
        let lines = proc.driver.lock().unwrap().user_message(text, &attachments);
        let lines = match lines {
            Ok(l) => l,
            Err(message) => {
                {
                    let _turns = proc.turns.lock().unwrap_or_else(|e| e.into_inner());
                    proc.finish_turn();
                }
                inner.fail_turn(chat_id, message);
                return Ok(());
            }
        };
        for line in &lines {
            if let Err(e) = proc.write_line(line) {
                proc.pending.store(0, Ordering::SeqCst);
                inner.fail_turn(chat_id, format!("Couldn't reach {}: {e}", proc.label));
                break;
            }
        }
        Ok(())
    }

    /// Interrupts the chat's running turn (the process stays up).
    pub fn stop(&self, chat_id: &str) -> Result<(), String> {
        let proc = self.inner.procs.lock().unwrap().get(chat_id).cloned();
        let Some(proc) = proc else { return Ok(()) };
        if !proc.busy() {
            return Ok(());
        }
        let fed = proc.driver.lock().unwrap().interrupt();
        // Messages still waiting to start end right away.
        if !fed.events.is_empty() {
            self.inner.handle(chat_id, &proc, fed.events);
        }
        for line in &fed.replies {
            proc.write_line(line).map_err(|e| e.to_string())?;
        }
        Ok(())
    }

    /// Ends a chat's process (the chat or its workspace is being deleted).
    pub fn close_chat(&self, chat_id: &str) {
        let proc = self.inner.procs.lock().unwrap().remove(chat_id);
        if let Some(p) = proc {
            p.close();
        }
    }

    /// Ends a chat's process only if no turn is running, so the next message
    /// respawns it with the workspace's current folders. Returns whether it
    /// was closed (or there was none).
    pub fn close_if_idle(&self, chat_id: &str) -> bool {
        let proc = {
            let mut procs = self.inner.procs.lock().unwrap();
            match procs.get(chat_id) {
                Some(p) if p.busy() => return false,
                Some(_) => procs.remove(chat_id),
                None => None,
            }
        };
        if let Some(p) = proc {
            p.close();
        }
        true
    }

    /// Ends every chat process with no turn running, so each chat's next
    /// message starts fresh (e.g. to pick up new skills). Returns how many.
    pub fn close_idle_chats(&self) -> usize {
        let ids: Vec<String> = self.inner.procs.lock().unwrap().keys().cloned().collect();
        ids.iter().filter(|id| self.close_if_idle(id)).count()
    }

    /// Ends every chat process (app exit), in parallel.
    pub fn shutdown_all(&self) {
        let procs: Vec<_> = self.inner.procs.lock().unwrap().drain().collect();
        let handles: Vec<_> = procs
            .into_iter()
            .map(|(_, p)| std::thread::spawn(move || p.close()))
            .collect();
        for h in handles {
            let _ = h.join();
        }
    }

    /// Ends processes with no turn outstanding that have been idle longer
    /// than the timeout.
    pub fn reap_idle(&self) {
        let timeout = self.inner.idle_timeout;
        let idle: Vec<_> = {
            let mut procs = self.inner.procs.lock().unwrap();
            let ids: Vec<String> = procs
                .iter()
                .filter(|(_, p)| !p.busy() && p.last_activity.lock().unwrap().elapsed() >= timeout)
                .map(|(id, _)| id.clone())
                .collect();
            ids.into_iter().filter_map(|id| procs.remove(&id)).collect()
        };
        for p in idle {
            p.close();
        }
    }

    /// Reaps idle processes every 30 s until the supervisor is dropped.
    pub fn spawn_reaper(&self) {
        let weak: Weak<Inner> = Arc::downgrade(&self.inner);
        std::thread::spawn(move || loop {
            std::thread::sleep(Duration::from_secs(30));
            let Some(inner) = weak.upgrade() else { return };
            Supervisor { inner }.reap_idle();
        });
    }

    pub fn child_pids(&self) -> Vec<u32> {
        self.inner
            .procs
            .lock()
            .unwrap()
            .values()
            .map(|p| p.pid)
            .collect()
    }

    /// The chat's live process, respawned when missing or when its model/mode
    /// changed between turns. Errors are user-facing explanations.
    fn process_for(&self, chat_id: &str, opts: &SendOptions) -> Result<Arc<Proc>, String> {
        let inner = &self.inner;
        let existing = inner.procs.lock().unwrap().get(chat_id).cloned();
        if let Some(p) = existing {
            let alive = !p.closed.load(Ordering::SeqCst);
            if alive && (p.busy() || p.opts == *opts) {
                return Ok(p);
            }
            inner.procs.lock().unwrap().remove(chat_id);
            p.close();
        }
        let chat = inner.store.get_chat(chat_id).map_err(|e| e.to_string())?;
        let workspace = inner
            .store
            .get_workspace(&chat.workspace_id)
            .map_err(|e| e.to_string())?;
        let primary = workspace
            .folders
            .first()
            .ok_or("This workspace has no folders.")?
            .path
            .clone();
        if !primary.is_dir() {
            return Err(format!(
                "Folder missing: {}. Move it back or remove it from the workspace.",
                primary.display()
            ));
        }
        let path_env = inner.path_env.clone().unwrap_or_else(env::login_path);
        // The workspace's project notes: writable, and explained to the agent.
        // A notes folder that is already a workspace folder only needs the
        // instruction (`None` path: no second --add-dir / writable root).
        let notes = workspace
            .notes
            .as_ref()
            .filter(|n| n.path.is_dir())
            .map(|n| {
                let extra = !workspace.folders.iter().any(|f| f.path == n.path);
                (extra.then(|| n.path.clone()), crate::notes::instruction(n))
            });
        // Forge's To do tool server for this chat: (command, args, env).
        let todo_server = inner.todo_server.as_ref().map(|(exe, db)| {
            (
                exe.display().to_string(),
                vec![crate::mcp::ARG.to_string()],
                vec![
                    (crate::mcp::ENV_DB.to_string(), db.display().to_string()),
                    (crate::mcp::ENV_WORKSPACE.to_string(), workspace.id.clone()),
                    (crate::mcp::ENV_CHAT.to_string(), chat.id.clone()),
                ],
            )
        });
        // Every chat's standing instructions beyond AGENTS.md.
        let standing: Vec<&str> = todo_server
            .as_ref()
            .map(|_| crate::mcp::INSTRUCTION)
            .into_iter()
            .chain(notes.as_ref().map(|(_, text)| text.as_str()))
            .collect();
        let standing = (!standing.is_empty()).then(|| standing.join("\n\n"));
        // The workspace's default model is resolved by the UI into `opts`.
        let model = opts.model.clone();
        let connection = match &opts.connection {
            None => None,
            Some(id) => {
                let c = connections::get(&inner.store, id)
                    .ok_or("That connection was removed. Pick another model.")?;
                match (c.style, chat.runtime == "codex") {
                    (ApiStyle::Anthropic, true) => {
                        return Err(format!(
                            "{} uses the Anthropic API, so it runs in Claude chats.",
                            c.name
                        ))
                    }
                    (ApiStyle::Openai, false) => {
                        return Err(format!(
                            "{} uses the OpenAI API, so it runs in OpenAI chats.",
                            c.name
                        ))
                    }
                    _ => {}
                }
                let key = inner.secrets.get(&c.id);
                if c.sign_in != connections::SignIn::None && key.is_none() {
                    return Err(format!(
                        "{} needs its API key. Add it in Settings › Models.",
                        c.name
                    ));
                }
                Some((c, key))
            }
        };
        let (mut command, driver, label): (Command, Box<dyn AgentDriver>, &'static str) =
            if chat.runtime == "codex" {
                let codex = match &inner.codex_path {
                    Some(p) => p.clone(),
                    None => crate::runtime::codex::launch::preflight(&path_env)?,
                };
                let mut cmd = Command::new(&codex);
                if let Some((c, _)) = &connection {
                    cmd.args(connections::codex_args(c, model.as_deref()));
                }
                if let Some((command, args, env)) = &todo_server {
                    let toml = |v: &str| serde_json::Value::from(v).to_string();
                    let name = crate::mcp::SERVER_NAME;
                    let args = args.iter().map(|a| toml(a)).collect::<Vec<_>>().join(", ");
                    let env = env
                        .iter()
                        .map(|(k, v)| format!("{k}={}", toml(v)))
                        .collect::<Vec<_>>()
                        .join(", ");
                    cmd.args([
                        "-c".to_string(),
                        format!("mcp_servers.{name}.command={}", toml(command)),
                        "-c".into(),
                        format!("mcp_servers.{name}.args=[{args}]"),
                        "-c".into(),
                        format!("mcp_servers.{name}.env={{{env}}}"),
                        // Codex runs with approvals "never": pre-approve Forge's tools.
                        "-c".into(),
                        format!("mcp_servers.{name}.default_tools_approval_mode=\"approve\""),
                    ]);
                }
                cmd.arg("app-server");
                let folders: Vec<(PathBuf, bool)> = workspace
                    .folders
                    .iter()
                    .map(|f| (f.path.clone(), f.read_only))
                    .collect();
                let agents_md = inner
                    .agents_config
                    .as_ref()
                    .and_then(|(agents_root, _, _)| codex_agents_md(agents_root));
                let mut start = crate::runtime::codex::launch::codex_start(
                    &folders,
                    chat.runtime_session_id.clone(),
                    model.clone(),
                    opts.mode,
                    agents_md,
                );
                if let Some((path, _)) = &notes {
                    start.writable_roots.extend(path.clone());
                }
                if let Some(text) = &standing {
                    start.developer_instructions =
                        Some(match start.developer_instructions.take() {
                            Some(d) => format!("{d}\n\n{text}"),
                            None => text.clone(),
                        });
                }
                (cmd, Box::new(CodexDriver::new(start)), "Codex")
            } else {
                let claude = match &inner.claude_path {
                    Some(p) => p.clone(),
                    None => launch::preflight(&path_env)?,
                };
                // The session id is saved only once Claude Code reports the
                // session (SessionStarted), so a failed start never leaves a
                // dead --resume.
                let session = match chat.runtime_session_id {
                    Some(id) => SessionMode::Resume(id),
                    None => SessionMode::New(uuid::Uuid::new_v4().to_string()),
                };
                let mut spec = LaunchSpec {
                    primary: primary.clone(),
                    extra_dirs: workspace.folders[1..]
                        .iter()
                        .map(|f| f.path.clone())
                        .collect(),
                    read_only: workspace
                        .folders
                        .iter()
                        .filter(|f| f.read_only)
                        .map(|f| f.path.clone())
                        .collect(),
                    session,
                    model: model.clone(),
                    mode: opts.mode,
                    plugin_dirs: Vec::new(),
                    system_prompt_file: None,
                    append_system_prompt: standing.clone(),
                    mcp_config: todo_server.as_ref().map(|(command, args, env)| {
                        let env: serde_json::Map<String, serde_json::Value> = env
                            .iter()
                            .map(|(k, v)| (k.clone(), serde_json::Value::from(v.clone())))
                            .collect();
                        serde_json::json!({"mcpServers": {crate::mcp::SERVER_NAME: {
                            "command": command, "args": args, "env": env
                        }}})
                        .to_string()
                    }),
                    allowed_tools: todo_server
                        .as_ref()
                        .map(|_| vec![format!("mcp__{}", crate::mcp::SERVER_NAME)])
                        .unwrap_or_default(),
                };
                if let Some((Some(path), _)) = &notes {
                    spec.extra_dirs.push(path.clone());
                }
                if let Some((agents_root, claude_root, out)) = &inner.agents_config {
                    // Rebuilt for every new process, so new skills are picked up.
                    let cfg = crate::agents_config::scan(agents_root, claude_root);
                    if let Ok(Some(dir)) = crate::agents_config::build_plugin(&cfg, out) {
                        spec.plugin_dirs.push(dir);
                    }
                    if let Some(md) = cfg.agents_md.filter(|m| !m.imported) {
                        spec.system_prompt_file = Some(md.path);
                    }
                }
                let mut cmd = Command::new(&claude);
                cmd.args(launch::claude_args(&spec));
                (cmd, Box::new(ClaudeDriver::new()), "Claude Code")
            };
        // A connection's variables go after the base env, so they win.
        let connection_env = match &connection {
            None => Vec::new(),
            Some((c, key)) if chat.runtime == "codex" => connections::codex_env(c, key.as_deref()),
            Some((c, key)) => connections::claude_env(c, key.as_deref(), model.as_deref()),
        };
        let mut child = command
            .current_dir(&primary)
            .env("PATH", &path_env)
            .envs(inner.env.iter().map(|(k, v)| (k.as_str(), v.as_str())))
            .envs(connection_env.iter().map(|(k, v)| (k.as_str(), v.as_str())))
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            // Its own process group, so quitting can end everything it started.
            .process_group(0)
            .spawn()
            .map_err(|e| format!("Couldn't start {label}: {e}"))?;
        let stdout = child.stdout.take().ok_or("no stdout")?;
        let stderr = child.stderr.take().ok_or("no stderr")?;
        let stdin = child.stdin.take();
        let proc = Arc::new(Proc {
            pid: child.id(),
            child: Mutex::new(child),
            stdin: Mutex::new(stdin),
            driver: Mutex::new(driver),
            label,
            pending: AtomicUsize::new(0),
            closed: AtomicBool::new(false),
            ended: AtomicBool::new(false),
            abandoned: AtomicBool::new(false),
            turns: Mutex::new(()),
            last_activity: Mutex::new(Instant::now()),
            opts: opts.clone(),
        });
        // Registered only once it accepted its startup lines; a process that
        // didn't is ended, never reused.
        let start = proc.driver.lock().unwrap().start();
        for line in &start {
            if let Err(e) = proc.write_line(line) {
                proc.close();
                return Err(format!("Couldn't reach {label}: {e}"));
            }
        }
        inner
            .procs
            .lock()
            .unwrap()
            .insert(chat_id.to_string(), proc.clone());

        // Stderr is read in chunks into a bounded buffer, so text written
        // before an exit is captured even if the pipe never reaches EOF.
        let stderr_tail = Arc::new(Mutex::new(Vec::<u8>::new()));
        {
            let buf = stderr_tail.clone();
            let mut stderr = stderr;
            std::thread::spawn(move || {
                let mut chunk = [0u8; 4096];
                while let Ok(n) = stderr.read(&mut chunk) {
                    if n == 0 {
                        break;
                    }
                    let mut b = buf.lock().unwrap();
                    b.extend_from_slice(&chunk[..n]);
                    let excess = b.len().saturating_sub(STDERR_TAIL);
                    b.drain(..excess);
                }
            });
        }
        {
            let inner = self.inner.clone();
            let proc = proc.clone();
            let chat_id = chat_id.to_string();
            let tail = stderr_tail.clone();
            std::thread::spawn(move || {
                inner.read_loop(&chat_id, &proc, stdout);
                inner.on_exit(&chat_id, &proc, &tail);
            });
        }
        {
            // On macOS a process spawned at the same moment can inherit a
            // copy of our pipe, so EOF may never come. Watch for the exit
            // itself too, then let the reader drain what is buffered.
            let inner = self.inner.clone();
            let proc = proc.clone();
            let chat_id = chat_id.to_string();
            std::thread::spawn(move || loop {
                std::thread::sleep(Duration::from_millis(100));
                if proc.ended.load(Ordering::SeqCst) {
                    return;
                }
                let exited = proc
                    .child
                    .lock()
                    .unwrap_or_else(|e| e.into_inner())
                    .try_wait()
                    .map(|s| s.is_some())
                    .unwrap_or(true);
                if exited {
                    std::thread::sleep(Duration::from_millis(300));
                    inner.on_exit(&chat_id, &proc, &stderr_tail);
                    return;
                }
            });
        }
        Ok(proc)
    }
}

impl Inner {
    fn read_loop(&self, chat_id: &str, proc: &Arc<Proc>, stdout: std::process::ChildStdout) {
        for line in BufReader::new(stdout).lines() {
            let Ok(line) = line else { break };
            if proc.ended.load(Ordering::SeqCst) {
                break;
            }
            let fed = proc.driver.lock().unwrap().feed(&line);
            if !fed.events.is_empty() {
                self.handle(chat_id, proc, fed.events);
            }
            for reply in &fed.replies {
                let _ = proc.write_line(reply);
            }
        }
    }

    /// The process ended (seen by the reader at EOF or by the exit watcher,
    /// whichever comes first; handled once). If a turn was outstanding and
    /// Forge didn't end it on purpose, fail the turn with the exit reason.
    fn on_exit(&self, chat_id: &str, proc: &Arc<Proc>, stderr_tail: &Mutex<Vec<u8>>) {
        if proc.ended.swap(true, Ordering::SeqCst) {
            return;
        }
        // Poll (don't block holding the child lock) so `close()` can still
        // signal it.
        let mut status = None;
        let deadline = Instant::now() + EXIT_GRACE + TERM_GRACE + Duration::from_secs(1);
        while Instant::now() < deadline {
            let polled = proc
                .child
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .try_wait();
            match polled {
                Ok(Some(s)) => {
                    status = Some(s);
                    break;
                }
                Ok(None) => std::thread::sleep(Duration::from_millis(20)),
                Err(_) => break,
            }
        }
        {
            let mut procs = self.procs.lock().unwrap();
            if procs.get(chat_id).is_some_and(|p| Arc::ptr_eq(p, proc)) {
                procs.remove(chat_id);
            }
        }
        {
            // Decided under the turn lock, so a send either counted its turn
            // already (and is failed below) or sees `abandoned` and fails.
            let _turns = proc.turns.lock().unwrap_or_else(|e| e.into_inner());
            if proc.closed.load(Ordering::SeqCst) || !proc.busy() {
                proc.abandoned.store(true, Ordering::SeqCst);
                return;
            }
        }
        // Let the stderr reader catch up with what was written before exit.
        std::thread::sleep(Duration::from_millis(150));
        let tail = String::from_utf8_lossy(&stderr_tail.lock().unwrap())
            .trim()
            .to_string();
        let code = status
            .and_then(|s| s.code())
            .map(|c| format!("code {c}"))
            .unwrap_or_else(|| "a signal".into());
        let reason = if tail.is_empty() {
            format!("{} exited with {code}.", proc.label)
        } else {
            format!("{} exited with {code}: {tail}", proc.label)
        };
        let events = proc.driver.lock().unwrap().finish_abnormally(&reason);
        proc.pending.store(0, Ordering::SeqCst);
        self.handle(chat_id, proc, events);
        self.set_status(chat_id, ChatStatus::Error);
    }

    fn handle(&self, chat_id: &str, proc: &Proc, events: Vec<ForgeEvent>) {
        let mut errored = false;
        let mut turns_done = 0;
        for e in &events {
            match e {
                ForgeEvent::SessionStarted {
                    runtime_session_id, ..
                } if !runtime_session_id.is_empty() => {
                    let _ = self.store.set_chat_session(chat_id, runtime_session_id);
                }
                ForgeEvent::RuntimeError { .. } => errored = true,
                ForgeEvent::TurnFinished { .. } => turns_done += 1,
                // A queued message joined the running turn: no turn of its own.
                ForgeEvent::MessageSteered => turns_done += 1,
                _ => {}
            }
        }
        self.record(chat_id, events);
        if turns_done == 0 && !errored {
            return;
        }
        *proc.last_activity.lock().unwrap() = Instant::now();
        let _turns = proc.turns.lock().unwrap_or_else(|e| e.into_inner());
        let mut remaining = proc.pending.load(Ordering::SeqCst);
        for _ in 0..turns_done {
            remaining = proc.finish_turn();
        }
        if errored {
            self.set_status(chat_id, ChatStatus::Error);
        } else if remaining == 0 {
            self.set_status(chat_id, ChatStatus::Idle);
        }
    }

    /// The message couldn't reach the agent: show why, and end the turn.
    fn fail_turn(&self, chat_id: &str, message: String) {
        self.record(
            chat_id,
            vec![
                ForgeEvent::RuntimeError {
                    message,
                    retryable: true,
                },
                ForgeEvent::TurnFinished {
                    input_tokens: 0,
                    output_tokens: 0,
                    context_window: 0,
                    cost_usd: 0.0,
                    stopped: false,
                    request_input_tokens: 0,
                    cache_read_tokens: 0,
                    cache_write_tokens: 0,
                },
            ],
        );
        self.set_status(chat_id, ChatStatus::Error);
    }

    /// Stores non-delta events (in order) and passes every event to the sink.
    /// Deltas are delivered with seq 0: shown live, never stored.
    fn record(&self, chat_id: &str, events: Vec<ForgeEvent>) {
        for event in events {
            let stored = if event.is_delta() {
                StoredEvent {
                    seq: 0,
                    at: String::new(),
                    event,
                }
            } else {
                match self
                    .store
                    .append_events(chat_id, std::slice::from_ref(&event))
                {
                    Ok(seq) => StoredEvent {
                        seq,
                        at: String::new(),
                        event,
                    },
                    Err(_) => continue,
                }
            };
            self.sink.event(chat_id, &stored);
        }
    }

    /// Names a chat after its first message (chats start as "New chat").
    fn title_new_chat(&self, chat_id: &str, text: &str) {
        let Ok(chat) = self.store.get_chat(chat_id) else {
            return;
        };
        if chat.title != NEW_CHAT_TITLE {
            return;
        }
        if let Some(title) = title_from(text) {
            let _ = self.store.rename_chat(chat_id, &title);
        }
    }

    fn set_status(&self, chat_id: &str, status: ChatStatus) {
        if self.store.set_chat_status(chat_id, status).is_ok() {
            if let Ok(chat) = self.store.get_chat(chat_id) {
                self.sink.chat(&chat);
            }
        }
    }
}

/// ~/.agents/AGENTS.md for Codex, unless Codex already reads the same file
/// as its global ~/.codex/AGENTS.md.
fn codex_agents_md(agents_root: &std::path::Path) -> Option<String> {
    let md = agents_root.join("AGENTS.md");
    let text = std::fs::read_to_string(&md).ok()?;
    let codex_md = std::env::var_os("CODEX_HOME")
        .map(PathBuf::from)
        .or_else(|| std::env::var_os("HOME").map(|h| PathBuf::from(h).join(".codex")))
        .map(|d| d.join("AGENTS.md"));
    let same = codex_md
        .and_then(|c| c.canonicalize().ok())
        .is_some_and(|c| md.canonicalize().is_ok_and(|m| m == c));
    (!same).then_some(text)
}

/// A chat title from the first message: its first line, at most 60 chars.
/// `None` when the message has no text (an image only).
pub fn title_from(text: &str) -> Option<String> {
    let line = text.lines().map(str::trim).find(|l| !l.is_empty())?;
    if line.chars().count() <= 60 {
        return Some(line.to_string());
    }
    let cut: String = line.chars().take(59).collect();
    Some(format!("{}…", cut.trim_end()))
}

/// The stream-json user line: a text block, then one base64 image block per
/// attachment (read from its saved file).
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn title_is_the_first_line() {
        assert_eq!(
            title_from("  Fix login\nmore").as_deref(),
            Some("Fix login")
        );
    }

    #[test]
    fn long_titles_are_cut_to_60_with_an_ellipsis() {
        let t = title_from(&"a".repeat(200)).unwrap();
        assert_eq!(t.chars().count(), 60);
        assert!(t.ends_with('…'));
    }

    #[test]
    fn blank_text_gives_no_title() {
        assert_eq!(title_from("   \n  "), None);
    }
}
