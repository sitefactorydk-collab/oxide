import { Zap } from "lucide-react";
import type { KeyboardEvent, MouseEvent } from "react";
import type { AutoMark } from "@/bindings";
import { Tooltip } from "@/components/ui/Tooltip";
import { cn } from "@/lib/cn";
import { AUTO_MARK_HINTS, AUTO_MARK_LABELS } from "./labels";

/**
 * Makes a mark open the tool's Tool Checks (Phase 35). The mark sits inside the tool line's own
 * button, so it is a focusable span that keeps the click to itself.
 */
function opener(onOpen: (() => void) | undefined) {
  if (!onOpen) return {};
  return {
    role: "button" as const,
    tabIndex: 0,
    onClick: (e: MouseEvent) => {
      e.stopPropagation();
      e.preventDefault();
      onOpen();
    },
    onKeyDown: (e: KeyboardEvent) => {
      if (e.key !== "Enter" && e.key !== " ") return;
      e.stopPropagation();
      e.preventDefault();
      onOpen();
    },
  };
}

const OPEN_HINT = "Click to change what this tool may do without asking.";

/** The small **Auto** mark on a tool line run (or stopped) in Auto. */
export function AutoMarkBadge({ mark, onOpen }: { mark: AutoMark; onOpen?: () => void }) {
  return (
    <Tooltip label={onOpen ? `${AUTO_MARK_HINTS[mark]} ${OPEN_HINT}` : AUTO_MARK_HINTS[mark]}>
      <span
        aria-label={`Auto: ${AUTO_MARK_LABELS[mark]}`}
        {...opener(onOpen)}
        className={cn(
          "inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-[11px] leading-none",
          mark === "stopped" ? "bg-accent-soft text-accent" : "bg-sunken text-fg-subtle",
          onOpen && "cursor-pointer hover:text-fg",
        )}
      >
        <Zap aria-hidden className="size-3" />
        Auto · {AUTO_MARK_LABELS[mark]}
      </span>
    </Tooltip>
  );
}

/** The mark in a compact tool row (Phase 24): a small ⚡ with the mark's text in a tooltip. */
export function AutoMarkIcon({ mark, onOpen }: { mark: AutoMark; onOpen?: () => void }) {
  return (
    <Tooltip
      label={
        <span className="max-w-72 font-normal">
          <strong className="font-semibold">Auto · {AUTO_MARK_LABELS[mark]}</strong> —{" "}
          {AUTO_MARK_HINTS[mark]}
          {onOpen && ` ${OPEN_HINT}`}
        </span>
      }
    >
      <span
        role="img"
        aria-label={`Auto: ${AUTO_MARK_LABELS[mark]}`}
        {...opener(onOpen)}
        className={cn(
          "inline-flex shrink-0 items-center",
          mark === "stopped" ? "text-accent" : "text-fg-subtle",
          onOpen && "cursor-pointer rounded hover:text-fg",
        )}
      >
        <Zap aria-hidden className="size-3.5" />
      </span>
    </Tooltip>
  );
}
