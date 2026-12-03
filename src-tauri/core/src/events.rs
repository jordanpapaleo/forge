//! The normalized event model. Every agent runtime maps its output to these,
//! and the chat UI renders only these.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct McpServer {
    pub name: String,
    pub status: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Attachment {
    pub path: String,
    pub media_type: String,
    pub width: u32,
    pub height: u32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub enum StepKind {
    Read,
    Created,
    Edited,
    Terminal,
    Browser,
    Tool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub enum StepStatus {
    Done,
    Failed,
    Stopped,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
#[ts(export)]
pub enum ForgeEvent {
    SessionStarted {
        runtime_session_id: String,
        model: String,
        skills: Vec<String>,
        mcp_servers: Vec<McpServer>,
        tools: Vec<String>,
        runtime_version: String,
        /// Commands the session accepts after `/` (built-ins, the user's
        /// commands, skills).
        #[serde(default)]
        slash_commands: Vec<String>,
    },
    UserMessage {
        text: String,
        queued: bool,
        attachments: Vec<Attachment>,
    },
    ThinkingDelta {
        text: String,
    },
    ThinkingDone {
        text: String,
        #[ts(type = "number")]
        duration_ms: u64,
    },
    TextDelta {
        text: String,
    },
    TextDone {
        text: String,
    },
    StepStarted {
        step_id: String,
        kind: StepKind,
        target: String,
        tool_name: String,
    },
    StepFinished {
        step_id: String,
        status: StepStatus,
        lines_added: u32,
        lines_removed: u32,
        output_excerpt: String,
    },
    TurnFinished {
        #[ts(type = "number")]
        input_tokens: u64,
        #[ts(type = "number")]
        output_tokens: u64,
        #[ts(type = "number")]
        context_window: u64,
        cost_usd: f64,
        stopped: bool,
        /// Input tokens over every request in the turn (uncached part).
        #[serde(default)]
        #[ts(type = "number")]
        request_input_tokens: u64,
        #[serde(default)]
        #[ts(type = "number")]
        cache_read_tokens: u64,
        #[serde(default)]
        #[ts(type = "number")]
        cache_write_tokens: u64,
    },
    RuntimeError {
        message: String,
        retryable: bool,
    },
    /// The agent took the latest queued message into the running turn
    /// (steering) instead of giving it a turn of its own.
    MessageSteered,
}

impl ForgeEvent {
    /// Streaming fragments are shown live but never stored; their `Done`
    /// forms carry the full text.
    pub fn is_delta(&self) -> bool {
        matches!(
            self,
            ForgeEvent::ThinkingDelta { .. } | ForgeEvent::TextDelta { .. }
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn all_variants() -> Vec<ForgeEvent> {
        vec![
            ForgeEvent::SessionStarted {
                runtime_session_id: "s".into(),
                model: "m".into(),
                skills: vec!["a".into()],
                mcp_servers: vec![McpServer {
                    name: "helm".into(),
                    status: "connected".into(),
                }],
                tools: vec!["Read".into()],
                runtime_version: "2.1.328".into(),
                slash_commands: vec!["compact".into()],
            },
            ForgeEvent::UserMessage {
                text: "hi".into(),
                queued: true,
                attachments: vec![Attachment {
                    path: "/a.png".into(),
                    media_type: "image/png".into(),
                    width: 1,
                    height: 2,
                }],
            },
            ForgeEvent::ThinkingDelta { text: "t".into() },
            ForgeEvent::ThinkingDone {
                text: "t".into(),
                duration_ms: 1200,
            },
            ForgeEvent::TextDelta { text: "x".into() },
            ForgeEvent::TextDone { text: "x".into() },
            ForgeEvent::StepStarted {
                step_id: "1".into(),
                kind: StepKind::Edited,
                target: "a.rs".into(),
                tool_name: "Edit".into(),
            },
            ForgeEvent::StepFinished {
                step_id: "1".into(),
                status: StepStatus::Failed,
                lines_added: 2,
                lines_removed: 1,
                output_excerpt: "boom".into(),
            },
            ForgeEvent::TurnFinished {
                input_tokens: 10,
                output_tokens: 5,
                context_window: 200_000,
                cost_usd: 0.01,
                stopped: false,
                request_input_tokens: 8,
                cache_read_tokens: 100,
                cache_write_tokens: 20,
            },
            ForgeEvent::RuntimeError {
                message: "nope".into(),
                retryable: true,
            },
        ]
    }

    #[test]
    fn every_variant_round_trips_through_json() {
        for e in all_variants() {
            let json = serde_json::to_string(&e).unwrap();
            let back: ForgeEvent = serde_json::from_str(&json).unwrap();
            assert_eq!(back, e, "{json}");
        }
    }

    #[test]
    fn json_uses_camel_case_type_tag_and_fields() {
        let json = serde_json::to_value(ForgeEvent::StepFinished {
            step_id: "1".into(),
            status: StepStatus::Done,
            lines_added: 1,
            lines_removed: 0,
            output_excerpt: String::new(),
        })
        .unwrap();
        assert_eq!(json["type"], "stepFinished");
        assert_eq!(json["linesAdded"], 1);
        assert_eq!(json["status"], "Done");
    }

    #[test]
    fn only_deltas_are_deltas() {
        let deltas: Vec<bool> = all_variants().iter().map(|e| e.is_delta()).collect();
        assert_eq!(deltas.iter().filter(|d| **d).count(), 2);
    }
}
