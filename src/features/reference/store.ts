import { create } from "zustand";
import { commands, type Conversation, type ReferenceResult } from "@/bindings";
import { useBranches } from "@/features/chat/branches";
import { errorMessage, unwrap } from "@/lib/api";

/** Where notes from chats are kept in a project's Context. */
export const REFERENCE_FOLDER = "From chats";

/** A chat being read, or what reading it gave. */
export type ReferenceState =
  | { step: "reading" }
  | { step: "failed"; error: string }
  | { step: "nothing"; reason: string }
  | {
      step: "draft";
      /** The file's name without its folder and ".md". */
      name: string;
      text: string;
      update: boolean;
      diff: string | null;
      /** The text as the model wrote it. */
      original: string;
    };

interface ReferenceStore {
  /** The chat the dialog is open for. */
  chat: Conversation | null;
  state: ReferenceState;
  /** Counts readings, so one that was stopped can't answer into a later one. */
  run: number;
  /** Opens the dialog and reads the chat, unless a draft of the same chat is still there. */
  open: (chat: Conversation) => void;
  read: () => void;
  edit: (change: { name?: string; text?: string }) => void;
  /** Closes the dialog. A draft is kept, so a stray click doesn't lose it. */
  close: () => void;
  /** Closes the dialog and throws the draft away. */
  discard: () => void;
}

const shortName = (name: string) =>
  name.replace(new RegExp(`^${REFERENCE_FOLDER}/`), "").replace(/\.md$/i, "");

function stateOf(result: ReferenceResult): ReferenceState {
  if (result.type === "nothing") return { step: "nothing", reason: result.reason };
  const { name, text, update, diff } = result.draft;
  return { step: "draft", name: shortName(name), text, original: text, update, diff };
}

/** The one “Save to project context” dialog (a chat's menu, the title bar). */
export const useReference = create<ReferenceStore>()((set, get) => {
  /** The draft that was closed without saving, and how the chat stood then. */
  let kept: { id: string; updatedAt: number; state: ReferenceState } | null = null;
  return {
    chat: null,
    state: { step: "reading" },
    run: 0,
    open: (chat) => {
      if (kept?.id === chat.id && kept.updatedAt === chat.updatedAt) {
        set({ chat, state: kept.state });
        return;
      }
      set({ chat });
      get().read();
    },
    read: () => {
      const { chat } = get();
      if (!chat) return;
      const run = get().run + 1;
      kept = null;
      set({ state: { step: "reading" }, run });
      const done = (state: ReferenceState) => {
        if (get().run === run) set({ state });
      };
      unwrap(commands.draftReference(chat.id, useBranches.getState().leaf[chat.id] ?? null)).then(
        (r) => done(stateOf(r)),
        (e: unknown) => done({ step: "failed", error: errorMessage(e) }),
      );
    },
    edit: (change) =>
      set((s) => (s.state.step === "draft" ? { state: { ...s.state, ...change } } : s)),
    close: () => {
      const { chat, state } = get();
      if (!chat) return;
      if (state.step === "reading") {
        void commands.stopReference(chat.id).catch(() => {});
      }
      kept = state.step === "draft" ? { id: chat.id, updatedAt: chat.updatedAt, state } : null;
      set((s) => ({ chat: null, run: s.run + 1 }));
    },
    discard: () => {
      get().close();
      kept = null;
    },
  };
});
