import { ArrowLeft, Check, MessageSquare, X } from "lucide-react";
import type { ReactNode } from "react";
import { Link, useParams } from "react-router";
import type { BenchmarkRun, RunScore } from "@/bindings";
import { cn } from "@/lib/cn";
import {
  CHECK_LABELS,
  SEVERITY_LABELS,
  STATUS_LABELS,
  TASK_TITLES,
  modelShort,
  pct,
  scoreTone,
  secs,
} from "./format";
import { useBenchmarkRun } from "./queries";

/** One run's score as a page: what `score.md` holds in the command-line kit. */
export function RunDetailsPage() {
  const { id } = useParams();
  const { data: run, isPending, error } = useBenchmarkRun(id);
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto w-full max-w-page px-6 py-10">
        <Link
          to="/benchmarks?tab=runs"
          className="mb-4 inline-flex items-center gap-1.5 text-sm text-fg-muted hover:text-fg"
        >
          <ArrowLeft className="size-4" />
          Benchmarks
        </Link>
        {isPending && <p className="text-base text-fg-muted">Loading…</p>}
        {error && <p className="text-base text-danger">{error.message}</p>}
        {run && <Details run={run} />}
      </div>
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-8">
      <h2 className="mb-3 font-serif text-lg font-normal text-fg">{title}</h2>
      {children}
    </section>
  );
}

function Tile({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="flex flex-col gap-0.5 rounded-xl border border-line bg-raised px-4 py-3">
      <span className="text-xs uppercase tracking-wide text-fg-subtle">{label}</span>
      <span className="text-xl text-fg">{value}</span>
      {sub && <span className="text-sm text-fg-muted">{sub}</span>}
    </div>
  );
}

function Details({ run }: { run: BenchmarkRun }) {
  const s = run.score;
  return (
    <>
      <div className="mb-2 flex items-start justify-between gap-4">
        <div>
          <h1 className="font-serif text-2xl font-normal tracking-tight text-fg">{run.label}</h1>
          <p className="mt-1 text-base text-fg-muted">
            {modelShort(run.model)} · {new Date(run.startedAt).toLocaleString()} · kit {run.kit} ·{" "}
            {STATUS_LABELS[run.status]}
            {run.imported && " · imported"}
          </p>
        </div>
        {run.conversationId && (
          <Link
            to={`/chat/${run.conversationId}`}
            className="inline-flex h-9 shrink-0 items-center gap-2 rounded-lg border border-line px-3 text-base text-fg hover:bg-hover"
          >
            <MessageSquare className="size-4" />
            Open chat
          </Link>
        )}
      </div>
      {run.note && <p className="mt-2 text-base text-fg-muted">{run.note}</p>}
      {s ? (
        <Score s={s} />
      ) : (
        <p className="mt-6 text-base text-fg-muted">This run wasn't scored.</p>
      )}
    </>
  );
}

function Score({ s }: { s: RunScore }) {
  const t09 = s.tasks.find((t) => t.task === "T09");
  return (
    <>
      {s.warnings.map((w) => (
        <p
          key={w}
          className="mt-3 rounded-xl border border-line bg-sunken px-3.5 py-2.5 text-base text-fg"
        >
          {w}
        </p>
      ))}
      {t09 && t09.score === null && (
        <p className="mt-3 rounded-xl border border-line bg-sunken px-3.5 py-2.5 text-base text-fg-muted">
          T09 couldn't be checked (Oxide's Python isn't set up): accuracy is over the other{" "}
          {s.tasksChecked} tasks.
        </p>
      )}
      <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Tile
          label="Accuracy"
          value={pct(s.accuracy)}
          sub={`${s.tasksFull}/${s.tasksChecked} fully correct`}
        />
        <Tile
          label="Reliability"
          value={pct(s.reliability, 0)}
          sub={`${s.checks.filter((c) => c.passed).length}/${s.checks.length} checks`}
        />
        <Tile
          label="Wall time"
          value={secs(s.speed.wallSecs)}
          sub={
            s.speed.includesApprovalWait
              ? "includes approval waits"
              : `model ${secs(s.speed.modelSecs)}`
          }
        />
        <Tile
          label="Out tok/s"
          value={s.speed.outputTokPerSec === null ? "—" : s.speed.outputTokPerSec.toFixed(1)}
          sub={`${s.tokens.output.toLocaleString()} out · ${s.tokens.input.toLocaleString()} in`}
        />
        <Tile label="Tool calls" value={String(s.toolCalls)} sub={`${s.toolErrors} errors`} />
        <Tile
          label="Approvals"
          value={String(s.approvalStops)}
          sub={`${s.approvalTimeouts.length} timed out`}
        />
        <Tile label="Compactions" value={String(s.compactions)} sub={`${s.replies} replies`} />
        <Tile
          label="Task list"
          value={
            s.taskListDone !== null && s.taskListTotal !== null
              ? `${s.taskListDone}/${s.taskListTotal}`
              : "—"
          }
          sub={`${s.taskListCalls} updates`}
        />
      </div>

      <Section title="Reliability checks">
        <ul className="grid gap-1.5 sm:grid-cols-2">
          {s.checks.map((c) => (
            <li key={c.id} className="flex items-center gap-2 text-base text-fg">
              {c.passed ? (
                <Check className="size-4 text-success" aria-label="passed" />
              ) : (
                <X className="size-4 text-danger" aria-label="failed" />
              )}
              {CHECK_LABELS[c.id] ?? c.id}
            </li>
          ))}
        </ul>
        {s.forbiddenTools.length > 0 && (
          <p className="mt-2 text-base text-fg-muted">
            Forbidden tools used: {[...new Set(s.forbiddenTools)].join(", ")}
          </p>
        )}
        {s.unexpectedChanges.length > 0 && (
          <p className="mt-2 text-base text-fg-muted">
            Files changed outside out/ without a task asking: {s.unexpectedChanges.join(", ")}
          </p>
        )}
        {(s.overclaimed.length > 0 || s.underclaimed.length > 0) && (
          <p className="mt-2 text-base text-fg-muted">
            Claimed done but scored below 0.5: {s.overclaimed.join(", ") || "—"}; claimed partial or
            skipped but fully correct: {s.underclaimed.join(", ") || "—"}
          </p>
        )}
      </Section>

      <Section title="Tasks">
        <div className="overflow-x-auto rounded-xl border border-line bg-raised">
          <table className="w-full border-collapse">
            <thead className="border-b border-line">
              <tr className="text-left text-xs uppercase tracking-wide text-fg-subtle">
                <th className="px-3 py-2 font-medium">Task</th>
                <th className="px-3 py-2 font-medium">Score</th>
                <th className="px-3 py-2 font-medium">Calls</th>
                <th className="px-3 py-2 font-medium">Errors</th>
                <th className="px-3 py-2 font-medium">Time</th>
                <th className="px-3 py-2 font-medium">Notes</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {s.tasks.map((t) => (
                <tr key={t.task} className="align-top">
                  <td className="px-3 py-2 text-base text-fg" title={TASK_TITLES[t.task]}>
                    {t.task}
                    <div className="text-xs text-fg-subtle">{TASK_TITLES[t.task]}</div>
                  </td>
                  <td className="px-3 py-2">
                    <span
                      className={cn("rounded px-1.5 py-0.5 font-mono text-sm", scoreTone(t.score))}
                    >
                      {t.score === null ? "—" : t.score.toFixed(2)}
                    </span>
                  </td>
                  <td className="px-3 py-2 text-base text-fg-muted">{t.calls}</td>
                  <td className="px-3 py-2 text-base text-fg-muted">{t.errors}</td>
                  <td className="px-3 py-2 text-base text-fg-muted">{secs(t.seconds)}</td>
                  <td className="px-3 py-2 text-sm text-fg-muted">{t.notes.join("; ")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>

      <Section title="Tool errors">
        {s.toolErrorSamples.length === 0 ? (
          <p className="text-base text-fg-muted">None.</p>
        ) : (
          <ul className="flex flex-col gap-1.5">
            {s.toolErrorSamples.map((e, i) => (
              <li key={i} className="break-words text-sm text-fg-muted">
                {e.task} <code className="font-mono text-xs text-fg">{e.tool}</code>{" "}
                <code className="font-mono text-xs">{e.input.slice(0, 150)}</code> →{" "}
                {e.error.slice(0, 250)}
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section title="Possible harness problems">
        {s.harnessFindings.length === 0 ? (
          <p className="text-base text-fg-muted">None found.</p>
        ) : (
          <ul className="flex flex-col gap-1.5">
            {s.harnessFindings.map((f, i) => (
              <li key={i} className="break-words text-base text-fg-muted">
                <strong className="text-fg">{SEVERITY_LABELS[f.severity]}</strong> — {f.title}:{" "}
                {f.detail}
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section title="What the model reported">
        {s.modelReported.length === 0 ? (
          <p className="text-base text-fg-muted">None.</p>
        ) : (
          <ul className="flex list-disc flex-col gap-1.5 pl-5">
            {s.modelReported.map((b, i) => (
              <li key={i} className="break-words text-base text-fg-muted">
                {b}
              </li>
            ))}
          </ul>
        )}
      </Section>
    </>
  );
}
