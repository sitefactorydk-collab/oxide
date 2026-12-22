import { useMutation, useQuery } from "@tanstack/react-query";
import { History, X } from "lucide-react";
import { Dialog } from "radix-ui";
import { useState } from "react";
import { commands, type GameCheckpoint, type GameLeftOut, type GameRestorePlan } from "@/bindings";
import { IconButton } from "@/components/ui/IconButton";
import { MenuContent, MenuItem, MenuLabel, MenuRoot, MenuTrigger } from "@/components/ui/Menu";
import { errorMessage, unwrap } from "@/lib/api";
import { formatRelative } from "@/lib/time";
import { toast } from "@/lib/toast";
import { gameKeys, useGameCheckpoints } from "./queries";

function size(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** The game's checkpoints; picking one shows what restoring it would change. */
export function GameCheckpoints({
  gameId,
  onRestored,
}: {
  gameId: string;
  onRestored: () => Promise<void>;
}) {
  const { data } = useGameCheckpoints(gameId);
  const [picked, setPicked] = useState<GameCheckpoint | null>(null);
  const list = data?.list ?? [];
  return (
    <>
      <MenuRoot>
        <MenuTrigger asChild>
          <button
            type="button"
            aria-label="Checkpoints"
            className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-line px-3 text-sm text-fg hover:bg-hover [&_svg]:size-4"
          >
            <History />
            Checkpoints
            {list.length > 0 && <span className="text-fg-subtle">{list.length}</span>}
          </button>
        </MenuTrigger>
        <MenuContent align="end" className="max-h-[60vh] w-96 overflow-y-auto">
          <MenuLabel>Go back to a version of the game&apos;s folder</MenuLabel>
          {data?.problem && (
            <p role="alert" className="px-2.5 py-2 text-sm text-danger">
              The last checkpoint couldn&apos;t be made: {data.problem}
            </p>
          )}
          {list.length === 0 && (
            <p className="px-2.5 py-2 text-sm text-fg-muted">
              No checkpoints yet. Oxide makes the first one before the AI changes a file.
            </p>
          )}
          {list.map((c, i) => (
            <MenuItem key={c.id} onSelect={() => setPicked(c)}>
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate">{c.label}</span>
                <span className="text-xs text-fg-subtle">
                  {i === 0 ? "Latest · " : ""}
                  {formatRelative(c.createdAt)} · {count(c.summary.files, "file", "files")}
                </span>
                <Changes checkpoint={c} />
              </span>
            </MenuItem>
          ))}
          <LeftOut files={list[0]?.summary.leftOut ?? []} />
        </MenuContent>
      </MenuRoot>
      <Dialog.Root open={picked !== null} onOpenChange={(o) => !o && setPicked(null)}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-40 bg-overlay" />
          <Dialog.Content
            aria-describedby={undefined}
            className="ox-pop fixed left-1/2 top-1/2 z-50 flex max-h-[80vh] w-[min(560px,calc(100vw-48px))] -translate-x-1/2 -translate-y-1/2 flex-col rounded-2xl border border-line bg-app p-6 shadow-lg outline-none"
          >
            <div className="mb-4 flex items-start justify-between gap-3">
              <Dialog.Title className="min-w-0 break-words font-serif text-xl font-normal text-fg">
                Restore “{picked?.label}”?
              </Dialog.Title>
              <Dialog.Close asChild>
                <IconButton tooltip={false} size="sm" label="Close">
                  <X className="size-4" />
                </IconButton>
              </Dialog.Close>
            </div>
            {picked && (
              <Restore
                key={picked.id}
                gameId={gameId}
                checkpoint={picked}
                onRestored={onRestored}
                onDone={() => setPicked(null)}
              />
            )}
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </>
  );
}

const SIGN = { added: "new", changed: "changed", deleted: "deleted" } as const;

function Changes({ checkpoint }: { checkpoint: GameCheckpoint }) {
  const { changes, changeCount } = checkpoint.summary;
  if (changeCount === 0) return null;
  const shown = changes.slice(0, 3);
  return (
    <span
      aria-label="Changed files"
      className="mt-0.5 flex flex-wrap gap-x-2 font-mono text-[11px] text-fg-subtle"
    >
      {shown.map((c) => (
        <span key={c.path} className="inline-flex min-w-0 gap-1">
          <span className="max-w-48 truncate">{c.path}</span>
          <span className={c.kind === "deleted" ? "text-danger" : undefined}>{SIGN[c.kind]}</span>
        </span>
      ))}
      {changeCount > shown.length && <span>+{changeCount - shown.length} more</span>}
    </span>
  );
}

/** Files the checkpoints don't have, so nobody relies on them for those. */
function LeftOut({ files }: { files: GameLeftOut[] }) {
  if (files.length === 0) return null;
  return (
    <div className="mt-1 border-t border-line px-2.5 py-2 text-xs text-fg-subtle">
      <p>Not in the checkpoints (over 50 MB, or in use by another program):</p>
      <ul className="font-mono">
        {files.map((f) => (
          <li key={f.path} className="truncate">
            {f.path} ({size(f.size)})
          </li>
        ))}
      </ul>
    </div>
  );
}

function Restore({
  gameId,
  checkpoint,
  onRestored,
  onDone,
}: {
  gameId: string;
  checkpoint: GameCheckpoint;
  onRestored: () => Promise<void>;
  onDone: () => void;
}) {
  const plan = useQuery({
    queryKey: gameKeys.plan(gameId, checkpoint.id),
    queryFn: () => unwrap(commands.gameRestorePlan(gameId, checkpoint.id)),
    staleTime: 0,
    gcTime: 0,
    retry: false,
  });
  const [remove, setRemove] = useState<Set<string>>(new Set());
  const restore = useMutation({
    mutationFn: () => unwrap(commands.restoreGameCheckpoint(gameId, checkpoint.id, [...remove])),
    // Some files may have changed even when it failed half-way.
    onSettled: onRestored,
  });
  if (plan.error) {
    return (
      <p role="alert" className="text-danger">
        {errorMessage(plan.error)}
      </p>
    );
  }
  if (!plan.data) {
    return (
      <p role="status" className="text-fg-muted">
        Comparing the files…
      </p>
    );
  }
  const p = plan.data;
  const nothing = p.replaced.length === 0 && p.returned.length === 0;
  return (
    <>
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto text-base text-fg-muted">
        {nothing && <p>The files of this checkpoint are as they were then.</p>}
        <Paths title="Go back to how they were" paths={p.replaced} />
        <Paths title="Come back" paths={p.returned} />
        <Newer plan={p} remove={remove} onChange={setRemove} />
        {!(nothing && p.newer.length === 0) && (
          <p className="text-sm text-fg-subtle">
            The folder as it is now becomes a checkpoint first, so you can undo this.
          </p>
        )}
        {restore.error && (
          <p role="alert" className="text-danger">
            {errorMessage(restore.error)}
          </p>
        )}
      </div>
      <div className="mt-5 flex justify-end gap-2">
        <button
          type="button"
          onClick={onDone}
          className="h-9 rounded-lg px-3.5 text-base text-fg-muted hover:bg-hover"
        >
          Cancel
        </button>
        <button
          type="button"
          disabled={restore.isPending || (nothing && remove.size === 0)}
          onClick={() =>
            restore.mutate(undefined, {
              onSuccess: (failed) => {
                onDone();
                if (failed.length === 0) toast(`Restored “${checkpoint.label}”.`);
                else {
                  const more = failed.length > 3 ? ` (and ${failed.length - 3} more)` : "";
                  toast(`Restored, except: ${failed.slice(0, 3).join("; ")}${more}`, "error");
                }
              },
            })
          }
          className="h-9 rounded-lg bg-fg px-3.5 text-base font-medium text-app hover:opacity-90 disabled:opacity-40"
        >
          Restore
        </button>
      </div>
    </>
  );
}

function Paths({ title, paths }: { title: string; paths: string[] }) {
  if (paths.length === 0) return null;
  return (
    <section aria-label={title}>
      <h3 className="mb-1 text-sm font-medium text-fg">
        {title} ({paths.length})
      </h3>
      <ul className="max-h-40 overflow-y-auto font-mono text-xs">
        {paths.map((p) => (
          <li key={p} className="break-all">
            {p}
          </li>
        ))}
      </ul>
    </section>
  );
}

function Newer({
  plan,
  remove,
  onChange,
}: {
  plan: GameRestorePlan;
  remove: Set<string>;
  onChange: (next: Set<string>) => void;
}) {
  const files = plan.newer;
  if (files.length === 0) return null;
  const all = files.every((f) => remove.has(f.path));
  const toggle = (path: string) => {
    const next = new Set(remove);
    if (!next.delete(path)) next.add(path);
    onChange(next);
  };
  return (
    <section aria-label="Made since">
      <div className="mb-1 flex items-center justify-between gap-3">
        <h3 className="text-sm font-medium text-fg">
          Made since ({files.length}): they stay unless you tick them
        </h3>
        <button
          type="button"
          className="shrink-0 text-sm text-accent hover:underline"
          onClick={() => onChange(all ? new Set() : new Set(files.map((f) => f.path)))}
        >
          {all ? "Keep all" : "Delete all"}
        </button>
      </div>
      <ul className="max-h-40 overflow-y-auto font-mono text-xs">
        {files.map((f) => (
          <li key={f.path}>
            <label className="flex items-start gap-2 py-0.5">
              <input
                type="checkbox"
                className="mt-0.5"
                checked={remove.has(f.path)}
                onChange={() => toggle(f.path)}
              />
              <span className="min-w-0 break-all">{f.path}</span>
              <span className="ml-auto shrink-0 text-fg-subtle">
                {remove.has(f.path) ? "delete" : size(f.size)}
              </span>
            </label>
          </li>
        ))}
      </ul>
    </section>
  );
}
