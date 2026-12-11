import type {
  BenchmarkChange,
  BenchmarkLive,
  BenchmarkRun,
  CommandError,
  FindingGroup,
  LeaderboardRow,
  Result,
  RunScore,
  StartBenchmark,
  commands as RealCommands,
} from "@/bindings";

/**
 * Benchmarks in the fake backend. Starting a run makes it the current one (no chat runs);
 * a test moves it on with `fakeBenchmarkLive()` and ends it with `finishFakeBenchmark()`,
 * which send the `benchmarkChanged` events the real runner sends.
 */
interface FakeBenchmarks {
  runs: BenchmarkRun[];
  live: BenchmarkLive | null;
  started: StartBenchmark[];
  stops: number;
  imports: number;
  exports: number;
  findings: FindingGroup[];
}

let bs: FakeBenchmarks;
let seq = 0;
let emit: (c: BenchmarkChange) => void = () => {};

export function setBenchmarkEmitter(f: (c: BenchmarkChange) => void): void {
  emit = f;
}

export function resetFakeBenchmarks(): void {
  bs = { runs: [], live: null, started: [], stops: 0, imports: 0, exports: 0, findings: [] };
  seq = 0;
}

export function fakeBenchmarkState(): Readonly<FakeBenchmarks> {
  return bs;
}

const ok = <T>(data: T): Promise<Result<T, CommandError>> =>
  Promise.resolve({ status: "ok", data });
const fail = (kind: CommandError["kind"], message: string): Promise<Result<never, CommandError>> =>
  Promise.resolve({ status: "error", error: { kind, message } });

const TASKS = [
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
];

/** A score with every task at `accuracy` (T09 not checked when `noPython`). */
export function fakeScore(
  label: string,
  accuracy: number,
  extra: Partial<RunScore> = {},
): RunScore {
  return {
    kit: "v1",
    model: "lmstudio/qwen3-8b",
    label,
    chatTitle: "Benchmark",
    accuracy,
    tasksFull: accuracy >= 0.999 ? 15 : 10,
    tasksChecked: 15,
    reliability: 0.9,
    checks: [
      { id: "finished", passed: true },
      { id: "no_approval_timeouts", passed: false },
    ],
    speed: {
      wallSecs: 180,
      toolSecs: 2,
      thinkingSecs: 10,
      modelSecs: 178,
      outputTokPerSec: 55.5,
      includesApprovalWait: false,
    },
    tokens: { input: 1000, output: 500, cacheRead: 0 },
    toolCalls: 80,
    toolErrors: 1,
    toolErrorRate: 0.0125,
    replies: 1,
    stopReason: "endTurn",
    permissionMode: "auto",
    autoMarks: [],
    approvalStops: 1,
    approvalTimeouts: [{ tool: "write_file", input: "{}", reason: "outside the folder" }],
    compactions: 0,
    taskListCalls: 16,
    taskListDone: 15,
    taskListTotal: 15,
    forbiddenTools: [],
    unexpectedChanges: [],
    overclaimed: [],
    underclaimed: [],
    tasks: TASKS.map((t) => ({
      task: t,
      score: t === "T08" ? 0.5 : accuracy,
      notes: t === "T08" ? ["parrot_owner 'Ana' (Cleo)"] : [],
      calls: 5,
      errors: 0,
      seconds: 12,
    })),
    toolErrorSamples: [],
    harnessFindings: [
      { severity: "medium", title: "approval card answered by the timeout", detail: "write_file" },
    ],
    modelReported: ["(search_files) odd results"],
    warnings: [],
    ...extra,
  };
}

/** A finished run, as stored. */
export function fakeRun(
  label: string,
  accuracy: number,
  over: Partial<BenchmarkRun> = {},
): BenchmarkRun {
  seq += 1;
  const started = 1_800_000_000_000 + seq * 1000;
  return {
    id: `run${seq}`,
    conversationId: `bench-chat-${seq}`,
    model: "lmstudio/qwen3-8b",
    label,
    kit: "v1",
    status: "done",
    startedAt: started,
    finishedAt: started + 180_000,
    approvalTimeoutSecs: 120,
    thinking: false,
    effort: null,
    note: null,
    imported: false,
    score: fakeScore(label, accuracy),
    ...over,
  };
}

/** Seeds finished runs (and the findings the page lists). */
export function seedFakeBenchmarks(runs: BenchmarkRun[], findings: FindingGroup[] = []): void {
  bs.runs = [...runs];
  bs.findings = findings;
}

function leaderboard(): LeaderboardRow[] {
  const labels = [...new Set(bs.runs.filter((r) => r.score).map((r) => r.label))];
  const rows = labels.map((label) => {
    const rs = bs.runs.filter((r) => r.label === label && r.score);
    const mean = (f: (s: RunScore) => number) =>
      rs.reduce((a, r) => a + f(r.score as RunScore), 0) / rs.length;
    return {
      label,
      model: rs[rs.length - 1]?.model ?? "",
      runs: rs.length,
      accuracy: mean((s) => s.accuracy),
      accuracySd: 0,
      tasksFull: mean((s) => s.tasksFull),
      reliability: mean((s) => s.reliability),
      finished: rs.length,
      wallSecsMedian: mean((s) => s.speed.wallSecs),
      outputTokPerSec: 55.5,
      toolCalls: mean((s) => s.toolCalls),
      toolErrorRate: mean((s) => s.toolErrorRate),
      approvalStops: mean((s) => s.approvalStops),
      approvalTimeouts: mean((s) => s.approvalTimeouts.length),
      perTask: TASKS.map((t) => mean((s) => s.tasks.find((x) => x.task === t)?.score ?? 0)),
    } satisfies LeaderboardRow;
  });
  return rows.sort((a, b) => b.accuracy - a.accuracy);
}

/** The current run moved on (a tool call, a card waiting). */
export function fakeBenchmarkLive(patch: Partial<BenchmarkLive>): void {
  if (!bs.live) return;
  bs.live = { ...bs.live, ...patch };
  emit({ run: null, deleted: null, live: bs.live });
}

/** Ends the current run: scored with `accuracy`, or stopped/failed when `null`. */
export function finishFakeBenchmark(
  accuracy: number | null,
  status: BenchmarkRun["status"] = "done",
): BenchmarkRun | undefined {
  const id = bs.live?.runId;
  const run = bs.runs.find((r) => r.id === id);
  if (!run) return undefined;
  run.status = accuracy === null ? status : "done";
  run.finishedAt = run.startedAt + 200_000;
  run.score = accuracy === null ? null : fakeScore(run.label, accuracy);
  if (accuracy === null && status === "stopped") run.note = "Stopped before the end; not scored.";
  bs.live = null;
  emit({ run: { ...run }, deleted: null, live: null });
  return run;
}

export const fakeBenchmarkCommands: Pick<
  typeof RealCommands,
  | "benchmarkStart"
  | "benchmarkStop"
  | "benchmarkCurrent"
  | "benchmarkRuns"
  | "benchmarkRun"
  | "benchmarkDeleteRun"
  | "benchmarkLeaderboard"
  | "benchmarkFindings"
  | "benchmarkImport"
  | "benchmarkExport"
> = {
  benchmarkStart: (input: StartBenchmark) => {
    if (bs.live)
      return fail("invalid", "A benchmark run is going. Stop it before starting another.");
    if (!input.model.trim()) return fail("invalid", "Pick a model for the run.");
    bs.started.push(input);
    seq += 1;
    const run: BenchmarkRun = {
      id: `run${seq}`,
      conversationId: `bench-chat-${seq}`,
      model: input.model,
      label: input.label?.trim() || input.model,
      kit: "v1",
      status: "running",
      startedAt: Date.now(),
      finishedAt: null,
      approvalTimeoutSecs: input.approvalTimeoutSecs,
      thinking: input.thinking,
      effort: input.effort,
      note: null,
      imported: false,
      score: null,
    };
    bs.runs.unshift(run);
    bs.live = {
      runId: run.id,
      conversationId: run.conversationId,
      lastTool: null,
      approval: null,
      approvalTimeouts: 0,
    };
    emit({ run, deleted: null, live: bs.live });
    return ok(run);
  },
  benchmarkStop: () => {
    bs.stops += 1;
    const going = bs.live !== null;
    if (going) finishFakeBenchmark(null, "stopped");
    return Promise.resolve(going);
  },
  benchmarkCurrent: () => Promise.resolve(bs.live),
  benchmarkRuns: () => ok([...bs.runs].sort((a, b) => b.startedAt - a.startedAt)),
  benchmarkRun: (id: string) => {
    const r = bs.runs.find((x) => x.id === id);
    return r ? ok(r) : fail("notFound", "benchmark run not found");
  },
  benchmarkDeleteRun: (id: string) => {
    bs.runs = bs.runs.filter((r) => r.id !== id);
    emit({ run: null, deleted: id, live: bs.live });
    return ok(null);
  },
  benchmarkLeaderboard: () => ok(leaderboard()),
  benchmarkFindings: () => ok(bs.findings),
  benchmarkImport: () => {
    bs.imports += 1;
    const run = fakeRun("smoke test", 0.9333, { imported: true, conversationId: null });
    bs.runs.push(run);
    return ok({ imported: 1, skipped: 0, problems: [] });
  },
  benchmarkExport: () => {
    bs.exports += 1;
    return ok("C:\\Users\\me\\LEADERBOARD.md");
  },
};
