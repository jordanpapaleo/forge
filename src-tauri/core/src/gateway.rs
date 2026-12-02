//! An AI gateway: an Anthropic-compatible endpoint (for example a company's)
//! that Claude Code can run through instead of the user's own login. This
//! module has the models it offers and the environment that points Claude Code
//! at it. Gateways like this identify the user by network or SSO identity, so
//! the API key is the placeholder `unused` (what FRED and OpenHands send).

use std::process::Command;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::store::Store;

/// The settings key holding the gateway address once a test succeeded.
pub const URL_SETTING: &str = "gateway.url";

/// Where a chat's model runs.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum Connection {
    /// The user's own Claude Code login (no override).
    #[default]
    Subscription,
    /// The configured AI gateway.
    Gateway,
}

#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct GatewayModel {
    pub id: String,
    pub display_name: String,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct GatewayStatus {
    pub reachable: bool,
    pub models: Vec<GatewayModel>,
    pub error: Option<String>,
}

/// The gateway address without a trailing slash. HTTPS only; plain HTTP is
/// accepted for loopback so tests can use a local stub.
pub fn normalize_url(raw: &str) -> Result<String, String> {
    let url = raw.trim().trim_end_matches('/');
    let rest = if let Some(r) = url.strip_prefix("https://") {
        r
    } else if let Some(r) = url.strip_prefix("http://") {
        let host = r.split(['/', ':']).next().unwrap_or("");
        if host == "127.0.0.1" || host == "localhost" {
            r
        } else {
            return Err("The gateway address must start with https://.".into());
        }
    } else {
        return Err("Enter the gateway address, starting with https://.".into());
    };
    if rest.is_empty() || rest.starts_with('/') || rest.chars().any(char::is_whitespace) {
        return Err("That isn't a valid gateway address.".into());
    }
    Ok(url.to_string())
}

/// Environment for the `claude` process of a chat on this connection.
pub fn connection_env(connection: Connection, url: &str) -> Vec<(String, String)> {
    match connection {
        Connection::Subscription => Vec::new(),
        Connection::Gateway => vec![
            (
                "ANTHROPIC_BASE_URL".into(),
                format!("{}/anthropic", url.trim_end_matches('/')),
            ),
            ("ANTHROPIC_API_KEY".into(), "unused".into()),
        ],
    }
}

/// The saved gateway address; `None` until a test succeeded (or after
/// disconnecting).
pub fn saved_url(store: &Store) -> Option<String> {
    store
        .get_setting(URL_SETTING)
        .ok()
        .flatten()
        .map(|u| u.trim().to_string())
        .filter(|u| !u.is_empty())
}

#[derive(Deserialize)]
struct Listing {
    #[serde(default)]
    data: Vec<Entry>,
}

#[derive(Deserialize)]
struct Entry {
    id: String,
    #[serde(default)]
    display_name: Option<String>,
    #[serde(default)]
    created_at: Option<String>,
}

fn is_claude_id(id: &str) -> bool {
    id.starts_with("claude-")
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '.' | '_'))
}

/// The gateway's Claude models, newest first.
pub fn parse_models(json: &str) -> Result<Vec<GatewayModel>, String> {
    let listing: Listing = serde_json::from_str(json)
        .map_err(|_| "The gateway sent an unexpected reply.".to_string())?;
    let mut entries: Vec<Entry> = listing
        .data
        .into_iter()
        .filter(|e| is_claude_id(&e.id))
        .collect();
    if entries.is_empty() {
        return Err("The gateway lists no Claude models.".into());
    }
    entries.sort_by(|a, b| {
        b.created_at
            .cmp(&a.created_at)
            .then_with(|| b.id.cmp(&a.id))
    });
    Ok(entries
        .into_iter()
        .map(|e| GatewayModel {
            display_name: e
                .display_name
                .filter(|n| !n.trim().is_empty())
                .unwrap_or_else(|| e.id.clone()),
            id: e.id,
        })
        .collect())
}

/// Asks the gateway for its Claude models (`GET {url}/anthropic/v1/models`).
/// Never errors: a failure comes back as `reachable: false` with a message.
pub fn check(url: &str, path_env: &str) -> GatewayStatus {
    let fail = |error: String| GatewayStatus {
        reachable: false,
        models: Vec::new(),
        error: Some(error),
    };
    let base = match normalize_url(url) {
        Ok(b) => b,
        Err(e) => return fail(e),
    };
    // curl, not an HTTP crate: no new dependency, and the system trust store.
    let curl = crate::env::which("curl", path_env).unwrap_or_else(|| "/usr/bin/curl".into());
    let mut cmd = Command::new(curl);
    cmd.args([
        "-sS",
        "-f",
        "--max-time",
        "10",
        "-A",
        "Forge",
        "-H",
        "x-api-key: unused",
        "-H",
        "anthropic-version: 2023-06-01",
    ])
    .arg(format!("{base}/anthropic/v1/models"))
    .env("PATH", path_env);
    let Some(body) = crate::env::output_with_timeout(&mut cmd, Duration::from_secs(12)) else {
        return fail(format!(
            "Couldn't reach {base}. Check your network or VPN and the address."
        ));
    };
    match parse_models(&body) {
        Ok(models) => GatewayStatus {
            reachable: true,
            models,
            error: None,
        },
        Err(e) => fail(e),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn urls_must_be_https_or_loopback_http() {
        assert_eq!(
            normalize_url(" https://gw.example.com/ "),
            Ok("https://gw.example.com".into())
        );
        assert_eq!(
            normalize_url("http://127.0.0.1:8080"),
            Ok("http://127.0.0.1:8080".into())
        );
        assert_eq!(
            normalize_url("http://localhost:9"),
            Ok("http://localhost:9".into())
        );
        assert!(normalize_url("http://gw.example.com")
            .unwrap_err()
            .contains("https"));
        assert!(normalize_url("gw.example.com").is_err());
        assert!(normalize_url("https://").is_err());
        assert!(normalize_url("https://a b").is_err());
        assert!(normalize_url("-o /tmp/x").is_err());
    }

    #[test]
    fn subscription_adds_no_env_and_gateway_adds_the_two_variables() {
        assert!(connection_env(Connection::Subscription, "https://gw.example.com").is_empty());
        assert_eq!(
            connection_env(Connection::Gateway, "https://gw.example.com/"),
            vec![
                (
                    "ANTHROPIC_BASE_URL".to_string(),
                    "https://gw.example.com/anthropic".to_string()
                ),
                ("ANTHROPIC_API_KEY".to_string(), "unused".to_string()),
            ]
        );
    }

    #[test]
    fn models_are_claude_only_newest_first() {
        let json = r#"{"data":[
            {"id":"claude-sonnet-5-5","display_name":"Claude Sonnet 5.5","created_at":"2026-10-01T00:00:00Z"},
            {"id":"gpt-6","display_name":"GPT 6","created_at":"2026-11-01T00:00:00Z"},
            {"id":"claude-opus-5-5","display_name":"Claude Opus 5.5","created_at":"2026-11-15T00:00:00Z"},
            {"id":"claude-bad id","created_at":"2026-12-01T00:00:00Z"},
            {"id":"claude-haiku-5-5","created_at":"2026-09-01T00:00:00Z"}
        ]}"#;
        let models = parse_models(json).unwrap();
        let ids: Vec<&str> = models.iter().map(|m| m.id.as_str()).collect();
        assert_eq!(
            ids,
            ["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5"]
        );
        assert_eq!(models[0].display_name, "Claude Opus 5.5");
        assert_eq!(models[2].display_name, "claude-haiku-5-5"); // no display_name: the id
    }

    #[test]
    fn no_claude_models_or_garbage_is_an_error() {
        assert!(parse_models(r#"{"data":[]}"#)
            .unwrap_err()
            .contains("no Claude models"));
        assert!(parse_models(r#"{"data":[{"id":"gpt-6"}]}"#).is_err());
        assert!(parse_models("<html>").unwrap_err().contains("unexpected"));
    }

    #[test]
    fn saved_url_is_none_until_set_and_blank_counts_as_unset() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(&dir.path().join("forge.db")).unwrap();
        assert_eq!(saved_url(&store), None);
        store.set_setting(URL_SETTING, "  ").unwrap();
        assert_eq!(saved_url(&store), None);
        store
            .set_setting(URL_SETTING, "https://gw.example.com")
            .unwrap();
        assert_eq!(saved_url(&store), Some("https://gw.example.com".into()));
    }
}
