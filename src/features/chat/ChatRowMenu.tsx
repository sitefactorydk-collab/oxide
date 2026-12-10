import { Ellipsis } from "lucide-react";
import { useRef } from "react";
import type { Conversation } from "@/bindings";
import { MenuContent, MenuRoot, MenuTrigger } from "@/components/ui/Menu";
import { Tooltip } from "@/components/ui/Tooltip";
import { useExportChat } from "@/features/chat/useExportChat";
import { cn } from "@/lib/cn";
import { useChatMenuKeys } from "./chatActions";
import { ChatMenuItems } from "./ChatMenuItems";

/**
 * The ⋯ button of a chat row (sidebar, Recents page, project page) and its menu. It shows on
 * hover or keyboard focus, and stays while the menu is open. `onRename` starts the row's
 * inline rename; the menu doesn't hand focus back to the button then.
 */
export function ChatRowMenu({
  conversation,
  open,
  onOpenChange,
  onRename,
  onDelete,
  onSelect,
  className,
}: {
  conversation: Conversation;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onRename: () => void;
  onDelete: () => void;
  onSelect?: () => void;
  className?: string;
}) {
  const exportChat = useExportChat();
  const renameRequested = useRef(false);
  const rename = () => {
    renameRequested.current = true;
    onRename();
  };
  const onKeyDown = useChatMenuKeys({
    conversation,
    onRename: rename,
    onDelete,
    close: () => onOpenChange(false),
  });
  return (
    <MenuRoot open={open} onOpenChange={onOpenChange}>
      <Tooltip label="More options">
        <MenuTrigger asChild>
          <button
            type="button"
            aria-label={`More options for ${conversation.title}`}
            className={cn(
              "inline-flex h-7 w-7 items-center justify-center rounded-md text-fg-muted hover:bg-active hover:text-fg",
              open ? "opacity-100" : "opacity-0 focus-visible:opacity-100 group-hover:opacity-100",
              className,
            )}
          >
            <Ellipsis className="size-4" />
          </button>
        </MenuTrigger>
      </Tooltip>
      <MenuContent
        align="start"
        onKeyDown={onKeyDown}
        onCloseAutoFocus={(e) => {
          if (renameRequested.current) e.preventDefault();
          renameRequested.current = false;
        }}
      >
        <ChatMenuItems
          conversation={conversation}
          onRename={rename}
          onExport={(format) => exportChat(conversation.id, format)}
          onDelete={onDelete}
          onSelect={onSelect}
        />
      </MenuContent>
    </MenuRoot>
  );
}
