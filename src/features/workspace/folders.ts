import { commands } from "@/bindings";
import { baseName } from "@/features/attachments/useAttachments";
import { errorMessage, unwrap } from "@/lib/api";
import { toast } from "@/lib/toast";
import { useProjectFolders } from "@/features/projects/queries";
import { pickFolder, useAddChatFolder, useChatWorkspace, useRemoveChatFolder } from "./queries";
import { useDraftFolders } from "./store";

export interface FolderView {
  path: string;
  name: string;
  /** Linked to the chat's project (Phase 33): unlinked on the project page, not here. */
  fromProject: boolean;
}

/**
 * The folders of the chat being written in: a saved chat's (its project's first, then its
 * own), or before the chat exists the project's (`projectId`, on a project's page) and a
 * draft that `useStartConversation` grants with the new chat.
 */
export function useFolderControls(conversationId: string | undefined, projectId?: string | null) {
  const ws = useChatWorkspace(conversationId);
  const linked = useProjectFolders(conversationId ? null : projectId);
  const draft = useDraftFolders((s) => s.folders);
  const addDraft = useDraftFolders((s) => s.add);
  const removeDraft = useDraftFolders((s) => s.remove);
  const add = useAddChatFolder(conversationId ?? "");
  const remove = useRemoveChatFolder(conversationId ?? "");

  const folders: FolderView[] = conversationId
    ? (ws.data?.folders ?? []).map((f) => ({
        path: f.path,
        name: f.name,
        fromProject: f.fromProject ?? false,
      }))
    : [
        ...linked.data.map((f) => ({ path: f.path, name: f.name, fromProject: true })),
        ...draft
          .filter((p) => !linked.data.some((f) => f.path === p))
          .map((p) => ({ path: p, name: baseName(p) || p, fromProject: false })),
      ];

  /** Adds a folder by path (a picked or dropped one). */
  const addPath = async (path: string) => {
    try {
      if (conversationId) {
        await add.mutateAsync(path);
      } else {
        addDraft(await unwrap(commands.resolveFolder(path)));
      }
    } catch (e) {
      toast(errorMessage(e), "error");
    }
  };

  const pick = async () => {
    try {
      const path = await pickFolder();
      if (path) await addPath(path);
    } catch (e) {
      toast(errorMessage(e), "error");
    }
  };

  const removePath = (path: string) => {
    // A project's folder is unlinked on the project page, for all its chats at once.
    if (folders.some((f) => f.path === path && f.fromProject)) return;
    if (conversationId) {
      remove.mutate(path, { onError: (e) => toast(errorMessage(e), "error") });
    } else {
      removeDraft(path);
    }
  };

  return { folders, pick, addPath, remove: removePath };
}
