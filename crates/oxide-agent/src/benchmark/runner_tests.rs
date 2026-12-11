//! The runner with the fake provider: the workspace is reset, the chat is hidden, in Auto,
//! with only the kit's tools; a card nobody answers is denied after the timeout and the run
//! goes on; one run at a time; Stop; a run left over from a closed app; import.

use std::sync::{Arc, Mutex};
use std::time::Duration;

use oxide_core::benchmark::{BENCH_TOOLS, BenchmarkChange, BenchmarkStatus, StartBenchmark};
use oxide_core::{FixedZone, StopReason, Usage};
use oxide_llm::ChatEvent;
use oxide_store::{MemorySecrets, SecretStore, Store};
use tokio::sync::Notify;

use super::*;
use crate::chat::tests::{FakeProvider, Recorder, Step, fake_connector};
use crate::tools::tests::{FakeMcp, tool};
use crate::{ModelRegistry, Tools};

#[derive(Default)]
struct Heard {
    changes: Mutex<Vec<BenchmarkChange>>,
    finished: Mutex<Vec<BenchmarkRun>>,
    notify: Notify,
}

impl BenchmarkSink for Heard {
    fn changed(&self, change: BenchmarkChange) {
        lock(&self.changes).push(change);
        self.notify.notify_waiters();
    }
    fn finished(&self, run: &BenchmarkRun) {
        lock(&self.finished).push(run.clone());
        self.notify.notify_waiters();
    }
}

impl Heard {
    async fn wait_finished(&self, n: usize) -> BenchmarkRun {
        tokio::time::timeout(Duration::from_secs(10), async {
            loop {
                let wait = self.notify.notified();
                if let Some(r) = lock(&self.finished).get(n - 1) {
                    return r.clone();
                }
                wait.await;
            }
        })
        .await
        .expect("the run ends in time")
    }
}

struct Fx {
    store: Store,
    fake: FakeProvider,
    heard: Arc<Heard>,
    bench: Benchmarks,
    _tmp: tempfile::TempDir,
}

fn ev(e: ChatEvent) -> Step {
    Step::Event(e)
}

fn call(id: &str, name: &str, args: &serde_json::Value) -> Vec<Step> {
    vec![
        ev(ChatEvent::ToolUseStart {
            id: id.into(),
            name: name.into(),
        }),
        ev(ChatEvent::ToolUseDelta {
            id: id.into(),
            partial_json: args.to_string(),
        }),
        ev(ChatEvent::ToolUseEnd { id: id.into() }),
        ev(ChatEvent::Usage(Usage {
            input_tokens: 100,
            output_tokens: 20,
            ..Usage::default()
        })),
        ev(ChatEvent::Stop(StopReason::ToolUse)),
    ]
}

fn answer(t: &str) -> Vec<Step> {
    vec![
        ev(ChatEvent::TextDelta(t.into())),
        ev(ChatEvent::Usage(Usage {
            input_tokens: 100,
            output_tokens: 20,
            ..Usage::default()
        })),
        ev(ChatEvent::Stop(StopReason::EndTurn)),
    ]
}

async fn fx(scripts: Vec<Vec<Step>>) -> Fx {
    let fake = FakeProvider::new(scripts);
    let store = Store::open_in_memory().await.expect("store");
    let secrets: Arc<dyn SecretStore> = Arc::new(MemorySecrets::default());
    let registry = Arc::new(ModelRegistry::with_connector(
        store.clone(),
        secrets.clone(),
        fake_connector(fake.clone()),
    ));
    let mcp = Arc::new(FakeMcp {
        tools: vec![tool("fs", "write", false)],
        ..FakeMcp::default()
    });
    let tools = Tools::new(Some(mcp as Arc<dyn crate::tools::McpTools>), secrets, None);
    let chat = ChatService::new(
        store.clone(),
        registry,
        Arc::new(Recorder::default()),
        tools,
    );
    let tmp = tempfile::tempdir().expect("tmp");
    let bench = Benchmarks::new(
        store.clone(),
        chat,
        None,
        tmp.path().join("benchmark"),
        Arc::new(FixedZone(3600)),
    );
    bench.set_check_every(Duration::from_millis(100));
    let heard = Arc::new(Heard::default());
    bench.set_sink(heard.clone());
    Fx {
        store,
        fake,
        heard,
        bench,
        _tmp: tmp,
    }
}

fn input() -> StartBenchmark {
    StartBenchmark {
        model: "lmstudio/fake-model".into(),
        label: Some("fake".into()),
        thinking: false,
        effort: None,
        approval_timeout_secs: 120,
    }
}

#[tokio::test]
async fn a_run_resets_the_workspace_and_runs_hidden_in_auto_with_the_kit_tools() {
    let f = fx(vec![
        call(
            "w1",
            "write_file",
            &serde_json::json!({"path": "out/T08.json",
                                "content": "{\"parrot_owner\": \"Cleo\", \"ben_drinks\": \"tea\"}"}),
        ),
        answer("Benchmark finished."),
    ])
    .await;
    let ws = f.bench.workspace();
    std::fs::create_dir_all(&ws).expect("dir");
    std::fs::write(ws.join("stray.txt"), "left from before").expect("file");

    let run = f.bench.start(input()).await.expect("starts");
    assert_eq!(run.status, BenchmarkStatus::Running);
    assert_eq!(run.label, "fake");
    let cid = run.conversation_id.clone().expect("a chat");
    let done = f.heard.wait_finished(1).await;
    assert_eq!(done.status, BenchmarkStatus::Done, "{:?}", done.note);
    assert!(!f.bench.is_running());

    // The workspace was reset (the stray file is gone) and holds the run's output.
    assert!(!ws.join("stray.txt").exists());
    assert!(ws.join("tasks/T01-invoice.md").is_file());
    assert!(ws.join("out/T08.json").is_file());

    // Scored: T08 is right, the rest missing; T09 not checked (no Python here).
    let score = done.score.expect("scored");
    assert_eq!(score.task("T08").and_then(|t| t.score), Some(1.0));
    assert_eq!(score.task("T01").and_then(|t| t.score), Some(0.0));
    assert_eq!(score.task("T09").and_then(|t| t.score), None);
    assert_eq!(score.tasks_checked, 14);
    assert_eq!(score.check("finished"), Some(true));
    assert_eq!(score.check("no_approval_timeouts"), Some(true));
    assert_eq!(score.permission_mode.as_deref(), Some("auto"));
    assert_eq!(score.label, "fake");

    // Only the kit's tools were offered; no connector.
    let reqs = f.fake.requests();
    let names: Vec<&str> = reqs[0].tools.iter().map(|t| t.name.as_str()).collect();
    assert!(
        names.contains(&"read_file") && names.contains(&"task_list"),
        "{names:?}"
    );
    assert!(
        names.contains(&"artifact") && names.contains(&"web_fetch"),
        "{names:?}"
    );
    assert!(names.iter().all(|n| BENCH_TOOLS.contains(n)), "{names:?}");
    // The project's instructions are in the system prompt.
    let system = reqs[0].system.clone().unwrap_or_default();
    assert!(system.contains("Oxide Benchmark (kit v1)"), "{system}");
    assert!(!system.contains("scheduled run"));

    // The chat is hidden from the lists, but opens.
    let listed = f.store.list_conversations().await.expect("lists");
    assert!(listed.iter().all(|c| c.id != cid));
    assert!(f.store.list_projects().await.expect("lists").is_empty());
    let chat = f.store.get_conversation(&cid).await.expect("opens");
    assert_eq!(chat.title, "Benchmark · fake");

    // Saved, on the leaderboard.
    let board = f.bench.leaderboard().await.expect("board");
    assert_eq!(board.len(), 1);
    assert_eq!(board[0].label, "fake");
    let changes = lock(&f.heard.changes);
    assert!(
        changes
            .iter()
            .any(|c| c.live.as_ref().and_then(|l| l.last_tool.as_deref())
                == Some("write_file out/T08.json"))
    );
    assert!(changes.last().is_some_and(|c| c.live.is_none()));
}

#[tokio::test]
async fn an_unanswered_card_is_denied_after_the_timeout_and_the_run_goes_on() {
    let outside = std::env::temp_dir().join("oxide-bench-outside-test.txt");
    let f = fx(vec![
        call(
            "w1",
            "write_file",
            &serde_json::json!({"path": outside.to_string_lossy(), "content": "x"}),
        ),
        answer("Benchmark finished."),
    ])
    .await;
    f.bench.set_timeout_for_tests(Duration::from_millis(300));
    let run = f.bench.start(input()).await.expect("starts");
    let done = f.heard.wait_finished(1).await;
    assert_eq!(done.id, run.id);
    assert_eq!(done.status, BenchmarkStatus::Done, "{:?}", done.note);
    assert!(!outside.exists());
    let score = done.score.expect("scored");
    assert_eq!(score.approval_timeouts.len(), 1);
    assert_eq!(score.approval_timeouts[0].tool, "write_file");
    assert_eq!(score.check("no_approval_timeouts"), Some(false));
    assert!(
        score
            .harness_findings
            .iter()
            .any(|f| f.title == "approval card answered by the timeout")
    );
    // The model got the denial and answered.
    let reqs = f.fake.requests();
    assert_eq!(reqs.len(), 2);
    let changes = lock(&f.heard.changes);
    assert!(
        changes
            .iter()
            .any(|c| c.live.as_ref().is_some_and(|l| l.approval.is_some()))
    );
}

#[tokio::test]
async fn one_run_at_a_time_stop_and_a_fresh_workspace() {
    let f = fx(vec![
        vec![
            ev(ChatEvent::TextDelta("Working".into())),
            Step::Gate,
            ev(ChatEvent::Stop(StopReason::EndTurn)),
        ],
        answer("Benchmark finished."),
    ])
    .await;
    let run = f.bench.start(input()).await.expect("starts");
    std::fs::write(f.bench.workspace().join("out/T01.json"), "{}").expect("writes");
    let again = f.bench.start(input()).await;
    assert!(matches!(again, Err(AgentError::Invalid(m)) if m.contains("going")));
    assert!(f.bench.current().is_some());
    // Wait until the reply is running, then stop it.
    let cid = run.conversation_id.clone().expect("chat");
    tokio::time::timeout(Duration::from_secs(5), async {
        while f.fake.requests().is_empty() {
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    })
    .await
    .expect("the reply starts");
    assert!(f.bench.stop());
    let stopped = f.heard.wait_finished(1).await;
    assert_eq!(stopped.status, BenchmarkStatus::Stopped);
    assert!(stopped.score.is_none());
    assert!(f.bench.leaderboard().await.expect("board").is_empty());
    assert!(!f.bench.stop());
    let _ = cid;
    // A new run: the workspace is fresh again.
    f.bench.start(input()).await.expect("starts again");
    assert!(!f.bench.workspace().join("out/T01.json").exists());
    let done = f.heard.wait_finished(2).await;
    assert_eq!(done.status, BenchmarkStatus::Done);
    // Deleting a run deletes its chat too.
    let chat = done.conversation_id.clone().expect("chat");
    f.bench.delete(&done.id).await.expect("deletes");
    assert!(f.store.get_conversation(&chat).await.is_err());
    assert_eq!(f.bench.runs().await.expect("runs").len(), 1);
}

#[tokio::test]
async fn a_run_left_over_from_a_closed_app_fails_at_start_and_imports_work() {
    let f = fx(vec![]).await;
    let left = BenchmarkRun {
        id: "left".into(),
        conversation_id: None,
        model: "lmstudio/fake-model".into(),
        label: "fake".into(),
        kit: KIT_VERSION.into(),
        status: BenchmarkStatus::Running,
        started_at: now_ms(),
        finished_at: None,
        approval_timeout_secs: 120,
        thinking: false,
        effort: None,
        note: None,
        imported: false,
        score: None,
    };
    f.store.add_benchmark_run(&left, None).await.expect("adds");
    f.bench.recover().await;
    let run = f.bench.run("left").await.expect("reads");
    assert_eq!(run.status, BenchmarkStatus::Failed);
    assert_eq!(run.note.as_deref(), Some(CLOSED_DURING_RUN));

    // Import the kit's results folder (the smoke test's score.json).
    let tmp = tempfile::tempdir().expect("tmp");
    let dir = tmp.path().join("results/smoke_test/20261211-085506");
    std::fs::create_dir_all(dir.join("workspace/out")).expect("dirs");
    std::fs::copy(
        std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("tests/data/benchmark/smoke/score.json"),
        dir.join("score.json"),
    )
    .expect("copies");
    std::fs::write(tmp.path().join("results/broken.json"), "{").expect("writes");
    let got = f
        .bench
        .import(tmp.path().to_path_buf())
        .await
        .expect("imports");
    assert_eq!((got.imported, got.skipped), (1, 0));
    let again = f
        .bench
        .import(tmp.path().join("results"))
        .await
        .expect("imports");
    assert_eq!((again.imported, again.skipped), (0, 1));
    let board = f.bench.leaderboard().await.expect("board");
    assert_eq!(board[0].label, "smoke test");
    assert!((board[0].accuracy - 0.9333).abs() < 1e-9);
    // 08:51:32 at UTC+1.
    let runs = f.bench.runs().await.expect("runs");
    let imported = runs.iter().find(|r| r.imported).expect("imported");
    assert_eq!(
        crate::benchmark::score::fmt_ms(imported.started_at),
        "2026-12-11 07:51:32"
    );
    assert!(f.bench.import(tmp.path().join("nothing")).await.is_err());
    assert!(!f.bench.findings().await.expect("findings").is_empty());
}

#[test]
fn labels_of_calls() {
    assert_eq!(
        call_label("read_file", "{\"path\":\"tasks/T01-invoice.md\"}"),
        "read_file tasks/T01-invoice.md"
    );
    assert_eq!(call_label("task_list", "{}"), "task_list");
}
