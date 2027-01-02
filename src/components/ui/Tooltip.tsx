import { Tooltip as T } from "radix-ui";
import { useState, type ReactNode } from "react";

export function Tooltip({
  label,
  shortcut,
  side = "bottom",
  hidden = false,
  children,
}: {
  label: ReactNode;
  shortcut?: string;
  side?: "top" | "bottom" | "left" | "right";
  /** Keeps it away, e.g. while what the trigger opens is open. */
  hidden?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  // So it doesn't come back by itself when what hid it closes.
  if (hidden && open) setOpen(false);
  return (
    <T.Root open={open} onOpenChange={(next) => setOpen(next && !hidden)}>
      <T.Trigger asChild>{children}</T.Trigger>
      <T.Portal>
        <T.Content
          side={side}
          sideOffset={6}
          className="ox-pop z-50 flex items-center gap-2 rounded-md bg-tooltip px-2 py-1 text-xs font-medium text-tooltip-fg shadow-md"
        >
          {label}
          {shortcut && <span className="opacity-60">{shortcut}</span>}
        </T.Content>
      </T.Portal>
    </T.Root>
  );
}
