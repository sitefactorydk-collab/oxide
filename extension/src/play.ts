// The `play` tool (Phase 39): real keyboard and mouse input on a local page through Chrome's
// debugger interface (the Chrome DevTools Protocol), with timed frames and watched values, so a
// model can playtest a game or an interactive page. Script-made events (content.ts) are
// untrusted, carry no keyCode and can't be held; these are what a real keyboard sends.

import {
  type Clip,
  CLICK_GAP_MS,
  CLICK_HOLD_MS,
  clickMs,
  closeupFrame,
  closeupSize,
  cssPoint,
  defaultFrameCount,
  evalError,
  evalResults,
  fmtValue,
  oneLine,
  selectorProbe,
  secs,
  summarizeWatch,
  unknownStepMessage,
} from "./watch.js";
import {
  type ClockKind,
  type PageRect,
  type PointSource,
  type Reading,
  type RecordedFrame,
  type RunClock,
  CLOCK_ARM_MS,
  FrameBatcher,
  INSTALL_CLOCK,
  RealClock,
  SteppedClock,
  compactReading,
  frameBatch,
  frameStats,
  holdFor,
  keepLiveFrame,
  parseRecord,
  readAllExpression,
  readPoint,
  recordPaced,
  recordShot,
  recordStepped,
  setupOnlyFramesNote,
  spreadPick,
  waitFor,
  waitForAnimation,
  waitUntil,
  withinCaps,
} from "./record.js";
import {
  type HoldMode,
  type LastRun,
  HELD_INFO,
  HOLD_NOW,
  RELEASE_NOW,
  betweenCallsHint,
  heldText,
  notHeldText,
  parseHold,
  releaseInPage,
  releasedText,
} from "./hold.js";
import { type Hit, LandingTally, hitCode, hitLabel, skippedText } from "./hit.js";

type Content = { type: "text"; text: string } | { type: "image"; data: string; mimeType: string };
export interface PlayResult {
  content: Content[];
}
type Args = Record<string, unknown>;

interface Debuggee {
  tabId?: number;
}
interface Dbg {
  attach(target: Debuggee, requiredVersion: string): Promise<void>;
  detach(target: Debuggee): Promise<void>;
  sendCommand<T = unknown>(
    target: Debuggee,
    method: string,
    params?: Record<string, unknown>,
  ): Promise<T>;
  onEvent: {
    addListener(cb: (source: Debuggee, method: string, params?: unknown) => void): void;
    removeListener(cb: (source: Debuggee, method: string, params?: unknown) => void): void;
  };
  onDetach: {
    addListener(cb: (source: Debuggee, reason: string) => void): void;
    removeListener(cb: (source: Debuggee, reason: string) => void): void;
  };
}
// `debugger` is a reserved word, so chrome.d.ts can't declare it as a namespace.
const dbg = (): Dbg => (chrome as unknown as { debugger: Dbg }).debugger;

export const MAX_STEPS = 300;
/** The longest one call may take (Phase 47: 60 s, so a walk and a fight fit in one call). */
export const MAX_MS = 60_000;
/** The longest a call with a recording may take (a recording keeps at most 20 s). */
export const MAX_RECORD_MS = 20_000;
const MAX_WAIT = 10_000;
const MAX_WATCH = 8;
const MAX_READINGS = 400;
const MAX_UNTIL = 10_000;
const SHEET_CELL = 320;
const FINAL_WIDTH = 1024;

/** Whether `play` may run on an address: local pages only (previews and dev servers). */
export function isLocalPage(url: string): boolean {
  try {
    const u = new URL(url);
    if (u.protocol !== "http:" && u.protocol !== "https:") return false;
    return ["127.0.0.1", "localhost", "[::1]"].includes(u.hostname);
  } catch {
    return false;
  }
}

// ---- Keys ---------------------------------------------------------------------------------------

export interface KeyInfo {
  key: string;
  code: string;
  keyCode: number;
  text?: string;
  /** The modifier bit a modifier key sets (Alt 1, Control 2, Meta 4, Shift 8). */
  mod?: number;
  location?: number;
}

const NAMED: Record<string, KeyInfo> = {
  Space: { key: " ", code: "Space", keyCode: 32, text: " " },
  Enter: { key: "Enter", code: "Enter", keyCode: 13, text: "\r" },
  Tab: { key: "Tab", code: "Tab", keyCode: 9 },
  Escape: { key: "Escape", code: "Escape", keyCode: 27 },
  Backspace: { key: "Backspace", code: "Backspace", keyCode: 8 },
  Delete: { key: "Delete", code: "Delete", keyCode: 46 },
  Insert: { key: "Insert", code: "Insert", keyCode: 45 },
  Home: { key: "Home", code: "Home", keyCode: 36 },
  End: { key: "End", code: "End", keyCode: 35 },
  PageUp: { key: "PageUp", code: "PageUp", keyCode: 33 },
  PageDown: { key: "PageDown", code: "PageDown", keyCode: 34 },
  ArrowLeft: { key: "ArrowLeft", code: "ArrowLeft", keyCode: 37 },
  ArrowUp: { key: "ArrowUp", code: "ArrowUp", keyCode: 38 },
  ArrowRight: { key: "ArrowRight", code: "ArrowRight", keyCode: 39 },
  ArrowDown: { key: "ArrowDown", code: "ArrowDown", keyCode: 40 },
  ShiftLeft: { key: "Shift", code: "ShiftLeft", keyCode: 16, mod: 8, location: 1 },
  ShiftRight: { key: "Shift", code: "ShiftRight", keyCode: 16, mod: 8, location: 2 },
  ControlLeft: { key: "Control", code: "ControlLeft", keyCode: 17, mod: 2, location: 1 },
  ControlRight: { key: "Control", code: "ControlRight", keyCode: 17, mod: 2, location: 2 },
  AltLeft: { key: "Alt", code: "AltLeft", keyCode: 18, mod: 1, location: 1 },
  AltRight: { key: "Alt", code: "AltRight", keyCode: 18, mod: 1, location: 2 },
  MetaLeft: { key: "Meta", code: "MetaLeft", keyCode: 91, mod: 4, location: 1 },
  MetaRight: { key: "Meta", code: "MetaRight", keyCode: 92, mod: 4, location: 2 },
};

const ALIASES: Record<string, string> = {
  space: "Space",
  spacebar: "Space",
  " ": "Space",
  enter: "Enter",
  return: "Enter",
  tab: "Tab",
  esc: "Escape",
  escape: "Escape",
  backspace: "Backspace",
  delete: "Delete",
  del: "Delete",
  insert: "Insert",
  home: "Home",
  end: "End",
  pageup: "PageUp",
  pagedown: "PageDown",
  left: "ArrowLeft",
  up: "ArrowUp",
  right: "ArrowRight",
  down: "ArrowDown",
  arrowleft: "ArrowLeft",
  arrowup: "ArrowUp",
  arrowright: "ArrowRight",
  arrowdown: "ArrowDown",
  shift: "ShiftLeft",
  shiftleft: "ShiftLeft",
  shiftright: "ShiftRight",
  ctrl: "ControlLeft",
  control: "ControlLeft",
  controlleft: "ControlLeft",
  controlright: "ControlRight",
  alt: "AltLeft",
  option: "AltLeft",
  altleft: "AltLeft",
  altright: "AltRight",
  meta: "MetaLeft",
  cmd: "MetaLeft",
  command: "MetaLeft",
  win: "MetaLeft",
  metaleft: "MetaLeft",
  metaright: "MetaRight",
};

const PUNCT: Record<string, [string, number, string]> = {
  // char: [code, keyCode, shifted char]
  "-": ["Minus", 189, "_"],
  "=": ["Equal", 187, "+"],
  ",": ["Comma", 188, "<"],
  ".": ["Period", 190, ">"],
  "/": ["Slash", 191, "?"],
  ";": ["Semicolon", 186, ":"],
  "'": ["Quote", 222, '"'],
  "[": ["BracketLeft", 219, "{"],
  "]": ["BracketRight", 221, "}"],
  "\\": ["Backslash", 220, "|"],
  "`": ["Backquote", 192, "~"],
};
const SHIFTED_DIGITS = ")!@#$%^&*(";

/** What a key name stands for (`KeyW`, `w`, `Space`, `Up`, `Shift`, `F5`, `Digit1`, `-` …). */
export function keyInfo(name: string): KeyInfo | null {
  const raw = name;
  const n = raw.length === 1 ? raw : raw.trim();
  if (!n) return null;
  const alias = ALIASES[n.toLowerCase()];
  if (alias) return NAMED[alias] ?? null;
  if (NAMED[n]) return NAMED[n];
  let m = /^Key([A-Za-z])$/.exec(n);
  if (m || /^[a-z]$/i.test(n)) {
    const ch = m ? (m[1] as string) : n;
    const up = ch.toUpperCase();
    const key = m ? ch.toLowerCase() : ch;
    return { key, code: `Key${up}`, keyCode: up.charCodeAt(0), text: key };
  }
  m = /^Digit([0-9])$/.exec(n);
  if (m || /^[0-9]$/.test(n)) {
    const d = m ? (m[1] as string) : n;
    return { key: d, code: `Digit${d}`, keyCode: 48 + Number(d), text: d };
  }
  m = /^F([1-9]|1[0-2])$/i.exec(n);
  if (m) {
    const f = Number(m[1]);
    return { key: `F${f}`, code: `F${f}`, keyCode: 111 + f };
  }
  const p = PUNCT[n];
  if (p) return { key: n, code: p[0], keyCode: p[1], text: n };
  for (const [ch, [code, keyCode, shifted]] of Object.entries(PUNCT)) {
    if (n === code) return { key: ch, code, keyCode, text: ch };
    if (n === shifted) return { key: shifted, code, keyCode, text: shifted, mod: 0 };
  }
  return null;
}

/** The key events for typing one character: a key with Shift where needed, else none. */
function charKey(ch: string): { info: KeyInfo; shift: boolean } | null {
  if (/^[A-Z]$/.test(ch)) {
    return {
      info: { key: ch, code: `Key${ch}`, keyCode: ch.charCodeAt(0), text: ch },
      shift: true,
    };
  }
  const d = SHIFTED_DIGITS.indexOf(ch);
  if (d >= 0)
    return { info: { key: ch, code: `Digit${d}`, keyCode: 48 + d, text: ch }, shift: true };
  for (const [, [code, keyCode, shifted]] of Object.entries(PUNCT)) {
    if (ch === shifted) return { info: { key: ch, code, keyCode, text: ch }, shift: true };
  }
  const info = keyInfo(ch);
  if (!info || info.mod) return null;
  return { info, shift: false };
}

// ---- Steps --------------------------------------------------------------------------------------

type Point = [number, number];
/** Where a mouse step acts: screenshot pixels, or an expression read just before the step that
 * returns the point in page pixels (Phase 46c). */
type Where = Point | { expr: string };
export type Step =
  | { kind: "down" | "up"; key: KeyInfo; name: string }
  | { kind: "press"; key: KeyInfo; name: string; ms: number }
  | { kind: "wait"; ms: number }
  // `on` (Phase 47): skip the step unless the point is on that element or inside it.
  | { kind: "move"; at: Where; on?: string }
  | { kind: "mouse_down" | "mouse_up"; at: Where; button: string; on?: string }
  | { kind: "click"; at: Where; button: string; count: number; ms: number; on?: string }
  | { kind: "drag"; from: Point; to: Point; ms: number; button: string }
  | { kind: "wheel"; at: Where; dx: number; dy: number; on?: string }
  | { kind: "type"; text: string }
  | { kind: "eval"; code: string }
  | { kind: "until"; expr: string; timeout: number; stop: boolean }
  | { kind: "frame" };

/** An argument the model may pass as JSON text instead of JSON ("[{...}]"). */
export function asJson(raw: unknown, what: string): unknown {
  if (typeof raw !== "string") return raw;
  const t = raw.trim();
  if (!t) return undefined;
  try {
    return JSON.parse(t);
  } catch (e) {
    throw new Error(
      `${what} must be JSON, not text that looks like it: ${e instanceof Error ? e.message : String(e)}. Pass ${what} as a real array/object (not inside quotes), and check every key has both quotes ("wait": 500).`,
    );
  }
}

/**
 * An eval step's code in a block of its own (Phase 42): its const / let / class names are local
 * to the step, so they can't clash with the page's or an earlier step's, and the value of the
 * last statement still comes back. `var` and `window.name = …` keep a value for later steps.
 */
export function scoped(code: string): string {
  return `{\n${code}\n}`;
}

/** Removes string literals, so the read-only check looks at code only. */
function codeOnly(expr: string): string {
  return expr.replace(/(["'`])(?:\\.|(?!\1)[^\\])*\1/g, '""');
}

/**
 * Why an expression can't be a watch or until expression (it looks like it changes the page),
 * or null. Watch runs at every reading, so a change there would run again and again.
 */
export function readOnlyProblem(expr: string): string | null {
  const c = codeOnly(expr);
  const hit =
    /(^|[^=!<>+\-*/%&|^])=(?![=>])/.test(c) ||
    /\+\+|--/.test(c) ||
    /\bdelete\s/.test(c) ||
    /(^|[.\s(])(set[A-Z]\w*|push|pop|shift|unshift|splice|dispatchEvent|click)\s*\(/.test(c) ||
    /[-+*/%&|^]=/.test(c);
  return hit
    ? `“${expr.length > 60 ? `${expr.slice(0, 59)}…` : expr}” looks like it changes the page. watch and until must only read (they run again at every reading); do changes once with an {"eval": "..."} step.`
    : null;
}

const clampMs = (v: unknown, dflt: number, max = MAX_WAIT) => {
  const n = Number(v ?? dflt);
  if (!Number.isFinite(n) || n < 0) return dflt;
  return Math.min(max, Math.round(n));
};

function point(v: unknown, what: string): Point {
  if (Array.isArray(v) && v.length >= 2 && v.every((x) => typeof x === "number" && isFinite(x)))
    return [v[0] as number, v[1] as number];
  throw new Error(`${what} needs [x, y] in screenshot pixels.`);
}

/**
 * A mouse step's place: [x, y] in screenshot pixels, or text: a CSS selector (the element's
 * middle) or a JavaScript expression returning the point in page pixels (Phases 46c, 46e). The
 * text runs once, just before the step, like an eval step, so it isn't held to watch's
 * read-only rule.
 */
function where(v: unknown, what: string): Where {
  if (typeof v === "string") {
    const expr = v.trim();
    if (!expr) throw new Error(`${what} needs [x, y], a CSS selector or an expression.`);
    return { expr: expr.slice(0, 2_000) };
  }
  try {
    return point(v, what);
  } catch {
    throw new Error(
      `${what} needs [x, y] in screenshot pixels, a CSS selector, or a JavaScript expression that returns the point in page pixels.`,
    );
  }
}

/** A place for the timeline: "x,y" or the expression in quotes. */
const showWhere = (w: Where) => (Array.isArray(w) ? w.join(",") : `“${oneLine(w.expr, 50)}”`);

function button(v: unknown): string {
  const b = typeof v === "string" ? v.toLowerCase() : "left";
  if (!["left", "right", "middle"].includes(b)) throw new Error(`Unknown mouse button “${b}”.`);
  return b;
}

/** Reads the model's steps; throws with the step's number on anything wrong. */
export function parseSteps(input: unknown): Step[] {
  const raw = asJson(input, "steps");
  if (!Array.isArray(raw) || raw.length === 0)
    throw new Error(
      'play needs steps, e.g. [{"down":"KeyD"},{"wait":400},{"press":"Space"},{"wait":600},{"up":"KeyD"}].',
    );
  if (raw.length > MAX_STEPS) throw new Error(`At most ${MAX_STEPS} steps in one play call.`);
  return raw.map((r, i) => {
    const n = i + 1;
    if (!r || typeof r !== "object") throw new Error(`Step ${n} isn't an object.`);
    const s = r as Args;
    const key = (k: unknown) => {
      const name = String(k ?? "");
      const info = keyInfo(name);
      if (!info)
        throw new Error(
          `Step ${n}: unknown key “${name}” (use e.g. KeyW, Space, ArrowUp, Shift, Enter).`,
        );
      return { key: info, name };
    };
    // A mouse step's `on` (Phase 47): a CSS selector the point must be on.
    const on = typeof s.on === "string" && s.on.trim() ? { on: s.on.trim().slice(0, 500) } : {};
    try {
      if ("down" in s) return { kind: "down", ...key(s.down) };
      if ("up" in s) return { kind: "up", ...key(s.up) };
      if ("press" in s) return { kind: "press", ...key(s.press), ms: clampMs(s.ms, 80) };
      if ("wait" in s) return { kind: "wait", ms: clampMs(s.wait, 0) };
      if ("move" in s) return { kind: "move", at: where(s.move, "move"), ...on };
      if ("mouse_down" in s)
        return {
          kind: "mouse_down",
          at: where(s.mouse_down, "mouse_down"),
          button: button(s.button),
          ...on,
        };
      if ("mouse_up" in s)
        return {
          kind: "mouse_up",
          at: where(s.mouse_up, "mouse_up"),
          button: button(s.button),
          ...on,
        };
      if ("click" in s)
        return {
          kind: "click",
          at: where(s.click, "click"),
          button: button(s.button),
          count: Math.min(3, Math.max(1, Math.round(Number(s.count ?? 1)) || 1)),
          // Held like a real click (Phase 46b): a game that reads the button once a frame
          // never saw a 10 ms click.
          ms: clampMs(s.ms, CLICK_HOLD_MS, 2_000),
          ...on,
        };
      if ("drag" in s) {
        const d = s.drag;
        if (!Array.isArray(d) || d.length < 4 || !d.slice(0, 4).every((x) => typeof x === "number"))
          throw new Error("drag needs [x1, y1, x2, y2] in screenshot pixels.");
        return {
          kind: "drag",
          from: [d[0] as number, d[1] as number],
          to: [d[2] as number, d[3] as number],
          ms: clampMs(s.ms, 300),
          button: button(s.button),
        };
      }
      if ("wheel" in s)
        return {
          kind: "wheel",
          at: where(s.wheel, "wheel"),
          dx: Number(s.dx ?? 0) || 0,
          dy: Number(s.dy ?? 0) || 0,
          ...on,
        };
      if ("type" in s) return { kind: "type", text: String(s.type ?? "").slice(0, 2_000) };
      if ("frame" in s) return { kind: "frame" };
      if ("eval" in s) {
        const code = String(s.eval ?? "").trim();
        if (!code) throw new Error("eval needs JavaScript to run.");
        return { kind: "eval", code: code.slice(0, 10_000) };
      }
      if ("until" in s) {
        const expr = String(s.until ?? "").trim();
        if (!expr) throw new Error("until needs an expression to wait for.");
        const bad = readOnlyProblem(expr);
        if (bad) throw new Error(bad);
        return {
          kind: "until",
          expr,
          timeout: Math.max(50, clampMs(s.timeout, 2_000)),
          stop: s.stop === true,
        };
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      throw new Error(msg.startsWith("Step ") ? msg : `Step ${n}: ${msg}`);
    }
    throw new Error(unknownStepMessage(n, s));
  });
}

/** How long the steps take, in ms (waits, presses, drags and typing). */
export function plannedMs(steps: Step[]): number {
  let t = 0;
  for (const s of steps) {
    if (s.kind === "wait" || s.kind === "press" || s.kind === "drag") t += s.ms;
    else if (s.kind === "click") t += clickMs(s.count, s.ms);
    else if (s.kind === "until") t += s.timeout;
    else if (s.kind === "type") t += s.text.length * 20;
  }
  return t;
}

function describeStep(s: Step): string {
  switch (s.kind) {
    case "down":
    case "up":
      return `${s.kind} ${s.key.code}`;
    case "press":
      return `press ${s.key.code} for ${s.ms} ms`;
    case "wait":
      return `wait ${s.ms} ms`;
    case "move":
      return `move to ${showWhere(s.at)}`;
    case "mouse_down":
    case "mouse_up":
      return `${s.kind.replace("_", " ")} ${s.button} at ${showWhere(s.at)}`;
    case "click":
      return `${s.count > 1 ? `${s.count}× ` : ""}click ${s.button === "left" ? "" : `${s.button} `}at ${showWhere(s.at)}${s.ms === CLICK_HOLD_MS ? "" : ` (held ${s.ms} ms)`}`;
    case "drag":
      return `drag ${s.from.join(",")} → ${s.to.join(",")} in ${s.ms} ms`;
    case "wheel":
      return `wheel at ${showWhere(s.at)} (dx ${s.dx}, dy ${s.dy})`;
    case "type":
      return `type “${s.text.length > 40 ? `${s.text.slice(0, 40)}…` : s.text}”`;
    case "eval":
      return `eval ${oneLine(s.code)}`;
    case "until":
      return `until ${oneLine(s.expr)} (up to ${s.timeout} ms${s.stop ? ", else stop" : ""})`;
    case "frame":
      return "frame";
  }
}

/** Why a call's steps are too long, naming both caps (Phase 47). */
export function tooLongMessage(planned: number, recording: boolean): string {
  return `These steps take ${secs(planned)}; one play call may take at most ${MAX_MS / 1000} s, or ${MAX_RECORD_MS / 1000} s with a recording.${recording ? " Record a shorter part (the recording covers the timed steps), or" : ""} Split them over several calls (the clock is held between them).`;
}

/** The selector a mouse step must land on: its own `on`, else the call's `click_on` (never for move). */
export function onFor(step: Step, clickOn: string | null): string | null {
  if (!("at" in step)) return null;
  if (step.on) return step.on;
  return step.kind === "move" ? null : clickOn;
}

/** The timeline's words for an `until` that was met. */
export function untilMetNote(after: number, first: boolean): string {
  return first
    ? "already true when the step began (it waited for nothing)"
    : `met after ${Math.round(after)} ms`;
}

/** The summary's line when no `until` of a call waited (each was true at its first check). */
export function noWaitSummary(untils: number, firstTrue: number): string | null {
  return untils > 0 && firstTrue === untils
    ? `No until in this run waited${untils > 1 ? ` (all ${untils} were` : " (it was"} already true at their first check): check that their conditions can be false at the start, or they prove nothing.`
    : null;
}

/** A playtest viewport (Phase 47): `{width, height}` in page pixels, or null. */
export interface Viewport {
  width: number;
  height: number;
}

export function parseViewport(raw: unknown): Viewport | null {
  const v = asJson(raw, "viewport");
  if (v === undefined || v === null || v === false) return null;
  const o = v as Record<string, unknown>;
  const w = Math.round(Number(o?.width));
  const h = Math.round(Number(o?.height));
  if (!Number.isFinite(w) || !Number.isFinite(h) || w < 320 || h < 240 || w > 3840 || h > 2160)
    throw new Error(
      'viewport needs {"width": …, "height": …} in page pixels (320–3840 wide, 240–2160 tall), e.g. {"width": 1280, "height": 800}.',
    );
  return { width: w, height: h };
}

// ---- What a tab keeps between calls (Phase 47) --------------------------------------------------

interface TabPlay {
  /** The page's clock was held at the end of the last call. */
  held: boolean;
  /** An emulated viewport, kept until the reply ends or the tab navigates. */
  viewport: Viewport | null;
  /** The debugger stays attached between calls (to keep the viewport). */
  attached: boolean;
  /** The last call's end values, for the "changed between your calls" hint. */
  last?: LastRun;
}

const tabPlays = new Map<number, TabPlay>();
let detachWatch = false;

function tabPlay(tabId: number): TabPlay {
  let t = tabPlays.get(tabId);
  if (!t) {
    t = { held: false, viewport: null, attached: false };
    tabPlays.set(tabId, t);
  }
  return t;
}

/** Whether a tab has anything to release. */
export function hasTabPlay(tabId: number): boolean {
  const t = tabPlays.get(tabId);
  return Boolean(t && (t.held || t.attached || t.viewport));
}

/**
 * Lets a tab go back to normal (Phase 47): a held clock runs again (continuing from its game
 * time), an emulated viewport ends and the debugger detaches. Called when the reply ends, before
 * navigate, and when the link to Oxide drops.
 */
export async function releaseTab(tabId: number): Promise<void> {
  const t = tabPlays.get(tabId);
  tabPlays.delete(tabId);
  if (!t) return;
  const target = { tabId };
  if (t.attached) {
    const d = dbg();
    if (t.held)
      await d
        .sendCommand(target, "Runtime.evaluate", { expression: RELEASE_NOW, returnByValue: true })
        .catch(() => undefined);
    if (t.viewport)
      await d.sendCommand(target, "Emulation.clearDeviceMetricsOverride").catch(() => undefined);
    await d.detach(target).catch(() => undefined);
    return;
  }
  if (t.held)
    await chrome.scripting
      .executeScript({ target: { tabId, frameIds: [0] }, world: "MAIN", func: releaseInPage })
      .catch(() => undefined);
}

/** Forgets a tab that closed. */
export function forgetTab(tabId: number) {
  tabPlays.delete(tabId);
}

/** Tabs with something held, emulated or attached. */
export function heldTabs(): number[] {
  return [...tabPlays.keys()].filter(hasTabPlay);
}

// ---- Running ------------------------------------------------------------------------------------

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const BUTTON_BITS: Record<string, number> = { left: 1, right: 2, middle: 4 };

interface Frame {
  t: number;
  data: string;
  /** Taken around `frames.around` (Phase 46f), not the whole viewport. */
  closeup?: boolean;
}

interface PlayOptions {
  /** True once the user pressed Stop in Chrome. */
  stopped: () => boolean;
  /**
   * Sends a `record_frame` message to Oxide (Phase 46g): a few recorded frames, or the
   * recording's closing facts. Missing when there is no link to send them over.
   */
  sendFrames?: (params: Record<string, unknown>) => void;
}

function base64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000)
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

async function bitmap(data: string): Promise<ImageBitmap> {
  const bin = atob(data);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return createImageBitmap(new Blob([bytes], { type: "image/jpeg" }));
}

async function jpeg(canvas: OffscreenCanvas, quality = 0.72): Promise<string> {
  const blob = await canvas.convertToBlob({ type: "image/jpeg", quality });
  return base64(await blob.arrayBuffer());
}

/** One picture of all frames, each labelled with its time (up to 4 columns). */
export async function contactSheet(frames: Frame[]): Promise<string | null> {
  if (frames.length === 0) return null;
  const imgs = await Promise.all(frames.map((f) => bitmap(f.data)));
  const first = imgs[0] as ImageBitmap;
  const cols = Math.min(4, imgs.length);
  const rows = Math.ceil(imgs.length / cols);
  const cw = SHEET_CELL;
  const ch = Math.max(1, Math.round((cw * first.height) / Math.max(1, first.width)));
  const gap = 4;
  const canvas = new OffscreenCanvas(cols * cw + (cols - 1) * gap, rows * ch + (rows - 1) * gap);
  const g = canvas.getContext("2d") as OffscreenCanvasRenderingContext2D;
  g.fillStyle = "#000";
  g.fillRect(0, 0, canvas.width, canvas.height);
  imgs.forEach((img, i) => {
    const x = (i % cols) * (cw + gap);
    const y = Math.floor(i / cols) * (ch + gap);
    // Each frame keeps its own shape inside its cell.
    const scale = Math.min(cw / Math.max(1, img.width), ch / Math.max(1, img.height));
    const fw = Math.round(img.width * scale);
    const fh = Math.round(img.height * scale);
    g.drawImage(img, x + Math.round((cw - fw) / 2), y + Math.round((ch - fh) / 2), fw, fh);
    const label = `${i + 1} · ${secs((frames[i] as Frame).t)}`;
    g.font = "bold 14px sans-serif";
    const w = g.measureText(label).width + 10;
    g.fillStyle = "rgba(0,0,0,0.75)";
    g.fillRect(x, y, w, 20);
    g.fillStyle = "#fff";
    g.fillText(label, x + 5, y + 15);
  });
  for (const img of imgs) img.close();
  return jpeg(canvas);
}

async function scaled(data: string, maxWidth: number): Promise<string> {
  const img = await bitmap(data);
  const w = Math.min(maxWidth, img.width);
  const h = Math.max(1, Math.round((w * img.height) / Math.max(1, img.width)));
  const canvas = new OffscreenCanvas(w, h);
  (canvas.getContext("2d") as OffscreenCanvasRenderingContext2D).drawImage(img, 0, 0, w, h);
  img.close();
  return jpeg(canvas, 0.8);
}

/** Runs a play call in a tab (already checked to be local and allowed). */
export async function play(tabId: number, args: Args, opts: PlayOptions): Promise<PlayResult> {
  const steps = parseSteps(args.steps);
  const planned = plannedMs(steps);
  const fr = (asJson(args.frames, "frames") ?? {}) as Args;
  // A recording (Phase 46g): every frame goes to Oxide, and no pictures come back unless
  // frames.max asks for some.
  // frames.around beside a recording is taken as record.around (Phase 46h).
  const record = parseRecord(asJson(args.record, "record"), fr);
  // 60 s per call, 20 s with a recording (Phase 47).
  if (planned > (record ? MAX_RECORD_MS : MAX_MS))
    throw new Error(tooLongMessage(planned, !!record));
  // Phase 47: the clock held at the end, where clicks must land, and a playtest viewport.
  const holdMode: HoldMode = parseHold(args.hold);
  const clickOn =
    typeof args.click_on === "string" && args.click_on.trim()
      ? args.click_on.trim().slice(0, 500)
      : null;
  const askedViewport = parseViewport(args.viewport);
  if (record && !opts.sendFrames)
    throw new Error("Recording needs the link to Oxide, which is gone. Try again.");
  if (record && steps.every((s) => s.kind === "eval") && record.durationMs === 0)
    throw new Error(
      'A recording covers the timed part of the run: add steps after the setup evals (e.g. {"wait": 2000}), or give record.duration_ms.',
    );
  // Fewer frames by default when the numbers are watched (Phase 41): pictures cost the most.
  const rawWatchEarly = asJson(args.watch, "watch");
  const watching = Array.isArray(rawWatchEarly) ? rawWatchEarly.length > 0 : Boolean(rawWatchEarly);
  // None for a run of only eval steps (Phase 46b): it looks things up, nothing moves.
  const defaultFrames = record
    ? 0
    : defaultFrameCount(
        watching,
        steps.every((s) => s.kind === "eval"),
      );
  const askedMax = Math.round(Number(fr.max ?? defaultFrames));
  const maxFrames = Math.min(16, Math.max(0, Number.isFinite(askedMax) ? askedMax : defaultFrames));
  const askedEvery = Math.min(2_000, Math.max(50, Math.round(Number(fr.every_ms ?? 200)) || 200));
  // Spread the frames over the whole run (the last one is taken at the end).
  const every = maxFrames > 1 ? Math.max(askedEvery, Math.ceil(planned / (maxFrames - 1))) : 0;
  // Close-up frames (Phase 46f): a square of `size` page pixels around a point that a CSS
  // selector or an expression gives, read again before each frame so a moving thing stays in it.
  let around: string | null = null;
  if (!record && fr.around !== undefined && fr.around !== null) {
    if (typeof fr.around !== "string" || !fr.around.trim())
      throw new Error(
        'frames.around needs a CSS selector or a JavaScript expression that returns a point in page pixels, e.g. "game.debug.screen(5, 3)".',
      );
    around = fr.around.trim().slice(0, 2_000);
  }
  const closeSize = closeupSize(fr.size);
  const rawWatch = rawWatchEarly;
  const watch = (
    Array.isArray(rawWatch) ? rawWatch : typeof rawWatch === "string" ? [rawWatch] : []
  )
    .map((w) => String(w ?? "").trim())
    .filter(Boolean)
    .slice(0, MAX_WATCH);
  for (const w of watch) {
    const bad = readOnlyProblem(w);
    if (bad) throw new Error(bad);
  }
  // Frames asked of a run of only setup evals all show the end state (Phase 46h).
  const setupNote = setupOnlyFramesNote(
    steps.map((s) => s.kind),
    record ? 0 : maxFrames,
  );
  const watchEvery = Math.min(
    2_000,
    Math.max(30, Math.round(Number(args.watch_every_ms ?? 100)) || 100),
  );

  const target = { tabId };
  const d = dbg();
  const send = <T = unknown>(method: string, params?: Record<string, unknown>) =>
    d.sendCommand<T>(target, method, params);

  let detached: string | null = null;
  const onDetach = (src: Debuggee, reason: string) => {
    if (src.tabId === tabId) detached = reason;
  };
  const logs: string[] = [];
  const startedAt = Date.now();
  const onEvent = (src: Debuggee, method: string, params?: unknown) => {
    if (src.tabId !== tabId || logs.length >= 30) return;
    const p = (params ?? {}) as Args;
    if (method === "Runtime.exceptionThrown") {
      const det = (p.exceptionDetails ?? {}) as Args;
      const ex = (det.exception ?? {}) as Args;
      const ts = Number(p.timestamp ?? 0);
      if (ts && ts < startedAt - 50) return;
      const where = det.url
        ? ` (${String(det.url).split("/").pop()}:${Number(det.lineNumber ?? 0) + 1})`
        : "";
      logs.push(
        `[uncaught] ${String(ex.description ?? det.text ?? "error").split("\n")[0]}${where}`,
      );
    } else if (method === "Runtime.consoleAPICalled") {
      const type = String(p.type ?? "");
      if (type !== "error" && type !== "warning" && type !== "assert") return;
      const ts = Number(p.timestamp ?? 0);
      if (ts && ts < startedAt - 50) return;
      const text = ((p.args ?? []) as Args[])
        .map((a) =>
          a.value !== undefined ? String(a.value) : String(a.description ?? a.type ?? ""),
        )
        .join(" ");
      logs.push(`[${type === "warning" ? "warn" : "error"}] ${text.slice(0, 300)}`);
    }
  };

  const tp = tabPlay(tabId);
  if (!detachWatch) {
    detachWatch = true;
    // Chrome ended a kept attachment (the tab closed, DevTools opened, the bar was closed).
    d.onDetach.addListener((src) => {
      const t = src.tabId === undefined ? undefined : tabPlays.get(src.tabId);
      if (t) {
        t.attached = false;
        t.viewport = null;
      }
    });
  }
  try {
    // Still attached from the last call when it emulated a viewport (Phase 47).
    if (!tp.attached) await d.attach(target, "1.3");
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    throw new Error(
      `Chrome didn't let Oxide play on this tab (${msg}). If the tab's DevTools or another debugger is open, close it and try again.`,
    );
  }
  d.onDetach.addListener(onDetach);
  d.onEvent.addListener(onEvent);

  const held = new Map<string, KeyInfo>();
  let mods = 0;
  let mouse: Point = [0, 0];
  let buttons = 0;
  const frames: Frame[] = [];
  const rows: { t: number; values: { v?: unknown; error?: string }[] }[] = [];
  const timeline: string[] = [];
  // Eval results come back whole up to 1,500 characters, 6,000 in all (Phase 46).
  const evalText = evalResults();
  // Phase 47: the held clock, where clicks landed, untils that waited for nothing.
  let heldInfo: { t: number; ms: number } | null = null;
  const holdLines: string[] = [];
  let holdEnd: string | null = null;
  const landing = new LandingTally();
  let untils = 0;
  let untilsFirst = 0;
  let lead = 0;
  let dpr = 1;
  let view = { w: 0, h: 0 };
  // The page's size in CSS ("page") pixels: what an expression's point is measured in.
  let cssView = { w: 0, h: 0 };
  let t0 = 0;
  // The time steps count in (Phase 46g): game time with a stepped recording, else real time.
  let clock: RunClock = new RealClock();
  let running = true;
  let stoppedNote: string | null = null;
  // The recording's own facts, for the result and Oxide.
  let clockUsed: ClockKind | null = record ? record.clock : null;
  let clockInstalled = false;
  const recordNotes: string[] = [];
  const recordTimes: number[] = [];
  let recordCapped: string | null = null;
  /** Recorded frames kept for the contact sheet (only with frames.max). */
  const sheetPool: Frame[] = [];
  // Each batch carries the viewport (Phase 46h), so Oxide maps page pixels while it saves.
  const batcher = new FrameBatcher((batch) =>
    opts.sendFrames?.(frameBatch(record?.id, batch, cssView, dpr)),
  );
  // Close-up recordings (Phase 46h): how the point is read, and each fallback reason once.
  let pointSource: PointSource | null = null;
  const recordSeen = new Set<string>();
  let closeups = 0;
  const recorded = (f: RecordedFrame) => {
    recordTimes.push(f.t);
    rows.push({ t: f.t, values: f.values });
    if (maxFrames > 0) sheetPool.push({ t: f.t, data: f.data });
    batcher.push({ ...f, values: f.values.map(compactReading) });
  };

  const check = () => {
    if (detached)
      throw new Error(
        detached === "canceled_by_user"
          ? "The user closed Chrome's debugging bar, which ended the playtest. Don't start it again unless they ask."
          : `Chrome ended the playtest (${detached}).`,
      );
    if (opts.stopped()) throw new Error("The user pressed Stop in Chrome.");
  };

  const css = (p: Point) => ({ x: p[0] / dpr, y: p[1] / dpr });

  const key = async (type: "down" | "up", k: KeyInfo, extraMods = 0) => {
    if (type === "down") {
      if (k.mod) mods |= k.mod;
      held.set(k.code, k);
    }
    const m = mods | extraMods;
    const text = type === "down" && k.text && !(m & 0b0111) ? k.text : undefined;
    await send("Input.dispatchKeyEvent", {
      type: type === "up" ? "keyUp" : text ? "keyDown" : "rawKeyDown",
      key: k.key,
      code: k.code,
      windowsVirtualKeyCode: k.keyCode,
      nativeVirtualKeyCode: k.keyCode,
      modifiers: m,
      location: k.location ?? 0,
      ...(text ? { text, unmodifiedText: text } : {}),
    });
    if (type === "up") {
      if (k.mod) mods &= ~k.mod;
      held.delete(k.code);
    }
  };

  const mouseEvent = async (
    type: "mouseMoved" | "mousePressed" | "mouseReleased",
    at: Point,
    btn = "none",
    clickCount = 0,
  ) => {
    mouse = at;
    await send("Input.dispatchMouseEvent", {
      type,
      ...css(at),
      button: btn,
      buttons,
      clickCount,
      modifiers: mods,
    });
  };

  /** Evaluates an expression on the page: its value, or an error message. */
  const evaluate = async (
    expression: string,
    timeout: number,
  ): Promise<{ value?: unknown; error?: string }> => {
    try {
      const r = await send<{
        result?: { value?: unknown; type?: string; description?: string };
        exceptionDetails?: { exception?: { description?: string }; text?: string };
      }>("Runtime.evaluate", {
        expression,
        returnByValue: true,
        awaitPromise: true,
        timeout,
        silent: true,
      });
      if (r.exceptionDetails)
        return {
          error:
            String(
              r.exceptionDetails.exception?.description ?? r.exceptionDetails.text ?? "error",
            ).split("\n")[0] ?? "error",
        };
      const res = r.result;
      return { value: res?.type === "undefined" ? undefined : (res?.value ?? res?.description) };
    } catch (e) {
      return { error: e instanceof Error ? e.message : String(e) };
    }
  };

  /** One reading of every watch expression. */
  const sample = async () => {
    if (!watch.length || rows.length >= MAX_READINGS) return;
    const t = Math.round(clock.now());
    // An expression that fails is read again next time (Phase 42): it may need something that
    // a step creates later.
    const values: { v?: unknown; error?: string }[] = [];
    for (let i = 0; i < watch.length; i++) {
      const r = await evaluate(watch[i] as string, 250);
      values.push(r.error !== undefined ? { error: r.error } : { v: r.value });
    }
    rows.push({ t, values });
  };

  /**
   * Every watched value at once, in one task (Phase 46g: a recorded frame's values belong to its
   * moment). Falls back to one expression at a time when the values can't come back together.
   */
  const readAll = async (): Promise<Reading[]> => (await readFrame()).values;

  /**
   * A recorded frame's watched values and, with record.around, its close-up point, all read in
   * one task (Phase 46h).
   */
  const readFrame = async (): Promise<{
    values: Reading[];
    found: [number, number] | string | null;
  }> => {
    const want = watch.length + (pointSource ? 1 : 0);
    if (want === 0) return { values: [], found: null };
    const r = await evaluate(readAllExpression(watch, pointSource), 500);
    if (r.error === undefined && Array.isArray(r.value) && r.value.length === want) {
      const all = r.value.map((x) => (x && typeof x === "object" ? (x as Reading) : {}));
      return {
        values: all.slice(0, watch.length),
        found: pointSource ? readPoint(all[watch.length], cssView) : null,
      };
    }
    const out: Reading[] = [];
    for (const w of watch) {
      const one = await evaluate(w, 250);
      out.push(one.error !== undefined ? { error: one.error } : { v: one.value });
    }
    let found: [number, number] | string | null = null;
    if (record?.around) {
      const l = await locate(record.around);
      found = typeof l === "string" ? l : l.at;
    }
    return { values: out, found };
  };

  /** One recorded frame's picture: a close-up around `found`, or the full viewport. */
  const recordedShot = async (
    found: [number, number] | string | null,
    t: number,
  ): Promise<{ data: string; at?: [number, number]; clip?: PageRect } | null> => {
    if (!record) return null;
    const plan = recordShot(
      record.around ? found : null,
      { size: record.size, maxSide: record.maxSide },
      dpr,
      cssView,
      recordSeen,
    );
    if (plan.note) timeline.push(`${secs(t)} recorded frame: ${plan.note}`);
    try {
      const shot = await send<{ data: string }>("Page.captureScreenshot", {
        format: "jpeg",
        quality: 80,
        captureBeyondViewport: false,
        fromSurface: true,
        clip: plan.clip,
      });
      if (plan.at) closeups++;
      return { data: shot.data, ...(plan.at ? { at: plan.at, clip: plan.rect } : {}) };
    } catch {
      return null;
    }
  };

  /**
   * Where a CSS selector (the element's middle) or, failing that, a JavaScript expression
   * points, in page pixels with a label for the timeline; or why it can't be used. Used by mouse
   * steps (Phases 46c, 46e) and close-up frames (Phase 46f).
   */
  const locate = async (text: string): Promise<{ at: Point; label: string } | string> => {
    const probe = await evaluate(selectorProbe(text), 250);
    const hit = probe.value as {
      x?: number;
      y?: number;
      hidden?: boolean;
      el?: string;
    } | null;
    if (hit && typeof hit === "object" && !hit.hidden) {
      const p = cssPoint(hit, cssView);
      return typeof p === "string" ? p : { at: p, label: ` (${hit.el ?? "element"})` };
    }
    const r = await evaluate(text, 250);
    const js =
      r.error !== undefined ? `the expression failed: ${r.error}` : cssPoint(r.value, cssView);
    if (typeof js !== "string") return { at: js, label: "" };
    if (hit && typeof hit === "object" && hit.hidden)
      return `the element ${hit.el ?? ""} matches but isn't shown (no size)`;
    if (probe.value === "none" && r.error !== undefined)
      return `no element matches it as a CSS selector, and as JavaScript ${js.replace("the expression ", "it ")}`;
    return js;
  };

  /** What a mouse step's point (screenshot pixels) lands on (Phase 47); null when unknown. */
  const hitTest = async (at: Point, on: string | null): Promise<Hit | null> => {
    const r = await evaluate(hitCode(at[0] / dpr, at[1] / dpr, on), 250);
    if (r.error !== undefined || !r.value || typeof r.value !== "object") return null;
    return r.value as Hit;
  };

  // Each reason a close-up fell back to the full viewport is told once (Phase 46f).
  const aroundSeen = new Set<string>();
  const snap = async () => {
    const t = Math.round(clock.now());
    try {
      let clip: Clip | undefined;
      if (around) {
        const found = await locate(around);
        const plan = closeupFrame(
          typeof found === "string" ? found : found.at,
          closeSize,
          dpr,
          cssView,
          aroundSeen,
        );
        clip = plan.clip;
        if (plan.note) timeline.push(`${secs(t)} frame: ${plan.note}`);
      }
      const shot = await send<{ data: string }>("Page.captureScreenshot", {
        format: "jpeg",
        quality: 70,
        captureBeyondViewport: false,
        fromSurface: true,
        ...(clip ? { clip } : {}),
      });
      frames.push({ t, data: shot.data, closeup: Boolean(clip) });
    } catch {
      // A frame that couldn't be taken (the page navigating): skip it.
    }
  };

  try {
    await send("Runtime.enable").catch(() => undefined);
    await send("Emulation.setFocusEmulationEnabled", { enabled: true }).catch(() => undefined);
    // A playtest viewport (Phase 47): this page size, keeping the device's scale, until the
    // reply ends or the tab navigates.
    const vp = askedViewport ?? tp.viewport;
    if (vp) {
      await send("Emulation.setDeviceMetricsOverride", {
        width: vp.width,
        height: vp.height,
        deviceScaleFactor: 0,
        mobile: false,
      });
      tp.viewport = vp;
    }
    // A clock held by the last call (Phase 47): released after the setup evals below.
    const heldBefore = await evaluate(HELD_INFO, 500);
    if (heldBefore.value && typeof heldBefore.value === "object") {
      const h = heldBefore.value as { t?: number; ms?: number };
      heldInfo = { t: Number(h.t ?? 0), ms: Number(h.ms ?? 0) };
    }
    // Chrome's debugging bar appears just after attaching and makes the page shorter: wait
    // until the viewport stops changing, so the frames (and the game) don't change size.
    const viewport = async () =>
      (
        await send<{ result?: { value?: { dpr: number; w: number; h: number } } }>(
          "Runtime.evaluate",
          {
            expression: "({dpr: window.devicePixelRatio || 1, w: innerWidth, h: innerHeight})",
            returnByValue: true,
          },
        )
      ).result?.value;
    let v = await viewport();
    for (let i = 0, same = 0; i < 15 && same < 3; i++) {
      await sleep(60);
      const now = await viewport();
      same = now && v && now.w === v.w && now.h === v.h ? same + 1 : 0;
      v = now;
    }
    if (v) {
      dpr = v.dpr || 1;
      view = { w: Math.round(v.w * dpr), h: Math.round(v.h * dpr) };
      cssView = { w: v.w, h: v.h };
    }
    check();

    // Setup first (Phase 42): the eval steps at the start run before the clock, the frames and
    // the readings start, so watch can read what they create from the first reading.
    while (lead < steps.length && (steps[lead] as Step).kind === "eval") {
      const st = steps[lead] as Extract<Step, { kind: "eval" }>;
      check();
      const r = await evaluate(scoped(st.code), 2_000);
      timeline.push(
        `setup ${describeStep(st)} → ${r.error !== undefined ? `error: ${evalError(r.error)}` : evalText(r.value)}`,
      );
      lead++;
    }
    // Phase 47: the held clock runs again now, continuing from its game time, so nothing moved
    // while the model thought and setup ran on the held page.
    if (heldInfo) {
      await evaluate(RELEASE_NOW, 1_000);
      holdLines.push(releasedText(heldInfo));
    }
    tp.held = false;

    // The stepped clock (Phase 46g): installed now, without a reload; the game loop picks it up
    // at its next frame. No animation callback in time means a page not driven by
    // requestAnimationFrame, so the recording goes live instead.
    if (record && record.clock === "stepped") {
      const installed = await evaluate(INSTALL_CLOCK, 1_000);
      clockInstalled = installed.error === undefined;
      const armed =
        clockInstalled &&
        (await waitForAnimation(async () => {
          const p = await evaluate("window.__oxClock ? window.__oxClock.pending() : -1", 250);
          return typeof p.value === "number" ? p.value : -1;
        }));
      if (!armed) {
        if (clockInstalled) await evaluate("window.__oxClock && window.__oxClock.restore()", 1_000);
        clockInstalled = false;
        clockUsed = "live";
        recordNotes.push(
          installed.error !== undefined
            ? `The stepped clock couldn't be installed (${installed.error}), so this recording used the live clock.`
            : `No animation frame callback came within ${CLOCK_ARM_MS} ms (the page isn't driven by requestAnimationFrame, or it is paused), so this recording used the live clock: frame times are real and come when the page repaints.`,
        );
      }
    }
    const stepped = clockUsed === "stepped";
    // A close-up recording's point (Phase 46h): a CSS selector when one matches an element now,
    // else a JavaScript expression; read at every frame with the watches.
    if (record?.around) {
      const probe = await evaluate(selectorProbe(record.around), 250);
      pointSource = {
        kind: probe.value && typeof probe.value === "object" ? "selector" : "js",
        text: record.around,
      };
      if (record.aroundFromFrames)
        recordNotes.push(
          `frames.around was taken as record.around: each recorded frame is a close-up of ${record.size}×${record.size} page pixels`,
        );
    }

    t0 = performance.now();
    clock = stepped ? new SteppedClock() : new RealClock();
    // Timed frames, alongside the steps (the last one is taken after them). Not with a
    // recording: its frames are the recorded ones.
    const ticker = (async () => {
      if (maxFrames < 2 || record) return;
      let next = 0;
      while (running && frames.length < maxFrames - 1) {
        const wait = next - clock.now();
        if (wait > 0) await sleep(wait);
        if (!running) break;
        await snap();
        next += every;
      }
    })();
    // Watch readings on their own clock (a recording reads them at every frame instead).
    const sampler = (async () => {
      if (!watch.length || record) return;
      let next = 0;
      while (running && rows.length < MAX_READINGS) {
        const wait = next - clock.now();
        if (wait > 0) await sleep(wait);
        if (!running) break;
        await sample();
        next += watchEvery;
      }
    })();
    let endedEarly: string | null = null;

    const runSteps = async () => {
      for (const [i, s] of steps.entries()) {
        if (i < lead) continue;
        check();
        const line = timeline.push(`${secs(clock.now())} ${describeStep(s)}`) - 1;
        const note = (extra: string) => {
          timeline[line] += ` → ${extra}`;
        };
        // Where a mouse step acts; an expression is read now, in page pixels (Phase 46c).
        let at: Point = [0, 0];
        if ("at" in s) {
          let placed = "";
          if (Array.isArray(s.at)) at = s.at;
          else {
            // A CSS selector first (the element's middle), then the text as JavaScript.
            const found = await locate(s.at.expr);
            if (typeof found === "string") {
              note(`skipped: ${found}`);
              continue;
            }
            at = [Math.round(found.at[0] * dpr), Math.round(found.at[1] * dpr)];
            placed = `at ${at.join(",")}${found.label} `;
          }
          // What the point lands on (Phase 47), and with on / click_on whether it may.
          const sel = onFor(s, clickOn);
          const hit = await hitTest(at, sel);
          if (hit && sel && hit.ok === false) {
            note(`${placed}${skippedText(hit, sel)}`);
            continue;
          }
          if (hit) {
            note(`${placed}on ${hitLabel(hit)}`);
            if (s.kind === "click" && !Array.isArray(s.at) && !sel)
              landing.add(hit.name ?? "nothing");
          } else if (placed) note(placed.trim());
        }
        switch (s.kind) {
          case "eval": {
            const r = await evaluate(scoped(s.code), 2_000);
            note(r.error !== undefined ? `error: ${evalError(r.error)}` : evalText(r.value));
            break;
          }
          case "until": {
            const u = await waitUntil(
              clock,
              () => evaluate(s.expr, 250),
              Math.min(s.timeout, MAX_UNTIL),
              check,
            );
            untils++;
            if (u.met && u.first) untilsFirst++;
            if (u.met) note(untilMetNote(u.after, u.first));
            else if (u.last.error !== undefined) note(`error: ${u.last.error}`);
            else note(`TIMED OUT (last value ${fmtValue(u.last.value)})`);
            if (!u.met && s.stop) {
              endedEarly = `Step ${i + 1} (until) ${u.last.error !== undefined ? "failed" : "timed out"}, so the run stopped there; ${steps.length - i - 1} later step${steps.length - i - 1 === 1 ? "" : "s"} didn't run.`;
            }
            break;
          }
          case "down":
            await key("down", s.key);
            break;
          case "up":
            await key("up", s.key);
            break;
          case "press":
            await holdFor(
              clock,
              s.ms,
              () => key("down", s.key),
              () => key("up", s.key),
            );
            break;
          case "wait":
            await waitFor(clock, s.ms, check);
            break;
          case "move":
            await mouseEvent("mouseMoved", at);
            break;
          case "mouse_down":
            await mouseEvent("mouseMoved", at);
            buttons |= BUTTON_BITS[s.button] ?? 1;
            await mouseEvent("mousePressed", at, s.button, 1);
            break;
          case "mouse_up":
            buttons &= ~(BUTTON_BITS[s.button] ?? 1);
            await mouseEvent("mouseReleased", at, s.button, 1);
            break;
          case "click":
            await mouseEvent("mouseMoved", at);
            for (let c = 1; c <= s.count; c++) {
              if (c > 1) await clock.sleep(CLICK_GAP_MS);
              await holdFor(
                clock,
                s.ms,
                async () => {
                  buttons |= BUTTON_BITS[s.button] ?? 1;
                  await mouseEvent("mousePressed", at, s.button, c);
                },
                async () => {
                  buttons &= ~(BUTTON_BITS[s.button] ?? 1);
                  await mouseEvent("mouseReleased", at, s.button, c);
                },
              );
            }
            break;
          case "drag": {
            await mouseEvent("mouseMoved", s.from);
            buttons |= BUTTON_BITS[s.button] ?? 1;
            await mouseEvent("mousePressed", s.from, s.button, 1);
            const n = Math.max(2, Math.round(s.ms / 16));
            const start = clock.now();
            for (let i = 1; i <= n; i++) {
              const f = i / n;
              const at: Point = [
                s.from[0] + (s.to[0] - s.from[0]) * f,
                s.from[1] + (s.to[1] - s.from[1]) * f,
              ];
              await mouseEvent("mouseMoved", at);
              const due = start + s.ms * f - clock.now();
              if (due > 0) await clock.sleep(due);
            }
            buttons &= ~(BUTTON_BITS[s.button] ?? 1);
            await mouseEvent("mouseReleased", s.to, s.button, 1);
            break;
          }
          case "wheel":
            await send("Input.dispatchMouseEvent", {
              type: "mouseWheel",
              ...css(at),
              deltaX: s.dx,
              deltaY: s.dy,
              modifiers: mods,
            });
            mouse = at;
            break;
          case "type":
            for (const ch of s.text) {
              const k = charKey(ch);
              if (!k) {
                await send("Input.insertText", { text: ch });
              } else {
                await key("down", k.info, k.shift ? 8 : 0);
                await key("up", k.info, k.shift ? 8 : 0);
              }
              await clock.sleep(20);
            }
            break;
          case "frame":
            // A recording already takes every frame.
            if (!record) await snap();
            break;
        }
        if (endedEarly) break;
      }
    };

    if (record && stepped) {
      // Stepped: the recorder moves game time one frame at a time, and the steps take their
      // turn between frames.
      const sc = clock as SteppedClock;
      let stepsFailed = false;
      const runner: Promise<void> = runSteps()
        .catch((e: unknown) => {
          stepsFailed = true;
          throw e;
        })
        .finally(() => sc.finish());
      const frameMs = 1000 / record.fps;
      // The point read with a frame's values, for that frame's picture.
      let found: [number, number] | string | null = null;
      const rec = recordStepped(
        sc,
        {
          step: async (ms) => {
            const r = await evaluate(
              `window.__oxClock ? window.__oxClock.step(${ms}) : null`,
              1_000,
            );
            if (r.error !== undefined || !r.value)
              throw new Error(
                "The page's stepped clock went away during the recording (did the page reload?). Record again, or use clock “live”.",
              );
          },
          presented: async () => {
            await Promise.race([
              evaluate("window.__oxClock ? window.__oxClock.presented() : 0", 1_000),
              sleep(150),
            ]);
          },
          read: async () => {
            const r = await readFrame();
            found = r.found;
            return r.values;
          },
          shot: () => recordedShot(found, Math.round(sc.now())),
        },
        frameMs,
        record.durationMs,
        recorded,
        () => {
          check();
          if (stepsFailed) throw new Error("the steps failed");
        },
      ).catch((e: unknown) => {
        // Let the steps finish rather than wait on a clock that no longer moves.
        sc.finish();
        throw e;
      });
      const [recDone, stepsDone] = await Promise.allSettled([rec, runner]);
      // The steps' own error says more than the recorder's.
      if (stepsDone.status === "rejected") throw stepsDone.reason;
      if (recDone.status === "rejected") throw recDone.reason;
      recordCapped = recDone.value.capped;
    } else if (record && record.around) {
      // Live close-ups (Phase 46h): the screencast gives only full frames, so clipped
      // screenshots instead, at most at fps, timed by real time.
      let stepsDone = false;
      const runner = runSteps().finally(() => {
        stepsDone = true;
      });
      const paced = recordPaced(
        clock,
        1000 / record.fps,
        async (t, n) => {
          const r = await readFrame();
          const shot = await recordedShot(r.found, t);
          if (!shot) return false;
          recorded({ n, t, values: r.values, ...shot });
          return true;
        },
        () => stepsDone && clock.now() >= record.durationMs,
        check,
      );
      const [pacedDone, stepsRun] = await Promise.allSettled([paced, runner]);
      if (stepsRun.status === "rejected") throw stepsRun.reason;
      if (pacedDone.status === "rejected") throw pacedDone.reason;
      recordCapped = pacedDone.value.capped;
    } else if (record) {
      // Live: Chrome's screencast sends a frame each time the page repaints.
      const fps = record.fps;
      const epoch0 = Date.now() - clock.now();
      let lastKept: number | null = null;
      let busy = false;
      let on = true;
      let n = 0;
      const onFrame = (src: Debuggee, method: string, params?: unknown) => {
        if (src.tabId !== tabId || method !== "Page.screencastFrame") return;
        const p = (params ?? {}) as {
          data?: string;
          sessionId?: number;
          metadata?: { timestamp?: number };
        };
        send("Page.screencastFrameAck", { sessionId: p.sessionId }).catch(() => undefined);
        if (!on || busy || !p.data) return;
        const ts = Number(p.metadata?.timestamp ?? 0);
        const t = Math.max(0, Math.round(ts > 0 ? ts * 1000 - epoch0 : clock.now()));
        if (!withinCaps(n, t)) {
          recordCapped ??= `the recording stopped at ${n >= 600 ? "600 frames" : "20 s"}`;
          return;
        }
        if (!keepLiveFrame(lastKept, t, fps)) return;
        busy = true;
        lastKept = t;
        const data = p.data;
        void readAll()
          .then((values) => {
            n++;
            recorded({ n, t, data, values });
          })
          .finally(() => {
            busy = false;
          });
      };
      d.onEvent.addListener(onFrame);
      try {
        const side = record.maxSide;
        await send("Page.startScreencast", {
          format: "jpeg",
          quality: 75,
          maxWidth: side,
          maxHeight: side,
          everyNthFrame: 1,
        });
        await runSteps();
        while (clock.now() < record.durationMs) {
          check();
          await sleep(Math.min(100, record.durationMs - clock.now()));
        }
        // The frame being read now still counts.
        for (let i = 0; busy && i < 20; i++) await sleep(25);
      } finally {
        on = false;
        await send("Page.stopScreencast").catch(() => undefined);
        d.onEvent.removeListener(onFrame);
      }
    } else {
      await runSteps();
    }
    running = false;
    await ticker;
    await sampler;
    check();
    stoppedNote = endedEarly;
    // Phase 47: the call ends with the page's clock held, so nothing moves while the model
    // thinks; the next play releases it at its start. Held before the last frame and reading,
    // so they show exactly the state the next call starts from (the game's frame that was
    // already queued runs once while the clock goes in).
    if (holdMode !== false) {
      const pending = async () => {
        const p = await evaluate("window.__oxClock ? window.__oxClock.pending() : -1", 250);
        return typeof p.value === "number" ? p.value : -1;
      };
      let canHold = clockInstalled;
      if (!canHold && record?.clock === "stepped" && holdMode === "auto") {
        // The recording already found no animation frames.
        holdEnd = notHeldText(holdMode, "no-frames");
      } else if (!canHold) {
        const inst = await evaluate(INSTALL_CLOCK, 1_000);
        if (inst.error !== undefined) holdEnd = notHeldText(holdMode, "failed", inst.error);
        else {
          clockInstalled = true;
          if (holdMode === true || (await waitForAnimation(pending))) canHold = true;
          else holdEnd = notHeldText(holdMode, "no-frames");
        }
      }
      if (canHold) {
        const h = await evaluate(HOLD_NOW, 1_000);
        const t = (h.value as { t?: number } | null)?.t;
        if (h.error === undefined && typeof t === "number") {
          tp.held = true;
          clockInstalled = false; // stays installed, held
          holdEnd = heldText(t);
        } else holdEnd = notHeldText(holdMode, "failed", h.error ?? "no clock");
      }
    }
    if (maxFrames > 0 && !record) await snap();
    if (!record) await sample();
  } finally {
    running = false;
    // A stepped recording gives the page its real clock back, continuing from game time.
    if (clockInstalled)
      await evaluate("window.__oxClock && window.__oxClock.restore()", 1_000).catch(
        () => undefined,
      );
    if (record) {
      batcher.flush();
      const stats = frameStats(recordTimes);
      opts.sendFrames?.({
        recording: record.id,
        done: {
          clock: clockUsed,
          fpsAsked: record.fps,
          fps: stats.fps,
          longestGap: stats.longestGap,
          frames: batcher.sent,
          lengthMs: recordTimes.length ? recordTimes[recordTimes.length - 1] : 0,
          page: cssView,
          dpr,
          watch,
          notes: recordNotes,
          capped: recordCapped,
          around: record.around,
          size: record.size,
        },
      });
    }
    running = false;
    // Never leave a key or a button held down.
    for (const k of [...held.values()]) await key("up", k).catch(() => undefined);
    if (buttons) {
      for (const [b, bit] of Object.entries(BUTTON_BITS)) {
        if (buttons & bit) {
          buttons &= ~bit;
          await mouseEvent("mouseReleased", mouse, b, 1).catch(() => undefined);
        }
      }
    }
    d.onEvent.removeListener(onEvent);
    d.onDetach.removeListener(onDetach);
    // An emulated viewport needs the debugger, so it stays attached until the reply ends or
    // the tab navigates (Phase 47).
    tp.attached = !detached && tp.viewport !== null;
    if (detached) tp.viewport = null;
    if (!detached && !tp.attached) await d.detach(target).catch(() => undefined);
  }

  // Values from the end of the last call that changed before this one's first reading: the
  // page ran on unheld while the model thought (Phase 47).
  const firstRow = rows[0];
  const lastRow = rows[rows.length - 1];
  const valuesOf = (row: typeof firstRow) => {
    const m = new Map<string, unknown>();
    if (row)
      watch.forEach((w, i) => {
        const r = row.values[i];
        if (r && r.error === undefined) m.set(w, r.v);
      });
    return m;
  };
  const between = betweenCallsHint(tp.last, valuesOf(firstRow), startedAt, lead > 0);
  tp.last = { endedAt: Date.now(), held: tp.held, values: valuesOf(lastRow) };

  const total = performance.now() - t0;
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  const lines: string[] = [];
  lines.push(
    `Played ${steps.length} step${steps.length === 1 ? "" : "s"} on “${tab?.title ?? ""}” (${tab?.url ?? ""}) in ${secs(total)}. Viewport: ${view.w}×${view.h} screenshot pixels = ${cssView.w}×${cssView.h} page pixels × ${Math.round(dpr * 100) / 100}${tp.viewport ? ` (a playtest viewport of ${tp.viewport.width}×${tp.viewport.height} page pixels, emulated until the reply ends)` : ""} ([x, y] in steps are screenshot pixels; an expression returns page pixels, e.g. what getBoundingClientRect or a 3D projection gives).`,
  );
  lines.push(...holdLines);
  if (holdEnd) lines.push(holdEnd);
  if (between) lines.push(between);
  if (stoppedNote) lines.push(stoppedNote);
  if (record) {
    // Oxide adds the recording's id, frame rate and busiest moments after this text.
    lines.push(
      clockUsed === "stepped"
        ? `Recorded with the stepped clock: game time moved exactly ${Math.round((1000 / record.fps) * 100) / 100} ms per frame, and step times below are game time (timers and audio stay on real time).`
        : "Recorded with the live clock: frame times are real.",
      ...recordNotes,
    );
    if (recordCapped)
      lines.push(
        `Note: ${recordCapped}; the steps after that ran without frames (at most 600 frames and 20 s per recording).`,
      );
    if (record.around)
      lines.push(
        `Close-ups around “${oneLine(record.around, 80)}”: ${closeups} of ${recordTimes.length} recorded frames are ${record.size}×${record.size} page pixels at the screen's resolution${closeups < recordTimes.length ? "; the others are the full viewport (see the timeline)" : ""}.`,
      );
  }
  if (setupNote) lines.push(setupNote);
  lines.push("", "Timeline:", ...timeline.map((l) => `  ${l}`));
  const noWait = noWaitSummary(untils, untilsFirst);
  const landed = landing.summary();
  if (noWait || landed) lines.push("", ...[noWait, landed].filter((x): x is string => !!x));
  if (watch.length) {
    lines.push(
      "",
      record
        ? `Watched at every recorded frame (${rows.length} readings; watch_every_ms doesn't apply to a recording):`
        : `Watched (${rows.length} readings, every ${watchEvery} ms):`,
    );
    watch.forEach((w, i) => {
      const readings = rows.map((r) => ({ t: r.t, ...(r.values[i] ?? {}) }));
      lines.push(...summarizeWatch(i + 1, w, readings));
    });
  }
  lines.push(
    "",
    logs.length
      ? `Console during the run (${logs.length}):\n${logs.map((c) => `  ${c}`).join("\n")}`
      : "Console during the run: no errors or warnings.",
  );
  const content: Content[] = [];
  // With a recording, frames.max picks that many of the recorded frames for the sheet.
  if (record) frames.push(...spreadPick(sheetPool, maxFrames));
  const sheet = await contactSheet(frames).catch(() => null);
  const last = frames[frames.length - 1];
  if (sheet) {
    const close = frames.filter((f) => f.closeup).length;
    const closeNote = around
      ? `; close-up frames around “${oneLine(around, 80)}” (${closeSize}×${closeSize} page pixels)${close < frames.length ? `, ${frames.length - close} of them the full viewport (see the timeline)` : ""}`
      : "";
    lines.push(
      "",
      `Frames: ${frames.length}${maxFrames > 1 ? ` (about every ${every} ms, the last at the end)` : ""}${closeNote}. The first picture is a contact sheet, each frame labelled with its number and time; the second is the last frame larger.`,
    );
  } else if (record) {
    // The recording's own line (from Oxide) says how to see its frames.
  } else if (maxFrames === 0) {
    lines.push(
      "",
      "Frames: none (frames.max 0, or a run of only eval steps). Ask for frames when you need to see the page.",
    );
  } else {
    lines.push("", "No frames could be taken.");
  }
  lines.push(
    "",
    "Only what this run's numbers or frames show counts as verified; list everything else under Not tested.",
  );
  content.push({ type: "text", text: lines.join("\n") });
  if (sheet) content.push({ type: "image", data: sheet, mimeType: "image/jpeg" });
  if (last) {
    const big = await scaled(last.data, FINAL_WIDTH).catch(() => null);
    if (big) content.push({ type: "image", data: big, mimeType: "image/jpeg" });
  }
  return { content };
}
