//! App-wide state held by Tauri: the store and the chat process supervisor.

use std::path::PathBuf;
use std::sync::Arc;

use forge_core::pty::{PtyManager, TermSink};
use forge_core::store::{Chat, Store, StoredEvent};
use forge_core::supervisor::{Sink, Supervisor};
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, Runtime};

pub struct AppState {
    pub store: Arc<Store>,
    pub supervisor: Supervisor,
    pub pty: PtyManager,
    pub data_dir: PathBuf,
    /// One folder watcher per watched workspace.
    pub watchers: std::sync::Mutex<std::collections::HashMap<String, forge_core::watch::Watcher>>,
    /// The `codex login` in progress (Settings › Models), if any.
    pub codex_login: std::sync::Mutex<Option<Arc<forge_core::runtime::codex::status::Login>>>,
    /// Connection keys: the login Keychain.
    pub secrets: Arc<dyn forge_core::secrets::Secrets>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct TermOutput<'a> {
    id: &'a str,
    data: &'a str,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct TermExit<'a> {
    id: &'a str,
    code: Option<i32>,
}

/// Emits terminal output to the window.
struct TauriTermSink<R: Runtime>(AppHandle<R>);

impl<R: Runtime> TermSink for TauriTermSink<R> {
    fn output(&self, id: &str, data: &str) {
        let _ = self.0.emit("term-output", TermOutput { id, data });
    }
    fn exit(&self, id: &str, code: Option<i32>) {
        let _ = self.0.emit("term-exit", TermExit { id, code });
    }
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct ChatEventPayload<'a> {
    chat_id: &'a str,
    #[serde(flatten)]
    event: &'a StoredEvent,
}

/// Emits supervisor output to the window.
struct TauriSink<R: Runtime>(AppHandle<R>);

impl<R: Runtime> Sink for TauriSink<R> {
    fn event(&self, chat_id: &str, event: &StoredEvent) {
        let _ = self
            .0
            .emit("chat-event", ChatEventPayload { chat_id, event });
    }
    fn chat(&self, chat: &Chat) {
        let _ = self.0.emit("chat-updated", chat);
    }
}

impl AppState {
    /// Opens `forge.db` in the app data dir. The path comes from Tauri, not
    /// `$HOME`, so it resolves the same when launched from Finder.
    pub fn open<R: Runtime>(app: &AppHandle<R>) -> Result<AppState, String> {
        let data_dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
        let store = Arc::new(Store::open(&data_dir.join("forge.db")).map_err(|e| e.to_string())?);
        // Turns left open by a quit or crash end as stopped.
        store.reset_running_chats().map_err(|e| e.to_string())?;
        // Resolve the login-shell PATH now, off the UI thread, so the first
        // message doesn't wait for it.
        std::thread::spawn(forge_core::env::login_path);
        let home = app.path().home_dir().map_err(|e| e.to_string())?;
        // v0.2.0's gateway address becomes a connection (once).
        forge_core::connections::migrate_gateway(&store);
        let secrets: Arc<dyn forge_core::secrets::Secrets> =
            Arc::new(forge_core::secrets::KeychainSecrets);
        let supervisor = Supervisor::new(store.clone(), Arc::new(TauriSink(app.clone())))
            .with_secrets(secrets.clone())
            // Each chat's agent can start this binary as Forge's To do tool server.
            .with_todo_server(
                std::env::current_exe().map_err(|e| e.to_string())?,
                data_dir.join("forge.db"),
            )
            // Every chat loads the user's ~/.agents config (no link.sh needed).
            .with_agents_config(
                home.join(".agents"),
                home.join(".claude"),
                data_dir.join("agents-plugin"),
            );
        supervisor.spawn_reaper();
        let pty = PtyManager::new(Arc::new(TauriTermSink(app.clone())));
        Ok(AppState {
            store,
            supervisor,
            pty,
            data_dir,
            watchers: Default::default(),
            codex_login: Default::default(),
            secrets,
        })
    }
}
