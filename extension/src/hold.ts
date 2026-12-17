// A held clock between playtests (Phase 47).
//
// In the Emberfall chats the hero walked into a skeleton's range in one `play` call, and the
// model then thought for 4–40 s before the next call; the skeleton hit or killed him in that gap
// every time. So a call ends with the page's clock held: the stepped clock from record.ts stays
// installed and stops advancing (requestAnimationFrame loops, performance.now and Date.now stand
// still) until the next `play` on that tab releases it at its start, continuing from the held
// game time. It is also released when the reply ends, on navigate, when the tab closes or the
// link to Oxide drops, and by the page itself after HOLD_MAX_MS. Timers and audio keep real time.
//
// Everything here is free of `chrome`, so Vitest can test it.

import { HOLD_MAX_MS } from "./record.js";
import { fmtValue, oneLine, secs } from "./watch.js";

/** `hold`: "auto" holds when the page draws with requestAnimationFrame. */
export type HoldMode = "auto" | boolean;

export function parseHold(raw: unknown): HoldMode {
  if (raw === undefined || raw === null || raw === "auto") return "auto";
  if (raw === true || raw === "true") return true;
  if (raw === false || raw === "false") return false;
  throw new Error(`hold is "auto", true or false, not “${String(raw)}”.`);
}

/** Page code: the held clock's facts (`{t, ms}`), or null when the page isn't held. */
export const HELD_INFO =
  "(window.__oxClock && window.__oxClock.heldInfo ? window.__oxClock.heldInfo() : null)";

/** Page code: holds the installed clock now; `{t}` (game time in ms). */
export const HOLD_NOW = `(window.__oxClock ? window.__oxClock.hold(${HOLD_MAX_MS}) : null)`;

/** Page code: releases a held clock, continuing from its game time; `{t}` or null. */
export const RELEASE_NOW =
  "(window.__oxClock && window.__oxClock.heldInfo && window.__oxClock.heldInfo() ? window.__oxClock.restore() : null)";

/** The same, as a function for `chrome.scripting.executeScript` in the page's own world. */
export function releaseInPage(): boolean {
  const w = window as unknown as {
    __oxClock?: { heldInfo?: () => unknown; restore: () => unknown };
  };
  const c = w.__oxClock;
  if (c && c.heldInfo && c.heldInfo()) {
    c.restore();
    return true;
  }
  return false;
}

/** The result's line when a call starts on a held page and releases it. */
export function releasedText(info: { t: number; ms: number }): string {
  return `The page's clock was held for ${secs(info.ms)} of real time since your last chrome__play (game time ${secs(info.t)}); it was released at the start of this run, after the setup evals, so nothing moved in between.`;
}

/** The result's line when a call ends with the clock held. */
export function heldText(t: number): string {
  return `The page's clock is held at game time ${secs(t)} until your next chrome__play (hold: false to let it run): nothing on the page moves while you think. Timers and audio keep real time.`;
}

/** Why a call that wanted a hold ends without one. */
export function notHeldText(mode: HoldMode, why: "no-frames" | "failed", error?: string): string {
  if (why === "failed")
    return `The page's clock couldn't be held (${error ?? "error"}), so it keeps running between your calls: do anything timed inside one call.`;
  return mode === "auto"
    ? 'hold "auto": the page drew no animation frames, so its clock keeps running between your calls (hold: true holds it anyway).'
    : "The page's clock keeps running between your calls.";
}

/** What a tab remembers of its last playtest, for the next one. */
export interface LastRun {
  /** When it ended (ms, real time). */
  endedAt: number;
  /** It ended with the clock held. */
  held: boolean;
  /** Each watched expression's last value. */
  values: Map<string, unknown>;
}

/** A watched value as compared between calls (numbers to 3 decimals, so float noise passes). */
function comparable(v: unknown): string {
  return JSON.stringify(v, (_k, x: unknown) =>
    typeof x === "number" && Number.isFinite(x) ? Math.round(x * 1000) / 1000 : x,
  );
}

/**
 * The hint when time passed unheld between two calls: a watched value from the end of the
 * previous call differs from the same expression's first reading in this one. `first` holds
 * this call's first readings by expression; `setup` says setup evals ran first (they may have
 * changed it). Null when nothing to say (the previous call held, nothing matches, or same).
 */
export function betweenCallsHint(
  prev: LastRun | undefined,
  first: Map<string, unknown>,
  now: number,
  setup: boolean,
): string | null {
  if (!prev || prev.held) return null;
  for (const [expr, before] of prev.values) {
    if (!first.has(expr)) continue;
    const after = first.get(expr);
    if (comparable(before) === comparable(after)) continue;
    return `“${oneLine(expr, 60)}” changed between your calls (${fmtValue(before)} → ${fmtValue(after)} in ${secs(Math.max(0, now - prev.endedAt))} of real time): the page kept running while you were thinking${setup ? " (unless your setup evals changed it)" : ""}. Use hold, or do the whole sequence in one call.`;
  }
  return null;
}
