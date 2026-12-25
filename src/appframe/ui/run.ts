/** Running something that takes time: progress, Stop, and how it ended. */
import { useCallback, useEffect, useRef, useState } from "react";
import { ai, app, type ModelInfo } from "../sdk";

export type RunStatus =
  | "idle"
  | "running"
  | "done"
  /** The user stopped it; what had arrived is kept. */
  | "stopped"
  /** The answer stopped at the model's output limit. */
  | "cut"
  | "failed"
  /** The user didn't allow a capability it needs. */
  | "denied";

/** What the work gets. */
export interface RunContext {
  /** Give it to every SDK call, so Stop reaches them. */
  signal: AbortSignal;
  /** Says what is happening now (“Reading the page”). */
  step: (label: string) => void;
  /** A detail beside the step (“1,200 characters”, “3 of 12”). */
  note: (text: string | null) => void;
  /** The model's answer was cut off: the run ends as `cut`. */
  cutOff: () => void;
}

export interface Run {
  status: RunStatus;
  busy: boolean;
  /** The step and its detail while it runs. */
  label: string;
  detail: string | null;
  /** Why it failed. */
  error: string | null;
  /** Seconds it has taken so far, or took. */
  seconds: number;
  start: (work: (c: RunContext) => Promise<void>) => Promise<void>;
  stop: () => void;
  /** Runs the last work once more. */
  again: () => void;
  /** Back to `idle` (hides the message). */
  clear: () => void;
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const codeOf = (e: unknown) =>
  typeof e === "object" && e !== null ? (e as { code?: unknown }).code : undefined;

export function useRun(): Run {
  const [state, setState] = useState<{
    status: RunStatus;
    label: string;
    detail: string | null;
    error: string | null;
  }>({ status: "idle", label: "", detail: null, error: null });
  const [seconds, setSeconds] = useState(0);
  const controller = useRef<AbortController | null>(null);
  const last = useRef<((c: RunContext) => Promise<void>) | null>(null);
  const started = useRef(0);
  const busy = state.status === "running";

  useEffect(() => {
    if (!busy) return;
    const t = setInterval(
      () => setSeconds(Math.round((Date.now() - started.current) / 1000)),
      1000,
    );
    return () => clearInterval(t);
  }, [busy]);

  // Leaving the app stops it.
  useEffect(() => () => controller.current?.abort(), []);

  const start = useCallback(async (work: (c: RunContext) => Promise<void>) => {
    if (controller.current) return;
    const mine = new AbortController();
    controller.current = mine;
    last.current = work;
    started.current = Date.now();
    setSeconds(0);
    setState({ status: "running", label: "Working", detail: null, error: null });
    let cut = false;
    let status: RunStatus = "done";
    let error: string | null = null;
    try {
      await work({
        signal: mine.signal,
        step: (label) => setState((s) => ({ ...s, label, detail: null })),
        note: (detail) => setState((s) => ({ ...s, detail })),
        cutOff: () => {
          cut = true;
        },
      });
      // Stopped between two calls: nothing threw, but it isn't complete.
      status = mine.signal.aborted ? "stopped" : cut ? "cut" : "done";
    } catch (e) {
      if (mine.signal.aborted || codeOf(e) === "cancelled") status = "stopped";
      else {
        status = codeOf(e) === "denied" ? "denied" : "failed";
        error = message(e);
      }
    } finally {
      controller.current = null;
      setSeconds(Math.round((Date.now() - started.current) / 1000));
      setState({ status, label: "", detail: null, error });
    }
  }, []);

  const stop = useCallback(() => controller.current?.abort(), []);
  const again = useCallback(() => {
    if (last.current) void start(last.current);
  }, [start]);
  const clear = useCallback(() => {
    if (!controller.current) setState({ status: "idle", label: "", detail: null, error: null });
  }, []);

  return { ...state, busy, seconds, start, stop, again, clear };
}

/** The app's chat model, and whether it is still being looked up. It follows the app's settings. */
export function useModel(): ModelInfo & { loading: boolean } {
  const [info, setInfo] = useState({ textModel: null, vision: null, loading: true } as ModelInfo & {
    loading: boolean;
  });
  useEffect(() => {
    let alive = true;
    const read = () =>
      void ai.info().then(
        (i) => alive && setInfo({ ...i, loading: false }),
        () => alive && setInfo((now) => ({ ...now, loading: false })),
      );
    read();
    const off = app.onSettings(read);
    return () => {
      alive = false;
      off();
    };
  }, []);
  return info;
}
