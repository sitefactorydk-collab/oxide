import { commands } from "@/bindings";
import { unwrap } from "@/lib/api";
import { useStreams } from "./streams";

/** A tool that is running gets this long to end. */
const STOP_TIMEOUT_MS = 30_000;

/**
 * Stops the chat's running reply and waits until it is over and saved, so that the next one can
 * start. Returns at once when no reply runs.
 */
export async function stopReply(conversationId: string, timeoutMs = STOP_TIMEOUT_MS) {
  const replyId = () => useStreams.getState().live[conversationId]?.messageId;
  const stopping = replyId();
  const wasRunning = await unwrap(commands.stopGeneration(conversationId));
  if (!wasRunning || !stopping || replyId() !== stopping) return;
  await new Promise<void>((resolve, reject) => {
    const unsubscribe = useStreams.subscribe(() => {
      if (replyId() === stopping) return;
      clearTimeout(timer);
      unsubscribe();
      resolve();
    });
    const timer = setTimeout(() => {
      unsubscribe();
      reject(new Error("The running reply didn’t stop yet. Try again in a moment."));
    }, timeoutMs);
  });
}
