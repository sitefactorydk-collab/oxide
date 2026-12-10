import type { KeyboardEvent } from "react";
import type { Conversation } from "@/bindings";
import { useArchiveConversation, usePinConversation } from "@/features/chats/queries";
import { toast } from "@/lib/toast";

/** Pin, unpin, archive and unarchive with feedback; shared by the menu items and their keys. */
export function useChatActions(conversation: Conversation) {
  const pin = usePinConversation();
  const archive = useArchiveConversation();
  const pinned = conversation.pinOrder !== null;
  return {
    pinned,
    togglePin: () => pin.mutate({ id: conversation.id, pinned: !pinned }),
    toggleArchive: () => {
      const archived = !conversation.archived;
      archive.mutate({ id: conversation.id, archived });
      toast(archived ? "Chat archived" : "Chat unarchived", "info", {
        label: "Undo",
        run: () => archive.mutate({ id: conversation.id, archived: !archived }),
      });
    },
  };
}

/**
 * The single-key shortcuts of an open chat menu: P pins, R renames, A archives, Backspace or
 * Delete deletes. Put the result on the menu's content; `close` closes the menu.
 */
export function useChatMenuKeys({
  conversation,
  onRename,
  onDelete,
  close,
}: {
  conversation: Conversation;
  onRename: () => void;
  onDelete: () => void;
  close: () => void;
}) {
  const actions = useChatActions(conversation);
  return (e: KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const run = (fn: () => void) => {
      // Stops the menu's own type-ahead from moving to an item instead.
      e.preventDefault();
      close();
      fn();
    };
    const key = e.key.toLowerCase();
    if (key === "p") run(actions.togglePin);
    else if (key === "r") run(onRename);
    else if (key === "a") run(actions.toggleArchive);
    else if (e.key === "Backspace" || e.key === "Delete") run(onDelete);
  };
}
