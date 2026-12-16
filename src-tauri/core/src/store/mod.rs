//! SQLite store: workspaces, folders, To do and settings. The `chats` and
//! `chat_events` tables stay as they were (Voltron's chat store copied them
//! on first launch) and are no longer read or written here.
//!
//! One connection behind a mutex; WAL mode; numbered migrations tracked by
//! `PRAGMA user_version` (index + 1 = the version each migration produces).

mod todos;
mod workspaces;

use std::path::Path;
use std::sync::{Mutex, MutexGuard};

use rusqlite::{Connection, OptionalExtension};

pub use todos::{NewTodo, Todo, TodoKind, TodoStatus};
pub use workspaces::{Folder, NewFolder, NewWorkspace, ProjectNotes, Workspace};

/// One schema step. Most are SQL; a step that may meet a database it has
/// already changed (see `pinned_and_notes_folders`) is code that checks first.
enum Migration {
    Sql(&'static str),
    Code(fn(&rusqlite::Transaction) -> rusqlite::Result<()>),
}

const MIGRATIONS: &[Migration] = &[
    Migration::Sql(include_str!("../../migrations/001_init.sql")),
    Migration::Sql(include_str!("../../migrations/002_chat_events.sql")),
    Migration::Sql(include_str!("../../migrations/003_git_github.sql")),
    Migration::Sql(include_str!("../../migrations/004_chat_connection.sql")),
    Migration::Sql(include_str!("../../migrations/005_project_notes.sql")),
    Migration::Sql(include_str!("../../migrations/006_todos.sql")),
    Migration::Sql(include_str!("../../migrations/007_todos_chat_unlinked.sql")),
    Migration::Code(pinned_and_notes_folders),
];

/// 8: workspaces can be pinned, and link several notes folders (was one:
/// `notes_path`). Safe to run again: Forge 2.0.0 knows only 7 migrations and,
/// opened after this one ran, set the version back to 7. Each run also copies
/// a notes folder 2.0.0 linked meanwhile.
fn pinned_and_notes_folders(tx: &rusqlite::Transaction) -> rusqlite::Result<()> {
    let has_pinned: bool = tx.query_row(
        "SELECT COUNT(*) > 0 FROM pragma_table_info('workspaces') WHERE name = 'pinned'",
        [],
        |r| r.get(0),
    )?;
    if !has_pinned {
        tx.execute_batch("ALTER TABLE workspaces ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0;")?;
    }
    tx.execute_batch(
        "CREATE TABLE IF NOT EXISTS notes_folders (
           id TEXT PRIMARY KEY,
           workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
           path TEXT NOT NULL,
           helm INTEGER NOT NULL DEFAULT 0,
           position INTEGER NOT NULL
         );
         CREATE INDEX IF NOT EXISTS notes_folders_workspace ON notes_folders(workspace_id, position);
         INSERT INTO notes_folders(id, workspace_id, path, helm, position)
           SELECT lower(hex(randomblob(16))), w.id, w.notes_path, w.notes_helm,
                  (SELECT COALESCE(MAX(position), -1) + 1 FROM notes_folders n WHERE n.workspace_id = w.id)
           FROM workspaces w
           WHERE w.notes_path IS NOT NULL
             AND NOT EXISTS (SELECT 1 FROM notes_folders n
                             WHERE n.workspace_id = w.id AND n.path = w.notes_path);",
    )
}

#[derive(Debug, thiserror::Error)]
pub enum StoreError {
    #[error("{0}")]
    Invalid(String),
    #[error("not found: {0}")]
    NotFound(String),
    #[error("database error: {0}")]
    Sql(#[from] rusqlite::Error),
}

pub type Result<T> = std::result::Result<T, StoreError>;

pub struct Store {
    conn: Mutex<Connection>,
}

impl Store {
    /// Opens (or creates) the database and applies pending migrations.
    pub fn open(path: &Path) -> Result<Store> {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)
                .map_err(|e| StoreError::Invalid(format!("can't create {parent:?}: {e}")))?;
        }
        let mut conn = Connection::open(path)?;
        conn.pragma_update(None, "journal_mode", "WAL")?;
        conn.pragma_update(None, "foreign_keys", "ON")?;
        conn.busy_timeout(std::time::Duration::from_secs(5))?;
        migrate(&mut conn)?;
        Ok(Store {
            conn: Mutex::new(conn),
        })
    }

    pub fn schema_version(&self) -> Result<i64> {
        Ok(self
            .conn()
            .query_row("PRAGMA user_version", [], |r| r.get(0))?)
    }

    pub fn get_setting(&self, key: &str) -> Result<Option<String>> {
        Ok(self
            .conn()
            .query_row("SELECT value FROM settings WHERE key = ?1", [key], |r| {
                r.get(0)
            })
            .optional()?)
    }

    pub fn set_setting(&self, key: &str, value: &str) -> Result<()> {
        self.conn().execute(
            "INSERT INTO settings(key, value) VALUES (?1, ?2)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            [key, value],
        )?;
        Ok(())
    }

    fn conn(&self) -> MutexGuard<'_, Connection> {
        self.conn.lock().unwrap_or_else(|e| e.into_inner())
    }
}

fn migrate(conn: &mut Connection) -> Result<()> {
    let found: i64 = conn.query_row("PRAGMA user_version", [], |r| r.get(0))?;
    // A newer Forge's database: leave it as it is, never lower the version.
    if found >= MIGRATIONS.len() as i64 {
        return Ok(());
    }
    let tx = conn.transaction()?;
    for step in MIGRATIONS.iter().skip(found as usize) {
        match step {
            Migration::Sql(sql) => tx.execute_batch(sql)?,
            Migration::Code(run) => run(&tx)?,
        }
    }
    tx.pragma_update(None, "user_version", MIGRATIONS.len() as i64)?;
    tx.commit()?;
    Ok(())
}

/// UTC timestamp with millisecond precision, sortable as text.
pub(crate) fn now() -> String {
    chrono::Utc::now()
        .format("%Y-%m-%dT%H:%M:%S%.3fZ")
        .to_string()
}

pub(crate) fn new_id() -> String {
    ulid::Ulid::new().to_string()
}
