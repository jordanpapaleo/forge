use std::io::{Read, Write};
use std::net::TcpListener;
use std::sync::{Arc, Mutex};
use std::thread;

use forge_core::gateway::{check, GatewayStatus};

const PATH: &str = "/usr/bin:/bin";

/// A one-shot HTTP server: answers the first request with `status` and `body`,
/// and records the request it saw.
fn serve(status: &str, body: &str) -> (String, Arc<Mutex<String>>) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    let seen = Arc::new(Mutex::new(String::new()));
    let (seen2, status, body) = (seen.clone(), status.to_string(), body.to_string());
    thread::spawn(move || {
        let (mut s, _) = listener.accept().unwrap();
        let mut buf = [0u8; 4096];
        let n = s.read(&mut buf).unwrap();
        *seen2.lock().unwrap() = String::from_utf8_lossy(&buf[..n]).into_owned();
        let _ = write!(
            s,
            "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
            body.len()
        );
    });
    (url, seen)
}

#[test]
fn lists_claude_models_and_sends_the_placeholder_key() {
    let (url, seen) = serve(
        "200 OK",
        r#"{"data":[{"id":"claude-opus-5-5","display_name":"Claude Opus 5.5","created_at":"2026-11-15T00:00:00Z"},{"id":"gpt-6"}]}"#,
    );
    let status = check(&url, PATH);
    assert!(status.reachable, "{status:?}");
    assert_eq!(status.models.len(), 1);
    assert_eq!(status.models[0].id, "claude-opus-5-5");
    let request = seen.lock().unwrap().to_lowercase();
    assert!(
        request.starts_with("get /anthropic/v1/models "),
        "{request}"
    );
    assert!(request.contains("x-api-key: unused"), "{request}");
    assert!(
        request.contains("anthropic-version: 2023-06-01"),
        "{request}"
    );
}

#[test]
fn an_http_error_is_unreachable() {
    let (url, _) = serve("500 Internal Server Error", "{}");
    let status = check(&url, PATH);
    assert!(!status.reachable);
    assert!(status.error.unwrap().contains("Couldn't reach"));
}

#[test]
fn no_claude_models_is_reported() {
    let (url, _) = serve("200 OK", r#"{"data":[{"id":"gpt-6"}]}"#);
    let status = check(&url, PATH);
    assert!(!status.reachable);
    assert!(status.error.unwrap().contains("no Claude models"));
}

#[test]
fn a_closed_port_is_unreachable() {
    let port = {
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        l.local_addr().unwrap().port()
    };
    let status: GatewayStatus = check(&format!("http://127.0.0.1:{port}"), PATH);
    assert!(!status.reachable);
    assert!(status.models.is_empty());
    assert!(status.error.is_some());
}

#[test]
fn a_remote_http_address_is_refused_without_a_request() {
    let status = check("http://gw.example.com", PATH);
    assert!(!status.reachable);
    assert!(status.error.unwrap().contains("https"));
}
