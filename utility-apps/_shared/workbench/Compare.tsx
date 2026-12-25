import { ArrowLeft, Undo2 } from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import { Badge, Button, EmptyState } from "oxide/ui";
import { compare } from "./diff";
import { plural, type Change } from "./types";

/** Longer comparisons are shown a part at a time. */
const MOST_ROWS = 600;

/** What a change did, file by file. */
export function Compare({
  title,
  note,
  changes,
  others,
  putBack,
  locked,
  onPutBack,
  onOpen,
  onClose,
  actions,
}: {
  title: string;
  note?: string;
  changes: Change[];
  /** Files that aren't text and differ too. */
  others?: string[];
  /** The files that were put back already. */
  putBack?: string[];
  locked: boolean;
  onPutBack?: (path: string) => void;
  onOpen: (path: string) => void;
  onClose: () => void;
  actions?: ReactNode;
}) {
  return (
    <section aria-label="Comparison" className="flex min-h-0 flex-1 flex-col">
      <div className="flex min-h-10 shrink-0 flex-wrap items-center gap-2 border-b border-line px-2 py-1">
        <Button size="sm" kind="ghost" onClick={onClose}>
          <ArrowLeft /> Code
        </Button>
        <h2 className="min-w-0 flex-1 truncate text-[13px] font-medium" title={title}>
          {title}
        </h2>
        {actions}
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3">
        {note && <p className="text-[13px] text-fg-muted">{note}</p>}
        {changes.length === 0 && !others?.length && (
          <EmptyState title="Nothing differs">The files are the same now.</EmptyState>
        )}
        {changes.map((c) => (
          <FileChange
            key={c.path}
            change={c}
            done={putBack?.includes(c.path) ?? false}
            locked={locked}
            onPutBack={onPutBack}
            onOpen={onOpen}
          />
        ))}
        {others && others.length > 0 && (
          <p className="text-[13px] text-fg-muted">
            Files that aren't text, also different: {others.join(", ")}
          </p>
        )}
      </div>
    </section>
  );
}

function FileChange({
  change: c,
  done,
  locked,
  onPutBack,
  onOpen,
}: {
  change: Change;
  done: boolean;
  locked: boolean;
  onPutBack?: (path: string) => void;
  onOpen: (path: string) => void;
}) {
  const [all, setAll] = useState(false);
  const { rows, gone, added } = useMemo(() => compare(c.before, c.after), [c.before, c.after]);
  const shown = all ? rows : rows.slice(0, MOST_ROWS);
  return (
    <article aria-label={c.path} className="shrink-0 rounded-[12px] border border-line bg-raised">
      <header className="flex flex-wrap items-center gap-x-2 gap-y-1 border-b border-line py-1.5 pr-1.5 pl-3">
        <button
          type="button"
          title="Open the file"
          disabled={c.after === null}
          onClick={() => onOpen(c.path)}
          className="min-w-0 truncate rounded-[4px] text-left font-[family-name:var(--ox-font-mono)] text-[12px] outline-none enabled:hover:underline focus-visible:ring-2 focus-visible:ring-accent/60"
        >
          {c.path}
        </button>
        <span className="mr-auto shrink-0 text-[12px] whitespace-nowrap tabular-nums">
          {c.before === null ? (
            <Badge tone="good">new</Badge>
          ) : c.after === null ? (
            <Badge tone="bad">deleted</Badge>
          ) : (
            <>
              <span className="text-success">+{added}</span>{" "}
              <span className="text-danger">−{gone}</span>
            </>
          )}
        </span>
        {done ? (
          <span className="pr-1.5 text-[12px] text-fg-muted">Put back</span>
        ) : (
          onPutBack && (
            <Button size="sm" disabled={locked} onClick={() => onPutBack(c.path)}>
              <Undo2 /> Put this file back
            </Button>
          )
        )}
      </header>
      {rows.length === 0 ? (
        <p className="px-3 py-2 text-[12px] text-fg-muted">Only the line ends differ.</p>
      ) : (
        <div className="overflow-x-auto rounded-b-[12px] font-[family-name:var(--ox-font-mono)] text-[12px] leading-[18px]">
          <div className="w-max min-w-full py-1" style={{ tabSize: 4 }}>
            {shown.map((r, i) =>
              r.kind === "gap" ? (
                <div key={i} className="bg-sunken px-3 text-fg-muted select-none">
                  ⋯ {plural(r.lines, "line")} the same
                </div>
              ) : (
                <div
                  key={i}
                  className={`flex ${
                    r.kind === "gone" ? "bg-danger-soft" : r.kind === "new" ? "bg-success/12" : ""
                  }`}
                >
                  <span className="w-10 shrink-0 pr-2 text-right text-fg-muted tabular-nums select-none">
                    {r.kind === "gone" ? r.a : r.b}
                  </span>
                  <span
                    className={`w-4 shrink-0 select-none ${
                      r.kind === "gone" ? "text-danger" : "text-success"
                    }`}
                  >
                    {r.kind === "gone" ? "−" : r.kind === "new" ? "+" : ""}
                  </span>
                  <span className="pr-3 whitespace-pre select-text">{r.text || " "}</span>
                </div>
              ),
            )}
          </div>
          {rows.length > shown.length && (
            <div className="border-t border-line p-1.5">
              <Button size="sm" kind="ghost" onClick={() => setAll(true)}>
                Show all {rows.length.toLocaleString("en")} lines
              </Button>
            </div>
          )}
        </div>
      )}
    </article>
  );
}
