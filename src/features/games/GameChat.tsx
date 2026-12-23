import { ChevronDown, MessageSquarePlus } from "lucide-react";
import { useMemo, useState } from "react";
import { Link } from "react-router";
import type { Conversation, Game } from "@/bindings";
import { IconButton } from "@/components/ui/IconButton";
import {
  MenuContent,
  MenuItem,
  MenuLabel,
  MenuRoot,
  MenuSeparator,
  MenuTrigger,
} from "@/components/ui/Menu";
import { ChatView } from "@/features/chat/ChatPage";
import { useStreams } from "@/features/chat/streams";
import { Composer } from "@/features/composer/Composer";
import { useNewChatModel } from "@/features/models/queries";
import { errorMessage } from "@/lib/api";
import { cn } from "@/lib/cn";
import { formatRelative } from "@/lib/time";
import { NEW_CHAT, useLinkChat, useStartGameChat } from "./gameChats";

/** The chat beside a game: a menu of the game's chats, and the one picked. */
export function GameChat({
  game,
  chats,
  chat,
  takesFocus,
  onPick,
}: {
  game: Game;
  chats: Conversation[];
  /** `null`: a new chat. */
  chat: Conversation | null;
  /** The message box takes the keyboard (else a game that starts gets it). */
  takesFocus: boolean;
  onPick: (id: string) => void;
}) {
  useLinkChat(game, chat);
  return (
    <>
      <div className="flex h-10 shrink-0 items-center gap-1 border-b border-line px-2">
        <MenuRoot>
          <MenuTrigger asChild>
            <button
              type="button"
              aria-label="Chats about this game"
              className="flex h-8 min-w-0 flex-1 items-center gap-1.5 rounded-md px-2 text-left text-sm text-fg hover:bg-hover"
            >
              <span className="truncate">{chat ? chat.title : "New chat"}</span>
              <ChevronDown className="size-3.5 shrink-0 text-fg-subtle" />
            </button>
          </MenuTrigger>
          <MenuContent align="start" className="max-h-[60vh] w-80 overflow-y-auto">
            <MenuItem onSelect={() => onPick(NEW_CHAT)}>
              <MessageSquarePlus /> New chat
            </MenuItem>
            {chats.length > 0 && <MenuSeparator />}
            {chats.length > 0 && <MenuLabel>One milestone per chat works best</MenuLabel>}
            {chats.map((c) => (
              <ChatItem key={c.id} chat={c} current={c.id === chat?.id} onPick={onPick} />
            ))}
          </MenuContent>
        </MenuRoot>
        <IconButton
          size="sm"
          label="New chat about this game"
          disabled={!chat}
          onClick={() => onPick(NEW_CHAT)}
        >
          <MessageSquarePlus className="size-4" />
        </IconButton>
      </div>
      {chat ? (
        <ChatView key={chat.id} id={chat.id} conversation={chat} embedded autoFocus={takesFocus} />
      ) : (
        <NewChat
          game={game}
          first={chats.length === 0}
          takesFocus={takesFocus}
          onStarted={(c) => onPick(c.id)}
        />
      )}
    </>
  );
}

function ChatItem({
  chat,
  current,
  onPick,
}: {
  chat: Conversation;
  current: boolean;
  onPick: (id: string) => void;
}) {
  const busy = useStreams((s) => s.live[chat.id] !== undefined);
  return (
    <MenuItem onSelect={() => onPick(chat.id)} aria-current={current ? "true" : undefined}>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className={cn("truncate", current && "font-medium")}>{chat.title}</span>
        <span className="text-xs text-fg-subtle">
          {busy ? "Working…" : formatRelative(chat.updatedAt)}
        </span>
      </span>
    </MenuItem>
  );
}

function NewChat({
  game,
  first,
  takesFocus,
  onStarted,
}: {
  game: Game;
  /** The game has no chats yet. */
  first: boolean;
  takesFocus: boolean;
  onStarted: (c: Conversation) => void;
}) {
  const [model, setModel] = useNewChatModel();
  const [draft, setDraft] = useState("");
  const { start, isPending, error } = useStartGameChat(game, model, onStarted);
  const plans = game.template !== null && first;
  const intro = useMemo(
    () =>
      plans
        ? {
            title: `What should ${game.title} be?`,
            text: "Describe the game in a sentence or two. The AI writes a design and a few milestones first and asks for your yes; then it builds them one at a time, while you play beside the chat.",
            hint: "Try: “A tower defence in a swamp, with frogs that eat the enemies.”",
          }
        : {
            title: `A new chat about ${game.title}`,
            text: "Ask for a change, the next milestone or an answer about the code. Every reply that changes files makes a checkpoint you can go back to.",
            hint: null,
          },
    [plans, game.title],
  );
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto px-4 pt-5">
        <div className="flex flex-col gap-2 rounded-xl border border-dashed border-line-strong p-4 text-base text-fg-muted">
          <p className="font-medium text-fg">{intro.title}</p>
          <p>{intro.text}</p>
          {intro.hint && <p className="text-sm text-fg-subtle">{intro.hint}</p>}
        </div>
        {!model && (
          <p className="mt-3 text-sm text-fg-muted">
            This needs a chat model.{" "}
            <Link to="/settings/providers" className="text-accent hover:underline">
              Add one in Settings
            </Link>
          </p>
        )}
        {error && (
          <p role="alert" className="mt-3 text-danger">
            {errorMessage(error)}
          </p>
        )}
      </div>
      <div className="w-full px-3 pb-3">
        <Composer
          variant="reply"
          value={draft}
          onChange={setDraft}
          autoFocus={takesFocus}
          takesInserts
          placeholder={plans ? "Describe your game…" : `Ask about ${game.title}…`}
          projectId={game.projectId}
          modelId={model}
          onModelChange={setModel}
          onSubmit={(text, attachments) => {
            if (!isPending) start(text, attachments, () => setDraft(""));
          }}
        />
      </div>
    </div>
  );
}
