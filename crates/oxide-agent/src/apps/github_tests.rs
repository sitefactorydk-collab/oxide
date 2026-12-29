//! Utility Apps on GitHub against a fake GitHub: an in-memory git database (blobs, trees,
//! commits, branches) behind the REST endpoints Oxide uses, plus the device flow.

use std::collections::{BTreeMap, HashMap};
use std::sync::{Arc, Mutex};

use base64::Engine;
use oxide_core::{
    APP_MANIFEST, CheckpointKind, FileChangeKind, GITHUB_README, GitHubNewRepo, GitHubPushRequest,
    GitHubSyncState, git_blob_sha, github_secret_name,
};
use oxide_store::{MemorySecrets, Secret, SecretStore, Store};
use serde_json::{Value, json};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};

use super::*;
use crate::apps::builder::{BuilderSink, NoBuilderSink};

#[path = "github_games_tests.rs"]
mod games_tests;
#[path = "github_projects_tests.rs"]
mod projects_tests;

const MODEL: &str = "lmstudio/fake-model";

// ---- the fake GitHub ----

struct Commit {
    tree: String,
    parents: Vec<String>,
}

struct Repo {
    private: bool,
    default_branch: String,
    refs: BTreeMap<String, String>,
}

#[derive(Default)]
struct State {
    base: String,
    /// token → login
    tokens: HashMap<String, String>,
    repos: BTreeMap<String, Repo>,
    blobs: HashMap<String, Vec<u8>>,
    /// tree sha → path → blob sha
    trees: HashMap<String, BTreeMap<String, String>>,
    commits: HashMap<String, Commit>,
    counter: u64,
    /// Answers to `login/oauth/access_token`, in order.
    device: Vec<Value>,
    /// Requests as "METHOD path".
    log: Vec<String>,
    /// The next ref update is refused (someone pushed in between).
    race: bool,
    /// So many more blobs are refused with "wait 0 s".
    busy: u32,
    /// A file GitHub's zip has with other line endings.
    crlf: Option<String>,
}

impl State {
    fn tree_sha(&mut self, files: BTreeMap<String, String>) -> String {
        let key: String = files.iter().map(|(p, s)| format!("{p}:{s};")).collect();
        let sha = git_blob_sha(format!("tree {key}").as_bytes());
        self.trees.insert(sha.clone(), files);
        sha
    }

    fn commit(&mut self, tree: String, parents: Vec<String>) -> String {
        self.counter += 1;
        let sha = git_blob_sha(format!("commit {} {tree} {parents:?}", self.counter).as_bytes());
        self.commits.insert(sha.clone(), Commit { tree, parents });
        sha
    }

    fn files_at(&self, commit: &str) -> BTreeMap<String, String> {
        self.commits
            .get(commit)
            .and_then(|c| self.trees.get(&c.tree))
            .cloned()
            .unwrap_or_default()
    }

    /// Makes a commit on a branch that changes files (`None` deletes), as if done on GitHub.
    fn edit(&mut self, repo: &str, branch: &str, changes: &[(&str, Option<&[u8]>)]) -> String {
        let head = self.repos[repo].refs.get(branch).cloned();
        let mut files = head
            .as_deref()
            .map(|h| self.files_at(h))
            .unwrap_or_default();
        for (p, c) in changes {
            match c {
                Some(bytes) => {
                    let sha = git_blob_sha(bytes);
                    self.blobs.insert(sha.clone(), bytes.to_vec());
                    files.insert((*p).to_owned(), sha);
                }
                None => {
                    files.remove(*p);
                }
            }
        }
        let tree = self.tree_sha(files);
        let sha = self.commit(tree, head.into_iter().collect());
        self.repos
            .get_mut(repo)
            .expect("repo")
            .refs
            .insert(branch.to_owned(), sha.clone());
        sha
    }

    fn is_ancestor(&self, old: &str, new: &str) -> bool {
        let mut stack = vec![new.to_owned()];
        while let Some(c) = stack.pop() {
            if c == old {
                return true;
            }
            if let Some(x) = self.commits.get(&c) {
                stack.extend(x.parents.iter().cloned());
            }
        }
        false
    }
}

struct FakeGitHub {
    base: String,
    state: Arc<Mutex<State>>,
}

impl FakeGitHub {
    fn s(&self) -> std::sync::MutexGuard<'_, State> {
        self.state.lock().expect("lock")
    }

    fn add_user(&self, login: &str, token: &str) {
        self.s().tokens.insert(token.into(), login.into());
    }

    fn add_repo(&self, full: &str, private: bool, files: &[(&str, &[u8])]) -> String {
        let mut s = self.s();
        s.repos.insert(
            full.into(),
            Repo {
                private,
                default_branch: "main".into(),
                refs: BTreeMap::new(),
            },
        );
        let changes: Vec<(&str, Option<&[u8]>)> =
            files.iter().map(|(p, b)| (*p, Some(*b))).collect();
        s.edit(full, "main", &changes)
    }

    fn head(&self, full: &str, branch: &str) -> Option<String> {
        self.s().repos.get(full)?.refs.get(branch).cloned()
    }

    fn files(&self, full: &str, branch: &str) -> BTreeMap<String, Vec<u8>> {
        let s = self.s();
        let head = s.repos[full].refs[branch].clone();
        s.files_at(&head)
            .into_iter()
            .map(|(p, sha)| (p, s.blobs[&sha].clone()))
            .collect()
    }

    fn log(&self) -> Vec<String> {
        self.s().log.clone()
    }

    fn clear_log(&self) {
        self.s().log.clear();
    }

    fn count(&self, what: &str) -> usize {
        self.log().iter().filter(|l| l.starts_with(what)).count()
    }
}

async fn fake_github() -> FakeGitHub {
    let listener = TcpListener::bind("127.0.0.1:0").await.expect("binds");
    let base = format!("http://{}", listener.local_addr().expect("addr"));
    let state = Arc::new(Mutex::new(State {
        base: base.clone(),
        ..State::default()
    }));
    let st = state.clone();
    tokio::spawn(async move {
        while let Ok((sock, _)) = listener.accept().await {
            let st = st.clone();
            tokio::spawn(async move {
                let _ = serve(sock, st).await;
            });
        }
    });
    FakeGitHub { base, state }
}

async fn serve(mut sock: TcpStream, state: Arc<Mutex<State>>) -> std::io::Result<()> {
    let mut buf = Vec::new();
    let mut chunk = [0u8; 8192];
    let head_end = loop {
        let n = sock.read(&mut chunk).await?;
        if n == 0 {
            return Ok(());
        }
        buf.extend_from_slice(&chunk[..n]);
        if let Some(i) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
            break i + 4;
        }
    };
    let head = String::from_utf8_lossy(&buf[..head_end]).into_owned();
    let header = |name: &str| {
        head.lines().find_map(|l| {
            let (k, v) = l.split_once(':')?;
            k.trim()
                .eq_ignore_ascii_case(name)
                .then(|| v.trim().to_owned())
        })
    };
    let len: usize = header("content-length")
        .and_then(|v| v.parse().ok())
        .unwrap_or(0);
    while buf.len() < head_end + len {
        let n = sock.read(&mut chunk).await?;
        if n == 0 {
            break;
        }
        buf.extend_from_slice(&chunk[..n]);
    }
    let body = buf[head_end..].to_vec();
    let first = head.lines().next().unwrap_or("").to_owned();
    let mut parts = first.split(' ');
    let method = parts.next().unwrap_or("").to_owned();
    let target = parts.next().unwrap_or("").to_owned();
    let token = header("authorization").and_then(|v| v.strip_prefix("Bearer ").map(str::to_owned));
    let (status, headers, body) = {
        let mut s = state.lock().expect("lock");
        s.log.push(format!("{method} {target}"));
        route(&mut s, &method, &target, token.as_deref(), &body)
    };
    let mut out = format!(
        "HTTP/1.1 {status}\r\nConnection: close\r\nContent-Length: {}\r\n",
        body.len()
    );
    for (k, v) in headers {
        out.push_str(&format!("{k}: {v}\r\n"));
    }
    out.push_str("\r\n");
    sock.write_all(out.as_bytes()).await?;
    sock.write_all(&body).await?;
    sock.flush().await
}

type Answer = (String, Vec<(String, String)>, Vec<u8>);

fn ok(v: Value) -> Answer {
    (
        "200 OK".into(),
        vec![("Content-Type".into(), "application/json".into())],
        v.to_string().into_bytes(),
    )
}

fn err(status: &str, msg: &str) -> Answer {
    (
        status.into(),
        vec![("Content-Type".into(), "application/json".into())],
        json!({ "message": msg }).to_string().into_bytes(),
    )
}

fn route(s: &mut State, method: &str, target: &str, token: Option<&str>, body: &[u8]) -> Answer {
    let path = target.split_once('?').map_or(target, |(p, _)| p);
    let form: HashMap<String, String> = url::form_urlencoded::parse(body).into_owned().collect();
    let json_body: Value = serde_json::from_slice(body).unwrap_or(Value::Null);
    let user = token.and_then(|t| s.tokens.get(t).cloned());
    if token.is_some() && user.is_none() {
        return err("401 Unauthorized", "Bad credentials");
    }
    let seg: Vec<&str> = path.trim_start_matches('/').split('/').collect();
    match (method, seg.as_slice()) {
        ("POST", ["login", "device", "code"]) => {
            if form.get("client_id").map(String::as_str) != Some("test-client") {
                return err("404 Not Found", "Not Found");
            }
            ok(json!({
                "device_code": "dev-123",
                "user_code": "ABCD-1234",
                "verification_uri": format!("{}/login/device", s.base),
                "expires_in": 900,
                "interval": 5,
            }))
        }
        ("POST", ["login", "oauth", "access_token"]) => {
            assert_eq!(form.get("device_code").map(String::as_str), Some("dev-123"));
            if s.device.is_empty() {
                return ok(json!({"error": "authorization_pending"}));
            }
            ok(s.device.remove(0))
        }
        ("GET", ["user"]) => match &user {
            Some(u) => ok(json!({
                "login": u,
                "name": format!("{u} name"),
                "avatar_url": format!("{}/avatars/{u}", s.base),
            })),
            None => err("401 Unauthorized", "Requires authentication"),
        },
        ("GET", ["user", "orgs"]) => ok(json!([{"login": "acme"}])),
        ("GET", ["avatars", _]) => (
            "200 OK".into(),
            vec![("Content-Type".into(), "image/png".into())],
            b"\x89PNG fake".to_vec(),
        ),
        ("GET", ["user", "repos"]) => {
            let u = user.unwrap_or_default();
            let list: Vec<Value> = s
                .repos
                .iter()
                .filter(|(full, _)| full.starts_with(&format!("{u}/")))
                .map(|(full, r)| {
                    let (o, n) = full.split_once('/').unwrap_or(("", ""));
                    json!({"name": n, "owner": {"login": o}, "private": r.private,
                        "default_branch": r.default_branch,
                        "html_url": format!("https://github.com/{full}")})
                })
                .collect();
            ok(Value::Array(list))
        }
        ("POST", ["user", "repos"]) | ("POST", ["orgs", _, "repos"]) => {
            let owner = if seg[0] == "orgs" {
                seg[1].to_owned()
            } else {
                user.clone().unwrap_or_default()
            };
            let name = json_body["name"].as_str().unwrap_or("").to_owned();
            let full = format!("{owner}/{name}");
            if s.repos.contains_key(&full) {
                return err("422 Unprocessable Entity", "Repository creation failed.");
            }
            s.repos.insert(
                full.clone(),
                Repo {
                    private: json_body["private"].as_bool().unwrap_or(false),
                    default_branch: "main".into(),
                    refs: BTreeMap::new(),
                },
            );
            if json_body["auto_init"].as_bool() == Some(true) {
                let readme = format!("# {name}\n");
                s.edit(&full, "main", &[("README.md", Some(readme.as_bytes()))]);
            }
            ok(
                json!({"name": name, "owner": {"login": owner}, "default_branch": "main",
                "private": json_body["private"],
                "html_url": format!("https://github.com/{full}")}),
            )
        }
        (_, ["repos", o, r, rest @ ..]) => {
            if *r == "sso" {
                return (
                    "403 Forbidden".into(),
                    vec![(
                        "X-GitHub-SSO".into(),
                        "required; url=https://github.com/orgs/acme/sso?authorization_request=x"
                            .into(),
                    )],
                    json!({"message": "Resource protected by organization SAML enforcement."})
                        .to_string()
                        .into_bytes(),
                );
            }
            if *r == "limited" {
                return (
                    "403 Forbidden".into(),
                    vec![
                        ("x-ratelimit-remaining".into(), "0".into()),
                        ("x-ratelimit-reset".into(), "4102444800".into()),
                    ],
                    json!({"message": "API rate limit exceeded"})
                        .to_string()
                        .into_bytes(),
                );
            }
            let full = format!("{o}/{r}");
            let Some(repo) = s.repos.get(&full) else {
                return err("404 Not Found", "Not Found");
            };
            if repo.private && user.as_deref() != Some(*o) {
                return err("404 Not Found", "Not Found");
            }
            let empty = repo.refs.is_empty();
            repo_route(s, method, &full, rest, &json_body, empty)
        }
        ("GET", ["codeload", rest @ ..]) => {
            // The zipball's redirect target: `codeload/<owner>/<repo>/<sha>`.
            let (repo, sha) = (format!("{}-{}", rest[0], rest[1]), rest[2].to_owned());
            let files: BTreeMap<String, Vec<u8>> = s
                .files_at(&sha)
                .into_iter()
                .map(|(p, b)| (p, s.blobs[&b].clone()))
                .collect();
            let top = format!("{repo}-{}/", &sha[..7]);
            let mut zip = oxide_mcp::archive::ZipWriter::new(Vec::new(), 0);
            for (p, mut b) in files {
                if s.crlf.as_ref() == Some(&p) {
                    b.push(b'\r');
                }
                zip.add(&format!("{top}{p}"), &b).expect("zips");
            }
            (
                "200 OK".into(),
                vec![("Content-Type".into(), "application/zip".into())],
                zip.finish().expect("zips"),
            )
        }
        _ => err("404 Not Found", "Not Found"),
    }
}

fn repo_route(
    s: &mut State,
    method: &str,
    full: &str,
    rest: &[&str],
    body: &Value,
    empty: bool,
) -> Answer {
    let git_empty = || err("409 Conflict", "Git Repository is empty.");
    match (method, rest) {
        ("GET", []) => {
            let r = &s.repos[full];
            ok(
                json!({"name": full.split('/').nth(1), "default_branch": r.default_branch,
                "private": r.private, "html_url": format!("https://github.com/{full}")}),
            )
        }
        ("GET", ["branches"]) => ok(Value::Array(
            s.repos[full]
                .refs
                .iter()
                .map(|(b, sha)| json!({"name": b, "commit": {"sha": sha}}))
                .collect(),
        )),
        ("GET", ["branches", branch @ ..]) => match s.repos[full].refs.get(&branch.join("/")) {
            Some(sha) => ok(json!({"name": branch.join("/"), "commit": {"sha": sha}})),
            None => err("404 Not Found", "Branch not found"),
        },
        ("GET", ["git", "commits", sha]) => match s.commits.get(*sha) {
            Some(c) => ok(json!({"sha": sha, "tree": {"sha": c.tree}})),
            None if empty => git_empty(),
            None => err("404 Not Found", "Not Found"),
        },
        ("GET", ["git", "trees", sha]) => match s.trees.get(*sha) {
            Some(t) => {
                let tree: Vec<Value> = t
                    .iter()
                    .map(|(p, b)| {
                        json!({"path": p, "mode": "100644", "type": "blob", "sha": b,
                            "size": s.blobs[b].len()})
                    })
                    .collect();
                ok(json!({"sha": sha, "truncated": false, "tree": tree}))
            }
            None => err("404 Not Found", "Not Found"),
        },
        ("GET", ["git", "blobs", sha]) => match s.blobs.get(*sha) {
            Some(b) => {
                // GitHub wraps the base64 at 60 characters.
                let enc = base64::engine::general_purpose::STANDARD.encode(b);
                let wrapped: Vec<String> = enc
                    .as_bytes()
                    .chunks(60)
                    .map(|c| String::from_utf8_lossy(c).into_owned())
                    .collect();
                ok(
                    json!({"sha": sha, "encoding": "base64", "content": wrapped.join("\n"),
                    "size": b.len()}),
                )
            }
            None => err("404 Not Found", "Not Found"),
        },
        ("POST", ["git", "blobs"]) if empty => git_empty(),
        ("POST", ["git", "blobs"]) if s.busy > 0 => {
            s.busy -= 1;
            let mut a = err("403 Forbidden", "You have exceeded a secondary rate limit.");
            a.1.push(("Retry-After".into(), "0".into()));
            a
        }
        ("POST", ["git", "blobs"]) => {
            let bytes = base64::engine::general_purpose::STANDARD
                .decode(body["content"].as_str().unwrap_or(""))
                .expect("base64");
            let sha = git_blob_sha(&bytes);
            s.blobs.insert(sha.clone(), bytes);
            ok(json!({ "sha": sha }))
        }
        ("POST", ["git", "trees"]) => {
            let mut files = body["base_tree"]
                .as_str()
                .and_then(|t| s.trees.get(t).cloned())
                .unwrap_or_default();
            for e in body["tree"].as_array().into_iter().flatten() {
                let path = e["path"].as_str().expect("path").to_owned();
                match e["sha"].as_str() {
                    Some(sha) => {
                        assert!(s.blobs.contains_key(sha), "unknown blob {sha} for {path}");
                        files.insert(path, sha.to_owned());
                    }
                    None => {
                        files.remove(&path);
                    }
                }
            }
            let sha = s.tree_sha(files);
            ok(json!({ "sha": sha }))
        }
        ("POST", ["git", "commits"]) => {
            let tree = body["tree"].as_str().expect("tree").to_owned();
            let parents: Vec<String> = body["parents"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(|p| p.as_str().map(str::to_owned))
                .collect();
            let sha = s.commit(tree, parents);
            ok(json!({ "sha": sha }))
        }
        ("PATCH", ["git", "refs", "heads", branch @ ..]) => {
            let branch = branch.join("/");
            let new = body["sha"].as_str().expect("sha").to_owned();
            assert_eq!(body["force"], json!(false), "never a force push");
            let old = s.repos[full].refs.get(&branch).cloned();
            if s.race || old.as_ref().is_some_and(|o| !s.is_ancestor(o, &new)) {
                s.race = false;
                return err("422 Unprocessable Entity", "Update is not a fast forward");
            }
            s.repos
                .get_mut(full)
                .expect("repo")
                .refs
                .insert(branch, new.clone());
            ok(json!({"object": {"sha": new}}))
        }
        ("POST", ["git", "refs"]) => {
            let r = body["ref"].as_str().expect("ref");
            let branch = r.strip_prefix("refs/heads/").expect("a branch").to_owned();
            if s.repos[full].refs.contains_key(&branch) {
                return err("422 Unprocessable Entity", "Reference already exists");
            }
            let sha = body["sha"].as_str().expect("sha").to_owned();
            s.repos
                .get_mut(full)
                .expect("repo")
                .refs
                .insert(branch, sha.clone());
            ok(json!({"object": {"sha": sha}}))
        }
        ("PUT", ["contents", path]) => {
            let bytes = base64::engine::general_purpose::STANDARD
                .decode(body["content"].as_str().unwrap_or(""))
                .expect("base64");
            let branch = s.repos[full].default_branch.clone();
            let sha = s.edit(full, &branch, &[(path, Some(&bytes))]);
            ok(json!({"commit": {"sha": sha}}))
        }
        ("GET", ["zipball", sha]) => (
            "302 Found".into(),
            vec![(
                "Location".into(),
                format!("{}/codeload/{full}/{sha}", s.base),
            )],
            Vec::new(),
        ),
        _ => err("404 Not Found", "Not Found"),
    }
}

// ---- fixture ----

#[derive(Default)]
struct Changes(Mutex<Vec<String>>);

impl BuilderSink for Changes {
    fn draft_changed(&self, app_id: &str) {
        self.0.lock().expect("lock").push(app_id.to_owned());
    }
    fn preview_request(&self, _: &str, _: &str, _: oxide_core::PreviewRequestKind) {}
}

struct Fixture {
    _dir: tempfile::TempDir,
    store: Store,
    secrets: Arc<dyn SecretStore>,
    builder: AppBuilder,
    gh: GitHub,
    fake: FakeGitHub,
    changes: Arc<Changes>,
}

async fn fixture() -> Fixture {
    let dir = tempfile::tempdir().expect("tempdir");
    let store = Store::open_in_memory().await.expect("store");
    let secrets: Arc<dyn SecretStore> = Arc::new(MemorySecrets::default());
    let apps = UtilityApps::new(dir.path().join("apps"), store.clone(), secrets.clone());
    let builder = AppBuilder::new(apps);
    let changes = Arc::new(Changes::default());
    builder.set_sink(changes.clone());
    let fake = fake_github().await;
    fake.add_user("octo", "gho_octotoken");
    fake.add_user("other", "ghp_othertoken");
    let gh = GitHub::with_endpoints(
        builder.clone(),
        secrets.clone(),
        &fake.base,
        &fake.base,
        "test-client",
    );
    Fixture {
        _dir: dir,
        store,
        secrets,
        builder,
        gh,
        fake,
        changes,
    }
}

fn push_req(message: &str, on_top: bool, anyway: bool) -> GitHubPushRequest {
    GitHubPushRequest {
        message: message.into(),
        on_top,
        anyway,
    }
}

impl Fixture {
    async fn sign_in(&self) {
        self.gh
            .sign_in_token("gho_octotoken")
            .await
            .expect("signs in");
    }

    /// A new app open in the builder (`new-app`).
    async fn app(&self) -> String {
        let d = self.builder.open(None, MODEL).await.expect("opens");
        d.app.manifest.id
    }

    async fn write(&self, id: &str, path: &str, text: &str) {
        self.builder.save_file(id, path, text).await.expect("saves");
    }

    async fn link_new(&self, id: &str) -> GitHubStatus {
        self.gh
            .link_new(
                id,
                &GitHubNewRepo {
                    account: "octo".into(),
                    owner: "octo".into(),
                    name: id.into(),
                    description: "An app".into(),
                    private: true,
                },
            )
            .await
            .expect("links")
    }

    async fn push(&self, id: &str, msg: &str) -> GitHubPushOutcome {
        self.gh
            .push(id, &push_req(msg, false, false))
            .await
            .expect("pushes")
    }

    async fn push_err(&self, id: &str) -> String {
        self.gh
            .push(id, &push_req("x", false, false))
            .await
            .expect_err("fails")
            .to_string()
    }
}

fn kinds(s: &GitHubStatus) -> Vec<(String, FileChangeKind)> {
    s.changes.iter().map(|c| (c.path.clone(), c.kind)).collect()
}

const APP_V2: &str = "export default function App() { return null; }\n";

// ---- tests ----

#[tokio::test]
async fn the_device_flow_waits_slows_down_and_signs_in() {
    let f = fixture().await;
    let code = f.gh.sign_in_start().await.expect("starts");
    assert_eq!(code.user_code, "ABCD-1234");
    assert_eq!(code.interval, 5);
    assert!(code.verification_uri.ends_with("/login/device"));
    f.fake.s().device = vec![
        json!({"error": "authorization_pending"}),
        json!({"error": "slow_down", "interval": 10}),
        json!({"access_token": "gho_octotoken", "token_type": "bearer", "scope": "repo,read:org"}),
    ];
    let p = f.gh.sign_in_poll(&code.flow).await.expect("polls");
    assert!(p.account.is_none());
    assert_eq!(p.interval, 5);
    let p = f.gh.sign_in_poll(&code.flow).await.expect("polls");
    assert_eq!(p.interval, 10);
    let p = f.gh.sign_in_poll(&code.flow).await.expect("polls");
    let account = p.account.expect("signed in");
    assert_eq!(account.login, "octo");
    assert_eq!(account.kind, oxide_core::GitHubAuthKind::Device);
    assert!(
        account
            .avatar_url
            .as_deref()
            .is_some_and(|a| a.starts_with("data:image/png;base64,")),
        "{:?}",
        account.avatar_url
    );
    assert_eq!(
        f.secrets
            .get(&github_secret_name("octo"))
            .expect("reads")
            .map(|s| s.expose().to_owned()),
        Some("gho_octotoken".to_owned())
    );
    // The flow is used up.
    assert!(f.gh.sign_in_poll(&code.flow).await.is_err());
    // The token never shows in what the commands return.
    let json = serde_json::to_string(&f.gh.accounts().await.expect("lists")).expect("json");
    assert!(!json.contains("gho_"));
}

#[tokio::test]
async fn a_denied_or_expired_sign_in_says_so() {
    let f = fixture().await;
    for (error, words) in [("access_denied", "cancelled"), ("expired_token", "expired")] {
        let code = f.gh.sign_in_start().await.expect("starts");
        f.fake.s().device = vec![json!({ "error": error })];
        let e = f.gh.sign_in_poll(&code.flow).await.expect_err("fails");
        assert!(e.to_string().contains(words), "{e}");
    }
    // An unknown client ID: the token sign-in is suggested.
    let other = GitHub::with_endpoints(
        f.builder.clone(),
        f.secrets.clone(),
        &f.fake.base,
        &f.fake.base,
        "nope",
    );
    let e = other.sign_in_start().await.expect_err("fails");
    assert!(e.to_string().contains("personal access token"), "{e}");
}

#[tokio::test]
async fn a_token_signs_in_and_signing_out_removes_it() {
    let f = fixture().await;
    let e = f.gh.sign_in_token("ghp_wrong").await.expect_err("refused");
    assert!(e.to_string().contains("didn't accept the token"), "{e}");
    let a =
        f.gh.sign_in_token(" ghp_othertoken ")
            .await
            .expect("signs in");
    assert_eq!(a.login, "other");
    assert_eq!(a.kind, oxide_core::GitHubAuthKind::Token);
    f.sign_in().await;
    let logins: Vec<String> =
        f.gh.accounts()
            .await
            .expect("ok")
            .into_iter()
            .map(|a| a.login)
            .collect();
    assert_eq!(logins.len(), 2);
    let mut names = GitHub::secret_names(&f.store).await;
    names.sort();
    assert_eq!(
        names,
        vec!["github:octo".to_owned(), "github:other".to_owned()]
    );
    let owners = f.gh.owners("octo").await.expect("owners");
    assert_eq!(owners[0].login, "octo");
    assert!(owners[1].organization);
    f.gh.sign_out("other").await.expect("signs out");
    assert!(f.secrets.get("github:other").expect("reads").is_none());
    assert_eq!(f.gh.accounts().await.expect("ok").len(), 1);
}

#[tokio::test]
async fn a_new_repository_gets_the_app_and_oxides_readme_on_the_first_push() {
    let f = fixture().await;
    f.sign_in().await;
    let id = f.app().await;
    assert_eq!(
        f.gh.check_name("octo", "octo", &id).await.expect("checks"),
        None
    );
    assert!(
        f.gh.check_name("octo", "octo", "bad name")
            .await
            .expect("checks")
            .is_some()
    );
    let status = f.link_new(&id).await;
    let link = status.link.clone().expect("linked");
    assert_eq!(
        (
            link.owner.as_str(),
            link.repo.as_str(),
            link.branch.as_str()
        ),
        ("octo", id.as_str(), "main")
    );
    assert!(f.fake.s().repos[&format!("octo/{id}")].private);
    // The README GitHub made is replaced; the app's files are added.
    assert_eq!(status.state, GitHubSyncState::Ahead);
    let k = kinds(&status);
    assert!(
        k.contains(&(GITHUB_README.to_owned(), FileChangeKind::Changed)),
        "{k:?}"
    );
    assert!(
        k.contains(&(APP_MANIFEST.to_owned(), FileChangeKind::Added)),
        "{k:?}"
    );
    assert_eq!(status.message, "Add New app");
    assert!(
        f.gh.check_name("octo", "octo", &id)
            .await
            .expect("checks")
            .is_some()
    );
    let repos = f.gh.repos("octo", "new").await.expect("repos");
    assert_eq!(repos.len(), 1);

    let out = f.push(&id, "First version").await;
    let pushed = out.pushed.expect("pushed");
    assert!(pushed.url.ends_with(&pushed.sha));
    assert_eq!(out.status.state, GitHubSyncState::UpToDate);
    assert!(out.status.changes.is_empty());
    let files = f.fake.files(&format!("octo/{id}"), "main");
    let readme = String::from_utf8(files[GITHUB_README].clone()).expect("text");
    assert!(readme.starts_with("# New app"), "{readme}");
    assert!(readme.contains(&format!("`octo/{id}`")));
    let draft = f.builder.apps().draft_files(&id).await.expect("draft");
    for (p, b) in &draft {
        assert_eq!(&files[p], b, "{p}");
    }
    // Oxide's README isn't one of the app's files.
    assert!(!draft.iter().any(|(p, _)| p == GITHUB_README));
    let refreshed = f.gh.status(&id, true).await.expect("status");
    assert_eq!(refreshed.state, GitHubSyncState::UpToDate);
}

#[tokio::test]
async fn a_push_sends_only_changed_files_and_deletions() {
    let f = fixture().await;
    f.sign_in().await;
    let id = f.app().await;
    f.write(&id, "lib/old.ts", "export const old = 1;\n").await;
    f.link_new(&id).await;
    f.push(&id, "First").await;
    // Nothing to push.
    let again = f.push(&id, "Again").await;
    assert!(again.pushed.is_none());
    assert_eq!(again.status.state, GitHubSyncState::UpToDate);

    f.write(&id, "lib/new.ts", "export const n = 2;\n").await;
    f.builder
        .delete_file(&id, "lib/old.ts")
        .await
        .expect("deletes");
    let st = f.gh.status(&id, false).await.expect("status");
    assert_eq!(
        kinds(&st),
        vec![
            ("lib/new.ts".to_owned(), FileChangeKind::Added),
            ("lib/old.ts".to_owned(), FileChangeKind::Deleted)
        ]
    );
    f.fake.clear_log();
    let out = f.push(&id, "Add new, drop old").await;
    assert_eq!(out.pushed.expect("pushed").files, 2);
    assert_eq!(
        f.fake.count(&format!("POST /repos/octo/{id}/git/blobs")),
        1,
        "{:?}",
        f.fake.log()
    );
    let files = f.fake.files(&format!("octo/{id}"), "main");
    assert!(files.contains_key("lib/new.ts"));
    assert!(!files.contains_key("lib/old.ts"));
    // The diff of a changed file reads the pushed version from GitHub.
    f.write(&id, "lib/new.ts", "export const n = 3;\n").await;
    let d = f.gh.file_diff(&id, "lib/new.ts").await.expect("diff");
    assert_eq!(d.before.as_deref(), Some("export const n = 2;\n"));
    assert_eq!(d.after.as_deref(), Some("export const n = 3;\n"));
    let same = f.gh.file_diff(&id, APP_MANIFEST).await.expect("diff");
    assert_eq!(same.before, same.after);
}

#[tokio::test]
async fn the_status_tells_each_state_apart() {
    let f = fixture().await;
    let id = f.app().await;
    assert_eq!(
        f.gh.status(&id, true).await.expect("ok").state,
        GitHubSyncState::NotLinked
    );
    f.sign_in().await;
    f.link_new(&id).await;
    f.push(&id, "First").await;
    let full = format!("octo/{id}");
    assert_eq!(
        f.gh.status(&id, true).await.expect("ok").state,
        GitHubSyncState::UpToDate
    );
    f.write(&id, "App.tsx", APP_V2).await;
    assert_eq!(
        f.gh.status(&id, true).await.expect("ok").state,
        GitHubSyncState::Ahead
    );
    // Without asking GitHub, the changes are still listed.
    let quiet = f.gh.status(&id, false).await.expect("ok");
    assert_eq!(quiet.state, GitHubSyncState::Unknown);
    assert_eq!(quiet.changes.len(), 1);
    f.fake
        .s()
        .edit(&full, "main", &[("NOTES.md", Some(b"notes\n"))]);
    let both = f.gh.status(&id, true).await.expect("ok");
    assert_eq!(both.state, GitHubSyncState::Diverged);
    assert_eq!(both.remote_sha, f.fake.head(&full, "main"));
    // Signed out: the link stays and asks for a sign-in.
    f.gh.sign_out("octo").await.expect("signs out");
    let out = f.gh.status(&id, true).await.expect("ok");
    assert_eq!(out.state, GitHubSyncState::SignedOut);
    assert!(out.link.is_some());
    // An unreachable GitHub: the problem is said, the changes are still there.
    f.sign_in().await;
    let offline = GitHub::with_endpoints(
        f.builder.clone(),
        f.secrets.clone(),
        "http://127.0.0.1:9",
        "http://127.0.0.1:9",
        "x",
    );
    let st = offline.status(&id, true).await.expect("ok");
    assert_eq!(st.state, GitHubSyncState::Unknown);
    assert!(
        st.problem
            .expect("a problem")
            .starts_with("Can't reach GitHub")
    );
    assert_eq!(st.changes.len(), 1);
}

#[tokio::test]
async fn github_changes_are_pulled_into_the_draft_as_a_checkpoint() {
    let f = fixture().await;
    f.sign_in().await;
    let id = f.app().await;
    f.link_new(&id).await;
    f.push(&id, "First").await;
    let full = format!("octo/{id}");
    let big = vec![b'x'; 3 * 1024 * 1024];
    f.fake.s().edit(
        &full,
        "main",
        &[
            ("README.md", Some(b"# My README\n")),
            (".github/workflows/ci.yml", Some(b"on: push\n")),
            ("assets/huge.bin", Some(&big)),
        ],
    );
    let st = f.gh.status(&id, true).await.expect("ok");
    assert_eq!(st.state, GitHubSyncState::Behind);
    f.changes.0.lock().expect("lock").clear();
    let pulled = f.gh.pull(&id).await.expect("pulls");
    assert_eq!(pulled.status.state, GitHubSyncState::UpToDate);
    assert!(
        pulled
            .skipped
            .iter()
            .any(|s| s.starts_with(".github/workflows/ci.yml")),
        "{:?}",
        pulled.skipped
    );
    assert!(
        pulled
            .skipped
            .iter()
            .any(|s| s.contains("larger than 2 MB"))
    );
    let draft = f.builder.apps().draft_files(&id).await.expect("draft");
    let readme = draft
        .iter()
        .find(|(p, _)| p == GITHUB_README)
        .expect("the README is the app's now");
    assert_eq!(readme.1, b"# My README\n");
    assert_eq!(*f.changes.0.lock().expect("lock"), vec![id.clone()]);
    let cps = f.builder.checkpoints(&id).await.expect("checkpoints");
    assert!(
        cps[0].label.starts_with("Pulled from GitHub ("),
        "{}",
        cps[0].label
    );
    assert_eq!(Some(cps[0].id.clone()), pulled.checkpoint);
    // Restore undoes it.
    f.builder.restore(&id, &cps[1].id).await.expect("restores");
    let draft = f.builder.apps().draft_files(&id).await.expect("draft");
    assert!(!draft.iter().any(|(p, _)| p == GITHUB_README));
    // What GitHub keeps for itself stays there after the next push.
    f.write(&id, "App.tsx", APP_V2).await;
    let out = f.push(&id, "Change").await;
    assert!(out.pushed.is_some());
    let files = f.fake.files(&full, "main");
    assert!(files.contains_key(".github/workflows/ci.yml"));
    assert!(files.contains_key("assets/huge.bin"));
}

#[tokio::test]
async fn a_branch_with_another_app_is_not_pulled() {
    let f = fixture().await;
    f.sign_in().await;
    let id = f.app().await;
    f.fake.add_repo(
        "octo/other",
        false,
        &[
            (APP_MANIFEST, br#"{"id":"something-else","name":"Else"}"#),
            ("App.tsx", b"export default () => null;\n"),
        ],
    );
    let branches =
        f.gh.branches("octo", "octo", "other")
            .await
            .expect("branches");
    assert_eq!(branches[0].name, "main");
    let info =
        f.gh.inspect(&id, "octo", "octo", "other", "main")
            .await
            .expect("inspects");
    assert_eq!(info.files, 2);
    assert_eq!(info.app_id.as_deref(), Some("something-else"));
    assert!(!info.can_pull);
    let st =
        f.gh.link_existing(&id, "octo", "octo", "other", "main")
            .await
            .expect("links");
    // The branch's files are the last synced state: the app's differ.
    assert_eq!(st.state, GitHubSyncState::Ahead);
    let e = f.gh.pull(&id).await.expect_err("refused");
    assert!(e.to_string().contains("another app"), "{e}");
    // Replacing them is a normal commit.
    let before = f.fake.head("octo/other", "main").expect("head");
    let out = f.push(&id, "Replace with New app").await;
    assert!(out.pushed.is_some());
    let s = f.fake.s();
    let head = s.repos["octo/other"].refs["main"].clone();
    assert_eq!(s.commits[&head].parents, vec![before]);
}

#[tokio::test]
async fn pushing_when_github_moved_needs_a_pull_or_a_push_on_top() {
    let f = fixture().await;
    f.sign_in().await;
    let id = f.app().await;
    f.link_new(&id).await;
    f.push(&id, "First").await;
    let full = format!("octo/{id}");
    let theirs = f
        .fake
        .s()
        .edit(&full, "main", &[("NOTES.md", Some(b"theirs\n"))]);
    f.write(&id, "App.tsx", APP_V2).await;
    let e =
        f.gh.push(&id, &push_req("Mine", false, false))
            .await
            .expect_err("refused");
    assert!(matches!(e, GitHubError::NotFastForward), "{e}");
    let out =
        f.gh.push(&id, &push_req("Mine", true, false))
            .await
            .expect("pushes on top");
    let sha = out.pushed.expect("pushed").sha;
    {
        let s = f.fake.s();
        // GitHub's commit stays in the history; the branch has the app's files.
        assert_eq!(s.commits[&sha].parents, vec![theirs.clone()]);
        assert!(!s.files_at(&sha).contains_key("NOTES.md"));
    }
    // Someone pushes between Oxide's check and its update: refused, never forced.
    f.write(
        &id,
        "App.tsx",
        "export default function App() { return 1; }\n",
    )
    .await;
    f.fake.s().race = true;
    let e =
        f.gh.push(&id, &push_req("x", false, false))
            .await
            .expect_err("refused");
    assert!(matches!(e, GitHubError::NotFastForward), "{e}");
}

#[tokio::test]
async fn the_readme_is_oxides_only_when_the_app_has_none() {
    let f = fixture().await;
    f.sign_in().await;
    let id = f.app().await;
    f.write(&id, GITHUB_README, "# Mine\n").await;
    f.link_new(&id).await;
    f.push(&id, "First").await;
    let files = f.fake.files(&format!("octo/{id}"), "main");
    assert_eq!(files[GITHUB_README], b"# Mine\n");
}

#[tokio::test]
async fn keys_in_the_files_stop_the_push_until_the_user_says_so() {
    let f = fixture().await;
    f.sign_in().await;
    let id = f.app().await;
    f.write(
        &id,
        "lib/config.ts",
        "// config\nexport const KEY = \"sk-proj-abcdefghijklmnopqrstuv\";\n",
    )
    .await;
    f.link_new(&id).await;
    let out = f.push(&id, "First").await;
    assert!(out.pushed.is_none());
    assert_eq!(out.keys.len(), 1);
    assert_eq!(
        (
            out.keys[0].path.as_str(),
            out.keys[0].line,
            out.keys[0].prefix.as_str()
        ),
        ("lib/config.ts", 2, "sk-proj-")
    );
    let out =
        f.gh.push(&id, &push_req("First", false, true))
            .await
            .expect("pushes anyway");
    assert!(out.pushed.is_some());
}

#[tokio::test]
async fn apps_are_imported_from_public_and_private_repositories() {
    let f = fixture().await;
    let manifest = br#"{"id":"csv-charts","name":"CSV Charts","description":"Charts"}"#;
    f.fake.add_repo(
        "acme/csv-charts",
        false,
        &[
            (APP_MANIFEST, manifest),
            ("App.tsx", b"export default () => null;\n"),
            (".github/workflows/ci.yml", b"on: push\n"),
        ],
    );
    // Public: no sign-in needed.
    let preview =
        f.gh.import("https://github.com/acme/csv-charts")
            .await
            .expect("reads");
    assert_eq!(preview.manifest.id, "csv-charts");
    assert_eq!(preview.files, 2);
    let app = f
        .builder
        .apps()
        .install_import(&preview.token)
        .await
        .expect("installs");
    f.gh.finish_import(&preview.token, &app.manifest.id)
        .await
        .expect("links");
    let st = f.gh.status("csv-charts", true).await.expect("status");
    // Oxide's README isn't on GitHub yet.
    assert_eq!(st.state, GitHubSyncState::Ahead, "{:?}", st.changes);
    let link = st.link.expect("linked");
    assert_eq!((link.owner.as_str(), link.account.as_str()), ("acme", ""));
    // A later change on GitHub is pulled into the saved app (it has no draft).
    f.fake.s().edit(
        "acme/csv-charts",
        "main",
        &[("App.tsx", Some(b"export default () => 1;\n"))],
    );
    f.gh.pull("csv-charts").await.expect("pulls");
    let files = f
        .builder
        .apps()
        .raw_files("csv-charts")
        .await
        .expect("files");
    assert!(
        files
            .iter()
            .any(|(p, b)| p == "App.tsx" && b == b"export default () => 1;\n")
    );
    // Pushing needs an account.
    let e = f.push_err("csv-charts").await;
    assert!(e.contains("signed-in GitHub account"), "{e}");

    // Private: only with an account that can see it.
    f.fake.add_repo(
        "octo/secret-app",
        true,
        &[
            (APP_MANIFEST, br#"{"id":"secret-app","name":"Secret"}"#),
            ("App.tsx", b"x\n"),
        ],
    );
    let e =
        f.gh.import("octo/secret-app")
            .await
            .expect_err("can't see it");
    assert!(e.to_string().contains("can't find octo/secret-app"), "{e}");
    f.sign_in().await;
    let p = f.gh.import("octo/secret-app@main").await.expect("reads");
    f.builder
        .apps()
        .install_import(&p.token)
        .await
        .expect("installs");
    f.gh.finish_import(&p.token, "secret-app")
        .await
        .expect("links");
    let link =
        f.gh.status("secret-app", false)
            .await
            .expect("ok")
            .link
            .expect("linked");
    assert_eq!(link.account, "octo");
}

#[tokio::test]
async fn unlinking_and_deleting_forget_the_link_but_not_the_repository() {
    let f = fixture().await;
    f.sign_in().await;
    let id = f.app().await;
    f.link_new(&id).await;
    f.gh.unlink(&id).await.expect("unlinks");
    assert_eq!(
        f.gh.status(&id, false).await.expect("ok").state,
        GitHubSyncState::NotLinked
    );
    assert!(f.fake.head(&format!("octo/{id}"), "main").is_some());
    // Deleting the app removes its link too.
    f.builder.publish(&id).await.expect("saves");
    f.gh.link_existing(&id, "octo", "octo", &id, "main")
        .await
        .expect("links");
    f.builder.apps().delete(&id).await.expect("deletes");
    assert!(f.store.app_github(&id).await.expect("ok").is_none());
    // Built-in apps say to clone first.
    let builtin = crate::apps::builtin::all()[0].id;
    let e =
        f.gh.link_existing(builtin, "octo", "octo", &id, "main")
            .await
            .expect_err("refused");
    assert!(e.to_string().contains("Clone the app first"), "{e}");
}

#[tokio::test]
async fn errors_are_in_plain_words() {
    let f = fixture().await;
    f.sign_in().await;
    // A token that stopped working.
    f.secrets
        .set(&github_secret_name("octo"), &Secret::new("gho_revoked"))
        .expect("sets");
    let e = f.gh.owners("octo").await.expect_err("fails");
    assert!(e.to_string().contains("Sign in to GitHub again"), "{e}");
    f.sign_in().await;
    let e =
        f.gh.branches("octo", "acme", "sso")
            .await
            .expect_err("fails");
    assert!(e.to_string().contains("Authorize Oxide for acme"), "{e}");
    assert!(
        e.to_string().contains("https://github.com/orgs/acme/sso"),
        "{e}"
    );
    let e =
        f.gh.branches("octo", "acme", "limited")
            .await
            .expect_err("fails");
    assert!(
        e.to_string().contains("limit on requests is used up"),
        "{e}"
    );
    let e = f.gh.import("nobody/nothing").await.expect_err("fails");
    assert!(e.to_string().contains("can't find nobody/nothing"), "{e}");
    let e = f.gh.import("not a repo").await.expect_err("fails");
    assert!(e.to_string().contains("owner/name"), "{e}");
}

#[tokio::test]
async fn an_empty_repository_gets_a_first_commit() {
    let f = fixture().await;
    f.sign_in().await;
    let id = f.app().await;
    f.fake.s().repos.insert(
        "octo/empty".into(),
        Repo {
            private: false,
            default_branch: "main".into(),
            refs: BTreeMap::new(),
        },
    );
    let info =
        f.gh.inspect(&id, "octo", "octo", "empty", "main")
            .await
            .expect("inspects");
    assert!(info.empty);
    let st =
        f.gh.link_existing(&id, "octo", "octo", "empty", "main")
            .await
            .expect("links");
    assert_eq!(st.link.expect("linked").head_sha, None);
    let out = f.push(&id, "First").await;
    assert!(out.pushed.is_some());
    let files = f.fake.files("octo/empty", "main");
    assert!(files.contains_key(APP_MANIFEST));
    assert!(files.contains_key(GITHUB_README));
}

#[tokio::test]
async fn the_commit_message_comes_from_the_builders_checkpoints() {
    let f = fixture().await;
    f.sign_in().await;
    let id = f.app().await;
    f.link_new(&id).await;
    f.push(&id, "First").await;
    tokio::time::sleep(std::time::Duration::from_millis(5)).await;
    f.write(&id, "App.tsx", APP_V2).await;
    f.store
        .add_app_checkpoint(
            &id,
            "After: add CSV export",
            CheckpointKind::Model,
            3,
            "[]",
            "d1",
            &[],
        )
        .await
        .expect("adds");
    let st = f.gh.status(&id, false).await.expect("ok");
    assert_eq!(st.message, "Add CSV export");
}

#[test]
fn every_command_future_is_send() {
    fn send<T: Send>(_: &T) {}
    let rt = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .expect("rt");
    rt.block_on(async {
        let store = Store::open_in_memory().await.expect("store");
        let secrets: Arc<dyn SecretStore> = Arc::new(MemorySecrets::default());
        let dir = tempfile::tempdir().expect("dir");
        let builder = AppBuilder::new(UtilityApps::new(
            dir.path().join("apps"),
            store,
            secrets.clone(),
        ));
        builder.set_sink(Arc::new(NoBuilderSink));
        let gh = GitHub::new(builder, secrets);
        let req = push_req("", false, false);
        let new = GitHubNewRepo {
            account: String::new(),
            owner: String::new(),
            name: String::new(),
            description: String::new(),
            private: true,
        };
        send(&gh.accounts());
        send(&gh.sign_in_start());
        send(&gh.sign_in_poll(""));
        send(&gh.sign_in_token(""));
        send(&gh.sign_out(""));
        send(&gh.owners(""));
        send(&gh.repos("", ""));
        send(&gh.branches("", "", ""));
        send(&gh.check_name("", "", ""));
        send(&gh.inspect("", "", "", "", ""));
        send(&gh.link_new("", &new));
        send(&gh.link_existing("", "", "", "", ""));
        send(&gh.set_account("", ""));
        send(&gh.unlink(""));
        send(&gh.status("", true));
        send(&gh.file_diff("", ""));
        send(&gh.push("", &req));
        send(&gh.pull(""));
        send(&gh.import(""));
        send(&gh.finish_import("", ""));
        send(&gh.read_game(""));
        send(&gh.import_game(oxide_core::ImportGitHubGame {
            token: String::new(),
            title: String::new(),
            entry: String::new(),
            place: String::new(),
        }));
    });
}
