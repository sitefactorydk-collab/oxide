import { ChevronDown } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

/** A collapsible sidebar section's title ("Pinned ⌄"), with buttons that show on hover. */
export function SectionHeader({
  title,
  open,
  onToggle,
  actions,
}: {
  title: string;
  open: boolean;
  onToggle: () => void;
  actions?: ReactNode;
}) {
  return (
    <div className="group/header flex h-7 items-center justify-between rounded-md pr-1 hover:bg-hover">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className="flex h-7 flex-1 items-center gap-1 rounded-md px-2.5 text-xs font-medium text-fg-subtle hover:text-fg-muted"
      >
        {title}
        <ChevronDown className={cn("size-3.5 transition-transform", !open && "-rotate-90")} />
      </button>
      {actions}
    </div>
  );
}
