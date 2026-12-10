import { create } from "zustand";

export interface Toast {
  id: number;
  text: string;
  tone: "info" | "error";
  /** A button beside the text, such as Undo. */
  action?: ToastAction;
}

export interface ToastAction {
  label: string;
  run: () => void;
}

interface ToastState {
  toasts: Toast[];
  dismiss: (id: number) => void;
}

let seq = 0;

export const useToasts = create<ToastState>()((set) => ({
  toasts: [],
  dismiss: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
}));

/** Shows a short message at the bottom of the window for a few seconds. */
export function toast(text: string, tone: Toast["tone"] = "info", action?: ToastAction): void {
  seq += 1;
  const id = seq;
  useToasts.setState((s) => ({ toasts: [...s.toasts.slice(-2), { id, text, tone, action }] }));
  // A toast with a button stays a little longer, so there's time to press it.
  setTimeout(
    () => useToasts.getState().dismiss(id),
    tone === "error" ? 8000 : action ? 6000 : 4000,
  );
}
