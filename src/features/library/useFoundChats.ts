import { useMemo } from "react";
import type { Conversation } from "@/bindings";
import { useConversations, useSearch } from "@/features/chats/queries";

/**
 * Every chat, or those whose title or text matches. Search hits are read back from the list, so
 * they show current titles and states.
 */
export function useFoundChats(query: string): Conversation[] {
  const { data: conversations } = useConversations();
  const { data: hits, isPending } = useSearch(query, 200);
  return useMemo(() => {
    // Until the first answer the list stays as it was, rather than flashing empty.
    if (!query || isPending) return conversations;
    const byId = new Map(conversations.map((c) => [c.id, c]));
    return (hits ?? [])
      .map((h) => byId.get(h.conversation.id))
      .filter((c): c is Conversation => c !== undefined);
  }, [conversations, query, hits, isPending]);
}
