import { useBranches } from "@/features/chat/branches";
import { useStreams } from "@/features/chat/streams";
import { activeThread } from "@/features/chat/thread";
import { useMessages, useSendMessage } from "@/features/chats/queries";
import { useGenerateOptions } from "@/features/composer/options";
import { errorMessage } from "@/lib/api";
import { toast } from "@/lib/toast";

/** Sends a message to the chat beside the preview or the game: **Fix with AI**. */
export function useAskChat(cid: string | undefined) {
  const { data: messages } = useMessages(cid ?? "");
  const pickedLeaf = useBranches((s) => (cid ? s.leaf[cid] : undefined));
  const live = useStreams((s) => (cid ? s.live[cid] !== undefined : false));
  const send = useSendMessage();
  const options = useGenerateOptions();
  return (text: string) => {
    if (!cid) return;
    if (live) {
      toast("The AI is still working. Try again when it's done.");
      return;
    }
    const thread = activeThread(messages ?? [], pickedLeaf);
    send.mutate(
      {
        conversationId: cid,
        parentId: thread[thread.length - 1]?.id ?? null,
        text,
        attachments: [],
        options,
      },
      { onError: (e) => toast(errorMessage(e), "error") },
    );
  };
}
