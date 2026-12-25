/** The layout of a workbench: files, what one works on, and a panel at the side. */
import { LoaderCircle, PanelLeftClose, PanelRightClose } from "lucide-react";
import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { cn } from "@/lib/cn";
import { storage } from "../sdk";
import { IconButton, Segmented } from "./parts";
import { useModel } from "./run";
import { ModelName } from "./shell";
import { useWidth } from "./width";

/** From this width (of the app itself) the parts are beside each other. */
const SIDE_BY_SIDE = 760;
const MIN_MAIN = 320;
const FOLDED = 36;
const PANELS_KEY = "ui:panels";

type Side = "files" | "side";
const LIMITS: Record<Side, { min: number; width: number }> = {
  files: { min: 160, width: 208 },
  side: { min: 260, width: 304 },
};

export interface WorkbenchPanel {
  /** Its heading (“Files”, “Change with AI”). */
  title: string;
  /** Beside the heading. */
  actions?: ReactNode;
  children: ReactNode;
}

export interface WorkbenchShellProps {
  /** The slim bar on top: at the left what is open, at the right what can be done with it. */
  bar: ReactNode;
  actions?: ReactNode;
  /** Messages under the bar. */
  notices?: ReactNode;
  /** The two panels; without them the main part has the whole place. */
  files?: WorkbenchPanel;
  side?: WorkbenchPanel;
  /** What the main part is called where only one part fits (“Code”). */
  mainTitle?: string;
  /** Where only one part fits: which one is in view. */
  pane?: "files" | "main" | "side";
  onPane?: (pane: "files" | "main" | "side") => void;
  children: ReactNode;
  /** What is going on, in the line at the bottom (“Saving…”). */
  busy?: string | null;
  /** The rest of that line. */
  status?: ReactNode;
}

type Panels = Record<Side, { width: number; open: boolean }>;

/**
 * The layout of a workbench. It fills the app's place; each part scrolls by itself. The panels
 * can be folded away and made wider or narrower, which is remembered. In a narrow place one
 * part is in view at a time.
 */
export function WorkbenchShell(p: WorkbenchShellProps) {
  const model = useModel();
  const [ref, width] = useWidth();
  const wide = width >= SIDE_BY_SIDE;
  const [own, setOwn] = useState<"files" | "main" | "side">("main");
  const pane = p.pane ?? own;
  const [panels, setPanels] = useState<Panels>({
    files: { width: LIMITS.files.width, open: true },
    side: { width: LIMITS.side.width, open: true },
  });
  const latest = useRef(panels);
  latest.current = panels;

  useEffect(() => {
    void storage
      .get<Partial<Panels>>(PANELS_KEY)
      .then((saved) => {
        if (!saved || typeof saved !== "object") return;
        setPanels((now) => ({
          files: { ...now.files, ...saved.files },
          side: { ...now.side, ...saved.side },
        }));
      })
      .catch(() => undefined);
  }, []);

  const change = (side: Side, patch: Partial<Panels[Side]>, save: boolean) => {
    const next = { ...latest.current, [side]: { ...latest.current[side], ...patch } };
    latest.current = next;
    setPanels(next);
    if (save) void storage.set(PANELS_KEY, next).catch(() => undefined);
  };

  /** A panel's width now: the main part always keeps some room. */
  const widthOf = (side: Side): number => {
    if (!p[side]) return 0;
    if (!panels[side].open) return FOLDED;
    const other: Side = side === "files" ? "side" : "files";
    const taken = !p[other] ? 0 : panels[other].open ? LIMITS[other].min : FOLDED;
    const most = Math.max(LIMITS[side].min, width - MIN_MAIN - taken);
    return Math.max(LIMITS[side].min, Math.min(panels[side].width, most));
  };
  const filesWidth = widthOf("files");
  // When both don't fit as wide as they were made, the side gives way.
  const sideWidth = Math.max(
    panels.side.open ? LIMITS.side.min : FOLDED,
    Math.min(widthOf("side"), width - MIN_MAIN - filesWidth),
  );

  const panel = (side: Side) => {
    const content = p[side];
    if (!content) return null;
    const Fold = side === "files" ? PanelLeftClose : PanelRightClose;
    if (wide && !panels[side].open) {
      return (
        <div
          className={cn(
            "flex shrink-0 flex-col items-center gap-2 py-2",
            side === "files" ? "border-r border-line" : "border-l border-line",
          )}
          style={{ width: FOLDED }}
        >
          <IconButton
            label={`Show ${content.title}`}
            aria-expanded={false}
            onClick={() => change(side, { open: true }, true)}
          >
            <Fold className="rotate-180" />
          </IconButton>
          <span
            aria-hidden
            className="text-[12px] text-fg-muted select-none [writing-mode:vertical-rl]"
          >
            {content.title}
          </span>
        </div>
      );
    }
    return (
      <section
        aria-label={content.title}
        style={wide ? { width: side === "files" ? filesWidth : sideWidth } : undefined}
        className={cn("flex min-h-0 flex-col", wide ? "shrink-0" : "min-w-0 flex-1")}
      >
        <div className="flex h-10 shrink-0 items-center gap-1 border-b border-line pr-1.5 pl-3">
          <h2 className="mr-auto min-w-0 truncate text-[13px] font-medium text-fg-muted">
            {content.title}
          </h2>
          {content.actions}
          {wide && (
            <IconButton
              label={`Hide ${content.title}`}
              aria-expanded
              onClick={() => change(side, { open: false }, true)}
            >
              <Fold />
            </IconButton>
          )}
        </div>
        {content.children}
      </section>
    );
  };

  const divider = (side: Side) =>
    wide &&
    p[side] &&
    panels[side].open && (
      <Divider
        label={`Width of ${p[side]?.title}`}
        width={side === "files" ? filesWidth : sideWidth}
        min={LIMITS[side].min}
        max={Math.max(
          LIMITS[side].min,
          width - MIN_MAIN - (side === "files" ? sideWidth : filesWidth),
        )}
        // Dragging to the right makes the left panel wider and the right one narrower.
        sign={side === "files" ? 1 : -1}
        onWidth={(w, save) => change(side, { width: Math.round(w) }, save)}
      />
    );

  const panes = [
    ...(p.files ? [{ value: "files" as const, label: p.files.title }] : []),
    { value: "main" as const, label: p.mainTitle ?? "Main" },
    ...(p.side ? [{ value: "side" as const, label: p.side.title }] : []),
  ];
  const shown = panes.some((x) => x.value === pane) ? pane : "main";

  return (
    <div ref={ref} className="flex h-screen flex-col bg-app text-[14px] text-fg">
      <header className="flex min-h-12 shrink-0 flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-line px-3 py-1.5">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">{p.bar}</div>
        {p.actions && <div className="flex shrink-0 items-center gap-1.5">{p.actions}</div>}
      </header>
      {p.notices && (
        <div className="flex max-h-[40%] shrink-0 flex-col gap-2 overflow-y-auto border-b border-line px-3 py-2">
          {p.notices}
        </div>
      )}
      {!wide && panes.length > 1 && (
        <div className="shrink-0 border-b border-line px-3 py-1.5">
          <Segmented
            fill
            label="Part"
            value={shown}
            onChange={(v) => {
              setOwn(v);
              p.onPane?.(v);
            }}
            options={panes}
          />
        </div>
      )}
      <div className="flex min-h-0 flex-1">
        {(wide || shown === "files") && panel("files")}
        {divider("files")}
        {(wide || shown === "main") && (
          <main className="flex min-h-0 min-w-0 flex-1 flex-col">{p.children}</main>
        )}
        {divider("side")}
        {(wide || shown === "side") && panel("side")}
      </div>
      <footer className="flex h-8 shrink-0 items-center gap-3 border-t border-line bg-app px-3 text-[12px] text-fg-muted">
        <ModelName model={model} />
        <span className="ml-auto flex min-w-0 items-center gap-1.5" role="status">
          {p.busy ? (
            <>
              <LoaderCircle aria-hidden className="size-3.5 shrink-0 animate-spin text-accent" />
              <span className="truncate">{p.busy}</span>
            </>
          ) : (
            p.status
          )}
        </span>
      </footer>
    </div>
  );
}

function Divider({
  label,
  width,
  min,
  max,
  sign,
  onWidth,
}: {
  label: string;
  width: number;
  min: number;
  max: number;
  sign: 1 | -1;
  onWidth: (width: number, save: boolean) => void;
}) {
  const drag = useRef<{ x: number; from: number } | null>(null);
  const to = (w: number, save: boolean) => onWidth(Math.max(min, Math.min(w, max)), save);
  const moved = (e: ReactPointerEvent, save: boolean) => {
    if (drag.current) to(drag.current.from + sign * (e.clientX - drag.current.x), save);
  };
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuenow={Math.round(width)}
      aria-valuemin={min}
      aria-valuemax={Math.round(max)}
      tabIndex={0}
      onPointerDown={(e) => {
        drag.current = { x: e.clientX, from: width };
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => moved(e, false)}
      onPointerUp={(e) => {
        moved(e, true);
        drag.current = null;
      }}
      onKeyDown={(e: ReactKeyboardEvent) => {
        const by = e.key === "ArrowLeft" ? -16 : e.key === "ArrowRight" ? 16 : 0;
        if (!by) return;
        e.preventDefault();
        to(width + sign * by, true);
      }}
      className="group relative z-10 -mx-1 w-2 shrink-0 cursor-col-resize touch-none outline-none"
    >
      <span className="absolute inset-y-0 left-1 w-px bg-line group-hover:bg-accent group-focus-visible:bg-accent" />
    </div>
  );
}
