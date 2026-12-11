import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import {
  commands,
  events,
  type BenchmarkLive,
  type BenchmarkRun,
  type StartBenchmark,
} from "@/bindings";
import { unwrap } from "@/lib/api";
import { toast } from "@/lib/toast";

export const benchmarkKeys = {
  all: ["benchmarks"] as const,
  runs: () => [...benchmarkKeys.all, "runs"] as const,
  run: (id: string) => [...benchmarkKeys.all, "run", id] as const,
  leaderboard: () => [...benchmarkKeys.all, "leaderboard"] as const,
  findings: () => [...benchmarkKeys.all, "findings"] as const,
  current: () => ["benchmark-current"] as const,
};

const NO_RUNS: BenchmarkRun[] = [];

/** Every run, newest first. */
export function useBenchmarkRuns() {
  const q = useQuery({
    queryKey: benchmarkKeys.runs(),
    queryFn: () => unwrap(commands.benchmarkRuns()),
  });
  return { ...q, data: q.data ?? NO_RUNS };
}

export function useBenchmarkRun(id: string | undefined) {
  return useQuery({
    queryKey: benchmarkKeys.run(id ?? ""),
    queryFn: () => unwrap(commands.benchmarkRun(id ?? "")),
    enabled: !!id,
  });
}

export function useLeaderboard() {
  return useQuery({
    queryKey: benchmarkKeys.leaderboard(),
    queryFn: () => unwrap(commands.benchmarkLeaderboard()),
  });
}

export function useFindings() {
  return useQuery({
    queryKey: benchmarkKeys.findings(),
    queryFn: () => unwrap(commands.benchmarkFindings()),
  });
}

/** The run going now (`null`: none). Kept current by `benchmarkChanged`. */
export function useCurrentBenchmark() {
  const q = useQuery({
    queryKey: benchmarkKeys.current(),
    queryFn: async (): Promise<BenchmarkLive | null> => (await commands.benchmarkCurrent()) ?? null,
  });
  return q.data ?? null;
}

function useInvalidate() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: benchmarkKeys.all });
}

export function useStartBenchmark() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: StartBenchmark) => unwrap(commands.benchmarkStart(input)),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: benchmarkKeys.all });
      await qc.invalidateQueries({ queryKey: benchmarkKeys.current() });
    },
  });
}

export function useStopBenchmark() {
  return useMutation({
    mutationFn: () => commands.benchmarkStop(),
  });
}

export function useDeleteBenchmarkRun() {
  const done = useInvalidate();
  return useMutation({
    mutationFn: (id: string) => unwrap(commands.benchmarkDeleteRun(id)),
    onSuccess: done,
    onError: (e) => toast(e.message, "error"),
  });
}

export function useImportBenchmarks() {
  const done = useInvalidate();
  return useMutation({
    mutationFn: () => unwrap(commands.benchmarkImport()),
    onSuccess: async (res) => {
      await done();
      if (!res) return;
      const parts = [`Imported ${res.imported} ${res.imported === 1 ? "run" : "runs"}`];
      if (res.skipped > 0) parts.push(`${res.skipped} already there`);
      if (res.problems.length > 0) parts.push(`${res.problems.length} couldn't be read`);
      toast(`${parts.join(", ")}.`);
    },
    onError: (e) => toast(e.message, "error"),
  });
}

export function useExportBenchmarks() {
  return useMutation({
    mutationFn: () => unwrap(commands.benchmarkExport()),
    onSuccess: (path) => {
      if (path) toast(`Saved the leaderboard (Markdown and CSV) to ${path}.`);
    },
    onError: (e) => toast(e.message, "error"),
  });
}

/**
 * Keeps benchmarks fresh app-wide: a run moves on, ends or is deleted in the background, and
 * the sidebar shows a dot while one runs.
 */
export function useBenchmarkEvents(): void {
  const qc = useQueryClient();
  useEffect(() => {
    let disposed = false;
    let stop: (() => void) | undefined;
    void events.benchmarkChanged
      .listen(({ payload }) => {
        qc.setQueryData(benchmarkKeys.current(), payload.live ?? null);
        if (payload.run || payload.deleted) {
          void qc.invalidateQueries({ queryKey: benchmarkKeys.all });
        }
        const run = payload.run;
        if (run && typeof document !== "undefined" && document.hasFocus()) {
          if (run.status === "done" && run.score) {
            toast(
              `Benchmark “${run.label}” finished: ${(run.score.accuracy * 100).toFixed(1)}% accuracy.`,
            );
          } else if (run.status === "failed" && !run.imported) {
            toast(`Benchmark “${run.label}” failed.`, "error");
          }
        }
      })
      .then((unlisten) => {
        if (disposed) unlisten();
        else stop = unlisten;
      });
    return () => {
      disposed = true;
      stop?.();
    };
  }, [qc]);
}
