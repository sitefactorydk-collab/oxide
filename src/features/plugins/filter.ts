import type { PluginEntry, PluginSource } from "@/bindings";

/** The chips: everything, everything but skills, or skills. */
export type PluginChip = "all" | "connectors" | "skills";
/** The filter menu's state choice. */
export type PluginState = "any" | "on" | "off" | "attention";

export interface PluginFilter {
  chip: PluginChip;
  query: string;
  state: PluginState;
  /** Empty: every source. */
  sources: PluginSource[];
}

export const SOURCES: Array<{ id: PluginSource; label: string }> = [
  { id: "local", label: "Local" },
  { id: "remote", label: "Remote" },
  { id: "extension", label: "Extension" },
  { id: "included", label: "Included" },
  { id: "bundle", label: "Plugin bundle" },
];

const STATES: PluginState[] = ["any", "on", "off", "attention"];

/** Listed under "Needs attention": on, and the user has to do something. */
export function needsAttention(e: PluginEntry): boolean {
  return (
    e.enabled &&
    (e.status === "failed" ||
      e.status === "needsSignIn" ||
      e.status === "needsTrust" ||
      e.status === "needsSetup")
  );
}

/**
 * Reads the filter from the query string: `kind` (`connectors`, `skills`, and the older
 * `extensions`, which shows connectors from extensions), `q`, `state` and `source`.
 */
export function readFilter(params: URLSearchParams): PluginFilter {
  const kind = params.get("kind");
  const state = params.get("state") as PluginState | null;
  let sources = (params.get("source") ?? "")
    .split(",")
    .filter((s): s is PluginSource => SOURCES.some((x) => x.id === s));
  let chip: PluginChip =
    kind === "skills" ? "skills" : kind === "connectors" ? "connectors" : "all";
  if (kind === "extensions") {
    chip = "connectors";
    sources = ["extension"];
  }
  return {
    chip,
    query: params.get("q") ?? "",
    state: state && STATES.includes(state) ? state : "any",
    sources,
  };
}

/** The query string for a filter (defaults left out). */
export function writeFilter(f: PluginFilter): URLSearchParams {
  const p = new URLSearchParams();
  if (f.chip !== "all") p.set("kind", f.chip);
  if (f.query) p.set("q", f.query);
  if (f.state !== "any") p.set("state", f.state);
  if (f.sources.length > 0) p.set("source", f.sources.join(","));
  return p;
}

/** Whether a filter shows everything (no search, chip or menu choice). */
export function isUnfiltered(f: PluginFilter): boolean {
  return f.chip === "all" && !f.query.trim() && f.state === "any" && f.sources.length === 0;
}

function matchesQuery(e: PluginEntry, query: string): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const text = [e.name, e.description, e.note ?? "", ...e.toolNames].join("\n").toLowerCase();
  return words.every((w) => text.includes(w));
}

/** The entries a filter shows, in the backend's order. */
export function applyFilter(list: PluginEntry[], f: PluginFilter): PluginEntry[] {
  return list.filter((e) => {
    if (f.chip === "skills" && e.kind !== "skill") return false;
    if (f.chip === "connectors" && e.kind === "skill") return false;
    if (f.sources.length > 0 && !f.sources.includes(e.source)) return false;
    if (f.state === "on" && !e.enabled) return false;
    if (f.state === "off" && e.enabled) return false;
    if (f.state === "attention" && !needsAttention(e)) return false;
    return matchesQuery(e, f.query);
  });
}

/**
 * Files the page installs, by name: desktop extensions; anything else (a zip, a `.skill`, a
 * folder) may be a plugin bundle (Claude Code's format) or a skill, which the backend tells.
 */
export function droppedKind(path: string): "extension" | "skill" {
  return /\.(mcpb|dxt)$/i.test(path) ? "extension" : "skill";
}

/** A plugin bundle's parts come right after it; parts whose bundle isn't shown stand alone. */
export function groupParts(
  entries: readonly PluginEntry[],
): Array<{ entry: PluginEntry; parts: PluginEntry[] }> {
  const shown = new Set(entries.filter((e) => e.kind === "bundle").map((e) => e.id));
  return entries
    .filter((e) => !(e.bundle && shown.has(e.bundle)))
    .map((entry) => ({
      entry,
      parts: entry.kind === "bundle" ? entries.filter((p) => p.bundle === entry.id) : [],
    }));
}
