//! Local previews (Phase 38): a small static web server inside Oxide, so models (and the user)
//! can open a local web page over `http://` in Chrome, the browser agent or a browser.
//!
//! `file://` pages can't be opened by Oxide's Chrome extension, and ES modules and `fetch()`
//! don't work there anyway; a server a model starts with `run_command` never ends and blocks
//! the shell tool. Instead, Oxide serves the folders shared with a chat:
//!
//! - One server for the whole app, started on first use, bound to `127.0.0.1` on a free port.
//! - A **mount** is one folder shared with a chat, under an unguessable token:
//!   `http://127.0.0.1:<port>/p/<token>/<path>`. The same chat and folder keep their token
//!   while Oxide runs; [`Previews::forget_chat`] removes a chat's mounts.
//! - GET and HEAD only; nothing is ever written. Paths are percent-decoded, `..` and the like
//!   refused, the result resolved and kept inside the mount (symlinks out are refused), and
//!   Oxide's own folders are never served. The `Host` header must be the server's own address
//!   (against DNS rebinding).
//! - A **game** on the shelf (Phase 50) is served at an address of its own,
//!   `http://g-<game id>.localhost:<port>/`, while it is open, so its saves are kept apart from
//!   every other page's. Its HTML pages (as sent, not the files) start with Oxide's game
//!   bridge (`src/gameframe/bridge.ts`). The server takes the first free port of
//!   [`GAME_PORTS`]: a page's saves belong to its address, port included.
//! - Under a game's `__oxide/` is the asset viewer (Phase 51b, [`crate::games::viewer`]).
//! - The files each mount served are noted with their modification times (Phase 46b), so a
//!   playtest of a page whose files changed since it loaded them says to reload it.

use std::collections::HashMap;
use std::io::SeekFrom;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime};

use base64::Engine as _;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use rand::RngCore as _;
use tokio::io::{AsyncReadExt as _, AsyncSeekExt as _, AsyncWriteExt as _};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::OnceCell;

use crate::games::viewer;

/// The most bytes a request's head may have.
const MAX_HEAD: usize = 16 * 1024;
/// How long a client may take to send its request.
const HEAD_TIMEOUT: Duration = Duration::from_secs(10);
/// The most entries a folder listing shows.
const MAX_LISTING: usize = 2000;
/// The most files noted per mount as loaded by its page.
const MAX_LOADED: usize = 500;

/// One folder served under a token.
#[derive(Debug, Clone)]
struct Mount {
    root: PathBuf,
    conversation_id: String,
    /// The game it serves (then `conversation_id` is empty).
    game: Option<String>,
    /// Where the game's checkpoints keep contents, for the asset viewer (Phase 51b).
    versions: Option<PathBuf>,
}

/// A game's addresses while it is open (both end with `/`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct GameMount {
    /// `http://g-<game id>.localhost:<port>/`: an origin of its own.
    pub own_url: String,
    /// `http://127.0.0.1:<port>/p/<token>/`, for systems that can't open `*.localhost`. Every
    /// game opened this way shares one origin (and so one `localStorage`).
    pub shared_url: String,
}

/// The ports the app's preview server uses: the first free one, outside the ranges systems
/// hand out themselves. `frame-src` in `tauri.conf.json` names the same ones.
pub const GAME_PORTS: std::ops::RangeInclusive<u16> = 47861..=47868;
/// HTML pages above this size are sent without the game bridge.
const MAX_BRIDGED_PAGE: u64 = 8 * 1024 * 1024;
/// The game bridge, built from `src/gameframe/bridge.ts` by `npm run game-bridge`.
const GAME_BRIDGE: &str = include_str!("games/bridge.js");

struct Inner {
    port: OnceCell<u16>,
    mounts: Mutex<HashMap<String, Mount>>,
    /// Per token, the files served since its last HTML page and their modification times then.
    loaded: Mutex<HashMap<String, HashMap<PathBuf, Option<SystemTime>>>>,
    /// Folders never served (Oxide's data, config and logs), resolved where they exist.
    protected: Vec<PathBuf>,
    /// Use [`GAME_PORTS`] (the app); otherwise any free port (tests).
    fixed_ports: bool,
    /// The origins of Oxide's own window, which the game bridge talks to.
    app_origins: Vec<String>,
    /// Whether this system can open `*.localhost` addresses.
    own_hosts: OnceCell<bool>,
}

/// Local previews. Cheap to clone.
#[derive(Clone)]
pub struct Previews(Arc<Inner>);

impl Default for Previews {
    fn default() -> Self {
        Self::new(&[], false, Vec::new())
    }
}

impl std::fmt::Debug for Previews {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Previews")
            .field("port", &self.0.port.get())
            .finish_non_exhaustive()
    }
}

/// A folder's preview: where it is served.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PreviewMount {
    /// `http://127.0.0.1:<port>/p/<token>/` (ends with `/`).
    pub base_url: String,
    /// The folder served (resolved).
    pub root: PathBuf,
}

impl PreviewMount {
    /// The address of `rel` (a path inside the folder, `/`-separated) under this mount.
    pub fn url_of(&self, rel: &str) -> String {
        url_under(&self.base_url, rel)
    }
}

/// The address of `rel` (`/`-separated) under `base` (which ends with `/`).
pub(crate) fn url_under(base: &str, rel: &str) -> String {
    let encoded: Vec<String> = rel
        .split('/')
        .filter(|s| !s.is_empty())
        .map(encode_segment)
        .collect();
    format!("{base}{}", encoded.join("/"))
}

fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

fn new_token() -> String {
    let mut b = [0u8; 18];
    rand::thread_rng().fill_bytes(&mut b);
    URL_SAFE_NO_PAD.encode(b)
}

/// Percent-encodes one path segment.
fn encode_segment(s: &str) -> String {
    let mut out = String::new();
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || b"-._~!$&'()*+,;=@".contains(&b) {
            out.push(char::from(b));
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

/// Percent-decodes one path segment (`None`: bad escapes or not UTF-8).
fn decode_segment(s: &str) -> Option<String> {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' {
            let hex = s.get(i + 1..i + 3)?;
            out.push(u8::from_str_radix(hex, 16).ok()?);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

impl Previews {
    /// `protected`: folders never served (Oxide's data, config and log folders). `fixed_ports`:
    /// use [`GAME_PORTS`], so games keep their saves. `app_origins` are the origins of Oxide's own window (for
    /// the game bridge).
    pub fn new(protected: &[PathBuf], fixed_ports: bool, app_origins: Vec<String>) -> Self {
        let protected = protected
            .iter()
            .map(|p| std::fs::canonicalize(p).unwrap_or_else(|_| p.clone()))
            .collect();
        Self(Arc::new(Inner {
            port: OnceCell::new(),
            mounts: Mutex::new(HashMap::new()),
            loaded: Mutex::new(HashMap::new()),
            protected,
            fixed_ports,
            app_origins,
            own_hosts: OnceCell::new(),
        }))
    }

    pub(crate) fn is_protected(&self, p: &Path) -> bool {
        self.0.protected.iter().any(|x| p.starts_with(x))
    }

    /// The server's port, starting it on first use.
    pub async fn port(&self) -> Result<u16, String> {
        let this = self.clone();
        self.0
            .port
            .get_or_try_init(|| async move {
                let listener = this
                    .bind()
                    .await
                    .map_err(|e| format!("The preview server couldn't start: {e}"))?;
                let port = listener
                    .local_addr()
                    .map_err(|e| format!("The preview server couldn't start: {e}"))?
                    .port();
                tracing::info!(port, "preview server listening on 127.0.0.1");
                tokio::spawn(async move { this.serve(listener, port).await });
                Ok(port)
            })
            .await
            .copied()
    }

    /// Binds the first free port of [`GAME_PORTS`], always in the same order: a game's saves
    /// belong to its address, port included, so it must find the same one after a restart.
    async fn bind(&self) -> std::io::Result<TcpListener> {
        if self.0.fixed_ports {
            for port in GAME_PORTS {
                if let Ok(l) = TcpListener::bind(("127.0.0.1", port)).await {
                    return Ok(l);
                }
            }
            tracing::warn!("every preferred preview port is taken; using another");
        }
        TcpListener::bind(("127.0.0.1", 0)).await
    }

    /// Whether Oxide's window may show pages from this server: its policy names the
    /// [`GAME_PORTS`], no others.
    pub async fn framable(&self) -> Result<bool, String> {
        let port = self.port().await?;
        Ok(!self.0.fixed_ports || GAME_PORTS.contains(&port))
    }

    /// Serves a game's folder until [`Previews::unmount_game`]. The addresses stay the same
    /// while it is mounted; mounting it again changes nothing.
    pub async fn mount_game(&self, game_id: &str, root: &Path) -> Result<GameMount, String> {
        if game_id.is_empty()
            || game_id.len() > 60
            || !game_id
                .bytes()
                .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
        {
            return Err("That game can't be served.".into());
        }
        let r = root.to_path_buf();
        let root = tokio::task::spawn_blocking(move || std::fs::canonicalize(&r))
            .await
            .map_err(|e| e.to_string())?
            .map_err(|e| format!("“{}” can't be opened: {e}", root.display()))?;
        if self.is_protected(&root) {
            return Err("Oxide's own folders can't be played.".into());
        }
        let port = self.port().await?;
        let token = {
            let mut mounts = lock(&self.0.mounts);
            let found = mounts
                .iter()
                .find(|(_, m)| m.game.as_deref() == Some(game_id) && m.root == root)
                .map(|(t, _)| t.clone());
            found.unwrap_or_else(|| {
                mounts.retain(|_, m| m.game.as_deref() != Some(game_id));
                let t = new_token();
                mounts.insert(
                    t.clone(),
                    Mount {
                        root,
                        conversation_id: String::new(),
                        game: Some(game_id.to_owned()),
                        versions: None,
                    },
                );
                t
            })
        };
        Ok(GameMount {
            own_url: format!("http://g-{game_id}.localhost:{port}/"),
            shared_url: format!("http://127.0.0.1:{port}/p/{token}/"),
        })
    }

    /// Lets the asset viewer of an open game show what its checkpoints keep in `store`.
    pub fn set_versions(&self, game_id: &str, store: PathBuf) {
        for m in lock(&self.0.mounts).values_mut() {
            if m.game.as_deref() == Some(game_id) {
                m.versions = Some(store.clone());
            }
        }
    }

    /// Stops serving a game.
    pub fn unmount_game(&self, game_id: &str) {
        let mut mounts = lock(&self.0.mounts);
        mounts.retain(|_, m| m.game.as_deref() != Some(game_id));
        lock(&self.0.loaded).retain(|t, _| mounts.contains_key(t));
    }

    /// Whether this system opens `*.localhost` addresses. WebView2 (Chromium) resolves them
    /// itself; the other web views ask the system.
    pub async fn own_hosts(&self) -> bool {
        *self
            .0
            .own_hosts
            .get_or_init(|| async {
                if cfg!(windows) {
                    return true;
                }
                let look = tokio::net::lookup_host(("g-check.localhost", 80));
                match tokio::time::timeout(Duration::from_secs(2), look).await {
                    Ok(Ok(found)) => {
                        let found: Vec<_> = found.collect();
                        !found.is_empty() && found.iter().all(|a| a.ip().is_loopback())
                    }
                    _ => false,
                }
            })
            .await
    }

    /// Whether an address is one this server serves now: a shared folder's preview or an open
    /// game. Strict, since Auto opens such a page without a safety check: the whole address
    /// must have that form, not just hold one somewhere.
    pub fn is_own_page(&self, url: &str) -> bool {
        let Some(rest) = url.trim().strip_prefix("http://") else {
            return false;
        };
        let (host, path) = rest.split_once('/').unwrap_or((rest, ""));
        let Some((name, port)) = host.rsplit_once(':') else {
            return false;
        };
        let Ok(port) = port.parse::<u16>() else {
            return false;
        };
        if self.0.port.get() != Some(&port) {
            return false;
        }
        if name == "127.0.0.1" {
            let mut parts = path.split(['/', '?', '#']);
            parts.next() == Some("p") && parts.next().is_some_and(|t| self.is_live(port, t))
        } else {
            self.game_token(host, port).is_some()
        }
    }

    #[cfg(test)]
    pub(crate) fn serves_game(&self, host: &str, port: u16) -> bool {
        self.game_token(host, port).is_some()
    }

    /// The token of the open game a `Host` header names.
    fn game_token(&self, host: &str, port: u16) -> Option<String> {
        let id = host
            .strip_suffix(&format!(".localhost:{port}"))?
            .strip_prefix("g-")?;
        lock(&self.0.mounts)
            .iter()
            .find(|(_, m)| m.game.as_deref() == Some(id))
            .map(|(t, _)| t.clone())
    }

    /// Serves `root` (a folder shared with the chat, already resolved) for `conversation_id`.
    /// The same chat and folder get the same address while Oxide runs.
    pub async fn mount(&self, conversation_id: &str, root: &Path) -> Result<PreviewMount, String> {
        let r = root.to_path_buf();
        let root = tokio::task::spawn_blocking(move || std::fs::canonicalize(&r))
            .await
            .map_err(|e| e.to_string())?
            .map_err(|e| format!("“{}” can't be previewed: {e}", root.display()))?;
        if self.is_protected(&root) {
            return Err("Oxide's own folders can't be previewed.".into());
        }
        let port = self.port().await?;
        let token = {
            let mut mounts = lock(&self.0.mounts);
            let found = mounts
                .iter()
                .find(|(_, m)| {
                    m.game.is_none() && m.conversation_id == conversation_id && m.root == root
                })
                .map(|(t, _)| t.clone());
            match found {
                Some(t) => t,
                None => {
                    let t = new_token();
                    mounts.insert(
                        t.clone(),
                        Mount {
                            root: root.clone(),
                            conversation_id: conversation_id.to_owned(),
                            game: None,
                            versions: None,
                        },
                    );
                    t
                }
            }
        };
        Ok(PreviewMount {
            base_url: format!("http://127.0.0.1:{port}/p/{token}/"),
            root,
        })
    }

    /// Stops serving a chat's folders (the chat was deleted).
    /// Whether an address's port and token are this run's server and a mount it still has.
    /// Never starts the server.
    pub fn is_live(&self, port: u16, token: &str) -> bool {
        self.0.port.get() == Some(&port) && lock(&self.0.mounts).contains_key(token)
    }

    pub fn forget_chat(&self, conversation_id: &str) {
        let mut mounts = lock(&self.0.mounts);
        mounts.retain(|_, m| m.game.is_some() || m.conversation_id != conversation_id);
        lock(&self.0.loaded).retain(|t, _| mounts.contains_key(t));
    }

    /// Notes that a page under `token` loaded `path`. An HTML page starts a new page load, so
    /// the files the previous one loaded are forgotten.
    async fn note_loaded(&self, token: &str, path: &Path) {
        let modified = tokio::fs::metadata(path)
            .await
            .ok()
            .and_then(|m| m.modified().ok());
        let html = matches!(
            path.extension()
                .and_then(|e| e.to_str())
                .map(str::to_ascii_lowercase)
                .as_deref(),
            Some("html" | "htm")
        );
        let mut loaded = lock(&self.0.loaded);
        let files = loaded.entry(token.to_owned()).or_default();
        if html {
            files.clear();
        }
        if files.len() < MAX_LOADED || files.contains_key(path) {
            files.insert(path.to_path_buf(), modified);
        }
    }

    /// The files a page under `token` loaded that changed since (relative to the folder,
    /// `/`-separated, sorted). Blocking: reads each file's modification time.
    pub fn changed_since_loaded(&self, token: &str) -> Vec<String> {
        let Some(root) = lock(&self.0.mounts).get(token).map(|m| m.root.clone()) else {
            return Vec::new();
        };
        let files: Vec<(PathBuf, Option<SystemTime>)> = lock(&self.0.loaded)
            .get(token)
            .map(|f| f.iter().map(|(p, t)| (p.clone(), *t)).collect())
            .unwrap_or_default();
        let mut changed: Vec<String> = files
            .into_iter()
            .filter(|(p, then)| {
                let now = std::fs::metadata(p).ok().and_then(|m| m.modified().ok());
                now != *then
            })
            .map(|(p, _)| {
                p.strip_prefix(&root)
                    .map(|r| {
                        r.components()
                            .map(|c| c.as_os_str().to_string_lossy().into_owned())
                            .collect::<Vec<_>>()
                            .join("/")
                    })
                    .unwrap_or_else(|_| p.display().to_string())
            })
            .collect();
        changed.sort();
        changed
    }

    async fn serve(self, listener: TcpListener, port: u16) {
        loop {
            match listener.accept().await {
                Ok((stream, _)) => {
                    let this = self.clone();
                    tokio::spawn(async move {
                        if let Err(e) = this.handle(stream, port).await {
                            tracing::debug!("preview request ended: {e}");
                        }
                    });
                }
                Err(e) => {
                    tracing::warn!("preview server: {e}");
                    tokio::time::sleep(Duration::from_millis(200)).await;
                }
            }
        }
    }

    async fn handle(&self, mut stream: TcpStream, port: u16) -> std::io::Result<()> {
        let head = match tokio::time::timeout(HEAD_TIMEOUT, read_head(&mut stream)).await {
            Ok(Ok(Some(h))) => h,
            Ok(Ok(None)) => return respond(&mut stream, 400, "Bad request", false).await,
            Ok(Err(e)) => return Err(e),
            Err(_) => return Ok(()),
        };
        let req = match Request::parse(&head) {
            Some(r) => r,
            None => return respond(&mut stream, 400, "Bad request", false).await,
        };
        let head_only = req.method == "HEAD";
        if req.method != "GET" && !head_only {
            return respond(&mut stream, 405, "Only GET and HEAD", head_only).await;
        }
        let host = req.header("host").unwrap_or_default().to_ascii_lowercase();
        let url_path = req.path.split(['?', '#']).next().unwrap_or_default();
        // The mount, and the path inside it.
        let (token, tail) =
            if host == format!("127.0.0.1:{port}") || host == format!("localhost:{port}") {
                let Some(rest) = url_path.strip_prefix("/p/") else {
                    return respond(&mut stream, 404, "Not found", head_only).await;
                };
                let (token, tail) = rest.split_once('/').unwrap_or((rest, ""));
                (token.to_owned(), tail.to_owned())
            } else if let Some(token) = self.game_token(&host, port) {
                (token, url_path.to_owned())
            } else {
                return respond(&mut stream, 400, "Bad host", head_only).await;
            };
        let game = lock(&self.0.mounts)
            .get(&token)
            .filter(|m| m.game.is_some())
            .map(|m| m.versions.clone());
        let bridged = game.is_some();
        // The asset viewer's own files.
        if let Some(versions) = game
            && let Some(own) = tail.trim_start_matches('/').strip_prefix(viewer::PREFIX)
        {
            let own = own.to_owned();
            let found =
                tokio::task::spawn_blocking(move || viewer::find(&own, versions.as_deref()))
                    .await
                    .unwrap_or(None);
            return match found {
                Some(viewer::Own::Text(name, body)) => {
                    let kind = content_type(Path::new(name));
                    send(&mut stream, 200, "OK", kind, body, head_only).await
                }
                Some(viewer::Own::File(file)) => {
                    serve_file(&mut stream, &file, req.header("range"), head_only).await
                }
                None => respond(&mut stream, 404, "Not found", head_only).await,
            };
        }
        let (this, t, path) = (self.clone(), token.clone(), url_path.to_owned());
        let resolved = tokio::task::spawn_blocking(move || this.resolve(&t, &tail, &path))
            .await
            .unwrap_or(Resolved::Missing);
        match resolved {
            Resolved::File(path) => {
                if !head_only {
                    self.note_loaded(&token, &path).await;
                }
                self.serve_page(&mut stream, &path, req.header("range"), head_only, bridged)
                    .await
            }
            Resolved::Folder(path, url_path) => {
                if !url_path.ends_with('/') {
                    // So relative addresses in the page resolve inside the folder.
                    let location = format!("{url_path}/");
                    return redirect(&mut stream, &location).await;
                }
                let index = path.join("index.html");
                if tokio::fs::metadata(&index).await.is_ok_and(|m| m.is_file()) {
                    if !head_only {
                        self.note_loaded(&token, &index).await;
                    }
                    return self
                        .serve_page(&mut stream, &index, None, head_only, bridged)
                        .await;
                }
                let body = listing(&path, &url_path).await;
                send(
                    &mut stream,
                    200,
                    "OK",
                    "text/html; charset=utf-8",
                    body.as_bytes(),
                    head_only,
                )
                .await
            }
            Resolved::Missing => respond(&mut stream, 404, "Not found", head_only).await,
            Resolved::Bad => respond(&mut stream, 400, "Bad path", head_only).await,
        }
    }

    /// Sends a file; an HTML page of a game (`bridged`) gets the game bridge first.
    async fn serve_page(
        &self,
        stream: &mut TcpStream,
        path: &Path,
        range: Option<&str>,
        head_only: bool,
        bridged: bool,
    ) -> std::io::Result<()> {
        let ctype = content_type(path);
        let small = tokio::fs::metadata(path)
            .await
            .is_ok_and(|m| m.len() <= MAX_BRIDGED_PAGE);
        if bridged && small && ctype.starts_with("text/html") {
            let Ok(page) = tokio::fs::read(path).await else {
                return respond(stream, 404, "Not found", head_only).await;
            };
            let page = with_bridge(&page, &bridge_tag(&self.0.app_origins));
            return send(stream, 200, "OK", ctype, &page, head_only).await;
        }
        serve_file(stream, path, range, head_only).await
    }

    /// Maps `tail` (still percent-encoded) to a file or folder inside a mount; `path` is the
    /// whole address path, for redirects. Blocking.
    fn resolve(&self, token: &str, tail: &str, path: &str) -> Resolved {
        let Some(mount) = lock(&self.0.mounts).get(token).cloned() else {
            return Resolved::Missing;
        };
        let mut target = mount.root.clone();
        for seg in tail.split('/').filter(|s| !s.is_empty()) {
            let Some(seg) = decode_segment(seg) else {
                return Resolved::Bad;
            };
            if seg == ".."
                || seg == "."
                || seg.contains(['\\', '/', ':', '\0'])
                || Path::new(&seg).is_absolute()
            {
                return Resolved::Bad;
            }
            target.push(seg);
        }
        let Ok(real) = std::fs::canonicalize(&target) else {
            return Resolved::Missing;
        };
        if !real.starts_with(&mount.root) || self.is_protected(&real) {
            return Resolved::Missing;
        }
        if real.is_dir() {
            Resolved::Folder(real, path.to_owned())
        } else if real.is_file() {
            Resolved::File(real)
        } else {
            Resolved::Missing
        }
    }
}

/// The game bridge as one classic script on one line (so the page's line numbers stay right).
fn bridge_tag(app_origins: &[String]) -> String {
    let origins = serde_json::to_string(app_origins).unwrap_or_else(|_| "[]".into());
    let script = GAME_BRIDGE
        .trim()
        .replace("__OXIDE_APP_ORIGINS__", &origins.replace('<', "\\u003c"));
    format!("<script>{script}</script>")
}

/// Puts `tag` at the top of a page's `<head>`, before any other script or import map: after
/// the doctype, comments and the `<html>` and `<head>` tags, where they are written.
fn with_bridge(page: &[u8], tag: &str) -> Vec<u8> {
    // UTF-16 pages can't take an ASCII script.
    if page.starts_with(&[0xFF, 0xFE]) || page.starts_with(&[0xFE, 0xFF]) {
        return page.to_vec();
    }
    let at = head_start(page);
    let mut out = Vec::with_capacity(page.len() + tag.len());
    out.extend_from_slice(&page[..at]);
    out.extend_from_slice(tag.as_bytes());
    out.extend_from_slice(&page[at..]);
    out
}

/// Where the content of a page's `<head>` starts (written or implied).
fn head_start(page: &[u8]) -> usize {
    let find = |from: usize, what: &[u8]| {
        page[from..]
            .windows(what.len())
            .position(|w| w == what)
            .map(|p| from + p + what.len())
    };
    // The end of the tag starting at `from`; `>` inside a quoted value doesn't count.
    let tag_end = |from: usize| {
        let mut quote = None;
        for (i, b) in page.iter().enumerate().skip(from) {
            match (quote, *b) {
                (Some(q), b) if b == q => quote = None,
                (None, b'"' | b'\'') => quote = Some(*b),
                (None, b'>') => return Some(i + 1),
                _ => {}
            }
        }
        None
    };
    let is_tag = |at: usize, name: &[u8]| {
        page.get(at + 1..at + 1 + name.len())
            .is_some_and(|n| n.eq_ignore_ascii_case(name))
            && page
                .get(at + 1 + name.len())
                .is_some_and(|b| b.is_ascii_whitespace() || *b == b'>' || *b == b'/')
    };
    let mut at = if page.starts_with(&[0xEF, 0xBB, 0xBF]) {
        3
    } else {
        0
    };
    loop {
        let here = at
            + page[at..]
                .iter()
                .take_while(|b| b.is_ascii_whitespace())
                .count();
        let rest = &page[here..];
        let next = if rest.starts_with(b"<!--") {
            find(here + 4, b"-->")
        } else if rest.starts_with(b"<!") || rest.starts_with(b"<?") {
            find(here, b">")
        } else if is_tag(here, b"html") {
            tag_end(here)
        } else if is_tag(here, b"head") {
            return tag_end(here).unwrap_or(at);
        } else {
            None
        };
        match next {
            Some(n) => at = n,
            None => return at,
        }
    }
}

enum Resolved {
    File(PathBuf),
    /// The folder and the address path it was asked for.
    Folder(PathBuf, String),
    Missing,
    Bad,
}

/// Reads up to the blank line ending a request's head (`None`: too long or closed early).
async fn read_head(stream: &mut TcpStream) -> std::io::Result<Option<String>> {
    let mut buf = Vec::with_capacity(1024);
    let mut chunk = [0u8; 2048];
    loop {
        let n = stream.read(&mut chunk).await?;
        if n == 0 {
            return Ok(None);
        }
        buf.extend_from_slice(&chunk[..n]);
        if let Some(end) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
            buf.truncate(end);
            return Ok(String::from_utf8(buf).ok());
        }
        if buf.len() > MAX_HEAD {
            return Ok(None);
        }
    }
}

struct Request {
    method: String,
    path: String,
    headers: Vec<(String, String)>,
}

impl Request {
    fn parse(head: &str) -> Option<Self> {
        let mut lines = head.split("\r\n");
        let mut first = lines.next()?.split(' ');
        let method = first.next()?.to_owned();
        let path = first.next()?.to_owned();
        let version = first.next()?;
        if !version.starts_with("HTTP/1.") || !path.starts_with('/') {
            return None;
        }
        let headers = lines
            .filter_map(|l| l.split_once(':'))
            .map(|(k, v)| (k.trim().to_ascii_lowercase(), v.trim().to_owned()))
            .collect();
        Some(Self {
            method,
            path,
            headers,
        })
    }

    fn header(&self, name: &str) -> Option<&str> {
        self.headers
            .iter()
            .find(|(k, _)| k == name)
            .map(|(_, v)| v.as_str())
    }
}

/// The `Content-Type` for a file name.
pub fn content_type(path: &Path) -> &'static str {
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or_default()
        .to_ascii_lowercase();
    match ext.as_str() {
        "html" | "htm" => "text/html; charset=utf-8",
        "js" | "mjs" | "cjs" => "text/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "json" | "map" => "application/json; charset=utf-8",
        "webmanifest" => "application/manifest+json",
        "txt" | "log" | "csv" => "text/plain; charset=utf-8",
        "md" => "text/markdown; charset=utf-8",
        "xml" => "application/xml",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "avif" => "image/avif",
        "ico" => "image/x-icon",
        "bmp" => "image/bmp",
        "wasm" => "application/wasm",
        "glb" => "model/gltf-binary",
        "gltf" => "model/gltf+json",
        "mp3" => "audio/mpeg",
        "ogg" | "oga" => "audio/ogg",
        "wav" => "audio/wav",
        "m4a" => "audio/mp4",
        "mp4" | "m4v" => "video/mp4",
        "webm" => "video/webm",
        "woff" => "font/woff",
        "woff2" => "font/woff2",
        "ttf" => "font/ttf",
        "otf" => "font/otf",
        "pdf" => "application/pdf",
        _ => "application/octet-stream",
    }
}

const COMMON_HEADERS: &str = "Cache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\n\
                              Connection: close\r\n";

async fn send(
    stream: &mut TcpStream,
    status: u16,
    reason: &str,
    content_type: &str,
    body: &[u8],
    head_only: bool,
) -> std::io::Result<()> {
    let head = format!(
        "HTTP/1.1 {status} {reason}\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\n\
         {COMMON_HEADERS}\r\n",
        body.len()
    );
    stream.write_all(head.as_bytes()).await?;
    if !head_only {
        stream.write_all(body).await?;
    }
    stream.shutdown().await
}

async fn respond(
    stream: &mut TcpStream,
    status: u16,
    text: &str,
    head_only: bool,
) -> std::io::Result<()> {
    send(
        stream,
        status,
        text,
        "text/plain; charset=utf-8",
        format!("{status} {text}\n").as_bytes(),
        head_only,
    )
    .await
}

async fn redirect(stream: &mut TcpStream, location: &str) -> std::io::Result<()> {
    let head = format!(
        "HTTP/1.1 301 Moved Permanently\r\nLocation: {location}\r\nContent-Length: 0\r\n\
         {COMMON_HEADERS}\r\n"
    );
    stream.write_all(head.as_bytes()).await?;
    stream.shutdown().await
}

/// Parses a single `bytes=` range against a file of `len` bytes: `(start, end)` inclusive.
/// `Err(())` when it can't be satisfied.
fn parse_range(h: &str, len: u64) -> Option<Result<(u64, u64), ()>> {
    let spec = h.trim().strip_prefix("bytes=")?;
    if spec.contains(',') {
        return None; // several ranges: send the whole file
    }
    let (a, b) = spec.split_once('-')?;
    let (a, b) = (a.trim(), b.trim());
    let r = if a.is_empty() {
        let n: u64 = b.parse().ok()?;
        if n == 0 || len == 0 {
            return Some(Err(()));
        }
        (len.saturating_sub(n), len - 1)
    } else {
        let start: u64 = a.parse().ok()?;
        let end = if b.is_empty() {
            len.saturating_sub(1)
        } else {
            b.parse::<u64>().ok()?.min(len.saturating_sub(1))
        };
        if start >= len || start > end {
            return Some(Err(()));
        }
        (start, end)
    };
    Some(Ok(r))
}

async fn serve_file(
    stream: &mut TcpStream,
    path: &Path,
    range: Option<&str>,
    head_only: bool,
) -> std::io::Result<()> {
    let mut file = match tokio::fs::File::open(path).await {
        Ok(f) => f,
        Err(_) => return respond(stream, 404, "Not found", head_only).await,
    };
    let len = file.metadata().await?.len();
    let ctype = content_type(path);
    let (status, start, count, extra) = match range.and_then(|r| parse_range(r, len)) {
        Some(Ok((s, e))) => (
            "206 Partial Content",
            s,
            e - s + 1,
            format!("Content-Range: bytes {s}-{e}/{len}\r\n"),
        ),
        Some(Err(())) => {
            let head = format!(
                "HTTP/1.1 416 Range Not Satisfiable\r\nContent-Range: bytes */{len}\r\n\
                 Content-Length: 0\r\n{COMMON_HEADERS}\r\n"
            );
            stream.write_all(head.as_bytes()).await?;
            return stream.shutdown().await;
        }
        None => ("200 OK", 0, len, String::new()),
    };
    let head = format!(
        "HTTP/1.1 {status}\r\nContent-Type: {ctype}\r\nContent-Length: {count}\r\n\
         Accept-Ranges: bytes\r\n{extra}{COMMON_HEADERS}\r\n"
    );
    stream.write_all(head.as_bytes()).await?;
    if !head_only {
        if start > 0 {
            file.seek(SeekFrom::Start(start)).await?;
        }
        let mut limited = file.take(count);
        tokio::io::copy(&mut limited, stream).await?;
    }
    stream.shutdown().await
}

fn escape_html(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}

async fn listing(dir: &Path, url_path: &str) -> String {
    let mut names: Vec<(String, bool)> = Vec::new();
    if let Ok(mut rd) = tokio::fs::read_dir(dir).await {
        while let Ok(Some(e)) = rd.next_entry().await {
            if names.len() >= MAX_LISTING {
                break;
            }
            let is_dir = e.file_type().await.is_ok_and(|t| t.is_dir());
            names.push((e.file_name().to_string_lossy().into_owned(), is_dir));
        }
    }
    names.sort_by(|a, b| {
        b.1.cmp(&a.1)
            .then(a.0.to_lowercase().cmp(&b.0.to_lowercase()))
    });
    let items: String = names
        .iter()
        .map(|(n, d)| {
            let href = format!("{}{}", encode_segment(n), if *d { "/" } else { "" });
            format!(
                "<li><a href=\"{}\">{}{}</a></li>",
                escape_html(&href),
                escape_html(n),
                if *d { "/" } else { "" }
            )
        })
        .collect();
    format!(
        "<!doctype html><meta charset=\"utf-8\"><title>{0}</title>\
         <h1>{0}</h1><ul>{items}</ul>",
        escape_html(url_path)
    )
}

/// Added to a browser tool's error when it was given a `file://` address.
pub const FILE_URL_HINT: &str = "Local files can't be opened by their file:// address. Call \
     open_preview with the file's path: it serves the shared folder over http://127.0.0.1 and \
     returns an address to open instead.";

/// The `open_preview` tool.
pub fn preview_entry() -> crate::tools::ToolEntry {
    crate::tools::ToolEntry {
        api_name: oxide_core::workspace::OPEN_PREVIEW.into(),
        kind: crate::tools::ToolKind::Builtin(crate::tools::Builtin::Preview),
        title: Some("Preview a local page".into()),
        description: "Serve a web page from a folder shared with this chat over \
             http://127.0.0.1, so it can be opened in a browser (chrome__navigate, \
             browser__navigate) or by the user. Use it to look at, test or screenshot local \
             HTML (games, sites, demos): file:// addresses can't be opened, and never start \
             a web server yourself with run_command or run_python (it never ends). Returns the \
             page's address and the folder's address; other files in the folder are under the \
             same address. Read-only; the addresses work while Oxide runs."
            .into(),
        schema: serde_json::json!({
            "type": "object",
            "properties": {
                "path": {
                    "type": "string",
                    "description": "The page (an .html file) or a folder in the shared \
                        folders. A folder opens its index.html. Default: the first shared \
                        folder."
                }
            }
        }),
        read_only: true,
        destructive: false,
    }
}

/// Runs `open_preview` for a chat: mounts the shared folder holding `path` and says where the
/// page is.
pub async fn open_preview(
    previews: &Previews,
    conversation_id: &str,
    sandbox: &crate::tools::files::Sandbox,
    input: &serde_json::Value,
) -> Result<String, String> {
    let raw = input
        .get("path")
        .and_then(serde_json::Value::as_str)
        .unwrap_or_default()
        .to_owned();
    let sb = sandbox.clone();
    let (root, page, is_dir) = tokio::task::spawn_blocking(move || {
        let p = sb.resolve(&raw)?;
        let meta =
            std::fs::metadata(&p).map_err(|_| format!("“{}” doesn't exist.", p.display()))?;
        let root = sb
            .root_for(&p)
            .ok_or_else(|| "That path is outside the shared folders.".to_owned())?;
        if meta.is_dir() && p.join("index.html").is_file() {
            Ok::<_, String>((root, p.join("index.html"), false))
        } else {
            Ok((root, p.clone(), meta.is_dir()))
        }
    })
    .await
    .map_err(|e| e.to_string())??;
    let mount = previews.mount(conversation_id, &root).await?;
    let rel = page
        .strip_prefix(&mount.root)
        .ok()
        .map(|r| {
            r.components()
                .map(|c| c.as_os_str().to_string_lossy().into_owned())
                .collect::<Vec<_>>()
                .join("/")
        })
        .unwrap_or_default();
    let mut url = mount.url_of(&rel);
    if is_dir && !url.ends_with('/') {
        url.push('/');
    }
    let shown = crate::tools::files::display_path(&page);
    let folder = crate::tools::files::display_path(&mount.root);
    let what = if is_dir {
        "a listing of the folder (it has no index.html)"
    } else {
        "the page"
    };
    Ok(format!(
        "Preview of {shown} ({what}):\n{url}\n\nThe folder {folder} is served read-only at \
         {base} — other files in it are under that address. Open the page with \
         chrome__navigate or browser__navigate to see it; take a screenshot and read the \
         console to check it works. Give the user the address as a link too. It works while \
         Oxide runs.",
        base = mount.base_url
    ))
}

/// A browser tool that refused a `file://` address gets a pointer to `open_preview`
/// (Phase 38).
pub(crate) fn with_file_url_hint(
    entry: Option<&crate::tools::ToolEntry>,
    input: &serde_json::Value,
    mut out: crate::tools::ToolOutput,
) -> crate::tools::ToolOutput {
    let browser = entry.is_some_and(|e| {
        matches!(
            e.kind,
            crate::tools::ToolKind::Chrome { .. } | crate::tools::ToolKind::Browser { .. }
        )
    });
    let file_url = input.as_object().is_some_and(|o| {
        o.values().any(|v| {
            v.as_str()
                .is_some_and(|s| s.trim_start().to_ascii_lowercase().starts_with("file:"))
        })
    });
    if browser && file_url && out.is_error {
        out.content
            .push(oxide_core::ContentBlock::text(FILE_URL_HINT));
    }
    out
}

/// What a failed browser call about an old preview address gets (Phase 42).
pub const STALE_PREVIEW_HINT: &str = "That is an old preview address: preview addresses change \
     when Oxide restarts and stop when it closes. Call open_preview again for the current \
     address, then open that.";

/// Oxide preview addresses in a text: (port, token).
fn preview_addresses(text: &str) -> Vec<(u16, String)> {
    static RE: std::sync::LazyLock<regex::Regex> = std::sync::LazyLock::new(|| {
        regex::Regex::new(
            r"https?://(?:127\.0\.0\.1|localhost|\[::1\]):(\d{1,5})/p/([A-Za-z0-9_-]+)",
        )
        .expect("a valid pattern")
    });
    RE.captures_iter(text)
        .filter_map(|c| {
            Some((
                c.get(1)?.as_str().parse().ok()?,
                c.get(2)?.as_str().to_owned(),
            ))
        })
        .collect()
}

/// When a Chrome or browser-agent call fails and its arguments or result name a preview address
/// that isn't live (another port, the server not started, an unknown token), adds
/// [`STALE_PREVIEW_HINT`].
pub(crate) fn with_stale_preview_hint(
    entry: Option<&crate::tools::ToolEntry>,
    input: &serde_json::Value,
    previews: &Previews,
    mut out: crate::tools::ToolOutput,
) -> crate::tools::ToolOutput {
    let browser = entry.is_some_and(|e| {
        matches!(
            e.kind,
            crate::tools::ToolKind::Chrome { .. } | crate::tools::ToolKind::Browser { .. }
        )
    });
    if !browser || !out.is_error {
        return out;
    }
    let mut texts: Vec<String> = Vec::new();
    if let Some(o) = input.as_object() {
        texts.extend(o.values().filter_map(|v| v.as_str().map(str::to_owned)));
    }
    for b in &out.content {
        if let oxide_core::ContentBlock::Text { text, .. } = b {
            texts.push(text.clone());
        }
    }
    let stale = texts
        .iter()
        .flat_map(|t| preview_addresses(t))
        .any(|(port, token)| !previews.is_live(port, &token));
    if stale {
        out.content
            .push(oxide_core::ContentBlock::text(STALE_PREVIEW_HINT));
    }
    out
}

/// The most changed files a stale-code hint names.
const MAX_NAMED_CHANGES: usize = 8;

/// What a browser call on a preview page gets when files the page loaded have changed since
/// (Phase 46b): the page still runs the old code.
pub fn stale_code_hint(changed: &[String]) -> String {
    let mut names = changed
        .iter()
        .take(MAX_NAMED_CHANGES)
        .cloned()
        .collect::<Vec<_>>()
        .join(", ");
    if changed.len() > MAX_NAMED_CHANGES {
        names.push_str(&format!(" and {} more", changed.len() - MAX_NAMED_CHANGES));
    }
    format!(
        "These files changed after this page loaded them: {names}. The page still runs the old \
         code: reload it (chrome__navigate to the same address) before you test again."
    )
}

/// When a Chrome or browser-agent call's arguments or result name a live preview page whose
/// loaded files changed since it loaded them, adds [`stale_code_hint`] (Phase 46b). Not for
/// `navigate`, which loads the page again.
pub(crate) async fn with_stale_code_hint(
    entry: Option<&crate::tools::ToolEntry>,
    input: &serde_json::Value,
    previews: &Previews,
    mut out: crate::tools::ToolOutput,
) -> crate::tools::ToolOutput {
    let tool = match entry.map(|e| &e.kind) {
        Some(
            crate::tools::ToolKind::Chrome { tool } | crate::tools::ToolKind::Browser { tool },
        ) => tool.as_str(),
        _ => return out,
    };
    if tool == "navigate" {
        return out;
    }
    let mut texts: Vec<String> = Vec::new();
    if let Some(o) = input.as_object() {
        texts.extend(o.values().filter_map(|v| v.as_str().map(str::to_owned)));
    }
    for b in &out.content {
        if let oxide_core::ContentBlock::Text { text, .. } = b {
            texts.push(text.clone());
        }
    }
    let mut tokens: Vec<String> = texts
        .iter()
        .flat_map(|t| preview_addresses(t))
        .filter(|(port, token)| previews.is_live(*port, token))
        .map(|(_, token)| token)
        .collect();
    tokens.sort();
    tokens.dedup();
    if tokens.is_empty() {
        return out;
    }
    let p = previews.clone();
    let changed = tokio::task::spawn_blocking(move || {
        let mut all: Vec<String> = tokens
            .iter()
            .flat_map(|t| p.changed_since_loaded(t))
            .collect();
        all.sort();
        all.dedup();
        all
    })
    .await
    .unwrap_or_default();
    if !changed.is_empty() {
        out.content
            .push(oxide_core::ContentBlock::text(stale_code_hint(&changed)));
    }
    out
}

#[cfg(test)]
#[path = "preview_tests.rs"]
pub(crate) mod tests;
