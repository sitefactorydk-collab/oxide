import { useState } from "react";
import { NavLink, useNavigate } from "react-router";
import type { Conversation } from "@/bindings";
import { InlineRename } from "@/components/InlineRename";
import { ChatRowMenu } from "@/features/chat/ChatRowMenu";
import { useStreams } from "@/features/chat/streams";
import { useDeleteConversation, useRenameConversation } from "@/features/chats/queries";
import { usePendingApprovals } from "@/features/tools/queries";
import { cn } from "@/lib/cn";

/**
 * A chat's state in a list: "Needs input" while a tool call waits for approval (also for
 * replies running in the background), a dot while a reply is being written.
 */
export function ChatStatus({ id, hideOnHover = true }: { id: string; hideOnHover?: boolean }) {
  const { data } = usePendingApprovals(true);
  const waitingLive = useStreams(
    (s) =>
      s.live[id]?.blocks.some((b) => b.kind === "tool" && b.call.status === "awaitingApproval") ??
      false,
  );
  const running = useStreams((s) => s.live[id] !== undefined);
  const needsInput = waitingLive || (data ?? []).some((r) => r.conversationId === id);
  if (needsInput) {
    return (
      <span
        className={cn(
          "ml-auto shrink-0 rounded-full bg-accent-soft px-1.5 py-px text-xs font-medium text-accent",
          hideOnHover && "group-hover:opacity-0",
        )}
      >
        Needs input
      </span>
    );
  }
  if (running) {
    return (
      <span
        role="status"
        aria-label="Working"
        className={cn(
          "ml-auto size-2 shrink-0 animate-pulse rounded-full bg-accent",
          hideOnHover && "group-hover:opacity-0",
        )}
      />
    );
  }
  return null;
}

/** A chat in the sidebar: its title, its state, and a ⋯ menu on hover. */
export function ChatRow({
  convo,
  active,
  nested,
}: {
  convo: Conversation;
  active: boolean;
  /** Indented under its pinned project. */
  nested?: boolean;
}) {
  const rename = useRenameConversation();
  const remove = useDeleteConversation();
  const navigate = useNavigate();
  const [renaming, setRenaming] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);

  if (renaming) {
    return (
      <li className={cn("px-0.5 py-0.5", nested && "pl-6")}>
        <InlineRename
          value={convo.title}
          className="h-8 w-full"
          onCommit={(t) => {
            rename.mutate({ id: convo.id, title: t });
            setRenaming(false);
          }}
          onCancel={() => setRenaming(false)}
        />
      </li>
    );
  }

  return (
    <li
      className={cn(
        "group relative flex h-9 items-center rounded-lg transition-colors",
        nested && "ml-4",
        active ? "bg-active" : "hover:bg-hover",
        menuOpen && !active && "bg-hover",
      )}
    >
      <NavLink
        to={`/chat/${convo.id}`}
        title={convo.title}
        className={cn(
          "flex h-full min-w-0 flex-1 items-center gap-2 pl-2.5 pr-8 text-md",
          nested ? "text-fg-muted hover:text-fg" : "text-fg",
          active && "text-fg",
        )}
      >
        <span className="truncate">{convo.title}</span>
        <ChatStatus id={convo.id} />
      </NavLink>
      <ChatRowMenu
        conversation={convo}
        open={menuOpen}
        onOpenChange={setMenuOpen}
        onRename={() => setRenaming(true)}
        onDelete={() => {
          remove.mutate(convo.id);
          if (active) navigate("/new");
        }}
        className="absolute right-1"
      />
    </li>
  );
}
