import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { commands, events } from "@/bindings";
import { artifactKeys } from "@/features/artifacts/queries";
import { extensionKeys } from "@/features/extensions/queries";
import { artifactCallInfo, artifactRefOf } from "@/features/artifacts/partial";
import { contextKeys } from "@/features/context/queries";
import { useArtifactPanel } from "@/features/artifacts/store";
import { memoryKeys } from "@/features/memory/queries";
import { projectKeys } from "@/features/projects/queries";
import { toolKeys } from "@/features/tools/queries";
import { setTaskListData } from "@/features/workspace/queries";
import { useSessionPanelStore } from "@/features/workspace/store";
import { translate, resolveLanguage } from "@/i18n";
import { toast } from "@/lib/toast";
import { useUi } from "@/stores/ui";
import { addMessageToCache, chatKeys, replaceConversation } from "@/features/chats/queries";
import { useStreams } from "./streams";
import { mcpKeys } from "@/features/mcp/queries";
import { capabilityKeys } from "@/features/permissions/capabilities";

/**
 * Listens to reply events for every chat, app-wide, so a reply keeps streaming into the
 * store while the user looks at another page. Saved replies go into the query cache.
 */
export function useChatEvents(): void {
  const qc = useQueryClient();
  // Models are told the user's local date and time.
  useEffect(() => {
    const sync = () => {
      let zone: string | null = null;
      try {
        zone = Intl.DateTimeFormat().resolvedOptions().timeZone ?? null;
      } catch {
        zone = null;
      }
      void commands.setClientClock(-new Date().getTimezoneOffset(), zone).catch(() => {});
    };
    sync();
    window.addEventListener("focus", sync);
    return () => window.removeEventListener("focus", sync);
  }, []);

  useEffect(() => {
    let disposed = false;
    const stops: Array<() => void> = [];
    const keep = (pending: Promise<() => void>) => {
      pending.then((unlisten) => (disposed ? unlisten() : stops.push(unlisten))).catch(() => {});
    };
    keep(
      events.chatStream.listen(({ payload }) => {
        useStreams.getState().apply(payload);
        const e = payload.event;
        const cid = payload.conversationId;
        if (e.type === "toolInputDelta") {
          // An artifact being written opens in the panel as soon as its content starts.
          const block = useStreams
            .getState()
            .live[cid]?.blocks.find((b) => b.kind === "tool" && b.call.id === e.id);
          if (block?.kind === "tool" && block.call.name === "artifact") {
            const info = artifactCallInfo(block.call.inputJson);
            if (info.content !== null && info.command !== "update") {
              useArtifactPanel.getState().openLive(cid, e.id);
            }
          }
        }
        if (e.type === "toolResult") {
          void qc.invalidateQueries({ queryKey: toolKeys.usage(cid) });
          void qc.invalidateQueries({ queryKey: toolKeys.checks(cid) });
          // A request card turned something on for the chat or its project (Phase 49): the
          // permissions menu and the session panel read the saved levels again.
          const asked = useStreams
            .getState()
            .live[cid]?.blocks.find((b) => b.kind === "tool" && b.call.id === e.id);
          if (asked?.kind === "tool" && asked.call.name === "request_capability") {
            void qc.invalidateQueries({ queryKey: mcpKeys.chatTools(cid) });
            void qc.invalidateQueries({ queryKey: capabilityKeys.all });
          }
          // A skill a model saved shows in Plugins → Skills (and the next reply gets it).
          const block = useStreams
            .getState()
            .live[cid]?.blocks.find((b) => b.kind === "tool" && b.call.id === e.id);
          if (block?.kind === "tool" && block.call.name === "save_skill" && !e.isError) {
            void qc.invalidateQueries({ queryKey: extensionKeys.skills });
          }
          // A note saved from the chat shows in its project's Context.
          if (block?.kind === "tool" && block.call.name === "project_save" && !e.isError) {
            void qc.invalidateQueries({ queryKey: projectKeys.allKnowledge() });
            void qc.invalidateQueries({ queryKey: projectKeys.files() });
          }
          const ref = artifactRefOf(e.content);
          if (ref) {
            void qc.invalidateQueries({ queryKey: artifactKeys.all });
            useArtifactPanel.getState().settle(cid, e.id, ref.artifactId, ref.version);
          }
        }
        if (e.type === "toolApproval" || e.type === "done" || e.type === "failed") {
          void qc.invalidateQueries({ queryKey: toolKeys.pending });
        }
        if (e.type === "compacted" || e.type === "done" || e.type === "failed") {
          void qc.invalidateQueries({ queryKey: contextKeys.chat(cid) });
        }
        // A note sent as the next message (the reply ended before it was read).
        if (e.type === "noteSentAfter") {
          addMessageToCache(qc, e.message);
          // A refetch started by "done" may predate it: fetch again.
          void qc.invalidateQueries({ queryKey: chatKeys.messages(cid) });
        }
        // Stopped or failed with a note waiting: it's back in the message box.
        if (e.type === "noteRemoved" && e.why !== "removed") {
          const lang = resolveLanguage(useUi.getState().language);
          toast(translate(lang, "notes.returned"));
        }
        if (e.type === "done" || e.type === "failed") {
          if (e.message) addMessageToCache(qc, e.message);
          void qc.invalidateQueries({ queryKey: chatKeys.messages(payload.conversationId) });
          void qc.invalidateQueries({ queryKey: [...chatKeys.all, "search"] });
          // A call is logged just after its result is sent: the last ones may be missing.
          void qc.invalidateQueries({ queryKey: toolKeys.usage(cid) });
          void qc.invalidateQueries({ queryKey: toolKeys.checks(cid) });
        }
      }),
    );
    keep(
      events.memoryChanged.listen(({ payload }) => {
        void qc.invalidateQueries({ queryKey: memoryKeys.all });
        toast(payload.added === 1 ? "Memory updated" : `Memory updated (${payload.added} items)`);
      }),
    );
    keep(
      events.taskListChanged.listen(({ payload }) => {
        setTaskListData(qc, payload);
        if (payload.items.length > 0) {
          useSessionPanelStore.getState().autoOpen(payload.conversationId);
        }
      }),
    );
    keep(
      events.conversationUpdated.listen(({ payload }) => {
        replaceConversation(qc, payload.conversation);
        void qc.invalidateQueries({ queryKey: [...chatKeys.all, "search"] });
      }),
    );
    return () => {
      disposed = true;
      stops.forEach((stop) => stop());
    };
  }, [qc]);
}
