import {
  Compass,
  Globe,
  MonitorSmartphone,
  PanelTop,
  Sparkles,
  type LucideIcon,
} from "lucide-react";
import type { PluginEntry } from "@/bindings";
import { cn } from "@/lib/cn";

const BUILT_IN: Record<string, LucideIcon> = {
  chrome: PanelTop,
  browser: Compass,
  computer: MonitorSmartphone,
  "web-search": Globe,
};

const TILES = ["bg-accent-soft text-accent", "bg-sunken text-fg-muted", "bg-active text-fg"];

function tileOf(name: string): string {
  let h = 0;
  for (const c of name) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return TILES[h % TILES.length] ?? TILES[0] ?? "";
}

/** An extension's own icon, a symbol for skills and built-in tools, else a letter tile. */
export function PluginIcon({ entry, className }: { entry: PluginEntry; className?: string }) {
  const box = cn("flex size-9 shrink-0 items-center justify-center rounded-lg", className);
  if (entry.icon) return <img src={entry.icon} alt="" className={cn(box, "object-cover")} />;
  const Icon =
    entry.kind === "skill"
      ? Sparkles
      : entry.kind === "builtIn"
        ? BUILT_IN[entry.settings ?? ""]
        : undefined;
  if (Icon) {
    return (
      <span aria-hidden className={cn(box, "bg-accent-soft text-accent")}>
        <Icon className="size-[18px]" />
      </span>
    );
  }
  return (
    <span aria-hidden className={cn(box, "text-md font-medium", tileOf(entry.name))}>
      {(entry.name.trim()[0] ?? "?").toUpperCase()}
    </span>
  );
}
