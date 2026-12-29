//! The real extension in a real Chrome, paired through its popup and driven through the bridge.
//!
//! Ignored by default. Needs the built extension (`npm run extension`), a Chrome that loads
//! unpacked extensions from the command line (Chrome for Testing or Chromium), and Python with
//! Playwright (`extension/tests/drive_chrome.py` drives the popup):
//!
//! ```text
//! OXIDE_TEST_CHROME=/usr/bin/google-chrome cargo test -p oxide-bridge --test real_chrome -- --ignored --nocapture
//! ```

use std::path::PathBuf;
use std::process::Stdio;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use oxide_bridge::{Bridge, BridgeSink};
use oxide_core::chrome::{ChromeSettings, ChromeStatus};
use oxide_core::{McpContent, McpToolResult};
use oxide_store::MemorySecrets;
use serde_json::{Value, json};
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::net::TcpListener;
use tokio::process::{Child, ChildStdin, ChildStdout, Command};

#[derive(Default)]
struct Stops(Mutex<Vec<String>>);

impl BridgeSink for Stops {
    fn changed(&self, _: &ChromeStatus) {}
    fn stopped(&self, session: &str) {
        self.0.lock().expect("lock").push(session.to_owned());
    }
}

const HOME: &str = r#"<!doctype html><html><head><title>Test bakery</title></head><body>
<h1>Test bakery</h1><p>Fresh bread, open daily.</p>
<a href="/hours">Opening hours</a>
<a href="/hours" target="_blank">Hours in a new tab</a>
<form action="/search"><input name="q" placeholder="Search bread"><button>Go</button></form>
<label>Size <select id="size"><option>Small</option><option>Large</option></select></label>
<label><input type="checkbox" id="gift"> Gift wrap</label>
<label>Password <input type="password" id="pw"></label>
<div role="button">0:07 I did a video not too long ago that went over an overview to give you an idea of what it is like and how to use it, up to the last word.</div>
<div style="height:3000px">Tall section</div><p id="end">The end of the page.</p>
<script>console.log("bakery loaded"); console.error("oops 42");</script>
</body></html>"#;

async fn serve_site() -> u16 {
    let l = TcpListener::bind(("127.0.0.1", 0)).await.expect("binds");
    let port = l.local_addr().expect("addr").port();
    tokio::spawn(async move {
        loop {
            let Ok((mut s, _)) = l.accept().await else {
                continue;
            };
            tokio::spawn(async move {
                let mut buf = vec![0u8; 8192];
                let n = s.read(&mut buf).await.unwrap_or(0);
                let req = String::from_utf8_lossy(&buf[..n]).into_owned();
                let path = req.split(' ').nth(1).unwrap_or("/").to_owned();
                let path = if path.starts_with("/?") {
                    "/".to_owned()
                } else {
                    path
                };
                let body = if path.starts_with("/hours") {
                    "<!doctype html><title>Opening hours</title><h1>Opening hours</h1>\
                     <p>Saturday 8–14</p>"
                        .to_owned()
                } else if let Some(q) = path.strip_prefix("/search?q=") {
                    format!("<!doctype html><title>Search</title><h1>Results for {q}</h1>")
                } else if path == "/" {
                    HOME.to_owned()
                } else {
                    String::new()
                };
                let resp = format!(
                    "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\n\
                     Content-Length: {}\r\nConnection: close\r\n\r\n{body}",
                    body.len()
                );
                let _ = s.write_all(resp.as_bytes()).await;
            });
        }
    });
    port
}

struct Driver {
    child: Child,
    stdin: ChildStdin,
    out: tokio::io::Lines<BufReader<ChildStdout>>,
}

impl Driver {
    async fn line(&mut self) -> String {
        tokio::time::timeout(Duration::from_secs(60), self.out.next_line())
            .await
            .expect("the driver answers")
            .expect("reads")
            .expect("a line")
    }

    async fn ask(&mut self, cmd: &str) -> String {
        self.stdin
            .write_all(format!("{cmd}\n").as_bytes())
            .await
            .expect("writes");
        self.line().await
    }
}

fn text(r: &McpToolResult) -> String {
    r.content
        .iter()
        .filter_map(|c| match c {
            McpContent::Text { text } => Some(text.as_str()),
            _ => None,
        })
        .collect::<Vec<_>>()
        .join("\n")
}

async fn call(b: &Bridge, session: &str, tool: &str, args: Value) -> McpToolResult {
    let r = b.call(session, tool, args.clone()).await.expect("answer");
    println!(
        "--- {tool} {args} → error={}\n{}\n",
        r.is_error,
        text(&r).chars().take(600).collect::<String>()
    );
    r
}

/// The number of the first element on a `read_page` page whose description contains `what`.
/// The last picture of a result, decoded.
fn last_image(r: &McpToolResult) -> image::RgbImage {
    use base64::Engine as _;
    let data = r
        .content
        .iter()
        .rev()
        .find_map(|c| match c {
            McpContent::Image { data, .. } => Some(data),
            _ => None,
        })
        .expect("a picture");
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(data)
        .expect("base64");
    image::load_from_memory(&bytes).expect("decodes").to_rgb8()
}

fn ref_of(page: &str, what: &str) -> u64 {
    for (i, _) in page.match_indices('[') {
        let rest = &page[i + 1..];
        let Some((n, after)) = rest.split_once(']') else {
            continue;
        };
        let Ok(n) = n.parse::<u64>() else {
            continue;
        };
        let desc = after.split(['[', '\n']).next().unwrap_or("");
        if desc.contains(what) {
            return n;
        }
    }
    panic!("{what} on the page:\n{page}")
}

#[tokio::test]
#[ignore = "needs Chrome, Python Playwright and the built extension"]
async fn the_extension_pairs_reads_clicks_types_and_screenshots() {
    let root = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../..");
    let ext = root.join("extension/dist");
    assert!(
        ext.join("manifest.json").exists(),
        "build the extension first (npm run extension)"
    );
    let chrome = std::env::var("OXIDE_TEST_CHROME").unwrap_or_else(|_| "google-chrome".into());
    let python = std::env::var("OXIDE_TEST_PYTHON").unwrap_or_else(|_| "python3".into());
    let site = serve_site().await;
    let origin = format!("http://127.0.0.1:{site}");

    let dir = tempfile::tempdir().expect("tempdir");
    let stops = Arc::new(Stops::default());
    let bridge = Bridge::open(
        dir.path().join("chrome.json"),
        Arc::new(MemorySecrets::default()),
        stops.clone(),
    )
    .await;
    let port = {
        let l = TcpListener::bind(("127.0.0.1", 0)).await.expect("binds");
        l.local_addr().expect("addr").port()
    };
    bridge
        .configure(&ChromeSettings {
            port,
            close_tabs: true,
            ..Default::default()
        })
        .await;
    let code = bridge.start_pairing().code;

    let mut child = Command::new(python)
        .arg(root.join("extension/tests/drive_chrome.py"))
        .args([
            chrome.as_str(),
            &ext.to_string_lossy(),
            &port.to_string(),
            &code,
            &origin,
        ])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .kill_on_drop(true)
        .spawn()
        .expect("starts the driver");
    let stdin = child.stdin.take().expect("stdin");
    let out = BufReader::new(child.stdout.take().expect("stdout")).lines();
    let mut d = Driver { child, stdin, out };
    let ready = d.line().await;
    assert!(ready.starts_with("READY"), "{ready}");
    assert!(bridge.wait_connected(Duration::from_secs(5)).await);
    let st = bridge.status();
    assert!(
        st.connected.as_deref().is_some_and(|n| n.contains(" on ")), // "Chrome 153 on Linux", "Microsoft Edge 157 on Windows"
        "{st:?}"
    );
    assert_eq!(st.paired.len(), 1);

    let s = "chat-e2e";
    // Nothing open for the chat yet.
    let r = call(&bridge, s, "read_page", json!({})).await;
    assert!(r.is_error && text(&r).contains("No tab is open"));
    let r = call(&bridge, s, "tabs_list", json!({})).await;
    assert!(!r.is_error && text(&r).contains("popup.html"));

    // Open, read, find, click.
    let r = call(&bridge, s, "navigate", json!({"url": format!("{origin}/")})).await;
    let page = text(&r);
    assert!(!r.is_error, "{page}");
    assert!(page.contains("# Test bakery") && page.contains("link \"Opening hours\""));
    // A button's own text comes whole (each line of YouTube's transcript is a button).
    assert!(
        page.contains("how to use it, up to the last word.\""),
        "{page}"
    );
    assert_eq!(
        d.ask("banner").await,
        "1",
        "the banner shows while Oxide works"
    );
    let r = call(&bridge, s, "get_console", json!({})).await;
    assert!(
        text(&r).contains("bakery loaded") && text(&r).contains("[error] oops 42"),
        "console messages from the page's load: {}",
        text(&r)
    );
    let r = call(&bridge, s, "find", json!({"query": "opening hours"})).await;
    assert!(text(&r).contains("link \"Opening hours\""));
    let r = call(&bridge, s, "click", json!({"text": "Opening hours"})).await;
    assert!(
        !r.is_error && text(&r).contains("Saturday 8–14"),
        "{}",
        text(&r)
    );
    let r = call(&bridge, s, "navigate", json!({"url": "back"})).await;
    assert!(text(&r).contains("Test bakery"));

    // Type and submit.
    let r = call(
        &bridge,
        s,
        "type",
        json!({"field": "Search bread", "text": "rye", "submit": true}),
    )
    .await;
    assert!(
        !r.is_error && text(&r).contains("Results for rye"),
        "{}",
        text(&r)
    );
    let r = call(&bridge, s, "navigate", json!({"url": "back"})).await;
    let page = text(&r);

    // Forms: a select, a checkbox; passwords are refused.
    let size = ref_of(&page, "select \"Size");
    let r = call(
        &bridge,
        s,
        "form_input",
        json!({"ref": size, "value": "large"}),
    )
    .await;
    assert!(!r.is_error && text(&r).contains("Large"));
    let gift = ref_of(&page, "checkbox");
    let r = call(
        &bridge,
        s,
        "form_input",
        json!({"ref": gift, "value": true}),
    )
    .await;
    assert!(!r.is_error && text(&r).contains("Checked"));
    let r = call(&bridge, s, "read_page", json!({"filter": "interactive"})).await;
    assert!(text(&r).contains("selected=\"Large\"") && text(&r).contains("(checked)"));
    let pw = ref_of(&text(&r), "textbox(password)");
    let r = call(&bridge, s, "type", json!({"ref": pw, "text": "hunter2"})).await;
    assert!(r.is_error && text(&r).contains("password"));
    let r = call(&bridge, s, "click", json!({"ref": 999})).await;
    assert!(r.is_error && text(&r).contains("read_page again"));

    // Keys, scrolling, the console, a screenshot.
    let r = call(
        &bridge,
        s,
        "scroll",
        json!({"direction": "down", "amount": 2}),
    )
    .await;
    assert!(!r.is_error && text(&r).contains("Scrolled down"));
    let r = call(&bridge, s, "press_key", json!({"key": "Home"})).await;
    assert!(!r.is_error);
    let r = call(&bridge, s, "get_console", json!({"pattern": "oops"})).await;
    assert!(!r.is_error && text(&r).contains("oops 42") && !text(&r).contains("bakery loaded"));
    let r = call(&bridge, s, "screenshot", json!({})).await;
    assert!(!r.is_error);
    let image = r.content.iter().find_map(|c| match c {
        McpContent::Image { data, mime_type } => Some((data.len(), mime_type.clone())),
        _ => None,
    });
    assert!(
        matches!(&image, Some((n, m)) if *n > 2_000 && m == "image/jpeg"),
        "{image:?}"
    );

    // A link that opens a new tab is followed; Oxide's own tabs can be closed.
    let r = call(&bridge, s, "click", json!({"text": "Hours in a new tab"})).await;
    assert!(text(&r).contains("opened a new tab") && text(&r).contains("Saturday"));
    let r = call(&bridge, s, "tabs_list", json!({})).await;
    assert!(text(&r).contains("this chat's tab"));
    let r = call(
        &bridge,
        s,
        "tabs_create",
        json!({"url": format!("{origin}/hours")}),
    )
    .await;
    assert!(!r.is_error && text(&r).contains("Opening hours"));
    let r = call(&bridge, s, "tabs_close", json!({})).await;
    assert!(!r.is_error && text(&r).contains("Closed tab"));

    // Tabs Oxide opens on websites are silent; a local page keeps its sound.
    let web = format!("http://bakery.test:{site}/");
    let r = call(&bridge, s, "tabs_create", json!({"url": web})).await;
    assert!(
        !r.is_error && text(&r).contains("# Test bakery"),
        "{}",
        text(&r)
    );
    assert_eq!(d.ask("muted").await, web);
    // Also one that a link opens.
    let r = call(&bridge, s, "click", json!({"text": "Hours in a new tab"})).await;
    assert!(!r.is_error, "{}", text(&r));
    assert_eq!(d.ask("muted").await, format!("{web} {web}hours"));
    let r = call(&bridge, s, "navigate", json!({"url": format!("{origin}/")})).await;
    assert!(!r.is_error, "{}", text(&r));
    assert_eq!(d.ask("muted").await, web);
    for _ in 0..2 {
        let r = call(&bridge, s, "tabs_close", json!({})).await;
        assert!(!r.is_error, "{}", text(&r));
    }

    // A blocked site is refused before it opens.
    assert_eq!(d.ask(&format!("block localhost:{site}")).await, "BLOCKED");
    let r = call(
        &bridge,
        s,
        "navigate",
        json!({"url": format!("http://localhost:{site}/")}),
    )
    .await;
    assert!(r.is_error && text(&r).contains("blocked"), "{}", text(&r));

    // Stop in Chrome reaches Oxide, and calls fail until Oxide releases the chat.
    assert_eq!(d.ask("stop").await, "STOPPED");
    for _ in 0..100 {
        if !stops.0.lock().expect("lock").is_empty() {
            break;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    assert_eq!(*stops.0.lock().expect("lock"), vec![s.to_owned()]);
    let r = call(&bridge, s, "read_page", json!({})).await;
    assert!(r.is_error && text(&r).contains("pressed Stop"));
    // Releasing after Stop keeps the chat's tabs open (the user wants to see them).
    bridge.release(s, true).await;
    let r = call(&bridge, s, "read_page", json!({})).await;
    assert!(!r.is_error, "a new reply may use Chrome again");
    let r = call(&bridge, s, "tabs_list", json!({})).await;
    assert!(text(&r).contains("Test bakery"), "{}", text(&r));
    assert_eq!(d.ask("banner").await, "1");
    // A reply that ends without Stop: the banner comes down and Oxide's tabs close; the
    // user's own tab (the popup) stays.
    bridge.release(s, true).await;
    tokio::time::sleep(Duration::from_millis(500)).await;
    assert_eq!(d.ask("banner").await, "0");
    let r = call(&bridge, s, "tabs_list", json!({})).await;
    let tabs = text(&r);
    assert!(
        tabs.contains("popup.html") && !tabs.contains("Test bakery") && !tabs.contains("/hours"),
        "{tabs}"
    );
    let r = call(&bridge, s, "read_page", json!({})).await;
    assert!(
        r.is_error && text(&r).contains("No tab is open"),
        "{}",
        text(&r)
    );
    bridge.release(s, true).await;

    // Unpairing in Oxide reaches the extension.
    let id = bridge.status().paired[0].id.clone();
    bridge.forget(&id).await;
    assert_eq!(d.ask("state").await, "unpaired");
    assert!(!bridge.connected());

    let _ = d.stdin.write_all(b"quit\n").await;
    let _ = tokio::time::timeout(Duration::from_secs(10), d.child.wait()).await;
}

/// A tiny "game" for `play` (Phase 39): a box that moves while D is held, and a summary of
/// what the page saw (trusted keys with their keyCode, how long D was held, the mouse).
const GAME: &str = r#"<!doctype html><html><head><title>Box game</title>
<style>html,body{margin:0;height:100%;overflow:hidden;background:#123}
canvas{display:block}#out{position:fixed;left:8px;top:8px;color:#fff;font:14px monospace}</style>
</head><body><canvas id="c"></canvas><pre id="out">waiting</pre><script>
const c = document.getElementById('c'), g = c.getContext('2d'), out = document.getElementById('out');
c.width = innerWidth; c.height = innerHeight;
let x = 20, dHeld = false, dDown = 0, dMs = 0, last = performance.now();
const seen = { d: '', space: '', down: '', moves: 0, up: '', typed: '', untrusted: 0 };
function show() {
  out.textContent = `D ${seen.d} held ${Math.round(dMs)} | SPACE ${seen.space} | DOWN ${seen.down} | MOVES ${seen.moves} | UP ${seen.up} | TYPED ${seen.typed} | UNTRUSTED ${seen.untrusted}`;
}
addEventListener('keydown', e => {
  if (!e.isTrusted) seen.untrusted++;
  if (e.code === 'KeyD' && !e.repeat) { dHeld = true; dDown = performance.now(); seen.d = e.keyCode + (e.isTrusted ? 'T' : 'U'); }
  if (e.code === 'Space') seen.space = e.keyCode + (e.isTrusted ? 'T' : 'U');
  show();
});
addEventListener('keyup', e => { if (e.code === 'KeyD') { dHeld = false; dMs = performance.now() - dDown; } show(); });
addEventListener('keypress', e => { if (e.key.length === 1 && e.key !== ' ') { seen.typed += e.key; show(); } });
c.addEventListener('mousedown', e => { seen.down = e.clientX + ',' + e.clientY + (e.isTrusted ? 'T' : 'U'); show(); });
c.addEventListener('mousemove', e => { if (e.buttons & 1) seen.moves++; });
c.addEventListener('mouseup', e => { seen.up = e.clientX + ',' + e.clientY; show(); });
function frame(now) {
  if (dHeld) x += (now - last) * 0.5;
  last = now;
  g.fillStyle = '#123'; g.fillRect(0, 0, c.width, c.height);
  g.fillStyle = '#fc3'; g.fillRect(x, 200, 60, 60);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
</script></body></html>"#;

/// A page whose box moves exactly 10 page pixels per animation frame (Phase 46g's recordings):
/// `boxX` is where it was drawn last.
const MOVER: &str = r#"<!doctype html><html><head><title>Mover</title>
<style>html,body{margin:0;height:100%;overflow:hidden;background:#123}canvas{display:block}</style>
</head><body><canvas id="c"></canvas><script>
const c = document.getElementById('c'), g = c.getContext('2d');
c.width = innerWidth; c.height = innerHeight;
var boxX = 0;
function frame() {
  boxX += 10;
  if (boxX > c.width - 40) boxX = 0;
  g.fillStyle = '#123'; g.fillRect(0, 0, c.width, c.height);
  g.fillStyle = '#fc3'; g.fillRect(boxX, 100, 40, 40);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
</script></body></html>"#;

/// Phase 47: a canvas filling the page under a fixed HUD bar at the bottom left (with an orb
/// inside it); presses on each are counted.
const OVERLAY: &str = r#"<!doctype html><html><head><title>Overlay</title>
<style>html,body{margin:0;height:100%;overflow:hidden;background:#123}canvas{display:block}
#hud{position:fixed;left:0;bottom:0;width:300px;height:150px;background:#c33}
#orb{width:100px;height:100px;margin:25px;border-radius:50%;background:#e66}</style>
</head><body><canvas id="game"></canvas><div id="hud"><div id="orb"></div></div><script>
const c = document.getElementById('game');
c.width = innerWidth; c.height = innerHeight;
var canvasClicks = 0, hudClicks = 0;
c.addEventListener('mousedown', () => canvasClicks++);
document.getElementById('hud').addEventListener('mousedown', () => hudClicks++);
</script></body></html>"#;

/// Phase 46h: a 20×20 box moving 1 page pixel per animation frame on the right, and a big
/// area on the left that flickers every frame. `boxPoint()` gives the box's middle.
const CLOSEUP: &str = r#"<!doctype html><html><head><title>Closeup</title>
<style>html,body{margin:0;height:100%;overflow:hidden;background:#123}canvas{display:block}</style>
</head><body><canvas id="c"></canvas><script>
const c = document.getElementById('c'), g = c.getContext('2d');
c.width = innerWidth; c.height = innerHeight;
var boxX = Math.round(innerWidth * 0.7), tick = 0;
function boxPoint() { return { x: boxX + 10, y: 210 }; }
function frame() {
  boxX += 1; tick++;
  g.fillStyle = '#123'; g.fillRect(0, 0, c.width, c.height);
  const v = (tick * 97) % 255;
  g.fillStyle = 'rgb(' + v + ',' + (255 - v) + ',' + ((v * 3) % 255) + ')';
  g.fillRect(0, 0, Math.round(c.width * 0.45), c.height);
  g.fillStyle = '#fc3'; g.fillRect(boxX, 200, 20, 20);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
</script></body></html>"#;

/// The box game served on 127.0.0.1, and a Chrome with the extension paired to a bridge.
async fn game_session() -> (Bridge, Driver, String, tempfile::TempDir) {
    let root = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../..");
    let ext = root.join("extension/dist");
    assert!(
        ext.join("manifest.json").exists(),
        "build the extension first (npm run extension)"
    );
    let chrome = std::env::var("OXIDE_TEST_CHROME").unwrap_or_else(|_| "google-chrome".into());
    let python = std::env::var("OXIDE_TEST_PYTHON").unwrap_or_else(|_| "python3".into());

    // Serve the game.
    let l = TcpListener::bind(("127.0.0.1", 0)).await.expect("binds");
    let site = l.local_addr().expect("addr").port();
    tokio::spawn(async move {
        loop {
            let Ok((mut s, _)) = l.accept().await else {
                continue;
            };
            tokio::spawn(async move {
                let mut buf = vec![0u8; 8192];
                let n = s.read(&mut buf).await.unwrap_or(0);
                let req = String::from_utf8_lossy(&buf[..n]).into_owned();
                let page = if req.starts_with("GET /mover") {
                    MOVER
                } else if req.starts_with("GET /closeup") {
                    CLOSEUP
                } else if req.starts_with("GET /overlay") {
                    OVERLAY
                } else {
                    GAME
                };
                let resp = format!(
                    "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\n\
                     Content-Length: {}\r\nConnection: close\r\n\r\n{page}",
                    page.len()
                );
                let _ = s.write_all(resp.as_bytes()).await;
            });
        }
    });
    let origin = format!("http://127.0.0.1:{site}");

    let dir = tempfile::tempdir().expect("tempdir");
    let bridge = Bridge::open(
        dir.path().join("chrome.json"),
        Arc::new(MemorySecrets::default()),
        Arc::new(Stops::default()),
    )
    .await;
    let port = {
        let l = TcpListener::bind(("127.0.0.1", 0)).await.expect("binds");
        l.local_addr().expect("addr").port()
    };
    bridge
        .configure(&ChromeSettings {
            port,
            close_tabs: true,
            ..Default::default()
        })
        .await;
    let code = bridge.start_pairing().code;
    let mut child = Command::new(python)
        .arg(root.join("extension/tests/drive_chrome.py"))
        .args([
            chrome.as_str(),
            &ext.to_string_lossy(),
            &port.to_string(),
            &code,
            &origin,
        ])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .kill_on_drop(true)
        .spawn()
        .expect("starts the driver");
    let stdin = child.stdin.take().expect("stdin");
    let out = BufReader::new(child.stdout.take().expect("stdout")).lines();
    let mut d = Driver { child, stdin, out };
    let ready = d.line().await;
    assert!(ready.starts_with("READY"), "{ready}");
    assert!(bridge.wait_connected(Duration::from_secs(5)).await);

    (bridge, d, origin, dir)
}

#[tokio::test]
#[ignore = "needs Chrome, Python Playwright and the built extension"]
async fn play_sends_real_held_keys_and_mouse_and_takes_frames() {
    let (bridge, mut d, origin, _dir) = game_session().await;

    let s = "chat-play";
    // Not on a page that isn't local.
    let r = call(&bridge, s, "tabs_create", json!({})).await;
    assert!(!r.is_error);
    let r = call(&bridge, s, "play", json!({"steps": [{"wait": 10}]})).await;
    assert!(
        r.is_error && text(&r).contains("only works on local pages"),
        "{}",
        text(&r)
    );

    let r = call(&bridge, s, "navigate", json!({"url": format!("{origin}/")})).await;
    assert!(!r.is_error && text(&r).contains("waiting"), "{}", text(&r));

    // Bad steps are refused with their number.
    let r = call(
        &bridge,
        s,
        "play",
        json!({"steps": [{"wait": 10}, {"down": "Nope"}]}),
    )
    .await;
    assert!(r.is_error && text(&r).contains("Step 2"), "{}", text(&r));

    let r = call(
        &bridge,
        s,
        "play",
        json!({
            "steps": [
                {"down": "KeyD"}, {"wait": 300}, {"up": "KeyD"},
                {"press": "Space", "ms": 60},
                {"drag": [100, 300, 200, 340], "ms": 200},
                {"type": "Hi"}
            ],
            "frames": {"max": 6},
            "watch": ["Math.round(x)", "nope.y"]
        }),
    )
    .await;
    let t = text(&r);
    assert!(!r.is_error, "{t}");
    assert!(
        t.contains("Played 6 steps") && t.contains("Timeline:"),
        "{t}"
    );
    assert!(t.contains("2: nope.y\n     failed: ReferenceError"), "{t}");
    assert!(t.contains("Console during the run: no errors"), "{t}");
    let images: Vec<usize> = r
        .content
        .iter()
        .filter_map(|c| match c {
            McpContent::Image { data, mime_type } if mime_type == "image/jpeg" => Some(data.len()),
            _ => None,
        })
        .collect();
    assert_eq!(
        images.len(),
        2,
        "a contact sheet and the last frame: {images:?}"
    );
    // OXIDE_TEST_DUMP=<folder> saves the pictures, to look at them.
    if let Ok(dump) = std::env::var("OXIDE_TEST_DUMP") {
        use base64::Engine as _;
        for (i, c) in r.content.iter().enumerate() {
            if let McpContent::Image { data, .. } = c {
                let bytes = base64::engine::general_purpose::STANDARD
                    .decode(data)
                    .expect("base64");
                std::fs::write(format!("{dump}/play-{i}.jpg"), bytes).expect("writes");
            }
        }
    }
    assert!(images.iter().all(|n| *n > 1_000), "{images:?}");

    // The watched x grew while D was held (started at 20, ended past 100).
    let line = t
        .lines()
        .find(|l| l.trim_start().starts_with("start "))
        .expect("number summary");
    assert!(line.contains("start 20"), "{t}");
    let max: f64 = line
        .split("max ")
        .nth(1)
        .and_then(|v| v.split_whitespace().next())
        .and_then(|v| v.parse().ok())
        .expect("max");
    assert!(max > 100.0, "the box moved: {line}");

    // What the page saw: trusted keys with keyCodes, D held about 300 ms, the drag, typing.
    let r = call(&bridge, s, "read_page", json!({})).await;
    let page = text(&r);
    assert!(page.contains("D 68T held"), "{page}");
    let held: u64 = page
        .split("held ")
        .nth(1)
        .and_then(|v| v.split_whitespace().next())
        .and_then(|v| v.parse().ok())
        .expect("held ms");
    assert!((250..700).contains(&held), "D held {held} ms: {page}");
    assert!(page.contains("SPACE 32T"), "{page}");
    assert!(page.contains("DOWN 100,300T"), "{page}");
    assert!(page.contains("UP 200,340"), "{page}");
    assert!(!page.contains("MOVES 0 "), "{page}");
    // Holding D typed a "d" too, as a real keyboard does.
    assert!(page.contains("TYPED dHi"), "{page}");
    assert!(page.contains("UNTRUSTED 0"), "{page}");

    // The debugger was let go: a second call attaches again.
    let r = call(
        &bridge,
        s,
        "play",
        json!({"steps": [{"press": "d", "ms": 50}], "frames": {"max": 1}}),
    )
    .await;
    assert!(!r.is_error, "{}", text(&r));

    bridge.release(s, true).await;
    let _ = d.stdin.write_all(b"quit\n").await;
    let _ = tokio::time::timeout(Duration::from_secs(10), d.child.wait()).await;
}

#[tokio::test]
#[ignore = "needs Chrome, Python Playwright and the built extension"]
async fn play_runs_eval_waits_until_and_summarizes_watch() {
    let (bridge, mut d, origin, _dir) = game_session().await;
    let s = "chat-play-2";
    let r = call(&bridge, s, "navigate", json!({"url": format!("{origin}/")})).await;
    assert!(!r.is_error, "{}", text(&r));

    // Watch and until only read; a change is refused before anything runs.
    let r = call(
        &bridge,
        s,
        "play",
        json!({"steps": [{"wait": 10}], "watch": ["x = 5"]}),
    )
    .await;
    assert!(r.is_error && text(&r).contains("eval"), "{}", text(&r));
    let r = call(
        &bridge,
        s,
        "play",
        json!({"steps": [{"until": "player.setPosition(1)"}]}),
    )
    .await;
    assert!(r.is_error && text(&r).contains("Step 1"), "{}", text(&r));
    // Comparisons and arrow functions are fine.
    let r = call(
        &bridge,
        s,
        "play",
        json!({"steps": [{"wait": 50}], "frames": {"max": 0},
               "watch": ["x === 20 && [1].map(v => v >= 1)[0]", "'a=b'"]}),
    )
    .await;
    assert!(!r.is_error, "{}", text(&r));

    // Steps as JSON text run; broken JSON text says why.
    let r = call(
        &bridge,
        s,
        "play",
        json!({"steps": "[{\"wait\": 20}]", "frames": {"max": 0}}),
    )
    .await;
    assert!(
        !r.is_error && text(&r).contains("Played 1 step"),
        "{}",
        text(&r)
    );
    let r = call(&bridge, s, "play", json!({"steps": "[{\"wait: 20}]"})).await;
    assert!(
        r.is_error && text(&r).contains("must be JSON"),
        "{}",
        text(&r)
    );

    // eval sets up, down → until → up moves until a position, numbers only.
    let r = call(
        &bridge,
        s,
        "play",
        json!({
            "steps": [
                {"eval": "x = 20; 'reset'"},
                {"down": "KeyD"},
                {"until": "x > 300", "timeout": 3000},
                {"up": "KeyD"},
                {"wait": 300}
            ],
            "frames": {"max": 0},
            "watch": ["Math.round(x)", "x > 300"]
        }),
    )
    .await;
    let t = text(&r);
    assert!(!r.is_error, "{t}");
    assert!(t.contains("eval x = 20; 'reset' → reset"), "{t}");
    assert!(t.contains("x > 300 (up to 3000 ms) → met after"), "{t}");
    assert!(t.contains("Frames: none"), "{t}");
    assert!(
        !r.content
            .iter()
            .any(|c| matches!(c, McpContent::Image { .. })),
        "no pictures with frames.max 0"
    );
    assert!(t.contains("every 100 ms"), "{t}");
    let readings: usize = t
        .split("Watched (")
        .nth(1)
        .and_then(|v| v.split_whitespace().next())
        .and_then(|v| v.parse().ok())
        .expect("readings");
    assert!(readings >= 8, "{t}");
    // The numbers line: started at 20, stopped a little past 300 (one frame of movement).
    let line = t
        .lines()
        .find(|l| l.trim_start().starts_with("start "))
        .expect("number summary");
    assert!(line.contains("start 20"), "{line}");
    let end: f64 = line
        .split("end ")
        .nth(1)
        .and_then(|v| v.split(',').next())
        .and_then(|v| v.parse().ok())
        .expect("end");
    assert!((300.0..420.0).contains(&end), "stopped near 300: {line}");
    assert!(t.contains("changes: 0.00s false"), "{t}");

    // An until that times out with stop ends the run; the rest doesn't run.
    let r = call(
        &bridge,
        s,
        "play",
        json!({
            "steps": [
                {"until": "x < 0", "timeout": 300, "stop": true},
                {"eval": "x = 999"}
            ],
            "frames": {"max": 1},
            "watch": ["Math.round(x)"]
        }),
    )
    .await;
    let t = text(&r);
    assert!(!r.is_error, "{t}");
    assert!(
        t.contains("TIMED OUT") && t.contains("1 later step didn't run"),
        "{t}"
    );
    assert!(!t.contains("999"), "{t}");
    assert_eq!(
        r.content
            .iter()
            .filter(|c| matches!(c, McpContent::Image { .. }))
            .count(),
        2,
        "one frame: the sheet and the last frame"
    );

    // A teleport in the middle of a run is named as a sudden change, and watch without frames
    // takes 4 frames (Phase 41).
    let r = call(
        &bridge,
        s,
        "play",
        json!({
            "steps": [{"wait": 300}, {"eval": "x = 900.5"}, {"wait": 300}],
            "watch": ["x"]
        }),
    )
    .await;
    let t = text(&r);
    assert!(!r.is_error, "{t}");
    assert!(
        t.contains("sudden change at") && t.contains("→ 900.500)"),
        "{t}"
    );
    assert!(t.contains("Frames: 4 "), "{t}");

    // Phase 42: setup evals run before the readings, so a watch on what they create reads from
    // the first reading; and every result ends with the reminder.
    let r = call(
        &bridge,
        s,
        "play",
        json!({
            "steps": [{"eval": "window.__t = 5; 'made'"}, {"wait": 200}],
            "frames": {"max": 0},
            "watch": ["window.__t.toFixed(1)"]
        }),
    )
    .await;
    let t = text(&r);
    assert!(!r.is_error, "{t}");
    assert!(
        t.contains("setup eval window.__t = 5; 'made' → made"),
        "{t}"
    );
    assert!(!t.contains("failed") && t.contains("start 5, end 5"), "{t}");
    assert!(
        t.trim_end()
            .ends_with("list everything else under Not tested."),
        "{t}"
    );

    // Each eval step has its own names: const m twice (and again in the next run), and a const x
    // that leaves the page's own x alone.
    for _ in 0..2 {
        let r = call(
            &bridge,
            s,
            "play",
            json!({
                "steps": [
                    {"eval": "const m = 3; m * 2"},
                    {"eval": "const m = 4; m * 2"},
                    {"wait": 50},
                    {"eval": "const x = 1; x"},
                    {"wait": 100}
                ],
                "frames": {"max": 0},
                "watch": ["Math.round(x)"]
            }),
        )
        .await;
        let t = text(&r);
        assert!(!r.is_error, "{t}");
        assert!(t.contains("const m = 3; m * 2 → 6"), "{t}");
        assert!(t.contains("const m = 4; m * 2 → 8"), "{t}");
        assert!(t.contains("const x = 1; x → 1"), "{t}");
        assert!(
            t.contains("start 901, end 901"),
            "the page's x is still 900.5: {t}"
        );
    }

    // Phase 46: an eval step's result comes back whole (the keys of a 40-key object), setup and
    // timed alike; a plain string has no JSON quotes.
    let r = call(
        &bridge,
        s,
        "play",
        json!({
            "steps": [
                {"eval": "window.__o = {}; for (let i = 0; i < 40; i++) window.__o['container_key_' + i] = i; Object.keys(window.__o)"},
                {"wait": 50},
                {"eval": "Object.keys(window.__o).join(',')"}
            ],
            "frames": {"max": 0}
        }),
    )
    .await;
    let t = text(&r);
    assert!(!r.is_error, "{t}");
    let keys: Vec<String> = (0..40).map(|i| format!("\"container_key_{i}\"")).collect();
    assert!(
        t.contains(&format!("→ [{}]", keys.join(","))),
        "all 40 keys in the setup line: {t}"
    );
    let plain: Vec<String> = (0..40).map(|i| format!("container_key_{i}")).collect();
    assert!(
        t.contains(&format!("→ {}", plain.join(","))),
        "all 40 keys, unquoted, in the timed line: {t}"
    );
    assert!(!t.contains("more characters"), "{t}");

    // Phase 46b: a run of only eval steps takes no frames by default, multi-line code shows on
    // one line, and a `var` that clashes with the page's own `let x` gets a hint.
    let r = call(
        &bridge,
        s,
        "play",
        json!({"steps": [{"eval": "var x = 5;\nx"}]}),
    )
    .await;
    let t = text(&r);
    assert!(!r.is_error, "{t}");
    assert!(t.contains("eval var x = 5; x →"), "one line: {t}");
    assert!(t.contains("the page itself already declares x"), "{t}");
    assert!(t.contains("Frames: none"), "{t}");
    assert!(
        !r.content
            .iter()
            .any(|c| matches!(c, McpContent::Image { .. })),
        "no pictures for an eval-only run"
    );

    // Phase 46b: a click holds the button about 80 ms, like a real one.
    let r = call(
        &bridge,
        s,
        "play",
        json!({
            "steps": [
                {"eval": "window.__clk = []; for (const t of ['pointerdown', 'pointerup']) addEventListener(t, e => window.__clk.push(e.timeStamp), true); 'listening'"},
                {"click": [20, 20]},
                {"eval": "'held=' + Math.round(window.__clk[1] - window.__clk[0]) + ';n=' + window.__clk.length"}
            ],
            "frames": {"max": 0}
        }),
    )
    .await;
    let t = text(&r);
    assert!(!r.is_error, "{t}");
    let held: u32 = t
        .rsplit("held=")
        .next()
        .and_then(|v| v.split(';').next())
        .and_then(|v| v.trim().parse().ok())
        .expect("the hold time");
    assert!((70..400).contains(&held), "held {held} ms: {t}");
    assert!(t.contains(";n=2"), "{t}");

    // Phase 46c: a click at an expression's point (page pixels) lands there, whatever the
    // screen's scale; a point off the page is skipped with why; the header gives both scales.
    let r = call(
        &bridge,
        s,
        "play",
        json!({
            "steps": [
                {"eval": "window.__at = []; addEventListener('pointerdown', e => window.__at.push([e.clientX, e.clientY]), true); 'ok'"},
                {"click": "(r => [r.left + 30, r.top + 20])(document.getElementById('c').getBoundingClientRect())"},
                {"click": "[99999, 5]"},
                {"eval": "(r => JSON.stringify({got: window.__at, want: [r.left + 30, r.top + 20]}))(document.getElementById('c').getBoundingClientRect())"}
            ],
            "frames": {"max": 0}
        }),
    )
    .await;
    let t = text(&r);
    assert!(!r.is_error, "{t}");
    assert!(t.contains("page pixels ×"), "{t}");
    assert!(
        t.contains("skipped: the point (99999, 5) is outside the visible page"),
        "{t}"
    );
    let json_part = t
        .rsplit("→ ")
        .next()
        .and_then(|v| v.lines().next())
        .expect("the last eval");
    let v: Value = serde_json::from_str(json_part).expect("json");
    assert_eq!(
        v["got"].as_array().map(Vec::len),
        Some(1),
        "one click landed: {t}"
    );
    for k in 0..2 {
        let got = v["got"][0][k].as_f64().expect("got");
        let want = v["want"][k].as_f64().expect("want");
        assert!((got - want).abs() <= 1.0, "{got} vs {want}: {t}");
    }

    // Phase 46e: a click at a CSS selector lands in the element's middle and names it; an
    // expression with its own local names isn't refused; a name of a page value still works;
    // a selector that matches nothing (and isn't JavaScript) is skipped with why.
    let r = call(
        &bridge,
        s,
        "play",
        json!({
            "steps": [
                {"eval": "window.__at2 = []; addEventListener('pointerdown', e => window.__at2.push([e.clientX, e.clientY]), true); window.__p = [15, 15]; 'ok'"},
                {"click": "#c"},
                {"click": "(() => { const r = document.getElementById('c').getBoundingClientRect(); return [r.left + 5, r.top + 5]; })()"},
                {"click": "window.__p"},
                {"click": "#nothing-here"},
                {"eval": "(r => JSON.stringify({got: window.__at2, mid: [r.left + r.width / 2, r.top + r.height / 2], corner: [r.left + 5, r.top + 5]}))(document.getElementById('c').getBoundingClientRect())"}
            ],
            "frames": {"max": 0}
        }),
    )
    .await;
    let t = text(&r);
    assert!(!r.is_error, "{t}");
    assert!(t.contains("(canvas#c)"), "{t}");
    assert!(
        t.contains("skipped: no element matches it as a CSS selector"),
        "{t}"
    );
    let json_part = t
        .rsplit("→ ")
        .next()
        .and_then(|v| v.lines().next())
        .expect("the last eval");
    let v: Value = serde_json::from_str(json_part).expect("json");
    assert_eq!(
        v["got"].as_array().map(Vec::len),
        Some(3),
        "three clicks landed: {t}"
    );
    for (i, want) in [(0, "mid"), (1, "corner")] {
        for k in 0..2 {
            let got = v["got"][i][k].as_f64().expect("got");
            let w = v[want][k].as_f64().expect("want");
            assert!((got - w).abs() <= 1.0, "{want}: {got} vs {w}: {t}");
        }
    }
    assert_eq!(v["got"][2], json!([15, 15]), "{t}");

    // Phase 46f: close-up frames around a 40×40 element come back as squares of the clip's
    // size (at the device's scale), centred on it; when the selector finds nothing, the frame
    // is the full viewport and the timeline says why, once.
    let r = call(
        &bridge,
        s,
        "play",
        json!({
            "steps": [
                {"eval": "const b = document.createElement('div'); b.id = 'box'; b.style.cssText = 'position:fixed;left:300px;top:120px;width:40px;height:40px;background:#f00;z-index:9'; document.body.appendChild(b); 'box'"},
                {"wait": 300}
            ],
            "frames": {"around": "#box", "size": 120, "max": 2}
        }),
    )
    .await;
    let t = text(&r);
    assert!(!r.is_error, "{t}");
    assert!(
        t.contains("close-up frames around “#box” (120×120 page pixels)"),
        "{t}"
    );
    assert!(!t.contains("full viewport"), "{t}");
    let dpr: f64 = t
        .split(" page pixels × ")
        .nth(1)
        .and_then(|v| v.split_whitespace().next())
        .and_then(|v| v.parse().ok())
        .expect("the device scale");
    let side = (120.0 * dpr).round() as u32;
    let last = last_image(&r);
    assert_eq!((last.width(), last.height()), (side, side), "{t}");
    let red = |x: u32, y: u32| {
        let p = last.get_pixel(x, y).0;
        p[0] > 180 && p[1] < 90 && p[2] < 90
    };
    assert!(red(side / 2, side / 2), "the box is in the middle");
    assert!(!red(3, 3) && !red(side - 4, side - 4), "and only there");
    // A box 40 wide in 120 reaches a third of the way out on each side, not more.
    assert!(red(side / 2 - side / 7, side / 2) && !red(side / 2 - side / 4, side / 2));

    let r = call(
        &bridge,
        s,
        "play",
        json!({
            "steps": [{"wait": 300}],
            "frames": {"around": "#nothing-here", "size": 120, "max": 3}
        }),
    )
    .await;
    let t = text(&r);
    assert!(!r.is_error, "{t}");
    assert_eq!(
        t.matches("full viewport instead of a close-up: no element matches")
            .count(),
        1,
        "{t}"
    );
    assert!(t.contains("3 of them the full viewport"), "{t}");
    assert!(last_image(&r).width() > side, "{t}");

    // An expression that fails until a later step creates its value is read again, and the
    // summary says when it failed.
    let r = call(
        &bridge,
        s,
        "play",
        json!({
            "steps": [{"wait": 250}, {"eval": "window.__late = 2"}, {"wait": 300}],
            "frames": {"max": 0},
            "watch": ["window.__late.toFixed(1)"]
        }),
    )
    .await;
    let t = text(&r);
    assert!(!r.is_error, "{t}");
    assert!(
        t.contains("failed in ") && t.contains("the readings that worked:"),
        "{t}"
    );
    assert!(t.contains("end 2"), "{t}");

    bridge.release(s, true).await;
    let _ = d.stdin.write_all(b"quit\n").await;
    let _ = tokio::time::timeout(Duration::from_secs(10), d.child.wait()).await;
}

/// A recorded `play` (Phase 46g): the frames that came over the feed, and the closing facts.
async fn record(
    bridge: &Bridge,
    session: &str,
    id: &str,
    mut args: Value,
) -> (McpToolResult, Vec<Value>, Value) {
    let mut feed = bridge.recording_feed(id);
    args["record"]["id"] = json!(id);
    let r = bridge
        .call_within(session, "play", args, oxide_bridge::RECORD_CALL_TIMEOUT)
        .await
        .expect("answer");
    feed.close();
    let mut frames = Vec::new();
    let mut done = Value::Null;
    while let Some(m) = feed.next().await {
        if let Some(fs) = m["frames"].as_array() {
            frames.extend(fs.iter().cloned());
        }
        if !m["done"].is_null() {
            done = m["done"].clone();
        }
    }
    (r, frames, done)
}

/// Where the yellow box's left edge is in a recorded frame (row 120 in page pixels).
fn box_left(frame: &Value, scale: f64) -> Option<u32> {
    use base64::Engine as _;
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(frame["data"].as_str().expect("data"))
        .expect("base64");
    let img = image::load_from_memory(&bytes).expect("jpeg").to_rgb8();
    let y = (120.0 * scale).round() as u32;
    (0..img.width()).find(|&x| {
        let p = img.get_pixel(x, y).0;
        p[0] > 200 && p[1] > 150 && p[2] < 120
    })
}

#[tokio::test]
#[ignore = "needs Chrome, Python Playwright and the built extension"]
async fn play_records_with_the_stepped_and_the_live_clock() {
    let (bridge, mut d, origin, _dir) = game_session().await;
    let s = "chat-record";
    let r = call(
        &bridge,
        s,
        "tabs_create",
        json!({"url": format!("{origin}/mover")}),
    )
    .await;
    assert!(!r.is_error, "{}", text(&r));
    tokio::time::sleep(Duration::from_millis(300)).await;

    // Stepped at 30 fps for 1 s: a frame each 33.3 ms of game time, and each frame's watched
    // boxX is where the box is in its picture.
    let (r, frames, done) = record(
        &bridge,
        s,
        "rec-stepped",
        // hold: false, so the real clock comes back at the end (Phase 47 holds it by default).
        json!({"steps": [{"wait": 1000}], "watch": ["boxX"], "record": {"fps": 30}, "hold": false}),
    )
    .await;
    let t = text(&r);
    assert!(!r.is_error, "{t}");
    assert!(t.contains("Recorded with the stepped clock"), "{t}");
    assert!(t.contains("Watched at every recorded frame"), "{t}");
    assert_eq!(r.content.len(), 1, "no pictures by default");
    assert_eq!(done["clock"], json!("stepped"), "{done}");
    assert_eq!(frames.len(), 31, "0 to 1000 ms every 33.3 ms: {done}");
    assert_eq!(done["frames"], json!(31));
    let times: Vec<u64> = frames.iter().map(|f| f["t"].as_u64().expect("t")).collect();
    assert_eq!(times[0], 0);
    assert_eq!(*times.last().expect("last"), 1000);
    assert!(
        times.windows(2).all(|w| (33..=34).contains(&(w[1] - w[0]))),
        "{times:?}"
    );
    let scale = {
        use base64::Engine as _;
        let b = base64::engine::general_purpose::STANDARD
            .decode(frames[0]["data"].as_str().expect("data"))
            .expect("b64");
        let w = image::load_from_memory(&b).expect("jpeg").width();
        f64::from(w) / done["page"]["w"].as_f64().expect("page width")
    };
    let mut xs = Vec::new();
    for f in &frames {
        let watched = f["values"][0]["v"].as_f64().expect("boxX");
        let seen = f64::from(box_left(f, scale).expect("the box is in the picture"));
        assert!(
            (seen - watched * scale).abs() <= 2.0,
            "frame {}: boxX {watched}, box drawn at {seen} (scale {scale})",
            f["n"]
        );
        xs.push(watched);
    }
    // One animation frame per recorded frame: 10 pixels each.
    assert!(
        xs.windows(2)
            .skip(1)
            .all(|w| w[1] - w[0] == 10.0 || w[1] < w[0]),
        "{xs:?}"
    );

    // Afterwards the page runs on the real clock again, from where game time stopped.
    let r = call(
        &bridge,
        s,
        "play",
        json!({"steps": [{"eval": "var before = boxX; String(window.__oxClock === undefined)"},
                         {"wait": 500},
                         {"eval": "String(boxX - before)"}],
               "frames": {"max": 0}}),
    )
    .await;
    let t = text(&r);
    assert!(t.contains("→ true"), "{t}");
    let moved: f64 = t
        .lines()
        .rev()
        .find_map(|l| l.split("→ ").nth(1).and_then(|v| v.trim().parse().ok()))
        .expect("moved");
    assert!(moved.abs() > 50.0, "the game runs again: {t}");

    // Live: frames from the screencast, times increasing.
    let (r, frames, done) = record(
        &bridge,
        s,
        "rec-live",
        json!({"steps": [{"wait": 800}], "watch": ["boxX"],
               "record": {"fps": 20, "clock": "live"}}),
    )
    .await;
    let t = text(&r);
    assert!(!r.is_error, "{t}");
    assert!(t.contains("Recorded with the live clock"), "{t}");
    assert_eq!(done["clock"], json!("live"));
    assert!(frames.len() >= 4, "{} frames: {done}", frames.len());
    let times: Vec<u64> = frames.iter().map(|f| f["t"].as_u64().expect("t")).collect();
    assert!(times.windows(2).all(|w| w[1] > w[0]), "{times:?}");
    assert!(frames.iter().all(|f| f["values"][0]["v"].is_number()));

    bridge.release(s, true).await;
    let _ = d.stdin.write_all(b"quit\n").await;
    let _ = tokio::time::timeout(Duration::from_secs(10), d.child.wait()).await;
}

#[tokio::test]
#[ignore = "needs Chrome, Python Playwright and the built extension"]
async fn play_records_sharp_closeups_around_a_moving_point() {
    use base64::Engine as _;
    let (bridge, mut d, origin, dir) = game_session().await;
    let s = "chat-closeup";
    let r = call(
        &bridge,
        s,
        "tabs_create",
        json!({"url": format!("{origin}/closeup")}),
    )
    .await;
    assert!(!r.is_error, "{}", text(&r));
    tokio::time::sleep(Duration::from_millis(300)).await;

    // Stepped at 30 fps for 0.5 s, close-ups around the box.
    let (r, frames, done) = record(
        &bridge,
        s,
        "rec-closeup",
        json!({"steps": [{"wait": 500}], "watch": ["boxX"],
               "record": {"fps": 30, "around": "boxPoint()"}}),
    )
    .await;
    let t = text(&r);
    assert!(!r.is_error, "{t}");
    assert!(t.contains("Close-ups around “boxPoint()”: 16 of 16"), "{t}");
    assert_eq!(frames.len(), 16, "0 to 500 ms every 33.3 ms: {done}");
    assert_eq!(done["around"], json!("boxPoint()"));
    let dpr = done["dpr"].as_f64().expect("dpr");
    let side = (320.0 * dpr).round() as u32;
    let mut writer_frames = Vec::new();
    for f in &frames {
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(f["data"].as_str().expect("data"))
            .expect("base64");
        let img = image::load_from_memory(&bytes).expect("jpeg").to_rgb8();
        // A square of size × dpr device pixels...
        assert_eq!(img.dimensions(), (side, side), "frame {}", f["n"]);
        // ...whose stored point is the box...
        let x = f["values"][0]["v"].as_f64().expect("boxX");
        let at = f["at"].as_array().expect("a point");
        assert!(
            (at[0].as_f64().expect("x") - (x + 10.0)).abs() < 0.01,
            "frame {}: {at:?} vs boxX {x}",
            f["n"]
        );
        assert_eq!(at[1].as_f64(), Some(210.0));
        let clip = &f["clip"];
        assert_eq!(clip["width"].as_f64(), Some(320.0), "{clip}");
        // ...with the box in the middle.
        let mid = side / 2;
        let p = img.get_pixel(mid, mid).0;
        assert!(
            p[0] > 200 && p[1] > 150 && p[2] < 120,
            "frame {}: {p:?} at the middle",
            f["n"]
        );
        writer_frames.push((f.clone(), bytes));
    }

    // Saved as Oxide saves it: busiest moments look near the point, not at the flicker.
    let recs = oxide_agent::recordings::Recordings::new(dir.path().join("recordings"));
    let mut w = recs.writer(s, "rec-closeup").await.expect("writer");
    w.set_view(
        serde_json::from_value(done["page"].clone()).expect("page"),
        dpr,
    );
    w.set_closeup(vec!["boxX".into()], Some("boxPoint()".into()), 320.0);
    for (f, bytes) in writer_frames {
        w.add(oxide_agent::recordings::FrameIn {
            n: u32::try_from(f["n"].as_u64().expect("n")).expect("small"),
            t: u32::try_from(f["t"].as_u64().expect("t")).expect("small"),
            bytes,
            values: serde_json::from_value(f["values"].clone()).expect("values"),
            point: serde_json::from_value(f["at"].clone()).ok(),
            clip: serde_json::from_value(f["clip"].clone()).ok(),
        })
        .await
        .expect("saves");
    }
    let done: oxide_agent::recordings::Done = serde_json::from_value(done).expect("done");
    let index = w.finish(Some(done), Vec::new()).await.expect("index");
    let summary = oxide_agent::recordings::play_summary(&index);
    eprintln!("{summary}");
    assert!(
        summary.contains("frames are close-ups of 320×320 page pixels around “boxPoint()”"),
        "{summary}"
    );
    assert!(summary.contains("motion near “boxPoint()”"), "{summary}");
    assert!(!summary.contains("the picture changes most"), "{summary}");

    bridge.release(s, true).await;
    let _ = d.stdin.write_all(b"quit\n").await;
    let _ = tokio::time::timeout(Duration::from_secs(10), d.child.wait()).await;
}

/// The number an eval step's timeline line ends with ("eval boxX - window.__end → 180").
fn eval_number(t: &str, code: &str) -> f64 {
    let line = t
        .lines()
        .find(|l| l.contains(&format!("eval {code} → ")))
        .unwrap_or_else(|| panic!("no eval line for {code}: {t}"));
    line.rsplit("→ ")
        .next()
        .and_then(|n| n.trim().parse().ok())
        .unwrap_or_else(|| panic!("no number: {line}"))
}

/// Phase 47: a call ends with the page's clock held; 3 s later nothing has moved, the next call
/// reads the same position before it releases the clock, and the box moves again after.
#[tokio::test]
#[ignore = "needs Chrome, Python Playwright and the built extension"]
async fn play_holds_the_clock_between_calls() {
    let (bridge, mut d, origin, _dir) = game_session().await;
    let s = "chat-hold";
    let r = call(
        &bridge,
        s,
        "tabs_create",
        json!({"url": format!("{origin}/mover")}),
    )
    .await;
    assert!(!r.is_error, "{}", text(&r));
    tokio::time::sleep(Duration::from_millis(300)).await;

    let r = call(
        &bridge,
        s,
        "play",
        json!({"steps": [{"wait": 200}], "watch": ["boxX"], "frames": {"max": 0}}),
    )
    .await;
    let t = text(&r);
    assert!(!r.is_error, "{t}");
    assert!(t.contains("The page's clock is held at game time"), "{t}");
    // The last reading is taken once the clock is held: it is the held position.
    let end: f64 = t
        .split(", end ")
        .nth(1)
        .and_then(|r| r.split(',').next())
        .and_then(|v| v.trim().parse().ok())
        .unwrap_or_else(|| panic!("an end value: {t}"));

    // The model thinks for 3 s.
    tokio::time::sleep(Duration::from_secs(3)).await;
    let r = call(
        &bridge,
        s,
        "play",
        json!({"steps": [
            {"eval": format!("window.__end = {end}; boxX - window.__end")},
            {"wait": 300},
            {"eval": "Math.abs(boxX - window.__end) > 0 ? 1 : 0"}
        ], "frames": {"max": 0}, "hold": false}),
    )
    .await;
    let t = text(&r);
    assert!(!r.is_error, "{t}");
    // Read during setup, still held: exactly where the last call left it.
    assert_eq!(
        eval_number(&t, &format!("window.__end = {end}; boxX - window.__end")),
        0.0,
        "{t}"
    );
    assert!(t.contains("The page's clock was held for 3."), "{t}");
    // Released after setup: the box moves again.
    assert_eq!(
        eval_number(&t, "Math.abs(boxX - window.__end) > 0 ? 1 : 0"),
        1.0,
        "{t}"
    );
    assert!(!t.contains("is held at game time"), "hold: false: {t}");
    bridge.release(s, true).await;
    let _ = d.stdin.write_all(b"quit\n").await;
    let _ = tokio::time::timeout(Duration::from_secs(10), d.child.wait()).await;
}

/// Phase 47: with click_on, a click on the HUD over the canvas is skipped and the HUD named;
/// a click on open canvas goes through; the timeline names where each landed.
#[tokio::test]
#[ignore = "needs Chrome, Python Playwright and the built extension"]
async fn play_skips_clicks_that_miss_click_on_and_names_where_they_land() {
    let (bridge, mut d, origin, _dir) = game_session().await;
    let s = "chat-overlay";
    let r = call(
        &bridge,
        s,
        "tabs_create",
        json!({"url": format!("{origin}/overlay")}),
    )
    .await;
    assert!(!r.is_error, "{}", text(&r));
    tokio::time::sleep(Duration::from_millis(300)).await;
    let r = call(
        &bridge,
        s,
        "play",
        json!({"steps": [
            {"click": "[75, innerHeight - 75]"},
            {"click": "[innerWidth - 100, 100]"},
            {"eval": "canvasClicks * 10 + hudClicks"}
        ], "click_on": "canvas", "frames": {"max": 0}, "hold": false}),
    )
    .await;
    let t = text(&r);
    assert!(!r.is_error, "{t}");
    assert!(
        t.contains("skipped: the point is on #orb (inside #hud), not canvas"),
        "{t}"
    );
    assert!(t.contains("on #game"), "{t}");
    // One press on the canvas, none on the HUD.
    assert_eq!(
        eval_number(&t, "canvasClicks * 10 + hudClicks"),
        10.0,
        "{t}"
    );
    bridge.release(s, true).await;
    let _ = d.stdin.write_all(b"quit\n").await;
    let _ = tokio::time::timeout(Duration::from_secs(10), d.child.wait()).await;
}
