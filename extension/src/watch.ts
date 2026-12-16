// Watch summaries for the `play` tool (Phase 40, sudden changes in Phases 41, 44 and 45) and the
// formatting of its eval results (Phase 46). Kept free of `chrome`, so Vitest can test it
// (src/features/tools/watchSummary.test.ts).

/** A watched value as text: numbers to 3 decimals, anything else as short JSON. */
export function fmtValue(v: unknown): string {
  if (typeof v === "number") return Number.isInteger(v) ? String(v) : v.toFixed(3);
  if (v === undefined) return "undefined";
  const s = typeof v === "string" ? JSON.stringify(v) : (JSON.stringify(v) ?? String(v));
  return s.length > 60 ? `${s.slice(0, 59)}…` : s;
}

/** Most characters of one eval step's result (Phase 46). */
export const EVAL_RESULT_MAX = 1_500;
/** Most characters of eval results in one run; later results get the short form. */
export const EVAL_BUDGET = 6_000;
/** The short form of an eval result, once the run's budget is used up. */
const EVAL_SHORT = 60;

/** An eval result as text, whole: a string as itself (JSON when it has line breaks), else JSON. */
function resultText(v: unknown): string {
  if (v === undefined) return "undefined";
  if (typeof v === "string") return /[\r\n]/.test(v) ? JSON.stringify(v) : v;
  if (typeof v === "number") return String(v);
  return JSON.stringify(v) ?? String(v);
}

/**
 * An eval step's result (Phase 46): read once and often the point of the step, so it comes back
 * whole up to `max` characters (1,500); past that it is cut with how much was left out.
 */
export function fmtResult(v: unknown, max = EVAL_RESULT_MAX): string {
  const s = resultText(v);
  if (s.length <= max) return s;
  return `${s.slice(0, max)}… (${s.length - max} more characters; return only what you need)`;
}

/**
 * Formats the eval results of one run within a shared budget (6,000 characters): each result
 * as `fmtResult` while the budget lasts, then the short form (60 characters), the first of
 * those with “(eval output budget used up)”.
 */
export function evalResults(budget = EVAL_BUDGET, max = EVAL_RESULT_MAX): (v: unknown) => string {
  let left = budget;
  let noted = false;
  return (v) => {
    const s = resultText(v);
    if (left > 0) {
      const cap = Math.min(max, left);
      if (s.length <= cap) {
        left -= s.length;
        return s;
      }
      if (cap === max) {
        left -= cap;
        return fmtResult(v, max);
      }
      left = 0;
      noted = true;
      return `${s.slice(0, cap)}… (eval output budget used up)`;
    }
    const short = s.length > EVAL_SHORT ? `${s.slice(0, EVAL_SHORT - 1)}…` : s;
    if (noted) return short;
    noted = true;
    return `${short} (eval output budget used up)`;
  };
}

// ---- Play step helpers (Phase 46b) --------------------------------------------------------------

/** How long a click holds the button by default: a real click lasts about this long. */
export const CLICK_HOLD_MS = 80;
/** The pause between the clicks of a double or triple click. */
export const CLICK_GAP_MS = 60;

/** How long a click step takes: each click held `hold` ms, with a gap between clicks. */
export const clickMs = (count: number, hold: number) =>
  count * hold + Math.max(0, count - 1) * CLICK_GAP_MS;

/** Code or an expression on one line for the timeline, cut to `max` characters. */
export function oneLine(code: string, max = 60): string {
  const s = code.replace(/\s+/g, " ").trim();
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

/** How many frames a run takes when frames.max isn't given: none for a run of only eval steps. */
export function defaultFrameCount(watching: boolean, onlyEval: boolean): number {
  if (onlyEval) return 0;
  return watching ? 4 : 8;
}

/** Arguments of play that models sometimes put inside a step by mistake. */
const PLAY_ARGS = ["watch", "watch_every_ms", "frames"];

/** The error for a step that isn't one (`n`: its number, `keys`: its keys). */
export function unknownStepMessage(n: number, step: Record<string, unknown>): string {
  const args = Object.keys(step).filter((k) => PLAY_ARGS.includes(k));
  if (args.length)
    return `Step ${n}: ${args.join(" and ")} ${args.length === 1 ? "is an argument" : "are arguments"} of play, not a step: put ${args.length === 1 ? "it" : "them"} next to steps, e.g. {"steps": [{"wait": 1000}], "watch": ["game.time"], "frames": {"max": 0}}.`;
  return `Step ${n}: unknown step ${JSON.stringify(step).slice(0, 80)} (use down, up, press, wait, until, eval, move, mouse_down, mouse_up, click, drag, wheel, type or frame).`;
}

/**
 * An eval error with a hint where models go wrong (Phase 46b): `var x` (and a function
 * declaration) in an eval step lands on the page's global scope, so it clashes with the page's
 * own `const x` / `let x`.
 */
export function evalError(message: string): string {
  const m = /Identifier '([^']+)' has already been declared/.exec(message);
  if (!m) return message;
  return `${message} (the page itself already declares ${m[1]}: read it as ${m[1]} without declaring it, or give your variable another name; const and let are local to the eval step, var is not)`;
}

/**
 * A point a mouse step's expression returned, in page (CSS) pixels — `[x, y]` or `{x, y}` —
 * as screenshot pixels (× `dpr`), or why it can't be used (Phase 46c). `view`: the page's size
 * in CSS pixels; a point outside it can't be clicked.
 */
export function pagePoint(
  v: unknown,
  dpr: number,
  view: { w: number; h: number },
): [number, number] | string {
  const p = cssPoint(v, view);
  return typeof p === "string" ? p : [Math.round(p[0] * dpr), Math.round(p[1] * dpr)];
}

/** Like `pagePoint`, but the point stays in page (CSS) pixels, unrounded (Phase 46f). */
export function cssPoint(v: unknown, view: { w: number; h: number }): [number, number] | string {
  let x: unknown;
  let y: unknown;
  if (Array.isArray(v)) [x, y] = v;
  else if (v && typeof v === "object") ({ x, y } = v as { x?: unknown; y?: unknown });
  if (typeof x !== "number" || typeof y !== "number" || !isFinite(x) || !isFinite(y))
    return `the expression must return [x, y] or {x, y} in page pixels, not ${fmtValue(v)}`;
  if (x < 0 || y < 0 || x >= view.w || y >= view.h)
    return `the point (${Math.round(x)}, ${Math.round(y)}) is outside the visible page (${view.w}×${view.h} page pixels)`;
  return [x, y];
}

/** Close-up frames (Phase 46f): the side of the square around `frames.around`, in page pixels. */
export const CLOSEUP_SIZE = 320;
export const CLOSEUP_MIN = 80;
export const CLOSEUP_MAX = 1200;

/** `frames.size` as the model gave it, clamped to 80–1200 (320 when missing or not a number). */
export function closeupSize(v: unknown): number {
  const n = Math.round(Number(v ?? CLOSEUP_SIZE));
  if (!Number.isFinite(n)) return CLOSEUP_SIZE;
  return Math.min(CLOSEUP_MAX, Math.max(CLOSEUP_MIN, n));
}

/** A `Page.captureScreenshot` clip: page pixels, taken at the device's scale. */
export interface Clip {
  x: number;
  y: number;
  width: number;
  height: number;
  scale: number;
}

/**
 * The square of `size` page pixels around a page point, moved (not cut) to stay inside the
 * viewport and never bigger than it; `pixels` is its side in the picture (page pixels × the
 * device scale), since the clip is taken at the device's scale rather than cut from a
 * scaled-down full frame.
 */
export function closeupClip(
  at: [number, number],
  size: number,
  dpr: number,
  view: { w: number; h: number },
): { clip: Clip; pixels: number } {
  const side = Math.max(1, Math.min(size, Math.floor(view.w), Math.floor(view.h)));
  const fit = (c: number, max: number) =>
    Math.round(Math.min(Math.max(0, c - side / 2), Math.max(0, max - side)));
  return {
    clip: { x: fit(at[0], view.w), y: fit(at[1], view.h), width: side, height: side, scale: 1 },
    pixels: Math.round(side * (dpr || 1)),
  };
}

/**
 * One close-up frame's plan: the clip around the point, or, when the point couldn't be found
 * (`found` is the reason), the full viewport with a note the first time that reason comes up.
 */
export function closeupFrame(
  found: [number, number] | string,
  size: number,
  dpr: number,
  view: { w: number; h: number },
  seen: Set<string>,
): { clip?: Clip; note?: string } {
  if (typeof found !== "string") return { clip: closeupClip(found, size, dpr, view).clip };
  if (seen.has(found)) return {};
  seen.add(found);
  return { note: `full viewport instead of a close-up: ${found}` };
}

/**
 * Page code that finds the element a CSS selector matches (Phase 46e) and returns the middle of
 * it in page pixels with a short label (`{x, y, el}`), `{hidden, el}` when it has no size,
 * `"none"` when nothing matches, or `"bad"` when the text isn't a selector (`null` and
 * `undefined` don't survive the trip back from the page).
 */
export function selectorProbe(selector: string): string {
  return `(() => {
  let el;
  try { el = document.querySelector(${JSON.stringify(selector)}); } catch { return "bad"; }
  if (!el) return "none";
  const cls = typeof el.className === "string" && el.className.trim() ? "." + el.className.trim().split(/\\s+/).join(".") : "";
  const label = el.tagName.toLowerCase() + (el.id ? "#" + el.id : "") + cls;
  const r = el.getBoundingClientRect();
  if (r.width === 0 || r.height === 0) return { hidden: true, el: label };
  return { x: r.left + r.width / 2, y: r.top + r.height / 2, el: label };
})()`;
}

/** Milliseconds as seconds with two decimals ("1.25s"). */
export const secs = (ms: number) => `${(ms / 1000).toFixed(2)}s`;

/**
 * A plain decimal as a string ("110", "-6.68", "0.50", what toFixed returns). Zero-padded
 * digits ("00110", "007"), exponents ("1e3"), spaces and signs like "+5" are text (Phase 46).
 */
const DECIMAL = /^-?(0|[1-9]\d*)(\.\d+)?$/;

const asNumber = (v: unknown): number | null => {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && DECIMAL.test(v)) return Number(v);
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
 * Steps between readings whose change per second is at least 5× the typical one (the median
 * of the other non-zero steps) and at least 2.5× the steps beside it that go the same way, and
 * whose size is at least a fifth of the whole range; at most 3, biggest first, in time order.
 * Per second (Phase 45): a reading held up by a screenshot makes a bigger step without
 * anything sudden happening. A lone step in otherwise flat readings counts only when the values
 * aren't whole numbers (a score or a counter going up by one is gameplay). A fall that speeds up
 * (Phase 44) isn't one; a respawn reverses direction, and a teleport stands out from the steps
 * around it.
 */
export function suddenChanges(pts: { t: number; x: number }[]): SuddenChange[] {
  if (pts.length < 3) return [];
  const xs = pts.map((p) => p.x);
  const range = Math.max(...xs) - Math.min(...xs);
  if (!(range > 0)) return [];
  const at = (i: number) => pts[i] as { t: number; x: number };
  // The change from reading i-1 to i, and per millisecond (a gap counts as at least 1 ms).
  const signed = (i: number) => at(i).x - at(i - 1).x;
  const rate = (i: number) => signed(i) / Math.max(1, at(i).t - at(i - 1).t);
  const steps = pts.slice(1).map((_, k) => {
    const i = k + 1;
    return { i, d: Math.abs(signed(i)), r: Math.abs(rate(i)) };
  });
  const found: { i: number; d: number }[] = [];
  for (const st of steps) {
    if (st.d < range / 5) continue;
    const others = steps.filter((o) => o !== st && o.d > 0).map((o) => o.r);
    if (others.length === 0) {
      if (Number.isInteger(at(st.i - 1).x) && Number.isInteger(at(st.i).x)) continue;
    } else if (st.r < 5 * median(others)) continue;
    const dir = Math.sign(signed(st.i));
    const near = [st.i - 1, st.i + 1]
      .filter((j) => j >= 1 && j < pts.length && Math.sign(signed(j)) === dir)
      .map((j) => Math.abs(rate(j)));
    if (near.length && st.r < 2.5 * Math.max(...near)) continue;
    found.push(st);
  }
  return found
    .sort((a, b) => b.d - a.d)
    .slice(0, 3)
    .sort((a, b) => a.i - b.i)
    .map((st) => ({ t: at(st.i).t, from: at(st.i - 1).x, to: at(st.i).x }));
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
        `     sudden change at ${secs(c.t)} (${fmtValue(c.from)} → ${fmtValue(c.to)}): a teleport, respawn or reset, or an instant game event such as a bounce or a hit. Check which before you use a min or max that comes from it.`,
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
