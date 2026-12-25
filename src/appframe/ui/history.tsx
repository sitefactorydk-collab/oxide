import { History as HistoryIcon, Trash2 } from "lucide-react";
import { Popover as P } from "radix-ui";
import { useState } from "react";
import { Button, IconButton, Toggle } from "./parts";
import type { History } from "./store";

function ago(ms: number): string {
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return new Date(ms).toLocaleDateString();
}

/** The app's last results: open one, delete one or all, or stop saving them. */
export function HistoryButton<T>({
  history,
  current,
  disabled,
  onOpen,
}: {
  history: History<T>;
  /** The id of the result on the screen. */
  current?: string | null;
  disabled?: boolean;
  onOpen: (data: T, id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const { entries } = history;
  return (
    <P.Root open={open} onOpenChange={setOpen}>
      <P.Trigger asChild>
        <Button kind="ghost" size="sm" disabled={disabled}>
          <HistoryIcon /> History
        </Button>
      </P.Trigger>
      <P.Portal>
        <P.Content
          align="end"
          sideOffset={6}
          aria-label="History"
          className="z-50 flex max-h-[min(440px,calc(100vh-80px))] w-[340px] flex-col rounded-[12px] border border-line bg-raised text-fg shadow-lg outline-none"
        >
          {entries.length === 0 ? (
            <p className="px-4 py-5 text-[13px] text-fg-muted">
              {history.enabled
                ? "Your results will be listed here."
                : "Results aren't saved. Turn it on below to keep them."}
            </p>
          ) : (
            <ul className="min-h-0 flex-1 overflow-y-auto p-1">
              {entries.map((e) => (
                <li
                  key={e.id}
                  className="group flex items-center rounded-[8px] pr-1 hover:bg-hover data-[current]:bg-active"
                  data-current={e.id === current ? "" : undefined}
                >
                  <button
                    type="button"
                    className="min-w-0 flex-1 rounded-[8px] px-2.5 py-1.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
                    onClick={() =>
                      void history.open(e.id).then((data) => {
                        if (data === undefined) return history.remove(e.id);
                        onOpen(data, e.id);
                        setOpen(false);
                      })
                    }
                  >
                    <span className="block truncate text-[13px]">{e.title}</span>
                    <span className="block truncate text-[12px] text-fg-muted">
                      {[e.note, ago(e.at)].filter(Boolean).join(" · ")}
                    </span>
                  </button>
                  <IconButton label={`Delete ${e.title}`} onClick={() => history.remove(e.id)}>
                    <Trash2 />
                  </IconButton>
                </li>
              ))}
            </ul>
          )}
          <div className="flex flex-col gap-2.5 border-t border-line px-3.5 py-3">
            <Toggle
              label="Save results"
              hint="The last 20, on this computer only."
              checked={history.enabled}
              onChange={history.setEnabled}
            />
            {entries.length > 0 && (
              <Button size="sm" kind="danger" className="self-start" onClick={history.clear}>
                Clear all
              </Button>
            )}
          </div>
        </P.Content>
      </P.Portal>
    </P.Root>
  );
}
