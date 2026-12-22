import { useEffect } from "react";
import { commands, type Attachment, type Conversation, type Game } from "@/bindings";
import { useAskChat } from "@/features/builder/fixWithAi";
import { useConversations, useStartConversation } from "@/features/chats/queries";
import { useGenerateOptions } from "@/features/composer/options";
import { useNewChatModel } from "@/features/models/queries";
import { toast } from "@/lib/toast";
import { useGameChatIds, useGames } from "./queries";

/** The address part for "a new chat". */
export const NEW_CHAT = "new";

/** The game's chats, the last used first, and the one shown (`null`: a new one). */
export function useGameChats(game: Game | undefined, picked: string | null) {
  const { data: all, isPending } = useConversations();
  const ids = useGameChatIds(game?.id ?? "");
  // The chat list knows about new, moved and deleted chats at once; the ids say which of a
  // project's chats are for another of its games.
  const inProject = all.filter((c) => c.projectId === game?.projectId && !c.archived);
  const signature = inProject
    .map((c) => c.id)
    .sort()
    .join();
  const { refetch } = ids;
  useEffect(() => {
    if (signature) void refetch();
  }, [signature, refetch]);
  const chats = inProject.filter((c) => ids.data?.includes(c.id));
  const chat =
    picked === NEW_CHAT ? null : (chats.find((c) => c.id === picked) ?? chats[0]) || null;
  return { chats, chat, isPending: isPending || ids.isPending };
}

/** In a project with several games, a chat shown beside one of them is for that game. */
export function useLinkChat(game: Game, chat: Conversation | null) {
  const { data: games } = useGames();
  const several = (games ?? []).filter((g) => g.projectId === game.projectId).length > 1;
  const chatId = chat?.id;
  useEffect(() => {
    if (several && chatId) void commands.linkGameChat(game.id, chatId).catch(() => {});
  }, [several, chatId, game.id]);
}

/** Starts a chat of the game with its first message. */
export function useStartGameChat(game: Game, model: string, onStarted: (c: Conversation) => void) {
  const start = useStartConversation();
  const options = useGenerateOptions();
  return {
    error: start.error,
    isPending: start.isPending,
    start: (text: string, attachments: Attachment[], done?: () => void) =>
      start.mutate(
        {
          input: {
            text: text.trim(),
            model,
            projectId: game.projectId,
            attachments,
            gameId: game.id,
          },
          options,
        },
        {
          onSuccess: (c) => {
            done?.();
            onStarted(c);
          },
        },
      ),
  };
}

/** Sends a message to the chat shown, or starts one with it. */
export function useAskAboutGame(
  game: Game,
  chat: Conversation | null,
  onStarted: (c: Conversation) => void,
) {
  const ask = useAskChat(chat?.id);
  const [model] = useNewChatModel();
  const { start, isPending } = useStartGameChat(game, model, onStarted);
  return (text: string) => {
    if (chat) ask(text);
    else if (!model) toast("Pick a chat model first (Settings → Models).", "error");
    else if (!isPending) start(text, []);
  };
}
