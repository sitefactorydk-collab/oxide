import { Check, CircleAlert, LoaderCircle } from "lucide-react";
import { Button, RunProgress, type Run } from "oxide/ui";
import type { PlanStep } from "./plan";
import { formatSize } from "./text";

/** A plan waiting for the user's yes. */
export interface Question {
  summary: string;
  steps: PlanStep[];
  answer: (yes: boolean) => void;
}

const VERB: Record<PlanStep["action"], string> = {
  create: "new",
  edit: "edit",
  rewrite: "rewrite",
  delete: "delete",
};

/** A file's path. Where it is too long, the folders are cut and not the file's name. */
function FilePath({ path }: { path: string }) {
  const at = path.lastIndexOf("/") + 1;
  return (
    <span
      title={path}
      className="flex min-w-0 flex-1 font-[family-name:var(--ox-font-mono)] whitespace-pre"
    >
      {at > 0 && <span className="shrink-[9999] truncate">{path.slice(0, at)}</span>}
      <span className="min-w-0 truncate">{path.slice(at)}</span>
    </span>
  );
}

/** The model at work: what it is doing, and each planned file with its state. */
export function Steps({
  run,
  steps,
  question,
}: {
  run: Run;
  steps: PlanStep[];
  question: Question | null;
}) {
  return (
    <div className="flex flex-col gap-2" aria-label="Progress" role="group">
      {question ? (
        <>
          <p className="text-[13px] font-medium">Carry out this plan?</p>
          {question.summary && <p className="text-[13px] text-fg-muted">{question.summary}</p>}
          <ol
            aria-label="The plan"
            className="max-h-56 overflow-y-auto rounded-[8px] border border-line"
          >
            {question.steps.map((s) => (
              <li key={s.path} className="border-b border-line px-2.5 py-1.5 last:border-b-0">
                <span className="flex items-baseline gap-2 text-[12px]">
                  <FilePath path={s.path} />
                  <span
                    className={`shrink-0 text-[12px] ${s.action === "delete" ? "text-danger" : "text-fg-muted"}`}
                  >
                    {VERB[s.action]}
                  </span>
                </span>
                <span className="block text-[12px] leading-snug text-fg-muted">{s.purpose}</span>
              </li>
            ))}
          </ol>
          <div className="flex justify-end gap-2">
            <Button onClick={() => question.answer(false)}>Don't</Button>
            <Button kind="primary" onClick={() => question.answer(true)}>
              Write the files
            </Button>
          </div>
        </>
      ) : (
        <RunProgress run={run} />
      )}
      {!question && steps.length > 0 && (
        <ol className="max-h-48 overflow-y-auto rounded-[8px] border border-line p-1.5 text-[12px]">
          {steps.map((s) => (
            <li
              key={s.path}
              title={s.purpose}
              className={`flex h-5 items-center gap-1.5 ${s.status === "pending" ? "text-fg-muted" : "text-fg"}`}
            >
              <span className="flex size-3 shrink-0 items-center">
                {s.status === "writing" ? (
                  <LoaderCircle aria-hidden className="size-3 animate-spin text-accent" />
                ) : s.status === "done" ? (
                  <Check aria-hidden className="size-3 text-success" />
                ) : s.status === "failed" ? (
                  <CircleAlert aria-hidden className="size-3 text-danger" />
                ) : null}
              </span>
              <span className="flex min-w-0 flex-1 gap-1 text-[11px]">
                {s.action === "delete" && <span>delete</span>}
                <FilePath path={s.path} />
              </span>
              <span className="shrink-0 text-fg-muted tabular-nums">
                {s.status === "done" && s.result ? (
                  s.result
                ) : (
                  <>
                    {s.status === "writing" && s.stage && <span>{s.stage}</span>}
                    {s.chars > 0 && <span> {formatSize(s.chars)}</span>}
                  </>
                )}
              </span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
