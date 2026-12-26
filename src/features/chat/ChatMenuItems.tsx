import {
  Archive,
  ArchiveRestore,
  BookmarkPlus,
  Braces,
  Check,
  FileDown,
  FolderInput,
  FolderMinus,
  Globe,
  Link,
  Pencil,
  Pin,
  PinOff,
  SquareCheck,
  Trash2,
} from "lucide-react";
import type { Conversation, ExportFormat } from "@/bindings";
import {
  MenuItem,
  MenuSeparator,
  MenuSub,
  MenuSubContent,
  MenuSubTrigger,
} from "@/components/ui/Menu";
import { useProjects, useSetConversationProject } from "@/features/projects/queries";
import { useReference } from "@/features/reference/store";
import { errorMessage } from "@/lib/api";
import { toast } from "@/lib/toast";
import { useChatActions } from "./chatActions";

/** An `oxide://` link that opens this chat from anywhere (Win+R, a note, another app). */
function chatLink(id: string): string {
  return `oxide://chat/${id}`;
}

function copyChatLink(id: string) {
  const text = chatLink(id);
  const done = navigator.clipboard?.writeText(text);
  if (!done) {
    toast("Couldn’t copy the link", "error");
    return;
  }
  done.then(
    () => toast("Link copied"),
    () => toast("Couldn’t copy the link", "error"),
  );
}

/**
 * A chat's menu items, shared by the sidebar rows, the Recents page, the project page and the
 * title bar: Select (where offered), Pin, Rename, Change project, Remove from project, Save to
 * project context, Copy link, Export (where offered), Archive, Delete.
 */
export function ChatMenuItems({
  conversation,
  onRename,
  onExport,
  onDelete,
  onSelect,
}: {
  conversation: Conversation;
  onRename: () => void;
  onExport?: (format: ExportFormat) => void;
  onDelete: () => void;
  /** Starts selecting chats with this one ticked (the Recents page). */
  onSelect?: () => void;
}) {
  const { pinned, togglePin, toggleArchive } = useChatActions(conversation);
  const move = useSetConversationProject();
  const saveToProject = useReference((s) => s.open);
  return (
    <>
      {onSelect && (
        <>
          <MenuItem onSelect={onSelect}>
            <SquareCheck />
            Select
          </MenuItem>
          <MenuSeparator />
        </>
      )}
      <MenuItem shortcut="P" onSelect={togglePin}>
        {pinned ? <PinOff /> : <Pin />}
        {pinned ? "Unpin" : "Pin"}
      </MenuItem>
      <MenuItem shortcut="R" onSelect={onRename}>
        <Pencil />
        Rename
      </MenuItem>
      <ChangeProject conversation={conversation} />
      {conversation.projectId && (
        <MenuItem
          onSelect={() => {
            move
              .mutateAsync({ id: conversation.id, projectId: null })
              .then(() => toast("Removed from the project"))
              .catch((e: unknown) => toast(errorMessage(e), "error"));
          }}
        >
          <FolderMinus />
          Remove from project
        </MenuItem>
      )}
      {conversation.projectId && (
        <MenuItem onSelect={() => saveToProject(conversation)}>
          <BookmarkPlus />
          Save to project context
        </MenuItem>
      )}
      <MenuItem onSelect={() => copyChatLink(conversation.id)}>
        <Link />
        Copy link
      </MenuItem>
      {onExport && (
        <>
          <MenuSeparator />
          <MenuItem onSelect={() => onExport("markdown")}>
            <FileDown />
            Export as Markdown
          </MenuItem>
          <MenuItem onSelect={() => onExport("html")}>
            <Globe />
            Export as web page
          </MenuItem>
          <MenuItem onSelect={() => onExport("json")}>
            <Braces />
            Export as JSON
          </MenuItem>
        </>
      )}
      <MenuSeparator />
      <MenuItem shortcut="A" onSelect={toggleArchive}>
        {conversation.archived ? <ArchiveRestore /> : <Archive />}
        {conversation.archived ? "Unarchive" : "Archive"}
      </MenuItem>
      <MenuItem danger shortcut="⌫" onSelect={onDelete}>
        <Trash2 />
        Delete
      </MenuItem>
    </>
  );
}

function ChangeProject({ conversation }: { conversation: Conversation }) {
  const { data: projects } = useProjects();
  const move = useSetConversationProject();
  const current = conversation.projectId;
  const choices = projects.filter((p) => !p.archived || p.id === current);
  // The menu (and this component) closes on select, so per-call mutate callbacks would never
  // run; the promise from mutateAsync still settles.
  const moveTo = (projectId: string, label: string) => {
    move
      .mutateAsync({ id: conversation.id, projectId })
      .then(() => toast(`Moved to ${label}`))
      .catch((e: unknown) => toast(errorMessage(e), "error"));
  };
  return (
    <MenuSub>
      <MenuSubTrigger>
        <FolderInput />
        Change project
      </MenuSubTrigger>
      <MenuSubContent>
        {choices.length === 0 && <MenuItem disabled>No projects yet</MenuItem>}
        {choices.map((p) => (
          <MenuItem key={p.id} disabled={p.id === current} onSelect={() => moveTo(p.id, p.name)}>
            {p.id === current ? <Check /> : <span className="size-4" />}
            <span className="truncate">{p.name}</span>
          </MenuItem>
        ))}
      </MenuSubContent>
    </MenuSub>
  );
}
