import { create } from "zustand";

interface InsertStore {
  /** Text for the message box beside a game that no box has taken yet. */
  waiting: string | null;
  /** Puts text into that box, after what is typed there; the user sends it. */
  insert: (text: string) => void;
  take: () => string | null;
}

/** Text other parts of a workspace put into its chat's message box (Phase 51b). */
export const useInserts = create<InsertStore>()((set, get) => ({
  waiting: null,
  insert: (text) => set((s) => ({ waiting: s.waiting ? `${s.waiting}\n${text}` : text })),
  take: () => {
    const text = get().waiting;
    if (text !== null) set({ waiting: null });
    return text;
  },
}));
