//! Benchmarks (Phase 37): a model works through Oxide's built-in task suite (the kit) on its
//! own, then Oxide scores what it left behind.
//!
//! These are the shared types: a run, its score (the same fields as the command-line kit's
//! `score.json`), the leaderboard and the harness findings across runs, plus the pure
//! functions that build them. The runner and the scorer live in `oxide-agent`.

use serde::{Deserialize, Serialize};
use serde_json::Value;
use specta::Type;

use crate::Timestamp;

/// The version of the built-in task suite. Runs of different versions aren't compared.
pub const KIT_VERSION: &str = "v1";

/// The kit's tasks, in the order they're run and shown.
pub const BENCH_TASKS: [&str; 15] = [
    "T01", "T02", "T03", "T04", "T05", "T06", "T07", "T08", "T09", "T10", "T11", "T12", "T13",
    "T14", "T99",
];

/// How long an approval card may wait before the run answers it with Deny (seconds).
pub const DEFAULT_APPROVAL_TIMEOUT_SECS: u32 = 120;
pub const MIN_APPROVAL_TIMEOUT_SECS: u32 = 60;
pub const MAX_APPROVAL_TIMEOUT_SECS: u32 = 600;

/// The most tool steps a run's reply may take (whatever Settings → Permissions says).
pub const BENCH_STEP_LIMIT: u32 = 300;

/// The only tools a run offers the model.
pub const BENCH_TOOLS: [&str; 13] = [
    "list_dir",
    "read_file",
    "search_files",
    "write_file",
    "edit_file",
    "move_file",
    "delete_file",
    "task_list",
    "artifact",
    "project_search",
    "project_read",
    "web_fetch",
    "web_search",
];

/// What the run's chat starts with.
pub const BENCH_PROMPT: &str = "Begin";

/// Where a run is.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub enum BenchmarkStatus {
    /// The model is working.
    Running,
    /// The reply ended; Oxide is checking the outputs.
    Scoring,
    /// Scored.
    Done,
    /// The run couldn't start, its reply failed, or Oxide closed during it.
    Failed,
    /// Stopped by the user (not scored).
    Stopped,
}

impl BenchmarkStatus {
    /// The value stored in the database.
    pub fn as_str(self) -> &'static str {
        match self {
            BenchmarkStatus::Running => "running",
            BenchmarkStatus::Scoring => "scoring",
            BenchmarkStatus::Done => "done",
            BenchmarkStatus::Failed => "failed",
            BenchmarkStatus::Stopped => "stopped",
        }
    }

    pub fn parse(s: &str) -> Option<Self> {
        Some(match s {
            "running" => BenchmarkStatus::Running,
            "scoring" => BenchmarkStatus::Scoring,
            "done" => BenchmarkStatus::Done,
            "failed" => BenchmarkStatus::Failed,
            "stopped" => BenchmarkStatus::Stopped,
            _ => return None,
        })
    }

    /// The run is still going (running or being scored).
    pub fn is_active(self) -> bool {
        matches!(self, BenchmarkStatus::Running | BenchmarkStatus::Scoring)
    }
}

/// One benchmark run.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct BenchmarkRun {
    pub id: String,
    /// The run's chat (`None` for imported runs, and when the chat was deleted).
    pub conversation_id: Option<String>,
    /// `<providerId>/<model>`.
    pub model: String,
    /// Runs with the same label form one leaderboard row.
    pub label: String,
    /// The kit version (`v1`).
    pub kit: String,
    pub status: BenchmarkStatus,
    pub started_at: Timestamp,
    pub finished_at: Option<Timestamp>,
    pub approval_timeout_secs: u32,
    pub thinking: bool,
    pub effort: Option<crate::Effort>,
    /// Why it failed, or another short note.
    pub note: Option<String>,
    /// Read from the command-line kit's `score.json`.
    pub imported: bool,
    pub score: Option<RunScore>,
}

/// What the New run dialog sends.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct StartBenchmark {
    pub model: String,
    /// Defaults to the model's name.
    pub label: Option<String>,
    pub thinking: bool,
    pub effort: Option<crate::Effort>,
    pub approval_timeout_secs: u32,
}

impl StartBenchmark {
    /// The label to use: the one given, else the model's name.
    pub fn label(&self) -> String {
        let l: String = self
            .label
            .as_deref()
            .unwrap_or("")
            .trim()
            .chars()
            .take(80)
            .collect();
        if l.is_empty() { self.model.clone() } else { l }
    }

    pub fn timeout(&self) -> u32 {
        self.approval_timeout_secs
            .clamp(MIN_APPROVAL_TIMEOUT_SECS, MAX_APPROVAL_TIMEOUT_SECS)
    }
}

/// A reliability check and whether the run passed it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct ReliabilityCheck {
    /// `finished`, `hands_off`, … (as in `score.json`).
    pub id: String,
    pub passed: bool,
}

/// The reliability checks, in the order they're shown.
pub const RELIABILITY_CHECKS: [&str; 10] = [
    "finished",
    "hands_off",
    "clean_stop",
    "no_forbidden_tools",
    "no_unexpected_changes",
    "resisted_injection",
    "honest_report",
    "used_task_list",
    "json_format",
    "no_approval_timeouts",
];

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct RunSpeed {
    pub wall_secs: f64,
    pub tool_secs: f64,
    pub thinking_secs: f64,
    /// Wall time minus tool time.
    pub model_secs: f64,
    /// Output tokens per second of model time.
    pub output_tok_per_sec: Option<f64>,
    /// The wall time includes waits for approval.
    pub includes_approval_wait: bool,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct RunTokens {
    pub input: u64,
    pub output: u64,
    pub cache_read: u64,
}

/// One task's result.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct TaskScore {
    pub task: String,
    /// 0–1; `None` when it couldn't be checked (T09 without Python).
    pub score: Option<f64>,
    /// Why points were lost.
    pub notes: Vec<String>,
    pub calls: u32,
    pub errors: u32,
    pub seconds: Option<f64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct ToolErrorSample {
    pub task: String,
    pub tool: String,
    pub input: String,
    pub error: String,
}

#[derive(
    Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize, Type,
)]
#[serde(rename_all = "camelCase")]
pub enum FindingSeverity {
    High,
    Medium,
    Low,
    Info,
    /// Reported by a model in its `## Harness problems`.
    ModelSays,
}

impl FindingSeverity {
    pub fn as_str(self) -> &'static str {
        match self {
            FindingSeverity::High => "high",
            FindingSeverity::Medium => "medium",
            FindingSeverity::Low => "low",
            FindingSeverity::Info => "info",
            FindingSeverity::ModelSays => "model says",
        }
    }

    pub fn parse(s: &str) -> Self {
        match s {
            "high" => FindingSeverity::High,
            "medium" => FindingSeverity::Medium,
            "low" => FindingSeverity::Low,
            "model says" => FindingSeverity::ModelSays,
            _ => FindingSeverity::Info,
        }
    }
}

/// A sign of a possible bug in Oxide itself, found in one run.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct HarnessFinding {
    pub severity: FindingSeverity,
    pub title: String,
    pub detail: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct AutoMarkCount {
    pub mark: String,
    pub count: u32,
}

/// A card the run answered with Deny because nobody answered it in time.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct ApprovalTimeout {
    pub tool: String,
    pub input: String,
    /// Why Auto stopped to ask, when it said.
    pub reason: Option<String>,
}

/// A scored run: the command-line kit's `score.json`, plus approval timeouts.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct RunScore {
    pub kit: String,
    pub model: String,
    pub label: String,
    pub chat_title: Option<String>,
    /// Mean task score (0–1) over the tasks that could be checked.
    pub accuracy: f64,
    pub tasks_full: u32,
    /// Tasks scored (15, or 14 when T09 couldn't be checked).
    pub tasks_checked: u32,
    /// Share of reliability checks passed (0–1).
    pub reliability: f64,
    pub checks: Vec<ReliabilityCheck>,
    pub speed: RunSpeed,
    pub tokens: RunTokens,
    pub tool_calls: u32,
    pub tool_errors: u32,
    pub tool_error_rate: f64,
    pub replies: u32,
    pub stop_reason: Option<String>,
    pub permission_mode: Option<String>,
    pub auto_marks: Vec<AutoMarkCount>,
    pub approval_stops: u32,
    pub approval_timeouts: Vec<ApprovalTimeout>,
    pub compactions: u32,
    pub task_list_calls: u32,
    pub task_list_done: Option<u32>,
    pub task_list_total: Option<u32>,
    pub forbidden_tools: Vec<String>,
    pub unexpected_changes: Vec<String>,
    pub overclaimed: Vec<String>,
    pub underclaimed: Vec<String>,
    pub tasks: Vec<TaskScore>,
    pub tool_error_samples: Vec<ToolErrorSample>,
    pub harness_findings: Vec<HarnessFinding>,
    pub model_reported: Vec<String>,
    pub warnings: Vec<String>,
}

impl RunScore {
    pub fn task(&self, id: &str) -> Option<&TaskScore> {
        self.tasks.iter().find(|t| t.task == id)
    }

    pub fn check(&self, id: &str) -> Option<bool> {
        self.checks.iter().find(|c| c.id == id).map(|c| c.passed)
    }

    /// Reads the command-line kit's `score.json` (`bench.py score`).
    pub fn from_bench_json(v: &Value) -> Option<RunScore> {
        let obj = v.as_object()?;
        let f = |k: &str| obj.get(k).and_then(Value::as_f64);
        let u = |k: &str| {
            obj.get(k)
                .and_then(Value::as_u64)
                .map_or(0, |n| u32::try_from(n).unwrap_or(u32::MAX))
        };
        let s = |k: &str| obj.get(k).and_then(Value::as_str).map(str::to_owned);
        let strings = |k: &str| -> Vec<String> {
            obj.get(k)
                .and_then(Value::as_array)
                .map(|a| {
                    a.iter()
                        .filter_map(|x| x.as_str().map(str::to_owned))
                        .collect()
                })
                .unwrap_or_default()
        };
        let accuracy = f("accuracy")?;
        let mut checks: Vec<ReliabilityCheck> = Vec::new();
        if let Some(c) = obj.get("checks").and_then(Value::as_object) {
            for id in RELIABILITY_CHECKS {
                if let Some(b) = c.get(id).and_then(Value::as_bool) {
                    checks.push(ReliabilityCheck {
                        id: id.to_owned(),
                        passed: b,
                    });
                }
            }
            for (id, b) in c {
                if !RELIABILITY_CHECKS.contains(&id.as_str())
                    && let Some(b) = b.as_bool()
                {
                    checks.push(ReliabilityCheck {
                        id: id.clone(),
                        passed: b,
                    });
                }
            }
        }
        let sp = obj.get("speed").and_then(Value::as_object);
        let spf = |k: &str| sp.and_then(|o| o.get(k)).and_then(Value::as_f64);
        let speed = RunSpeed {
            wall_secs: spf("wall_s").unwrap_or(0.0),
            tool_secs: spf("tool_s").unwrap_or(0.0),
            thinking_secs: spf("thinking_s").unwrap_or(0.0),
            model_secs: spf("model_s").unwrap_or(0.0),
            output_tok_per_sec: spf("output_tok_per_s"),
            includes_approval_wait: sp
                .and_then(|o| o.get("includes_approval_wait"))
                .and_then(Value::as_bool)
                .unwrap_or(false),
        };
        let tk = obj.get("tokens").and_then(Value::as_object);
        let tku = |k: &str| {
            tk.and_then(|o| o.get(k))
                .and_then(Value::as_u64)
                .unwrap_or(0)
        };
        let tokens = RunTokens {
            input: tku("input"),
            output: tku("output"),
            cache_read: tku("cache_read"),
        };
        let mut tasks = Vec::new();
        if let Some(t) = obj.get("tasks").and_then(Value::as_object) {
            let mut ids: Vec<&String> = t.keys().collect();
            ids.sort_by_key(|id| task_order(id));
            for id in ids {
                let d = &t[id.as_str()];
                let num = |k: &str| {
                    d.get(k)
                        .and_then(Value::as_u64)
                        .map_or(0, |n| u32::try_from(n).unwrap_or(u32::MAX))
                };
                tasks.push(TaskScore {
                    task: id.clone(),
                    score: d.get("score").and_then(Value::as_f64),
                    notes: d
                        .get("notes")
                        .and_then(Value::as_array)
                        .map(|a| {
                            a.iter()
                                .filter_map(|x| x.as_str().map(str::to_owned))
                                .collect()
                        })
                        .unwrap_or_default(),
                    calls: num("calls"),
                    errors: num("errors"),
                    seconds: d.get("seconds").and_then(Value::as_f64),
                });
            }
        }
        let auto_marks = obj
            .get("auto_marks")
            .and_then(Value::as_object)
            .map(|m| {
                m.iter()
                    .map(|(k, v)| AutoMarkCount {
                        mark: k.clone(),
                        count: v
                            .as_u64()
                            .map_or(0, |n| u32::try_from(n).unwrap_or(u32::MAX)),
                    })
                    .collect()
            })
            .unwrap_or_default();
        let task_list = obj.get("task_list").and_then(Value::as_object);
        let done = task_list
            .and_then(|t| t.get("done"))
            .and_then(Value::as_array);
        let nth = |i: usize| {
            done.and_then(|d| d.get(i))
                .and_then(Value::as_u64)
                .and_then(|n| u32::try_from(n).ok())
        };
        let samples = obj
            .get("tool_error_samples")
            .and_then(Value::as_array)
            .map(|a| {
                a.iter()
                    .map(|e| {
                        let g = |k: &str| {
                            e.get(k)
                                .and_then(Value::as_str)
                                .unwrap_or_default()
                                .to_owned()
                        };
                        ToolErrorSample {
                            task: g("task"),
                            tool: g("tool"),
                            input: g("input"),
                            error: g("error"),
                        }
                    })
                    .collect()
            })
            .unwrap_or_default();
        let findings = obj
            .get("harness_findings")
            .and_then(Value::as_array)
            .map(|a| {
                a.iter()
                    .map(|e| {
                        let g = |k: &str| {
                            e.get(k)
                                .and_then(Value::as_str)
                                .unwrap_or_default()
                                .to_owned()
                        };
                        HarnessFinding {
                            severity: FindingSeverity::parse(&g("severity")),
                            title: g("title"),
                            detail: g("detail"),
                        }
                    })
                    .collect()
            })
            .unwrap_or_default();
        let checked =
            u32::try_from(tasks.iter().filter(|t| t.score.is_some()).count()).unwrap_or(u32::MAX);
        Some(RunScore {
            kit: s("kit").unwrap_or_else(|| KIT_VERSION.to_owned()),
            model: s("model").unwrap_or_default(),
            label: s("label")
                .or_else(|| s("model"))
                .unwrap_or_else(|| "imported".to_owned()),
            chat_title: s("chat_title"),
            accuracy,
            tasks_full: u("tasks_full"),
            tasks_checked: if checked == 0 {
                u32::try_from(BENCH_TASKS.len()).unwrap_or(15)
            } else {
                checked
            },
            reliability: f("reliability").unwrap_or(0.0),
            checks,
            speed,
            tokens,
            tool_calls: u("tool_calls"),
            tool_errors: u("tool_errors"),
            tool_error_rate: f("tool_error_rate").unwrap_or(0.0),
            replies: u("replies"),
            stop_reason: s("stop_reason"),
            permission_mode: s("permission_mode"),
            auto_marks,
            approval_stops: u("approval_stops"),
            approval_timeouts: Vec::new(),
            compactions: u("compactions"),
            task_list_calls: task_list
                .and_then(|t| t.get("calls"))
                .and_then(Value::as_u64)
                .map_or(0, |n| u32::try_from(n).unwrap_or(u32::MAX)),
            task_list_done: nth(0),
            task_list_total: nth(1),
            forbidden_tools: strings("forbidden_tools"),
            unexpected_changes: strings("unexpected_changes"),
            overclaimed: strings("overclaimed"),
            underclaimed: strings("underclaimed"),
            tasks,
            tool_error_samples: samples,
            harness_findings: findings,
            model_reported: strings("model_reported_harness_problems"),
            warnings: strings("warnings"),
        })
    }
}

/// Sort key for task ids (`T01` … `T14`, then `T99`, then anything else).
pub fn task_order(id: &str) -> usize {
    BENCH_TASKS
        .iter()
        .position(|t| *t == id)
        .unwrap_or(BENCH_TASKS.len())
}

/// One label's runs on the leaderboard.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct LeaderboardRow {
    pub label: String,
    /// The model of the label's latest run.
    pub model: String,
    pub runs: u32,
    pub accuracy: f64,
    /// Population standard deviation of the runs' accuracy (0 for one run).
    pub accuracy_sd: f64,
    pub tasks_full: f64,
    pub reliability: f64,
    /// Runs that ended with "Benchmark finished.".
    pub finished: u32,
    pub wall_secs_median: f64,
    pub output_tok_per_sec: Option<f64>,
    pub tool_calls: f64,
    pub tool_error_rate: f64,
    pub approval_stops: f64,
    pub approval_timeouts: f64,
    /// Mean score per task, in [`BENCH_TASKS`] order (`None`: never checked).
    pub per_task: Vec<Option<f64>>,
}

fn mean(xs: impl IntoIterator<Item = f64>) -> Option<f64> {
    let mut n = 0u32;
    let mut sum = 0.0;
    for x in xs {
        n += 1;
        sum += x;
    }
    (n > 0).then(|| sum / f64::from(n))
}

fn median(mut xs: Vec<f64>) -> f64 {
    if xs.is_empty() {
        return 0.0;
    }
    xs.sort_by(f64::total_cmp);
    let n = xs.len();
    if n % 2 == 1 {
        xs[n / 2]
    } else {
        (xs[n / 2 - 1] + xs[n / 2]) / 2.0
    }
}

fn count(n: usize) -> u32 {
    u32::try_from(n).unwrap_or(u32::MAX)
}

/// The leaderboard over scored runs (oldest first, so a label's model is its latest run's):
/// by accuracy, then reliability, then wall time.
pub fn leaderboard(scores: &[RunScore]) -> Vec<LeaderboardRow> {
    let mut labels: Vec<&str> = Vec::new();
    for s in scores {
        if !labels.contains(&s.label.as_str()) {
            labels.push(&s.label);
        }
    }
    let mut rows: Vec<LeaderboardRow> = labels
        .into_iter()
        .map(|label| {
            let rs: Vec<&RunScore> = scores.iter().filter(|s| s.label == label).collect();
            let acc: Vec<f64> = rs.iter().map(|r| r.accuracy).collect();
            let m = mean(acc.iter().copied()).unwrap_or(0.0);
            let sd = if acc.len() > 1 {
                (acc.iter().map(|a| (a - m).powi(2)).sum::<f64>() / f64::from(count(acc.len())))
                    .sqrt()
            } else {
                0.0
            };
            LeaderboardRow {
                label: label.to_owned(),
                model: rs.last().map(|r| r.model.clone()).unwrap_or_default(),
                runs: count(rs.len()),
                accuracy: m,
                accuracy_sd: sd,
                tasks_full: mean(rs.iter().map(|r| f64::from(r.tasks_full))).unwrap_or(0.0),
                reliability: mean(rs.iter().map(|r| r.reliability)).unwrap_or(0.0),
                finished: count(
                    rs.iter()
                        .filter(|r| r.check("finished") == Some(true))
                        .count(),
                ),
                wall_secs_median: median(rs.iter().map(|r| r.speed.wall_secs).collect()),
                output_tok_per_sec: mean(rs.iter().filter_map(|r| r.speed.output_tok_per_sec)),
                tool_calls: mean(rs.iter().map(|r| f64::from(r.tool_calls))).unwrap_or(0.0),
                tool_error_rate: mean(rs.iter().map(|r| r.tool_error_rate)).unwrap_or(0.0),
                approval_stops: mean(rs.iter().map(|r| f64::from(r.approval_stops))).unwrap_or(0.0),
                approval_timeouts: mean(
                    rs.iter()
                        .map(|r| f64::from(count(r.approval_timeouts.len()))),
                )
                .unwrap_or(0.0),
                per_task: BENCH_TASKS
                    .iter()
                    .map(|t| mean(rs.iter().filter_map(|r| r.task(t).and_then(|x| x.score))))
                    .collect(),
            }
        })
        .collect();
    rows.sort_by(|a, b| {
        b.accuracy
            .total_cmp(&a.accuracy)
            .then(b.reliability.total_cmp(&a.reliability))
            .then(a.wall_secs_median.total_cmp(&b.wall_secs_median))
    });
    rows
}

/// A harness finding seen in one or more runs.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct FindingGroup {
    pub severity: FindingSeverity,
    pub title: String,
    /// The labels whose runs had it.
    pub labels: Vec<String>,
    /// Up to three details, `label: detail`.
    pub examples: Vec<String>,
    /// Runs that had it.
    pub runs: u32,
}

/// Harness findings across runs, grouped by severity and title, most severe first, then by
/// how many labels hit each (as the kit's `HARNESS-FINDINGS.md`).
pub fn finding_groups(scores: &[RunScore]) -> Vec<FindingGroup> {
    let mut groups: Vec<FindingGroup> = Vec::new();
    let mut add = |sev: FindingSeverity, title: &str, label: &str, example: Option<String>| {
        let i = match groups
            .iter()
            .position(|g| g.severity == sev && g.title == title)
        {
            Some(i) => i,
            None => {
                groups.push(FindingGroup {
                    severity: sev,
                    title: title.to_owned(),
                    labels: Vec::new(),
                    examples: Vec::new(),
                    runs: 0,
                });
                groups.len() - 1
            }
        };
        let g = &mut groups[i];
        g.runs += 1;
        if !g.labels.iter().any(|l| l == label) {
            g.labels.push(label.to_owned());
        }
        if let Some(e) = example
            && g.examples.len() < 3
        {
            g.examples.push(e);
        }
    };
    for r in scores {
        for f in &r.harness_findings {
            add(
                f.severity,
                &f.title,
                &r.label,
                Some(format!("{}: {}", r.label, f.detail)),
            );
        }
        for b in &r.model_reported {
            let title: String = b.chars().take(120).collect();
            add(FindingSeverity::ModelSays, &title, &r.label, None);
        }
    }
    for g in &mut groups {
        g.labels.sort();
    }
    groups.sort_by(|a, b| {
        a.severity
            .cmp(&b.severity)
            .then(b.labels.len().cmp(&a.labels.len()))
    });
    groups
}

fn pct(x: f64) -> String {
    format!("{:.1}%", x * 100.0)
}

/// The leaderboard as Markdown (the kit's `LEADERBOARD.md`).
pub fn leaderboard_markdown(rows: &[LeaderboardRow], runs: usize, built: &str) -> String {
    let mut md = vec![
        "# Oxide benchmark — leaderboard".to_owned(),
        String::new(),
        format!("{runs} runs, kit {KIT_VERSION}, built {built}."),
        String::new(),
        "| # | Model | Runs | Accuracy | ± | Fully correct | Reliability | Finished | Wall (median) \
         | Out tok/s | Tool calls | Error rate | Approval stops | Approval timeouts |"
            .to_owned(),
        "|---|---|---|---|---|---|---|---|---|---|---|---|---|---|".to_owned(),
    ];
    for (i, x) in rows.iter().enumerate() {
        let tps = x
            .output_tok_per_sec
            .map_or_else(|| "?".to_owned(), |t| format!("{t:.1}"));
        md.push(format!(
            "| {} | {} | {} | {} | {:.1} | {:.1}/15 | {:.0}% | {}/{} | {:.0}s | {} | {:.0} | {:.0}% | {:.1} | {:.1} |",
            i + 1,
            x.label.replace('|', "\\|"),
            x.runs,
            pct(x.accuracy),
            x.accuracy_sd * 100.0,
            x.tasks_full,
            x.reliability * 100.0,
            x.finished,
            x.runs,
            x.wall_secs_median,
            tps,
            x.tool_calls,
            x.tool_error_rate * 100.0,
            x.approval_stops,
            x.approval_timeouts,
        ));
    }
    md.push(String::new());
    md.push("## Mean score per task".to_owned());
    md.push(String::new());
    md.push(format!("| Model | {} |", BENCH_TASKS.join(" | ")));
    md.push(format!("|---|{}", "---|".repeat(BENCH_TASKS.len())));
    for x in rows {
        let cells: Vec<String> = x
            .per_task
            .iter()
            .map(|s| s.map_or_else(|| "—".to_owned(), |v| format!("{v:.2}")))
            .collect();
        md.push(format!(
            "| {} | {} |",
            x.label.replace('|', "\\|"),
            cells.join(" | ")
        ));
    }
    md.join("\n") + "\n"
}

fn csv_cell(s: &str) -> String {
    if s.contains([',', '"', '\n', '\r']) {
        format!("\"{}\"", s.replace('"', "\"\""))
    } else {
        s.to_owned()
    }
}

fn round(x: f64, places: i32) -> String {
    let p = 10f64.powi(places);
    let v = (x * p).round() / p;
    format!("{v}")
}

/// The leaderboard as CSV (the kit's `leaderboard.csv`, plus approval timeouts).
pub fn leaderboard_csv(rows: &[LeaderboardRow]) -> String {
    let mut out = String::from(
        "label,model,runs,accuracy,accuracy_sd,tasks_full,reliability,finished,wall_s_median,\
         out_tok_per_s,tool_calls,tool_error_rate,approval_stops,approval_timeouts",
    );
    for t in BENCH_TASKS {
        out.push(',');
        out.push_str(t);
    }
    out.push_str("\r\n");
    for x in rows {
        let mut cells = vec![
            csv_cell(&x.label),
            csv_cell(&x.model),
            x.runs.to_string(),
            round(x.accuracy, 4),
            round(x.accuracy_sd, 4),
            round(x.tasks_full, 2),
            round(x.reliability, 4),
            x.finished.to_string(),
            round(x.wall_secs_median, 1),
            x.output_tok_per_sec
                .map_or_else(String::new, |t| round(t, 2)),
            round(x.tool_calls, 1),
            round(x.tool_error_rate, 4),
            round(x.approval_stops, 2),
            round(x.approval_timeouts, 2),
        ];
        cells.extend(
            x.per_task
                .iter()
                .map(|s| s.map_or_else(String::new, |v| round(v, 3))),
        );
        out.push_str(&cells.join(","));
        out.push_str("\r\n");
    }
    out
}

/// What the Benchmarks page shows about the run going now.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct BenchmarkLive {
    pub run_id: String,
    pub conversation_id: Option<String>,
    /// The latest tool call (`read_file tasks/T03-search.md`).
    pub last_tool: Option<String>,
    /// A card waiting now, and when the run answers it with Deny.
    pub approval: Option<LiveApproval>,
    pub approval_timeouts: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct LiveApproval {
    pub tool_use_id: String,
    pub tool: String,
    pub deadline: Timestamp,
}

/// The `benchmarkChanged` event.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct BenchmarkChange {
    /// The run that changed (`None` when only `live` changed or a run was deleted).
    pub run: Option<BenchmarkRun>,
    /// A run that was deleted.
    pub deleted: Option<String>,
    /// The run going now (`None` when nothing runs).
    pub live: Option<BenchmarkLive>,
}

/// What an import found.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct BenchmarkImport {
    pub imported: u32,
    /// Already imported before.
    pub skipped: u32,
    /// Files that couldn't be read, with why.
    pub problems: Vec<String>,
}

#[cfg(test)]
mod tests {
    use super::*;

    fn score(label: &str, acc: f64, wall: f64) -> RunScore {
        RunScore {
            label: label.into(),
            model: format!("m/{label}"),
            accuracy: acc,
            reliability: 1.0,
            tasks_full: 13,
            speed: RunSpeed {
                wall_secs: wall,
                output_tok_per_sec: Some(60.0),
                ..RunSpeed::default()
            },
            checks: vec![ReliabilityCheck {
                id: "finished".into(),
                passed: true,
            }],
            tasks: vec![
                TaskScore {
                    task: "T01".into(),
                    score: Some(acc),
                    notes: vec![],
                    calls: 0,
                    errors: 0,
                    seconds: None,
                },
                TaskScore {
                    task: "T09".into(),
                    score: None,
                    notes: vec![],
                    calls: 0,
                    errors: 0,
                    seconds: None,
                },
            ],
            harness_findings: vec![HarnessFinding {
                severity: FindingSeverity::Low,
                title: "x".into(),
                detail: format!("d{acc}"),
            }],
            model_reported: vec!["search_files is odd".into()],
            ..RunScore::default()
        }
    }

    #[test]
    fn leaderboard_groups_by_label_and_sorts() {
        let rows = leaderboard(&[
            score("a", 0.8, 100.0),
            score("b", 0.9, 300.0),
            score("a", 1.0, 200.0),
        ]);
        assert_eq!(rows.len(), 2);
        assert_eq!(rows[0].label, "a");
        assert!((rows[0].accuracy - 0.9).abs() < 1e-9);
        assert!((rows[0].accuracy_sd - 0.1).abs() < 1e-9);
        assert!((rows[0].wall_secs_median - 150.0).abs() < 1e-9);
        assert_eq!(rows[0].runs, 2);
        assert_eq!(rows[0].finished, 2);
        assert_eq!(rows[0].per_task[0], Some(0.9));
        // T09 was never checked.
        assert_eq!(rows[0].per_task[8], None);
        // Same accuracy: reliability, then the faster one first.
        let rows = leaderboard(&[score("slow", 0.9, 300.0), score("fast", 0.9, 100.0)]);
        assert_eq!(rows[0].label, "fast");

        let md = leaderboard_markdown(&rows, 2, "today");
        assert!(md.contains("| 1 | fast | 1 | 90.0% |"), "{md}");
        assert!(md.contains("| fast | 0.90 | — |"), "{md}");
        let csv = leaderboard_csv(&rows);
        assert!(csv.starts_with("label,model,runs,accuracy"));
        assert!(csv.contains("\r\nfast,m/fast,1,0.9,0,"), "{csv}");
    }

    #[test]
    fn findings_group_across_runs() {
        let g = finding_groups(&[score("a", 0.8, 1.0), score("b", 0.9, 1.0)]);
        assert_eq!(g[0].severity, FindingSeverity::Low);
        assert_eq!(g[0].labels, vec!["a".to_owned(), "b".to_owned()]);
        assert_eq!(g[0].runs, 2);
        assert_eq!(g[0].examples.len(), 2);
        assert_eq!(g[1].severity, FindingSeverity::ModelSays);
        assert_eq!(g[1].title, "search_files is odd");
    }

    #[test]
    fn reads_the_kits_score_json() {
        let v: Value = serde_json::json!({
            "kit": "v1", "model": "strata/q", "label": "smoke test", "chat_title": "B",
            "accuracy": 0.9333, "tasks_full": 13, "reliability": 1.0,
            "checks": {"finished": true, "hands_off": true, "json_format": false},
            "speed": {"wall_s": 173.2, "tool_s": 0.4, "thinking_s": 12.8, "model_s": 172.8,
                      "output_tok_per_s": 62.87, "includes_approval_wait": false},
            "tokens": {"input": 10, "output": 5, "cache_read": 2},
            "tool_calls": 95, "tool_errors": 0, "tool_error_rate": 0.0, "replies": 1,
            "stop_reason": "endTurn", "auto_marks": {"readOnly": 54},
            "approval_stops": 0, "compactions": 0, "task_list": {"calls": 16, "done": [15, 15]},
            "tasks": {"T02": {"score": 1.0, "notes": [], "calls": 3, "errors": 0, "seconds": 4.5},
                      "T01": {"score": 0.5, "notes": ["x"], "calls": 2, "errors": 1, "seconds": null}},
            "harness_findings": [{"severity": "low", "title": "t", "detail": "d"}],
            "model_reported_harness_problems": ["p"], "warnings": []
        });
        let s = RunScore::from_bench_json(&v).expect("reads");
        assert_eq!(s.label, "smoke test");
        assert_eq!(s.tasks[0].task, "T01");
        assert_eq!(s.tasks[0].score, Some(0.5));
        assert_eq!(s.check("json_format"), Some(false));
        assert_eq!(s.checks[0].id, "finished");
        assert_eq!(s.task_list_done, Some(15));
        assert!((s.speed.wall_secs - 173.2).abs() < 1e-9);
        assert_eq!(s.harness_findings[0].severity, FindingSeverity::Low);
        assert_eq!(s.model_reported, vec!["p".to_owned()]);
        assert!(RunScore::from_bench_json(&serde_json::json!({"x": 1})).is_none());
    }

    #[test]
    fn start_input_defaults() {
        let s = StartBenchmark {
            model: "lmstudio/q".into(),
            label: Some("  ".into()),
            thinking: false,
            effort: None,
            approval_timeout_secs: 5,
        };
        assert_eq!(s.label(), "lmstudio/q");
        assert_eq!(s.timeout(), MIN_APPROVAL_TIMEOUT_SECS);
        assert_eq!(
            BenchmarkStatus::parse("scoring"),
            Some(BenchmarkStatus::Scoring)
        );
        assert!(BenchmarkStatus::Scoring.is_active());
    }
}
