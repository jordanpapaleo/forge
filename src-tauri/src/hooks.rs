//! Forge's chat hooks: what each chat's agent gets from its workspace (the
//! workspace folders, project notes and Forge's To do tool server), and the
//! To do cleanup when a chat is deleted. The chat itself runs in
//! `tauri-plugin-voltron-chat`.

use std::path::PathBuf;
use std::sync::{Arc, OnceLock};

use forge_core::store::Store;
use tauri_plugin_voltron_chat::hooks::{ChatContext, ChatHooks};
use tauri_plugin_voltron_chat::store::Chat;

/// The hooks for one Forge store. A chat's `scope` is its workspace id.
pub struct ForgeHooks {
    store: Arc<Store>,
    /// The Forge binary, which serves the To do tools with `--mcp-todos`.
    exe: PathBuf,
    /// `forge.db`, which the To do tool server opens.
    db: PathBuf,
}

impl ForgeHooks {
    pub fn new(store: Arc<Store>, exe: PathBuf, db: PathBuf) -> ForgeHooks {
        ForgeHooks { store, exe, db }
    }
}

impl ChatHooks for ForgeHooks {
    fn context(&self, chat: &Chat) -> Result<ChatContext, String> {
        use forge_core::mcp;
        let workspace = self
            .store
            .get_workspace(&chat.scope)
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
        let mut folders: Vec<PathBuf> = workspace.folders[1..]
            .iter()
            .map(|f| f.path.clone())
            .collect();
        let read_only = workspace
            .folders
            .iter()
            .filter(|f| f.read_only)
            .map(|f| f.path.clone())
            .collect();
        // Every chat's standing instructions beyond AGENTS.md: the To do
        // list first, then the project notes.
        let mut standing_instructions = vec![mcp::INSTRUCTION.to_string()];
        // The workspace's project notes folders: writable, and explained to the agent.
        // A notes folder that is already a workspace folder only needs the
        // instruction.
        for notes in workspace.notes.iter().filter(|n| n.path.is_dir()) {
            if !workspace.folders.iter().any(|f| f.path == notes.path) {
                folders.push(notes.path.clone());
            }
            standing_instructions.push(forge_core::notes::instruction(notes));
        }
        // Forge's To do tool server for this chat.
        let todo_server = (
            mcp::SERVER_NAME.to_string(),
            vec![self.exe.display().to_string(), mcp::ARG.to_string()],
            vec![
                (mcp::ENV_DB.to_string(), self.db.display().to_string()),
                (mcp::ENV_WORKSPACE.to_string(), workspace.id.clone()),
                (mcp::ENV_CHAT.to_string(), chat.id.clone()),
            ],
        );
        Ok(ChatContext {
            primary,
            folders,
            read_only,
            standing_instructions,
            mcp_servers: vec![todo_server],
            env: Vec::new(),
        })
    }

    /// The chat's to-dos stay with the workspace, no longer linked to it (as
    /// before, when deleting a Forge chat set their `chat_id` to NULL).
    fn chat_deleted(&self, chat: &Chat) {
        if let Err(e) = self.store.unlink_chat_todos(&chat.id) {
            eprintln!("forge: couldn't unlink the to-dos of chat {}: {e}", chat.id);
        }
    }
}

/// Hooks registered with the plugin before Forge's store is open (plugins are
/// set up first); Forge's setup fills them in.
#[derive(Default)]
pub struct LateHooks(OnceLock<ForgeHooks>);

impl LateHooks {
    pub fn set(&self, hooks: ForgeHooks) {
        let _ = self.0.set(hooks);
    }
}

impl ChatHooks for LateHooks {
    fn context(&self, chat: &Chat) -> Result<ChatContext, String> {
        self.0
            .get()
            .ok_or("Forge is still starting. Send again in a moment.")?
            .context(chat)
    }

    fn chat_deleted(&self, chat: &Chat) {
        if let Some(hooks) = self.0.get() {
            hooks.chat_deleted(chat);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use forge_core::mcp;
    use forge_core::store::{NewFolder, NewTodo, NewWorkspace, ProjectNotes, TodoKind};
    use std::path::Path;

    struct Fixture {
        _dir: tempfile::TempDir,
        root: PathBuf,
        store: Arc<Store>,
        hooks: ForgeHooks,
    }

    fn fixture() -> Fixture {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().canonicalize().unwrap();
        let db = root.join("forge.db");
        let store = Arc::new(Store::open(&db).unwrap());
        let hooks = ForgeHooks::new(store.clone(), PathBuf::from("/Applications/Forge"), db);
        Fixture {
            _dir: dir,
            root,
            store,
            hooks,
        }
    }

    fn folder(root: &Path, name: &str) -> PathBuf {
        let p = root.join(name);
        std::fs::create_dir_all(&p).unwrap();
        p
    }

    fn workspace(store: &Store, folders: Vec<(PathBuf, bool)>, notes: Vec<ProjectNotes>) -> String {
        store
            .create_workspace(NewWorkspace {
                name: "w".into(),
                folders: folders
                    .into_iter()
                    .map(|(path, read_only)| NewFolder { path, read_only })
                    .collect(),
                model_override: None,
                dev_command: None,
                require_signed: false,
                notes,
            })
            .unwrap()
            .id
    }

    fn chat(scope: &str) -> Chat {
        Chat {
            id: "01CHAT".into(),
            scope: scope.into(),
            title: "New chat".into(),
            runtime: "claude-code".into(),
            runtime_session_id: None,
            model: None,
            connection: None,
            status: tauri_plugin_voltron_chat::store::ChatStatus::Idle,
            primary_folder: None,
            folders: Vec::new(),
            updated_at: String::new(),
            extra: serde_json::json!({}),
        }
    }

    #[test]
    fn context_gives_the_workspace_folders_notes_and_todo_server() {
        let f = fixture();
        let app = folder(&f.root, "app");
        let lib = folder(&f.root, "lib");
        let docs = folder(&f.root, "docs");
        let notes = folder(&f.root, "notes");
        let ws = workspace(
            &f.store,
            vec![
                (app.clone(), false),
                (lib.clone(), true),
                (docs.clone(), false),
            ],
            vec![ProjectNotes {
                path: notes.clone(),
                helm: false,
            }],
        );
        let ctx = f.hooks.context(&chat(&ws)).unwrap();
        assert_eq!(ctx.primary, app);
        assert_eq!(ctx.folders, vec![lib.clone(), docs, notes.clone()]);
        assert_eq!(ctx.read_only, vec![lib]);
        assert_eq!(
            ctx.standing_instructions,
            vec![
                mcp::INSTRUCTION.to_string(),
                forge_core::notes::instruction(&ProjectNotes {
                    path: notes,
                    helm: false
                })
            ]
        );
        assert_eq!(
            ctx.mcp_servers,
            vec![(
                "forge".to_string(),
                vec!["/Applications/Forge".to_string(), "--mcp-todos".to_string()],
                vec![
                    (
                        "FORGE_DB".to_string(),
                        f.root.join("forge.db").display().to_string()
                    ),
                    ("FORGE_WORKSPACE".to_string(), ws.clone()),
                    ("FORGE_CHAT".to_string(), "01CHAT".to_string()),
                ],
            )]
        );
        assert!(ctx.env.is_empty());
    }

    #[test]
    fn a_read_only_primary_is_listed_read_only() {
        let f = fixture();
        let app = folder(&f.root, "app");
        let ws = workspace(&f.store, vec![(app.clone(), true)], Vec::new());
        let ctx = f.hooks.context(&chat(&ws)).unwrap();
        assert_eq!(ctx.primary, app.clone());
        assert!(ctx.folders.is_empty());
        assert_eq!(ctx.read_only, vec![app]);
        // Without notes, only the To do instruction.
        assert_eq!(
            ctx.standing_instructions,
            vec![mcp::INSTRUCTION.to_string()]
        );
    }

    #[test]
    fn notes_that_are_a_workspace_folder_only_add_the_instruction() {
        let f = fixture();
        let app = folder(&f.root, "app");
        let notes = folder(&f.root, "notes");
        let ws = workspace(
            &f.store,
            vec![(app, false), (notes.clone(), false)],
            vec![ProjectNotes {
                path: notes.clone(),
                helm: false,
            }],
        );
        let ctx = f.hooks.context(&chat(&ws)).unwrap();
        assert_eq!(ctx.folders, vec![notes]);
        assert_eq!(ctx.standing_instructions.len(), 2);
    }

    #[test]
    fn every_notes_folder_is_added_with_its_instruction() {
        let f = fixture();
        let app = folder(&f.root, "app");
        let plan = folder(&f.root, "plan");
        let docs = folder(&f.root, "docs");
        let ws = workspace(
            &f.store,
            vec![(app, false)],
            vec![
                ProjectNotes {
                    path: plan.clone(),
                    helm: true,
                },
                ProjectNotes {
                    path: docs.clone(),
                    helm: false,
                },
            ],
        );
        let ctx = f.hooks.context(&chat(&ws)).unwrap();
        assert_eq!(ctx.folders, vec![plan.clone(), docs.clone()]);
        assert_eq!(
            ctx.standing_instructions[1..],
            [
                forge_core::notes::instruction(&ProjectNotes {
                    path: plan,
                    helm: true
                }),
                forge_core::notes::instruction(&ProjectNotes {
                    path: docs,
                    helm: false
                }),
            ]
        );
    }

    #[test]
    fn a_missing_notes_folder_is_left_out() {
        let f = fixture();
        let app = folder(&f.root, "app");
        let ws = workspace(
            &f.store,
            vec![(app, false)],
            vec![ProjectNotes {
                path: f.root.join("gone"),
                helm: false,
            }],
        );
        let ctx = f.hooks.context(&chat(&ws)).unwrap();
        assert!(ctx.folders.is_empty());
        assert_eq!(
            ctx.standing_instructions,
            vec![mcp::INSTRUCTION.to_string()]
        );
    }

    #[test]
    fn a_missing_primary_folder_gives_forges_error() {
        let f = fixture();
        let app = folder(&f.root, "app");
        let ws = workspace(&f.store, vec![(app.clone(), false)], Vec::new());
        std::fs::remove_dir(&app).unwrap();
        assert_eq!(
            f.hooks.context(&chat(&ws)).unwrap_err(),
            format!(
                "Folder missing: {}. Move it back or remove it from the workspace.",
                app.display()
            )
        );
    }

    #[test]
    fn an_unknown_workspace_is_an_error() {
        let f = fixture();
        assert!(f.hooks.context(&chat("no-such-workspace")).is_err());
    }

    #[test]
    fn deleting_a_chat_unlinks_its_todos_and_keeps_them() {
        let f = fixture();
        let app = folder(&f.root, "app");
        let ws = workspace(&f.store, vec![(app, false)], Vec::new());
        let item = NewTodo {
            kind: TodoKind::Task,
            title: "Add the key".into(),
            detail: String::new(),
            file: None,
            line: None,
            severity: None,
        };
        let mine = f.store.add_todo(&ws, Some("01CHAT"), item.clone()).unwrap();
        let other = f.store.add_todo(&ws, Some("01OTHER"), item).unwrap();
        f.hooks.chat_deleted(&chat(&ws));
        assert_eq!(f.store.get_todo(&mine.id).unwrap().chat_id, None);
        assert_eq!(
            f.store.get_todo(&other.id).unwrap().chat_id.as_deref(),
            Some("01OTHER")
        );
    }

    #[test]
    fn late_hooks_answer_once_set() {
        let f = fixture();
        let app = folder(&f.root, "app");
        let ws = workspace(&f.store, vec![(app.clone(), false)], Vec::new());
        let late = LateHooks::default();
        assert!(late.context(&chat(&ws)).is_err());
        late.chat_deleted(&chat(&ws)); // no panic before it is set
        late.set(f.hooks);
        assert_eq!(late.context(&chat(&ws)).unwrap().primary, app);
    }
}
