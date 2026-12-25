/** The layout of a tool: what goes in on the left, what comes out on the right. */
import { LoaderCircle, Square } from "lucide-react";
import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { cn } from "@/lib/cn";
import { app, storage } from "../sdk";
import { Button, Notice } from "./parts";
import { useModel, type Run } from "./run";

/** From this width (of the app itself) the two sides are beside each other. */
const SIDE_BY_SIDE = 720;
const MIN_LEFT = 280;
const MIN_RIGHT = 340;
const DEFAULT_LEFT = 360;
const LEFT_KEY = "ui:left";

/** An element's width as it changes. */
function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(() => window.innerWidth);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const o = new ResizeObserver(([e]) => e && setWidth(e.contentRect.width));
    o.observe(el);
    return () => o.disconnect();
  }, []);
  return [ref, width] as const;
}

function clock(s: number): string {
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`;
}

/** How the last run ended, when that needs saying, and what to do about it. */
export function RunNotice({ run, onContinue }: { run: Run; onContinue?: () => void }) {
  switch (run.status) {
    case "failed":
      return (
        <Notice
          kind="error"
          title="That didn't work"
          onClose={run.clear}
          actions={
            <Button size="sm" onClick={run.again}>
              Try again
            </Button>
          }
        >
          {run.error}
        </Notice>
      );
    case "denied":
      return (
        <Notice
          kind="warning"
          title="This needs your permission"
          onClose={run.clear}
          actions={
            <>
              <Button size="sm" onClick={() => void app.openSettings().catch(() => undefined)}>
                Open settings
              </Button>
              <Button size="sm" onClick={run.again}>
                Try again
              </Button>
            </>
          }
        >
          You chose Deny. Allow it under Permissions in the app's settings, then try again.
        </Notice>
      );
    case "stopped":
      return <Notice onClose={run.clear}>Stopped.</Notice>;
    case "cut":
      return (
        <Notice
          kind="warning"
          title="The answer isn't complete"
          onClose={run.clear}
          actions={
            onContinue && (
              <Button size="sm" onClick={onContinue}>
                Continue
              </Button>
            )
          }
        >
          The model stopped at its output limit. A model with a larger limit, or a shorter input,
          helps.
        </Notice>
      );
    default:
      return null;
  }
}

export interface ToolShellProps {
  /** The heading of the left side (“Page”, “Text”). */
  inputTitle: string;
  /** Beside that heading: usually the `HistoryButton`. */
  inputActions?: ReactNode;
  /** The fields. */
  input: ReactNode;
  run: Run;
  /** The main button (“Generate”). */
  runLabel: string;
  /** Whether it can start now. */
  canRun: boolean;
  onRun: () => void;
  /** Above the result, at the left: usually a `Segmented` of views. */
  resultTabs?: ReactNode;
  /** Above the result, at the right: Copy, Save as… */
  resultActions?: ReactNode;
  /** The result, or an `EmptyState`. */
  children: ReactNode;
  /** The result fills its place and scrolls by itself (code, a preview). */
  fill?: boolean;
  /** The model must see images: says so when it can't. */
  needsVision?: boolean;
  /** Two equal halves (source and translation). */
  halves?: boolean;
  onContinue?: () => void;
}

/**
 * The layout of a tool. It fills the app's place: the fields at the left with the main button
 * always in view under them, the result at the right, a line with the model at the bottom.
 * In a narrow place the result is under the fields. Ctrl+Enter starts it.
 */
export function ToolShell(p: ToolShellProps) {
  const { run, canRun, onRun } = p;
  const model = useModel();
  const [ref, width] = useWidth();
  const wide = width >= SIDE_BY_SIDE;
  const [left, setLeft] = useState<number | null>(null);
  const drag = useRef<{ x: number; from: number } | null>(null);

  useEffect(() => {
    void storage
      .get<number>(LEFT_KEY)
      .then((w) => typeof w === "number" && setLeft(w))
      .catch(() => undefined);
  }, []);

  const start = useRef(() => {});
  start.current = () => {
    if (canRun && !run.busy) onRun();
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Enter" || !(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      start.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const clamp = (w: number) => Math.max(MIN_LEFT, Math.min(w, width - MIN_RIGHT));
  const leftWidth = clamp(left ?? (p.halves ? width / 2 : DEFAULT_LEFT));
  const resize = (w: number, save: boolean) => {
    setLeft(clamp(w));
    if (save) void storage.set(LEFT_KEY, Math.round(clamp(w))).catch(() => undefined);
  };
  const divider = {
    onPointerDown: (e: ReactPointerEvent<HTMLDivElement>) => {
      drag.current = { x: e.clientX, from: leftWidth };
      e.currentTarget.setPointerCapture(e.pointerId);
    },
    onPointerMove: (e: ReactPointerEvent) => {
      if (drag.current) resize(drag.current.from + e.clientX - drag.current.x, false);
    },
    onPointerUp: (e: ReactPointerEvent) => {
      if (drag.current) resize(drag.current.from + e.clientX - drag.current.x, true);
      drag.current = null;
    },
    onKeyDown: (e: ReactKeyboardEvent) => {
      const by = e.key === "ArrowLeft" ? -16 : e.key === "ArrowRight" ? 16 : 0;
      if (!by) return;
      e.preventDefault();
      resize(leftWidth + by, true);
    },
  };

  const status = (
    <footer className="flex h-8 shrink-0 items-center gap-3 border-t border-line bg-app px-4 text-[12px] text-fg-muted">
      <span className="min-w-0 truncate" title={model.textModel ?? undefined}>
        {model.textModel
          ? model.textModel.replace(/^[^/]+\//, "")
          : model.loading
            ? "Looking up the model…"
            : "No chat model available"}
      </span>
      {p.needsVision && model.vision === true && <span>sees images</span>}
      <span className="ml-auto tabular-nums">
        {run.status !== "idle" && !run.busy && clock(run.seconds)}
      </span>
    </footer>
  );

  return (
    <div ref={ref} className="flex h-screen flex-col bg-app text-[14px] text-fg">
      <div
        className={cn(
          "flex min-h-0 flex-1",
          wide ? "flex-row" : "flex-col overflow-y-auto [&>section]:shrink-0",
        )}
      >
        <section
          aria-label={p.inputTitle}
          style={wide ? ({ width: leftWidth } as CSSProperties) : undefined}
          className={cn("flex shrink-0 flex-col", wide && "min-h-0")}
        >
          <div className="flex h-11 shrink-0 items-center justify-between gap-2 pr-2 pl-4">
            <h2 className="text-[13px] font-medium text-fg-muted">{p.inputTitle}</h2>
            {p.inputActions}
          </div>
          <div
            className={cn(
              "flex flex-col gap-4 px-4 pt-1 pb-4",
              wide && "min-h-0 flex-1 overflow-y-auto",
            )}
          >
            {p.needsVision && model.vision === false && (
              <Notice
                kind="warning"
                title="This model may not see images"
                actions={
                  <Button size="sm" onClick={() => void app.openSettings().catch(() => undefined)}>
                    Choose another model
                  </Button>
                }
              >
                The app needs a model that can look at pictures.
              </Notice>
            )}
            {p.input}
          </div>
          <div
            className={cn(
              "shrink-0 border-t border-line bg-app px-4 py-3",
              !wide && "sticky bottom-0 z-10 border-b",
            )}
          >
            {run.busy ? (
              <div className="flex items-center gap-2.5" role="status">
                <LoaderCircle aria-hidden className="size-4 shrink-0 animate-spin text-accent" />
                <span className="min-w-0 flex-1 truncate text-[13px]">
                  {run.label}
                  <span className="text-fg-muted tabular-nums">
                    {run.detail && ` · ${run.detail}`} · {clock(run.seconds)}
                  </span>
                </span>
                <Button onClick={run.stop}>
                  <Square /> Stop
                </Button>
              </div>
            ) : (
              <Button
                kind="primary"
                className="w-full"
                disabled={!canRun}
                title="Ctrl+Enter"
                onClick={onRun}
              >
                {p.runLabel}
              </Button>
            )}
          </div>
        </section>

        {wide && (
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="Width of the left side"
            aria-valuenow={Math.round(leftWidth)}
            aria-valuemin={MIN_LEFT}
            aria-valuemax={Math.round(width - MIN_RIGHT)}
            tabIndex={0}
            {...divider}
            className="group relative z-10 -mx-1 w-2 shrink-0 cursor-col-resize touch-none outline-none"
          >
            <span className="absolute inset-y-0 left-1 w-px bg-line group-hover:bg-accent group-focus-visible:bg-accent" />
          </div>
        )}

        <section
          aria-label="Result"
          className={cn("flex min-w-0 flex-1 flex-col", wide ? "min-h-0" : "min-h-[420px]")}
        >
          {(p.resultTabs || p.resultActions) && (
            <div className="flex min-h-11 shrink-0 flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-1.5">
              <div className="flex items-center gap-2">{p.resultTabs}</div>
              <div className="flex items-center gap-2">{p.resultActions}</div>
            </div>
          )}
          {!["idle", "running", "done"].includes(run.status) && (
            <div className="shrink-0 px-4 pt-3">
              <RunNotice run={run} onContinue={p.onContinue} />
            </div>
          )}
          <div
            className={cn(
              "flex flex-1 flex-col",
              p.fill ? "min-h-0" : cn("p-4", wide && "min-h-0 overflow-y-auto"),
            )}
          >
            {p.children}
          </div>
        </section>
      </div>
      {status}
    </div>
  );
}
