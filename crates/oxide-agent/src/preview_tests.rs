//! The preview server over real sockets.

use tokio::net::TcpStream;

use super::*;

struct Resp {
    status: u16,
    head: String,
    body: Vec<u8>,
}

impl Resp {
    fn header(&self, name: &str) -> Option<String> {
        self.head.lines().find_map(|l| {
            let (k, v) = l.split_once(':')?;
            k.trim()
                .eq_ignore_ascii_case(name)
                .then(|| v.trim().to_owned())
        })
    }
    fn text(&self) -> String {
        String::from_utf8_lossy(&self.body).into_owned()
    }
}

async fn raw(port: u16, request: &str) -> Resp {
    let mut s = TcpStream::connect(("127.0.0.1", port))
        .await
        .expect("connects");
    s.write_all(request.as_bytes()).await.expect("writes");
    let mut buf = Vec::new();
    s.read_to_end(&mut buf).await.expect("reads");
    let end = buf
        .windows(4)
        .position(|w| w == b"\r\n\r\n")
        .expect("a head");
    let head = String::from_utf8_lossy(&buf[..end]).into_owned();
    let status = head
        .split(' ')
        .nth(1)
        .and_then(|s| s.parse().ok())
        .expect("a status");
    Resp {
        status,
        head,
        body: buf[end + 4..].to_vec(),
    }
}

async fn get(port: u16, path: &str) -> Resp {
    raw(
        port,
        &format!("GET {path} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\n\r\n"),
    )
    .await
}

fn path_of(url: &str) -> String {
    let after = url.split_once("://").map_or(url, |(_, r)| r);
    after[after.find('/').unwrap_or(after.len())..].to_owned()
}

fn site() -> tempfile::TempDir {
    let tmp = tempfile::tempdir().expect("tmp");
    let root = tmp.path().join("game");
    std::fs::create_dir_all(root.join("assets/sub dir")).expect("dirs");
    std::fs::write(root.join("index.html"), "<h1>Storm Runner</h1>").expect("file");
    std::fs::write(root.join("script.js"), "console.log(1)").expect("file");
    std::fs::write(root.join("assets/sub dir/a b.json"), "{\"ok\":true}").expect("file");
    std::fs::write(root.join("assets/clip.mp4"), b"0123456789").expect("file");
    std::fs::write(tmp.path().join("secret.txt"), "outside").expect("file");
    tmp
}

#[tokio::test]
async fn serves_files_folders_and_types() {
    let tmp = site();
    let previews = Previews::default();
    let m = previews
        .mount("chat1", &tmp.path().join("game"))
        .await
        .expect("mounts");
    let port = previews.port().await.expect("port");
    assert!(
        m.base_url
            .starts_with(&format!("http://127.0.0.1:{port}/p/"))
    );
    assert!(m.base_url.ends_with('/'));

    let r = get(port, &path_of(&m.base_url)).await;
    assert_eq!(r.status, 200);
    assert_eq!(r.text(), "<h1>Storm Runner</h1>");
    assert_eq!(
        r.header("content-type").as_deref(),
        Some("text/html; charset=utf-8")
    );
    assert_eq!(r.header("cache-control").as_deref(), Some("no-store"));

    let r = get(port, &path_of(&m.url_of("script.js"))).await;
    assert_eq!(r.status, 200);
    assert!(
        r.header("content-type")
            .is_some_and(|c| c.starts_with("text/javascript"))
    );

    // Spaces are encoded, and decoded again.
    let url = m.url_of("assets/sub dir/a b.json");
    assert!(url.ends_with("assets/sub%20dir/a%20b.json"), "{url}");
    let r = get(port, &path_of(&url)).await;
    assert_eq!((r.status, r.text().as_str()), (200, "{\"ok\":true}"));

    // A folder without a slash is redirected; with one it's listed (no index.html).
    let r = get(port, &path_of(&m.url_of("assets"))).await;
    assert_eq!(r.status, 301);
    assert!(
        r.header("location")
            .is_some_and(|l| l.ends_with("/assets/"))
    );
    let token_root = path_of(&m.base_url);
    let r = get(port, token_root.trim_end_matches('/')).await;
    assert_eq!(r.status, 301);
    let r = get(port, &format!("{}assets/", path_of(&m.base_url))).await;
    assert_eq!(r.status, 200);
    assert!(r.text().contains("clip.mp4") && r.text().contains("sub dir/"));

    // HEAD: headers only.
    let r = raw(
        port,
        &format!(
            "HEAD {} HTTP/1.1\r\nHost: localhost:{port}\r\n\r\n",
            path_of(&m.url_of("script.js"))
        ),
    )
    .await;
    assert_eq!(r.status, 200);
    assert_eq!(r.header("content-length").as_deref(), Some("14"));
    assert!(r.body.is_empty());

    // Range.
    let r = raw(
        port,
        &format!(
            "GET {} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nRange: bytes=2-5\r\n\r\n",
            path_of(&m.url_of("assets/clip.mp4"))
        ),
    )
    .await;
    assert_eq!(r.status, 206);
    assert_eq!(r.text(), "2345");
    assert_eq!(r.header("content-range").as_deref(), Some("bytes 2-5/10"));
    assert_eq!(r.header("content-type").as_deref(), Some("video/mp4"));
    let r = raw(
        port,
        &format!(
            "GET {} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nRange: bytes=50-\r\n\r\n",
            path_of(&m.url_of("assets/clip.mp4"))
        ),
    )
    .await;
    assert_eq!(r.status, 416);
}

#[tokio::test]
async fn refuses_escapes_bad_hosts_and_other_methods() {
    let tmp = site();
    let previews = Previews::default();
    let m = previews
        .mount("chat1", &tmp.path().join("game"))
        .await
        .expect("mounts");
    let port = previews.port().await.expect("port");
    let base = path_of(&m.base_url);
    for bad in [
        format!("{base}../secret.txt"),
        format!("{base}%2e%2e/secret.txt"),
        format!("{base}%2E%2E%2Fsecret.txt"),
        format!("{base}assets%5c..%5c..%5csecret.txt"),
        format!("{base}C:%5cWindows"),
        format!("{base}%zz"),
    ] {
        let r = get(port, &bad).await;
        assert!(r.status == 400 || r.status == 404, "{bad}: {}", r.status);
        assert!(!r.text().contains("outside"), "{bad}");
    }
    // Missing files and unknown tokens.
    assert_eq!(get(port, &format!("{base}nope.html")).await.status, 404);
    assert_eq!(get(port, "/p/not-a-token/index.html").await.status, 404);
    assert_eq!(get(port, "/").await.status, 404);
    // Another host name (DNS rebinding) and other methods.
    let r = raw(
        port,
        &format!("GET {base} HTTP/1.1\r\nHost: evil.example:{port}\r\n\r\n"),
    )
    .await;
    assert_eq!(r.status, 400);
    let r = raw(port, &format!("GET {base} HTTP/1.1\r\n\r\n")).await;
    assert_eq!(r.status, 400);
    let r = raw(
        port,
        &format!("POST {base} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nContent-Length: 0\r\n\r\n"),
    )
    .await;
    assert_eq!(r.status, 405);
    let r = raw(port, "nonsense\r\n\r\n").await;
    assert_eq!(r.status, 400);
}

#[cfg(unix)]
#[tokio::test]
async fn a_symlink_out_of_the_folder_is_refused() {
    let tmp = site();
    std::os::unix::fs::symlink(
        tmp.path().join("secret.txt"),
        tmp.path().join("game/link.txt"),
    )
    .expect("links");
    let previews = Previews::default();
    let m = previews
        .mount("chat1", &tmp.path().join("game"))
        .await
        .expect("mounts");
    let port = previews.port().await.expect("port");
    let r = get(port, &path_of(&m.url_of("link.txt"))).await;
    assert_eq!(r.status, 404);
}

#[tokio::test]
async fn mounts_are_kept_per_chat_and_folder_and_forgotten_with_the_chat() {
    let tmp = site();
    let protected = tmp.path().join("game/assets");
    let previews = Previews::new(std::slice::from_ref(&protected), false, Vec::new());
    let root = tmp.path().join("game");
    let a = previews.mount("chat1", &root).await.expect("mounts");
    let again = previews.mount("chat1", &root).await.expect("mounts");
    let other = previews.mount("chat2", &root).await.expect("mounts");
    assert_eq!(a.base_url, again.base_url);
    assert_ne!(a.base_url, other.base_url);
    let port = previews.port().await.expect("port");
    // Oxide's own folders are never served, nor mounted.
    assert_eq!(
        get(port, &path_of(&a.url_of("assets/clip.mp4")))
            .await
            .status,
        404
    );
    assert!(previews.mount("chat1", &protected).await.is_err());
    previews.forget_chat("chat1");
    assert_eq!(get(port, &path_of(&a.base_url)).await.status, 404);
    assert_eq!(get(port, &path_of(&other.base_url)).await.status, 200);
}

#[test]
fn helpers() {
    assert_eq!(decode_segment("a%20b"), Some("a b".into()));
    assert_eq!(decode_segment("%e2%9c%93"), Some("✓".into()));
    assert_eq!(decode_segment("%ff"), None);
    assert_eq!(decode_segment("%2"), None);
    assert_eq!(encode_segment("a b#?.js"), "a%20b%23%3F.js");
    assert_eq!(parse_range("bytes=-3", 10), Some(Ok((7, 9))));
    assert_eq!(parse_range("bytes=4-", 10), Some(Ok((4, 9))));
    assert_eq!(parse_range("bytes=0-99", 10), Some(Ok((0, 9))));
    assert_eq!(parse_range("bytes=0-1,4-5", 10), None);
    assert_eq!(parse_range("bytes=9-2", 10), Some(Err(())));
    assert_eq!(content_type(Path::new("x.WASM")), "application/wasm");
    assert_eq!(content_type(Path::new("model.glb")), "model/gltf-binary");
}

#[tokio::test]
async fn the_tool_serves_a_page_or_a_folder_of_the_shared_folders() {
    let tmp = site();
    let root = tmp.path().join("game");
    let folders = vec![oxide_core::workspace::ChatFolder {
        path: root.to_string_lossy().into_owned(),
        name: "game".into(),
        added_at: 0,
        from_project: false,
    }];
    let sandbox = crate::tools::files::Sandbox::from_folders(&folders, false);
    let previews = Previews::default();
    let port = previews.port().await.expect("port");
    let url_in = |text: &str| {
        text.split_whitespace()
            .find(|w| w.starts_with("http://127.0.0.1"))
            .map(str::to_owned)
            .expect("an address")
    };
    // Nothing given: the first folder's index.html.
    let t = open_preview(&previews, "c1", &sandbox, &serde_json::json!({}))
        .await
        .expect("previews");
    let url = url_in(&t);
    assert!(url.ends_with("/index.html"), "{t}");
    assert!(t.contains("chrome__navigate"));
    let r = get(port, &path_of(&url)).await;
    assert_eq!(
        (r.status, r.text().as_str()),
        (200, "<h1>Storm Runner</h1>")
    );
    // A file by its path.
    let t = open_preview(
        &previews,
        "c1",
        &sandbox,
        &serde_json::json!({"path": "assets/sub dir/a b.json"}),
    )
    .await
    .expect("previews");
    assert_eq!(get(port, &path_of(&url_in(&t))).await.status, 200);
    // A folder without index.html: its listing.
    let t = open_preview(
        &previews,
        "c1",
        &sandbox,
        &serde_json::json!({"path": "assets"}),
    )
    .await
    .expect("previews");
    let url = url_in(&t);
    assert!(url.ends_with("/assets/"), "{url}");
    assert!(get(port, &path_of(&url)).await.text().contains("clip.mp4"));
    // Outside the shared folders, missing, or no folders at all.
    let outside = tmp.path().join("secret.txt");
    for bad in [
        outside.to_string_lossy().into_owned(),
        "../secret.txt".into(),
        "nope.html".into(),
    ] {
        assert!(
            open_preview(&previews, "c1", &sandbox, &serde_json::json!({"path": bad}))
                .await
                .is_err(),
            "{bad}"
        );
    }
    let none = crate::tools::files::Sandbox::from_folders(&[], false);
    assert!(
        open_preview(&previews, "c1", &none, &serde_json::json!({}))
            .await
            .is_err()
    );
}

#[test]
fn a_refused_file_address_gets_the_preview_hint() {
    use crate::tools::{ToolEntry, ToolKind, ToolOutput};
    let chrome = ToolEntry {
        api_name: "chrome__navigate".into(),
        kind: ToolKind::Chrome {
            tool: "navigate".into(),
        },
        title: None,
        description: String::new(),
        schema: serde_json::json!({}),
        read_only: false,
        destructive: false,
    };
    let refused =
        || ToolOutput::error("Oxide only opens http and https addresses, not “file:///C:/x.html”.");
    let input = serde_json::json!({"url": "file:///C:/AI%20Apps/ThreeJS/index.html"});
    let out = with_file_url_hint(Some(&chrome), &input, refused());
    assert_eq!(out.content.len(), 2);
    // Not for other addresses, other tools, or calls that worked.
    let web = serde_json::json!({"url": "https://example.com"});
    assert_eq!(
        with_file_url_hint(Some(&chrome), &web, refused())
            .content
            .len(),
        1
    );
    assert_eq!(with_file_url_hint(None, &input, refused()).content.len(), 1);
    let ok = ToolOutput {
        content: vec![oxide_core::ContentBlock::text("ok")],
        is_error: false,
        duration_ms: 0,
    };
    assert_eq!(
        with_file_url_hint(Some(&chrome), &input, ok).content.len(),
        1
    );
}

#[tokio::test]
async fn an_old_preview_address_gets_the_stale_hint() {
    use crate::tools::{ToolEntry, ToolKind, ToolOutput};
    let entry = |kind: ToolKind| ToolEntry {
        api_name: "x".into(),
        kind,
        title: None,
        description: String::new(),
        schema: serde_json::json!({}),
        read_only: false,
        destructive: false,
    };
    let chrome = entry(ToolKind::Chrome {
        tool: "navigate".into(),
    });
    let failed = || {
        ToolOutput::error(
            "Oxide can't work in this tab (http://127.0.0.1:53573/p/rFALKhLcbrRN_WNER25zwJ2P/index.html): Frame with ID 0 is showing error page",
        )
    };
    let hinted = |out: &ToolOutput| {
        out.content.iter().any(|b| {
            matches!(b, oxide_core::ContentBlock::Text { text, .. } if text == STALE_PREVIEW_HINT)
        })
    };
    let previews = Previews::default();
    let none = serde_json::json!({});

    // The server isn't running in this Oxide: any preview address is old (named in the result).
    assert!(hinted(&with_stale_preview_hint(
        Some(&chrome),
        &none,
        &previews,
        failed()
    )));

    // A live address: no hint, whatever failed.
    let dir = tempfile::tempdir().expect("tempdir");
    let mount = previews.mount("chat", dir.path()).await.expect("mounts");
    let live = serde_json::json!({ "url": format!("{}index.html", mount.base_url) });
    let out = with_stale_preview_hint(
        Some(&chrome),
        &live,
        &previews,
        ToolOutput::error("Navigation timed out."),
    );
    assert!(!hinted(&out));

    // Named in the arguments: another port, or this port with an unknown token.
    let port = previews.port().await.expect("port");
    let other = serde_json::json!({"url": format!("http://127.0.0.1:{}/p/abc/index.html", port.wrapping_add(1))});
    assert!(hinted(&with_stale_preview_hint(
        Some(&chrome),
        &other,
        &previews,
        ToolOutput::error("error page")
    )));
    let unknown = serde_json::json!({"url": format!("http://localhost:{port}/p/nope/")});
    assert!(hinted(&with_stale_preview_hint(
        Some(&chrome),
        &unknown,
        &previews,
        ToolOutput::error("404")
    )));

    // Not for calls that worked, other tools, or other addresses.
    let ok = ToolOutput {
        content: vec![oxide_core::ContentBlock::text("ok")],
        is_error: false,
        duration_ms: 0,
    };
    assert!(!hinted(&with_stale_preview_hint(
        Some(&chrome),
        &other,
        &previews,
        ok
    )));
    let files = entry(ToolKind::Builtin(crate::tools::Builtin::WebFetch));
    assert!(!hinted(&with_stale_preview_hint(
        Some(&files),
        &other,
        &previews,
        ToolOutput::error("x")
    )));
    let web = serde_json::json!({"url": "https://example.com/p/abc"});
    assert!(!hinted(&with_stale_preview_hint(
        Some(&chrome),
        &web,
        &previews,
        ToolOutput::error("x")
    )));
}

/// Phase 46b: a page whose files changed after it loaded them gets told to reload, and a new
/// load of the page clears that.
#[tokio::test]
async fn a_page_whose_files_changed_gets_the_reload_hint() {
    use crate::tools::{ToolEntry, ToolKind, ToolOutput};
    let dir = tempfile::tempdir().expect("tempdir");
    std::fs::write(
        dir.path().join("index.html"),
        "<script type=module src=src/main.js></script>",
    )
    .expect("writes");
    std::fs::create_dir(dir.path().join("src")).expect("mkdir");
    std::fs::write(dir.path().join("src/main.js"), "export const v = 1;").expect("writes");
    std::fs::write(dir.path().join("other.js"), "1").expect("writes");
    let previews = Previews::default();
    let mount = previews.mount("chat", dir.path()).await.expect("mounts");
    let port = previews.port().await.expect("port");
    let token = path_of(&mount.base_url)
        .trim_start_matches("/p/")
        .trim_end_matches('/')
        .to_owned();

    // The page loads its HTML (through the folder address) and its module.
    assert_eq!(get(port, &path_of(&mount.base_url)).await.status, 200);
    assert_eq!(
        get(port, &path_of(&mount.url_of("src/main.js")))
            .await
            .status,
        200
    );
    assert!(previews.changed_since_loaded(&token).is_empty());

    // The module changes; a file the page never loaded changes too (not named).
    let later = std::time::SystemTime::now() + Duration::from_secs(5);
    for f in ["src/main.js", "other.js"] {
        std::fs::File::options()
            .write(true)
            .open(dir.path().join(f))
            .expect("opens")
            .set_modified(later)
            .expect("sets the time");
    }
    assert_eq!(previews.changed_since_loaded(&token), vec!["src/main.js"]);

    let entry = |tool: &str| ToolEntry {
        api_name: format!("chrome__{tool}"),
        kind: ToolKind::Chrome { tool: tool.into() },
        title: None,
        description: String::new(),
        schema: serde_json::json!({}),
        read_only: false,
        destructive: false,
    };
    let played = || ToolOutput {
        content: vec![oxide_core::ContentBlock::text(format!(
            "Played 3 steps on “Game” ({}index.html) in 1.00s.",
            mount.base_url
        ))],
        is_error: false,
        duration_ms: 0,
    };
    let hint = |out: &ToolOutput| {
        out.content.iter().find_map(|b| match b {
            oxide_core::ContentBlock::Text { text, .. } if text.starts_with("These files") => {
                Some(text.clone())
            }
            _ => None,
        })
    };
    let none = serde_json::json!({});
    let out = with_stale_code_hint(Some(&entry("play")), &none, &previews, played()).await;
    let text = hint(&out).expect("the reload hint");
    assert!(
        text.contains("src/main.js") && !text.contains("other.js"),
        "{text}"
    );
    assert!(text.contains("reload it (chrome__navigate"), "{text}");

    // Not for navigate (it loads the page again), other tools, or results without the address.
    let out = with_stale_code_hint(Some(&entry("navigate")), &none, &previews, played()).await;
    assert!(hint(&out).is_none());
    let web = ToolEntry {
        kind: ToolKind::Builtin(crate::tools::Builtin::WebFetch),
        ..entry("x")
    };
    assert!(hint(&with_stale_code_hint(Some(&web), &none, &previews, played()).await).is_none());
    let bare = ToolOutput {
        content: vec![oxide_core::ContentBlock::text("Clicked.")],
        is_error: false,
        duration_ms: 0,
    };
    assert!(
        hint(&with_stale_code_hint(Some(&entry("click")), &none, &previews, bare).await).is_none()
    );

    // Reloading the page (its HTML, then its module) clears it.
    assert_eq!(
        get(port, &path_of(&mount.url_of("index.html")))
            .await
            .status,
        200
    );
    assert!(previews.changed_since_loaded(&token).is_empty());
    assert_eq!(
        get(port, &path_of(&mount.url_of("src/main.js")))
            .await
            .status,
        200
    );
    let out = with_stale_code_hint(Some(&entry("play")), &none, &previews, played()).await;
    assert!(hint(&out).is_none());

    // Many changed files are named up to eight.
    let many: Vec<String> = (0..10).map(|i| format!("f{i}.js")).collect();
    let text = stale_code_hint(&many);
    assert!(
        text.contains("f7.js and 2 more") && !text.contains("f8.js"),
        "{text}"
    );
}

// ----- Games (Phase 50) -----

async fn get_host(port: u16, host: &str, path: &str) -> Resp {
    raw(
        port,
        &format!("GET {path} HTTP/1.1\r\nHost: {host}\r\n\r\n"),
    )
    .await
}

/// A file through a game's own address, for the tests of games: its status and text.
pub(crate) async fn fetch(port: u16, host: &str, path: &str) -> (u16, String) {
    let r = get_host(port, host, path).await;
    (r.status, r.text())
}

const GAME_PAGE: &str = "<!doctype html>\n<html lang=\"en\">\n<head>\n<meta charset=\"utf-8\">\n\
                         <script type=\"importmap\">{}</script>\n</head></html>";

fn with_origins() -> Previews {
    Previews::new(&[], false, vec!["http://tauri.localhost".into()])
}

#[tokio::test]
async fn an_open_game_has_a_host_of_its_own() {
    let tmp = site();
    let root = tmp.path().join("game");
    std::fs::write(root.join("index.html"), GAME_PAGE).expect("file");
    let previews = with_origins();
    let m = previews.mount_game("abc-1", &root).await.expect("mounts");
    let port = previews.port().await.expect("port");
    assert_eq!(m.own_url, format!("http://g-abc-1.localhost:{port}/"));
    let host = format!("g-abc-1.localhost:{port}");

    let r = get_host(port, &host, "/").await;
    assert_eq!(r.status, 200);
    assert_eq!(
        get_host(port, &host, "/script.js").await.text(),
        "console.log(1)"
    );
    assert_eq!(
        get_host(port, &host, "/assets/sub%20dir/a%20b.json?v=1")
            .await
            .status,
        200
    );
    // Host names are case-insensitive.
    assert_eq!(
        get_host(port, &host.to_uppercase(), "/script.js")
            .await
            .status,
        200
    );
    // Nothing outside the folder, and no other mount through the game's host.
    assert_eq!(get_host(port, &host, "/../secret.txt").await.status, 400);
    assert_eq!(
        get_host(port, &host, "/%2e%2e/secret.txt").await.status,
        400
    );
    let chat = previews.mount("chat1", &root).await.expect("mounts");
    assert_eq!(
        get_host(port, &host, &path_of(&chat.url_of("script.js")))
            .await
            .status,
        404
    );
    // Only the live game's host, on this port.
    for other in [
        format!("g-other.localhost:{port}"),
        format!("abc-1.localhost:{port}"),
        format!("g-abc-1.localhost.evil.com:{port}"),
        "g-abc-1.localhost:1".to_owned(),
        "g-abc-1.localhost".to_owned(),
        format!("x.g-abc-1.localhost:{port}"),
    ] {
        assert_eq!(get_host(port, &other, "/").await.status, 400, "{other}");
    }
    // A chat that is deleted doesn't take the game along; closing the game does.
    previews.forget_chat("");
    assert_eq!(get_host(port, &host, "/").await.status, 200);
    previews.unmount_game("abc-1");
    assert_eq!(get_host(port, &host, "/").await.status, 400);
    assert_eq!(get(port, &path_of(&m.shared_url)).await.status, 404);

    for bad in ["", "A", "a.b", "a/b"] {
        assert!(previews.mount_game(bad, &root).await.is_err(), "{bad}");
    }
}

#[tokio::test]
async fn only_game_pages_get_the_bridge_and_before_the_import_map() {
    let tmp = site();
    let root = tmp.path().join("game");
    std::fs::write(root.join("index.html"), GAME_PAGE).expect("file");
    let previews = with_origins();
    let game = previews.mount_game("abc", &root).await.expect("mounts");
    let chat = previews.mount("chat1", &root).await.expect("mounts");
    let port = previews.port().await.expect("port");
    let host = format!("g-abc.localhost:{port}");

    for page in [
        get_host(port, &host, "/").await,
        get_host(port, &host, "/index.html").await,
        get(port, &path_of(&game.shared_url)).await,
    ] {
        let text = page.text();
        assert_eq!(
            page.header("content-length"),
            Some(page.body.len().to_string())
        );
        let bridge = text.find("[\"http://tauri.localhost\"]").expect("bridge");
        assert!(text.find("<head>").expect("head") < bridge);
        assert!(bridge < text.find("importmap").expect("map"));
        assert!(!text.contains("__OXIDE_APP_ORIGINS__"));
        // The page's own lines keep their numbers.
        assert_eq!(text.lines().count(), GAME_PAGE.lines().count());
    }
    // Not other files, not a chat's preview, and the file on disk isn't touched.
    assert_eq!(
        get_host(port, &host, "/script.js").await.text(),
        "console.log(1)"
    );
    assert_eq!(get(port, &path_of(&chat.base_url)).await.text(), GAME_PAGE);
    assert_eq!(
        std::fs::read_to_string(root.join("index.html")).expect("reads"),
        GAME_PAGE
    );
}

#[test]
fn the_bridge_goes_where_the_head_starts() {
    let put = |page: &str| String::from_utf8(with_bridge(page.as_bytes(), "[B]")).expect("utf-8");
    assert_eq!(put("<head><title>"), "<head>[B]<title>");
    assert_eq!(
        put("<!DOCTYPE html><!-- <head> --><HTML data-x='>'>\n<HEAD lang=\"a>b\"><x>"),
        "<!DOCTYPE html><!-- <head> --><HTML data-x='>'>\n<HEAD lang=\"a>b\">[B]<x>"
    );
    // Implied heads.
    assert_eq!(put("<!doctype html><script>"), "<!doctype html>[B]<script>");
    assert_eq!(put("<html><header>"), "<html>[B]<header>");
    assert_eq!(put("<canvas>"), "[B]<canvas>");
    assert_eq!(put("text"), "[B]text");
    assert_eq!(put(""), "[B]");
    assert_eq!(put("\u{feff}<head>"), "\u{feff}<head>[B]");
    // Broken pages don't panic.
    assert_eq!(put("<!-- open"), "[B]<!-- open");
    assert_eq!(put("<head"), "[B]<head");
    assert_eq!(put("<head x=\"a"), "[B]<head x=\"a");
    let utf16 = [0xFF, 0xFE, b'<', 0];
    assert_eq!(with_bridge(&utf16, "[B]"), utf16);
}

#[tokio::test]
async fn the_app_uses_the_first_free_game_port() {
    let start = || Previews::new(&[], true, Vec::new());
    let first = start();
    let port = first.port().await.expect("port");
    // Another program may hold some of them here; the choice is still the first free one.
    if GAME_PORTS.contains(&port) {
        assert!(first.framable().await.expect("ok"));
        for p in *GAME_PORTS.start()..port {
            assert!(TcpListener::bind(("127.0.0.1", p)).await.is_err(), "{p}");
        }
        // While it is taken, the next one is used.
        let second = start().port().await.expect("port");
        assert_ne!(second, port);
    } else {
        assert!(!first.framable().await.expect("ok"));
    }
    // Tests use any free port, which is no reason to refuse.
    assert!(Previews::default().framable().await.expect("ok"));
}
