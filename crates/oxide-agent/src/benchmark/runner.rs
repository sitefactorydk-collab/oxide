//! Runs a benchmark (Phase 37), built like the [`crate::Scheduler`]: it makes sure Oxide's
//! hidden benchmark project exists, resets the workspace, starts the run's chat in Auto with
//! only the kit's tools, sends "Begin", follows the reply to its end, then scores it.
//!
//! - One run at a time: Start is refused while a run is going.
//! - An approval card that nobody answers within the run's timeout is answered with Deny; the
//!   model gets the denial as the tool's result and carries on, and the run records it (it
//!   fails the `no_approval_timeouts` check and is listed as a harness finding).
//! - Stop ends the reply; the run is marked Stopped and isn't scored.
//! - A run Oxide was closed during is marked Failed at the next start ([`Benchmarks::recover`]).

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use oxide_core::benchmark::{
    ApprovalTimeout, BENCH_PROMPT, BENCH_STEP_LIMIT, BENCH_TOOLS, BenchmarkChange, BenchmarkImport,
    BenchmarkLive, BenchmarkRun, BenchmarkStatus, FindingGroup, KIT_VERSION, LeaderboardRow,
    LiveApproval, RunScore, StartBenchmark, finding_groups,
};
use oxide_core::project::KnowledgeKind;
use oxide_core::{
    ApprovalDecision, ApprovalMode, ChatStreamEvent, Conversation, GenerateOptions, LocalZone,
    ProjectPatch, Role, StartConversation, StopReason, StreamEvent, Timestamp,
};
use oxide_store::{NewKnowledgeFile, Store, new_id, now_ms};
use tokio::sync::broadcast;

use super::kit;
use super::score::{ArtifactRow, RunData, ScoreOptions, UsageRow, score_run};
use crate::{AgentError, ChatService, RunLimits};

/// The benchmark project's name and description (hidden from the user's lists).
pub const PROJECT_NAME: &str = "Oxide Benchmark";
const PROJECT_DESCRIPTION: &str =
    "Oxide's built-in model benchmark. Managed by Oxide: changes here are overwritten.";

/// How often the follower checks that the reply is still going (in case it missed the end).
const CHECK_EVERY: Duration = Duration::from_secs(15);

const CLOSED_DURING_RUN: &str = "Oxide was closed while this run was going.";
const STOPPED_NOTE: &str = "Stopped before the end; not scored.";
const BUSY: &str = "A benchmark run is going. Stop it before starting another.";

/// Hears about runs. The app crate forwards changes to the window.
pub trait BenchmarkSink: Send + Sync + 'static {
    fn changed(&self, change: BenchmarkChange);
    /// A run ended (scored, failed or stopped).
    fn finished(&self, run: &BenchmarkRun) {
        let _ = run;
    }
}

/// A sink that hears nothing (until the app sets its own).
pub struct NoBenchmarkSink;

impl BenchmarkSink for NoBenchmarkSink {
    fn changed(&self, _change: BenchmarkChange) {}
}

/// A card waiting in the run's chat, and when the run answers it.
#[derive(Debug, Clone)]
struct Timer {
    tool_use_id: String,
    tool: String,
    input: String,
    reason: Option<String>,
    deadline: Timestamp,
}

/// The run going now.
#[derive(Debug, Clone, Default)]
struct Active {
    run_id: String,
    conversation_id: Option<String>,
    last_tool: Option<String>,
    timers: Vec<Timer>,
    timeouts: Vec<ApprovalTimeout>,
    stop: bool,
}

impl Active {
    fn live(&self) -> BenchmarkLive {
        BenchmarkLive {
            run_id: self.run_id.clone(),
            conversation_id: self.conversation_id.clone(),
            last_tool: self.last_tool.clone(),
            approval: self.timers.first().map(|t| LiveApproval {
                tool_use_id: t.tool_use_id.clone(),
                tool: t.tool.clone(),
                deadline: t.deadline,
            }),
            approval_timeouts: u32::try_from(self.timeouts.len()).unwrap_or(u32::MAX),
        }
    }
}

struct Inner {
    store: Store,
    chat: Arc<ChatService>,
    python: Option<oxide_pyenv::PythonEnv>,
    /// `<app data>/benchmark`; the workspace is its `workspace` folder.
    root: PathBuf,
    zone: Arc<dyn LocalZone>,
    sink: Mutex<Arc<dyn BenchmarkSink>>,
    active: Mutex<Option<Active>>,
    /// Starting, stopping and deleting one at a time.
    gate: tokio::sync::Mutex<()>,
    check_every: Mutex<Duration>,
    /// Tests answer cards sooner than the shortest timeout a run can have.
    timeout_override: Mutex<Option<Duration>>,
}

/// Benchmark runs. Cheap to clone.
#[derive(Clone)]
pub struct Benchmarks(Arc<Inner>);

fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

/// A tool call as the current-run card shows it (`read_file tasks/T03-search.md`).
fn call_label(name: &str, input_json: &str) -> String {
    let args: serde_json::Value = serde_json::from_str(input_json).unwrap_or_default();
    let detail = ["path", "url", "query", "from", "command", "title"]
        .iter()
        .find_map(|k| args.get(*k).and_then(serde_json::Value::as_str))
        .map(|d| d.chars().take(120).collect::<String>());
    match detail {
        Some(d) if !d.is_empty() => format!("{name} {d}"),
        _ => name.to_owned(),
    }
}

/// Parses `2026-12-11 08:51:32` (local time) into Unix ms.
fn parse_local(s: &str, zone: &dyn LocalZone) -> Option<Timestamp> {
    let (date, time) = s.trim().split_once(' ')?;
    let mut d = date.split('-').map(|p| p.parse::<i64>().ok());
    let (y, m, day) = (d.next()??, d.next()??, d.next()??);
    let mut t = time.split(':').map(|p| p.parse::<i64>().ok());
    let (h, min, sec) = (t.next()??, t.next()??, t.next().flatten().unwrap_or(0));
    let days =
        oxide_core::schedule::days_from_civil(y, u32::try_from(m).ok()?, u32::try_from(day).ok()?);
    let naive = ((days * 86_400) + h * 3600 + min * 60 + sec) * 1000;
    let offset = i64::from(zone.offset_seconds(naive)) * 1000;
    Some(naive - offset)
}

impl Benchmarks {
    pub fn new(
        store: Store,
        chat: Arc<ChatService>,
        python: Option<oxide_pyenv::PythonEnv>,
        root: impl Into<PathBuf>,
        zone: Arc<dyn LocalZone>,
    ) -> Self {
        Self(Arc::new(Inner {
            store,
            chat,
            python,
            root: root.into(),
            zone,
            sink: Mutex::new(Arc::new(NoBenchmarkSink)),
            active: Mutex::new(None),
            gate: tokio::sync::Mutex::new(()),
            check_every: Mutex::new(CHECK_EVERY),
            timeout_override: Mutex::new(None),
        }))
    }

    pub fn set_sink(&self, sink: Arc<dyn BenchmarkSink>) {
        *lock(&self.0.sink) = sink;
    }

    /// How often a run's reply is checked when no event came (tests use a short one).
    pub fn set_check_every(&self, every: Duration) {
        *lock(&self.0.check_every) = every;
    }

    #[cfg(test)]
    fn set_timeout_for_tests(&self, d: Duration) {
        *lock(&self.0.timeout_override) = Some(d);
    }

    /// The folder the runs work in.
    pub fn workspace(&self) -> PathBuf {
        self.0.root.join(kit::WORKSPACE_DIR)
    }

    fn sink(&self) -> Arc<dyn BenchmarkSink> {
        lock(&self.0.sink).clone()
    }

    fn live(&self) -> Option<BenchmarkLive> {
        lock(&self.0.active).as_ref().map(Active::live)
    }

    fn emit(&self, run: Option<BenchmarkRun>) {
        let live = self.live();
        self.sink().changed(BenchmarkChange {
            run,
            deleted: None,
            live,
        });
    }

    /// The run going now, as the page shows it.
    pub fn current(&self) -> Option<BenchmarkLive> {
        self.live()
    }

    /// Whether a run is going.
    pub fn is_running(&self) -> bool {
        lock(&self.0.active).is_some()
    }

    /// Runs Oxide was closed during (still marked running or scoring) become failed.
    pub async fn recover(&self) {
        let runs = match self.0.store.active_benchmark_runs().await {
            Ok(r) => r,
            Err(e) => {
                tracing::warn!("couldn't read unfinished benchmark runs: {e}");
                return;
            }
        };
        let current = lock(&self.0.active).as_ref().map(|a| a.run_id.clone());
        for mut run in runs {
            if current.as_deref() == Some(run.id.as_str()) {
                continue;
            }
            run.status = BenchmarkStatus::Failed;
            run.finished_at = Some(now_ms());
            run.note = Some(CLOSED_DURING_RUN.into());
            match self.0.store.update_benchmark_run(&run).await {
                Ok(run) => self.emit(Some(run)),
                Err(e) => tracing::warn!("couldn't close an unfinished benchmark run: {e}"),
            }
        }
    }

    pub async fn runs(&self) -> Result<Vec<BenchmarkRun>, AgentError> {
        Ok(self.0.store.benchmark_runs().await?)
    }

    pub async fn run(&self, id: &str) -> Result<BenchmarkRun, AgentError> {
        Ok(self.0.store.benchmark_run(id).await?)
    }

    pub async fn leaderboard(&self) -> Result<Vec<LeaderboardRow>, AgentError> {
        Ok(self.0.store.benchmark_leaderboard(KIT_VERSION).await?)
    }

    /// The scored runs of this kit, oldest first.
    pub async fn scores(&self) -> Result<Vec<RunScore>, AgentError> {
        Ok(self.0.store.benchmark_scores(KIT_VERSION).await?)
    }

    pub async fn findings(&self) -> Result<Vec<FindingGroup>, AgentError> {
        Ok(finding_groups(&self.scores().await?))
    }

    /// Deletes a run and its chat. The run going now can't be deleted (stop it first).
    pub async fn delete(&self, id: &str) -> Result<(), AgentError> {
        let _gate = self.0.gate.lock().await;
        if lock(&self.0.active)
            .as_ref()
            .is_some_and(|a| a.run_id == id)
        {
            return Err(AgentError::Invalid(
                "This run is going. Stop it before deleting it.".into(),
            ));
        }
        let run = self.0.store.benchmark_run(id).await?;
        self.0.store.delete_benchmark_run(id).await?;
        if let Some(cid) = &run.conversation_id {
            self.0.chat.forget(cid);
            if let Err(e) = self.0.store.delete_conversation(cid).await {
                tracing::info!("a deleted run's chat wasn't deleted: {e}");
            }
        }
        let live = self.live();
        self.sink().changed(BenchmarkChange {
            run: None,
            deleted: Some(id.to_owned()),
            live,
        });
        Ok(())
    }

    /// Stops the run going now. Returns whether one was going.
    pub fn stop(&self) -> bool {
        let cid = {
            let mut active = lock(&self.0.active);
            let Some(a) = active.as_mut() else {
                return false;
            };
            a.stop = true;
            a.conversation_id.clone()
        };
        if let Some(cid) = cid {
            self.0.chat.stop(&cid);
        }
        true
    }

    /// Makes sure the benchmark project exists with this kit's instructions, the handbook
    /// and the workspace linked. Returns its id.
    async fn ensure_project(&self, workspace: &Path) -> Result<String, AgentError> {
        let store = &self.0.store;
        let instructions = kit::INSTRUCTIONS.trim();
        let project = match store.benchmark_project().await? {
            Some(p) => {
                if p.instructions != instructions {
                    tracing::info!("benchmark project: kit changed, updating it");
                    store
                        .update_project(
                            &p.id,
                            ProjectPatch {
                                instructions: Some(instructions.to_owned()),
                                ..ProjectPatch::default()
                            },
                        )
                        .await?;
                    for f in store.knowledge_files(&p.id).await? {
                        store.delete_knowledge_file(&f.id).await?;
                    }
                }
                p
            }
            None => {
                tracing::info!("benchmark project: creating it");
                store
                    .create_benchmark_project(PROJECT_NAME, PROJECT_DESCRIPTION, instructions)
                    .await?
            }
        };
        if store.knowledge_files(&project.id).await?.is_empty() {
            store
                .add_knowledge_file(
                    &project.id,
                    NewKnowledgeFile {
                        name: kit::HANDBOOK_NAME.to_owned(),
                        kind: KnowledgeKind::Text,
                        media_type: "text/markdown".to_owned(),
                        pages: None,
                        note: None,
                        text: kit::HANDBOOK.to_owned(),
                    },
                )
                .await?;
        }
        let ws = workspace.to_path_buf();
        let path = tokio::task::spawn_blocking(move || {
            crate::tools::files::resolve_grant(&ws.to_string_lossy())
        })
        .await
        .map_err(|e| AgentError::Invalid(e.to_string()))?
        .map_err(AgentError::Invalid)?;
        let linked = store.project_folders(&project.id).await?;
        for f in &linked {
            if f.path != path {
                store.remove_project_folder(&project.id, &f.path).await?;
            }
        }
        if !linked.iter().any(|f| f.path == path) {
            store.add_project_folder(&project.id, &path).await?;
        }
        Ok(project.id)
    }

    /// Starts a run: resets the workspace and starts the run's chat. The run goes on in
    /// the background; changes reach the sink.
    pub async fn start(&self, input: StartBenchmark) -> Result<BenchmarkRun, AgentError> {
        let model = input.model.trim().to_owned();
        if model.is_empty() {
            return Err(AgentError::Invalid("Pick a model for the run.".into()));
        }
        let _gate = self.0.gate.lock().await;
        if self.is_running() {
            return Err(AgentError::Invalid(BUSY.into()));
        }
        let run = BenchmarkRun {
            id: new_id(),
            conversation_id: None,
            model: model.clone(),
            label: input.label(),
            kit: KIT_VERSION.to_owned(),
            status: BenchmarkStatus::Running,
            started_at: now_ms(),
            finished_at: None,
            approval_timeout_secs: input.timeout(),
            thinking: input.thinking,
            effort: input.effort,
            note: None,
            imported: false,
            score: None,
        };
        self.0.store.add_benchmark_run(&run, None).await?;
        *lock(&self.0.active) = Some(Active {
            run_id: run.id.clone(),
            ..Active::default()
        });
        tracing::info!(run = %run.id, model = %run.model, "benchmark run starting");
        self.emit(Some(run.clone()));
        match self.launch(run.clone()).await {
            Ok(run) => Ok(run),
            Err(e) => {
                tracing::warn!(run = %run.id, "benchmark run couldn't start: {e}");
                let run = self
                    .finish(
                        run,
                        BenchmarkStatus::Failed,
                        Some(format!("The run couldn't start: {e}")),
                    )
                    .await;
                Ok(run)
            }
        }
    }

    async fn launch(&self, mut run: BenchmarkRun) -> Result<BenchmarkRun, AgentError> {
        let workspace = self.workspace();
        let ws = workspace.clone();
        tokio::task::spawn_blocking(move || kit::reset(&ws, now_ms()))
            .await
            .map_err(|e| AgentError::Invalid(e.to_string()))?
            .map_err(|e| AgentError::Invalid(format!("the workspace couldn't be reset: {e}")))?;
        let project_id = self.ensure_project(&workspace).await?;
        let (conversation, first) = self
            .0
            .store
            .start_conversation(StartConversation {
                text: BENCH_PROMPT.to_owned(),
                model: run.model.clone(),
                project_id: Some(project_id),
                attachments: Vec::new(),
                folders: Vec::new(),
                tools: None,
                game_id: None,
            })
            .await?;
        let cid = conversation.id.clone();
        if let Err(e) = self
            .0
            .store
            .rename_conversation(&cid, &format!("Benchmark · {}", run.label))
            .await
        {
            tracing::info!("couldn't name a benchmark chat: {e}");
        }
        // Unattended in Auto (no task name: the system prompt is a normal project chat's),
        // with only the kit's tools and its own step limit.
        self.0.chat.set_unattended(&cid, "", ApprovalMode::Auto);
        self.0.chat.set_run_limits(
            &cid,
            RunLimits {
                max_steps: Some(BENCH_STEP_LIMIT),
                only_tools: Some(BENCH_TOOLS.iter().map(|t| (*t).to_owned()).collect()),
                skip_memory: true,
            },
        );
        run.conversation_id = Some(cid.clone());
        let run = self.0.store.update_benchmark_run(&run).await?;
        let stop = {
            let mut active = lock(&self.0.active);
            match active.as_mut() {
                Some(a) => {
                    a.conversation_id = Some(cid.clone());
                    a.stop
                }
                None => true,
            }
        };
        self.emit(Some(run.clone()));
        if stop {
            self.0.chat.clear_unattended(&cid);
            return Ok(self
                .finish(run, BenchmarkStatus::Stopped, Some(STOPPED_NOTE.into()))
                .await);
        }
        // Listen before the reply starts, so its end can't be missed.
        let signals = self.0.chat.subscribe();
        let options = GenerateOptions {
            thinking: run.thinking,
            effort: run.effort,
        };
        if let Err(e) = self.0.chat.reply(&cid, &first.id, options).await {
            self.0.chat.clear_unattended(&cid);
            return Err(e);
        }
        tracing::info!(run = %run.id, conversation = %cid, "benchmark run started");
        let this = self.clone();
        let out = run.clone();
        tokio::spawn(async move { this.follow(run, cid, signals).await });
        Ok(out)
    }

    /// The earliest deadline of a waiting card.
    fn next_deadline(&self) -> Option<Timestamp> {
        lock(&self.0.active)
            .as_ref()
            .and_then(|a| a.timers.iter().map(|t| t.deadline).min())
    }

    /// Drops timers of cards that were answered (by the user, or Allow always elsewhere).
    fn prune_timers(&self, cid: &str) -> bool {
        let waiting: Vec<String> = self
            .0
            .chat
            .pending_approvals()
            .into_iter()
            .filter(|r| r.conversation_id == cid)
            .map(|r| r.tool_use_id)
            .collect();
        let mut active = lock(&self.0.active);
        let Some(a) = active.as_mut() else {
            return false;
        };
        let before = a.timers.len();
        a.timers.retain(|t| waiting.contains(&t.tool_use_id));
        before != a.timers.len()
    }

    /// Answers the cards whose time ran out with Deny.
    fn expire_timers(&self, cid: &str) -> bool {
        let now = now_ms();
        let due: Vec<Timer> = {
            let mut active = lock(&self.0.active);
            let Some(a) = active.as_mut() else {
                return false;
            };
            let (due, keep): (Vec<Timer>, Vec<Timer>) =
                a.timers.drain(..).partition(|t| t.deadline <= now);
            a.timers = keep;
            due
        };
        let mut changed = false;
        for t in due {
            if self
                .0
                .chat
                .answer_approval(cid, &t.tool_use_id, ApprovalDecision::Deny)
            {
                tracing::info!(tool = %t.tool, "benchmark: an approval card timed out; denied");
                if let Some(a) = lock(&self.0.active).as_mut() {
                    a.timeouts.push(ApprovalTimeout {
                        tool: t.tool.clone(),
                        input: t.input.clone(),
                        reason: t.reason.clone(),
                    });
                }
                changed = true;
            }
        }
        changed
    }

    /// Follows the run's chat until its reply ends, answering cards that time out.
    async fn follow(
        self,
        run: BenchmarkRun,
        cid: String,
        mut signals: broadcast::Receiver<ChatStreamEvent>,
    ) {
        let timeout_ms = match *lock(&self.0.timeout_override) {
            Some(d) => i64::try_from(d.as_millis()).unwrap_or(i64::MAX),
            None => i64::from(run.approval_timeout_secs) * 1000,
        };
        loop {
            let check_every = *lock(&self.0.check_every);
            let wait = match self.next_deadline() {
                Some(d) => Duration::from_millis(u64::try_from((d - now_ms()).max(0)).unwrap_or(0))
                    .min(check_every),
                None => check_every,
            };
            let signal = tokio::select! {
                s = signals.recv() => Some(s),
                () = tokio::time::sleep(wait) => None,
            };
            let Some(signal) = signal else {
                let mut changed = self.expire_timers(&cid);
                changed |= self.prune_timers(&cid);
                if changed {
                    self.emit(None);
                }
                if !self.0.chat.is_running(&cid) && self.next_deadline().is_none() {
                    // Ended without our hearing it: read the outcome from the chat.
                    let stopped = self.outcome_stopped(&cid).await;
                    self.end(run, &cid, stopped, None).await;
                    return;
                }
                continue;
            };
            let event = match signal {
                Ok(e) if e.conversation_id == cid => e.event,
                Ok(_) | Err(broadcast::error::RecvError::Lagged(_)) => continue,
                Err(broadcast::error::RecvError::Closed) => return,
            };
            match event {
                StreamEvent::ToolApproval { request } => {
                    if let Some(a) = lock(&self.0.active).as_mut()
                        && !a
                            .timers
                            .iter()
                            .any(|t| t.tool_use_id == request.tool_use_id)
                    {
                        a.timers.push(Timer {
                            tool_use_id: request.tool_use_id.clone(),
                            tool: request.tool.clone(),
                            input: request.input_json.clone(),
                            reason: request.auto_reason.clone(),
                            deadline: now_ms() + timeout_ms,
                        });
                    }
                    tracing::info!(tool = %request.tool, "benchmark: an approval card waits");
                    self.emit(None);
                }
                StreamEvent::ToolCall {
                    name, input_json, ..
                } => {
                    if let Some(a) = lock(&self.0.active).as_mut() {
                        a.last_tool = Some(call_label(&name, &input_json));
                    }
                    self.emit(None);
                }
                StreamEvent::ToolRunning { .. } => {
                    if self.prune_timers(&cid) {
                        self.emit(None);
                    }
                }
                StreamEvent::Done { message } => {
                    let stopped = message
                        .as_ref()
                        .is_none_or(|m| m.stop_reason == Some(StopReason::Stopped));
                    self.end(run, &cid, stopped, None).await;
                    return;
                }
                StreamEvent::Failed { error, .. } => {
                    self.end(run, &cid, false, Some(error)).await;
                    return;
                }
                _ => {}
            }
        }
    }

    /// Whether the chat's latest reply was stopped (or none was saved).
    async fn outcome_stopped(&self, cid: &str) -> bool {
        let reply = self.0.store.list_messages(cid).await.ok().and_then(|m| {
            m.into_iter()
                .filter(|m| m.role == Role::Assistant)
                .max_by_key(|m| m.created_at)
        });
        reply.is_none_or(|m| m.stop_reason == Some(StopReason::Stopped))
    }

    /// The run's reply ended: stopped, failed, or scored.
    async fn end(&self, run: BenchmarkRun, cid: &str, stopped: bool, error: Option<String>) {
        self.0.chat.clear_unattended(cid);
        let user_stop = lock(&self.0.active).as_ref().is_some_and(|a| a.stop);
        if stopped || user_stop {
            self.finish(run, BenchmarkStatus::Stopped, Some(STOPPED_NOTE.into()))
                .await;
            return;
        }
        if let Some(e) = error {
            self.finish(
                run,
                BenchmarkStatus::Failed,
                Some(format!("The reply failed: {e}")),
            )
            .await;
            return;
        }
        let mut run = run;
        run.status = BenchmarkStatus::Scoring;
        match self.0.store.update_benchmark_run(&run).await {
            Ok(r) => run = r,
            Err(e) => tracing::warn!("couldn't save a benchmark run: {e}"),
        }
        self.emit(Some(run.clone()));
        let timeouts = lock(&self.0.active)
            .as_ref()
            .map(|a| a.timeouts.clone())
            .unwrap_or_default();
        match self.score(&run, cid, timeouts).await {
            Ok(score) => {
                tracing::info!(
                    run = %run.id,
                    accuracy = score.accuracy,
                    reliability = score.reliability,
                    "benchmark run scored"
                );
                run.score = Some(score);
                self.finish(run, BenchmarkStatus::Done, None).await;
            }
            Err(e) => {
                self.finish(
                    run,
                    BenchmarkStatus::Failed,
                    Some(format!("The run couldn't be scored: {e}")),
                )
                .await;
            }
        }
    }

    /// Reads the chat from the store for the scorer.
    async fn run_data(&self, cid: &str) -> Result<RunData, AgentError> {
        let store = &self.0.store;
        let conversation: Conversation = store.get_conversation(cid).await?;
        let messages = store.list_messages(cid).await?;
        let tool_usage = store
            .tool_usage(cid)
            .await?
            .into_iter()
            .map(|u| UsageRow {
                tool_use_id: u.tool_use_id,
                auto: u.auto.map(|a| a.as_str().to_owned()),
                duration_ms: u.duration_ms,
                created_at: u.created_at,
            })
            .collect();
        let mut artifacts = Vec::new();
        for a in store.conversation_artifacts(cid).await? {
            let v = store.artifact_version(&a.id, Some(a.version)).await?;
            artifacts.push(ArtifactRow {
                title: v.title,
                kind: serde_json::to_value(v.kind)
                    .ok()
                    .and_then(|k| k.as_str().map(str::to_owned))
                    .unwrap_or_default(),
                content: v.content,
            });
        }
        let tasks = store.task_list(cid).await?.items;
        let compactions = u32::try_from(store.compactions(cid).await?.len()).unwrap_or(u32::MAX);
        let (instructions, project_folders) = match &conversation.project_id {
            Some(p) => (
                Some(store.get_project(p).await?.instructions),
                store
                    .project_folders(p)
                    .await?
                    .into_iter()
                    .map(|f| f.path)
                    .collect(),
            ),
            None => (None, Vec::new()),
        };
        Ok(RunData {
            conversation_id: cid.to_owned(),
            title: conversation.title,
            model: conversation.model,
            created_at: conversation.created_at,
            messages,
            tool_usage,
            artifacts,
            tasks: (!tasks.is_empty()).then_some(tasks),
            compactions,
            // Runs are unattended in Auto, whatever the chat's own setting.
            mode: Some("auto".into()),
            instructions,
            project_folders,
        })
    }

    async fn score(
        &self,
        run: &BenchmarkRun,
        cid: &str,
        timeouts: Vec<ApprovalTimeout>,
    ) -> Result<RunScore, AgentError> {
        let data = self.run_data(cid).await?;
        let python = match &self.0.python {
            Some(p) => p.ready().await.map(|r| r.python),
            None => None,
        };
        let opts = ScoreOptions {
            label: run.label.clone(),
            workspace: self.workspace(),
            python,
            approval_timeouts: timeouts,
        };
        tokio::task::spawn_blocking(move || score_run(&data, &opts))
            .await
            .map_err(|e| AgentError::Invalid(format!("the scorer stopped: {e}")))
    }

    /// Ends the run: saves it, clears the current run and tells the sink.
    async fn finish(
        &self,
        mut run: BenchmarkRun,
        status: BenchmarkStatus,
        note: Option<String>,
    ) -> BenchmarkRun {
        run.status = status;
        run.finished_at = Some(now_ms());
        if note.is_some() {
            run.note = note;
        }
        let run = match self.0.store.update_benchmark_run(&run).await {
            Ok(r) => r,
            Err(e) => {
                tracing::warn!("couldn't save a benchmark run: {e}");
                run
            }
        };
        {
            let mut active = lock(&self.0.active);
            if active.as_ref().is_some_and(|a| a.run_id == run.id) {
                *active = None;
            }
        }
        tracing::info!(run = %run.id, status = status.as_str(), "benchmark run ended");
        self.emit(Some(run.clone()));
        self.sink().finished(&run);
        run
    }

    /// Imports the command-line kit's scored runs: every `score.json` under `folder`
    /// (`results\<label>\<time>\score.json`; `folder` may be `benchmark` or `results`).
    pub async fn import(&self, folder: PathBuf) -> Result<BenchmarkImport, AgentError> {
        let files = tokio::task::spawn_blocking(move || find_scores(&folder))
            .await
            .map_err(|e| AgentError::Invalid(e.to_string()))?;
        if files.is_empty() {
            return Err(AgentError::Invalid(
                "No score.json files were found there. Pick the kit's results folder.".into(),
            ));
        }
        let mut out = BenchmarkImport::default();
        for (path, text) in files {
            let shown = path.display().to_string();
            let value: serde_json::Value = match serde_json::from_str(&text) {
                Ok(v) => v,
                Err(e) => {
                    out.problems.push(format!("{shown}: {e}"));
                    continue;
                }
            };
            let Some(score) = RunScore::from_bench_json(&value) else {
                out.problems.push(format!("{shown}: not a benchmark score"));
                continue;
            };
            let chat_id = value
                .get("chat_id")
                .and_then(serde_json::Value::as_str)
                .map(str::to_owned);
            let started = value
                .get("started")
                .and_then(serde_json::Value::as_str)
                .unwrap_or_default();
            let scored = value
                .get("scored")
                .and_then(serde_json::Value::as_str)
                .unwrap_or_default();
            let key = format!(
                "{}|{}|{started}|{scored}",
                score.label,
                chat_id.as_deref().unwrap_or_default()
            );
            let chat = match &chat_id {
                Some(c) => self.0.store.get_conversation(c).await.ok(),
                None => None,
            };
            let started_at = chat.as_ref().map(|c| c.created_at).unwrap_or_else(|| {
                parse_local(started, self.0.zone.as_ref()).unwrap_or_else(now_ms)
            });
            #[allow(clippy::cast_possible_truncation)]
            let wall_ms = (score.speed.wall_secs * 1000.0) as i64;
            let run = BenchmarkRun {
                id: new_id(),
                conversation_id: chat.map(|c| c.id),
                model: score.model.clone(),
                label: score.label.clone(),
                kit: score.kit.clone(),
                status: BenchmarkStatus::Done,
                started_at,
                finished_at: Some(started_at + wall_ms),
                approval_timeout_secs: 0,
                thinking: false,
                effort: None,
                note: Some(format!("Imported from {shown}")),
                imported: true,
                score: Some(score),
            };
            if self.0.store.add_benchmark_run(&run, Some(&key)).await? {
                out.imported += 1;
                self.emit(Some(run));
            } else {
                out.skipped += 1;
            }
        }
        Ok(out)
    }
}

/// `score.json` files under `folder`, at most three levels down, with their text.
fn find_scores(folder: &Path) -> Vec<(PathBuf, String)> {
    fn walk(dir: &Path, depth: u32, out: &mut Vec<(PathBuf, String)>) {
        let Ok(entries) = std::fs::read_dir(dir) else {
            return;
        };
        let mut entries: Vec<PathBuf> = entries.flatten().map(|e| e.path()).collect();
        entries.sort();
        for p in entries {
            if p.is_dir() && depth < 4 {
                // The kit keeps each run's workspace beside its score: skip those.
                if p.file_name().is_some_and(|n| n == "workspace") {
                    continue;
                }
                walk(&p, depth + 1, out);
            } else if p.file_name().is_some_and(|n| n == "score.json")
                && let Ok(text) = std::fs::read_to_string(&p)
            {
                out.push((p, text));
            }
        }
    }
    let mut out = Vec::new();
    walk(folder, 0, &mut out);
    out
}

#[cfg(test)]
#[path = "runner_tests.rs"]
mod tests;
