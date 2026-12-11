import { ArrowDown, ArrowUp, Bug, MessageSquare, MoreHorizontal, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { Link, useNavigate } from "react-router";
import type { BenchmarkRun, FindingGroup, LeaderboardRow } from "@/bindings";
import { IconButton } from "@/components/ui/IconButton";
import { MenuContent, MenuItem, MenuRoot, MenuTrigger } from "@/components/ui/Menu";
import { ConfirmDialog } from "@/features/projects/ProjectDialogs";
import { useReportDialog } from "@/features/reports/store";
import { cn } from "@/lib/cn";
import {
  BENCH_TASKS,
  SEVERITY_LABELS,
  STATUS_LABELS,
  TASK_TITLES,
  findingReport,
  modelShort,
  pct,
  scoreTone,
  secs,
} from "./format";
import { useDeleteBenchmarkRun } from "./queries";

const th = "px-2.5 py-2 text-left text-xs font-medium uppercase tracking-wide text-fg-subtle";
const td = "px-2.5 py-2 text-base text-fg";

type SortKey =
  | "rank"
  | "label"
  | "runs"
  | "accuracy"
  | "reliability"
  | "wall"
  | "tps"
  | "calls"
  | "errors"
  | "stops";

const SORTS: Record<Exclude<SortKey, "rank">, (r: LeaderboardRow) => number | string> = {
  label: (r) => r.label.toLowerCase(),
  runs: (r) => r.runs,
  accuracy: (r) => r.accuracy,
  reliability: (r) => r.reliability,
  wall: (r) => r.wallSecsMedian,
  tps: (r) => r.outputTokPerSec ?? -1,
  calls: (r) => r.toolCalls,
  errors: (r) => r.toolErrorRate,
  stops: (r) => r.approvalStops + r.approvalTimeouts,
};

/** The leaderboard: sortable columns and a colour-coded cell per task. A row opens its runs. */
export function LeaderboardTable({
  rows,
  onOpenLabel,
}: {
  rows: LeaderboardRow[];
  onOpenLabel: (label: string) => void;
}) {
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: "rank", desc: false });
  const ranked = useMemo(() => rows.map((r, i) => ({ r, rank: i + 1 })), [rows]);
  const sorted = useMemo(() => {
    if (sort.key === "rank") return sort.desc ? [...ranked].reverse() : ranked;
    const f = SORTS[sort.key];
    return [...ranked].sort((a, b) => {
      const x = f(a.r);
      const y = f(b.r);
      const c = x < y ? -1 : x > y ? 1 : 0;
      return sort.desc ? -c : c;
    });
  }, [ranked, sort]);
  const header = (key: SortKey, label: string, title?: string) => {
    const on = sort.key === key;
    return (
      <th className={th} aria-sort={on ? (sort.desc ? "descending" : "ascending") : "none"}>
        <button
          type="button"
          title={title}
          onClick={() =>
            setSort((s) => ({
              key,
              desc: s.key === key ? !s.desc : key !== "rank" && key !== "label" && key !== "wall",
            }))
          }
          className="inline-flex items-center gap-0.5 uppercase hover:text-fg"
        >
          {label}
          {on && (sort.desc ? <ArrowDown className="size-3" /> : <ArrowUp className="size-3" />)}
        </button>
      </th>
    );
  };
  return (
    <div className="overflow-x-auto rounded-xl border border-line bg-raised">
      <table className="w-full border-collapse">
        <thead className="border-b border-line">
          <tr>
            {header("rank", "#")}
            {header("label", "Model")}
            {header("runs", "Runs")}
            {header("accuracy", "Accuracy")}
            {header("reliability", "Reliability")}
            {header("wall", "Wall", "Median wall time")}
            {header("tps", "Tok/s", "Output tokens per second of model time")}
            {header("calls", "Calls", "Tool calls per run")}
            {header("errors", "Errors", "Tool error rate")}
            {header("stops", "Stops", "Approval stops and timeouts per run")}
            {BENCH_TASKS.map((t) => (
              <th key={t} className={cn(th, "text-center")} title={TASK_TITLES[t]}>
                {t}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {sorted.map(({ r, rank }) => (
            <tr
              key={r.label}
              onClick={() => onOpenLabel(r.label)}
              className="cursor-pointer hover:bg-hover"
            >
              <td className={cn(td, "text-fg-muted")}>{rank}</td>
              <td className={td}>
                <button
                  type="button"
                  className="text-left font-medium hover:underline"
                  onClick={(e) => {
                    e.stopPropagation();
                    onOpenLabel(r.label);
                  }}
                >
                  {r.label}
                </button>
                {r.label !== r.model && (
                  <div className="text-xs text-fg-subtle">{modelShort(r.model)}</div>
                )}
              </td>
              <td className={td}>{r.runs}</td>
              <td className={td}>
                {pct(r.accuracy)}
                {r.runs > 1 && (
                  <span className="text-xs text-fg-subtle">
                    {" "}
                    ±{(r.accuracySd * 100).toFixed(1)}
                  </span>
                )}
              </td>
              <td className={td}>{pct(r.reliability, 0)}</td>
              <td className={td}>{secs(r.wallSecsMedian)}</td>
              <td className={td}>
                {r.outputTokPerSec === null ? "—" : r.outputTokPerSec.toFixed(1)}
              </td>
              <td className={td}>{Math.round(r.toolCalls)}</td>
              <td className={td}>{pct(r.toolErrorRate, 0)}</td>
              <td className={td}>
                {(r.approvalStops + r.approvalTimeouts).toFixed(r.runs > 1 ? 1 : 0)}
              </td>
              {r.perTask.map((s, i) => (
                <td
                  key={BENCH_TASKS[i]}
                  className={cn("px-1 py-2 text-center font-mono text-xs", scoreTone(s))}
                  title={`${BENCH_TASKS[i]}: ${s === null ? "not checked" : s.toFixed(2)}`}
                >
                  {s === null ? "—" : s.toFixed(2)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Every run: date, label, model, accuracy, reliability, wall time and status, with ⋯. */
export function RunsTable({ runs }: { runs: BenchmarkRun[] }) {
  const navigate = useNavigate();
  const del = useDeleteBenchmarkRun();
  const [deleting, setDeleting] = useState<BenchmarkRun | null>(null);
  return (
    <>
      <div className="overflow-x-auto rounded-xl border border-line bg-raised">
        <table className="w-full border-collapse">
          <thead className="border-b border-line">
            <tr>
              <th className={th}>Date</th>
              <th className={th}>Label</th>
              <th className={th}>Model</th>
              <th className={th}>Accuracy</th>
              <th className={th}>Reliability</th>
              <th className={th}>Wall</th>
              <th className={th}>Status</th>
              <th className={th}>
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {runs.map((r) => (
              <tr key={r.id} className="hover:bg-hover">
                <td className={cn(td, "whitespace-nowrap text-fg-muted")}>
                  {new Date(r.startedAt).toLocaleString()}
                </td>
                <td className={td}>
                  <Link to={`/benchmarks/runs/${r.id}`} className="font-medium hover:underline">
                    {r.label}
                  </Link>
                  {r.imported && <span className="ml-1.5 text-xs text-fg-subtle">imported</span>}
                </td>
                <td className={cn(td, "text-fg-muted")}>{modelShort(r.model)}</td>
                <td className={td}>{pct(r.score?.accuracy)}</td>
                <td className={td}>{pct(r.score?.reliability, 0)}</td>
                <td className={td}>{secs(r.score?.speed.wallSecs)}</td>
                <td className={td} title={r.note ?? undefined}>
                  {STATUS_LABELS[r.status]}
                </td>
                <td className="px-1.5 py-1 text-right">
                  <MenuRoot>
                    <MenuTrigger asChild>
                      <IconButton size="sm" label={`More for ${r.label}`}>
                        <MoreHorizontal className="size-4" />
                      </IconButton>
                    </MenuTrigger>
                    <MenuContent align="end">
                      <MenuItem
                        disabled={!r.conversationId}
                        onSelect={() => r.conversationId && navigate(`/chat/${r.conversationId}`)}
                      >
                        <MessageSquare className="size-4" />
                        Open chat
                      </MenuItem>
                      <MenuItem onSelect={() => navigate(`/benchmarks/runs/${r.id}`)}>
                        View details
                      </MenuItem>
                      <MenuItem
                        danger
                        disabled={r.status === "running" || r.status === "scoring"}
                        onSelect={() => setDeleting(r)}
                      >
                        <Trash2 className="size-4" />
                        Delete
                      </MenuItem>
                    </MenuContent>
                  </MenuRoot>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(o) => !o && setDeleting(null)}
        title="Delete this run?"
        body="The run, its score and its chat are deleted. This can't be undone."
        confirmLabel="Delete"
        onConfirm={() => deleting && del.mutate(deleting.id)}
      />
    </>
  );
}

const SEVERITY_TONE: Record<string, string> = {
  high: "bg-danger text-app",
  medium: "bg-danger-soft text-danger",
  low: "bg-accent-soft text-fg",
  info: "bg-sunken text-fg-muted",
  modelSays: "bg-sunken text-fg",
};

/** Possible harness problems across runs: by severity, then by how many models hit them. */
export function FindingsList({ groups }: { groups: FindingGroup[] }) {
  const openReport = useReportDialog((s) => s.openReport);
  return (
    <ul className="flex flex-col divide-y divide-line overflow-hidden rounded-xl border border-line bg-raised">
      {groups.map((g) => (
        <li key={`${g.severity}|${g.title}`} className="flex flex-col gap-1.5 px-4 py-3">
          <div className="flex items-start gap-2.5">
            <span
              className={cn(
                "mt-0.5 shrink-0 rounded px-1.5 py-0.5 text-xs font-medium",
                SEVERITY_TONE[g.severity],
              )}
            >
              {SEVERITY_LABELS[g.severity]}
            </span>
            <div className="flex min-w-0 flex-1 flex-col">
              <span className="text-md text-fg">{g.title}</span>
              <span className="text-sm text-fg-muted">
                {g.labels.length} {g.labels.length === 1 ? "model" : "models"} ({g.runs}{" "}
                {g.runs === 1 ? "run" : "runs"}): {g.labels.join(", ")}
              </span>
            </div>
            <button
              type="button"
              onClick={() => {
                const r = findingReport(g);
                openReport("bug", { title: r.title, body: r.body, chatId: null });
              }}
              className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg px-2.5 text-sm text-fg-muted hover:bg-hover hover:text-fg"
            >
              <Bug className="size-4" />
              Report issue…
            </button>
          </div>
          {g.examples.length > 0 && (
            <ul className="ml-[52px] flex flex-col gap-0.5">
              {g.examples.map((e) => (
                <li key={e} className="break-words text-sm text-fg-muted">
                  {e}
                </li>
              ))}
            </ul>
          )}
        </li>
      ))}
    </ul>
  );
}
