import { Gauge, MessageSquare, Square, X } from "lucide-react";
import { useEffect, useState } from "react";
import { Link } from "react-router";
import type { BenchmarkLive, BenchmarkRun } from "@/bindings";
import { IconButton } from "@/components/ui/IconButton";
import { useTaskList } from "@/features/workspace/queries";
import { cn } from "@/lib/cn";
import {
  BENCH_TASKS,
  STATUS_LABELS,
  TASK_TITLES,
  elapsed,
  modelShort,
  pct,
  secs,
  taskChips,
  type ChipState,
} from "./format";
import { useStopBenchmark } from "./queries";

function useNow(on: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!on) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [on]);
  return now;
}

const CHIP: Record<ChipState, string> = {
  pending: "border-line text-fg-subtle",
  running: "border-accent bg-accent-soft text-fg",
  done: "border-transparent bg-success/15 text-success",
};

/**
 * The run going now (model, time, a chip per task, the latest tool call, a card waiting with
 * its countdown, Open chat and Stop), then its summary once it ends.
 */
export function CurrentRunCard({
  run,
  live,
  onDismiss,
}: {
  run: BenchmarkRun;
  live: BenchmarkLive | null;
  onDismiss: () => void;
}) {
  const active = run.status === "running" || run.status === "scoring";
  const now = useNow(active);
  const { data: tasks } = useTaskList(run.conversationId ?? undefined);
  const chips = taskChips(tasks);
  const stop = useStopBenchmark();
  const lv = live && live.runId === run.id ? live : null;
  const left = lv?.approval ? Math.max(0, Math.ceil((lv.approval.deadline - now) / 1000)) : 0;

  return (
    <section
      aria-label="Current run"
      className="mb-6 rounded-xl border border-line bg-raised px-4 py-3.5"
    >
      <div className="flex items-center gap-3">
        <Gauge className={cn("size-5 shrink-0", active ? "text-accent" : "text-fg-muted")} />
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-md font-medium text-fg">{run.label}</span>
          <span className="truncate text-sm text-fg-muted">
            {modelShort(run.model)} · {STATUS_LABELS[run.status]}
            {active
              ? ` · ${elapsed(now - run.startedAt)}`
              : run.finishedAt
                ? ` · ${elapsed(run.finishedAt - run.startedAt)}`
                : ""}
          </span>
        </div>
        {run.conversationId && (
          <Link
            to={`/chat/${run.conversationId}`}
            className="inline-flex shrink-0 items-center gap-1.5 text-sm text-accent hover:underline"
          >
            <MessageSquare className="size-4" />
            Open chat
          </Link>
        )}
        {active ? (
          <button
            type="button"
            onClick={() => stop.mutate()}
            disabled={run.status === "scoring"}
            className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-line px-3 text-sm text-fg hover:bg-hover disabled:opacity-40"
          >
            <Square className="size-3.5" />
            Stop
          </button>
        ) : (
          <IconButton size="sm" label="Dismiss" onClick={onDismiss}>
            <X className="size-4" />
          </IconButton>
        )}
      </div>

      <ul aria-label="Tasks" className="mt-3 flex flex-wrap gap-1.5">
        {BENCH_TASKS.map((t) => {
          const state = active || run.status === "stopped" ? chips[t] : undefined;
          const score = run.score?.tasks.find((x) => x.task === t)?.score;
          return (
            <li
              key={t}
              title={`${t}: ${TASK_TITLES[t] ?? ""}`}
              data-state={state ?? "scored"}
              className={cn(
                "rounded-md border px-1.5 py-0.5 font-mono text-xs",
                state
                  ? CHIP[state]
                  : score === undefined || score === null
                    ? "border-line text-fg-subtle"
                    : score >= 0.999
                      ? CHIP.done
                      : score >= 0.5
                        ? "border-transparent bg-accent-soft text-fg"
                        : "border-transparent bg-danger-soft text-danger",
              )}
            >
              {t}
            </li>
          );
        })}
      </ul>

      {active && (
        <div className="mt-3 flex flex-col gap-1.5 text-sm">
          {lv?.lastTool && (
            <p className="truncate text-fg-muted">
              <span className="text-fg-subtle">Latest: </span>
              <span className="font-mono text-xs">{lv.lastTool}</span>
            </p>
          )}
          {lv?.approval && (
            <p role="status" className="text-fg">
              Waiting for approval of <span className="font-mono text-xs">{lv.approval.tool}</span>{" "}
              — denied in {left}s unless you answer it in the chat.
            </p>
          )}
          {run.status === "scoring" && <p className="text-fg-muted">Scoring the outputs…</p>}
        </div>
      )}

      {!active && (
        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-fg-muted">
          {run.score ? (
            <>
              <span>
                Accuracy <strong className="text-fg">{pct(run.score.accuracy)}</strong>
              </span>
              <span>
                Reliability <strong className="text-fg">{pct(run.score.reliability, 0)}</strong>
              </span>
              <span>Wall {secs(run.score.speed.wallSecs)}</span>
              <span>{run.score.toolCalls} tool calls</span>
            </>
          ) : (
            <span>{run.note ?? STATUS_LABELS[run.status]}</span>
          )}
          <Link to={`/benchmarks/runs/${run.id}`} className="text-accent hover:underline">
            View details
          </Link>
        </div>
      )}
    </section>
  );
}
