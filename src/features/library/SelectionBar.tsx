import { Archive, ArchiveRestore, Check, FolderInput, Pin, Trash2, X } from "lucide-react";
import { useState } from "react";
import type { Conversation } from "@/bindings";
import { IconButton } from "@/components/ui/IconButton";
import { MenuContent, MenuItem, MenuRoot, MenuTrigger } from "@/components/ui/Menu";
import { Tooltip } from "@/components/ui/Tooltip";
import {
  useArchiveConversation,
  useDeleteConversation,
  usePinConversation,
} from "@/features/chats/queries";
import { ConfirmDialog } from "@/features/projects/ProjectDialogs";
import { useProjects, useSetConversationProject } from "@/features/projects/queries";
import { errorMessage } from "@/lib/api";
import { cn } from "@/lib/cn";
import { toast } from "@/lib/toast";

/** "N selected", Select all, and what can be done to the selected chats. */
export function SelectionBar({
  chosen,
  all,
  onSelectAll,
  onDone,
}: {
  chosen: Conversation[];
  all: Conversation[];
  onSelectAll: () => void;
  onDone: () => void;
}) {
  const pin = usePinConversation();
  const archive = useArchiveConversation();
  const move = useSetConversationProject();
  const remove = useDeleteConversation();
  const { data: projects } = useProjects();
  const [confirming, setConfirming] = useState(false);
  const none = chosen.length === 0;
  // A mixed choice is archived; only when all of it is archived already does it go back.
  const allArchived = !none && chosen.every((c) => c.archived);
  const allPinned = !none && chosen.every((c) => c.pinOrder !== null);

  const each = (run: (c: Conversation) => Promise<unknown>, done: string) => {
    Promise.all(chosen.map(run))
      .then(() => toast(done))
      .catch((e: unknown) => toast(errorMessage(e), "error"));
    onDone();
  };
  const count = (n: number) => `${n} ${n === 1 ? "chat" : "chats"}`;

  return (
    <>
      <span className="mr-2 text-base text-fg-muted">{chosen.length} selected</span>
      <div className="flex items-center gap-1">
        <button
          type="button"
          onClick={onSelectAll}
          className="h-7 rounded-lg bg-sunken px-3 text-base text-fg hover:bg-hover"
        >
          {chosen.length === all.length && all.length > 0 ? "Deselect all" : "Select all"}
        </button>
        <span className="mx-1 h-5 w-px bg-line" />
        <IconButton
          label={allPinned ? "Unpin" : "Pin"}
          disabled={none}
          onClick={() =>
            each(
              (c) => pin.mutateAsync({ id: c.id, pinned: !allPinned }),
              `${allPinned ? "Unpinned" : "Pinned"} ${count(chosen.length)}`,
            )
          }
        >
          <Pin className={cn("size-4", allPinned && "fill-current")} />
        </IconButton>
        <MenuRoot>
          <Tooltip label="Change project">
            <MenuTrigger asChild disabled={none}>
              <button
                type="button"
                aria-label="Change project"
                className="inline-flex h-8 w-8 items-center justify-center rounded-md text-fg-muted hover:bg-hover hover:text-fg disabled:opacity-40"
              >
                <FolderInput className="size-4" />
              </button>
            </MenuTrigger>
          </Tooltip>
          <MenuContent align="end">
            {projects.filter((p) => !p.archived).length === 0 && (
              <MenuItem disabled>No projects yet</MenuItem>
            )}
            {projects
              .filter((p) => !p.archived)
              .map((p) => (
                <MenuItem
                  key={p.id}
                  onSelect={() =>
                    each(
                      (c) => move.mutateAsync({ id: c.id, projectId: p.id }),
                      `Moved ${count(chosen.length)} to ${p.name}`,
                    )
                  }
                >
                  {chosen.every((c) => c.projectId === p.id) ? (
                    <Check />
                  ) : (
                    <span className="size-4" />
                  )}
                  <span className="truncate">{p.name}</span>
                </MenuItem>
              ))}
          </MenuContent>
        </MenuRoot>
        <IconButton
          label={allArchived ? "Unarchive" : "Archive"}
          disabled={none}
          onClick={() =>
            each(
              (c) => archive.mutateAsync({ id: c.id, archived: !allArchived }),
              `${allArchived ? "Unarchived" : "Archived"} ${count(chosen.length)}`,
            )
          }
        >
          {allArchived ? <ArchiveRestore className="size-4" /> : <Archive className="size-4" />}
        </IconButton>
        <IconButton label="Delete" disabled={none} onClick={() => setConfirming(true)}>
          <Trash2 className="size-4" />
        </IconButton>
        <span className="mx-1 h-5 w-px bg-line" />
        <IconButton label="Exit selection" onClick={onDone}>
          <X className="size-4" />
        </IconButton>
      </div>
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={`Delete ${count(chosen.length)}?`}
        body="They are deleted with all their messages and files. This can’t be undone."
        confirmLabel="Delete"
        onConfirm={() => each((c) => remove.mutateAsync(c.id), `Deleted ${count(chosen.length)}`)}
      />
    </>
  );
}
