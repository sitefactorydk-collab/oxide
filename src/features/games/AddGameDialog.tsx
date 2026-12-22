import { X } from "lucide-react";
import { Dialog } from "radix-ui";
import { useState } from "react";
import type { GameFolderInfo } from "@/bindings";
import { IconButton } from "@/components/ui/IconButton";
import { useProjects } from "@/features/projects/queries";
import { errorMessage } from "@/lib/api";
import { toast } from "@/lib/toast";
import { useAddGame } from "./queries";

/** The select's value for "make a project". */
const NEW_PROJECT = "";

/** After picking a folder: the title, the start page (when unclear) and the project. */
export function AddGameDialog({
  info,
  onClose,
}: {
  info: GameFolderInfo | null;
  onClose: () => void;
}) {
  return (
    <Dialog.Root open={info !== null} onOpenChange={(o) => !o && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-overlay" />
        <Dialog.Content
          aria-describedby={undefined}
          className="ox-pop fixed left-1/2 top-1/2 z-50 w-[min(520px,calc(100vw-48px))] -translate-x-1/2 -translate-y-1/2 rounded-2xl border border-line bg-app p-6 shadow-lg outline-none"
        >
          <div className="mb-5 flex items-center justify-between">
            <Dialog.Title className="font-serif text-xl font-normal text-fg">
              Add a game
            </Dialog.Title>
            <Dialog.Close asChild>
              <IconButton tooltip={false} size="sm" label="Close">
                <X className="size-4" />
              </IconButton>
            </Dialog.Close>
          </div>
          {info && <AddGameForm key={info.folder} info={info} onDone={onClose} />}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function AddGameForm({ info, onDone }: { info: GameFolderInfo; onDone: () => void }) {
  const add = useAddGame();
  const { data: projects } = useProjects();
  const [title, setTitle] = useState(info.title);
  const [entry, setEntry] = useState(info.entry ?? "");
  const [projectId, setProjectId] = useState(info.project?.id ?? NEW_PROJECT);
  // The suggested project first; archived ones only when suggested.
  const others = projects.filter((p) => !p.archived && p.id !== info.project?.id);
  const field =
    "h-10 w-full rounded-lg border border-line bg-raised px-3 text-md text-fg outline-none transition-colors focus:border-accent";
  const label = "flex flex-col gap-1.5 text-sm font-medium text-fg-muted";

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        add.mutate(
          { folder: info.folder, entry, title, projectId: projectId || null },
          {
            onSuccess: (g) => {
              onDone();
              toast(`“${g.title}” is on the shelf.`);
            },
          },
        );
      }}
    >
      <p className="break-all text-base text-fg-muted">{info.folder}</p>
      <label className={label}>
        Title
        <input value={title} onChange={(e) => setTitle(e.target.value)} className={field} />
      </label>
      {info.entry === null && (
        <label className={label}>
          The page that starts the game
          <select value={entry} onChange={(e) => setEntry(e.target.value)} className={field}>
            <option value="" disabled>
              Choose a page…
            </option>
            {info.pages.map((p) => (
              <option key={p}>{p}</option>
            ))}
          </select>
        </label>
      )}
      <label className={label}>
        Project
        <select value={projectId} onChange={(e) => setProjectId(e.target.value)} className={field}>
          {info.project && (
            <option value={info.project.id}>{info.project.name} (has this folder)</option>
          )}
          <option value={NEW_PROJECT}>New project with this title</option>
          {others.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </label>
      <p className="text-sm text-fg-subtle">
        The project&apos;s chats can read and change the game&apos;s folder. Adding the game changes
        nothing in it.
      </p>
      {add.error && (
        <p role="alert" className="text-base text-danger">
          {errorMessage(add.error)}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <button
          type="button"
          onClick={onDone}
          className="h-9 rounded-lg px-3.5 text-base text-fg-muted hover:bg-hover"
        >
          Cancel
        </button>
        <button
          type="submit"
          disabled={!title.trim() || !entry || add.isPending}
          className="h-9 rounded-lg bg-fg px-3.5 text-base font-medium text-app transition-opacity hover:opacity-90 disabled:opacity-40"
        >
          Add game
        </button>
      </div>
    </form>
  );
}
