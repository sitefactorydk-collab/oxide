// The claim check under a reply (Phase 47): after a reply playtested and wrote a result into a
// Markdown file, another model (Settings → Models → Claim reviewer) checked each claim against
// the playtests. Collapsed to one line; open, it lists what the reviewer couldn't find support
// for. When there are findings, the model read them as a note and had one more turn.
import { ChevronRight, ShieldCheck, ShieldAlert } from "lucide-react";
import { useState } from "react";
import { useModelLabel } from "@/features/models/queries";
import { Spinner } from "@/features/tools/StatusLine";
import type { ClaimCheckSegment } from "@/features/tools/toolView";
import { cn } from "@/lib/cn";
import { claimCheckTitle } from "./claimCheckTitle";

export function ClaimCheckBlock({ check }: { check: ClaimCheckSegment }) {
  const [open, setOpen] = useState(false);
  const model = useModelLabel(check.model);
  const title = claimCheckTitle(check);
  const found = check.findings.length > 0;
  const canOpen = !check.checking && (found || Boolean(check.error));
  const Icon = found ? ShieldAlert : ShieldCheck;
  return (
    <div role="note" aria-label={title} className="flex flex-col gap-1.5 text-sm">
      <button
        type="button"
        aria-expanded={canOpen ? open : undefined}
        disabled={!canOpen}
        onClick={() => setOpen((o) => !o)}
        className={cn(
          "inline-flex w-fit items-center gap-1.5 rounded-md px-1.5 py-0.5 text-fg-subtle",
          canOpen && "hover:bg-hover hover:text-fg",
          found && "text-accent",
        )}
      >
        {check.checking ? <Spinner thinking={false} /> : <Icon aria-hidden className="size-4" />}
        <span>{title}</span>
        {!check.checking && <span className="text-xs text-fg-subtle">· {model}</span>}
        {canOpen && (
          <ChevronRight
            aria-hidden
            className={cn("size-3.5 transition-transform", open && "rotate-90")}
          />
        )}
      </button>
      {open && check.error && (
        <p className="rounded-lg border border-line bg-sunken px-3 py-2 text-fg-muted">
          {check.error}
        </p>
      )}
      {open && found && (
        <ul className="flex flex-col gap-2 rounded-lg border border-line bg-sunken px-3 py-2">
          {check.findings.map((f, i) => (
            <li key={i} className="flex flex-col gap-0.5">
              <span className="select-text text-fg">
                {f.kind === "step" ? "Your step: " : ""}
                {f.claim}
              </span>
              <span className="select-text text-fg-muted">{f.why}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
