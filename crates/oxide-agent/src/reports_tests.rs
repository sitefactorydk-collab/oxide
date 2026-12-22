//! Reports against a fake GitHub (issues, search, reactions, comments) and the fake model.

use std::sync::{Arc, Mutex};

use oxide_core::{GitHubAuthKind, ReportKind, StopReason, github_secret_name};
use oxide_llm::ChatEvent;
use oxide_store::{MemorySecrets, Secret, SecretStore, Store};
use serde_json::{Value, json};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};

use super::*;
use crate::apps::UtilityApps;
use crate::apps::builder::AppBuilder;
use crate::chat::tests::{FakeProvider, Step, fake_connector};

pub(crate) const REPO: &str = "octo-org/oxide";
pub(crate) const TOKEN: &str = "gho_reporttoken";

/// What the fake GitHub does and saw.
#[derive(Default)]
pub(crate) struct GhState {
    /// Requests as "METHOD path auth?" (auth = "signed-in" or "anonymous").
    pub log: Vec<String>,
    /// Bodies of POST requests, by path.
    pub posted: Vec<(String, Value)>,
    /// `/search/issues` answers with these items.
    pub search_items: Vec<Value>,
    /// The repository has issues turned off.
    pub issues_off: bool,
    /// Every request is refused as rate-limited.
    pub rate_limited: bool,
    /// The next issue's number.
    pub next: u32,
    /// Issue states for `GET /repos/…/issues/{n}`.
    pub states: Vec<(u32, &'static str, u32)>,
}

pub(crate) struct FakeGitHub {
    pub base: String,
    pub state: Arc<Mutex<GhState>>,
}

impl FakeGitHub {
    pub fn log(&self) -> Vec<String> {
        self.state.lock().expect("lock").log.clone()
    }

    pub fn posted(&self) -> Vec<(String, Value)> {
        self.state.lock().expect("lock").posted.clone()
    }

    pub fn set(&self, f: impl FnOnce(&mut GhState)) {
        f(&mut self.state.lock().expect("lock"));
    }
}

pub(crate) async fn fake_github() -> FakeGitHub {
    let listener = TcpListener::bind("127.0.0.1:0").await.expect("binds");
    let base = format!("http://{}", listener.local_addr().expect("addr"));
    let state = Arc::new(Mutex::new(GhState {
        next: 42,
        ..GhState::default()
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

async fn serve(mut sock: TcpStream, state: Arc<Mutex<GhState>>) -> std::io::Result<()> {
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
    let body: Value =
        serde_json::from_slice(&buf[head_end..(head_end + len).min(buf.len())]).unwrap_or_default();
    let first = head.lines().next().unwrap_or("");
    let mut parts = first.split_whitespace();
    let method = parts.next().unwrap_or("").to_owned();
    let target = parts.next().unwrap_or("").to_owned();
    let path = target.split('?').next().unwrap_or("").to_owned();
    let auth = header("authorization");
    let signed_in = auth.as_deref() == Some(&format!("Bearer {TOKEN}"));
    let (status, extra, answer) = {
        let mut st = state.lock().expect("lock");
        st.log.push(format!(
            "{method} {path} {}",
            if signed_in { "signed-in" } else { "anonymous" }
        ));
        if method == "POST" {
            st.posted.push((path.clone(), body.clone()));
        }
        let issues = format!("/repos/{REPO}/issues");
        if st.rate_limited {
            (
                "403 Forbidden",
                "x-ratelimit-remaining: 0\r\n",
                json!({"message": "API rate limit exceeded"}),
            )
        } else if auth.is_some() && !signed_in {
            (
                "401 Unauthorized",
                "",
                json!({"message": "Bad credentials"}),
            )
        } else if method == "GET" && path == "/search/issues" {
            let q = target.split("q=").nth(1).unwrap_or("").to_owned();
            assert!(q.contains("is%3Aissue") || q.contains("is:issue"), "{q}");
            (
                "200 OK",
                "",
                json!({"total_count": st.search_items.len(), "items": st.search_items}),
            )
        } else if method == "POST" && path == issues {
            if !signed_in {
                (
                    "401 Unauthorized",
                    "",
                    json!({"message": "Requires authentication"}),
                )
            } else if st.issues_off {
                (
                    "410 Gone",
                    "",
                    json!({"message": "Issues are disabled for this repo"}),
                )
            } else {
                let n = st.next;
                st.next += 1;
                (
                    "201 Created",
                    "",
                    json!({"number": n, "html_url": format!("https://github.com/{REPO}/issues/{n}")}),
                )
            }
        } else if method == "POST" && path.ends_with("/reactions") && signed_in {
            ("201 Created", "", json!({"id": 1, "content": "+1"}))
        } else if method == "POST" && path.ends_with("/comments") && signed_in {
            let n = path.split('/').nth(5).unwrap_or("0").to_owned();
            (
                "201 Created",
                "",
                json!({"html_url": format!("https://github.com/{REPO}/issues/{n}#issuecomment-9")}),
            )
        } else if method == "GET" && path.starts_with(&format!("{issues}/")) {
            let n: u32 = path
                .rsplit('/')
                .next()
                .and_then(|x| x.parse().ok())
                .unwrap_or(0);
            match st.states.iter().find(|(m, _, _)| *m == n) {
                Some((_, s, c)) => (
                    "200 OK",
                    "",
                    json!({"number": n, "state": s, "comments": c, "updated_at": "2026-12-07T10:49:00Z"}),
                ),
                None => ("404 Not Found", "", json!({"message": "Not Found"})),
            }
        } else {
            ("404 Not Found", "", json!({"message": "Not Found"}))
        }
    };
    let text = answer.to_string();
    let resp = format!(
        "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\n{extra}Connection: close\r\n\r\n{text}",
        text.len()
    );
    sock.write_all(resp.as_bytes()).await?;
    sock.shutdown().await
}

pub(crate) fn issue(n: u32, title: &str, state: &str) -> Value {
    json!({
        "number": n,
        "title": title,
        "html_url": format!("https://github.com/{REPO}/issues/{n}"),
        "state": state,
        "comments": 3,
        "closed_at": if state == "closed" { json!("2020-01-01T00:00:00Z") } else { Value::Null },
        "reactions": { "+1": 5, "total_count": 6 }
    })
}

/// Reports wired to a fake GitHub, with `octo` signed in when `signed_in`.
pub(crate) async fn reports_for(
    store: &Store,
    secrets: Arc<dyn SecretStore>,
    registry: Arc<ModelRegistry>,
    gh: &FakeGitHub,
    logs: Option<std::path::PathBuf>,
    dir: &std::path::Path,
    signed_in: bool,
) -> Reports {
    let apps = UtilityApps::new(dir.join("apps"), store.clone(), secrets.clone());
    let github = GitHub::with_endpoints(
        AppBuilder::new(apps),
        secrets.clone(),
        &gh.base,
        &gh.base,
        "test-client",
    );
    if signed_in {
        store
            .save_github_account("octo", None, None, GitHubAuthKind::Device)
            .await
            .expect("account");
        secrets
            .set(&github_secret_name("octo"), &Secret::new(TOKEN))
            .expect("token");
    }
    Reports::with_repo(github, store.clone(), registry, logs, REPO)
}

struct Fixture {
    dir: tempfile::TempDir,
    store: Store,
    fake: FakeProvider,
    gh: FakeGitHub,
    reports: Reports,
}

async fn fixture(scripts: Vec<Vec<Step>>, signed_in: bool) -> Fixture {
    let dir = tempfile::tempdir().expect("tmp");
    let store = Store::open_in_memory().await.expect("store");
    let secrets: Arc<dyn SecretStore> = Arc::new(MemorySecrets::default());
    let fake = FakeProvider::new(scripts);
    let registry = Arc::new(ModelRegistry::with_connector(
        store.clone(),
        secrets.clone(),
        fake_connector(fake.clone()),
    ));
    let logs = dir.path().join("logs");
    std::fs::create_dir_all(&logs).expect("logs");
    let gh = fake_github().await;
    let reports = reports_for(
        &store,
        secrets,
        registry,
        &gh,
        Some(logs),
        dir.path(),
        signed_in,
    )
    .await;
    Fixture {
        dir,
        store,
        fake,
        gh,
        reports,
    }
}

fn answer(t: &str) -> Vec<Step> {
    vec![
        Step::Event(ChatEvent::TextDelta(t.into())),
        Step::Event(ChatEvent::Stop(StopReason::EndTurn)),
    ]
}

fn draft(kind: ReportKind) -> ReportDraft {
    ReportDraft {
        kind,
        title: "Composer loses text".into(),
        body: "### What happened\nIt lost my text.".into(),
        include_system: true,
        include_logs: true,
    }
}

const MODEL: &str = "lmstudio/fake-model";

#[tokio::test]
async fn the_context_has_the_system_and_a_clean_log_tail_but_no_keys() {
    let f = fixture(vec![], true).await;
    let log = f.dir.path().join("logs").join("oxide.log");
    // The home folder the way `scrub` finds it (Windows: USERPROFILE, with backslashes).
    let home = std::env::var("USERPROFILE")
        .or_else(|_| std::env::var("HOME"))
        .unwrap_or_else(|_| "/root".into());
    let sep = if home.contains('\\') { '\\' } else { '/' };
    let lines: Vec<String> = (1..=300)
        .map(|i| format!("2026-12-07 INFO line {i}"))
        .chain([
            "WARN provider said: Authorization: Bearer sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123"
                .to_owned(),
            format!("INFO opened {home}{sep}Documents{sep}secret-plans.txt"),
            "INFO mail from someone@example.com".to_owned(),
        ])
        .collect();
    std::fs::write(&log, lines.join("\n")).expect("log");
    let ctx = f.reports.context(None).await;
    assert_eq!(ctx.version, oxide_core::version());
    assert!(!ctx.os.is_empty());
    assert_eq!(ctx.arch, std::env::consts::ARCH);
    assert!(ctx.provider_kind.is_none() && ctx.model.is_none());
    assert!(
        ctx.log_lines <= 200 && ctx.log_lines > 100,
        "{}",
        ctx.log_lines
    );
    assert!(ctx.log_tail.len() <= 20_000);
    assert!(!ctx.log_tail.contains("line 1\n"));
    assert!(ctx.log_tail.contains("line 300"));
    assert!(!ctx.log_tail.contains("sk-ant-api03"), "{}", ctx.log_tail);
    assert!(!ctx.log_tail.contains(&home), "{}", ctx.log_tail);
    assert!(
        ctx.log_tail
            .contains(&format!("~{sep}Documents{sep}secret-plans.txt")),
        "{}",
        ctx.log_tail
    );
    assert!(ctx.log_tail.contains("[email]"));

    // From a chat: its provider kind and model, never its endpoint or key.
    let (chat, _) = f
        .store
        .start_conversation(oxide_core::StartConversation {
            text: "hi".into(),
            model: MODEL.into(),
            project_id: None,
            attachments: Vec::new(),
            folders: vec![],
            tools: None,
            game_id: None,
        })
        .await
        .expect("chat");
    let ctx = f.reports.context(Some(&chat.id)).await;
    assert_eq!(ctx.provider_kind.as_deref(), Some("lmstudio"));
    assert_eq!(ctx.model.as_deref(), Some("fake-model"));
    let text = serde_json::to_string(&ctx).expect("json");
    assert!(
        !text.contains("127.0.0.1") && !text.contains("http"),
        "{text}"
    );
}

#[tokio::test]
async fn a_report_is_sent_with_labels_sections_and_remembered() {
    let f = fixture(vec![], true).await;
    let ctx = ReportContext {
        version: "1.0.14".into(),
        os: "Windows 11 (10.0.26100)".into(),
        arch: "x86_64".into(),
        provider_kind: None,
        model: None,
        log_tail: "INFO hello".into(),
        log_lines: 1,
    };
    let sent = f
        .reports
        .send(&draft(ReportKind::Bug), &ctx, None)
        .await
        .expect("sent");
    assert_eq!(sent.number, 42);
    assert_eq!(sent.account, "octo");
    assert_eq!(sent.url, format!("https://github.com/{REPO}/issues/42"));
    let posted = f.gh.posted();
    let (path, body) = &posted[0];
    assert_eq!(path, &format!("/repos/{REPO}/issues"));
    assert_eq!(body["title"], "Composer loses text");
    assert_eq!(body["labels"], json!(["bug", "from-oxide"]));
    let text = body["body"].as_str().expect("body");
    assert!(text.starts_with("### What happened\nIt lost my text."));
    assert!(text.contains("<summary>System</summary>"));
    assert!(text.contains("<summary>Recent log (last 1 line)</summary>"));
    assert!(text.ends_with("Bug report · sent from Oxide v1.0.14"));
    // The preview is exactly what was sent.
    assert_eq!(f.reports.preview(&draft(ReportKind::Bug), &ctx), text);

    // Unticked sections are left out.
    let mut d = draft(ReportKind::Feature);
    d.include_logs = false;
    d.include_system = false;
    f.reports.send(&d, &ctx, Some("octo")).await.expect("sent");
    let posted = f.gh.posted();
    let text = posted[1].1["body"].as_str().expect("body");
    assert!(!text.contains("<details>"));
    assert_eq!(posted[1].1["labels"], json!(["enhancement", "from-oxide"]));

    let mine = f.reports.sent().await.expect("list");
    assert_eq!(mine.len(), 2);
    assert_eq!(mine[0].number, 43);
    assert_eq!(mine[0].kind, ReportKind::Feature);
}

#[tokio::test]
async fn sending_needs_an_account_and_says_why_it_failed() {
    let f = fixture(vec![], false).await;
    let ctx = ReportContext::default();
    let e = f
        .reports
        .send(&draft(ReportKind::Bug), &ctx, None)
        .await
        .expect_err("no account");
    assert!(matches!(e, GitHubError::SignIn(_)), "{e}");
    assert!(e.to_string().contains("Sign in to GitHub"));
    assert!(f.gh.posted().is_empty());

    let f = fixture(vec![], true).await;
    f.gh.set(|s| s.issues_off = true);
    let e = f
        .reports
        .send(&draft(ReportKind::Bug), &ctx, None)
        .await
        .expect_err("issues off");
    assert!(e.to_string().contains("Issues are turned off"), "{e}");
    assert!(f.reports.sent().await.expect("list").is_empty());

    // A token that stopped working.
    f.gh.set(|s| s.issues_off = false);
    let secrets_err = f
        .reports
        .send(&draft(ReportKind::Bug), &ctx, Some("nobody"))
        .await;
    assert!(
        matches!(secrets_err, Err(GitHubError::SignIn(_))),
        "an account without a token asks to sign in"
    );

    // Empty reports aren't sent.
    let mut d = draft(ReportKind::Bug);
    d.body = "  ".into();
    assert!(f.reports.send(&d, &ctx, None).await.is_err());
}

#[tokio::test]
async fn similar_issues_are_found_signed_in_or_not_and_ranked() {
    // Signed out: an anonymous search, ranked by shared words.
    let f = fixture(vec![], false).await;
    f.gh.set(|s| {
        s.search_items = vec![
            issue(7, "Composer loses text when switching chats", "open"),
            issue(8, "Dark mode for the sidebar", "open"),
            issue(9, "Composer loses text on paste", "closed"),
            json!({"number": 10, "title": "Composer text PR", "html_url": "x", "state": "open", "pull_request": {}}),
        ]
    });
    let d = f
        .reports
        .duplicates(ReportKind::Bug, "Composer loses text", "", None)
        .await;
    assert!(d.problem.is_none());
    let numbers: Vec<u32> = d.items.iter().map(|i| i.number).collect();
    // #9 was closed long ago, #10 is a pull request, #8 is something else.
    assert_eq!(numbers, vec![7]);
    assert_eq!(d.items[0].thumbs_up, 5);
    assert_eq!(d.items[0].comments, 3);
    assert!(f.gh.log()[0].starts_with("GET /search/issues anonymous"));

    // Signed in, with a model: the model picks, with its reason.
    let f = fixture(
        vec![answer(
            r#"{"matches":[{"number":8,"why":"same request: a dark sidebar"}]}"#,
        )],
        true,
    )
    .await;
    f.gh.set(|s| {
        s.search_items = vec![
            issue(7, "Sidebar is too wide", "open"),
            issue(8, "Dark mode for the sidebar", "open"),
        ]
    });
    let d = f
        .reports
        .duplicates(ReportKind::Feature, "A dark sidebar", "Please", Some(MODEL))
        .await;
    assert_eq!(d.items.len(), 1);
    assert_eq!(d.items[0].number, 8);
    assert_eq!(
        d.items[0].similarity_note.as_deref(),
        Some("same request: a dark sidebar")
    );
    assert!(f.gh.log()[0].starts_with("GET /search/issues signed-in"));
    let asked = f.fake.requests();
    assert!(format!("{:?}", asked[0].messages).contains("#8 [open] Dark mode for the sidebar"));

    // Rate limited: a problem in plain words, not an error.
    f.gh.set(|s| s.rate_limited = true);
    let d = f
        .reports
        .duplicates(ReportKind::Feature, "A dark sidebar", "", None)
        .await;
    assert!(d.items.is_empty());
    let p = d.problem.expect("problem");
    assert!(p.contains("limit on requests is used up"), "{p}");

    // Nothing worth searching for: no request at all.
    let before = f.gh.log().len();
    let d = f
        .reports
        .duplicates(ReportKind::Bug, "it is the", "", None)
        .await;
    assert!(d.items.is_empty() && d.problem.is_none());
    assert_eq!(f.gh.log().len(), before);
}

#[tokio::test]
async fn upvote_comment_and_status() {
    let f = fixture(vec![], true).await;
    f.reports.upvote(7, None).await.expect("upvote");
    let url = f
        .reports
        .comment(7, "Same here on Windows 11.", None)
        .await
        .expect("comment");
    assert!(url.contains("/issues/7#issuecomment"));
    let posted = f.gh.posted();
    assert_eq!(posted[0].0, format!("/repos/{REPO}/issues/7/reactions"));
    assert_eq!(posted[0].1, json!({"content": "+1"}));
    assert_eq!(posted[1].0, format!("/repos/{REPO}/issues/7/comments"));
    assert!(
        posted[1].1["body"]
            .as_str()
            .is_some_and(|b| b.starts_with("Same here on Windows 11.\n\n---\nsent from Oxide"))
    );
    assert!(f.reports.comment(7, "  ", None).await.is_err());

    f.gh.set(|s| s.states = vec![(42, "closed", 4)]);
    let st = f.reports.status(42).await.expect("status");
    assert_eq!(st.state, "closed");
    assert_eq!(st.comments, 4);
    assert_eq!(st.updated_at, Some(1_796_640_540_000));
    assert!(f.reports.status(99).await.is_err());

    // Signed out, upvoting needs an account; the status is read anonymously.
    let f = fixture(vec![], false).await;
    assert!(matches!(
        f.reports.upvote(7, None).await,
        Err(GitHubError::SignIn(_))
    ));
    f.gh.set(|s| s.states = vec![(42, "open", 0)]);
    assert_eq!(f.reports.status(42).await.expect("status").state, "open");
    assert!(f.gh.log().iter().all(|l| l.ends_with("anonymous")));
}

#[tokio::test]
async fn the_write_up_uses_structured_output_and_falls_back_to_text() {
    let f = fixture(
        vec![
            answer(r####"{"title":"Composer loses text when switching chats","body":"### What happened\nText vanished.\n\n### Steps to reproduce\nNot given."}"####),
            // Not JSON twice: plain text.
            answer("Title: Sidebar can't be resized\nThe sidebar stays the same width."),
            answer("still not JSON"),
        ],
        false,
    )
    .await;
    let w = f
        .reports
        .write_up(
            ReportKind::Bug,
            "i typed stuff and switched chat and it was gone",
            MODEL,
        )
        .await
        .expect("write-up");
    assert!(w.structured);
    assert_eq!(w.title, "Composer loses text when switching chats");
    assert!(w.body.contains("Not given."));
    let req = &f.fake.requests()[0];
    assert!(req.json_schema.is_some(), "structured output asked for");
    let system = req.system.as_deref().expect("system");
    assert!(system.contains("Never invent details"));
    assert!(system.contains("### Steps to reproduce"));
    assert!(format!("{:?}", req.messages).contains("switched chat and it was gone"));

    let w = f
        .reports
        .write_up(ReportKind::Feature, "make the sidebar resizable", MODEL)
        .await
        .expect("write-up");
    assert!(!w.structured);
    assert_eq!(w.title, "Sidebar can't be resized");
    assert_eq!(w.body, "The sidebar stays the same width.");
    let reqs = f.fake.requests();
    assert!(
        reqs[1]
            .system
            .as_deref()
            .is_some_and(|s| s.contains("### What I'd like"))
    );
    assert!(format!("{:?}", reqs[2].messages).contains("wasn't usable"));

    assert!(
        f.reports
            .write_up(ReportKind::Bug, "   ", MODEL)
            .await
            .is_err()
    );
}

#[tokio::test]
async fn the_browser_fallback_is_prefilled() {
    let f = fixture(vec![], false).await;
    let ctx = ReportContext {
        version: "1.0.14".into(),
        log_tail: "INFO x\n".repeat(3_000),
        log_lines: 3_000,
        ..ReportContext::default()
    };
    let url = f.reports.browser_url(&draft(ReportKind::Bug), &ctx);
    assert!(url.starts_with(&format!(
        "https://github.com/{REPO}/issues/new?labels=bug%2Cfrom-oxide&title=Composer%20loses%20text&body="
    )));
    assert!(url.len() <= ISSUE_URL_MAX);
    assert!(url.contains("Copy%20details"), "the log didn't fit");
}

#[tokio::test]
async fn a_card_holds_the_issue_and_rejects_bad_arguments() {
    let f = fixture(vec![], true).await;
    let (chat, _) = f
        .store
        .start_conversation(oxide_core::StartConversation {
            text: "hi".into(),
            model: MODEL.into(),
            project_id: None,
            attachments: Vec::new(),
            folders: vec![],
            tools: None,
            game_id: None,
        })
        .await
        .expect("chat");
    f.gh.set(|s| s.search_items = vec![issue(7, "Composer loses text on switching", "open")]);
    let card = f
        .reports
        .card(
            &json!({"kind": "bug", "title": "Composer loses text", "body": "It vanished.", "include_logs": false}),
            &chat.id,
            None,
        )
        .await
        .expect("card");
    assert_eq!(card.repo, REPO);
    assert_eq!(card.account.as_deref(), Some("octo"));
    assert!(!card.draft.include_logs && card.draft.include_system);
    assert!(card.body.starts_with("It vanished."));
    assert!(card.body.contains("Model: fake-model"));
    assert!(!card.body.contains("Recent log"));
    assert_eq!(card.duplicates.items[0].number, 7);

    for bad in [
        json!({"kind": "question", "title": "x", "body": "y"}),
        json!({"kind": "bug", "title": "", "body": "y"}),
    ] {
        assert!(f.reports.card(&bad, &chat.id, None).await.is_err());
    }

    // Ticks on the card change what's sent.
    f.reports.set_card_options("t1", false, false);
    let out = f.reports.send_card("t1", &card).await;
    assert!(!out.is_error, "{:?}", out.content);
    let posted = f.gh.posted();
    assert!(
        !posted[0].1["body"]
            .as_str()
            .unwrap_or("")
            .contains("<details>")
    );
    assert!(format!("{:?}", out.content).contains("#42"));
}

#[test]
fn windows_versions_read() {
    assert_eq!(
        windows_version("\r\nMicrosoft Windows [Version 10.0.26100.2314]\r\n").as_deref(),
        Some("Windows 11 (10.0.26100.2314)")
    );
    assert_eq!(
        windows_version("Microsoft Windows [Version 10.0.19045.5131]").as_deref(),
        Some("Windows 10 (10.0.19045.5131)")
    );
    assert_eq!(windows_version("nothing"), None);
}

#[test]
fn the_tool_and_its_arguments() {
    let e = report_entry(REPO);
    assert_eq!(e.api_name, "report_issue");
    assert!(e.description.contains(REPO));
    assert!(e.description.contains("never on your own"));
    let d =
        draft_from_input(&json!({"kind": "feature", "title": " T ", "body": "B"})).expect("draft");
    assert_eq!(d.kind, ReportKind::Feature);
    assert_eq!(d.title, "T");
    assert!(d.include_system && d.include_logs);
    assert!(draft_from_input(&json!({"title": "T", "body": "B"})).is_err());
}

#[test]
fn plain_answers_become_title_and_body() {
    assert_eq!(
        plain_write_up("# **Crash on start**\n\nIt crashes."),
        ("Crash on start".to_owned(), "It crashes.".to_owned())
    );
}

/// Tauri commands need `Send` futures: every public async method must stay `Send`.
#[allow(dead_code)]
fn futures_are_send(
    r: &Reports,
    d: &ReportDraft,
    c: &ReportContext,
    card: &oxide_core::ReportCard,
) {
    fn send<T: Send>(_: T) {}
    send(r.context(None));
    send(r.write_up(ReportKind::Bug, "x", MODEL));
    send(r.duplicates(ReportKind::Bug, "x", "y", None));
    send(r.send(d, c, None));
    send(r.upvote(1, None));
    send(r.comment(1, "x", None));
    send(r.sent());
    send(r.status(1));
    send(r.sign_in_start());
    send(r.card(&Value::Null, "c", None));
    send(r.send_card("t", card));
}
