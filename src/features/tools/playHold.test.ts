// play.ts uses the extension's hand-typed `chrome` API, which the app's tsconfig doesn't include.
// eslint-disable-next-line @typescript-eslint/triple-slash-reference
/// <reference path="../../../extension/src/chrome.d.ts" />
// Playtests that stay honest (Phase 47, extension 0.1.16): the page's clock held between calls,
// clicks that say where they land (on / click_on), untils that waited for nothing, the 60 s
// cap, and a playtest viewport. The pure parts are tested directly; `play()` runs against a
// small fake of Chrome's debugger and a fake page.
import { afterEach, describe, expect, it } from "vitest";
import {
  type ClockWindow,
  type PageClock,
  RealClock,
  installClock,
  waitUntil,
} from "../../../extension/src/record";
import { betweenCallsHint, parseHold } from "../../../extension/src/hold";
import {
  type HitDocument,
  type HitElement,
  LandingTally,
  hitAt,
  hitLabel,
} from "../../../extension/src/hit";
import {
  MAX_MS,
  MAX_RECORD_MS,
  type Step,
  noWaitSummary,
  onFor,
  parseSteps,
  parseViewport,
  play,
  releaseTab,
  tooLongMessage,
} from "../../../extension/src/play";

/** A window with a clock moved by hand (as in recordClock.test.ts). */
function fakeWindow() {
  const time = { now: 1_000 };
  let realRaf: ((t: number) => void)[] = [];
  const intervals: (() => void)[] = [];
  const win: ClockWindow = {
    performance: { now: () => time.now },
    Date: { now: () => 1_700_000_000_000 + time.now },
    requestAnimationFrame: (cb: (t: number) => void) => {
      realRaf.push(cb);
      return realRaf.length;
    },
    cancelAnimationFrame: () => undefined,
    setInterval: (cb: () => void) => {
      intervals.push(cb);
      return intervals.length;
    },
    clearInterval: () => undefined,
    setTimeout: () => 0,
  };
  const fireRealFrame = () => {
    const due = realRaf;
    realRaf = [];
    for (const cb of due) cb(time.now);
  };
  const tick = () => {
    for (const t of intervals) t();
  };
  return { win, time, fireRealFrame, tick };
}
const clockOf = (win: ClockWindow): PageClock => win.__oxClock as PageClock;

describe("the held clock in the page", () => {
  it("stops time where it is, keeps callbacks waiting, and continues from there when released", () => {
    const { win, time, fireRealFrame, tick } = fakeWindow();
    installClock(win);
    const seen: number[] = [];
    const loop = (t: number) => {
      seen.push(t);
      win.requestAnimationFrame(loop);
    };
    win.requestAnimationFrame(loop);
    time.now = 1_500;
    expect(clockOf(win).hold(600_000)).toEqual({ t: 1_500 });
    // The model thinks for 40 s: nothing moves, the loop's callback waits.
    time.now = 41_500;
    tick();
    expect(win.performance.now()).toBe(1_500);
    expect(win.Date.now()).toBe(1_700_000_000_000 + 1_500);
    fireRealFrame();
    expect(seen).toEqual([]);
    expect(clockOf(win).heldInfo()).toEqual({ t: 1_500, ms: 40_000 });
    // The 3 s watchdog of a recording doesn't apply to a hold.
    expect(win.__oxClock).toBeDefined();
    // Released: time goes on from the held moment, no jump.
    expect(clockOf(win).restore()).toEqual({ t: 1_500 });
    expect(win.performance.now()).toBe(1_500);
    time.now = 41_516;
    fireRealFrame();
    expect(seen).toEqual([1_516]);
  });

  it("lets itself go after its safety limit", () => {
    const { win, time, tick } = fakeWindow();
    installClock(win);
    clockOf(win).hold(600_000);
    time.now += 599_000;
    tick();
    expect(win.__oxClock).toBeDefined();
    time.now += 2_000;
    tick();
    expect(win.__oxClock).toBeUndefined();
  });

  it("isn't held any more once a recording steps it", () => {
    const { win } = fakeWindow();
    installClock(win);
    clockOf(win).hold(600_000);
    clockOf(win).step(33);
    expect(clockOf(win).heldInfo()).toBeNull();
  });

  it("reads hold as auto, true or false", () => {
    expect(parseHold(undefined)).toBe("auto");
    expect(parseHold("auto")).toBe("auto");
    expect(parseHold(true)).toBe(true);
    expect(parseHold("false")).toBe(false);
    expect(() => parseHold("sometimes")).toThrow(/"auto", true or false/);
  });

  it("names a value that changed between unheld calls, and nothing after a hold", () => {
    const prev = {
      endedAt: 10_000,
      held: false,
      values: new Map<string, unknown>([["hero.life", 100]]),
    };
    const first = new Map<string, unknown>([["hero.life", 40]]);
    const hint = betweenCallsHint(prev, first, 24_000, false);
    expect(hint).toContain(
      "“hero.life” changed between your calls (100 → 40 in 14.00s of real time)",
    );
    expect(hint).toContain("Use hold, or do the whole sequence in one call.");
    expect(betweenCallsHint({ ...prev, held: true }, first, 24_000, false)).toBeNull();
    // A different expression, or the same value (float noise included), says nothing.
    expect(betweenCallsHint(prev, new Map([["hero.x", 3]]), 24_000, false)).toBeNull();
    expect(betweenCallsHint(prev, new Map([["hero.life", 100.0000001]]), 24_000, false)).toBeNull();
    expect(betweenCallsHint(prev, first, 24_000, true)).toContain(
      "unless your setup evals changed it",
    );
  });
});

// ---- A fake document for hit tests ----------------------------------------------------------

interface FakeEl extends HitElement {
  pointerEvents?: string;
  selectors?: string[];
}
function el(
  tagName: string,
  opts: { id?: string; cls?: string[]; parent?: FakeEl | null; pe?: string; sel?: string[] } = {},
): FakeEl {
  const e: FakeEl = {
    tagName: tagName.toUpperCase(),
    id: opts.id ?? "",
    classList: opts.cls ?? [],
    parentElement: opts.parent ?? null,
    pointerEvents: opts.pe,
    selectors: opts.sel ?? [],
  };
  e.closest = (sel: string) => {
    if (sel.startsWith("!")) throw new Error("bad selector");
    for (let p: FakeEl | null = e; p; p = p.parentElement as FakeEl | null) {
      const own = [p.id ? `#${p.id}` : "", p.tagName.toLowerCase(), ...(p.selectors ?? [])];
      if (own.includes(sel)) return p;
    }
    return null;
  };
  return e;
}

/** A page: a canvas filling the window, a HUD bar at the bottom with an orb, a glow layer. */
function hudPage() {
  const body = el("body");
  const canvas = el("canvas", { id: "game-canvas", parent: body });
  const bar = el("div", { id: "bottom-bar", parent: body });
  const orb = el("div", { id: "life-orb", parent: bar });
  const frame = el("div", { id: "orb-frame", parent: orb });
  const slot = el("div", { cls: ["slot"], parent: bar });
  const glow = el("div", { cls: ["glow"], parent: body, pe: "none" });
  const doc: HitDocument = {
    elementsFromPoint: (x, y) => {
      if (y < 400) return [glow, canvas, body];
      if (x < 100) return [glow, frame, orb, bar, body];
      if (x < 200) return [slot, bar, body];
      return [];
    },
    defaultView: {
      getComputedStyle: (e) => ({ pointerEvents: (e as FakeEl).pointerEvents ?? "auto" }),
    },
  };
  return doc;
}

describe("clicks that say where they land", () => {
  it("names the element by id, by class with an ancestor, and passes through pointer-events: none", () => {
    const doc = hudPage();
    expect(hitLabel(hitAt(doc, 500, 100, null))).toBe("#game-canvas");
    expect(hitLabel(hitAt(doc, 50, 500, null))).toBe("#orb-frame (inside #life-orb)");
    expect(hitLabel(hitAt(doc, 150, 500, null))).toBe("div.slot in #bottom-bar");
    expect(hitLabel(hitAt(doc, 900, 900, null))).toBe("nothing (outside the page)");
  });

  it("checks on: the element itself or inside it, a bad selector, and nothing at the point", () => {
    const doc = hudPage();
    expect(hitAt(doc, 500, 100, "#game-canvas").ok).toBe(true);
    expect(hitAt(doc, 50, 500, "#game-canvas").ok).toBe(false);
    expect(hitAt(doc, 50, 500, "#bottom-bar").ok).toBe(true);
    expect(hitAt(doc, 50, 500, "!x").error).toMatch(/isn't a CSS selector/);
    expect(hitAt(doc, 900, 900, "#game-canvas").ok).toBe(false);
  });

  it("applies click_on to clicks but not to hover moves; a step's own on applies to both", () => {
    const [click, move, ownMove] = parseSteps([
      { click: [1, 1] },
      { move: [1, 1] },
      { move: [1, 1], on: "#inventory" },
    ]) as [Step, Step, Step];
    expect(onFor(click, "#game-canvas")).toBe("#game-canvas");
    expect(onFor(move, "#game-canvas")).toBeNull();
    expect(onFor(ownMove, "#game-canvas")).toBe("#inventory");
  });

  it("sums up clicks that landed elsewhere than the first one", () => {
    const t = new LandingTally();
    t.add("#game-canvas");
    t.add("#game-canvas");
    expect(t.summary()).toBeNull();
    t.add("#orb-frame");
    t.add("#orb-frame");
    t.add("div.slot");
    expect(t.summary()).toBe(
      "3 clicks landed on something other than #game-canvas (#orb-frame ×2, div.slot ×1): set click_on to skip those.",
    );
  });
});

describe("until that waited for nothing, the caps, the viewport", () => {
  it("says when an until was true at its first check", async () => {
    const clock = new RealClock();
    const at0 = await waitUntil(clock, async () => ({ value: true }), 500);
    expect(at0).toMatchObject({ met: true, first: true });
    let n = 0;
    const later = await waitUntil(clock, async () => ({ value: ++n >= 3 }), 2_000, undefined, 1);
    expect(later).toMatchObject({ met: true, first: false });
    expect(noWaitSummary(2, 2)).toMatch(/^No until in this run waited \(all 2 were/);
    expect(noWaitSummary(2, 1)).toBeNull();
    expect(noWaitSummary(0, 0)).toBeNull();
  });

  it("allows 60 s without a recording and 20 s with one, naming both", async () => {
    expect(MAX_MS).toBe(60_000);
    expect(MAX_RECORD_MS).toBe(20_000);
    expect(tooLongMessage(70_000, false)).toMatch(/at most 60 s, or 20 s with a recording/);
    const waits = (n: number) => Array.from({ length: n }, () => ({ wait: 10_000 }));
    const opts = { stopped: () => false, sendFrames: () => undefined };
    await expect(play(1, { steps: waits(7) }, opts)).rejects.toThrow(/at most 60 s/);
    await expect(play(1, { steps: waits(3), record: { id: "rec-1" } }, opts)).rejects.toThrow(
      /at most 60 s, or 20 s with a recording/,
    );
    // 50 s without a recording is allowed: it gets past the cap (and fails later on, with no Chrome).
    await expect(play(1, { steps: waits(5) }, opts)).rejects.not.toThrow(/at most 60 s/);
  });

  it("reads a playtest viewport", () => {
    expect(parseViewport({ width: 1280, height: 800 })).toEqual({ width: 1280, height: 800 });
    expect(parseViewport(undefined)).toBeNull();
    expect(() => parseViewport({ width: 100, height: 800 })).toThrow(/320–3840 wide/);
  });
});

// ---- play() against a fake Chrome -----------------------------------------------------------

interface FakePage {
  /** Game time of the page's clock, ms. */
  t: number;
  /** The page draws with requestAnimationFrame. */
  frames: boolean;
  installed: boolean;
  held: { t: number; since: number } | null;
  vars: Record<string, unknown>;
  /** Real time, ms (moved by hand). */
  real: number;
  viewport: { w: number; h: number };
  doc: HitDocument;
}

function fakeChrome(page: FakePage) {
  const log: string[] = [];
  const mouse: string[] = [];
  let attached = false;
  const evaluate = (expression: string): unknown => {
    if (expression.includes("innerWidth")) return { dpr: 1, ...page.viewport };
    if (expression.includes("heldInfo()") && expression.includes("restore()")) {
      log.push("release");
      page.held = null;
      return { t: page.t };
    }
    if (expression.includes("heldInfo()"))
      return page.held ? { t: page.held.t, ms: page.real - page.held.since } : null;
    if (expression.includes("__oxTime")) {
      log.push("install");
      page.installed = true;
      return { ok: true };
    }
    if (expression.includes(".pending()")) return page.installed && page.frames ? 1 : 0;
    if (expression.includes(".hold(")) {
      log.push("hold");
      page.held = { t: page.t, since: page.real };
      return { t: page.t };
    }
    if (expression.includes("restore()")) {
      log.push("restore");
      page.installed = false;
      return { t: page.t };
    }
    if (expression.includes("elementsFromPoint"))
      return new Function("document", `return ${expression}`)(page.doc);
    if (expression.includes("querySelector")) return "none";
    if (expression.startsWith("{\n")) {
      log.push(`eval ${expression.trim()}`);
      return new Function("v", `with (v) { return (${expression.slice(1, -1).trim()}); }`)(
        page.vars,
      );
    }
    return new Function("v", `with (v) { return (${expression}); }`)(page.vars);
  };
  const debuggerApi = {
    attach: async () => {
      log.push("attach");
      attached = true;
    },
    detach: async () => {
      log.push("detach");
      attached = false;
    },
    sendCommand: async (_t: unknown, method: string, params?: Record<string, unknown>) => {
      if (method === "Runtime.evaluate") {
        try {
          return { result: { value: evaluate(String(params?.expression ?? "")) } };
        } catch (e) {
          return { exceptionDetails: { text: String(e) } };
        }
      }
      if (method === "Input.dispatchMouseEvent") {
        if (params?.type === "mousePressed") mouse.push(`${params.x},${params.y}`);
        return {};
      }
      if (method.startsWith("Emulation.")) {
        log.push(`${method}${params?.width ? ` ${params.width}×${params.height}` : ""}`);
        if (method === "Emulation.setDeviceMetricsOverride")
          page.viewport = { w: Number(params?.width), h: Number(params?.height) };
        return {};
      }
      return {};
    },
    onEvent: { addListener: () => undefined, removeListener: () => undefined },
    onDetach: { addListener: () => undefined, removeListener: () => undefined },
  };
  (globalThis as unknown as { chrome: unknown }).chrome = {
    debugger: debuggerApi,
    tabs: { get: async () => ({ title: "Game", url: "http://127.0.0.1:5173/" }) },
    scripting: {
      executeScript: async () => {
        log.push("release (script)");
        page.held = null;
        return [];
      },
    },
  };
  return { log, mouse, isAttached: () => attached };
}

function page(over: Partial<FakePage> = {}): FakePage {
  return {
    t: 5_000,
    frames: true,
    installed: false,
    held: null,
    vars: { hero: { x: 1, life: 100 }, ready: true },
    real: 0,
    viewport: { w: 1280, h: 529 },
    doc: hudPage(),
    ...over,
  };
}

const opts = { stopped: () => false };
const text = (r: { content: { type: string; text?: string }[] }) =>
  r.content.map((c) => c.text ?? "").join("\n");

describe("play() keeps the clock held between calls", () => {
  afterEach(async () => {
    await releaseTab(7);
    await releaseTab(8);
  });

  it("ends held, then releases after the next call's setup, saying how long it lasted", async () => {
    const p = page();
    const fake = fakeChrome(p);
    const first = text(await play(7, { steps: [{ wait: 10 }], frames: { max: 0 } }, opts));
    expect(first).toContain(
      "The page's clock is held at game time 5.00s until your next chrome__play",
    );
    expect(p.held).not.toBeNull();
    // The model thinks for 32 s.
    p.real += 32_000;
    fake.log.length = 0;
    const second = text(
      await play(
        7,
        { steps: [{ eval: "hero.x" }, { wait: 10 }], frames: { max: 0 }, hold: false },
        opts,
      ),
    );
    expect(second).toContain(
      "The page's clock was held for 32.00s of real time since your last chrome__play",
    );
    // Setup ran while still held; the release came right after it.
    const setup = fake.log.indexOf("eval {\nhero.x\n}");
    expect(setup).toBeGreaterThanOrEqual(0);
    expect(setup).toBeLessThan(fake.log.indexOf("release"));
    expect(second).not.toContain("is held at game time");
  });

  it("doesn't hold with hold: false, nor with auto on a page that draws no animation frames", async () => {
    const p = page({ frames: false });
    const fake = fakeChrome(p);
    const off = text(
      await play(7, { steps: [{ wait: 10 }], frames: { max: 0 }, hold: false }, opts),
    );
    expect(off).not.toContain("held");
    expect(fake.log).not.toContain("install");
    const auto = text(await play(7, { steps: [{ wait: 10 }], frames: { max: 0 } }, opts));
    expect(auto).toContain('hold "auto": the page drew no animation frames');
    expect(fake.log).toContain("restore");
    expect(p.held).toBeNull();
    // hold: true holds it anyway.
    const forced = text(
      await play(7, { steps: [{ wait: 10 }], frames: { max: 0 }, hold: true }, opts),
    );
    expect(forced).toContain("is held at game time");
  });

  it("releases on releaseTab (the reply ended, navigate, the link dropped)", async () => {
    const p = page();
    const fake = fakeChrome(p);
    await play(7, { steps: [{ wait: 10 }], frames: { max: 0 } }, opts);
    expect(p.held).not.toBeNull();
    await releaseTab(7);
    expect(fake.log).toContain("release (script)");
    expect(p.held).toBeNull();
  });

  it("says when a watched value changed between unheld calls", async () => {
    const p = page();
    fakeChrome(p);
    const args = { steps: [{ wait: 10 }], frames: { max: 0 }, watch: ["hero.life"], hold: false };
    await play(7, args, opts);
    (p.vars.hero as { life: number }).life = 40;
    p.real += 9_000;
    const second = text(await play(7, args, opts));
    expect(second).toMatch(/“hero.life” changed between your calls \(100 → 40 in/);
  });
});

describe("play() names where mouse steps land", () => {
  afterEach(async () => {
    await releaseTab(8);
  });

  it("skips a click that isn't on click_on, lets one on it through, and never skips hover moves", async () => {
    const p = page();
    const fake = fakeChrome(p);
    const r = text(
      await play(
        8,
        {
          steps: [{ click: [50, 500] }, { click: [500, 100] }, { move: [50, 500] }],
          click_on: "#game-canvas",
          frames: { max: 0 },
          hold: false,
        },
        opts,
      ),
    );
    expect(r).toContain(
      "click at 50,500 → skipped: the point is on #orb-frame (inside #life-orb), not #game-canvas",
    );
    expect(r).toContain("click at 500,100 → on #game-canvas");
    expect(r).toContain("move to 50,500 → on #orb-frame (inside #life-orb)");
    expect(fake.mouse).toEqual(["500,100"]);
  });

  it("without click_on, names each landing and sums up clicks that missed the first one's element", async () => {
    const p = page({ vars: { floor: () => [500, 100], orb: () => [50, 500], hero: { x: 1 } } });
    fakeChrome(p);
    const r = text(
      await play(
        8,
        {
          steps: [{ click: "floor()" }, { click: "orb()" }, { click: "orb()" }],
          frames: { max: 0 },
          hold: false,
        },
        opts,
      ),
    );
    expect(r).toContain("click at “orb()” → at 50,500 on #orb-frame (inside #life-orb)");
    expect(r).toContain(
      "2 clicks landed on something other than #game-canvas (#orb-frame ×2): set click_on to skip those.",
    );
  });

  it("says an until that was true from the start waited for nothing", async () => {
    fakeChrome(page());
    const r = text(
      await play(8, { steps: [{ until: "ready" }], frames: { max: 0 }, hold: false }, opts),
    );
    expect(r).toContain(
      "until ready (up to 2000 ms) → already true when the step began (it waited for nothing)",
    );
    expect(r).toContain("No until in this run waited");
  });
});

describe("play() emulates a playtest viewport", () => {
  it("applies it for the tab, reports it, keeps it across calls and ends it on release", async () => {
    const p = page();
    const fake = fakeChrome(p);
    const first = text(
      await play(
        8,
        {
          steps: [{ wait: 10 }],
          frames: { max: 0 },
          hold: false,
          viewport: { width: 1280, height: 800 },
        },
        opts,
      ),
    );
    expect(fake.log).toContain("Emulation.setDeviceMetricsOverride 1280×800");
    expect(first).toContain(
      "= 1280×800 page pixels × 1 (a playtest viewport of 1280×800 page pixels, emulated until the reply ends)",
    );
    // Still attached for the next call, which keeps the viewport without asking again.
    expect(fake.isAttached()).toBe(true);
    const second = text(
      await play(8, { steps: [{ wait: 10 }], frames: { max: 0 }, hold: false }, opts),
    );
    expect(second).toContain("1280×800 page pixels");
    expect(fake.log.filter((l) => l === "attach")).toHaveLength(1);
    await releaseTab(8);
    expect(fake.log).toContain("Emulation.clearDeviceMetricsOverride");
    expect(fake.isAttached()).toBe(false);
  });
});
