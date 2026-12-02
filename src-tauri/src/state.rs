//! App-wide state held by Tauri: the store and the chat process supervisor.

use std::path::PathBuf;
use std::sync::Arc;

use forge_core::store::{Chat, Store, StoredEvent};
use forge_core::supervisor::{Sink, Supervisor};
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, Runtime};

pub struct AppState {
    pub store: Arc<Store>,
    pub supervisor: Supervisor,
    pub data_dir: PathBuf,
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
        let supervisor = Supervisor::new(store.clone(), Arc::new(TauriSink(app.clone())));
        supervisor.spawn_reaper();
        Ok(AppState {
            store,
            supervisor,
            data_dir,
        })
    }
}
