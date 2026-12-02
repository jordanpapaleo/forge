use rusqlite::params;
use serde::Serialize;
use ts_rs::TS;

use super::{now, Result, Store, StoreError};
use crate::events::ForgeEvent;

#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct StoredEvent {
    #[ts(type = "number")]
    pub seq: u64,
    pub at: String,
    pub event: ForgeEvent,
}

impl Store {
    /// Appends events to a chat's log (deltas are skipped). Returns the last seq.
    pub fn append_events(&self, chat_id: &str, events: &[ForgeEvent]) -> Result<u64> {
        let mut conn = self.conn();
        let tx = conn.transaction()?;
        let mut seq: u64 = tx.query_row(
            "SELECT COALESCE(MAX(seq), 0) FROM chat_events WHERE chat_id = ?1",
            [chat_id],
            |r| r.get::<_, i64>(0).map(|v| v as u64),
        )?;
        let at = now();
        for e in events.iter().filter(|e| !e.is_delta()) {
            seq += 1;
            let json = serde_json::to_string(e).map_err(|e| StoreError::Invalid(e.to_string()))?;
            tx.execute(
                "INSERT INTO chat_events(chat_id, seq, at, event) VALUES (?1, ?2, ?3, ?4)",
                params![chat_id, seq as i64, at, json],
            )?;
        }
        tx.commit()?;
        Ok(seq)
    }

    /// A chat's stored events in order, optionally only those after `after_seq`.
    pub fn list_events(&self, chat_id: &str, after_seq: Option<u64>) -> Result<Vec<StoredEvent>> {
        let conn = self.conn();
        let mut stmt = conn.prepare(
            "SELECT seq, at, event FROM chat_events WHERE chat_id = ?1 AND seq > ?2 ORDER BY seq",
        )?;
        let rows = stmt
            .query_map(params![chat_id, after_seq.unwrap_or(0) as i64], |r| {
                Ok((
                    r.get::<_, i64>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                ))
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        rows.into_iter()
            .map(|(seq, at, json)| {
                let event = serde_json::from_str(&json)
                    .map_err(|e| StoreError::Invalid(format!("bad stored event {seq}: {e}")))?;
                Ok(StoredEvent {
                    seq: seq as u64,
                    at,
                    event,
                })
            })
            .collect()
    }
}
