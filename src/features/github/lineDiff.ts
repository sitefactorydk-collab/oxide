import type { DiffRow } from "@/features/tools/editBlocks";

/** Lines kept around each change. */
const CONTEXT = 3;
/** Above this many lines on both sides, the diff is shown as “all old, then all new”. */
const MAX_LCS = 4_000_000;

function split(text: string | null): string[] {
  if (text === null || text === "") return [];
  return text.replace(/\r\n/g, "\n").replace(/\n$/, "").split("\n");
}

/**
 * A whole-file diff (the last pushed version against the app's) as rows for the diff view:
 * removed lines, added lines and a few unchanged lines around them, with a hunk row where
 * unchanged lines were left out.
 */
export function fileDiffRows(before: string | null, after: string | null): DiffRow[] {
  const a = split(before);
  const b = split(after);
  const ops: DiffRow[] = [];
  if (a.length * b.length > MAX_LCS) {
    a.forEach((t) => ops.push({ kind: "remove", text: t }));
    b.forEach((t) => ops.push({ kind: "add", text: t }));
  } else {
    // Longest common subsequence, from the end, then walked from the start.
    const n = a.length;
    const m = b.length;
    const lcs: Uint32Array[] = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
    for (let i = n - 1; i >= 0; i--) {
      const row = lcs[i] as Uint32Array;
      const next = lcs[i + 1] as Uint32Array;
      for (let j = m - 1; j >= 0; j--) {
        row[j] = a[i] === b[j] ? (next[j + 1] ?? 0) + 1 : Math.max(next[j] ?? 0, row[j + 1] ?? 0);
      }
    }
    let i = 0;
    let j = 0;
    while (i < n || j < m) {
      if (i < n && j < m && a[i] === b[j]) {
        ops.push({ kind: "same", text: a[i] ?? "" });
        i++;
        j++;
      } else if (i < n && (j >= m || (lcs[i + 1]?.[j] ?? 0) >= (lcs[i]?.[j + 1] ?? 0))) {
        ops.push({ kind: "remove", text: a[i] ?? "" });
        i++;
      } else {
        ops.push({ kind: "add", text: b[j] ?? "" });
        j++;
      }
    }
  }
  // Keep the changes and CONTEXT lines around them.
  const keep = ops.map(() => false);
  ops.forEach((op, k) => {
    if (op.kind === "same") return;
    for (let x = Math.max(0, k - CONTEXT); x <= Math.min(ops.length - 1, k + CONTEXT); x++) {
      keep[x] = true;
    }
  });
  const rows: DiffRow[] = [];
  let line = 0;
  let skipped = false;
  ops.forEach((op, k) => {
    if (op.kind !== "add") line++;
    if (!keep[k]) {
      skipped = true;
      return;
    }
    if (skipped || rows.length === 0) {
      if (k > 0) rows.push({ kind: "hunk", text: `line ${op.kind === "add" ? line + 1 : line}` });
      skipped = false;
    }
    rows.push(op);
  });
  return rows;
}

/** Added and removed lines in diff rows. */
export function diffCounts(rows: DiffRow[]): { added: number; removed: number } {
  return {
    added: rows.filter((r) => r.kind === "add").length,
    removed: rows.filter((r) => r.kind === "remove").length,
  };
}
