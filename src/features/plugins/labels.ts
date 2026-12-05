import type { PluginEntry, PluginSource, PluginStatus } from "@/bindings";

export const SOURCE_LABEL: Record<PluginSource, string> = {
  local: "Local",
  remote: "Remote",
  extension: "Extension",
  skill: "Skill",
  included: "Included",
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
