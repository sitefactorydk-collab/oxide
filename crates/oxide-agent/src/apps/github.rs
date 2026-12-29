//! Utility Apps on GitHub (Phase 29): sign in to GitHub, link an app to a repository, push
//! the app's files there, pull changes made on GitHub back, and import apps from GitHub.
//!
//! Everything goes through GitHub's REST API with `reqwest`; there is no git on the computer.
//! A push sends only the blobs that changed, builds a tree on the last pushed one (deleted
//! files as `sha: null`), makes a commit whose parent is the last pushed commit and moves the
//! branch without forcing. What Oxide last pushed or pulled is kept per app (the commit and
//! each file's blob hash, [`oxide_core::git_blob_sha`]), so the panel knows what changed
//! without asking GitHub. Pushing and pulling only ever happen on the user's click.
//!
//! What goes into the repository is the app's files as the builder shows them (the draft;
//! the saved app when there is no draft), plus a `README.md` Oxide writes from the manifest
//! when the app has none of its own. Hidden files (`.github/`, `.gitignore`) are GitHub's:
//! never pushed, deleted or pulled. Tokens live in the keychain (`github:<login>`).
//!
//! Games of Creative Studio go to GitHub the same way, under the id `game:<id>`; what differs
//! (their files are a folder of the user's, and can be many and large) is in [`games`]. So
//! does a linked folder of a project, as `project:<project>/<key>`: see [`projects`].

mod games;
mod projects;

use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::io::Cursor;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use base64::Engine;
use oxide_core::{
    APP_MANIFEST, AppImportPreview, AppManifest, CheckpointChange, CheckpointKind, FileChangeKind,
    GITHUB_API_VERSION, GITHUB_README, GITHUB_SCOPES, GitHubAccount, GitHubAuthKind, GitHubBranch,
    GitHubBranchInfo, GitHubDeviceCode, GitHubFileDiff, GitHubFiles, GitHubKeyHit, GitHubLink,
    GitHubNewRepo, GitHubOwner, GitHubPulled, GitHubPushOutcome, GitHubPushRequest, GitHubPushed,
    GitHubRepo, GitHubSignInPoll, GitHubStatus, GitHubSyncState, MAX_APP_BYTES, MAX_APP_FILE_BYTES,
    MAX_APP_FILES, git_blob_sha, github_app_path, github_commit_message, github_game,
    github_project, github_readme, github_secret_name, parse_github_repo,
};
use oxide_store::{Secret, SecretStore, Store, StoreError};
use reqwest::{Method, StatusCode, header::HeaderMap};
use serde_json::{Value, json};

use super::builder::AppBuilder;
use super::{UtilityApps, manifest_of};
use crate::AgentError;
use crate::games::Games;

/// Oxide's GitHub OAuth App (device flow; a client ID is public). A build can set its own
/// with `OXIDE_GITHUB_CLIENT_ID`.
pub const GITHUB_CLIENT_ID: &str = match option_env!("OXIDE_GITHUB_CLIENT_ID") {
    Some(id) => id,
    None => "Ov23lijMecRFl7Yx1su7",
};
/// GitHub's REST API.
pub const GITHUB_API: &str = "https://api.github.com";
/// GitHub's website (device flow).
pub const GITHUB_WEB: &str = "https://github.com";

/// How long an import read from GitHub waits to be installed.
const IMPORT_TTL: Duration = Duration::from_secs(30 * 60);
/// Most bytes a repository's zip may have.
const MAX_ZIPBALL: u64 = 60 * 1024 * 1024;
/// The longest and the most waits GitHub can ask for during a push.
const MAX_WAIT_SECS: u64 = 120;
const MAX_WAITS: u32 = 10;
/// The mode of a normal file in a git tree.
const FILE_MODE: &str = "100644";

/// Errors from GitHub, in plain words.
#[derive(Debug, thiserror::Error)]
pub enum GitHubError {
    /// The account isn't signed in, or its token stopped working.
    #[error("{0}")]
    SignIn(String),
    /// GitHub has commits Oxide hasn't seen.
    #[error("GitHub has changes made elsewhere. Pull them first, or push yours on top.")]
    NotFastForward,
    /// GitHub answered with an error.
    #[error("{message}")]
    Http {
        status: u16,
        message: String,
        /// Seconds GitHub asks to wait before the next request.
        retry_after: Option<u64>,
    },
    /// GitHub couldn't be reached.
    #[error("Can't reach GitHub: {0}")]
    Offline(String),
    #[error("{0}")]
    Invalid(String),
    #[error(transparent)]
    Agent(#[from] AgentError),
    #[error(transparent)]
    Store(#[from] StoreError),
    #[error("Oxide couldn't keep the files from GitHub: {0}")]
    Io(#[from] std::io::Error),
}

impl GitHubError {
    fn status(&self) -> Option<u16> {
        match self {
            GitHubError::Http { status, .. } => Some(*status),
            _ => None,
        }
    }
}

type Result<T, E = GitHubError> = std::result::Result<T, E>;

fn invalid(msg: impl Into<String>) -> GitHubError {
    GitHubError::Invalid(msg.into())
}

fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| i64::try_from(d.as_millis()).unwrap_or(i64::MAX))
        .unwrap_or(0)
}

/// Percent-encodes a path (`/` kept) for a URL.
fn enc_path(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~' | b'/') {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

/// Percent-encodes one query value.
fn enc(s: &str) -> String {
    enc_path(s).replace('/', "%2F")
}

/// The first 7 characters of a commit hash.
pub fn short_sha(sha: &str) -> &str {
    sha.get(..7).unwrap_or(sha)
}

/// A device sign-in waiting for the user.
struct DeviceFlow {
    device_code: String,
    interval: u32,
    expires: Instant,
}

/// An import read from GitHub, linked to its repository when it is installed.
struct PendingLink {
    account: String,
    owner: String,
    repo: String,
    branch: String,
    sha: String,
    files: GitHubFiles,
    at: Instant,
}

/// A file in a commit's tree.
#[derive(Clone)]
struct TreeFile {
    path: String,
    sha: String,
    size: u64,
}

/// A commit's files: the app's, and what isn't the app's with why.
struct RemoteTree {
    files: Vec<TreeFile>,
    skipped: Vec<String>,
}

/// Where a local file's content is.
enum Content {
    Bytes(Vec<u8>),
    File(std::path::PathBuf),
}

struct LocalFile {
    sha: String,
    content: Content,
}

impl LocalFile {
    fn new(bytes: Vec<u8>) -> Self {
        Self {
            sha: git_blob_sha(&bytes),
            content: Content::Bytes(bytes),
        }
    }

    /// Its content now (a game's file may have changed since it was listed).
    async fn read(&self, path: &str) -> Result<Vec<u8>> {
        match &self.content {
            Content::Bytes(b) => Ok(b.clone()),
            Content::File(p) => tokio::fs::read(p)
                .await
                .map_err(|e| invalid(format!("{path} couldn't be read: {e}"))),
        }
    }
}

type LocalFiles = BTreeMap<String, LocalFile>;

/// What an app or a game has here, as a push sends it.
struct LocalTree {
    files: LocalFiles,
    /// Files that are here but don't go to GitHub, so they don't count as deleted.
    kept: BTreeSet<String>,
    /// Those the user should know about, with why.
    left_out: Vec<String>,
    from_draft: bool,
    /// The app's or the game's name.
    name: String,
    /// The README Oxide writes for it.
    readme: String,
}

/// GitHub for Utility Apps and games.
#[derive(Clone)]
pub struct GitHub {
    inner: Arc<Inner>,
    games: Option<Games>,
    /// Where the files a pull into a project's folder changes are kept, to undo it.
    undo: Option<std::path::PathBuf>,
}

struct Inner {
    builder: AppBuilder,
    secrets: Arc<dyn SecretStore>,
    http: reqwest::Client,
    api: String,
    web: String,
    client_id: String,
    flows: Mutex<HashMap<String, DeviceFlow>>,
    imports: Mutex<HashMap<String, PendingLink>>,
    /// Hashes of the games' files, so only what changed is read again.
    hashes: Mutex<HashMap<String, games::Hashes>>,
    /// Repositories read for the Games page's import, by token.
    game_imports: Mutex<HashMap<String, games::PendingGame>>,
}

impl GitHub {
    pub fn new(builder: AppBuilder, secrets: Arc<dyn SecretStore>) -> Self {
        Self::with_endpoints(builder, secrets, GITHUB_API, GITHUB_WEB, GITHUB_CLIENT_ID)
    }

    /// GitHub at other addresses (tests use a fake server).
    pub fn with_endpoints(
        builder: AppBuilder,
        secrets: Arc<dyn SecretStore>,
        api: &str,
        web: &str,
        client_id: &str,
    ) -> Self {
        let http = reqwest::Client::builder()
            .user_agent(format!("Oxide/{}", oxide_core::version()))
            .connect_timeout(Duration::from_secs(20))
            .timeout(Duration::from_secs(300))
            .build()
            .unwrap_or_default();
        Self {
            inner: Arc::new(Inner {
                builder,
                secrets,
                http,
                api: api.trim_end_matches('/').to_owned(),
                web: web.trim_end_matches('/').to_owned(),
                client_id: client_id.to_owned(),
                flows: Mutex::new(HashMap::new()),
                imports: Mutex::new(HashMap::new()),
                hashes: Mutex::new(HashMap::new()),
                game_imports: Mutex::new(HashMap::new()),
            }),
            games: None,
            undo: None,
        }
    }

    /// Creative Studio's games can go to GitHub too.
    pub fn with_games(mut self, games: Games) -> Self {
        self.games = Some(games);
        self
    }

    /// A project's folder can go to GitHub too; `undo`: a folder of Oxide's own.
    pub fn with_undo(mut self, undo: std::path::PathBuf) -> Self {
        self.undo = Some(undo);
        self
    }

    fn apps(&self) -> &UtilityApps {
        self.inner.builder.apps()
    }

    fn store(&self) -> &Store {
        self.apps().store()
    }

    // ---- HTTP ----

    /// Sends a request to the API and returns the JSON answer (`Null` for an empty one).
    async fn call(
        &self,
        token: Option<&Secret>,
        method: Method,
        path: &str,
        body: Option<Value>,
    ) -> Result<Value> {
        let bytes = self.call_bytes(token, method, path, body).await?;
        if bytes.is_empty() {
            return Ok(Value::Null);
        }
        serde_json::from_slice(&bytes)
            .map_err(|e| invalid(format!("GitHub sent an answer Oxide can't read: {e}")))
    }

    async fn call_bytes(
        &self,
        token: Option<&Secret>,
        method: Method,
        path: &str,
        body: Option<Value>,
    ) -> Result<Vec<u8>> {
        let url = if path.starts_with("http") {
            path.to_owned()
        } else {
            format!("{}{path}", self.inner.api)
        };
        let mut req = self
            .inner
            .http
            .request(method, &url)
            .header("Accept", "application/vnd.github+json")
            .header("X-GitHub-Api-Version", GITHUB_API_VERSION);
        if let Some(t) = token {
            req = req.bearer_auth(t.expose());
        }
        if let Some(b) = body {
            req = req.json(&b);
        }
        let resp = req.send().await.map_err(|e| {
            tracing::warn!(
                "GitHub request failed: {}",
                oxide_core::redact::redact_secrets(&e.to_string())
            );
            GitHubError::Offline(plain_net_error(&e))
        })?;
        let status = resp.status();
        let headers = resp.headers().clone();
        let bytes = resp
            .bytes()
            .await
            .map_err(|e| GitHubError::Offline(plain_net_error(&e)))?;
        if status.is_success() {
            return Ok(bytes.to_vec());
        }
        Err(http_error(status, &headers, &bytes))
    }

    /// A form POST to github.com (the device flow), answered in JSON.
    async fn web_form(&self, path: &str, form: &[(&str, &str)]) -> Result<Value> {
        let body = {
            let mut s = url::form_urlencoded::Serializer::new(String::new());
            for (k, v) in form {
                s.append_pair(k, v);
            }
            s.finish()
        };
        let resp = self
            .inner
            .http
            .post(format!("{}{path}", self.inner.web))
            .header("Accept", "application/json")
            .header("Content-Type", "application/x-www-form-urlencoded")
            .body(body)
            .send()
            .await
            .map_err(|e| GitHubError::Offline(plain_net_error(&e)))?;
        let status = resp.status();
        let headers = resp.headers().clone();
        let bytes = resp
            .bytes()
            .await
            .map_err(|e| GitHubError::Offline(plain_net_error(&e)))?;
        if !status.is_success() {
            if status == StatusCode::NOT_FOUND || status == StatusCode::UNAUTHORIZED {
                return Err(invalid(
                    "GitHub doesn't know Oxide's sign-in app (its client ID). Sign in with a \
                     personal access token instead.",
                ));
            }
            return Err(http_error(status, &headers, &bytes));
        }
        serde_json::from_slice(&bytes)
            .map_err(|e| invalid(format!("GitHub sent an answer Oxide can't read: {e}")))
    }

    // ---- accounts ----

    /// The signed-in accounts.
    pub async fn accounts(&self) -> Result<Vec<GitHubAccount>> {
        Ok(self.store().github_accounts().await?)
    }

    async fn token(&self, login: &str) -> Result<Option<Secret>> {
        if login.is_empty() {
            return Ok(None);
        }
        let secrets = self.inner.secrets.clone();
        let name = github_secret_name(login);
        tokio::task::spawn_blocking(move || secrets.get(&name))
            .await
            .map_err(|e| invalid(format!("the keychain failed: {e}")))?
            .map_err(|e| invalid(format!("The keychain couldn't be read: {e}")))
    }

    /// A request to GitHub's REST API as `login` (`None`: without signing in), for other
    /// parts of Oxide that talk to GitHub (bug reports, Phase 31).
    pub(crate) async fn api(
        &self,
        login: Option<&str>,
        method: Method,
        path: &str,
        body: Option<Value>,
    ) -> Result<Value> {
        let token = match login {
            Some(l) => Some(self.need_token(l).await?),
            None => None,
        };
        self.call(token.as_ref(), method, path, body).await
    }

    /// The account's token, or a “sign in” error.
    async fn need_token(&self, login: &str) -> Result<Secret> {
        if login.is_empty() {
            return Err(GitHubError::SignIn(
                "Choose a signed-in GitHub account first.".into(),
            ));
        }
        self.token(login)
            .await?
            .ok_or_else(|| GitHubError::SignIn(format!("Sign in to GitHub as {login} again.")))
    }

    /// Starts a device sign-in: the code to type at github.com/login/device.
    pub async fn sign_in_start(&self) -> Result<GitHubDeviceCode> {
        self.sign_in_start_scoped(GITHUB_SCOPES).await
    }

    /// A device sign-in asking for other scopes (the report dialog asks only for
    /// `public_repo`, Phase 31).
    pub async fn sign_in_start_scoped(&self, scope: &str) -> Result<GitHubDeviceCode> {
        let client_id = self.inner.client_id.clone();
        let v = self
            .web_form(
                "/login/device/code",
                &[("client_id", &client_id), ("scope", scope)],
            )
            .await?;
        if let Some(e) = v.get("error").and_then(Value::as_str) {
            return Err(invalid(device_error(e, &v)));
        }
        let s = |k: &str| v.get(k).and_then(Value::as_str).unwrap_or("").to_owned();
        let n = |k: &str, d: u64| v.get(k).and_then(Value::as_u64).unwrap_or(d);
        let device_code = s("device_code");
        if device_code.is_empty() {
            return Err(invalid("GitHub didn't send a sign-in code."));
        }
        let interval = u32::try_from(n("interval", 5)).unwrap_or(5).max(1);
        let expires_in = u32::try_from(n("expires_in", 900)).unwrap_or(900);
        let flow = uuid::Uuid::now_v7().to_string();
        {
            let mut flows = lock(&self.inner.flows);
            flows.retain(|_, f| f.expires > Instant::now());
            flows.insert(
                flow.clone(),
                DeviceFlow {
                    device_code,
                    interval,
                    expires: Instant::now() + Duration::from_secs(u64::from(expires_in)),
                },
            );
        }
        let uri = s("verification_uri");
        Ok(GitHubDeviceCode {
            flow,
            user_code: s("user_code"),
            verification_uri: if uri.is_empty() {
                format!("{}/login/device", self.inner.web)
            } else {
                uri
            },
            expires_in,
            interval,
        })
    }

    /// Asks GitHub once whether the user approved the sign-in.
    pub async fn sign_in_poll(&self, flow: &str) -> Result<GitHubSignInPoll> {
        let (device_code, interval) = {
            let flows = lock(&self.inner.flows);
            let f = flows
                .get(flow)
                .ok_or_else(|| invalid("The sign-in expired. Start it again."))?;
            (f.device_code.clone(), f.interval)
        };
        let client_id = self.inner.client_id.clone();
        let v = self
            .web_form(
                "/login/oauth/access_token",
                &[
                    ("client_id", &client_id),
                    ("device_code", &device_code),
                    ("grant_type", "urn:ietf:params:oauth:grant-type:device_code"),
                ],
            )
            .await?;
        if let Some(token) = v.get("access_token").and_then(Value::as_str) {
            lock(&self.inner.flows).remove(flow);
            let account = self
                .finish_sign_in(Secret::new(token), GitHubAuthKind::Device)
                .await?;
            return Ok(GitHubSignInPoll {
                account: Some(account),
                interval,
            });
        }
        match v.get("error").and_then(Value::as_str).unwrap_or("") {
            "authorization_pending" => Ok(GitHubSignInPoll {
                account: None,
                interval,
            }),
            "slow_down" => {
                let next = v
                    .get("interval")
                    .and_then(Value::as_u64)
                    .and_then(|i| u32::try_from(i).ok())
                    .unwrap_or(interval + 5);
                if let Some(f) = lock(&self.inner.flows).get_mut(flow) {
                    f.interval = next;
                }
                Ok(GitHubSignInPoll {
                    account: None,
                    interval: next,
                })
            }
            other => {
                lock(&self.inner.flows).remove(flow);
                Err(invalid(device_error(other, &v)))
            }
        }
    }

    /// Forgets a device sign-in the user cancelled.
    pub fn sign_in_cancel(&self, flow: &str) {
        lock(&self.inner.flows).remove(flow);
    }

    /// Signs in with a personal access token.
    pub async fn sign_in_token(&self, token: &str) -> Result<GitHubAccount> {
        let token = token.trim();
        if token.is_empty() {
            return Err(invalid("Paste a personal access token."));
        }
        self.finish_sign_in(Secret::new(token), GitHubAuthKind::Token)
            .await
            .map_err(|e| match e {
                GitHubError::SignIn(_) | GitHubError::Http { status: 401, .. } => invalid(
                    "GitHub didn't accept the token. Check that it was copied whole and hasn't \
                     expired.",
                ),
                other => other,
            })
    }

    /// Reads who the token belongs to, then keeps the token and the account.
    async fn finish_sign_in(&self, token: Secret, kind: GitHubAuthKind) -> Result<GitHubAccount> {
        let user = self.call(Some(&token), Method::GET, "/user", None).await?;
        let login = user
            .get("login")
            .and_then(Value::as_str)
            .filter(|l| !l.is_empty())
            .ok_or_else(|| invalid("GitHub didn't say who signed in."))?
            .to_owned();
        let name = user.get("name").and_then(Value::as_str).map(str::to_owned);
        // The window shows no remote images: the avatar is kept as a data URL.
        let avatar = match user.get("avatar_url").and_then(Value::as_str) {
            Some(url) => self.avatar(url).await,
            None => None,
        };
        let secrets = self.inner.secrets.clone();
        let key = github_secret_name(&login);
        tokio::task::spawn_blocking(move || secrets.set(&key, &token))
            .await
            .map_err(|e| invalid(format!("the keychain failed: {e}")))?
            .map_err(|e| invalid(format!("The token couldn't be saved in the keychain: {e}")))?;
        tracing::info!("signed in to GitHub as {login} ({})", kind.as_str());
        Ok(self
            .store()
            .save_github_account(&login, name.as_deref(), avatar.as_deref(), kind)
            .await?)
    }

    /// An avatar as a small `data:` URL (`None` when it can't be read).
    async fn avatar(&self, url: &str) -> Option<String> {
        let sep = if url.contains('?') { '&' } else { '?' };
        let resp = self
            .inner
            .http
            .get(format!("{url}{sep}s=64"))
            .timeout(Duration::from_secs(10))
            .send()
            .await
            .ok()?;
        if !resp.status().is_success() {
            return None;
        }
        let kind = resp
            .headers()
            .get("content-type")
            .and_then(|h| h.to_str().ok())
            .filter(|t| t.starts_with("image/"))
            .unwrap_or("image/png")
            .to_owned();
        let bytes = resp.bytes().await.ok()?;
        if bytes.is_empty() || bytes.len() > 256 * 1024 {
            return None;
        }
        Some(format!(
            "data:{kind};base64,{}",
            base64::engine::general_purpose::STANDARD.encode(&bytes)
        ))
    }

    /// Signs an account out: its token leaves the keychain. Linked apps keep their links and
    /// ask for a sign-in.
    pub async fn sign_out(&self, login: &str) -> Result<()> {
        let secrets = self.inner.secrets.clone();
        let key = github_secret_name(login);
        tokio::task::spawn_blocking(move || secrets.delete(&key))
            .await
            .map_err(|e| invalid(format!("the keychain failed: {e}")))?
            .map_err(|e| invalid(format!("The token couldn't be removed: {e}")))?;
        self.store().delete_github_account(login).await?;
        Ok(())
    }

    /// The keychain entries of the signed-in accounts (Settings → Data & privacy → Delete all).
    pub async fn secret_names(store: &Store) -> Vec<String> {
        store
            .github_accounts()
            .await
            .unwrap_or_default()
            .iter()
            .map(|a| github_secret_name(&a.login))
            .collect()
    }

    // ---- repositories ----

    /// Where the account can make repositories: itself, then its organizations.
    pub async fn owners(&self, account: &str) -> Result<Vec<GitHubOwner>> {
        let token = self.need_token(account).await?;
        self.call(Some(&token), Method::GET, "/user", None).await?;
        let avatar = self
            .accounts()
            .await?
            .into_iter()
            .find(|a| a.login == account)
            .and_then(|a| a.avatar_url);
        let mut out = vec![GitHubOwner {
            login: account.to_owned(),
            organization: false,
            avatar_url: avatar,
        }];
        let orgs = self
            .call(Some(&token), Method::GET, "/user/orgs?per_page=100", None)
            .await?;
        for o in orgs.as_array().into_iter().flatten() {
            if let Some(login) = o.get("login").and_then(Value::as_str) {
                out.push(GitHubOwner {
                    login: login.to_owned(),
                    organization: true,
                    avatar_url: None,
                });
            }
        }
        Ok(out)
    }

    /// The account's repositories, most recently updated first; `query` filters by name.
    pub async fn repos(&self, account: &str, query: &str) -> Result<Vec<GitHubRepo>> {
        let token = self.need_token(account).await?;
        let mut out = Vec::new();
        for page in 1..=3 {
            let v = self
                .call(
                    Some(&token),
                    Method::GET,
                    &format!(
                        "/user/repos?per_page=100&page={page}&sort=updated\
                         &affiliation=owner,collaborator,organization_member"
                    ),
                    None,
                )
                .await?;
            let list = v.as_array().cloned().unwrap_or_default();
            let n = list.len();
            out.extend(list.iter().filter_map(repo_of));
            if n < 100 {
                break;
            }
        }
        let q = query.trim().to_lowercase();
        if !q.is_empty() {
            out.retain(|r| {
                format!("{}/{}", r.owner, r.name)
                    .to_lowercase()
                    .contains(&q)
            });
        }
        Ok(out)
    }

    /// A repository's branches (the default one first).
    pub async fn branches(
        &self,
        account: &str,
        owner: &str,
        repo: &str,
    ) -> Result<Vec<GitHubBranch>> {
        let token = self.token(account).await?;
        let info = self.repo_info(token.as_ref(), owner, repo).await?;
        let default = info
            .get("default_branch")
            .and_then(Value::as_str)
            .unwrap_or("main")
            .to_owned();
        let v = self
            .call(
                token.as_ref(),
                Method::GET,
                &format!("/repos/{}/{}/branches?per_page=100", enc(owner), enc(repo)),
                None,
            )
            .await?;
        let mut out: Vec<GitHubBranch> = v
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|b| {
                Some(GitHubBranch {
                    name: b.get("name")?.as_str()?.to_owned(),
                    sha: b.get("commit")?.get("sha")?.as_str()?.to_owned(),
                })
            })
            .collect();
        out.sort_by_key(|b| b.name != default);
        Ok(out)
    }

    /// Whether a new repository can have this name: `None` when it can, else why not.
    pub async fn check_name(
        &self,
        account: &str,
        owner: &str,
        name: &str,
    ) -> Result<Option<String>> {
        let name = name.trim();
        if name.is_empty() {
            return Ok(Some("Give the repository a name.".into()));
        }
        if name.len() > 100
            || name == "."
            || name == ".."
            || !name
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
        {
            return Ok(Some(
                "Use letters, digits, dashes, underscores and dots.".into(),
            ));
        }
        let token = self.need_token(account).await?;
        match self.repo_info(Some(&token), owner, name).await {
            Ok(_) => Ok(Some(format!("{owner}/{name} already exists."))),
            Err(e) if e.status() == Some(404) => Ok(None),
            Err(e) => Err(e),
        }
    }

    async fn repo_info(&self, token: Option<&Secret>, owner: &str, repo: &str) -> Result<Value> {
        self.call(
            token,
            Method::GET,
            &format!("/repos/{}/{}", enc(owner), enc(repo)),
            None,
        )
        .await
        .map_err(|e| match e.status() {
            Some(404) => GitHubError::Http {
                status: 404,
                retry_after: None,
                message: format!(
                    "Oxide can't find {owner}/{repo} on GitHub. Check the name, or sign in with \
                     an account that can see it."
                ),
            },
            _ => e,
        })
    }

    /// The branch's latest commit; `None` when the branch doesn't exist (or the repository
    /// is empty).
    async fn branch_head(
        &self,
        token: Option<&Secret>,
        owner: &str,
        repo: &str,
        branch: &str,
    ) -> Result<Option<String>> {
        match self
            .call(
                token,
                Method::GET,
                &format!(
                    "/repos/{}/{}/branches/{}",
                    enc(owner),
                    enc(repo),
                    enc_path(branch)
                ),
                None,
            )
            .await
        {
            Ok(v) => Ok(v
                .get("commit")
                .and_then(|c| c.get("sha"))
                .and_then(Value::as_str)
                .map(str::to_owned)),
            Err(e) if e.status() == Some(404) => {
                // A branch that isn't there, or a repository that isn't (or can't be seen).
                self.repo_info(token, owner, repo).await?;
                Ok(None)
            }
            Err(e) => Err(e),
        }
    }

    /// A commit's tree: the app's files and the rest (skipped, with why). `app_id` says
    /// whether an app's or a game's rules hold.
    async fn remote_tree(
        &self,
        app_id: &str,
        token: Option<&Secret>,
        owner: &str,
        repo: &str,
        commit: &str,
    ) -> Result<RemoteTree> {
        let c = self
            .call(
                token,
                Method::GET,
                &format!("/repos/{}/{}/git/commits/{commit}", enc(owner), enc(repo)),
                None,
            )
            .await?;
        let tree = c
            .get("tree")
            .and_then(|t| t.get("sha"))
            .and_then(Value::as_str)
            .ok_or_else(|| invalid("GitHub didn't send the commit's files."))?;
        let t = self
            .call(
                token,
                Method::GET,
                &format!(
                    "/repos/{}/{}/git/trees/{tree}?recursive=1",
                    enc(owner),
                    enc(repo)
                ),
                None,
            )
            .await?;
        if t.get("truncated").and_then(Value::as_bool) == Some(true) {
            return Err(invalid("The repository has too many files for Oxide."));
        }
        let rules = Rules::of(app_id);
        let mut files = Vec::new();
        let mut skipped = Vec::new();
        let mut total = 0u64;
        for e in t
            .get("tree")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
        {
            let path = e.get("path").and_then(Value::as_str).unwrap_or("");
            let kind = e.get("type").and_then(Value::as_str).unwrap_or("");
            if kind == "tree" {
                continue;
            }
            if kind != "blob" {
                skipped.push(format!("{path} (a submodule)"));
                continue;
            }
            if e.get("mode").and_then(Value::as_str) == Some("120000") {
                skipped.push(format!("{path} (a link to another file)"));
                continue;
            }
            if !(rules.path)(path) {
                skipped.push(format!("{path} (not {} file)", rules.what));
                continue;
            }
            let size = e.get("size").and_then(Value::as_u64).unwrap_or(0);
            if size > rules.max_file {
                skipped.push(format!("{path} (larger than {} MB)", rules.max_file >> 20));
                continue;
            }
            if files.len() >= rules.max_files {
                skipped.push(format!(
                    "{path} (there are {} files already)",
                    rules.max_files
                ));
                continue;
            }
            total += size;
            if total > rules.max_total {
                return Err(invalid(format!(
                    "The branch's files are larger than {} MB.",
                    rules.max_total >> 20
                )));
            }
            files.push(TreeFile {
                path: path.to_owned(),
                sha: e
                    .get("sha")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_owned(),
                size,
            });
        }
        Ok(RemoteTree { files, skipped })
    }

    async fn blob(
        &self,
        token: Option<&Secret>,
        owner: &str,
        repo: &str,
        sha: &str,
    ) -> Result<Vec<u8>> {
        let v = self
            .call(
                token,
                Method::GET,
                &format!("/repos/{}/{}/git/blobs/{sha}", enc(owner), enc(repo)),
                None,
            )
            .await?;
        let content = v.get("content").and_then(Value::as_str).unwrap_or("");
        let clean: String = content.chars().filter(|c| !c.is_whitespace()).collect();
        base64::engine::general_purpose::STANDARD
            .decode(clean)
            .map_err(|_| invalid("GitHub sent a file Oxide can't read."))
    }

    // ---- the app's files ----

    /// The app's files as a push sends them: the draft (else the saved app), the app's
    /// files only, plus Oxide's README when the app has none. Returns whether they came from
    /// the draft, and the manifest.
    async fn local_tree(
        &self,
        app_id: &str,
        link: &GitHubLink,
        synced: &GitHubFiles,
    ) -> Result<LocalTree> {
        if let Some(id) = github_game(app_id) {
            return self.game_tree(id, synced).await;
        }
        if github_project(app_id).is_some() {
            return self.folder_tree(app_id, synced).await;
        }
        let apps = self.apps();
        let from_draft = apps.has_draft(app_id);
        let files = if from_draft {
            apps.draft_files(app_id).await?
        } else {
            apps.raw_files(app_id).await?
        };
        let manifest = manifest_of(&files)
            .map_err(|e| invalid(format!("The app can't go to GitHub: {e}.")))?;
        let mut tree: LocalFiles = files
            .into_iter()
            .filter(|(p, _)| github_app_path(p))
            .map(|(p, b)| (p, LocalFile::new(b)))
            .collect();
        let readme = github_readme(&manifest, &link.owner, &link.repo);
        if !tree.contains_key(GITHUB_README) {
            tree.insert(
                GITHUB_README.to_owned(),
                LocalFile::new(readme.clone().into_bytes()),
            );
        }
        Ok(LocalTree {
            files: tree,
            kept: BTreeSet::new(),
            left_out: Vec::new(),
            from_draft,
            name: manifest.name,
            readme,
        })
    }

    /// What changed in the app since the last sync.
    fn changes(tree: &LocalTree, synced: &GitHubFiles) -> Vec<CheckpointChange> {
        let mut out = Vec::new();
        for (path, file) in &tree.files {
            let lines = || match &file.content {
                Content::Bytes(b) => match std::str::from_utf8(b) {
                    Ok(t) => u32::try_from(t.lines().count()).unwrap_or(u32::MAX),
                    Err(_) => 1,
                },
                // Not read just to count them.
                Content::File(_) => 0,
            };
            match synced.get(path) {
                None => out.push(CheckpointChange {
                    path: path.clone(),
                    kind: FileChangeKind::Added,
                    added: lines(),
                    removed: 0,
                }),
                Some(h) if *h != file.sha => out.push(CheckpointChange {
                    path: path.clone(),
                    kind: FileChangeKind::Changed,
                    added: 0,
                    removed: 0,
                }),
                Some(_) => {}
            }
        }
        for path in synced.keys() {
            if !tree.files.contains_key(path) && !tree.kept.contains(path) {
                out.push(CheckpointChange {
                    path: path.clone(),
                    kind: FileChangeKind::Deleted,
                    added: 0,
                    removed: 0,
                });
            }
        }
        out.sort_by(|a, b| a.path.cmp(&b.path));
        out
    }

    /// The builder's requests since the last sync, as a commit message.
    async fn suggested_message(
        &self,
        app_id: &str,
        link: &GitHubLink,
        from_draft: bool,
        name: &str,
    ) -> String {
        let mut labels: Vec<String> = Vec::new();
        if let Some(id) = github_game(app_id) {
            labels = self.game_labels(id, link.synced_at).await;
        } else if from_draft && let Ok(list) = self.store().app_checkpoints(app_id).await {
            labels = list
                .into_iter()
                .rev()
                .filter(|c| c.kind == CheckpointKind::Model)
                .filter(|c| link.synced_at.is_none_or(|s| c.created_at > s))
                .map(|c| c.label)
                .collect();
        }
        github_commit_message(&labels, name, link.synced_at.is_none())
    }

    // ---- status ----

    /// The panel's state. With `refresh`, GitHub is asked for the branch's latest commit
    /// (one request); without, only the app's own changes are listed (the builder's dot).
    pub async fn status(&self, app_id: &str, refresh: bool) -> Result<GitHubStatus> {
        let Some((link, synced)) = self.store().app_github(app_id).await? else {
            return Ok(GitHubStatus {
                link: None,
                html_url: None,
                state: GitHubSyncState::NotLinked,
                changes: Vec::new(),
                remote_sha: None,
                message: String::new(),
                problem: None,
                from_draft: is_folder(app_id) || self.apps().has_draft(app_id),
                left_out: Vec::new(),
                undo_pull: None,
            });
        };
        let tree = self.local_tree(app_id, &link, &synced).await?;
        let changes = Self::changes(&tree, &synced);
        let message = self
            .suggested_message(app_id, &link, tree.from_draft, &tree.name)
            .await;
        let mut status = GitHubStatus {
            html_url: Some(link.html_url()),
            link: Some(link.clone()),
            state: GitHubSyncState::Unknown,
            changes,
            remote_sha: None,
            message,
            problem: None,
            from_draft: tree.from_draft,
            left_out: tree.left_out,
            undo_pull: self.undo_of(app_id),
        };
        if !refresh {
            return Ok(status);
        }
        let token = match self.token(&link.account).await {
            Ok(t) => t,
            Err(e) => {
                status.problem = Some(e.to_string());
                return Ok(status);
            }
        };
        if !link.account.is_empty() && token.is_none() {
            status.state = GitHubSyncState::SignedOut;
            status.problem = Some(format!("Sign in to GitHub as {} again.", link.account));
            return Ok(status);
        }
        match self
            .branch_head(token.as_ref(), &link.owner, &link.repo, &link.branch)
            .await
        {
            Ok(remote) => {
                status.remote_sha.clone_from(&remote);
                status.state = sync_state(&link, remote.as_deref(), !status.changes.is_empty());
            }
            Err(GitHubError::Http { status: 401, .. }) => {
                status.state = GitHubSyncState::SignedOut;
                status.problem = Some("Sign in to GitHub again: the token stopped working.".into());
            }
            Err(e) => status.problem = Some(e.to_string()),
        }
        Ok(status)
    }

    /// Changes the account an app's link uses.
    pub async fn set_account(&self, app_id: &str, account: &str) -> Result<GitHubStatus> {
        let (mut link, files) = self
            .store()
            .app_github(app_id)
            .await?
            .ok_or_else(|| not_linked(app_id))?;
        if !account.is_empty() && self.token(account).await?.is_none() {
            return Err(GitHubError::SignIn(format!(
                "Sign in to GitHub as {account} first."
            )));
        }
        link.account = account.to_owned();
        self.store().save_app_github(&link, &files).await?;
        self.status(app_id, true).await
    }

    /// Forgets the link (the repository stays on GitHub).
    pub async fn unlink(&self, app_id: &str) -> Result<()> {
        self.store().delete_app_github(app_id).await?;
        self.forget_undo(app_id);
        Ok(())
    }

    // ---- linking ----

    async fn check_app(&self, app_id: &str) -> Result<()> {
        if let Some(id) = github_game(app_id) {
            self.games()?.folder(id).await?;
            return Ok(());
        }
        if let Some(project) = github_project(app_id) {
            return self.check_folder(project, app_id).await;
        }
        if super::builtin::find(app_id).is_some() {
            return Err(invalid(
                "Built-in apps can't go to GitHub. Clone the app first, then link the copy.",
            ));
        }
        let apps = self.apps();
        if !apps.has_draft(app_id) && !apps.is_published(app_id) {
            return Err(AgentError::NotFound("app").into());
        }
        Ok(())
    }

    /// Makes a repository for the app (with a README, so it has a branch to commit on) and
    /// links the app to it. The first push replaces that README.
    pub async fn link_new(&self, app_id: &str, req: &GitHubNewRepo) -> Result<GitHubStatus> {
        self.check_app(app_id).await?;
        if let Some(problem) = self.check_name(&req.account, &req.owner, &req.name).await? {
            return Err(invalid(problem));
        }
        let token = self.need_token(&req.account).await?;
        let path = if req.owner == req.account {
            "/user/repos".to_owned()
        } else {
            format!("/orgs/{}/repos", enc(&req.owner))
        };
        let description: String = req.description.chars().take(350).collect();
        let created = self
            .call(
                Some(&token),
                Method::POST,
                &path,
                Some(json!({
                    "name": req.name.trim(),
                    "description": description,
                    "private": req.private,
                    "auto_init": true,
                })),
            )
            .await
            .map_err(|e| match e.status() {
                Some(422) => invalid(format!(
                    "GitHub refused the repository: {e} (does {}/{} exist already?)",
                    req.owner,
                    req.name.trim()
                )),
                Some(451) => {
                    invalid("GitHub blocked making the repository because of trade controls.")
                }
                _ => e,
            })?;
        let repo = created
            .get("name")
            .and_then(Value::as_str)
            .unwrap_or(req.name.trim())
            .to_owned();
        let owner = created
            .get("owner")
            .and_then(|o| o.get("login"))
            .and_then(Value::as_str)
            .unwrap_or(&req.owner)
            .to_owned();
        let branch = created
            .get("default_branch")
            .and_then(Value::as_str)
            .unwrap_or("main")
            .to_owned();
        // GitHub writes the first commit just after answering.
        let mut head = None;
        for attempt in 0..6 {
            head = self
                .branch_head(Some(&token), &owner, &repo, &branch)
                .await?;
            if head.is_some() {
                break;
            }
            tokio::time::sleep(Duration::from_millis(250 * (attempt + 1))).await;
        }
        tracing::info!("made the GitHub repository {owner}/{repo} for {app_id}");
        self.link_at(
            app_id,
            &req.account,
            &owner,
            &repo,
            &branch,
            Some(&token),
            head,
        )
        .await
    }

    /// What a branch holds, before linking an app to it.
    pub async fn inspect(
        &self,
        app_id: &str,
        account: &str,
        owner: &str,
        repo: &str,
        branch: &str,
    ) -> Result<GitHubBranchInfo> {
        let token = self.token(account).await?;
        let Some(head) = self
            .branch_head(token.as_ref(), owner, repo, branch)
            .await?
        else {
            return Ok(GitHubBranchInfo {
                files: 0,
                app_id: None,
                can_pull: false,
                empty: true,
            });
        };
        let tree = self
            .remote_tree(app_id, token.as_ref(), owner, repo, &head)
            .await?;
        if let Some(id) = github_game(app_id) {
            // A game comes back when the page that starts it is there.
            let entry = self.games()?.get(id).await?.entry;
            return Ok(GitHubBranchInfo {
                files: u32::try_from(tree.files.len()).unwrap_or(u32::MAX),
                can_pull: tree.files.iter().any(|f| f.path == entry),
                app_id: None,
                empty: false,
            });
        }
        if github_project(app_id).is_some() {
            return Ok(GitHubBranchInfo {
                files: u32::try_from(tree.files.len()).unwrap_or(u32::MAX),
                can_pull: true,
                app_id: None,
                empty: false,
            });
        }
        let mut found = None;
        if let Some(m) = tree.files.iter().find(|f| f.path == APP_MANIFEST)
            && let Ok(bytes) = self.blob(token.as_ref(), owner, repo, &m.sha).await
            && let Ok(manifest) = serde_json::from_slice::<AppManifest>(&bytes)
            && manifest.validate().is_ok()
        {
            found = Some(manifest.id);
        }
        Ok(GitHubBranchInfo {
            files: u32::try_from(tree.files.len()).unwrap_or(u32::MAX),
            can_pull: found.as_deref() == Some(app_id),
            app_id: found,
            empty: false,
        })
    }

    /// Links the app to a branch of an existing repository. The branch's files become the
    /// last synced state: the panel then lists what differs, and a push replaces them (a
    /// normal commit), or a pull brings them into the app.
    pub async fn link_existing(
        &self,
        app_id: &str,
        account: &str,
        owner: &str,
        repo: &str,
        branch: &str,
    ) -> Result<GitHubStatus> {
        self.check_app(app_id).await?;
        let token = self.need_token(account).await?;
        let branch = branch.trim();
        if branch.is_empty() {
            return Err(invalid("Choose a branch."));
        }
        let head = self.branch_head(Some(&token), owner, repo, branch).await?;
        self.link_at(app_id, account, owner, repo, branch, Some(&token), head)
            .await
    }

    #[allow(clippy::too_many_arguments)]
    async fn link_at(
        &self,
        app_id: &str,
        account: &str,
        owner: &str,
        repo: &str,
        branch: &str,
        token: Option<&Secret>,
        head: Option<String>,
    ) -> Result<GitHubStatus> {
        let mut files = GitHubFiles::new();
        if let Some(h) = &head {
            for f in self.remote_tree(app_id, token, owner, repo, h).await?.files {
                files.insert(f.path, f.sha);
            }
        }
        let link = GitHubLink {
            app_id: app_id.to_owned(),
            account: account.to_owned(),
            owner: owner.to_owned(),
            repo: repo.to_owned(),
            branch: branch.to_owned(),
            head_sha: head,
            synced_at: None,
        };
        self.store().save_app_github(&link, &files).await?;
        self.status(app_id, true).await
    }

    // ---- push ----

    /// Pushes the app: only the blobs that changed, a tree on the last pushed one, a commit
    /// on the last pushed commit (or, with `on_top`, on GitHub's latest), then the branch
    /// moves without force. Stops first when the files look like they hold keys (unless
    /// `anyway`).
    pub async fn push(&self, app_id: &str, req: &GitHubPushRequest) -> Result<GitHubPushOutcome> {
        let (mut link, synced) = self
            .store()
            .app_github(app_id)
            .await?
            .ok_or_else(|| not_linked(app_id))?;
        let token = self.need_token(&link.account).await?;
        let tree = self.local_tree(app_id, &link, &synced).await?;
        if !req.anyway {
            let keys = if is_folder(app_id) {
                games::key_hits_in(&tree, &synced).await?
            } else {
                let mut hits = Vec::new();
                for (path, f) in &tree.files {
                    if let Content::Bytes(b) = &f.content {
                        key_hits(path, b, &mut hits);
                    }
                }
                hits
            };
            if !keys.is_empty() {
                return Ok(GitHubPushOutcome {
                    pushed: None,
                    keys,
                    status: self.status(app_id, false).await?,
                });
            }
        }
        let message = if req.message.trim().is_empty() {
            format!("Update {}", tree.name)
        } else {
            req.message.trim().to_owned()
        };
        let (o, r) = (link.owner.clone(), link.repo.clone());
        let remote = self
            .branch_head(Some(&token), &o, &r, &link.branch)
            .await
            .map_err(|e| sign_in_on_401(e, &link.account))?;
        // The commit to build on, and the app's files in it.
        let (base, base_files, branch_exists) = match remote {
            Some(remote) if Some(&remote) == link.head_sha.as_ref() => (Some(remote), synced, true),
            Some(remote) if req.on_top || link.head_sha.is_none() => {
                let files = self.tree_hashes(app_id, &token, &o, &r, &remote).await?;
                (Some(remote), files, true)
            }
            Some(_) => return Err(GitHubError::NotFastForward),
            None => {
                let (base, files, exists) = self.start_branch(&token, &link, &tree.readme).await?;
                (Some(base), files, exists)
            }
        };
        let base = base.ok_or_else(|| invalid("GitHub has no commit to build on."))?;
        let mut local: GitHubFiles = tree
            .files
            .iter()
            .map(|(p, f)| (p.clone(), f.sha.clone()))
            .collect();
        // What isn't pushed from here stays as GitHub has it.
        for path in &tree.kept {
            if let Some(sha) = base_files.get(path) {
                local.insert(path.clone(), sha.clone());
            }
        }
        let known: std::collections::HashSet<&String> = base_files.values().collect();
        let mut entries = Vec::new();
        let mut sent = 0u32;
        for (path, file) in &tree.files {
            let hash = &file.sha;
            if base_files.get(path) == Some(hash) {
                continue;
            }
            let sha = if known.contains(hash) {
                hash.clone()
            } else {
                let bytes = file.read(path).await?;
                self.send_blob(&token, &o, &r, path, &bytes).await?
            };
            if sha != *hash {
                // It changed since the files were listed: what was sent is what was pushed.
                local.insert(path.clone(), sha.clone());
            }
            entries.push(json!({"path": path, "mode": FILE_MODE, "type": "blob", "sha": sha}));
            sent += 1;
        }
        for path in base_files.keys() {
            if !tree.files.contains_key(path) && !tree.kept.contains(path) {
                entries.push(json!({"path": path, "mode": FILE_MODE, "type": "blob", "sha": null}));
                sent += 1;
            }
        }
        if entries.is_empty() && branch_exists {
            // GitHub already has these files: only the link moves.
            link.head_sha = Some(base);
            link.synced_at = Some(now_ms());
            self.store().save_app_github(&link, &local).await?;
            return Ok(GitHubPushOutcome {
                pushed: None,
                keys: Vec::new(),
                status: self.status(app_id, true).await?,
            });
        }
        let sha = if entries.is_empty() {
            base
        } else {
            self.commit(&token, &o, &r, &base, entries, &message)
                .await?
        };
        let moved = if branch_exists {
            self.call(
                Some(&token),
                Method::PATCH,
                &format!(
                    "/repos/{}/{}/git/refs/heads/{}",
                    enc(&o),
                    enc(&r),
                    enc_path(&link.branch)
                ),
                Some(json!({"sha": sha, "force": false})),
            )
            .await
        } else {
            self.call(
                Some(&token),
                Method::POST,
                &format!("/repos/{}/{}/git/refs", enc(&o), enc(&r)),
                Some(json!({"ref": format!("refs/heads/{}", link.branch), "sha": sha})),
            )
            .await
        };
        match moved {
            Ok(_) => {}
            Err(e) if e.status() == Some(422) || e.status() == Some(409) => {
                return Err(GitHubError::NotFastForward);
            }
            Err(e) => return Err(e),
        }
        tracing::info!(
            "pushed {app_id} to {}/{}@{} ({} files)",
            o,
            r,
            short_sha(&sha),
            sent
        );
        link.head_sha = Some(sha.clone());
        link.synced_at = Some(now_ms());
        self.store().save_app_github(&link, &local).await?;
        // Undoing an older pull would now take back what was just pushed.
        self.forget_undo(app_id);
        let mut status = self.status(app_id, false).await?;
        status.state = GitHubSyncState::UpToDate;
        status.remote_sha = Some(sha.clone());
        Ok(GitHubPushOutcome {
            pushed: Some(GitHubPushed {
                url: format!("{}/commit/{sha}", link.html_url()),
                sha,
                files: sent,
            }),
            keys: Vec::new(),
            status,
        })
    }

    /// Sends a file's content; returns its hash. Many files at once can be more than GitHub
    /// takes in a minute: then this waits as long as GitHub asks.
    async fn send_blob(
        &self,
        token: &Secret,
        o: &str,
        r: &str,
        path: &str,
        bytes: &[u8],
    ) -> Result<String> {
        let url = format!("/repos/{}/{}/git/blobs", enc(o), enc(r));
        let mut waits = 0;
        loop {
            let body = json!({
                "content": base64::engine::general_purpose::STANDARD.encode(bytes),
                "encoding": "base64",
            });
            match self.call(Some(token), Method::POST, &url, Some(body)).await {
                Ok(v) => {
                    return Ok(match v.get("sha").and_then(Value::as_str) {
                        Some(s) => s.to_owned(),
                        None => git_blob_sha(bytes),
                    });
                }
                Err(GitHubError::Http {
                    retry_after: Some(secs),
                    ..
                }) if secs <= MAX_WAIT_SECS && waits < MAX_WAITS => {
                    waits += 1;
                    tracing::info!("GitHub asks to wait {secs} s before the next file");
                    tokio::time::sleep(Duration::from_secs(secs)).await;
                }
                Err(GitHubError::Http {
                    status: status @ (413 | 422),
                    message,
                    retry_after,
                }) => {
                    return Err(GitHubError::Http {
                        status,
                        message: format!("GitHub didn't take {path}: {message}"),
                        retry_after,
                    });
                }
                Err(e) => return Err(e),
            }
        }
    }

    /// A commit of `entries` (tree changes) on `base`.
    async fn commit(
        &self,
        token: &Secret,
        o: &str,
        r: &str,
        base: &str,
        entries: Vec<Value>,
        message: &str,
    ) -> Result<String> {
        let c = self
            .call(
                Some(token),
                Method::GET,
                &format!("/repos/{}/{}/git/commits/{base}", enc(o), enc(r)),
                None,
            )
            .await?;
        let base_tree = c
            .get("tree")
            .and_then(|t| t.get("sha"))
            .and_then(Value::as_str)
            .ok_or_else(|| invalid("GitHub didn't send the last commit's files."))?
            .to_owned();
        let t = self
            .call(
                Some(token),
                Method::POST,
                &format!("/repos/{}/{}/git/trees", enc(o), enc(r)),
                Some(json!({"base_tree": base_tree, "tree": entries})),
            )
            .await?;
        let new_tree = t
            .get("sha")
            .and_then(Value::as_str)
            .ok_or_else(|| invalid("GitHub didn't make the tree."))?
            .to_owned();
        let commit = self
            .call(
                Some(token),
                Method::POST,
                &format!("/repos/{}/{}/git/commits", enc(o), enc(r)),
                Some(json!({"message": message, "tree": new_tree, "parents": [base]})),
            )
            .await?;
        commit
            .get("sha")
            .and_then(Value::as_str)
            .map(str::to_owned)
            .ok_or_else(|| invalid("GitHub didn't make the commit."))
    }

    /// The app's files in a commit, by blob hash.
    async fn tree_hashes(
        &self,
        app_id: &str,
        token: &Secret,
        owner: &str,
        repo: &str,
        commit: &str,
    ) -> Result<GitHubFiles> {
        Ok(self
            .remote_tree(app_id, Some(token), owner, repo, commit)
            .await?
            .files
            .into_iter()
            .map(|f| (f.path, f.sha))
            .collect())
    }

    /// A commit for a branch that doesn't exist yet: the default branch's latest, or (an
    /// empty repository) a first commit with Oxide's README. Also says whether the branch
    /// exists now.
    async fn start_branch(
        &self,
        token: &Secret,
        link: &GitHubLink,
        readme: &str,
    ) -> Result<(String, GitHubFiles, bool)> {
        let (o, r) = (&link.owner, &link.repo);
        let info = self.repo_info(Some(token), o, r).await?;
        let default = info
            .get("default_branch")
            .and_then(Value::as_str)
            .unwrap_or("main")
            .to_owned();
        if default != link.branch
            && let Some(head) = self.branch_head(Some(token), o, r, &default).await?
        {
            let files = self.tree_hashes(&link.app_id, token, o, r, &head).await?;
            return Ok((head, files, false));
        }
        // An empty repository: GitHub's git database needs one commit first.
        let v = self
            .call(
                Some(token),
                Method::PUT,
                &format!("/repos/{}/{}/contents/{GITHUB_README}", enc(o), enc(r)),
                Some(json!({
                    "message": "Start the repository",
                    "content": base64::engine::general_purpose::STANDARD.encode(readme.as_bytes()),
                })),
            )
            .await?;
        let sha = v
            .get("commit")
            .and_then(|c| c.get("sha"))
            .and_then(Value::as_str)
            .ok_or_else(|| invalid("GitHub didn't start the repository."))?
            .to_owned();
        let mut files = GitHubFiles::new();
        files.insert(GITHUB_README.to_owned(), git_blob_sha(readme.as_bytes()));
        // The first commit made the default branch.
        Ok((sha, files, default == link.branch))
    }

    // ---- pull ----

    /// Pulls the branch's latest commit into the app: into the builder's draft as a
    /// checkpoint (Restore undoes it), else into the saved app. Files that aren't the app's
    /// are skipped and listed; a branch holding another app is refused.
    pub async fn pull(&self, app_id: &str) -> Result<GitHubPulled> {
        let (mut link, synced_before) = self
            .store()
            .app_github(app_id)
            .await?
            .ok_or_else(|| not_linked(app_id))?;
        let token = self.token(&link.account).await?;
        let (o, r) = (link.owner.clone(), link.repo.clone());
        let head = self
            .branch_head(token.as_ref(), &o, &r, &link.branch)
            .await
            .map_err(|e| sign_in_on_401(e, &link.account))?
            .ok_or_else(|| {
                invalid(format!(
                    "The branch {} has no commits on GitHub.",
                    link.branch
                ))
            })?;
        let remote = self
            .remote_tree(app_id, token.as_ref(), &o, &r, &head)
            .await?;
        if let Some(id) = github_game(app_id) {
            return self
                .pull_game(id, link, synced_before, token.as_ref(), head, remote)
                .await;
        }
        if github_project(app_id).is_some() {
            return self
                .pull_folder(app_id, link, synced_before, token.as_ref(), head, remote)
                .await;
        }
        let apps = self.apps();
        let from_draft = apps.has_draft(app_id);
        let current = if from_draft {
            apps.draft_files(app_id).await?
        } else {
            apps.raw_files(app_id).await?
        };
        let by_hash: HashMap<String, &Vec<u8>> =
            current.iter().map(|(_, b)| (git_blob_sha(b), b)).collect();
        let mut files: Vec<(String, Vec<u8>)> = Vec::new();
        let mut synced = GitHubFiles::new();
        for f in &remote.files {
            let bytes = match by_hash.get(&f.sha) {
                Some(b) => (*b).clone(),
                None => {
                    let b = self.blob(token.as_ref(), &o, &r, &f.sha).await?;
                    if b.len() as u64 != f.size && f.size != 0 {
                        tracing::warn!("{} came back with another size", f.path);
                    }
                    b
                }
            };
            synced.insert(f.path.clone(), f.sha.clone());
            files.push((f.path.clone(), bytes));
        }
        // Hidden files the app has (never on GitHub) stay.
        for (p, b) in &current {
            if !github_app_path(p) && !files.iter().any(|(q, _)| q == p) {
                files.push((p.clone(), b.clone()));
            }
        }
        files.sort_by(|a, b| a.0.cmp(&b.0));
        let manifest = manifest_of(&files).map_err(|e| {
            invalid(format!(
                "The branch doesn't hold an app Oxide can use: {e}."
            ))
        })?;
        if manifest.id != app_id {
            return Err(invalid(format!(
                "The branch holds another app (“{}”), so it can't be pulled into this one.",
                manifest.id
            )));
        }
        // Oxide's own README stays Oxide's; a README edited on GitHub becomes the app's.
        let had_readme = current.iter().any(|(p, _)| p == GITHUB_README);
        if !had_readme
            && let Some(pos) = files.iter().position(|(p, _)| p == GITHUB_README)
            && files[pos].1 == github_readme(&manifest, &o, &r).as_bytes()
        {
            files.remove(pos);
        }
        let count = u32::try_from(files.len()).unwrap_or(u32::MAX);
        let mut checkpoint = None;
        let label = format!("Pulled from GitHub ({})", short_sha(&head));
        if from_draft {
            let builder = &self.inner.builder;
            builder
                .checkpoint(app_id, "Before pulling from GitHub", CheckpointKind::Manual)
                .await?;
            apps.write_draft(app_id, files).await?;
            checkpoint = builder
                .checkpoint(app_id, &label, CheckpointKind::Manual)
                .await?
                .map(|c| c.id);
            builder.notify_draft_changed(app_id);
        } else {
            apps.write_app(app_id, files).await?;
        }
        tracing::info!("pulled {}/{}@{} into {app_id}", o, r, short_sha(&head));
        link.head_sha = Some(head.clone());
        link.synced_at = Some(now_ms());
        self.store().save_app_github(&link, &synced).await?;
        let mut status = self.status(app_id, false).await?;
        status.remote_sha = Some(head.clone());
        status.state = sync_state(&link, Some(&head), !status.changes.is_empty());
        Ok(GitHubPulled {
            sha: head,
            files: count,
            skipped: remote.skipped,
            checkpoint,
            status,
        })
    }

    // ---- diff ----

    /// One changed file: its last synced version (read from GitHub now) and the app's.
    pub async fn file_diff(&self, app_id: &str, path: &str) -> Result<GitHubFileDiff> {
        let (link, synced) = self
            .store()
            .app_github(app_id)
            .await?
            .ok_or_else(|| not_linked(app_id))?;
        let tree = self.local_tree(app_id, &link, &synced).await?;
        let after = match tree.files.get(path) {
            Some(f) => Some(f.read(path).await?),
            None => None,
        };
        if after
            .as_deref()
            .is_some_and(|b| std::str::from_utf8(b).is_err())
        {
            // Nothing to compare, so the old version isn't asked for.
            return Ok(GitHubFileDiff {
                path: path.to_owned(),
                before: None,
                after: None,
                binary: true,
            });
        }
        let before = match synced.get(path) {
            Some(sha) => {
                let token = self.token(&link.account).await?;
                Some(
                    self.blob(token.as_ref(), &link.owner, &link.repo, sha)
                        .await?,
                )
            }
            None => None,
        };
        let text = |b: Option<Vec<u8>>| -> (Option<String>, bool) {
            match b {
                None => (None, false),
                Some(b) => match String::from_utf8(b) {
                    Ok(s) => (Some(s), false),
                    Err(_) => (None, true),
                },
            }
        };
        let (before, b1) = text(before);
        let (after, b2) = text(after);
        Ok(GitHubFileDiff {
            path: path.to_owned(),
            before,
            after,
            binary: b1 || b2,
        })
    }

    // ---- import ----

    /// A repository's details, and the first account that can see it (`""`: a public one that
    /// needs none).
    async fn find_repo(&self, owner: &str, repo: &str) -> Result<(String, Option<Secret>, Value)> {
        let mut candidates: Vec<String> = self
            .accounts()
            .await?
            .into_iter()
            .map(|a| a.login)
            .collect();
        candidates.push(String::new());
        let mut found = None;
        let mut last = None;
        for account in candidates {
            let token = self.token(&account).await?;
            if !account.is_empty() && token.is_none() {
                continue;
            }
            match self.repo_info(token.as_ref(), owner, repo).await {
                Ok(info) => {
                    found = Some((account, token, info));
                    break;
                }
                Err(e) if matches!(e.status(), Some(401 | 403 | 404)) => last = Some(e),
                Err(e) => return Err(e),
            }
        }
        found.ok_or_else(|| last.unwrap_or_else(|| invalid("The repository can't be read.")))
    }

    /// Reads an app from GitHub (`owner/repo`, `@branch`, or an address) for the import
    /// preview. Public repositories need no sign-in; private ones are read with a
    /// signed-in account that can see them. Installing the import links the app.
    pub async fn import(&self, spec: &str) -> Result<AppImportPreview> {
        let (owner, repo, branch) = parse_github_repo(spec).ok_or_else(|| {
            invalid("Type the repository as owner/name, owner/name@branch or its GitHub address.")
        })?;
        let (account, token, info) = self.find_repo(&owner, &repo).await?;
        let branch = branch.unwrap_or_else(|| {
            info.get("default_branch")
                .and_then(Value::as_str)
                .unwrap_or("main")
                .to_owned()
        });
        let sha = self
            .branch_head(token.as_ref(), &owner, &repo, &branch)
            .await?
            .ok_or_else(|| invalid(format!("{owner}/{repo} has no branch “{branch}”.")))?;
        let zip = self
            .call_bytes(
                token.as_ref(),
                Method::GET,
                &format!("/repos/{}/{}/zipball/{sha}", enc(&owner), enc(&repo)),
                None,
            )
            .await?;
        if zip.len() as u64 > MAX_ZIPBALL {
            return Err(invalid("The repository is too large to be a Utility App."));
        }
        let (mut files, _skipped) = tokio::task::spawn_blocking(move || unzip_repo(&zip))
            .await
            .map_err(|e| invalid(format!("reading the repository failed: {e}")))?
            .map_err(|e| invalid(format!("This isn't an app Oxide can import: {e}.")))?;
        let synced: GitHubFiles = files
            .iter()
            .map(|(p, b)| (p.clone(), git_blob_sha(b)))
            .collect();
        if let Ok(m) = manifest_of(&files)
            && let Some(pos) = files.iter().position(|(p, _)| p == GITHUB_README)
            && files[pos].1 == github_readme(&m, &owner, &repo).as_bytes()
        {
            files.remove(pos);
        }
        let preview = self.apps().preview_files(files)?;
        let mut imports = lock(&self.inner.imports);
        imports.retain(|_, p| p.at.elapsed() < IMPORT_TTL);
        imports.insert(
            preview.token.clone(),
            PendingLink {
                account,
                owner,
                repo,
                branch,
                sha,
                files: synced,
                at: Instant::now(),
            },
        );
        Ok(preview)
    }

    /// After an import from GitHub was installed: links the app to its repository. Does
    /// nothing for other imports.
    pub async fn finish_import(&self, token: &str, app_id: &str) -> Result<()> {
        let Some(p) = lock(&self.inner.imports).remove(token) else {
            return Ok(());
        };
        let link = GitHubLink {
            app_id: app_id.to_owned(),
            account: p.account,
            owner: p.owner,
            repo: p.repo,
            branch: p.branch,
            head_sha: Some(p.sha),
            synced_at: Some(now_ms()),
        };
        self.store().save_app_github(&link, &p.files).await?;
        Ok(())
    }
}

/// Which files of a repository are an app's or a game's.
struct Rules {
    path: fn(&str) -> bool,
    what: &'static str,
    max_file: u64,
    max_files: usize,
    max_total: u64,
}

impl Rules {
    fn of(app_id: &str) -> Self {
        if github_game(app_id).is_some() {
            return games::RULES;
        }
        if github_project(app_id).is_some() {
            return projects::RULES;
        }
        Self {
            path: github_app_path,
            what: "an app",
            max_file: MAX_APP_FILE_BYTES,
            max_files: MAX_APP_FILES,
            max_total: MAX_APP_BYTES,
        }
    }
}

fn not_linked(app_id: &str) -> GitHubError {
    invalid(if github_game(app_id).is_some() {
        "The game isn't linked to GitHub."
    } else if github_project(app_id).is_some() {
        "The folder isn't linked to GitHub."
    } else {
        "The app isn't linked to GitHub."
    })
}

/// Its files are a folder of the user's: a game's or a project's.
fn is_folder(app_id: &str) -> bool {
    github_game(app_id).is_some() || github_project(app_id).is_some()
}

/// How the app and the branch compare.
fn sync_state(link: &GitHubLink, remote: Option<&str>, local_changed: bool) -> GitHubSyncState {
    let remote_changed = remote.is_some() && remote != link.head_sha.as_deref();
    match (local_changed, remote_changed) {
        (false, false) => GitHubSyncState::UpToDate,
        (true, false) => GitHubSyncState::Ahead,
        (false, true) => GitHubSyncState::Behind,
        (true, true) => GitHubSyncState::Diverged,
    }
}

fn sign_in_on_401(e: GitHubError, account: &str) -> GitHubError {
    match e.status() {
        Some(401) => GitHubError::SignIn(format!(
            "Sign in to GitHub{} again: the token stopped working.",
            if account.is_empty() {
                String::new()
            } else {
                format!(" as {account}")
            }
        )),
        _ => e,
    }
}

/// A repository from GitHub's JSON.
fn repo_of(v: &Value) -> Option<GitHubRepo> {
    Some(GitHubRepo {
        owner: v.get("owner")?.get("login")?.as_str()?.to_owned(),
        name: v.get("name")?.as_str()?.to_owned(),
        private: v.get("private").and_then(Value::as_bool).unwrap_or(false),
        description: v
            .get("description")
            .and_then(Value::as_str)
            .map(str::to_owned),
        default_branch: v
            .get("default_branch")
            .and_then(Value::as_str)
            .unwrap_or("main")
            .to_owned(),
        html_url: v
            .get("html_url")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_owned(),
    })
}

/// Lines of a text file that look like they hold a key or a token.
fn key_hits(path: &str, bytes: &[u8], out: &mut Vec<GitHubKeyHit>) {
    let Ok(text) = std::str::from_utf8(bytes) else {
        return;
    };
    for (i, line) in text.lines().enumerate() {
        if let Some(prefix) = oxide_core::redact::find_key_prefix(line) {
            out.push(GitHubKeyHit {
                path: path.to_owned(),
                line: u32::try_from(i + 1).unwrap_or(u32::MAX),
                prefix: prefix.to_owned(),
            });
        }
    }
}

/// A plain-words message for an error answer.
fn http_error(status: StatusCode, headers: &HeaderMap, body: &[u8]) -> GitHubError {
    let v: Value = serde_json::from_slice(body).unwrap_or(Value::Null);
    let said = v
        .get("message")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_owned();
    let header = |n: &str| {
        headers
            .get(n)
            .and_then(|h| h.to_str().ok())
            .map(str::to_owned)
    };
    let code = status.as_u16();
    let retry_after = matches!(code, 403 | 429)
        .then(|| {
            header("retry-after")
                .and_then(|s| s.trim().parse().ok())
                .or_else(|| {
                    said.to_lowercase()
                        .contains("secondary rate limit")
                        .then_some(60)
                })
        })
        .flatten();
    let message = match code {
        401 => "Sign in to GitHub again: the token stopped working.".to_owned(),
        403 | 429 => {
            if let Some(sso) = header("x-github-sso") {
                let url = sso
                    .split(';')
                    .find_map(|p| p.trim().strip_prefix("url="))
                    .unwrap_or("")
                    .to_owned();
                let org = url
                    .split("/orgs/")
                    .nth(1)
                    .and_then(|s| s.split('/').next())
                    .unwrap_or("the organization")
                    .to_owned();
                if url.is_empty() {
                    format!("Authorize Oxide for {org} on GitHub (single sign-on), then try again.")
                } else {
                    format!(
                        "Authorize Oxide for {org} on GitHub (single sign-on): {url} — then try again."
                    )
                }
            } else if header("x-ratelimit-remaining").as_deref() == Some("0")
                || said.to_lowercase().contains("rate limit")
            {
                let reset = header("x-ratelimit-reset")
                    .and_then(|r| r.parse::<i64>().ok())
                    .map(|r| {
                        let mins = ((r * 1000 - now_ms()) / 60_000).max(0) + 1;
                        format!(" It resets in about {mins} min.")
                    })
                    .unwrap_or_default();
                format!(
                    "GitHub's limit on requests is used up.{reset} Signed-in requests have a \
                     higher limit."
                )
            } else if said.is_empty() {
                "GitHub refused the request (the account may lack permission).".to_owned()
            } else {
                format!("GitHub refused the request: {said}")
            }
        }
        404 => "GitHub doesn't have that (or the account can't see it).".to_owned(),
        409 if said.to_lowercase().contains("empty") => "The repository is empty.".to_owned(),
        451 => "GitHub blocked this because of trade controls.".to_owned(),
        _ => {
            let detail = v
                .get("errors")
                .and_then(Value::as_array)
                .and_then(|e| e.first())
                .and_then(|e| e.get("message").and_then(Value::as_str))
                .map(|m| format!(" ({m})"))
                .unwrap_or_default();
            if said.is_empty() {
                format!("GitHub answered {code}.")
            } else {
                format!("GitHub answered {code}: {said}{detail}")
            }
        }
    };
    GitHubError::Http {
        status: code,
        message,
        retry_after,
    }
}

fn plain_net_error(e: &reqwest::Error) -> String {
    if e.is_timeout() {
        "it took too long to answer.".to_owned()
    } else if e.is_connect() {
        "no connection (check the network).".to_owned()
    } else {
        oxide_core::redact::redact_secrets(&e.to_string()).into_owned()
    }
}

fn device_error(code: &str, v: &Value) -> String {
    match code {
        "expired_token" => "The code expired. Start the sign-in again.".to_owned(),
        "access_denied" => "The sign-in was cancelled on GitHub.".to_owned(),
        "device_flow_disabled" => {
            "Oxide's GitHub sign-in app doesn't allow device sign-in. Use a personal access \
             token instead."
                .to_owned()
        }
        "incorrect_client_credentials" | "unauthorized_client" => {
            "GitHub doesn't know Oxide's sign-in app (its client ID). Sign in with a personal \
             access token instead."
                .to_owned()
        }
        _ => {
            let d = v
                .get("error_description")
                .and_then(Value::as_str)
                .unwrap_or(code);
            format!("GitHub's sign-in failed: {d}")
        }
    }
}

type Files = Vec<(String, Vec<u8>)>;

/// A repository's zip (GitHub's zipball: one top folder): the app's files, and the others
/// with why they were left out.
fn unzip_repo(bytes: &[u8]) -> Result<(Files, Vec<String>), String> {
    use oxide_mcp::archive::{read_entries, read_entry};
    let mut cursor = Cursor::new(bytes);
    let entries = read_entries(&mut cursor).map_err(|e| e.to_string())?;
    let files: Vec<_> = entries.iter().filter(|e| !e.is_dir()).collect();
    // GitHub's zip holds everything in `<owner>-<repo>-<sha>/`.
    let prefix = match files.first().and_then(|e| e.name.split_once('/')) {
        Some((top, _)) if files.iter().all(|e| e.name.starts_with(&format!("{top}/"))) => {
            format!("{top}/")
        }
        _ => String::new(),
    };
    let mut out = Vec::new();
    let mut skipped = Vec::new();
    let mut total = 0u64;
    for e in files {
        let rel = e.name.strip_prefix(&prefix).unwrap_or(&e.name);
        if !github_app_path(rel) {
            skipped.push(format!("{rel} (not an app file)"));
            continue;
        }
        if e.size > MAX_APP_FILE_BYTES {
            skipped.push(format!("{rel} (larger than 2 MB)"));
            continue;
        }
        if out.len() >= MAX_APP_FILES {
            return Err("it has more than 200 files".into());
        }
        total += e.size;
        if total > MAX_APP_BYTES {
            return Err("it is larger than 20 MB".into());
        }
        let data = read_entry(&mut cursor, e, MAX_APP_FILE_BYTES).map_err(|e| e.to_string())?;
        out.push((rel.to_owned(), data));
    }
    out.sort_by(|a, b| a.0.cmp(&b.0));
    Ok((out, skipped))
}

#[cfg(test)]
#[path = "github_tests.rs"]
mod tests;
