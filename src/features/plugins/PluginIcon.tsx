import {
  Compass,
  Globe,
  MonitorSmartphone,
  Package,
  PanelTop,
  Sparkles,
  type LucideIcon,
} from "lucide-react";
import type { PluginEntry } from "@/bindings";
import { cn } from "@/lib/cn";
import { tileOf } from "./labels";

const BUILT_IN: Record<string, LucideIcon> = {
  chrome: PanelTop,
  browser: Compass,
  computer: MonitorSmartphone,
  "web-search": Globe,
};

/** An extension's own icon, a symbol for skills and built-in tools, else a letter tile. */
export function PluginIcon({ entry, className }: { entry: PluginEntry; className?: string }) {
  const box = cn("flex size-9 shrink-0 items-center justify-center rounded-lg", className);
  if (entry.icon) return <img src={entry.icon} alt="" className={cn(box, "object-cover")} />;
  const Icon =
    entry.kind === "skill"
      ? Sparkles
      : entry.kind === "bundle"
        ? Package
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
