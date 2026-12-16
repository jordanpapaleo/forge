//! Forge's tool server for agents (MCP over stdio): the To do list of one
//! workspace. The Forge binary runs it with `--mcp-todos`; each chat's agent
//! starts it with the database path, workspace and chat in its environment.

use std::io::{BufRead, Write};

use serde_json::{json, Value};

use crate::store::{NewTodo, Store, Todo, TodoKind, TodoStatus};

/// The tool server's name; Claude Code names its tools `mcp__forge__<tool>`.
pub const SERVER_NAME: &str = "forge";
/// The argument that runs the Forge binary as this server.
pub const ARG: &str = "--mcp-todos";
pub const ENV_DB: &str = "FORGE_DB";
pub const ENV_WORKSPACE: &str = "FORGE_WORKSPACE";
pub const ENV_CHAT: &str = "FORGE_CHAT";

/// What every chat is told about the To do list.
pub const INSTRUCTION: &str = "Forge keeps a To do list for this workspace: what the user needs \
to do or decide. Use the forge tools (list_todos, add_todo, update_todo, resolve_todo, \
dismiss_todo). Add a task only for something the user must do or decide themselves (an \
action outside this chat, a decision, a credential, a manual check) — never for work you can \
do. When you review code, add each actionable finding as kind \"finding\" with file, line and \
severity (important or minor). Resolve items once they are done, with a short note.";

pub struct Scope {
    pub workspace_id: String,
    pub chat_id: Option<String>,
}

fn tools() -> Value {
    let id =
        json!({"type": "string", "description": "The item's id (from list_todos or add_todo)."});
    let note = json!({"type": "string", "description": "A short note on why."});
    json!([
        {
            "name": "list_todos",
            "description": "List this workspace's To do items (what the user needs to do or decide, and review findings). Open items only unless include_closed.",
            "inputSchema": {"type": "object", "properties": {
                "include_closed": {"type": "boolean"}
            }}
        },
        {
            "name": "add_todo",
            "description": "Add an item for the user: a task only they can do or decide, or a code review finding.",
            "inputSchema": {"type": "object", "required": ["title"], "properties": {
                "title": {"type": "string", "description": "One line: what is needed."},
                "detail": {"type": "string", "description": "Markdown: context, steps, why."},
                "kind": {"type": "string", "enum": ["task", "finding"]},
                "file": {"type": "string", "description": "Findings: the file, relative to the workspace folder."},
                "line": {"type": "integer"},
                "severity": {"type": "string", "enum": ["important", "minor"]}
            }}
        },
        {
            "name": "update_todo",
            "description": "Change an item's title, detail or severity.",
            "inputSchema": {"type": "object", "required": ["id"], "properties": {
                "id": id, "title": {"type": "string"}, "detail": {"type": "string"},
                "severity": {"type": "string", "enum": ["important", "minor"]}
            }}
        },
        {
            "name": "resolve_todo",
            "description": "Mark an item done.",
            "inputSchema": {"type": "object", "required": ["id"], "properties": {"id": id, "note": note}}
        },
        {
            "name": "dismiss_todo",
            "description": "Close an item that no longer applies.",
            "inputSchema": {"type": "object", "required": ["id"], "properties": {"id": id, "note": note}}
        }
    ])
}

fn to_json<T: serde::Serialize>(v: &T) -> Value {
    serde_json::to_value(v).unwrap_or_default()
}

fn str_arg(args: &Value, key: &str) -> Option<String> {
    args.get(key).and_then(Value::as_str).map(str::to_string)
}

fn in_scope(store: &Store, scope: &Scope, id: &str) -> Result<Todo, String> {
    let todo = store.get_todo(id).map_err(|e| e.to_string())?;
    if todo.workspace_id != scope.workspace_id {
        return Err(format!("{id} isn't in this workspace's To do list."));
    }
    Ok(todo)
}

/// Runs one tool; `Err` is reported to the agent as a tool error.
pub fn call(store: &Store, scope: &Scope, name: &str, args: &Value) -> Result<Value, String> {
    match name {
        "list_todos" => {
            let closed = args
                .get("include_closed")
                .and_then(Value::as_bool)
                .unwrap_or(false);
            let items = store
                .list_todos(&scope.workspace_id, closed)
                .map_err(|e| e.to_string())?;
            Ok(to_json(&items))
        }
        "add_todo" => {
            let kind = match str_arg(args, "kind").as_deref() {
                Some("finding") => TodoKind::Finding,
                _ => TodoKind::Task,
            };
            let item = NewTodo {
                kind,
                title: str_arg(args, "title").unwrap_or_default(),
                detail: str_arg(args, "detail").unwrap_or_default(),
                file: str_arg(args, "file"),
                line: args
                    .get("line")
                    .and_then(Value::as_u64)
                    .and_then(|n| u32::try_from(n).ok()),
                severity: str_arg(args, "severity"),
            };
            let todo = store
                .add_todo(&scope.workspace_id, scope.chat_id.as_deref(), item)
                .map_err(|e| e.to_string())?;
            Ok(to_json(&todo))
        }
        "update_todo" => {
            let id = str_arg(args, "id").ok_or("Give the item's id.")?;
            in_scope(store, scope, &id)?;
            let todo = store
                .update_todo(
                    &id,
                    str_arg(args, "title"),
                    str_arg(args, "detail"),
                    str_arg(args, "severity"),
                )
                .map_err(|e| e.to_string())?;
            Ok(to_json(&todo))
        }
        "resolve_todo" | "dismiss_todo" => {
            let id = str_arg(args, "id").ok_or("Give the item's id.")?;
            in_scope(store, scope, &id)?;
            let status = if name == "resolve_todo" {
                TodoStatus::Resolved
            } else {
                TodoStatus::Dismissed
            };
            let todo = store
                .set_todo_status(&id, status, str_arg(args, "note").as_deref())
                .map_err(|e| e.to_string())?;
            Ok(to_json(&todo))
        }
        other => Err(format!("Unknown tool {other}.")),
    }
}

/// The reply to one JSON-RPC message; `None` for notifications.
pub fn handle(store: &Store, scope: &Scope, msg: &Value) -> Option<Value> {
    let id = msg.get("id")?.clone();
    let method = msg
        .get("method")
        .and_then(Value::as_str)
        .unwrap_or_default();
    let params = msg.get("params").cloned().unwrap_or(Value::Null);
    let result = match method {
        "initialize" => json!({
            "protocolVersion": params.get("protocolVersion").cloned().unwrap_or(json!("2025-06-18")),
            "capabilities": {"tools": {}},
            "serverInfo": {"name": SERVER_NAME, "version": crate::version()}
        }),
        "ping" => json!({}),
        "tools/list" => json!({"tools": tools()}),
        "tools/call" => {
            let name = params
                .get("name")
                .and_then(Value::as_str)
                .unwrap_or_default();
            let args = params.get("arguments").cloned().unwrap_or(json!({}));
            match call(store, scope, name, &args) {
                Ok(v) => json!({"content": [{"type": "text", "text": v.to_string()}]}),
                Err(e) => json!({"content": [{"type": "text", "text": e}], "isError": true}),
            }
        }
        _ => {
            return Some(json!({
                "jsonrpc": "2.0", "id": id,
                "error": {"code": -32601, "message": format!("Method not found: {method}")}
            }))
        }
    };
    Some(json!({"jsonrpc": "2.0", "id": id, "result": result}))
}

/// Serves MCP on `input`/`output` until `input` closes.
pub fn serve(store: &Store, scope: &Scope, input: impl BufRead, mut output: impl Write) {
    for line in input.lines().map_while(Result::ok) {
        if line.trim().is_empty() {
            continue;
        }
        let reply = match serde_json::from_str::<Value>(&line) {
            Ok(msg) => handle(store, scope, &msg),
            Err(_) => Some(json!({
                "jsonrpc": "2.0", "id": null,
                "error": {"code": -32700, "message": "Parse error"}
            })),
        };
        if let Some(r) = reply {
            if writeln!(output, "{r}")
                .and_then(|_| output.flush())
                .is_err()
            {
                return;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::store::{NewFolder, NewWorkspace};

    fn setup() -> (tempfile::TempDir, Store, Scope) {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(&dir.path().join("forge.db")).unwrap();
        let app = dir.path().join("app");
        std::fs::create_dir_all(&app).unwrap();
        let w = store
            .create_workspace(NewWorkspace {
                name: "w".into(),
                folders: vec![NewFolder {
                    path: app,
                    read_only: false,
                }],
                model_override: None,
                dev_command: None,
                require_signed: false,
                notes: Vec::new(),
            })
            .unwrap();
        // Chats live in Voltron's chat store; the To do list only keeps the id.
        let scope = Scope {
            workspace_id: w.id,
            chat_id: Some("01CHAT".into()),
        };
        (dir, store, scope)
    }

    fn run(store: &Store, scope: &Scope, lines: &[Value]) -> Vec<Value> {
        let input: String = lines.iter().map(|l| format!("{l}\n")).collect();
        let mut out = Vec::new();
        serve(store, scope, input.as_bytes(), &mut out);
        String::from_utf8(out)
            .unwrap()
            .lines()
            .map(|l| serde_json::from_str(l).unwrap())
            .collect()
    }

    fn tool(id: u32, name: &str, args: Value) -> Value {
        json!({"jsonrpc":"2.0","id":id,"method":"tools/call","params":{"name":name,"arguments":args}})
    }

    fn payload(reply: &Value) -> Value {
        serde_json::from_str(reply["result"]["content"][0]["text"].as_str().unwrap()).unwrap()
    }

    #[test]
    fn handshake_lists_the_five_tools_and_ignores_notifications() {
        let (_d, store, scope) = setup();
        let out = run(
            &store,
            &scope,
            &[
                json!({"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"t","version":"1"}}}),
                json!({"jsonrpc":"2.0","method":"notifications/initialized"}),
                json!({"jsonrpc":"2.0","id":2,"method":"tools/list"}),
                json!({"jsonrpc":"2.0","id":3,"method":"bogus"}),
            ],
        );
        assert_eq!(out.len(), 3);
        assert_eq!(out[0]["result"]["serverInfo"]["name"], "forge");
        assert_eq!(out[0]["result"]["protocolVersion"], "2025-06-18");
        let names: Vec<&str> = out[1]["result"]["tools"]
            .as_array()
            .unwrap()
            .iter()
            .map(|t| t["name"].as_str().unwrap())
            .collect();
        assert_eq!(
            names,
            [
                "list_todos",
                "add_todo",
                "update_todo",
                "resolve_todo",
                "dismiss_todo"
            ]
        );
        assert_eq!(out[2]["error"]["code"], -32601);
    }

    #[test]
    fn agents_can_add_list_update_resolve_and_dismiss() {
        let (_d, store, scope) = setup();
        let out = run(
            &store,
            &scope,
            &[
                tool(
                    1,
                    "add_todo",
                    json!({"title":"Add STRIPE_KEY to .env","detail":"Needed for checkout"}),
                ),
                tool(
                    2,
                    "add_todo",
                    json!({"title":"Unchecked unwrap","kind":"finding","file":"src/lib.rs","line":42,"severity":"important"}),
                ),
            ],
        );
        let a = payload(&out[0]);
        let b = payload(&out[1]);
        assert_eq!(a["kind"], "task");
        assert_eq!(a["chatId"], json!(scope.chat_id));
        assert_eq!(
            (b["kind"].as_str(), b["line"].as_u64()),
            (Some("finding"), Some(42))
        );
        let out = run(
            &store,
            &scope,
            &[
                tool(
                    3,
                    "update_todo",
                    json!({"id": a["id"], "detail":"Use the test key"}),
                ),
                tool(4, "resolve_todo", json!({"id": a["id"], "note":"Added"})),
                tool(5, "dismiss_todo", json!({"id": b["id"]})),
                tool(6, "list_todos", json!({})),
                tool(7, "list_todos", json!({"include_closed": true})),
            ],
        );
        assert_eq!(payload(&out[0])["detail"], "Use the test key");
        assert_eq!(payload(&out[1])["status"], "resolved");
        assert_eq!(payload(&out[2])["status"], "dismissed");
        assert_eq!(payload(&out[3]).as_array().unwrap().len(), 0);
        assert_eq!(payload(&out[4]).as_array().unwrap().len(), 2);
    }

    #[test]
    fn errors_are_tool_errors_and_other_workspaces_are_off_limits() {
        let (_d, store, scope) = setup();
        let other = Scope {
            workspace_id: "elsewhere".into(),
            chat_id: None,
        };
        let out = run(
            &store,
            &scope,
            &[tool(1, "add_todo", json!({"title":"Mine"}))],
        );
        let mine = payload(&out[0]);
        let out = run(
            &store,
            &other,
            &[
                tool(2, "resolve_todo", json!({"id": mine["id"]})),
                tool(3, "add_todo", json!({"title":"  "})),
                tool(4, "nope", json!({})),
            ],
        );
        for r in &out {
            assert_eq!(r["result"]["isError"], true, "{r}");
        }
        assert!(out[0]["result"]["content"][0]["text"]
            .as_str()
            .unwrap()
            .contains("isn't in this workspace"));
        assert_eq!(
            store.get_todo(mine["id"].as_str().unwrap()).unwrap().status,
            TodoStatus::Open
        );
    }

    #[test]
    fn garbage_input_gets_a_parse_error_and_the_server_keeps_going() {
        let (_d, store, scope) = setup();
        let mut out = Vec::new();
        serve(
            &store,
            &scope,
            "not json\n{\"jsonrpc\":\"2.0\",\"id\":9,\"method\":\"ping\"}\n".as_bytes(),
            &mut out,
        );
        let text = String::from_utf8(out).unwrap();
        assert!(text.contains("-32700"));
        assert!(text.contains("\"id\":9"));
    }
}
