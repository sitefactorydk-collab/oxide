import { createContext, useEffect, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import type { NewChatState } from "@/features/desktop/keys";

/** Where a tab's filters and buttons go: the right end of the row of tabs. */
export const ToolbarSlot = createContext<HTMLElement | null>(null);

/** A filter kept in the address, so Back returns to the same list. */
export function useFilterParam<V extends string>(
  name: string,
  options: ReadonlyArray<readonly [V, string]>,
  fallback: V,
): [V, (v: V) => void] {
  const [params, setParams] = useSearchParams();
  const raw = params.get(name);
  const value = options.find(([v]) => v === raw)?.[0] ?? fallback;
  const set = (v: V) =>
    setParams(
      (old) => {
        const next = new URLSearchParams(old);
        if (v === fallback) next.delete(name);
        else next.set(name, v);
        return next;
      },
      { replace: true },
    );
  return [value, set];
}

/** Opens a new chat with the start of a message in its text box. */
export function useDraftChat(): (draft: string) => void {
  const navigate = useNavigate();
  return (draft) => {
    const state: NewChatState = { draft };
    navigate("/new", { state });
  };
}

/** Whether an element is on screen (`once`: stays true after the first time). */
export function useInView<T extends Element>(once: boolean) {
  const ref = useRef<T>(null);
  const [seen, setSeen] = useState(() => typeof IntersectionObserver === "undefined");
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(
      ([entry]) => {
        const visible = entry?.isIntersecting ?? false;
        setSeen(visible);
        if (visible && once) io.disconnect();
      },
      { rootMargin: "120px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [once]);
  return [ref, seen] as const;
}
