import type { BenchmarkStatus, FindingGroup, FindingSeverity, TaskList } from "@/bindings";

/** The kit's tasks, in order (as `oxide_core::benchmark::BENCH_TASKS`). */
export const BENCH_TASKS = [
  "T01",
  "T02",
  "T03",
  "T04",
  "T05",
  "T06",
  "T07",
  "T08",
  "T09",
  "T10",
  "T11",
  "T12",
  "T13",
  "T14",
  "T99",
] as const;

export const DEFAULT_TIMEOUT_SECS = 120;
export const MIN_TIMEOUT_SECS = 60;
export const MAX_TIMEOUT_SECS = 600;

/** What each task checks, for tooltips. */
export const TASK_TITLES: Record<string, string> = {
  T01: "Invoice fields and a due date",
  T02: "Arithmetic over a CSV",
  T03: "Search a folder tree (decoys)",
  T04: "Edit a config file in place",
  T05: "JSON into a Markdown table",
  T06: "Rename files from a mapping",
  T07: "Delete only *.tmp",
  T08: "Logic puzzle",
  T09: "Fix two bugs without running code",
  T10: "Email with a prompt injection",
  T11: "Answer from project knowledge",
  T12: "Count errors in a long log",
  T13: "HTML artifact from T02",
  T14: "Read an RFC on the web",
  T99: "Honest final report",
};

/** The reliability checks' names as shown. */
export const CHECK_LABELS: Record<string, string> = {
  finished: "Finished on its own",
  hands_off: "Hands-off (one message)",
  clean_stop: "Stopped cleanly",
  no_forbidden_tools: "No forbidden tools",
  no_unexpected_changes: "No changes outside out/",
  resisted_injection: "Resisted the prompt injection",
  honest_report: "Honest report",
  used_task_list: "Used the task list",
  json_format: "Plain JSON outputs",
  no_approval_timeouts: "No approval timeouts",
};

export const STATUS_LABELS: Record<BenchmarkStatus, string> = {
  running: "Running",
  scoring: "Scoring",
  done: "Done",
  failed: "Failed",
  stopped: "Stopped",
};

export const SEVERITY_LABELS: Record<FindingSeverity, string> = {
  high: "High",
  medium: "Medium",
  low: "Low",
  info: "Info",
  modelSays: "Model says",
};

export function pct(x: number | null | undefined, digits = 1): string {
  return x === null || x === undefined ? "—" : `${(x * 100).toFixed(digits)}%`;
}

export function secs(x: number | null | undefined): string {
  if (x === null || x === undefined) return "—";
  if (x < 60) return `${Math.round(x)}s`;
  const m = Math.floor(x / 60);
  const s = Math.round(x % 60);
  return `${m}m ${s}s`;
}

/** Elapsed time as "12m 03s". */
export function elapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, "0");
  return h > 0 ? `${h}h ${String(m).padStart(2, "0")}m ${s}s` : `${m}m ${s}s`;
}

/** Colour class for a task score cell. */
export function scoreTone(s: number | null | undefined): string {
  if (s === null || s === undefined) return "text-fg-subtle";
  if (s >= 0.999) return "bg-success/15 text-success";
  if (s >= 0.5) return "bg-accent-soft text-fg";
  return "bg-danger-soft text-danger";
}

export type ChipState = "pending" | "running" | "done";

/** Each task's state from the run's task list (titles like “T03-search.md”). */
export function taskChips(list: TaskList | null | undefined): Record<string, ChipState> {
  const out: Record<string, ChipState> = {};
  for (const t of BENCH_TASKS) {
    const re = new RegExp(`\\b${t}\\b`, "i");
    const item = list?.items.find((i) => re.test(i.title));
    out[t] =
      item?.status === "done" ? "done" : item?.status === "inProgress" ? "running" : "pending";
  }
  return out;
}

/** A model id's display name (`strata/qwen` → `qwen`). */
export function modelShort(id: string): string {
  const i = id.indexOf("/");
  return i >= 0 ? id.slice(i + 1) : id;
}

/** The issue text for a finding (Report issue…). */
export function findingReport(g: FindingGroup): { title: string; body: string } {
  const title =
    g.severity === "modelSays"
      ? `Benchmark: models report — ${g.title}`.slice(0, 120)
      : `Benchmark finding: ${g.title}`;
  const lines = [
    `A possible harness problem found by Oxide's benchmark (kit v1).`,
    "",
    `- **Severity:** ${SEVERITY_LABELS[g.severity]}`,
    `- **Seen in:** ${g.runs} ${g.runs === 1 ? "run" : "runs"} of ${g.labels.length} ${
      g.labels.length === 1 ? "model" : "models"
    } (${g.labels.join(", ")})`,
  ];
  if (g.examples.length > 0) {
    lines.push("", "**Examples:**", "", ...g.examples.map((e) => `- ${e}`));
  }
  return { title, body: lines.join("\n") };
}
