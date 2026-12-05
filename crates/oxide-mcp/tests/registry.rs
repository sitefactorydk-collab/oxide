//! The MCP Registry client against a scripted registry: listing, paging, search, one server,
//! the suggested list, and the day-long cache that keeps the catalogue working offline.

mod common;

use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};

use common::{Req, json_reply, serve, status};
use oxide_mcp::McpError;
use oxide_mcp::registry::{CACHE_FILE_NAME, Registry, suggestions};
use serde_json::{Value, json};

fn entry(name: &str, version: &str) -> Value {
    json!({
        "server": {
            "name": name,
            "description": format!("The {name} server"),
            "version": version,
            "remotes": [{"type": "streamable-http", "url": "https://mcp.example.com/mcp"}]
        },
        "_meta": {"io.modelcontextprotocol.registry/official": {"status": "active", "isLatest": true}}
    })
}

fn query(path: &str, key: &str) -> Option<String> {
    url::Url::parse(&format!("http://x{path}"))
        .ok()?
        .query_pairs()
        .find(|(k, _)| k == key)
        .map(|(_, v)| v.into_owned())
}

/// A registry with two pages of servers; `down` makes it fail every request.
async fn registry(down: Arc<AtomicBool>) -> common::TestServer {
    serve(Arc::new(move |req: &Req| {
        if down.load(Ordering::SeqCst) {
            return status("503 Service Unavailable", Value::Null);
        }
        let path = req.path.split('?').next().unwrap_or("");
        match path {
            "/v0.1/servers" => {
                assert_eq!(query(&req.path, "version").as_deref(), Some("latest"));
                if let Some(s) = query(&req.path, "search") {
                    if s.chars().count() < 3 {
                        return status("422 Unprocessable Entity", Value::Null);
                    }
                    return json_reply(json!({
                        "servers": [entry(&format!("io.github.x/{s}"), "1.0.0")],
                        "metadata": {"count": 1}
                    }));
                }
                match query(&req.path, "cursor").as_deref() {
                    None => json_reply(json!({
                        "servers": [entry("a.b/one", "1.0.0"), entry("a.b/two", "2.0.0"),
                                    {"server": {"name": "a.b/gone", "description": "", "version": "1"},
                                     "_meta": {"io.modelcontextprotocol.registry/official": {"status": "deleted"}}}],
                        "metadata": {"count": 3, "nextCursor": "a.b/two:2.0.0"}
                    })),
                    Some("a.b/two:2.0.0") => json_reply(json!({
                        "servers": [entry("a.b/three", "3.0.0")],
                        "metadata": {"count": 1, "nextCursor": ""}
                    })),
                    Some(other) => panic!("unexpected cursor {other}"),
                }
            }
            _ if path.starts_with("/v0.1/servers/") => {
                // `/v0.1/servers/{name}/versions/latest`, the name as one encoded segment.
                let rest = &path["/v0.1/servers/".len()..];
                let (name, version) = rest.split_once("/versions/").expect("versions path");
                assert!(!name.contains('/'), "the name is encoded: {name}");
                let name = url::form_urlencoded::parse(format!("n={name}").as_bytes())
                    .next()
                    .map(|(_, v)| v.into_owned())
                    .unwrap_or_default();
                if name.starts_with("missing") {
                    return status("404 Not Found", json!({"title": "Not Found"}));
                }
                assert_eq!(version, "latest");
                json_reply(entry(&name, "9.9.9"))
            }
            _ => status("404 Not Found", Value::Null),
        }
    }))
    .await
}

fn requests_to(server: &common::TestServer, prefix: &str) -> usize {
    server
        .requests()
        .iter()
        .filter(|r| r.path.starts_with(prefix))
        .count()
}

#[tokio::test]
async fn lists_pages_and_searches() {
    let down = Arc::new(AtomicBool::new(false));
    let server = registry(down).await;
    let r = Registry::new(&server.origin, None).expect("client");

    let page = r.search("", None, false).await.expect("lists");
    let names: Vec<_> = page
        .value
        .servers
        .iter()
        .map(|f| f.view.name.as_str())
        .collect();
    assert_eq!(
        names,
        ["a.b/one", "a.b/two"],
        "deleted servers are left out"
    );
    assert_eq!(page.value.next_cursor.as_deref(), Some("a.b/two:2.0.0"));
    assert!(!page.offline);

    let next = r
        .search("", page.value.next_cursor.as_deref(), false)
        .await
        .expect("next page");
    assert_eq!(next.value.servers[0].view.name, "a.b/three");
    assert_eq!(
        next.value.next_cursor, None,
        "an empty cursor ends the list"
    );

    let found = r.search("weather", None, false).await.expect("searches");
    assert_eq!(found.value.servers[0].view.name, "io.github.x/weather");

    let short = r.search("ab", None, false).await.expect_err("too short");
    assert!(short.to_string().contains("3 characters"), "{short}");
    assert_eq!(
        requests_to(&server, "/v0.1/servers?"),
        3,
        "short searches don't reach the registry"
    );
}

#[tokio::test]
async fn one_server_and_the_suggested_list() {
    let down = Arc::new(AtomicBool::new(false));
    let server = registry(down).await;
    let r = Registry::new(&server.origin, None).expect("client");

    let f = r
        .server("com.notion/mcp", "latest", false)
        .await
        .expect("found");
    assert_eq!(f.value.view.name, "com.notion/mcp");
    assert_eq!(f.value.view.version, "9.9.9");
    assert!(
        server
            .requests()
            .iter()
            .any(|q| q.path == "/v0.1/servers/com.notion%2Fmcp/versions/latest")
    );

    let err = r
        .server("missing/x", "latest", false)
        .await
        .expect_err("404");
    assert!(matches!(err, McpError::Config(_)), "{err}");

    let (found, missing) = r.suggested(false).await;
    assert_eq!(found.len(), suggestions().len());
    assert!(missing.is_empty());
    assert_eq!(found[0].0.name, suggestions()[0].name);
}

#[tokio::test]
async fn the_cache_answers_for_a_day_and_offline() {
    let down = Arc::new(AtomicBool::new(false));
    let server = registry(down.clone()).await;
    let dir = tempfile::tempdir().expect("tmp");
    let cache = dir.path().join(CACHE_FILE_NAME);

    let r = Registry::new(&server.origin, Some(cache.clone())).expect("client");
    r.search("", None, false).await.expect("lists");
    r.server("com.notion/mcp", "latest", false)
        .await
        .expect("found");
    assert_eq!(requests_to(&server, "/v0.1/"), 2);
    assert!(cache.exists(), "saved to app data");

    // A new client (Oxide restarted) answers from the saved copy without asking.
    let r = Registry::new(&server.origin, Some(cache.clone())).expect("client");
    let page = r.search("", None, false).await.expect("cached");
    assert!(!page.offline);
    assert_eq!(page.value.servers.len(), 2);
    assert_eq!(
        requests_to(&server, "/v0.1/"),
        2,
        "fresh answers aren't fetched again"
    );

    // Refresh asks the registry; when it's down, the saved copy answers, marked offline.
    down.store(true, Ordering::SeqCst);
    let page = r.search("", None, true).await.expect("offline copy");
    assert!(page.offline);
    assert_eq!(page.value.servers.len(), 2);
    let (found, missing) = r.suggested(true).await;
    assert_eq!(found.len(), 1, "only the one saved earlier");
    assert!(found[0].1.offline);
    assert_eq!(missing.len(), suggestions().len() - 1);

    // A day later the copy is stale: the registry is asked, and the copy still answers
    // while it's down.
    let text = std::fs::read_to_string(&cache).expect("cache");
    let mut v: Value = serde_json::from_str(&text).expect("json");
    for e in v["entries"].as_object_mut().expect("entries").values_mut() {
        e["fetchedAt"] = json!(0);
    }
    std::fs::write(&cache, v.to_string()).expect("write");
    let r = Registry::new(&server.origin, Some(cache.clone())).expect("client");
    let before = requests_to(&server, "/v0.1/");
    let page = r.search("", None, false).await.expect("stale copy");
    assert!(page.offline);
    assert_eq!(page.fetched_at, 0);
    assert_eq!(requests_to(&server, "/v0.1/"), before + 1);

    // Nothing saved and no registry: an error that says so.
    let err = r
        .search("weather", None, false)
        .await
        .expect_err("nothing saved");
    assert!(err.to_string().contains("MCP Registry"), "{err}");
}
