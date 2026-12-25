import { useEffect, useRef } from "react";
import { Button, RunNotice, TextArea, type Run } from "oxide/ui";
import { openPaths, type Checkpoint } from "./checkpoints";
import type { PlanStep } from "./plan";
import { Shots } from "./Shots";
import { Steps, type Question } from "./Steps";
import { ago } from "./text";
import type { LogEntry } from "./types";

/** What was asked for and done, and the field for the next change. */
export function AiPanel({
  noun,
  example,
  log,
  checkpoints,
  request,
  shots,
  run,
  steps,
  question,
  locked,
  unsaved,
  onRequest,
  onShots,
  onApply,
  onCompare,
}: {
  noun: string;
  /** A change one could ask for. */
  example: string;
  /** The newest first. */
  log: LogEntry[];
  checkpoints: Checkpoint[];
  request: string;
  shots: File[];
  run: Run;
  steps: PlanStep[];
  question: Question | null;
  /** Something else is going on. */
  locked: boolean;
  unsaved: boolean;
  onRequest: (text: string) => void;
  onShots: (images: File[]) => void;
  onApply: () => void;
  onCompare: (c: Checkpoint) => void;
}) {
  const list = useRef<HTMLOListElement>(null);
  const newest = log[0]?.at;
  // The newest is at the bottom, by the field.
  useEffect(() => {
    if (list.current) list.current.scrollTop = list.current.scrollHeight;
  }, [newest]);
  const canApply = request.trim() !== "" && !run.busy && !locked;

  return (
    <>
      <ol
        ref={list}
        aria-label="History"
        className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3"
      >
        {log.length === 0 && (
          <li className="text-[13px] leading-relaxed text-fg-muted">
            Ask for a change, e.g. “{example}”. Screenshots help.
          </li>
        )}
        {[...log].reverse().map((h) => {
          const point = checkpoints.find((c) => c.id === h.checkpoint);
          return (
            <li key={`${h.at}-${h.request}`} className="flex flex-col gap-1 text-[13px]">
              <p className="rounded-[8px] bg-sunken px-2.5 py-1.5 break-words whitespace-pre-wrap">
                {h.request}
              </p>
              <p className="px-1 break-words text-fg-muted">{h.summary}</p>
              {h.changed.length > 0 && (
                <p className="px-1 font-[family-name:var(--ox-font-mono)] text-[11px] break-words text-fg-muted">
                  {h.changed.join(", ")}
                </p>
              )}
              <div className="flex items-center gap-2 px-1 text-[12px] text-fg-muted">
                {ago(h.at)}
                {point?.after?.length ? (
                  <Button size="sm" kind="ghost" className="h-6" onClick={() => onCompare(point)}>
                    See the changes
                  </Button>
                ) : null}
                {point?.after?.length && openPaths(point).length === 0 ? <span>undone</span> : null}
              </div>
            </li>
          );
        })}
      </ol>
      <div className="flex max-h-[70%] shrink-0 flex-col gap-2.5 overflow-y-auto border-t border-line p-3 [&>*]:shrink-0">
        <RunNotice run={run} />
        {/* The plan needs the room while it waits for an answer. */}
        {!question && (
          <>
            <TextArea
              aria-label="What to change"
              rows={4}
              placeholder={`What should change in this ${noun}?`}
              value={request}
              disabled={run.busy}
              onChange={(e) => onRequest(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== "Enter" || !(e.ctrlKey || e.metaKey)) return;
                e.preventDefault();
                if (canApply) onApply();
              }}
            />
            <Shots images={shots} onChange={onShots} disabled={run.busy} />
          </>
        )}
        {run.busy ? (
          <Steps run={run} steps={steps} question={question} />
        ) : (
          <Button kind="primary" title="Ctrl+Enter" disabled={!canApply} onClick={onApply}>
            Apply changes
          </Button>
        )}
        {unsaved && !run.busy && (
          <p className="text-[12px] text-fg-muted">Your unsaved edits are saved first.</p>
        )}
      </div>
    </>
  );
}
