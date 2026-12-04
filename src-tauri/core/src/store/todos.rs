//! To do: what AI needs from the user, per workspace. Agents edit it through
//! the Forge tool server (`mcp.rs`); the side panel's To do tab shows it.

use rusqlite::{params, OptionalExtension, Row};
use serde::{Deserialize, Serialize};
use ts_rs::TS;

use super::{new_id, now, Result, Store, StoreError};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum TodoKind {
    /// Something only the user can do or decide.
    Task,
    /// A code review finding.
    Finding,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum TodoStatus {
    Open,
    Resolved,
    Dismissed,
}

impl TodoKind {
    fn as_str(self) -> &'static str {
        match self {
            TodoKind::Task => "task",
            TodoKind::Finding => "finding",
        }
    }
    fn parse(s: &str) -> TodoKind {
        if s == "finding" {
            TodoKind::Finding
        } else {
            TodoKind::Task
        }
    }
}

impl TodoStatus {
    fn as_str(self) -> &'static str {
        match self {
            TodoStatus::Open => "open",
            TodoStatus::Resolved => "resolved",
            TodoStatus::Dismissed => "dismissed",
        }
    }
    fn parse(s: &str) -> TodoStatus {
        match s {
            "resolved" => TodoStatus::Resolved,
            "dismissed" => TodoStatus::Dismissed,
            _ => TodoStatus::Open,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Todo {
    pub id: String,
    pub workspace_id: String,
    /// The chat that raised it, if any (gone when that chat is deleted).
    pub chat_id: Option<String>,
    pub kind: TodoKind,
    pub title: String,
    pub detail: String,
    pub file: Option<String>,
    pub line: Option<u32>,
    pub severity: Option<String>,
    pub status: TodoStatus,
    /// Why it was resolved or dismissed.
    pub note: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct NewTodo {
    pub kind: TodoKind,
    pub title: String,
    #[serde(default)]
    pub detail: String,
    #[serde(default)]
    pub file: Option<String>,
    #[serde(default)]
    pub line: Option<u32>,
    #[serde(default)]
    pub severity: Option<String>,
}

const COLUMNS: &str = "id, workspace_id, chat_id, kind, title, detail, file, line, severity, status, note, created_at, updated_at";

fn row(r: &Row<'_>) -> rusqlite::Result<Todo> {
    let kind: String = r.get(3)?;
    let status: String = r.get(9)?;
    Ok(Todo {
        id: r.get(0)?,
        workspace_id: r.get(1)?,
        chat_id: r.get(2)?,
        kind: TodoKind::parse(&kind),
        title: r.get(4)?,
        detail: r.get(5)?,
        file: r.get(6)?,
        line: r.get(7)?,
        severity: r.get(8)?,
        status: TodoStatus::parse(&status),
        note: r.get(10)?,
        created_at: r.get(11)?,
        updated_at: r.get(12)?,
    })
}

fn title(t: &str) -> Result<String> {
    let t = t.trim();
    if t.is_empty() {
        return Err(StoreError::Invalid("Give the item a title.".into()));
    }
    Ok(t.to_string())
}

impl Store {
    pub fn add_todo(
        &self,
        workspace_id: &str,
        chat_id: Option<&str>,
        item: NewTodo,
    ) -> Result<Todo> {
        let id = new_id();
        let at = now();
        self.conn().execute(
            &format!(
                "INSERT INTO todos({COLUMNS}) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, 'open', NULL, ?10, ?10)"
            ),
            params![
                id,
                workspace_id,
                chat_id,
                item.kind.as_str(),
                title(&item.title)?,
                item.detail.trim(),
                item.file,
                item.line,
                item.severity,
                at
            ],
        )?;
        self.get_todo(&id)
    }

    pub fn get_todo(&self, id: &str) -> Result<Todo> {
        self.conn()
            .query_row(
                &format!("SELECT {COLUMNS} FROM todos WHERE id = ?1"),
                [id],
                row,
            )
            .optional()?
            .ok_or_else(|| StoreError::NotFound(format!("to-do {id}")))
    }

    /// Newest first; closed items only with `include_closed`.
    pub fn list_todos(&self, workspace_id: &str, include_closed: bool) -> Result<Vec<Todo>> {
        let conn = self.conn();
        let mut stmt = conn.prepare(&format!(
            "SELECT {COLUMNS} FROM todos WHERE workspace_id = ?1 AND (?2 OR status = 'open')
             ORDER BY created_at DESC, id DESC"
        ))?;
        let items = stmt
            .query_map(params![workspace_id, include_closed], row)?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(items)
    }

    pub fn update_todo(
        &self,
        id: &str,
        new_title: Option<String>,
        detail: Option<String>,
        severity: Option<String>,
    ) -> Result<Todo> {
        let current = self.get_todo(id)?;
        let new_title = match new_title {
            Some(t) => title(&t)?,
            None => current.title,
        };
        self.conn().execute(
            "UPDATE todos SET title = ?2, detail = ?3, severity = ?4, updated_at = ?5 WHERE id = ?1",
            params![
                id,
                new_title,
                detail.map(|d| d.trim().to_string()).unwrap_or(current.detail),
                severity.or(current.severity),
                now()
            ],
        )?;
        self.get_todo(id)
    }

    pub fn set_todo_status(
        &self,
        id: &str,
        status: TodoStatus,
        note: Option<&str>,
    ) -> Result<Todo> {
        let n = self.conn().execute(
            "UPDATE todos SET status = ?2, note = ?3, updated_at = ?4 WHERE id = ?1",
            params![
                id,
                status.as_str(),
                note.map(str::trim).filter(|n| !n.is_empty()),
                now()
            ],
        )?;
        if n == 0 {
            return Err(StoreError::NotFound(format!("to-do {id}")));
        }
        self.get_todo(id)
    }

    /// A deleted chat's items stay with the workspace, no longer linked to
    /// it. Returns how many were unlinked.
    pub fn unlink_chat_todos(&self, chat_id: &str) -> Result<usize> {
        Ok(self.conn().execute(
            "UPDATE todos SET chat_id = NULL WHERE chat_id = ?1",
            [chat_id],
        )?)
    }
}
