import { Copy, Sparkles, Trash2, X } from "lucide-react";
import { IconButton } from "@/components/ui/IconButton";
import { cn } from "@/lib/cn";
import { toast } from "@/lib/toast";
import { consoleText, errorCount, errorsFirst, type ConsoleState } from "./consoleLines";

/** The console drawer under a running game: errors first. */
export function GameConsole({
  state,
  onClear,
  onClose,
  onFix,
}: {
  state: ConsoleState;
  onClear: () => void;
  /** Sends the errors to the chat beside the game. */
  onFix: () => void;
  onClose: () => void;
}) {
  const lines = errorsFirst(state);
  return (
    <section
      aria-label="Console"
      className="flex h-56 shrink-0 flex-col border-t border-line bg-app text-sm"
    >
      <div className="flex items-center gap-1 border-b border-line px-3 py-1">
        <h2 className="flex-1 font-medium text-fg-muted">Console</h2>
        {errorCount(state) > 0 && (
          <button
            type="button"
            onClick={onFix}
            className="mr-1 inline-flex h-6 items-center gap-1.5 rounded-md bg-fg px-2 text-xs font-medium text-app hover:opacity-90"
          >
            <Sparkles className="size-3.5" /> Fix with AI
          </button>
        )}
        <IconButton
          size="sm"
          label="Copy the console"
          disabled={lines.length === 0}
          onClick={() =>
            void navigator.clipboard
              .writeText(consoleText(state))
              .then(() => toast("Copied the console."))
              .catch(() => toast("The console couldn't be copied.", "error"))
          }
        >
          <Copy className="size-4" />
        </IconButton>
        <IconButton size="sm" label="Clear the console" onClick={onClear}>
          <Trash2 className="size-4" />
        </IconButton>
        <IconButton size="sm" label="Close the console" onClick={onClose}>
          <X className="size-4" />
        </IconButton>
      </div>
      <ul className="min-h-0 flex-1 overflow-y-auto font-mono text-xs">
        {lines.length === 0 && (
          <li className="px-3 py-2 font-sans text-sm text-fg-subtle">
            Nothing yet. Errors, files that failed to load and what the game logs show here.
          </li>
        )}
        {lines.map((l) => (
          <li
            key={l.id}
            className={cn(
              "flex items-start gap-3 border-b border-line px-3 py-1",
              l.level === "error" && "text-danger",
              l.level === "warn" && "text-fg",
              l.level !== "error" && l.level !== "warn" && "text-fg-muted",
            )}
          >
            <span className="min-w-0 flex-1 whitespace-pre-wrap break-words">
              {l.level === "warn" && "Warning: "}
              {l.text}
            </span>
            {l.count > 1 && <span className="shrink-0 text-fg-subtle">×{l.count}</span>}
            {l.at && <span className="shrink-0 text-fg-subtle">{l.at}</span>}
          </li>
        ))}
        {state.dropped > 0 && (
          <li className="px-3 py-1 font-sans text-fg-subtle">{state.dropped} lines left out.</li>
        )}
      </ul>
    </section>
  );
}
