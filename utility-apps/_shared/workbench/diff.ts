/** Comparing two versions of a text by line. */

/** Lines `start` up to `end` of the old text became `lines`. */
interface Hunk {
  start: number;
  end: number;
  lines: string[];
}

const linesOf = (s: string) => s.split(/\r?\n/);

/** What changed from `a` to `b`, by line; null when that is too much to compare. */
function diffLines(a: string[], b: string[]): Hunk[] | null {
  let top = 0;
  while (top < a.length && top < b.length && a[top] === b[top]) top++;
  let endA = a.length;
  let endB = b.length;
  while (endA > top && endB > top && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }
  const n = endA - top;
  const m = endB - top;
  if (n * m > 4_000_000) return null;
  // The longest common run of lines from (i, j) on.
  const w = m + 1;
  const common = new Uint32Array((n + 1) * w);
  const at = (i: number, j: number) => common[i * w + j] ?? 0;
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      common[i * w + j] =
        a[top + i] === b[top + j] ? at(i + 1, j + 1) + 1 : Math.max(at(i + 1, j), at(i, j + 1));
    }
  }
  const hunks: Hunk[] = [];
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && a[top + i] === b[top + j]) {
      i++;
      j++;
      continue;
    }
    const hunk: Hunk = { start: top + i, end: top + i, lines: [] };
    while ((i < n || j < m) && !(i < n && j < m && a[top + i] === b[top + j])) {
      if (j >= m || (i < n && at(i + 1, j) >= at(i, j + 1))) i++;
      else hunk.lines.push(b[top + j++] ?? "");
    }
    hunk.end = top + i;
    hunks.push(hunk);
  }
  return hunks;
}

/**
 * Takes a change (`before` → `after`) out of `now`, which was edited since. Null when both
 * changed the same lines. Line ends don't count, and stay as they are in `now`.
 */
export function withoutChange(before: string, after: string, now: string): string | null {
  const base = linesOf(after);
  const undoing = diffLines(base, linesOf(before));
  const mine = diffLines(base, linesOf(now));
  if (!undoing || !mine) return null;
  const all = [...undoing, ...mine].sort((x, y) => x.start - y.start || x.end - y.end);
  const out: string[] = [];
  let at = 0;
  let last: Hunk | null = null;
  for (const h of all) {
    if (last && (h.start < last.end || h.start === last.start)) return null;
    out.push(...base.slice(at, h.start), ...h.lines);
    at = h.end;
    last = h;
  }
  out.push(...base.slice(at));
  return out.join(now.includes("\r\n") ? "\r\n" : "\n");
}

/** A line of a comparison; `gap` stands for lines that are the same and aren't shown. */
export type Row =
  | { kind: "same" | "gone" | "new"; a: number | null; b: number | null; text: string }
  | { kind: "gap"; lines: number };

export interface Comparison {
  rows: Row[];
  gone: number;
  added: number;
}

/** Two versions line by line, with a few lines around each change (`null`: no such file). */
export function compare(before: string | null, after: string | null, around = 3): Comparison {
  const a = before === null ? [] : linesOf(before);
  const b = after === null ? [] : linesOf(after);
  // Too different to match line by line: everything old, then everything new.
  const hunks = diffLines(a, b) ?? [{ start: 0, end: a.length, lines: b }];
  const rows: Row[] = [];
  let gone = 0;
  let added = 0;
  let i = 0;
  let j = 0;
  const same = (to: number, first: boolean, last: boolean) => {
    const n = to - i;
    const head = first ? 0 : around;
    const tail = last ? 0 : around;
    const cut = n > head + tail + 1;
    for (let k = 0; k < n; k++) {
      if (cut && k === head) {
        const lines = n - head - tail;
        rows.push({ kind: "gap", lines });
        k += lines - 1;
        i += lines;
        j += lines;
        continue;
      }
      rows.push({ kind: "same", a: i + 1, b: j + 1, text: a[i] ?? "" });
      i++;
      j++;
    }
  };
  hunks.forEach((h, at) => {
    same(h.start, at === 0, false);
    for (; i < h.end; i++, gone++) rows.push({ kind: "gone", a: i + 1, b: null, text: a[i] ?? "" });
    for (const text of h.lines) {
      rows.push({ kind: "new", a: null, b: ++j, text });
      added++;
    }
  });
  if (hunks.length > 0) same(a.length, false, true);
  return { rows, gone, added };
}

/** Whether two texts differ in more than their line ends. */
export const differs = (a: string | null, b: string | null) =>
  a === null || b === null ? a !== b : a !== b && linesOf(a).join("\n") !== linesOf(b).join("\n");
