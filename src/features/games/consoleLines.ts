import type { GameLogEntry } from "@/gameframe/protocol";

/** One line of the console drawer; the same line again raises `count`. */
export interface ConsoleLine extends GameLogEntry {
  id: number;
  count: number;
}

export interface ConsoleState {
  lines: ConsoleLine[];
  /** Lines left out: the game wrote too many, or older ones made room. */
  dropped: number;
  next: number;
}

export const EMPTY_CONSOLE: ConsoleState = { lines: [], dropped: 0, next: 1 };

/** The most lines kept. */
export const MAX_LINES = 500;

const same = (a: GameLogEntry, b: GameLogEntry) =>
  a.level === b.level && a.text === b.text && a.at === b.at;

/** Adds lines, folding repeats. When full, the oldest line that isn't an error goes first. */
export function addLines(
  s: ConsoleState,
  entries: GameLogEntry[],
  dropped: number,
  max = MAX_LINES,
): ConsoleState {
  const lines = [...s.lines];
  let next = s.next;
  let lost = s.dropped + dropped;
  for (const e of entries) {
    // An error thrown every frame is one line, even with other output in between.
    const i =
      e.level === "error"
        ? lines.findIndex((l) => same(l, e))
        : lines.length > 0 && same(lines[lines.length - 1]!, e)
          ? lines.length - 1
          : -1;
    const found = lines[i];
    if (found) {
      lines[i] = { ...found, count: found.count + 1 };
      continue;
    }
    lines.push({ ...e, id: next, count: 1 });
    next += 1;
  }
  while (lines.length > max) {
    const i = lines.findIndex((l) => l.level !== "error");
    lines.splice(Math.max(i, 0), 1);
    lost += 1;
  }
  return { lines, dropped: lost, next };
}

export function errorCount(s: ConsoleState): number {
  return s.lines.filter((l) => l.level === "error").length;
}

/** Errors first, then the rest, each in the order they came. */
export function errorsFirst(s: ConsoleState): ConsoleLine[] {
  return [
    ...s.lines.filter((l) => l.level === "error"),
    ...s.lines.filter((l) => l.level !== "error"),
  ];
}

/** What **Fix with AI** sends: the errors, the first ones in full. */
export function fixGameMessage(s: ConsoleState): string {
  const errors = s.lines.filter((l) => l.level === "error");
  const shown = errors
    .slice(0, 10)
    .map((l) => `${l.text.slice(0, 1500)}${l.at ? ` (${l.at})` : ""}`)
    .join("\n");
  const more = errors.length > 10 ? `\n… and ${errors.length - 10} more` : "";
  const what = errors.length === 1 ? "this error" : "these errors";
  return `The game shows ${what}:\n\n\`\`\`\n${shown}${more}\n\`\`\`\n\nPlease find the cause and fix it.`;
}

/** The drawer's text for the clipboard. */
export function consoleText(s: ConsoleState): string {
  return errorsFirst(s)
    .map(
      (l) =>
        `[${l.level}] ${l.text}${l.at ? ` (${l.at})` : ""}${l.count > 1 ? ` ×${l.count}` : ""}`,
    )
    .join("\n");
}
