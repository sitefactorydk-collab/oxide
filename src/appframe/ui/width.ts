import { useEffect, useRef, useState } from "react";

/** An element's width as it changes. */
export function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(() => window.innerWidth);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const o = new ResizeObserver(([e]) => e && setWidth(e.contentRect.width));
    o.observe(el);
    return () => o.disconnect();
  }, []);
  return [ref, width] as const;
}
