import { useParams } from "react-router";
import type { AutoMark } from "@/bindings";
import type { ToolCallView } from "@/features/chat/streams";
import { openToolCheck } from "@/features/workspace/store";
import { useToolUsage } from "./queries";

/** The call's **Auto** mark: live from the stream, else from the chat's tool log. */
export function useAutoMark(call: ToolCallView): AutoMark | null {
  const { id: conversationId = "" } = useParams();
  const { data } = useToolUsage(call.auto ? "" : conversationId);
  const mark = call.auto ?? data?.find((u) => u.toolUseId === call.id)?.auto ?? null;
  return mark && call.status !== "awaitingApproval" ? mark : null;
}

/** Opens the chat's Tool Checks on the tool this call used (Phase 35), in a chat. */
export function useOpenToolCheck(call: ToolCallView): (() => void) | undefined {
  const { id: conversationId = "" } = useParams();
  if (conversationId === "") return undefined;
  return () => openToolCheck(conversationId, call.id);
}
