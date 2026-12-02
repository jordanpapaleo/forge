use rusqlite::{params, Row};
use serde::{Deserialize, Serialize};
use ts_rs::TS;

use super::workspaces::found;
use super::{new_id, now, Result, Store, StoreError};

#[derive(Debug, Clone, Copy, Serialize, Deserialize, TS, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum ChatStatus {
    Idle,
    Running,
    NeedsInput,
    Error,
}

impl ChatStatus {
    fn as_str(self) -> &'static str {
        match self {
            ChatStatus::Idle => "idle",
            ChatStatus::Running => "running",
            ChatStatus::NeedsInput => "needsInput",
            ChatStatus::Error => "error",
        }
    }

    fn parse(s: &str) -> ChatStatus {
        match s {
            "running" => ChatStatus::Running,
            "needsInput" => ChatStatus::NeedsInput,
            "error" => ChatStatus::Error,
            _ => ChatStatus::Idle,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, TS, PartialEq)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Chat {
    pub id: String,
    pub workspace_id: String,
    pub title: String,
    pub runtime: String,
    pub runtime_session_id: Option<String>,
    pub model: Option<String>,
    /// The model connection the chat last ran on; `None` = the agent's own login.
    pub connection: Option<String>,
    pub status: ChatStatus,
    pub updated_at: String,
    /// The pull request opened from this chat, if any.
    #[ts(type = "number | null")]
    pub pr_number: Option<i64>,
    pub pr_url: Option<String>,
    pub pr_state: Option<String>,
}

/// Chat runtimes: Claude Code, or Codex (OpenAI models).
pub const RUNTIMES: [&str; 2] = ["claude-code", "codex"];

const COLUMNS: &str = "id, workspace_id, title, runtime, runtime_session_id, model, status, updated_at, pr_number, pr_url, pr_state, connection";

fn row_to_chat(r: &Row<'_>) -> rusqlite::Result<Chat> {
    let status: String = r.get(6)?;
    Ok(Chat {
        id: r.get(0)?,
        workspace_id: r.get(1)?,
        title: r.get(2)?,
        runtime: r.get(3)?,
        runtime_session_id: r.get(4)?,
        model: r.get(5)?,
        status: ChatStatus::parse(&status),
        updated_at: r.get(7)?,
        pr_number: r.get(8)?,
        pr_url: r.get(9)?,
        pr_state: r.get(10)?,
        connection: r.get(11)?,
    })
}

impl Store {
    pub fn create_chat(&self, workspace_id: &str, title: &str) -> Result<Chat> {
        let id = new_id();
        let at = now();
        self.conn().execute(
            "INSERT INTO chats(id, workspace_id, title, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?4)",
            params![id, workspace_id, title, at],
        )?;
        self.get_chat(&id)
    }

    pub fn get_chat(&self, id: &str) -> Result<Chat> {
        self.conn()
            .query_row(
                &format!("SELECT {COLUMNS} FROM chats WHERE id = ?1"),
                [id],
                row_to_chat,
            )
            .map_err(|e| match e {
                rusqlite::Error::QueryReturnedNoRows => StoreError::NotFound(format!("chat {id}")),
                e => e.into(),
            })
    }

    /// Chats in a workspace, most recently updated first.
    pub fn list_chats(&self, workspace_id: &str) -> Result<Vec<Chat>> {
        let conn = self.conn();
        let mut stmt = conn.prepare(&format!(
            "SELECT {COLUMNS} FROM chats WHERE workspace_id = ?1 ORDER BY updated_at DESC, id DESC"
        ))?;
        let chats = stmt
            .query_map([workspace_id], row_to_chat)?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(chats)
    }

    /// Links a chat to the pull request opened from it.
    pub fn set_chat_pr(&self, id: &str, number: i64, url: &str, state: &str) -> Result<()> {
        let n = self.conn().execute(
            "UPDATE chats SET pr_number = ?2, pr_url = ?3, pr_state = ?4 WHERE id = ?1",
            params![id, number, url, state],
        )?;
        found(n, "chat", id)
    }

    pub fn delete_chat(&self, id: &str) -> Result<()> {
        let n = self
            .conn()
            .execute("DELETE FROM chats WHERE id = ?1", [id])?;
        found(n, "chat", id)
    }

    pub fn rename_chat(&self, id: &str, title: &str) -> Result<()> {
        self.update_chat(id, "title", title)
    }

    pub fn set_chat_session(&self, id: &str, runtime_session_id: &str) -> Result<()> {
        self.update_chat(id, "runtime_session_id", runtime_session_id)
    }

    /// Which agent runs the chat (`claude-code` or `codex`). Fixed once the
    /// chat has a session: the two can't continue each other's conversation.
    pub fn set_chat_runtime(&self, id: &str, runtime: &str) -> Result<()> {
        if !RUNTIMES.contains(&runtime) {
            return Err(StoreError::Invalid(format!("Unknown runtime: {runtime}")));
        }
        if self.get_chat(id)?.runtime_session_id.is_some() {
            return Err(StoreError::Invalid(
                "This chat already started with another model family. Start a new chat to switch."
                    .into(),
            ));
        }
        self.update_chat(id, "runtime", runtime)
    }

    pub fn set_chat_status(&self, id: &str, status: ChatStatus) -> Result<()> {
        self.update_chat(id, "status", status.as_str())
    }

    /// The model and connection the chat last ran on (kept for reopening it).
    pub fn set_chat_choice(
        &self,
        id: &str,
        model: Option<&str>,
        connection: Option<&str>,
    ) -> Result<()> {
        let n = self.conn().execute(
            "UPDATE chats SET model = ?2, connection = ?3 WHERE id = ?1",
            params![id, model, connection],
        )?;
        found(n, "chat", id)
    }

    /// Chats left "running" by a quit or crash: end their open turn as
    /// stopped and mark them idle. Returns how many were reset.
    pub fn reset_running_chats(&self) -> Result<usize> {
        let ids: Vec<String> = {
            let conn = self.conn();
            let mut stmt = conn.prepare("SELECT id FROM chats WHERE status = 'running'")?;
            let rows = stmt
                .query_map([], |r| r.get(0))?
                .collect::<rusqlite::Result<Vec<String>>>()?;
            rows
        };
        for id in &ids {
            self.append_events(
                id,
                &[crate::events::ForgeEvent::TurnFinished {
                    input_tokens: 0,
                    output_tokens: 0,
                    context_window: 0,
                    cost_usd: 0.0,
                    stopped: true,
                    request_input_tokens: 0,
                    cache_read_tokens: 0,
                    cache_write_tokens: 0,
                }],
            )?;
            self.set_chat_status(id, ChatStatus::Idle)?;
        }
        Ok(ids.len())
    }

    fn update_chat(&self, id: &str, column: &'static str, value: &str) -> Result<()> {
        let n = self.conn().execute(
            &format!("UPDATE chats SET {column} = ?2, updated_at = ?3 WHERE id = ?1"),
            params![id, value, now()],
        )?;
        found(n, "chat", id)
    }
}
