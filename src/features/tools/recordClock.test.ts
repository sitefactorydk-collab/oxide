// Playtest recordings (extension/src/record.ts, Phase 46g): the stepped clock in the page, game
// time for steps, one reading of the watches per frame, the caps, and frames sent in batches.
import { describe, expect, it } from "vitest";
import {
  BATCH_FRAMES,
  FrameBatcher,
  RECORD_MAX_FRAMES,
  RealClock,
  type ClockWindow,
  type PageClock,
  type RecordedFrame,
  SteppedClock,
  captureScale,
  compactReading,
  frameBatch,
  frameStats,
  holdFor,
  installClock,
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
} from "../../../extension/src/record";

/** A window with a clock we move by hand, and real animation frames we fire by hand. */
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
  return { win, time, fireRealFrame, intervals };
}

/** The installed clock (it is there until restored). */
const clockOf = (win: ClockWindow): PageClock => win.__oxClock as PageClock;

describe("the stepped clock in the page", () => {
  it("advances exactly the frame time and runs the queued callbacks with it", () => {
    const { win, time } = fakeWindow();
    installClock(win);
    // A game loop: draws at every frame and asks for the next.
    const seen: number[] = [];
    const loop = (t: number) => {
      seen.push(t);
      win.requestAnimationFrame(loop);
    };
    win.requestAnimationFrame(loop);
    expect(clockOf(win).pending()).toBe(1);
    // Until the first step, time runs as before.
    time.now = 1_200;
    expect(win.performance.now()).toBe(1_200);
    const a = clockOf(win).step(50);
    expect(a).toEqual({ t: 1_250, ran: 1 });
    // Real time goes on; game time doesn't.
    time.now = 5_000;
    expect(win.performance.now()).toBe(1_250);
    expect(win.Date.now()).toBe(1_700_000_000_000 + 1_250);
    clockOf(win).step(50);
    clockOf(win).step(50);
    expect(seen).toEqual([1_250, 1_300, 1_350]);
    // The loop's next request waits for the next step.
    expect(clockOf(win).pending()).toBe(1);
  });

  it("gives the real clock back, continuing from game time", () => {
    const { win, time, fireRealFrame } = fakeWindow();
    installClock(win);
    const seen: number[] = [];
    const loop = (t: number) => {
      seen.push(t);
      win.requestAnimationFrame(loop);
    };
    win.requestAnimationFrame(loop);
    clockOf(win).step(100); // game 1_100
    clockOf(win).step(100); // game 1_200
    time.now = 9_000; // real time ran ahead while frames were taken
    expect(clockOf(win).restore()).toEqual({ t: 1_200 });
    expect(win.__oxClock).toBeUndefined();
    // No jump: time goes on from 1_200.
    expect(win.performance.now()).toBe(1_200);
    time.now = 9_016;
    expect(win.performance.now()).toBe(1_216);
    expect(win.Date.now()).toBe(1_700_000_000_000 + 1_216);
    // The callback that was waiting runs at the next real frame, on the same timeline.
    fireRealFrame();
    expect(seen).toEqual([1_100, 1_200, 1_216]);
    // A second recording later starts from there.
    installClock(win);
    clockOf(win).step(50);
    expect(win.performance.now()).toBe(1_266);
  });

  it("cancels a queued callback and restores itself when nothing steps it", () => {
    const { win, time, intervals } = fakeWindow();
    installClock(win);
    const id = win.requestAnimationFrame(() => undefined);
    win.cancelAnimationFrame(id);
    expect(clockOf(win).pending()).toBe(0);
    clockOf(win).step(10);
    time.now += 4_000;
    for (const tick of intervals) tick();
    expect(win.__oxClock).toBeUndefined();
  });

  it("goes live when no animation callback comes in time", async () => {
    let t = 0;
    const now = () => t;
    const sleep = async (ms: number) => {
      t += ms;
    };
    expect(await waitForAnimation(async () => 0, 500, now, sleep)).toBe(false);
    expect(t).toBeGreaterThanOrEqual(500);
    t = 0;
    let calls = 0;
    expect(await waitForAnimation(async () => (++calls > 3 ? 1 : 0), 500, now, sleep)).toBe(true);
    expect(t).toBe(150);
  });
});

/** A page for the recorder: a box moving 10 px per animation frame, watched. */
function fakePage(clockOwner: { t: number }) {
  let x = 0;
  const reads: number[] = [];
  return {
    reads,
    page: {
      step: async (ms: number) => {
        clockOwner.t += ms;
        x += 10;
      },
      presented: async () => undefined,
      read: async () => {
        reads.push(clockOwner.t);
        return [{ v: x }];
      },
      shot: async () => `jpeg@${clockOwner.t}`,
    },
  };
}

describe("stepped recordings", () => {
  it("takes a frame each 1000/fps ms of game time, with that frame's values", async () => {
    const clock = new SteppedClock();
    const owner = { t: 0 };
    const { page, reads } = fakePage(owner);
    const frames: RecordedFrame[] = [];
    // The steps: wait 1 s of game time.
    const steps = waitFor(clock, 1_000).finally(() => clock.finish());
    const r = await recordStepped(clock, page, 1000 / 30, 0, (f) => frames.push(f));
    await steps;
    expect(r.capped).toBeNull();
    // A frame at 0 and one per 33.3 ms up to 1 s.
    expect(frames.length).toBe(31);
    expect(frames.slice(0, 4).map((f) => f.t)).toEqual([0, 33, 67, 100]);
    expect(frames[30]?.t).toBe(1000);
    // The watched x matches what the page drew at that frame, read once per frame.
    expect(frames.map((f) => f.values[0]?.v)).toEqual(frames.map((_, i) => i * 10));
    expect(reads.length).toBe(frames.length);
    // The picture is taken at the frame's own moment too.
    expect(frames[0]?.data).toBe("jpeg@0");
    expect(frames[3]?.data).toBe(`jpeg@${3 * (1000 / 30)}`);
    expect(frames.map((f) => f.n)).toEqual(frames.map((_, i) => i + 1));
  });

  it("counts key holds, waits and until in game time", async () => {
    const clock = new SteppedClock();
    const owner = { t: 0 };
    const { page } = fakePage(owner);
    const log: string[] = [];
    const steps = (async () => {
      log.push(`${clock.now()} down`);
      await holdFor(
        clock,
        2_000,
        async () => undefined,
        async () => {
          log.push(`${clock.now()} up`);
        },
      );
      // until the box (10 px per 50 ms frame) passes 500 px: frame 51 at 2.55 s.
      const u = await waitUntil(clock, async () => ({ value: owner.t >= 2_550 }), 5_000);
      log.push(`${clock.now()} until met=${u.met} after ${u.after}`);
      const late = await waitUntil(clock, async () => ({ value: false }), 200);
      log.push(`${clock.now()} until met=${late.met}`);
    })().finally(() => clock.finish());
    await recordStepped(clock, page, 50, 0, () => undefined);
    await steps;
    expect(log).toEqual([
      "0 down",
      "2000 up",
      "2550 until met=true after 550",
      "2750 until met=false",
    ]);
  });

  it("keeps going to duration_ms after the steps, and stops at the caps", async () => {
    const clock = new SteppedClock();
    const { page } = fakePage({ t: 0 });
    clock.finish();
    const frames: number[] = [];
    const r = await recordStepped(clock, page, 100, 500, (f) => frames.push(f.t));
    expect(frames).toEqual([0, 100, 200, 300, 400, 500]);
    expect(r.capped).toBeNull();

    const c2 = new SteppedClock();
    c2.finish();
    let n = 0;
    const r2 = await recordStepped(c2, fakePage({ t: 0 }).page, 1000 / 60, 20_000, () => n++);
    expect(n).toBe(RECORD_MAX_FRAMES);
    expect(r2.capped).toContain("600 frames");

    const c3 = new SteppedClock();
    c3.finish();
    const times: number[] = [];
    const r3 = await recordStepped(c3, fakePage({ t: 0 }).page, 100, 25_000, (f) =>
      times.push(f.t),
    );
    expect(times[times.length - 1]).toBe(20_000);
    expect(r3.capped).toContain("20 s");
    expect(withinCaps(599, 20_000)).toBe(true);
    expect(withinCaps(600, 10)).toBe(false);
    expect(withinCaps(10, 20_001)).toBe(false);
  });

  it("real time for runs without a stepped recording", async () => {
    let t = 100;
    const c = new RealClock(
      () => t,
      async (ms) => {
        t += ms;
      },
    );
    await c.sleep(40);
    expect(c.now()).toBe(40);
  });
});

describe("recording options and frames", () => {
  it("reads record with its defaults and limits", () => {
    expect(parseRecord(undefined)).toBeNull();
    const plain = { around: null, size: 320, aroundFromFrames: false };
    expect(parseRecord({ id: "r1" })).toEqual({
      id: "r1",
      fps: 20,
      clock: "stepped",
      maxSide: 1280,
      durationMs: 0,
      ...plain,
    });
    expect(
      parseRecord({ id: "r1", fps: 500, clock: "live", max_side: 100, duration_ms: 99_000 }),
    ).toEqual({ id: "r1", fps: 60, clock: "live", maxSide: 480, durationMs: 20_000, ...plain });
    expect(() => parseRecord({ fps: 20 })).toThrow(/Update Oxide/);
    expect(() => parseRecord({ id: "r1", clock: "fast" })).toThrow(/stepped/);
    expect(captureScale({ w: 1600, h: 900 }, 2, 1280)).toBeCloseTo(0.4);
    expect(captureScale({ w: 800, h: 600 }, 1, 1280)).toBe(1);
  });

  it("sends frames in batches and counts them", () => {
    const sent: number[][] = [];
    const b = new FrameBatcher((fs) => sent.push(fs.map((f) => f.n)));
    for (let n = 1; n <= 12; n++) b.push({ n, t: n * 50, data: "x", values: [] });
    expect(sent).toEqual([
      [1, 2, 3, 4, 5],
      [6, 7, 8, 9, 10],
    ]);
    b.flush();
    expect(sent[2]).toEqual([11, 12]);
    expect(b.sent).toBe(12);
    expect(BATCH_FRAMES).toBe(5);
  });

  it("keeps live frames at the asked rate and reports the real one", () => {
    expect(keepLiveFrame(null, 0, 20)).toBe(true);
    expect(keepLiveFrame(0, 16, 20)).toBe(false);
    expect(keepLiveFrame(0, 48, 20)).toBe(true);
    expect(frameStats([0, 50, 100, 400])).toEqual({ fps: 7.5, longestGap: 300 });
    expect(frameStats([5])).toEqual({ fps: 0, longestGap: 0 });
    expect(spreadPick([1, 2, 3, 4, 5, 6, 7, 8, 9], 3)).toEqual([1, 5, 9]);
    expect(spreadPick([1, 2], 4)).toEqual([1, 2]);
  });

  it("reads every watched value in one go and cuts long ones", () => {
    const expr = readAllExpression(["a.x", "missing.y", "'s'"]);
    const a = { x: 3 };
    // The page code, run here against local names.
    const out = new Function("a", `return ${expr};`)(a) as { v?: unknown; error?: string }[];
    expect(out[0]).toEqual({ v: 3 });
    expect(out[1]?.error).toMatch(/missing/);
    expect(out[2]).toEqual({ v: "s" });
    expect(compactReading({ v: "x".repeat(5_000) }).v).toHaveLength(2_000);
    expect(compactReading({ error: "boom" })).toEqual({ error: "boom" });
    expect(compactReading({})).toEqual({});
  });
});

describe("close-up recordings (Phase 46h)", () => {
  it("reads record.around and size, and takes frames.around beside a recording as it", () => {
    const r = parseRecord({ id: "r1", around: " game.debug.screen(1, 2) ", size: 5_000 });
    expect(r?.around).toBe("game.debug.screen(1, 2)");
    expect(r?.size).toBe(1200);
    expect(r?.aroundFromFrames).toBe(false);
    const f = parseRecord({ id: "r1" }, { around: "#hero", size: 160 });
    expect(f).toMatchObject({ around: "#hero", size: 160, aroundFromFrames: true });
    // record's own around and size win over frames'.
    const both = parseRecord({ id: "r1", around: "#a", size: 200 }, { around: "#b", size: 90 });
    expect(both).toMatchObject({ around: "#a", size: 200, aroundFromFrames: false });
    expect(() => parseRecord({ id: "r1", around: 5 })).toThrow(/record.around needs/);
    expect(() => parseRecord({ id: "r1" }, { around: "" })).toThrow(/frames.around/);
  });

  it("clips each frame around its point at the device's scale, not shrunk by max_side", () => {
    const view = { w: 1280, h: 720 };
    const seen = new Set<string>();
    // 1.5× screen, max_side 960: a full frame would be shrunk (960 / 1920 = 0.5)...
    expect(recordShot("x", { size: 320, maxSide: 960 }, 1.5, view, new Set()).clip.scale).toBe(0.5);
    // ...but a close-up keeps the screen's resolution: 320 page px = 480 device px < 960.
    const a = recordShot([640, 360], { size: 320, maxSide: 960 }, 1.5, view, seen);
    expect(a.clip).toEqual({ x: 480, y: 200, width: 320, height: 320, scale: 1 });
    expect(a.at).toEqual([640, 360]);
    expect(a.rect).toEqual({ x: 480, y: 200, width: 320, height: 320 });
    expect(a.note).toBeUndefined();
    // Worked out per frame: the next point moves the clip (kept inside the viewport).
    const b = recordShot([1270, 10], { size: 320, maxSide: 960 }, 1.5, view, seen);
    expect(b.clip).toMatchObject({ x: 960, y: 0 });
    // max_side only caps a side larger than itself: 1200 page px × 2 = 2400 > 1920.
    const big = recordShot(
      [640, 360],
      { size: 1200, maxSide: 1920 },
      2,
      { w: 1600, h: 1400 },
      seen,
    );
    expect(big.clip.scale).toBeCloseTo(0.8);
  });

  it("gives a frame whose point can't be found as the full viewport, with the reason once", () => {
    const view = { w: 800, h: 600 };
    const seen = new Set<string>();
    const why = readPoint({ error: "game is not defined" }, view);
    expect(why).toBe("the point failed: game is not defined");
    const first = recordShot(why, { size: 320, maxSide: 1280 }, 1, view, seen);
    expect(first.clip).toEqual({ x: 0, y: 0, width: 800, height: 600, scale: 1 });
    expect(first.note).toMatch(/full viewport instead of a close-up: the point failed/);
    expect(first.at).toBeUndefined();
    expect(recordShot(why, { size: 320, maxSide: 1280 }, 1, view, seen).note).toBeUndefined();
    const off = readPoint({ v: [900, 10] }, view);
    expect(recordShot(off, { size: 320, maxSide: 1280 }, 1, view, seen).note).toMatch(/outside/);
    expect(readPoint({ v: { x: 5, y: 6 } }, view)).toEqual([5, 6]);
  });

  it("reads the point in the same task as the watches", () => {
    const expr = readAllExpression(["a.x"], { kind: "js", text: "a.at()" });
    const a = { x: 3, at: () => [10, 20] };
    const out = new Function("a", `return ${expr};`)(a) as { v?: unknown }[];
    expect(out).toEqual([{ v: 3 }, { v: [10, 20] }]);
    const sel = readAllExpression([], { kind: "selector", text: "#hero" });
    expect(sel).toContain('document.querySelector("#hero")');
  });

  it("keeps a close-up frame's point and clip, and batches carry the viewport", async () => {
    const clock = new SteppedClock();
    const frames: RecordedFrame[] = [];
    const steps = waitFor(clock, 100).finally(() => clock.finish());
    let t = 0;
    await recordStepped(
      clock,
      {
        step: async (ms) => {
          t += ms;
        },
        presented: async () => undefined,
        read: async () => [],
        shot: async () => ({
          data: `jpeg@${Math.round(t)}`,
          at: [t, 5] as [number, number],
          clip: { x: 0, y: 0, width: 80, height: 80 },
        }),
      },
      50,
      0,
      (f) => frames.push(f),
    );
    await steps;
    expect(frames.map((f) => f.at?.[0])).toEqual([0, 50, 100]);
    expect(frames[1]?.clip).toEqual({ x: 0, y: 0, width: 80, height: 80 });
    expect(frameBatch("rec-1", frames, { w: 800, h: 600 }, 1.5)).toEqual({
      recording: "rec-1",
      frames,
      page: { w: 800, h: 600 },
      dpr: 1.5,
    });
  });

  it("paces live close-ups by real time, at most at fps", async () => {
    let now = 0;
    const clock = {
      now: () => now,
      sleep: async (ms: number) => {
        now += ms;
      },
    };
    const times: number[] = [];
    const r = await recordPaced(
      clock,
      100,
      async (t) => {
        times.push(t);
        now += 30; // a screenshot takes 30 ms
        return true;
      },
      () => now >= 500,
    );
    expect(r.frames).toBe(times.length);
    expect(times).toEqual([0, 100, 200, 300, 400]);
  });

  it("says when every frame shows the end state of setup evals", () => {
    expect(setupOnlyFramesNote(["eval", "eval", "eval"], 4)).toMatch(
      /all frames show the end state/,
    );
    expect(setupOnlyFramesNote(["eval", "eval"], 4)).toMatch(/\{"wait": 200\}/);
    expect(setupOnlyFramesNote(["eval", "wait", "eval"], 4)).toBeNull();
    expect(setupOnlyFramesNote(["eval"], 0)).toBeNull();
  });
});
