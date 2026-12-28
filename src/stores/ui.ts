import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import type { ChatFont, Effort, ThemePref, UiLanguage } from "@/bindings";
import { safeLocalStorage } from "@/lib/storage";

export type { ChatFont, ThemePref, UiLanguage };

export const SIDEBAR_MIN = 220;
export const SIDEBAR_MAX = 420;
export const SIDEBAR_DEFAULT = 280;

/** The sidebar Recents section's filter menu (Phase 36). */
export interface RecentsFilter {
  status: "active" | "archived" | "all";
  lastActivity: "1d" | "3d" | "7d" | "30d" | "all";
  groupBy: "none" | "date";
  sortBy: "lastActivity" | "created" | "name";
}

export const DEFAULT_RECENTS_FILTER: RecentsFilter = {
  status: "active",
  lastActivity: "all",
  groupBy: "none",
  sortBy: "lastActivity",
};

/** How the Projects page orders its cards. */
export type ProjectsSort = "updated" | "created" | "name";

/** The library's artifacts (Phase 55): how they are laid out and ordered. */
export type LibraryView = "grid" | "list";
export type ArtifactsSort = "updated" | "created" | "name";

export const GAME_CHAT_MIN = 320;
export const GAME_CHAT_MAX = 900;
export const GAME_CHAT_DEFAULT = 440;

/** Creative Studio's tabs. */
export type StudioTab = "apps" | "games";

export function clampSidebarWidth(w: number): number {
  if (!Number.isFinite(w)) return SIDEBAR_DEFAULT;
  return Math.round(Math.min(SIDEBAR_MAX, Math.max(SIDEBAR_MIN, w)));
}

export function clampGameChatWidth(w: number): number {
  if (!Number.isFinite(w)) return GAME_CHAT_DEFAULT;
  return Math.round(Math.min(GAME_CHAT_MAX, Math.max(GAME_CHAT_MIN, w)));
}

interface UiData {
  /**
   * First-paint cache of stored settings (profile name, theme, chat font). The source of
   * truth is the settings document in SQLite; `useSettingsSync` keeps these in step, and
   * persisting them here means the right theme shows before the backend answers.
   * Change them through `features/settings/queries.ts`, not directly.
   */
  userName: string;
  theme: ThemePref;
  chatFont: ChatFont;
  /** Interface language (Phase 18). */
  language: UiLanguage;
  /** Phase 1 kept the cached values above as the only copy; they're imported once. */
  settingsMigrated: boolean;
  sidebarOpen: boolean;
  sidebarWidth: number;
  rightPanelOpen: boolean;
  pinnedOpen: boolean;
  recentsOpen: boolean;
  /** Pinned projects whose chats are shown under them in the sidebar. */
  expandedProjects: string[];
  recentsFilter: RecentsFilter;
  projectsSort: ProjectsSort;
  libraryView: LibraryView;
  artifactsSort: ArtifactsSort;
  /** Creative Studio's tab used last. */
  studioTab: StudioTab;
  /** The chat beside a game (Phase 51). */
  gameChatOpen: boolean;
  gameChatWidth: number;
  /**
   * Model last picked for new chats (`<providerId>/<model>`). When it isn't available,
   * `useNewChatModel` falls back to a listed default.
   */
  modelId: string;
  thinking: boolean;
  /**
   * Effort level picked in the composer, or `null` for each model's default. Models that
   * don't offer the level use the nearest lower one (see `effectiveEffort`).
   */
  effort: Effort | null;
  /** Transient overlays: not persisted. */
  searchOpen: boolean;
  shortcutsOpen: boolean;
}

interface UiActions {
  toggleSidebar: () => void;
  setSidebarWidth: (w: number) => void;
  toggleRightPanel: () => void;
  toggleSection: (section: "pinned" | "recents") => void;
  /** Expands or collapses a pinned project's chats (`open` omitted: toggles). */
  setProjectExpanded: (id: string, open?: boolean) => void;
  /** Collapses every expanded project except `keep`. */
  collapseOtherProjects: (keep?: string) => void;
  setRecentsFilter: (patch: Partial<RecentsFilter>) => void;
  setProjectsSort: (sort: ProjectsSort) => void;
  setLibraryView: (view: LibraryView) => void;
  setArtifactsSort: (sort: ArtifactsSort) => void;
  setStudioTab: (tab: StudioTab) => void;
  toggleGameChat: () => void;
  setGameChatWidth: (w: number) => void;
  setModelId: (id: string) => void;
  /** Sets thinking and the effort level together (the model picker's Effort menu). */
  setReasoning: (thinking: boolean, effort: Effort | null) => void;
  setEffort: (effort: Effort | null) => void;
  setSearchOpen: (open: boolean) => void;
  setShortcutsOpen: (open: boolean) => void;
}

export type UiState = UiData & UiActions;

export const defaultUiData: UiData = {
  userName: "",
  theme: "system",
  chatFont: "serif",
  language: "system",
  settingsMigrated: false,
  sidebarOpen: true,
  sidebarWidth: SIDEBAR_DEFAULT,
  rightPanelOpen: false,
  pinnedOpen: true,
  recentsOpen: true,
  expandedProjects: [],
  recentsFilter: DEFAULT_RECENTS_FILTER,
  projectsSort: "updated",
  libraryView: "grid",
  artifactsSort: "updated",
  studioTab: "apps",
  gameChatOpen: true,
  gameChatWidth: GAME_CHAT_DEFAULT,
  modelId: "anthropic/claude-sonnet-4-5",
  thinking: false,
  effort: null,
  searchOpen: false,
  shortcutsOpen: false,
};

export const useUi = create<UiState>()(
  persist(
    (set) => ({
      ...defaultUiData,
      toggleSidebar: () => set((s) => ({ sidebarOpen: !s.sidebarOpen })),
      setSidebarWidth: (w) => set({ sidebarWidth: clampSidebarWidth(w) }),
      toggleRightPanel: () => set((s) => ({ rightPanelOpen: !s.rightPanelOpen })),
      toggleSection: (section) =>
        set((s) =>
          section === "pinned" ? { pinnedOpen: !s.pinnedOpen } : { recentsOpen: !s.recentsOpen },
        ),
      setProjectExpanded: (id, open) =>
        set((s) => {
          const isOpen = s.expandedProjects.includes(id);
          const want = open ?? !isOpen;
          if (want === isOpen) return {};
          return {
            expandedProjects: want
              ? [...s.expandedProjects, id]
              : s.expandedProjects.filter((x) => x !== id),
          };
        }),
      collapseOtherProjects: (keep) =>
        set((s) => ({ expandedProjects: s.expandedProjects.filter((x) => x === keep) })),
      setRecentsFilter: (patch) =>
        set((s) => ({ recentsFilter: { ...s.recentsFilter, ...patch } })),
      setProjectsSort: (projectsSort) => set({ projectsSort }),
      setLibraryView: (libraryView) => set({ libraryView }),
      setArtifactsSort: (artifactsSort) => set({ artifactsSort }),
      setStudioTab: (studioTab) => set({ studioTab }),
      toggleGameChat: () => set((s) => ({ gameChatOpen: !s.gameChatOpen })),
      setGameChatWidth: (w) => set({ gameChatWidth: clampGameChatWidth(w) }),
      setModelId: (modelId) => set({ modelId }),
      setReasoning: (thinking, effort) => set({ thinking, effort }),
      setEffort: (effort) => set({ effort }),
      setSearchOpen: (searchOpen) => set({ searchOpen }),
      setShortcutsOpen: (shortcutsOpen) => set({ shortcutsOpen }),
    }),
    {
      name: "oxide-ui",
      version: 1,
      storage: createJSONStorage(safeLocalStorage),
      // Persist plain preferences only; overlays always start closed.
      partialize: (s): Omit<UiData, "searchOpen" | "shortcutsOpen"> => ({
        userName: s.userName,
        theme: s.theme,
        chatFont: s.chatFont,
        language: s.language,
        settingsMigrated: s.settingsMigrated,
        sidebarOpen: s.sidebarOpen,
        sidebarWidth: s.sidebarWidth,
        rightPanelOpen: s.rightPanelOpen,
        pinnedOpen: s.pinnedOpen,
        recentsOpen: s.recentsOpen,
        expandedProjects: s.expandedProjects,
        recentsFilter: s.recentsFilter,
        projectsSort: s.projectsSort,
        libraryView: s.libraryView,
        artifactsSort: s.artifactsSort,
        studioTab: s.studioTab,
        gameChatOpen: s.gameChatOpen,
        gameChatWidth: s.gameChatWidth,
        modelId: s.modelId,
        thinking: s.thinking,
        effort: s.effort,
      }),
    },
  ),
);
