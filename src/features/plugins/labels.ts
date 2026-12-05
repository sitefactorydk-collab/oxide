import type { PluginEntry, PluginSource, PluginStatus } from "@/bindings";

export const SOURCE_LABEL: Record<PluginSource, string> = {
  local: "Local",
  remote: "Remote",
  extension: "Extension",
  skill: "Skill",
  included: "Included",
  bundle: "Plugin",
};

const STATUS_LABEL: Record<PluginStatus, string> = {
  ready: "On",
  starting: "Starting…",
  waiting: "Waiting",
  failed: "Failed",
  needsSignIn: "Sign-in needed",
  needsTrust: "Waiting for your OK",
  needsSetup: "Needs setup",
  off: "Off",
};

/** The status in words; a running server says it's connected. */
export function statusLabel(e: PluginEntry): string {
  if (e.status === "ready" && (e.kind === "connector" || e.kind === "extension")) {
    return "Connected";
  }
  return STATUS_LABEL[e.status];
}

export function toolsLabel(n: number): string | null {
  return n > 0 ? `${n} tool${n === 1 ? "" : "s"}` : null;
}

/** The colour of the dot before the status. */
export function statusDotClass(s: PluginStatus): string {
  switch (s) {
    case "ready":
      return "bg-success";
    case "starting":
      return "animate-pulse bg-accent";
    case "failed":
      return "bg-danger";
    case "waiting":
    case "needsSignIn":
    case "needsTrust":
    case "needsSetup":
      return "bg-accent";
    case "off":
      return "bg-line-strong";
  }
}

/** The name after an id's kind (`connector:everything` → `everything`). */
export function idName(id: string): string {
  const i = id.indexOf(":");
  return i < 0 ? id : id.slice(i + 1);
}

const TILES = ["bg-accent-soft text-accent", "bg-sunken text-fg-muted", "bg-active text-fg"];

/** A letter tile's colours, picked from the name so each keeps its own. */
export function tileOf(name: string): string {
  let h = 0;
  for (const c of name) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return TILES[h % TILES.length] ?? TILES[0] ?? "";
}
