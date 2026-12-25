import { Maximize2, ZoomIn, ZoomOut } from "lucide-react";
import { useRef, useState, type PointerEvent } from "react";
import { IconButton } from "oxide/ui";

const STEPS = [1, 1.5, 2, 3, 4, 6];

/** The picture beside the table: zoom with the buttons, drag to move around in it. */
export function Picture({ src, name }: { src: string; name: string }) {
  const [step, setStep] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; left: number; top: number } | null>(null);
  const zoom = STEPS[step] as number;

  const to = (next: number) => {
    const el = box.current;
    const before = zoom;
    setStep(next);
    if (!el) return;
    // The middle of what is shown stays in the middle.
    const k = (STEPS[next] as number) / before;
    const cx = (el.scrollLeft + el.clientWidth / 2) * k - el.clientWidth / 2;
    const cy = (el.scrollTop + el.clientHeight / 2) * k - el.clientHeight / 2;
    requestAnimationFrame(() => el.scrollTo?.(cx, cy));
  };
  const down = (e: PointerEvent<HTMLDivElement>) => {
    const el = box.current;
    if (!el || e.button !== 0) return;
    drag.current = { x: e.clientX, y: e.clientY, left: el.scrollLeft, top: el.scrollTop };
    el.setPointerCapture?.(e.pointerId);
  };
  const move = (e: PointerEvent) => {
    const d = drag.current;
    if (d) box.current?.scrollTo?.(d.left - (e.clientX - d.x), d.top - (e.clientY - d.y));
  };

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="flex h-9 shrink-0 items-center gap-1 border-b border-line px-3">
        <span className="min-w-0 flex-1 truncate text-[12px] text-fg-muted">{name}</span>
        <span className="text-[12px] text-fg-muted tabular-nums">{Math.round(zoom * 100)} %</span>
        <IconButton label="Zoom out" disabled={step === 0} onClick={() => to(step - 1)}>
          <ZoomOut />
        </IconButton>
        <IconButton
          label="Zoom in"
          disabled={step === STEPS.length - 1}
          onClick={() => to(step + 1)}
        >
          <ZoomIn />
        </IconButton>
        <IconButton label="Fit the width" disabled={step === 0} onClick={() => to(0)}>
          <Maximize2 />
        </IconButton>
      </div>
      <div
        ref={box}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={() => (drag.current = null)}
        className="min-h-0 flex-1 cursor-grab touch-none overflow-auto bg-sunken active:cursor-grabbing"
      >
        <img
          src={src}
          alt={name}
          draggable={false}
          className="block max-w-none select-none"
          style={{ width: `${zoom * 100}%` }}
        />
      </div>
    </div>
  );
}
