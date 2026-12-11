import { Download, Gauge, Info, Plus, Upload, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router";
import { PageHeader, PrimaryButton } from "@/components/PageHeader";
import { usePythonStatus } from "@/features/python/queries";
import { cn } from "@/lib/cn";
import { FindingsList, LeaderboardTable, RunsTable } from "./BenchmarkTables";
import { CurrentRunCard } from "./CurrentRunCard";
import { NewRunDialog } from "./NewRunDialog";
import {
  useBenchmarkRuns,
  useCurrentBenchmark,
  useExportBenchmarks,
  useFindings,
  useImportBenchmarks,
  useLeaderboard,
} from "./queries";

type TabId = "leaderboard" | "runs" | "findings";

const TABS: Array<{ id: TabId; label: string }> = [
  { id: "leaderboard", label: "Leaderboard" },
  { id: "runs", label: "Runs" },
  { id: "findings", label: "Harness findings" },
];

/**
 * Benchmarks (Phase 37): pick a model, press Start, and Oxide runs the built-in task suite on
 * its own, scores what the model left behind, and keeps a leaderboard.
 */
export function BenchmarksPage() {
  const { data: runs, isPending } = useBenchmarkRuns();
  const live = useCurrentBenchmark();
  const [params, setParams] = useSearchParams();
  const tab: TabId = (TABS.find((t) => t.id === params.get("tab"))?.id ?? "leaderboard") as TabId;
  const labelFilter = params.get("label");
  const [creating, setCreating] = useState(false);
  const [shownId, setShownId] = useState<string | null>(null);
  const importRuns = useImportBenchmarks();
  const exportRuns = useExportBenchmarks();

  // The card follows the run going now, and stays (with its summary) once it ends.
  useEffect(() => {
    if (live) setShownId(live.runId);
  }, [live]);
  const shown = runs.find((r) => r.id === (live?.runId ?? shownId));

  const setTab = (id: TabId, label?: string) => {
    const next = new URLSearchParams();
    if (id !== "leaderboard") next.set("tab", id);
    if (label) next.set("label", label);
    setParams(next, { replace: true });
  };

  const empty = !isPending && runs.length === 0;

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto w-full max-w-[1200px] px-6 py-10">
        <PageHeader
          title="Benchmarks"
          action={
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => importRuns.mutate()}
                disabled={importRuns.isPending}
                className="inline-flex h-9 items-center gap-2 rounded-lg px-3 text-base text-fg-muted hover:bg-hover hover:text-fg disabled:opacity-40 [&_svg]:size-4"
              >
                <Upload />
                Import results…
              </button>
              <button
                type="button"
                onClick={() => exportRuns.mutate()}
                disabled={exportRuns.isPending || runs.every((r) => r.status !== "done")}
                className="inline-flex h-9 items-center gap-2 rounded-lg px-3 text-base text-fg-muted hover:bg-hover hover:text-fg disabled:opacity-40 [&_svg]:size-4"
              >
                <Download />
                Export…
              </button>
              <PrimaryButton
                onClick={() => setCreating(true)}
                disabled={live !== null}
                title={live ? "A run is going: stop it first" : undefined}
              >
                <Plus />
                New run
              </PrimaryButton>
            </div>
          }
        />
        <PythonNote />
        {shown && <CurrentRunCard run={shown} live={live} onDismiss={() => setShownId(null)} />}
        {empty ? (
          <div className="rounded-xl border border-dashed border-line-strong p-10 text-center">
            <Gauge className="mx-auto mb-3 size-6 text-fg-subtle" />
            <p className="text-md text-fg">No benchmark runs yet</p>
            <p className="mx-auto mt-1 max-w-xl text-base text-fg-muted">
              A run gives a model 15 tasks with known answers — files, a CSV, a log, a puzzle, a web
              page, an email with a prompt injection — and lets it work alone. Oxide then scores
              what it actually did: accuracy, speed and reliability.
            </p>
            <div className="mt-4 flex justify-center">
              <PrimaryButton onClick={() => setCreating(true)}>
                <Plus />
                New run
              </PrimaryButton>
            </div>
          </div>
        ) : (
          <>
            <div role="tablist" aria-label="Benchmarks" className="mb-4 flex items-center gap-4">
              {TABS.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  aria-selected={tab === t.id}
                  onClick={() => setTab(t.id)}
                  className={cn(
                    "border-b-2 pb-1 text-base transition-colors",
                    tab === t.id
                      ? "border-fg text-fg"
                      : "border-transparent text-fg-muted hover:text-fg",
                  )}
                >
                  {t.label}
                </button>
              ))}
            </div>
            {tab === "leaderboard" && <LeaderboardTab onOpenLabel={(l) => setTab("runs", l)} />}
            {tab === "runs" && <RunsTab label={labelFilter} onClearLabel={() => setTab("runs")} />}
            {tab === "findings" && <FindingsTab />}
          </>
        )}
      </div>
      <NewRunDialog open={creating} onOpenChange={setCreating} />
    </div>
  );
}

function LeaderboardTab({ onOpenLabel }: { onOpenLabel: (label: string) => void }) {
  const { data: rows = [], isPending } = useLeaderboard();
  if (!isPending && rows.length === 0) {
    return <p className="text-base text-fg-muted">No scored runs yet.</p>;
  }
  return <LeaderboardTable rows={rows} onOpenLabel={onOpenLabel} />;
}

function RunsTab({ label, onClearLabel }: { label: string | null; onClearLabel: () => void }) {
  const { data: runs } = useBenchmarkRuns();
  const shown = useMemo(
    () => (label ? runs.filter((r) => r.label === label) : runs),
    [runs, label],
  );
  return (
    <>
      {label && (
        <p className="mb-3 flex items-center gap-2 text-base text-fg-muted">
          Runs labelled <strong className="text-fg">{label}</strong>
          <button
            type="button"
            onClick={onClearLabel}
            aria-label="Show every run"
            className="rounded p-0.5 hover:bg-hover"
          >
            <X className="size-3.5" />
          </button>
        </p>
      )}
      <RunsTable runs={shown} />
    </>
  );
}

function FindingsTab() {
  const { data: groups = [], isPending } = useFindings();
  if (!isPending && groups.length === 0) {
    return <p className="text-base text-fg-muted">No harness findings so far.</p>;
  }
  return (
    <>
      <p className="mb-3 text-base text-fg-muted">
        Signs of bugs in Oxide itself, found in the runs and reported by the models. One that
        several models hit is probably Oxide's, not theirs.
      </p>
      <FindingsList groups={groups} />
    </>
  );
}

/** T09 runs the model's code with Oxide's Python: without it, T09 isn't checked. */
function PythonNote() {
  const { data: status } = usePythonStatus();
  if (!status || status.state === "ready") return null;
  return (
    <p className="mb-4 flex items-start gap-2 rounded-xl border border-line bg-sunken px-3.5 py-2.5 text-base text-fg-muted">
      <Info className="mt-0.5 size-4 shrink-0" />
      <span>
        Oxide's Python isn't set up, so T09 (fix two bugs) can't be checked: it's left out of
        accuracy. Set it up in Settings → Developer → Python.
      </span>
    </p>
  );
}
