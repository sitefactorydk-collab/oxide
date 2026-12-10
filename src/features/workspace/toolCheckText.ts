import type {
  GrantLevel,
  GrantState,
  LevelStates,
  PermissionMode,
  ToolCheckRow,
  ToolCheckStatus,
} from "@/bindings";
import { grantLabel } from "./grants";

/** The levels "All tools" can be set on (never everywhere). */
export const ALL_TOOLS_LEVELS: GrantLevel[] = ["chat", "project"];

/** Rows shown before "View all". */
export const TOOL_CHECKS_SHOWN = 8;

/** The levels in a gear menu, narrowest first. */
export const GRANT_LEVELS: GrantLevel[] = ["chat", "project", "everywhere"];

export const LEVEL_WORDS: Record<GrantLevel, string> = {
  chat: "this chat",
  project: "this project",
  everywhere: "everywhere",
};

/** A level's name in a menu ("This chat"). */
export function levelTitle(level: GrantLevel): string {
  const w = LEVEL_WORDS[level];
  return w.charAt(0).toUpperCase() + w.slice(1);
}

/** The three-way control's value: a state, or nothing set. */
export type GrantChoice = GrantState | "unset";

export function choiceOf(states: LevelStates | null | undefined, level: GrantLevel): GrantChoice {
  return states?.[level] ?? "unset";
}

/** A tool's name in its connector group, or a built-in's readable name. */
export function toolName(row: Pick<ToolCheckRow, "toolKey" | "server" | "tool">): string {
  return row.server ? row.tool : grantLabel(row.toolKey);
}

/** A saved unit as people read it: "All sppb tools", "sppb_delete · sppb", "web fetch". */
export function unitLabel(unit: string): string {
  if (unit === "*") return "All tools";
  if (unit.endsWith("/*")) return `All ${unit.slice(0, -2)} tools`;
  return grantLabel(unit);
}

const STATUS_WORDS: Record<Exclude<ToolCheckStatus, "allowed">, string> = {
  runsFreely: "Runs freely",
  checked: "Checked",
  asks: "Asks",
  alwaysChecked: "Always checked",
  alwaysAsks: "Always asks",
};

/** A row's state in a few words: "Allowed · this project", "Checked", … */
export function statusText(row: ToolCheckRow): string {
  if (row.status !== "allowed") return STATUS_WORDS[row.status];
  const r = row.grant.resolved;
  if (!r) return "Allowed · this chat";
  const where = LEVEL_WORDS[r.level];
  if (r.allTools) return `Allowed · all tools, ${where}`;
  return r.connector ? `Allowed · all ${row.server ?? ""} tools, ${where}` : `Allowed · ${where}`;
}

/** What a tool falls back to when nothing allows it. */
function usual(row: ToolCheckRow, mode: PermissionMode): string {
  if (row.status === "runsFreely") return "it only reads, so it runs without asking";
  if (mode === "auto") return "Auto sends it to the safety check";
  return "Oxide asks before it runs";
}

/** The menu's last line for a tool: what applies now, and why. */
export function toolNowLine(row: ToolCheckRow, mode: PermissionMode): string {
  const r = row.grant.resolved;
  if (!r) return `Now: nothing is set, so ${usual(row, mode)}.`;
  const where = LEVEL_WORDS[r.level];
  const source = r.allTools
    ? `all tools are set for ${where}`
    : r.connector
      ? `all ${row.server ?? ""} tools are set for ${where}`
      : `set for ${where}`;
  if (r.state === "allowed") return `Now: runs without asking — ${source}.`;
  return `Now: asks as usual (${usual(row, mode)}) — “Ask” ${source} overrides broader grants.`;
}

/** The menu's last line for a whole connector. */
export function connectorNowLine(server: string, states: LevelStates | null | undefined): string {
  const level = GRANT_LEVELS.find((l) => states?.[l]);
  if (!level || !states) {
    return `Now: nothing is set for all ${server} tools; each tool follows its own setting.`;
  }
  const what = states[level] === "allowed" ? "allowed" : "set to ask";
  return `Now: all ${server} tools are ${what} for ${LEVEL_WORDS[level]}, unless a tool or a narrower level says otherwise.`;
}

/** Rows grouped by connector in the backend's order; built-in tools last. */
export function groupRows(
  rows: ToolCheckRow[],
): Array<{ server: string | null; rows: ToolCheckRow[] }> {
  const groups: Array<{ server: string | null; rows: ToolCheckRow[] }> = [];
  for (const r of rows) {
    const g = groups.find((x) => x.server === r.server);
    if (g) g.rows.push(r);
    else groups.push({ server: r.server, rows: [r] });
  }
  return [...groups.filter((g) => g.server !== null), ...groups.filter((g) => g.server === null)];
}

/** The rows to show: the first few, all of them, or the first few plus the focused one. */
export function visibleRows(
  rows: ToolCheckRow[],
  all: boolean,
  focusKey: string | null,
): ToolCheckRow[] {
  if (all || rows.length <= TOOL_CHECKS_SHOWN) return rows;
  const shown = rows.slice(0, TOOL_CHECKS_SHOWN);
  const focused = rows.find((r) => r.toolKey === focusKey);
  if (focused && !shown.includes(focused)) shown.push(focused);
  return shown;
}

/** The header's short note when all tools are allowed ("All allowed · this project"). */
export function allToolsNote(states: LevelStates | null | undefined): string | null {
  const level = ALL_TOOLS_LEVELS.find((l) => states?.[l]);
  if (!level || states?.[level] !== "allowed") return null;
  return `All allowed · ${LEVEL_WORDS[level]}`;
}

/** The All tools menu's last line. */
export function allToolsNowLine(
  states: LevelStates | null | undefined,
  inProject: boolean,
): string {
  const level = ALL_TOOLS_LEVELS.find((l) => states?.[l]);
  if (!level || !states) {
    return "Now: nothing is set for all tools; each tool follows its own setting.";
  }
  if (states[level] === "allowed") {
    return `Now: every covered tool runs without asking — set for ${LEVEL_WORDS[level]}.`;
  }
  const over = level === "chat" && inProject ? " (overrides the project’s All tools)" : "";
  return `Now: “Ask” for ${LEVEL_WORDS[level]}${over}, so tools follow their own settings.`;
}
