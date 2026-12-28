import { useCallback } from "react";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { BOTH_MIN, useArtifactPanel } from "@/features/artifacts/store";
import { safeLocalStorage } from "@/lib/storage";
import { useUi } from "@/stores/ui";

/** Folders picked on a new-chat screen, granted when the chat is created. */
interface DraftFolders {
  folders: string[];
  add: (path: string) => void;
  remove: (path: string) => void;
  clear: () => void;
}

export const useDraftFolders = create<DraftFolders>()((set) => ({
  folders: [],
  add: (path) => set((s) => (s.folders.includes(path) ? s : { folders: [...s.folders, path] })),
  remove: (path) => set((s) => ({ folders: s.folders.filter((f) => f !== path) })),
  clear: () => set({ folders: [] }),
}));

/** Most chats whose panel state is remembered. */
const MAX_REMEMBERED = 300;

/**
 * Whether the session panel is open, per chat (remembered across restarts). A chat without
 * a choice of its own follows the last choice made anywhere (`useUi.rightPanelOpen`).
 */
interface SessionPanelState {
  open: Record<string, boolean>;
  set: (conversationId: string, open: boolean) => void;
  /** Opens the panel when a chat's task list first appears, unless the user chose already. */
  autoOpen: (conversationId: string) => void;
}

export const useSessionPanelStore = create<SessionPanelState>()(
  persist(
    (set) => ({
      open: {},
      set: (id, open) => {
        const artifact = useArtifactPanel.getState();
        if (open && useRoom.getState().tight && artifact.target?.conversationId === id) {
          artifact.close();
        }
        useUi.setState({ rightPanelOpen: open });
        set((s) => {
          const next = { ...s.open };
          delete next[id];
          next[id] = open;
          const keys = Object.keys(next);
          for (const k of keys.slice(0, Math.max(0, keys.length - MAX_REMEMBERED))) {
            delete next[k];
          }
          return { open: next };
        });
      },
      autoOpen: (id) => set((s) => (id in s.open ? s : { open: { ...s.open, [id]: true } })),
    }),
    {
      name: "oxide-session-panel",
      version: 1,
      storage: createJSONStorage(safeLocalStorage),
    },
  ),
);

/** Whether the chat page is too narrow for an artifact and the details beside the chat. */
const useRoom = create<{ tight: boolean }>()(() => ({ tight: false }));

/** A ref for the chat page's row: keeps track of whether both panels fit. */
export function useMeasureRoom() {
  return useCallback((el: HTMLElement | null) => {
    if (!el) return;
    const measure = () => {
      const width = el.clientWidth;
      useRoom.setState({ tight: width > 0 && width < BOTH_MIN });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => {
      observer.disconnect();
      useRoom.setState({ tight: false });
    };
  }, []);
}

/**
 * The panel's state in a chat, and a toggle. Where both don't fit, an open artifact takes the
 * details' place: they come back when it closes, and asking for them closes it.
 */
export function useSessionPanel(conversationId: string) {
  const own = useSessionPanelStore((s) => s.open[conversationId]);
  const fallback = useUi((s) => s.rightPanelOpen);
  const set = useSessionPanelStore((s) => s.set);
  const tight = useRoom((s) => s.tight);
  const artifactOpen = useArtifactPanel((s) => s.target?.conversationId === conversationId);
  const open = (own ?? fallback) && !(tight && artifactOpen);
  return {
    open,
    setOpen: (v: boolean) => set(conversationId, v),
    toggle: () => set(conversationId, !open),
  };
}

/**
 * The shortcut from a tool line's Auto mark (Phase 35): the panel opens on that tool's row in
 * Tool Checks, with its gear menu open.
 */
interface ToolCheckFocus {
  conversationId: string | null;
  toolUseId: string | null;
  /** Counts requests, so the same mark clicked twice opens the menu again. */
  nonce: number;
  focus: (conversationId: string, toolUseId: string) => void;
}

export const useToolCheckFocus = create<ToolCheckFocus>()((set) => ({
  conversationId: null,
  toolUseId: null,
  nonce: 0,
  focus: (conversationId, toolUseId) =>
    set((s) => ({ conversationId, toolUseId, nonce: s.nonce + 1 })),
}));

/** Opens the chat's details panel on the tool a call used, with its gear menu open. */
export function openToolCheck(conversationId: string, toolUseId: string): void {
  useSessionPanelStore.getState().set(conversationId, true);
  useToolCheckFocus.getState().focus(conversationId, toolUseId);
}

export function resetWorkspaceUi(): void {
  useDraftFolders.setState({ folders: [] });
  useSessionPanelStore.setState({ open: {} });
  useToolCheckFocus.setState({ conversationId: null, toolUseId: null });
}
