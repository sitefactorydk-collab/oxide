import { useQuery } from "@tanstack/react-query";
import { Box, FolderOpen, Footprints, Swords, X, type LucideIcon } from "lucide-react";
import { Dialog } from "radix-ui";
import { useState } from "react";
import { useNavigate } from "react-router";
import { commands, type GameTemplate } from "@/bindings";
import { IconButton } from "@/components/ui/IconButton";
import { errorMessage, unwrap } from "@/lib/api";
import { cn } from "@/lib/cn";
import { toast } from "@/lib/toast";
import { useDebounced } from "@/lib/useDebounced";
import { gameKeys, useCreateGame } from "./queries";

const TEMPLATES: Array<{ id: GameTemplate; name: string; text: string; icon: LucideIcon }> = [
  {
    id: "topDown",
    name: "Top-down action",
    text: "A character on a small map, enemies that chase, a strike.",
    icon: Swords,
  },
  {
    id: "platformer",
    name: "Platformer",
    text: "Run and jump over platforms to a goal, with real physics.",
    icon: Footprints,
  },
  {
    id: "empty",
    name: "Empty scene",
    text: "A light, a camera and a loop. The rest is up to you.",
    icon: Box,
  },
];

/** New game: a name, a place and a template (Phase 51). */
export function NewGameDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Dialog.Root open={open} onOpenChange={(o) => !o && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-overlay" />
        <Dialog.Content
          aria-describedby={undefined}
          className="ox-pop fixed left-1/2 top-1/2 z-50 w-[min(560px,calc(100vw-48px))] -translate-x-1/2 -translate-y-1/2 rounded-2xl border border-line bg-app p-6 shadow-lg outline-none"
        >
          <div className="mb-5 flex items-center justify-between">
            <Dialog.Title className="font-serif text-xl font-normal text-fg">New game</Dialog.Title>
            <Dialog.Close asChild>
              <IconButton tooltip={false} size="sm" label="Close">
                <X className="size-4" />
              </IconButton>
            </Dialog.Close>
          </div>
          <NewGameForm onClose={onClose} />
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function NewGameForm({ onClose }: { onClose: () => void }) {
  const navigate = useNavigate();
  const create = useCreateGame();
  const [title, setTitle] = useState("");
  const [template, setTemplate] = useState<GameTemplate>("topDown");
  const [place, setPlace] = useState<string | null>(null);
  const name = useDebounced(title.trim(), 200);
  const folder = useQuery({
    queryKey: [...gameKeys.all, "new", place, name],
    queryFn: () => unwrap(commands.newGameFolder(place ?? "", name)),
    enabled: place !== null && name !== "",
    staleTime: 0,
    gcTime: 0,
    retry: false,
  });
  const pick = () =>
    void unwrap(commands.pickPaths("folder", false))
      .then(([path]) => path && setPlace(path))
      .catch((e: unknown) => toast(errorMessage(e), "error"));
  const problem = folder.error ? errorMessage(folder.error) : folder.data?.problem;
  const ready =
    title.trim() !== "" && place !== null && name === title.trim() && folder.data && !problem;
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (!ready || place === null) return;
        create.mutate(
          { title, place, template },
          {
            onSuccess: (g) => {
              onClose();
              navigate(`/studio/games/${g.id}`);
            },
          },
        );
      }}
    >
      <label className="flex flex-col gap-1.5 text-sm font-medium text-fg-muted">
        Name
        <input
          autoFocus
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Swamp Towers"
          className="h-10 w-full rounded-lg border border-line bg-raised px-3 text-md text-fg outline-none transition-colors focus:border-accent"
        />
      </label>
      <fieldset className="flex flex-col gap-1.5">
        <legend className="mb-1.5 text-sm font-medium text-fg-muted">Start with</legend>
        {TEMPLATES.map(({ id, name: label, text, icon: Icon }) => (
          <label
            key={id}
            className={cn(
              "flex cursor-pointer items-center gap-3 rounded-lg border px-3 py-2.5 focus-within:border-accent",
              template === id ? "border-fg bg-raised" : "border-line hover:bg-hover",
            )}
          >
            <input
              type="radio"
              name="template"
              className="sr-only"
              checked={template === id}
              onChange={() => setTemplate(id)}
            />
            <Icon className="size-5 shrink-0 text-fg-muted" />
            <span className="min-w-0">
              <span className="block text-md text-fg">{label}</span>
              <span className="block text-sm text-fg-muted">{text}</span>
            </span>
          </label>
        ))}
      </fieldset>
      <div className="flex flex-col gap-1.5">
        <span className="text-sm font-medium text-fg-muted">Folder</span>
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={pick}
            className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border border-line px-3 text-sm text-fg hover:bg-hover"
          >
            <FolderOpen className="size-4" /> {place === null ? "Choose…" : "Change…"}
          </button>
          <p className="min-w-0 break-all text-sm text-fg-muted">
            {place === null
              ? "An empty folder, or one the game gets a new folder in."
              : (folder.data?.folder ?? place)}
          </p>
        </div>
        {problem && (
          <p role="alert" className="text-sm text-danger">
            {problem}
          </p>
        )}
      </div>
      {create.error && (
        <p role="alert" className="text-base text-danger">
          {errorMessage(create.error)}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <button
          type="button"
          onClick={onClose}
          className="h-9 rounded-lg px-3.5 text-base text-fg-muted hover:bg-hover"
        >
          Cancel
        </button>
        <button
          type="submit"
          disabled={!ready || create.isPending}
          className="h-9 rounded-lg bg-fg px-3.5 text-base font-medium text-app transition-opacity hover:opacity-90 disabled:opacity-40"
        >
          Create game
        </button>
      </div>
    </form>
  );
}
