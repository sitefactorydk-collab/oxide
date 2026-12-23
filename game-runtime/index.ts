/**
 * Oxide Game Runtime: exact time, runs that can be repeated, and answers to questions for a game
 * in the browser. See GAME-RUNTIME.md. It works in any page, with or without Oxide.
 *
 * Built to `game-templates/common/lib/oxide-game/` by `npm run game-runtime`.
 */
import { GameRuntime } from "./runtime";
import type { GameOptions, Runtime } from "./types";

export type * from "./types";

let current: GameRuntime | null = null;

/** Makes the runtime of this page's game. Call `start()` when the game's files have loaded. */
export function createRuntime(options: GameOptions): Runtime {
  if (current) throw new Error("This page has a runtime already.");
  current = new GameRuntime(options);
  return current;
}

/** Notes a decision and its reason, from anywhere in the game: `note("attack", { result, because })`. */
export function note(what: string, details?: Record<string, unknown>): void {
  current?.note(what, details);
}

/** Calls `fn` after `ms` of game time, instead of `setTimeout`. Returns a function that cancels it. */
export function after(ms: number, fn: () => void): () => void {
  if (!current) throw new Error("after() needs createRuntime() first.");
  return current.after(ms, fn);
}

/** `performance.now()` as it really is, to time code with: in steps the game's own time stands in. */
export function realNow(): number {
  return current?.realNow() ?? performance.now();
}
