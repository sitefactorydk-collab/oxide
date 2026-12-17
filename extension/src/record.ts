// Recordings (Phase 46g): one playtest records densely, and the model looks at the frames it
// needs afterwards with `chrome__frames`, as often as it likes, without playing again.
//
// Two clocks:
// - "stepped": a small clock installed in the page (`installClock`) replaces performance.now,
//   Date.now, requestAnimationFrame and cancelAnimationFrame. Game time then moves exactly
//   1000/fps ms per frame, and each frame's picture and watched values belong to the same moment.
// - "live": Chrome's screencast, for any page; frames come when the page repaints.
//
// Frames go to Oxide as they are taken (`record_frame` messages, a few frames each), so a long
// recording never has to fit in one answer, and the frames sent so far survive a lost link.
//
// Close-ups (Phase 46h): with `record.around`, each recorded frame is a square of `record.size`
// page pixels around a point read at that frame, taken at the screen's own resolution with
// `Page.captureScreenshot`'s clip (not cut from a frame already shrunk to `max_side`).
//
// Everything here is free of `chrome`, so Vitest can test it.

import { type Clip, closeupClip, closeupSize, cssPoint, selectorProbe } from "./watch.js";

/** The longest timed part a recording covers, and the most frames it keeps. */
export const RECORD_MAX_MS = 20_000;
export const RECORD_MAX_FRAMES = 600;
/** Without an animation callback this long after installing the clock, the run goes live. */
export const CLOCK_ARM_MS = 500;
/** Frames per `record_frame` message. */
export const BATCH_FRAMES = 5;
/**
 * The longest a held clock stays held (Phase 47): the page's own safety net, in case nothing
 * releases it (Oxide quit, the extension restarted).
 */
export const HOLD_MAX_MS = 600_000;

export type ClockKind = "live" | "stepped";

export interface RecordOptions {
  /** Oxide's id for the recording (it names the folder the frames go to). */
  id: string;
  fps: number;
  clock: ClockKind;
  /** The picture's longest side, in recording pixels. */
  maxSide: number;
  /** Keep recording at least this long (ms of the timed part), even after the last step. */
  durationMs: number;
  /**
   * Close-ups (Phase 46h): a CSS selector or a page-point expression read at every frame; each
   * frame is then a square of `size` page pixels around it. Null for full frames.
   */
  around: string | null;
  /** The close-up square's side in page pixels (80–1200, 320). */
  size: number;
  /** `around` came from `frames.around` (models reach for it from Phase 46f). */
  aroundFromFrames: boolean;
}

const int = (v: unknown, dflt: number, lo: number, hi: number) => {
  const n = Math.round(Number(v ?? dflt));
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : dflt;
};

const AROUND_HELP =
  'record.around needs a CSS selector or a JavaScript expression that returns a point in page pixels, e.g. "game.debug.screen(5, 3)".';

/** A close-up point's text, or null when none was given. */
function aroundText(v: unknown, help: string): string | null {
  if (v === undefined || v === null) return null;
  if (typeof v !== "string" || !v.trim()) throw new Error(help);
  return v.trim().slice(0, 2_000);
}

/**
 * `record` as the model (and Oxide, which adds the id) gave it; null without one. `frames` is
 * the call's `frames` argument: its `around` (with its `size`) becomes `record.around` when the
 * recording has none (Phase 46h).
 */
export function parseRecord(raw: unknown, frames?: Record<string, unknown>): RecordOptions | null {
  if (raw === undefined || raw === null || raw === false) return null;
  const r = (raw === true ? {} : raw) as Record<string, unknown>;
  if (typeof r !== "object") throw new Error('record needs an object, e.g. {"fps": 20}.');
  const id = typeof r.id === "string" ? r.id.trim() : "";
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(id))
    throw new Error(
      "This recording has no id from Oxide. Update Oxide (recordings need version 1.0.22 or later).",
    );
  const clock = r.clock === undefined ? "stepped" : String(r.clock);
  if (clock !== "stepped" && clock !== "live")
    throw new Error(`record.clock is "stepped" or "live", not “${clock}”.`);
  let around = aroundText(r.around, AROUND_HELP);
  let size = closeupSize(r.size);
  let aroundFromFrames = false;
  if (around === null && frames) {
    around = aroundText(
      frames.around,
      AROUND_HELP.replace("record.around", "frames.around (taken as record.around)"),
    );
    if (around !== null) {
      aroundFromFrames = true;
      if (r.size === undefined) size = closeupSize(frames.size);
    }
  }
  return {
    id,
    fps: int(r.fps, 20, 1, 60),
    clock,
    maxSide: int(r.max_side, 1280, 480, 1920),
    durationMs: int(r.duration_ms, 0, 0, RECORD_MAX_MS),
    around,
    size,
    aroundFromFrames,
  };
}

/** A page-pixel rectangle (a close-up's clip as stored with its frame). */
export interface PageRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** How one recorded frame is taken (Phase 46h). */
export interface RecordShot {
  /** `Page.captureScreenshot`'s clip. */
  clip: Clip;
  /** The point it is centred on, in page pixels (close-ups only). */
  at?: [number, number];
  /** The close-up's square in page pixels (close-ups only). */
  rect?: PageRect;
  /** Why this frame is the full viewport instead, the first time that reason comes up. */
  note?: string;
}

/**
 * One recorded frame's screenshot: with a point, the close-up square around it at the device's
 * scale (`max_side` only caps a side larger than itself); without one, the full viewport scaled
 * to fit `max_side`, with the reason once per reason (`seen`).
 */
export function recordShot(
  found: [number, number] | string | null,
  opts: { size: number; maxSide: number },
  dpr: number,
  view: { w: number; h: number },
  seen: Set<string>,
): RecordShot {
  if (Array.isArray(found)) {
    const { clip, pixels } = closeupClip(found, opts.size, dpr, view);
    const scale = Math.min(1, opts.maxSide / Math.max(1, pixels));
    const rect = { x: clip.x, y: clip.y, width: clip.width, height: clip.height };
    return { clip: { ...clip, scale }, at: [found[0], found[1]], rect };
  }
  const full = {
    clip: {
      x: 0,
      y: 0,
      width: view.w,
      height: view.h,
      scale: captureScale(view, dpr, opts.maxSide),
    },
  };
  if (found === null || seen.has(found)) return full;
  seen.add(found);
  return { ...full, note: `full viewport instead of a close-up: ${found}` };
}

/** How a close-up point is read in the page: as a CSS selector or as an expression. */
export interface PointSource {
  kind: "selector" | "js";
  text: string;
}

/**
 * The page code for a close-up point as one more reading (`{v: point}` or `{error}`), read in
 * the same task as the watches (`readAllExpression`).
 */
export function pointReading(src: PointSource): string {
  if (src.kind === "js")
    return `(() => { try { return { v: (${src.text}) }; } catch (e) { return { error: String((e && e.message) || e) }; } })()`;
  return `(() => { const h = ${selectorProbe(src.text)}; if (h && typeof h === "object" && !h.hidden) return { v: { x: h.x, y: h.y } }; return { error: h && typeof h === "object" ? "the element " + (h.el || "") + " matches but isn't shown (no size)" : "no element matches the selector" }; })()`;
}

/** A point reading as a page point, or why it can't be used. */
export function readPoint(r: Reading | undefined, view: { w: number; h: number }) {
  if (!r) return "the point wasn't read";
  if (r.error !== undefined) return `the point failed: ${r.error}`;
  return cssPoint(r.v, view);
}

/**
 * A run that asks for frames but has only setup evals (Phase 46h): they run before frames
 * start, so every frame shows the end state. A note saying so, or null.
 */
export function setupOnlyFramesNote(kinds: string[], maxFrames: number): string | null {
  if (maxFrames <= 0 || kinds.length === 0 || kinds.some((k) => k !== "eval")) return null;
  return 'Note: every step here is a setup eval, and setup evals run before frames start, so all frames show the end state, not the changes one by one. To see each change, put a {"wait": 200} step between them (eval, wait, eval, wait, …), or record the run (record) and look with chrome__frames.';
}

/** The screenshot scale that keeps a frame's longest side within `maxSide` recording pixels. */
export function captureScale(view: { w: number; h: number }, dpr: number, maxSide: number): number {
  const longest = Math.max(1, view.w, view.h) * (dpr || 1);
  return Math.min(1, maxSide / longest);
}

/** Whether frame `count` (already kept) at `t` ms may still be recorded. */
export const withinCaps = (count: number, t: number) =>
  count < RECORD_MAX_FRAMES && t <= RECORD_MAX_MS;

// ---- The clocks steps use -------------------------------------------------------------------------

/** The time steps count in: game time when stepped, real time when live. */
export interface RunClock {
  /** Ms since the timed part began. */
  now(): number;
  sleep(ms: number): Promise<void>;
}

/** Real time (live recordings and runs without a recording). */
export class RealClock implements RunClock {
  private readonly t0: number;
  constructor(
    private readonly real: () => number = () => performance.now(),
    private readonly wait: (ms: number) => Promise<void> = (ms) =>
      new Promise((r) => setTimeout(r, ms)),
  ) {
    this.t0 = real();
  }
  now() {
    return this.real() - this.t0;
  }
  sleep(ms: number) {
    return this.wait(Math.max(0, ms));
  }
}

/**
 * Game time for the steps of a stepped recording. It moves only when the recorder calls
 * `advance`, one frame at a time; a step that sleeps wakes at the first frame at or after its
 * time. `advance` returns once the steps are waiting again (or have finished), so nothing a step
 * does falls between a frame's picture and its values.
 */
export class SteppedClock implements RunClock {
  private t = 0;
  private sleepers: { at: number; wake: () => void }[] = [];
  private busy = true;
  private finished = false;
  private idleWaiters: (() => void)[] = [];

  now() {
    return this.t;
  }

  sleep(ms: number): Promise<void> {
    if (this.finished) return Promise.resolve();
    const at = this.t + Math.max(0, ms);
    const p = new Promise<void>((wake) => this.sleepers.push({ at, wake }));
    this.setIdle();
    return p;
  }

  /** The steps are done: nothing waits on the clock any more. */
  finish() {
    this.finished = true;
    for (const s of this.sleepers.splice(0)) s.wake();
    this.setIdle();
  }

  get done() {
    return this.finished;
  }

  /** Resolves when the steps are waiting on the clock or finished. */
  idle(): Promise<void> {
    if (!this.busy) return Promise.resolve();
    return new Promise((r) => this.idleWaiters.push(r));
  }

  /** Moves game time on by `ms`, wakes the steps that are due, and waits until they sleep again. */
  async advance(ms: number): Promise<void> {
    this.t += ms;
    const due = this.sleepers.filter((s) => s.at <= this.t + 1e-6);
    if (due.length === 0) return;
    this.sleepers = this.sleepers.filter((s) => !due.includes(s));
    this.busy = true;
    const back = this.idle();
    for (const s of due) s.wake();
    await back;
  }

  private setIdle() {
    this.busy = false;
    for (const w of this.idleWaiters.splice(0)) w();
  }
}

/** Holds something for `ms` of the clock's time: down now, up after (a key press, a click). */
export async function holdFor(
  clock: RunClock,
  ms: number,
  down: () => Promise<void>,
  up: () => Promise<void>,
): Promise<void> {
  await down();
  if (ms > 0) await clock.sleep(ms);
  await up();
}

/**
 * Checks `test` until it says yes, it fails or `timeout` ms of the clock's time have passed
 * (an `until` step). `stop` is called between checks and may throw (Stop pressed in Chrome).
 */
export async function waitUntil(
  clock: RunClock,
  test: () => Promise<{ value?: unknown; error?: string }>,
  timeout: number,
  stop: () => void = () => undefined,
  every = 30,
): Promise<{
  met: boolean;
  after: number;
  last: { value?: unknown; error?: string };
  /** Met at the very first check (Phase 47): the step waited for nothing. */
  first: boolean;
}> {
  const start = clock.now();
  let last: { value?: unknown; error?: string } = {};
  for (let check = 0; ; check++) {
    stop();
    last = await test();
    const after = clock.now() - start;
    if (last.error !== undefined) return { met: false, after, last, first: false };
    if (last.value) return { met: true, after, last, first: check === 0 };
    if (after >= timeout) return { met: false, after, last, first: false };
    await clock.sleep(every);
  }
}

/** Waits `ms` of the clock's time, checking `stop` at least every 100 ms (a `wait` step). */
export async function waitFor(clock: RunClock, ms: number, stop: () => void = () => undefined) {
  const end = clock.now() + ms;
  while (clock.now() < end) {
    stop();
    await clock.sleep(Math.min(100, end - clock.now()));
  }
}

// ---- The clock in the page ------------------------------------------------------------------------

/** What `installClock` leaves on the page's window (and what the recorder calls). */
export interface PageClock {
  pending(): number;
  step(ms: number): { t: number; ran: number };
  presented(): Promise<void>;
  restore(): { t: number | null };
  /**
   * Holds the clock (Phase 47): game time stops where it is, animation callbacks wait, and it
   * stays so until `restore` (or `maxMs` of real time, the safety net).
   */
  hold(maxMs: number): { t: number };
  /** The hold's game time and how long it has lasted in real time, or null when not held. */
  heldInfo(): { t: number; ms: number } | null;
}

/** What the clock touches on a page's window (the real `window` in the page). */
export interface ClockWindow {
  performance: { now(): number };
  Date: { now(): number };
  requestAnimationFrame(cb: (t: number) => void): number;
  cancelAnimationFrame(id: number): void;
  setInterval(cb: () => void, ms?: number): number;
  clearInterval(id: number): void;
  setTimeout(cb: () => void, ms?: number): number;
  /** The real clock, kept across recordings, and how far game time left it behind. */
  __oxTime?: {
    now(): number;
    date(): number;
    raf(cb: (t: number) => void): number;
    caf(id: number): void;
    setInterval(cb: () => void, ms?: number): number;
    clearInterval(id: number): void;
    offset: number;
  };
  __oxClock?: PageClock;
}

/**
 * Installs the stepped clock in a page. It runs in the page (the recorder sends its source), so
 * it must not use anything from outside the function. A game loop picks it up at its next
 * `requestAnimationFrame`, so no reload is needed. Until the first `step`, time runs as before;
 * from then on it moves only by `step(ms)`, which runs the queued animation callbacks with the
 * new time. `restore` puts the real clock back, continuing from the game time reached, so the
 * game doesn't jump. If nothing steps the clock for 3 s (the playtest was cut off), it restores
 * itself. Timers (setTimeout, setInterval) and audio stay on real time.
 *
 * `hold` (Phase 47) stops game time where it is between two playtests, so the world doesn't run
 * on while the model thinks; the 3 s watchdog then waits for the hold's own limit instead.
 */
export function installClock(win: ClockWindow): { ok: boolean } {
  type Cb = (t: number) => void;
  const T =
    win.__oxTime ??
    (win.__oxTime = {
      now: win.performance.now.bind(win.performance),
      date: win.Date.now.bind(win.Date),
      raf: win.requestAnimationFrame.bind(win),
      caf: win.cancelAnimationFrame.bind(win),
      setInterval: win.setInterval.bind(win),
      clearInterval: win.clearInterval.bind(win),
      offset: 0,
    });
  if (win.__oxClock) win.__oxClock.restore();
  const real = () => T.now() + T.offset;
  const dateBase = T.date() - T.now();
  let game: number | null = null;
  let queue = new Map<number, Cb>();
  let nextId = 1_000_000_000;
  let lastStep = T.now();
  let held: { since: number; max: number } | null = null;
  win.performance.now = () => (game === null ? real() : game);
  win.Date.now = () => Math.floor((game === null ? real() : game) + dateBase);
  win.requestAnimationFrame = (cb: Cb) => {
    const id = nextId++;
    queue.set(id, cb);
    return id;
  };
  win.cancelAnimationFrame = (id: number) => {
    if (!queue.delete(id)) T.caf(id);
  };
  const restore = () => {
    T.clearInterval(watchdog);
    held = null;
    if (game !== null) T.offset = game - T.now();
    win.performance.now = () => T.now() + T.offset;
    win.Date.now = () => Math.floor(T.now() + T.offset + dateBase);
    win.requestAnimationFrame = (cb: Cb) => T.raf((t: number) => cb(t + T.offset));
    win.cancelAnimationFrame = (id: number) => T.caf(id);
    const left = queue;
    queue = new Map();
    for (const cb of left.values()) T.raf((t: number) => cb(t + T.offset));
    const t = game;
    game = null;
    delete win.__oxClock;
    return { t };
  };
  const watchdog = T.setInterval(() => {
    if (game === null) return;
    if (held ? T.now() - held.since > held.max : T.now() - lastStep > 3_000) restore();
  }, 1_000);
  win.__oxClock = {
    pending: () => queue.size,
    step(ms: number) {
      const now: number = (game === null ? real() : game) + ms;
      game = now;
      lastStep = T.now();
      // A recording drives the clock now.
      held = null;
      const due = queue;
      queue = new Map();
      for (const cb of due.values()) {
        try {
          cb(now);
        } catch (e) {
          win.setTimeout(() => {
            throw e;
          });
        }
      }
      return { t: now, ran: due.size };
    },
    presented: () => new Promise<void>((res) => T.raf(() => T.raf(() => res()))),
    restore,
    hold(maxMs: number) {
      if (game === null) game = real();
      held = { since: T.now(), max: maxMs };
      return { t: game };
    },
    heldInfo: () => (held && game !== null ? { t: game, ms: T.now() - held.since } : null),
  } satisfies PageClock;
  return { ok: true };
}

/**
 * Waits until the page queues an animation frame callback on the installed clock (`pending`
 * above 0), checking every 50 ms for up to `within` ms. False means the page isn't driven by
 * requestAnimationFrame (or is paused), and the recording goes live.
 */
export async function waitForAnimation(
  pending: () => Promise<number>,
  within = CLOCK_ARM_MS,
  now: () => number = () => performance.now(),
  sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
): Promise<boolean> {
  const start = now();
  for (;;) {
    if ((await pending()) > 0) return true;
    if (now() - start >= within) return false;
    await sleep(50);
  }
}

/** Page code that installs the clock (`installClock`'s own source, called with `window`). */
export const INSTALL_CLOCK = `(${installClock.toString()})(window)`;

// ---- Frames ---------------------------------------------------------------------------------------

/** One reading of a watched expression at a frame: its value, or why it failed. */
export interface Reading {
  v?: unknown;
  error?: string;
}

export interface RecordedFrame {
  /** 1-based, in recording order. */
  n: number;
  /** Ms since the timed part began (game time when stepped). */
  t: number;
  /** The JPEG, base64. */
  data: string;
  values: Reading[];
  /** A close-up's point, in page pixels (Phase 46h). */
  at?: [number, number];
  /** A close-up's square, in page pixels; none for a full frame. */
  clip?: PageRect;
}

/** A recorded frame's picture as the page took it. */
export interface Shot {
  data: string;
  at?: [number, number];
  clip?: PageRect;
}

/**
 * One `record_frame` message with frames (Phase 46h): each batch carries the viewport, so Oxide
 * can map page pixels to recording pixels while it saves.
 */
export function frameBatch(
  id: string | undefined,
  frames: RecordedFrame[],
  page: { w: number; h: number },
  dpr: number,
): Record<string, unknown> {
  return { recording: id, frames, page, dpr };
}

/** Longest JSON a watched value may take in a frame; longer ones are cut (as text). */
export const VALUE_MAX = 2_000;

/** A reading as it goes to Oxide: values too long are cut to text. */
export function compactReading(r: Reading): Reading {
  if (r.error !== undefined) return { error: r.error.slice(0, 300) };
  if (r.v === undefined) return {};
  let json: string | undefined;
  try {
    json = JSON.stringify(r.v);
  } catch {
    json = undefined;
  }
  if (json === undefined) return { v: String(r.v).slice(0, VALUE_MAX) };
  return json.length > VALUE_MAX ? { v: `${json.slice(0, VALUE_MAX - 1)}…` } : { v: r.v };
}

/**
 * Page code that reads every watched expression at once, in one task, so all of a frame's
 * values belong to the same moment: an array of `{v}` or `{error}`.
 */
export function readAllExpression(watch: string[], point?: PointSource | null): string {
  const one = (w: string) => pointReading({ kind: "js", text: w });
  const all = watch.map(one);
  // A close-up's point is read last, in the same task (Phase 46h).
  if (point) all.push(pointReading(point));
  return `[${all.join(",\n")}]`;
}

/** Sends frames to Oxide a few at a time, and counts what it sent. */
export class FrameBatcher {
  private batch: RecordedFrame[] = [];
  sent = 0;
  constructor(
    private readonly send: (frames: RecordedFrame[]) => void,
    private readonly size = BATCH_FRAMES,
  ) {}
  push(f: RecordedFrame) {
    this.batch.push(f);
    if (this.batch.length >= this.size) this.flush();
  }
  flush() {
    if (this.batch.length === 0) return;
    const out = this.batch;
    this.batch = [];
    this.send(out);
    this.sent += out.length;
  }
}

/**
 * Live frames: Chrome sends one each time the page repaints, often faster than asked. A frame is
 * kept when at least one frame interval (less a little slack) passed since the last kept one.
 */
export function keepLiveFrame(lastKept: number | null, t: number, fps: number): boolean {
  return lastKept === null || t - lastKept >= 1000 / fps - 4;
}

/** The real frame rate and the longest gap of a recording's frame times. */
export function frameStats(times: number[]): { fps: number; longestGap: number } {
  if (times.length < 2) return { fps: 0, longestGap: 0 };
  let gap = 0;
  for (let i = 1; i < times.length; i++)
    gap = Math.max(gap, (times[i] as number) - (times[i - 1] as number));
  const span = (times[times.length - 1] as number) - (times[0] as number);
  return {
    fps: span > 0 ? Math.round(((times.length - 1) * 1000 * 10) / span) / 10 : 0,
    longestGap: Math.round(gap),
  };
}

/** `max` of `items` spread evenly, the first and the last included. */
export function spreadPick<T>(items: T[], max: number): T[] {
  if (max <= 0) return [];
  if (items.length <= max) return items.slice();
  if (max === 1) return [items[items.length - 1] as T];
  const out: T[] = [];
  for (let i = 0; i < max; i++)
    out.push(items[Math.round((i * (items.length - 1)) / (max - 1))] as T);
  return out;
}

// ---- The stepped recorder -------------------------------------------------------------------------

/** What the stepped recorder needs from the page. */
export interface SteppedPage {
  /** Moves the page's clock on and runs its animation callbacks. */
  step(ms: number): Promise<void>;
  /** Waits until the page has drawn that (two real animation frames, or a short timeout). */
  presented(): Promise<void>;
  /** Every watched value now. */
  read(): Promise<Reading[]>;
  /** The picture now (JPEG, base64, or with a close-up's point), or null when none was taken. */
  shot(): Promise<string | Shot | null>;
}

export interface SteppedResult {
  frames: number;
  /** Game time reached (ms of the timed part). */
  t: number;
  /** Why it stopped taking frames before the steps ended, if it did. */
  capped: string | null;
}

/**
 * Records a stepped run: a frame at 0, then each `frameMs` of game time a step of the page's
 * clock, a picture with the watched values, and the steps' turn. It goes on until the steps are
 * done and `durationMs` is reached. Past the caps the clock keeps stepping (so the steps end
 * as planned) without frames. `stop` may throw (Stop in Chrome, the tab gone).
 */
export async function recordStepped(
  clock: SteppedClock,
  page: SteppedPage,
  frameMs: number,
  durationMs: number,
  onFrame: (f: RecordedFrame) => void,
  stop: () => void = () => undefined,
): Promise<SteppedResult> {
  let n = 0;
  let capped: string | null = null;
  const take = async (at: number) => {
    if (!withinCaps(n, Math.round(at))) {
      capped ??=
        n >= RECORD_MAX_FRAMES
          ? `the recording stopped at ${RECORD_MAX_FRAMES} frames`
          : `the recording stopped at ${RECORD_MAX_MS / 1000} s`;
      return;
    }
    const values = await page.read();
    const got = await page.shot();
    if (got === null) return;
    const shot = typeof got === "string" ? { data: got } : got;
    n++;
    onFrame({ n, t: Math.round(at), values, ...shot });
  };
  await clock.idle();
  stop();
  await take(0);
  // Each frame's time is counted from the start, so rounding never builds up.
  let k = 0;
  while (!clock.done || clock.now() < durationMs - 1e-6) {
    stop();
    // Past the caps and with the steps done, nothing more is needed.
    if (clock.done && capped) break;
    k++;
    const at = k * frameMs;
    const ms = at - clock.now();
    await page.step(ms);
    if (!capped) await page.presented();
    await take(at);
    await clock.advance(ms);
    if (clock.now() > RECORD_MAX_MS + frameMs && clock.done) break;
  }
  return { frames: n, t: Math.round(clock.now()), capped };
}

// ---- Live close-ups -------------------------------------------------------------------------------

/**
 * Live close-ups (Phase 46h): the screencast only gives full frames, so with `record.around`
 * the live clock takes clipped screenshots instead, at most one per `frameMs` of real time. It
 * stops when `done` says so, or past the caps. `take(t)` takes one frame at `t` ms.
 */
export async function recordPaced(
  clock: RunClock,
  frameMs: number,
  take: (t: number, n: number) => Promise<boolean>,
  done: () => boolean,
  stop: () => void = () => undefined,
): Promise<{ frames: number; capped: string | null }> {
  let n = 0;
  let k = 0;
  for (;;) {
    stop();
    if (done()) break;
    const at = k * frameMs;
    const wait = at - clock.now();
    if (wait > 0) {
      await clock.sleep(Math.min(wait, 100));
      continue;
    }
    const t = Math.round(clock.now());
    if (!withinCaps(n, t))
      return {
        frames: n,
        capped:
          n >= RECORD_MAX_FRAMES
            ? `the recording stopped at ${RECORD_MAX_FRAMES} frames`
            : `the recording stopped at ${RECORD_MAX_MS / 1000} s`,
      };
    if (await take(t, n + 1)) n++;
    // The next frame slot after now (a slow screenshot skips slots rather than bunching up).
    k = Math.floor(clock.now() / frameMs) + 1;
  }
  return { frames: n, capped: null };
}
