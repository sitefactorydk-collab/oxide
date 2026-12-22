import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/cn";

/** The switch above the right-hand side of a workspace: Preview | Code, Play | Code. */
export function ViewTabs<K extends string>({
  tabs,
  value,
  onChange,
}: {
  tabs: ReadonlyArray<readonly [K, string, LucideIcon]>;
  value: K;
  onChange: (key: K) => void;
}) {
  return (
    <div role="tablist" aria-label="View" className="flex shrink-0 rounded-lg bg-sunken p-0.5">
      {tabs.map(([key, label, Icon]) => (
        <button
          key={key}
          type="button"
          role="tab"
          aria-selected={value === key}
          onClick={() => onChange(key)}
          className={cn(
            "inline-flex h-7 items-center gap-1.5 rounded-md px-3 text-sm",
            value === key ? "bg-raised text-fg shadow-sm" : "text-fg-muted hover:text-fg",
          )}
        >
          <Icon className="size-3.5" />
          {label}
        </button>
      ))}
    </div>
  );
}
