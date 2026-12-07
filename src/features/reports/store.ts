import { create } from "zustand";
import type { ReportKind } from "@/bindings";

/** What the report dialog opens with. */
export interface ReportPrefill {
  /** The rough description (an error toast's text). */
  description?: string;
  /** A ready title and body (a chat's card → Edit…). */
  title?: string;
  body?: string;
  includeSystem?: boolean;
  includeLogs?: boolean;
  /** The chat it's about: its provider and model go into the system info. */
  chatId?: string | null;
}

interface ReportDialogState {
  open: boolean;
  kind: ReportKind;
  prefill: ReportPrefill;
  /** Bumped on every open, so the dialog starts fresh. */
  session: number;
  openReport: (kind: ReportKind, prefill?: ReportPrefill) => void;
  close: () => void;
}

/** The one report dialog (Help → Report a bug…, Settings → About, a chat's card, toasts). */
export const useReportDialog = create<ReportDialogState>()((set) => ({
  open: false,
  kind: "bug",
  prefill: {},
  session: 0,
  openReport: (kind, prefill = {}) =>
    set((s) => ({ open: true, kind, prefill, session: s.session + 1 })),
  close: () => set({ open: false }),
}));

/** The chat open in the main window, if any (its id from `/chat/:id`). */
export function chatIdOf(pathname: string): string | null {
  const m = /^\/chat\/([^/?#]+)/.exec(pathname);
  return m?.[1] ?? null;
}
