// Watch summaries for the `play` tool (Phase 40, sudden changes in Phase 41 and 44). Kept free of
// `chrome`, so Vitest can test it (src/features/tools/watchSummary.test.ts).

/** A watched value as text: numbers to 3 decimals, anything else as short JSON. */
export function fmtValue(v: unknown): string {
  if (typeof v === "number") return Number.isInteger(v) ? String(v) : v.toFixed(3);
  if (v === undefined) return "undefined";
  const s = typeof v === "string" ? JSON.stringify(v) : (JSON.stringify(v) ?? String(v));
  return s.length > 60 ? `${s.slice(0, 59)}…` : s;
}

/** Milliseconds as seconds with two decimals ("1.25s"). */
export const secs = (ms: number) => `${(ms / 1000).toFixed(2)}s`;

const asNumber = (v: unknown): number | null => {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v))) return Number(v);
  return null;
};

/** Up to `n` items spread evenly over a list, always with the first and the last. */
function spread<T>(items: T[], n: number): T[] {
  if (items.length <= n) return items;
  const out: T[] = [];
  for (let k = 0; k < n; k++) out.push(items[Math.round((k * (items.length - 1)) / (n - 1))] as T);
  return out;
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? (s[m] as number) : ((s[m - 1] as number) + (s[m] as number)) / 2;
};

/** A jump between two readings that gameplay can't explain well (a teleport, respawn, reset). */
export interface SuddenChange {
  t: number;
  from: number;
  to: number;
}

/**
 * Steps between readings that are at least 5× the typical step (the median of the other
 * non-zero steps) and at least a fifth of the whole range; at most 3, biggest first, in time
 * order. A lone step in otherwise flat readings counts only when the values aren't whole
 * numbers (a score or a counter going up by one is gameplay).
 */
export function suddenChanges(pts: { t: number; x: number }[]): SuddenChange[] {
  if (pts.length < 3) return [];
  const xs = pts.map((p) => p.x);
  const range = Math.max(...xs) - Math.min(...xs);
  if (!(range > 0)) return [];
  const signed = (i: number) => (pts[i] as { x: number }).x - (pts[i - 1] as { x: number }).x;
  const steps = pts
    .slice(1)
    .map((p, i) => ({ i: i + 1, d: Math.abs(p.x - (pts[i] as { x: number }).x) }));
  const found: { i: number; d: number }[] = [];
  for (const st of steps) {
    if (st.d < range / 5) continue;
    const others = steps.filter((o) => o !== st && o.d > 0).map((o) => o.d);
    if (others.length === 0) {
      const a = pts[st.i - 1] as { x: number };
      const b = pts[st.i] as { x: number };
      if (Number.isInteger(a.x) && Number.isInteger(b.x)) continue;
    } else if (st.d < 5 * median(others)) continue;
    // A fall that speeds up (Phase 44: the v7 crumble platform, 7.24 → 6.56 → 5.30) isn't one:
    // the step must also be 2.5× its neighbours that go the same way. A respawn reverses
    // direction, and a teleport stands out from the steps around it.
    const dir = Math.sign(signed(st.i));
    const near = [st.i - 1, st.i + 1]
      .filter((j) => j >= 1 && j < pts.length && Math.sign(signed(j)) === dir)
      .map((j) => Math.abs(signed(j)));
    if (near.length && st.d < 2.5 * Math.max(...near)) continue;
    found.push(st);
  }
  return found
    .sort((a, b) => b.d - a.d)
    .slice(0, 3)
    .sort((a, b) => a.i - b.i)
    .map((st) => ({
      t: (pts[st.i] as { t: number }).t,
      from: (pts[st.i - 1] as { x: number }).x,
      to: (pts[st.i] as { x: number }).x,
    }));
}

/**
 * The lines for one watch expression: for numbers the start, end, min and max with their times
 * and readings spread over the run; for anything else each change with its time.
 */
export function summarizeWatch(
  n: number,
  expr: string,
  all: { t: number; v?: unknown; error?: string }[],
): string[] {
  const head = `  ${n}: ${expr.length > 80 ? `${expr.slice(0, 79)}…` : expr}`;
  const errors = all.filter((r) => r.error !== undefined);
  const readings = all.filter((r) => r.error === undefined) as { t: number; v: unknown }[];
  if (readings.length === 0) return [`${head}\n     failed: ${errors[0]?.error ?? "no readings"}`];
  // Failed readings are named once, with when; the rest is summarized from the ones that worked.
  const failedNote = errors.length
    ? [
        `     failed in ${errors.length} of ${all.length} readings (${secs((errors[0] as { t: number }).t)}–${secs((errors[errors.length - 1] as { t: number }).t)}): ${errors[0]?.error}; the readings that worked:`,
      ]
    : [];
  const out: string[] = [];
  const nums = readings.map((r) => asNumber(r.v));
  if (nums.every((x) => x !== null)) {
    const pts = readings.map((r, k) => ({ t: r.t, x: nums[k] as number }));
    let lo = pts[0] as { t: number; x: number };
    let hi = lo;
    for (const p of pts) {
      if (p.x < lo.x) lo = p;
      if (p.x > hi.x) hi = p;
    }
    const first = pts[0] as { t: number; x: number };
    const last = pts[pts.length - 1] as { t: number; x: number };
    out.push(
      `${[head, ...failedNote].join("\n")}\n     start ${fmtValue(first.x)}, end ${fmtValue(last.x)}, min ${fmtValue(lo.x)} at ${secs(lo.t)}, max ${fmtValue(hi.x)} at ${secs(hi.t)}`,
      `     readings: ${spread(pts, 16)
        .map((p) => `${secs(p.t)} ${fmtValue(p.x)}`)
        .join(" · ")}`,
    );
    for (const c of suddenChanges(pts))
      out.push(
        `     sudden change at ${secs(c.t)} (${fmtValue(c.from)} → ${fmtValue(c.to)}): a teleport, respawn or reset? Not gameplay; don't use a min or max that comes from it.`,
      );
  } else {
    const changes: { t: number; v: unknown }[] = [];
    let prev = "\u0000";
    for (const r of readings) {
      const key = JSON.stringify(r.v) ?? String(r.v);
      if (key !== prev) changes.push(r);
      prev = key;
    }
    const shown = changes.slice(0, 16);
    out.push(
      `${[head, ...failedNote].join("\n")}\n     ${changes.length === 1 ? "stayed" : "changes"}: ${shown
        .map((c) => `${secs(c.t)} ${fmtValue(c.v)}`)
        .join(
          " · ",
        )}${changes.length > shown.length ? ` · (+${changes.length - shown.length} more)` : ""}`,
    );
  }
  return out;
}
