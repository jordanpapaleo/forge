//! App-wide state held by Tauri: Forge's store (workspaces, folders, To do,
//! settings). Chats live in `tauri-plugin-voltron-chat` (its `Chats` state).

use std::path::{Path, PathBuf};
use std::sync::Arc;

use forge_core::store::Store;
use tauri::{AppHandle, Manager, Runtime};
use tauri_plugin_voltron_chat::settings::SettingsStore;
use tauri_plugin_voltron_chat::store::ChatStore;

use crate::hooks::{ForgeHooks, LateHooks};

pub struct AppState {
    pub store: Arc<Store>,
    pub data_dir: PathBuf,
    /// One folder watcher per watched workspace.
    pub watchers: std::sync::Mutex<std::collections::HashMap<String, forge_core::watch::Watcher>>,
}

impl AppState {
    /// Opens `forge.db` in the app data dir, gives the chat plugin Forge's
    /// hooks, and copies Forge's chats into the plugin's store (once). The
    /// path comes from Tauri, not `$HOME`, so it resolves the same when
    /// launched from Finder. A failed copy doesn't stop Forge: it is shown
    /// in a dialog and runs again on the next launch.
    pub fn open<R: Runtime>(app: &AppHandle<R>, hooks: &LateHooks) -> Result<AppState, String> {
        let data_dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
        let chats = app
            .try_state::<tauri_plugin_voltron_chat::Chats>()
            .ok_or("The chat plugin didn't start.")?;
        // Each chat's agent can start this binary as Forge's To do tool server.
        let exe = std::env::current_exe().map_err(|e| e.to_string())?;
        let (state, failed) = AppState::open_at(data_dir, &chats.1, hooks, exe)?;
        if let Some(message) = failed {
            use tauri_plugin_dialog::{DialogExt, MessageDialogKind};
            app.dialog()
                .message(message)
                .title("Forge couldn't copy your chats")
                .kind(MessageDialogKind::Warning)
                .show(|_| {});
        }
        Ok(state)
    }

    /// [`AppState::open`] without Tauri. Also returns the message for a
    /// failed chat copy (logged here; the store and hooks still open).
    pub fn open_at(
        data_dir: PathBuf,
        chats: &ChatStore,
        hooks: &LateHooks,
        exe: PathBuf,
    ) -> Result<(AppState, Option<String>), String> {
        let db = data_dir.join("forge.db");
        let store = Arc::new(Store::open(&db).map_err(|e| e.to_string())?);
        let failed = migrate_chats(&store, &db, chats).err().map(|e| {
            eprintln!("forge: {e}");
            format!(
                "{e}\n\nYour earlier chats are safe in forge.db, and Forge will try again \
                 next time it starts. Everything else works as usual."
            )
        });
        hooks.set(ForgeHooks::new(store.clone(), exe, db));
        Ok((
            AppState {
                store,
                data_dir,
                watchers: Default::default(),
            },
            failed,
        ))
    }
}

/// Forge's settings, as the chat plugin's settings (for `migrate_gateway`).
struct ForgeSettings<'a>(&'a Store);

impl SettingsStore for ForgeSettings<'_> {
    fn get(&self, key: &str) -> Option<String> {
        self.0.get_setting(key).ok().flatten()
    }
    fn set(&self, key: &str, value: &str) -> Result<(), String> {
        self.0.set_setting(key, value).map_err(|e| e.to_string())
    }
}

/// Startup: v0.2.0's gateway address becomes a connection in `forge.db`
/// (once), then Forge's chats, events and connections are copied into the
/// chat store, once (the plugin's `MIGRATED_FROM_FORGE` marker). A chat copied mid-turn ends as stopped.
/// Forge's own tables are left as they are. Returns the chats copied.
pub fn migrate_chats(forge: &Store, forge_db: &Path, chats: &ChatStore) -> Result<usize, String> {
    tauri_plugin_voltron_chat::connections::migrate_gateway(&ForgeSettings(forge));
    let copied = chats
        .migrate_from_forge(forge_db)
        .map_err(|e| format!("Couldn't copy Forge's chats: {e}"))?;
    if copied > 0 {
        chats.reset_running_chats().map_err(|e| e.to_string())?;
    }
    Ok(copied)
}

#[cfg(test)]
mod tests {
    use super::*;
    use tauri_plugin_voltron_chat::events::ChatEvent;
    use tauri_plugin_voltron_chat::hooks::ChatHooks;
    use tauri_plugin_voltron_chat::store::ChatStatus;

    /// A forge.db with a workspace, a chat left running mid-turn, a
    /// saved connection and v0.2.0's gateway setting.
    fn forge_db(dir: &Path) -> (PathBuf, Store) {
        let path = dir.join("forge.db");
        let store = Store::open(&path).unwrap();
        drop(store);
        let conn = rusqlite::Connection::open(&path).unwrap();
        let text = serde_json::to_string(&ChatEvent::TextDone { text: "hi".into() }).unwrap();
        let user = serde_json::to_string(&ChatEvent::UserMessage {
            text: "fix it".into(),
            queued: false,
            attachments: vec![],
        })
        .unwrap();
        conn.execute_batch(&format!(
            "INSERT INTO workspaces(id, name, created_at, updated_at) VALUES ('w', 'w', 't', 't');
             INSERT INTO chats(id, workspace_id, title, runtime, runtime_session_id, status, created_at, updated_at, pr_number, pr_url, pr_state)
               VALUES ('c1', 'w', 'Fix it', 'claude-code', 'sess-1', 'running', 't0', 't1', 7, 'https://x/pull/7', 'Open');
             INSERT INTO chat_events(chat_id, seq, at, event) VALUES ('c1', 1, 't0', '{user}');
             INSERT INTO chat_events(chat_id, seq, at, event) VALUES ('c1', 2, 't0', '{text}');
             INSERT INTO chat_events(chat_id, seq, at, event) VALUES ('c1', 3, 't1', '{text}');
             INSERT INTO settings(key, value) VALUES ('gateway.url', 'https://gw.example.com');"
        ))
        .unwrap();
        drop(conn);
        let store = Store::open(&path).unwrap();
        (path, store)
    }

    #[test]
    fn forges_chats_events_and_gateway_are_copied_once() {
        let dir = tempfile::tempdir().unwrap();
        let (db, forge) = forge_db(dir.path());
        let chats = ChatStore::open(&dir.path().join("chats.sqlite")).unwrap();

        assert_eq!(migrate_chats(&forge, &db, &chats).unwrap(), 1);
        let chat = chats.get_chat("c1").unwrap();
        assert_eq!(chat.scope, "w");
        assert_eq!(chat.title, "Fix it");
        assert_eq!(chat.runtime_session_id.as_deref(), Some("sess-1"));
        // Left running by a quit: ends as stopped.
        assert_eq!(chat.status, ChatStatus::Idle);
        assert_eq!(chat.extra["prNumber"], 7);
        assert_eq!(chat.extra["prState"], "Open");
        // Its three events (the open turn), then the stopped turn end.
        let events = chats.events_after("c1", 0).unwrap();
        assert_eq!(events.len(), 4);
        assert_eq!(events[1].event, ChatEvent::TextDone { text: "hi".into() });
        assert!(matches!(
            events[3].event,
            ChatEvent::TurnFinished { stopped: true, .. }
        ));
        // The gateway became a connection, and that reached the chat store.
        let connections = tauri_plugin_voltron_chat::connections::list(&chats);
        assert_eq!(connections.len(), 1);
        assert_eq!(connections[0].id, "gateway");
        assert_eq!(
            forge.get_setting("gateway.url").unwrap().as_deref(),
            Some("")
        );

        // Next launch: nothing more is copied, and nothing is lost.
        assert_eq!(migrate_chats(&forge, &db, &chats).unwrap(), 0);
        assert_eq!(chats.list_chats("w").unwrap().len(), 1);
        assert_eq!(chats.events_after("c1", 0).unwrap().len(), 4);
    }

    #[test]
    fn deleted_chats_stay_deleted_on_the_next_launch() {
        let dir = tempfile::tempdir().unwrap();
        let (db, forge) = forge_db(dir.path());
        let chats = ChatStore::open(&dir.path().join("chats.sqlite")).unwrap();
        assert_eq!(migrate_chats(&forge, &db, &chats).unwrap(), 1);
        chats.delete_chat("c1").unwrap();
        assert_eq!(migrate_chats(&forge, &db, &chats).unwrap(), 0);
        assert!(chats.get_chat("c1").is_err());
    }

    #[test]
    fn a_failed_copy_leaves_no_marker_and_forge_still_opens() {
        use tauri_plugin_voltron_chat::store::MIGRATED_FROM_FORGE;
        let dir = tempfile::tempdir().unwrap();
        let (db, forge) = forge_db(dir.path());
        drop(forge);
        // A forge.db whose events can't be read: the copy fails part way.
        let conn = rusqlite::Connection::open(&db).unwrap();
        conn.execute_batch(
            "PRAGMA foreign_keys = OFF;
             DROP TABLE chat_events;
             CREATE TABLE chat_events(id INTEGER PRIMARY KEY, chat_id TEXT, at TEXT, event TEXT);",
        )
        .unwrap();
        drop(conn);
        let chats = ChatStore::open(&dir.path().join("chats.sqlite")).unwrap();
        let hooks = LateHooks::default();
        let (state, failed) = AppState::open_at(
            dir.path().to_path_buf(),
            &chats,
            &hooks,
            PathBuf::from("/Applications/Forge"),
        )
        .unwrap();
        assert!(failed.unwrap().starts_with("Couldn't copy Forge's chats"));
        // Nothing half-copied, no marker: the next launch tries again.
        assert!(chats.get_chat("c1").is_err());
        assert_eq!(chats.get_setting(MIGRATED_FROM_FORGE).unwrap(), None);
        // The rest of Forge works.
        assert_eq!(state.store.list_workspaces().unwrap().len(), 1);
        // The hooks are set (the fixture workspace has no folders).
        assert_eq!(
            hooks.context(&chat_in("w")).unwrap_err(),
            "This workspace has no folders."
        );
    }

    fn chat_in(scope: &str) -> tauri_plugin_voltron_chat::store::Chat {
        tauri_plugin_voltron_chat::store::Chat {
            id: "x".into(),
            scope: scope.into(),
            title: "t".into(),
            runtime: "claude-code".into(),
            runtime_session_id: None,
            model: None,
            connection: None,
            status: ChatStatus::Idle,
            primary_folder: None,
            folders: Vec::new(),
            updated_at: String::new(),
            extra: serde_json::json!({}),
        }
    }

    #[test]
    fn a_forge_db_without_chats_copies_nothing() {
        let dir = tempfile::tempdir().unwrap();
        let db = dir.path().join("forge.db");
        let forge = Store::open(&db).unwrap();
        let chats = ChatStore::open(&dir.path().join("chats.sqlite")).unwrap();
        assert_eq!(migrate_chats(&forge, &db, &chats).unwrap(), 0);
    }

    /// Runs the startup migration on a copy of a real forge.db:
    /// `FORGE_DB_COPY=/tmp/copy/forge.db cargo test -p forge-app -- --ignored real_forge_db`.
    /// Never point it at the live database.
    #[test]
    #[ignore]
    fn real_forge_db_copy_migrates() {
        let db = PathBuf::from(std::env::var("FORGE_DB_COPY").expect("FORGE_DB_COPY"));
        let forge = Store::open(&db).unwrap();
        let chats = ChatStore::open(&db.with_file_name("chats.sqlite")).unwrap();
        let copied = migrate_chats(&forge, &db, &chats).unwrap();
        let conn = rusqlite::Connection::open(&db).unwrap();
        let forge_chats: i64 = conn
            .query_row("SELECT COUNT(*) FROM chats", [], |r| r.get(0))
            .unwrap();
        let forge_events: i64 = conn
            .query_row("SELECT COUNT(*) FROM chat_events", [], |r| r.get(0))
            .unwrap();
        assert_eq!(copied as i64, forge_chats);
        let mut events = 0;
        let ids: Vec<(String, String)> = {
            let mut stmt = conn.prepare("SELECT id, workspace_id FROM chats").unwrap();
            let rows = stmt
                .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
                .unwrap()
                .collect::<rusqlite::Result<_>>()
                .unwrap();
            rows
        };
        for (id, ws) in &ids {
            assert_eq!(&chats.get_chat(id).unwrap().scope, ws);
            // Every stored event parses as a ChatEvent.
            events += chats.events_after(id, 0).unwrap().len() as i64;
        }
        assert_eq!(events, forge_events);
        eprintln!("copied {copied} chats and {events} events");
    }
}
