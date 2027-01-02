import { Tooltip as T } from "radix-ui";
import { useRef, useState, type ReactNode } from "react";

export function Tooltip({
  label,
  shortcut,
  side = "bottom",
  pinnable = false,
  children,
}: {
  label: ReactNode;
  shortcut?: string;
  side?: "top" | "bottom" | "left" | "right";
  /** A click on the trigger keeps it open until the next click, Escape or a click elsewhere. */
  pinnable?: boolean;
  children: ReactNode;
}) {
  const [hovered, setHovered] = useState(false);
  const [pinned, setPinned] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const pinning = {
    "aria-expanded": pinned,
    // Radix closes a tooltip when its trigger is pressed, unless the event is prevented.
    onPointerDown: (e: React.PointerEvent) => e.preventDefault(),
    onClick: (e: React.MouseEvent) => {
      e.preventDefault();
      setPinned(!pinned);
      if (pinned) setHovered(false);
    },
  };
  return (
    <T.Root open={hovered || pinned} onOpenChange={setHovered}>
      <T.Trigger asChild ref={trigger} {...(pinnable ? pinning : {})}>
        {children}
      </T.Trigger>
      <T.Portal>
        <T.Content
          side={side}
          sideOffset={6}
          onEscapeKeyDown={() => setPinned(false)}
          onPointerDownOutside={(e) => {
            // The trigger's own click decides for itself.
            if (!trigger.current?.contains(e.target as Node)) setPinned(false);
          }}
          className="ox-pop z-50 flex items-center gap-2 rounded-md bg-tooltip px-2 py-1 text-xs font-medium text-tooltip-fg shadow-md"
        >
          {label}
          {shortcut && <span className="opacity-60">{shortcut}</span>}
        </T.Content>
      </T.Portal>
    </T.Root>
  );
}
