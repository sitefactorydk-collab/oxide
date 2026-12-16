// The play tool's watch summaries (extension/src/watch.ts, Phase 41): sudden changes are named,
// so a respawn or a teleport can't pass for gameplay. Eval results and zero-padded digits:
// Phase 46. Close-up frames: Phase 46f.
import { describe, expect, it } from "vitest";
import {
  clickMs,
  closeupClip,
  closeupFrame,
  closeupSize,
  cssPoint,
  defaultFrameCount,
  evalError,
  evalResults,
  fmtResult,
  fmtValue,
  oneLine,
  pagePoint,
  selectorProbe,
  suddenChanges,
  summarizeWatch,
  unknownStepMessage,
} from "../../../extension/src/watch";

const pts = (xs: number[], every = 100) => xs.map((x, i) => ({ t: i * every, x }));

describe("watch summaries", () => {
  it("names the respawn in the v4 Storm Runner run, not the fall", () => {
    // player.getPosition().y from the user's second playtest: a run off the edge, a fall to
    // −10.7, then the respawn at the start (1.48) — which the model read as a jump height.
    const y = [
      0.5, 0.5, 0.5, 0.5, 0.5, -0.26, 0.4, -0.77, -2.25, -1.05, -1.15, -3.69, -6.68, 1.48, 0.74,
      0.5,
    ];
    const found = suddenChanges(pts(y));
    expect(found).toEqual([{ t: 1300, from: -6.68, to: 1.48 }]);
    const lines = summarizeWatch(
      1,
      "player.getPosition().y",
      y.map((v, i) => ({ t: i * 100, v: v.toFixed(2) })),
    ).join("\n");
    expect(lines).toContain("max 1.480 at 1.30s");
    expect(lines).toContain(
      "sudden change at 1.30s (-6.680 → 1.480): a teleport, respawn or reset, or an instant game event such as a bounce or a hit. Check which",
    );
  });

  it("flags nothing in smooth or flat readings, or a counter going up", () => {
    expect(suddenChanges(pts([0, 1, 2, 3, 4, 5, 6, 7, 8]))).toEqual([]);
    expect(suddenChanges(pts(Array.from({ length: 20 }, (_, i) => Math.sin(i / 3) * 4)))).toEqual(
      [],
    );
    expect(suddenChanges(pts([2, 2, 2, 2, 2]))).toEqual([]);
    // A score going 0 → 1 once is gameplay; jumps used 0 → 1 → 2 → 0 too.
    expect(suddenChanges(pts([0, 0, 0, 1, 1, 1]))).toEqual([]);
    expect(suddenChanges(pts([0, 0, 1, 1, 2, 2, 2, 0, 0]))).toEqual([]);
    expect(suddenChanges(pts([1, 2]))).toEqual([]);
  });

  it("flags a teleport in flat readings, and at most three, in time order", () => {
    expect(suddenChanges(pts([20.5, 20.5, 20.5, 900.25, 900.25]))).toEqual([
      { t: 300, from: 20.5, to: 900.25 },
    ]);
    const many = [0, 0.1, 0.2, 50, 50.1, 50.2, 0, 0.1, 80, 80.1, 0.3, 0.4, 60, 60.1];
    const found = suddenChanges(pts(many));
    expect(found).toHaveLength(3);
    expect(found.map((f) => f.t)).toEqual([...found.map((f) => f.t)].sort((a, b) => a - b));
    // The biggest three: 80.1 → 0.3, 0.1 → 80, 0.4 → 60 / 0.2 → 50 (ties go by size).
    expect(found.some((f) => f.from === 80.1 && f.to === 0.3)).toBe(true);
    expect(found.some((f) => f.from === 0.1 && f.to === 80)).toBe(true);
  });

  it("keeps the other summaries: numbers, changes and failures", () => {
    const nums = summarizeWatch(
      2,
      "Math.round(x)",
      [20, 62, 112, 162].map((v, i) => ({ t: i * 100, v })),
    ).join("\n");
    expect(nums).toContain("start 20, end 162, min 20 at 0.00s, max 162 at 0.30s");
    expect(nums).not.toContain("sudden");
    const changes = summarizeWatch(
      3,
      "state",
      ["idle", "idle", "shaking", "falling"].map((v, i) => ({ t: i * 100, v })),
    ).join("\n");
    expect(changes).toContain('changes: 0.00s "idle" · 0.20s "shaking" · 0.30s "falling"');
    expect(
      summarizeWatch(4, "nope.y", [{ t: 0, error: "ReferenceError: nope is not defined" }]).join(
        "\n",
      ),
    ).toContain("failed: ReferenceError");
  });

  it("keeps reading an expression that failed, and says when it failed (Phase 42)", () => {
    // window.__t3 didn't exist yet at the first reading (the v5 chat), then it did.
    const lines = summarizeWatch(1, "window.__t3.length", [
      { t: 0, error: "TypeError: Cannot read properties of undefined (reading 'length')" },
      { t: 100, error: "TypeError: Cannot read properties of undefined (reading 'length')" },
      { t: 200, v: 2 },
      { t: 300, v: 4 },
      { t: 400, v: 6 },
    ]).join("\n");
    expect(lines).toContain("failed in 2 of 5 readings (0.00s–0.10s): TypeError");
    expect(lines).toContain("the readings that worked:\n     start 2, end 6");
    // Changes too.
    const changes = summarizeWatch(2, "state", [
      { t: 0, error: "ReferenceError: state is not defined" },
      { t: 100, v: "idle" },
      { t: 200, v: "won" },
    ]).join("\n");
    expect(changes).toContain("failed in 1 of 3 readings (0.00s–0.00s): ReferenceError");
    expect(changes).toContain('changes: 0.10s "idle" · 0.20s "won"');
  });

  it("doesn't name a fall that speeds up, but still names respawns and teleports (Phase 44)", () => {
    // The v7 crumble platform: the player stands on it, it shakes, then falls with gravity.
    const crumble = [
      9.5, 9.35, 8.94, 8.27, 8.14, 8.22, 8.24, 8.23, 8.08, 8.12, 8.15, 7.9, 7.24, 6.56, 5.3, 4.75,
    ];
    expect(suddenChanges(pts(crumble))).toEqual([]);
    // The v7 run off the start platform: the fall, then the respawn at the start.
    const v7 = [
      0.5, 0.5, 0.5, 0.5, 0.17, -2.03, -1.5, -0.82, -0.91, 0.49, -1.39, -5.62, -11.54, 1.43, 0.52,
      0.5,
    ];
    expect(suddenChanges(pts(v7))).toEqual([{ t: 1300, from: -11.54, to: 1.43 }]);
    // A teleport ahead of a steady movement in the same direction.
    expect(suddenChanges(pts([0, 0.5, 1, 1.5, 500, 500.5, 501]))).toEqual([
      { t: 400, from: 1.5, to: 500 },
    ]);
  });

  it("compares change per second, so a late reading isn't a sudden change (Phase 45)", () => {
    // The v8 crumble fall: the last reading came 0.26 s after the one before (a screenshot
    // held it up), so its step is bigger without anything sudden happening.
    const crumble = [
      [0, 9.5],
      [110, 9.35],
      [210, 8.94],
      [310, 8.26],
      [410, 8.18],
      [510, 8.21],
      [610, 8.2],
      [700, 8.24],
      [810, 8.05],
      [910, 8.16],
      [1010, 8.17],
      [1100, 7.98],
      [1200, 7.52],
      [1310, 6.81],
      [1410, 5.83],
      [1670, 2.26],
    ].map(([t, x]) => ({ t: t as number, x: x as number }));
    expect(suddenChanges(crumble)).toEqual([]);
    // A steady movement read at uneven gaps.
    const steady = [0, 100, 200, 500, 600, 700, 1200, 1300].map((t) => ({ t, x: t / 100 }));
    expect(suddenChanges(steady)).toEqual([]);
    // The bounce's launch is still named, with wording that allows for it.
    const vy = [0, -2.6, -5.2, -7.8, -10.4, 10.6, 3.3, 0.1, -5.1, -7.7, 8.9, 2.6];
    const lines = summarizeWatch(
      1,
      "player.script.movement.velocity.y",
      vy.map((v, i) => ({ t: i * 100, v })),
    ).join("\n");
    expect(lines).toContain("sudden change at 0.50s (-10.400 → 10.600)");
    expect(lines).toContain("or an instant game event such as a bounce or a hit");
    expect(lines).not.toContain("Not gameplay");
  });
});

describe("eval results (Phase 46)", () => {
  it("returns a 900-character result whole", () => {
    const v = "k".repeat(900);
    expect(fmtResult(v)).toBe(v);
    expect(evalResults()(v)).toBe(v);
  });

  it("cuts a 3,000-character result at 1,500 and says how much was left out", () => {
    const out = fmtResult("a".repeat(3000));
    expect(out).toBe(`${"a".repeat(1500)}… (1500 more characters; return only what you need)`);
  });

  it("shares 6,000 characters across a run, then gives the short form with one note", () => {
    const fmt = evalResults();
    const big = "b".repeat(1500);
    for (let i = 0; i < 4; i++) expect(fmt(big)).toBe(big);
    const fifth = fmt(big);
    expect(fifth).toBe(`${"b".repeat(59)}… (eval output budget used up)`);
    expect(fmt(big)).toBe(`${"b".repeat(59)}…`);
    expect(fmt(12)).toBe("12");
  });

  it("prints a plain string without JSON quotes, an object as JSON", () => {
    expect(fmtResult("data,_model,_assetName")).toBe("data,_model,_assetName");
    expect(fmtResult('say "hi"')).toBe('say "hi"');
    expect(fmtResult("two\nlines")).toBe('"two\\nlines"');
    expect(fmtResult({ keys: ["a", "b"], n: 2 })).toBe('{"keys":["a","b"],"n":2}');
    expect(fmtResult(undefined)).toBe("undefined");
    expect(fmtResult(0.000123)).toBe("0.000123");
    // The keys from the "Fix prop colliders" chat come back whole now.
    const keys = Array.from({ length: 40 }, (_, i) => `_key${i}`);
    expect(fmtResult(keys)).toBe(JSON.stringify(keys));
  });

  it("still cuts watch readings at 60 characters", () => {
    const s = fmtValue("x".repeat(200));
    expect(s).toHaveLength(60);
    expect(s.endsWith("…")).toBe(true);
  });
});

describe("digits in watched text (Phase 46)", () => {
  it("keeps the zeros of zero-padded text and lists it as changes", () => {
    const lines = summarizeWatch(
      1,
      "timer.textContent",
      ["00110", "00110", "00109", "007"].map((v, i) => ({ t: i * 100, v })),
    ).join("\n");
    expect(lines).toContain('changes: 0.00s "00110" · 0.20s "00109" · 0.30s "007"');
    expect(lines).not.toContain("start");
  });

  it("still counts plain decimals and numbers as numbers", () => {
    for (const vs of [
      ["110", "111", "112"],
      [110, 111, 112],
    ]) {
      const lines = summarizeWatch(
        1,
        "score",
        vs.map((v, i) => ({ t: i * 100, v })),
      ).join("\n");
      expect(lines).toContain("start 110, end 112");
    }
    // What toFixed returns stays a number.
    expect(
      summarizeWatch(
        1,
        "y.toFixed(2)",
        ["0.50", "-6.68"].map((v, i) => ({ t: i * 100, v })),
      ).join("\n"),
    ).toContain("start 0.500, end -6.680");
    // Exponents and spaces are text.
    expect(
      summarizeWatch(
        1,
        "s",
        ["1e3", " 5"].map((v, i) => ({ t: i * 100, v })),
      ).join("\n"),
    ).toContain('changes: 0.00s "1e3" · 0.10s " 5"');
  });
});

describe("play step helpers (Phase 46b)", () => {
  it("holds a click like a real one, with a pause between repeated clicks", () => {
    expect(clickMs(1, 80)).toBe(80);
    expect(clickMs(2, 80)).toBe(220);
    expect(clickMs(3, 0)).toBe(120);
  });

  it("takes no frames for a run of only eval steps unless asked", () => {
    expect(defaultFrameCount(false, true)).toBe(0);
    expect(defaultFrameCount(true, true)).toBe(0);
    expect(defaultFrameCount(true, false)).toBe(4);
    expect(defaultFrameCount(false, false)).toBe(8);
  });

  it("shows code on one line in the timeline", () => {
    expect(oneLine("var keys=[];\nvar c=document.querySelector('canvas');")).toBe(
      "var keys=[]; var c=document.querySelector('canvas');",
    );
    const long = oneLine("x".repeat(100));
    expect(long).toHaveLength(60);
    expect(long.endsWith("…")).toBe(true);
  });

  it("says that watch and frames go next to steps", () => {
    const msg = unknownStepMessage(2, { watch: ["game.time"], watch_every_ms: 200 });
    expect(msg).toContain("Step 2: watch and watch_every_ms are arguments of play, not a step");
    expect(msg).toContain('"watch": ["game.time"]');
    expect(unknownStepMessage(1, { frames: { max: 0 } })).toContain("frames is an argument");
    expect(unknownStepMessage(3, { jump: true })).toContain("Step 3: unknown step");
  });

  it("explains a name the page already declares", () => {
    const e = evalError("SyntaxError: Identifier 'app' has already been declared");
    expect(e).toContain("the page itself already declares app");
    expect(e).toContain("var is not");
    expect(evalError("TypeError: x is not a function")).toBe("TypeError: x is not a function");
  });
});

describe("mouse steps at an expression's point (Phase 46c)", () => {
  const view = { w: 1280, h: 529 };
  it("turns page pixels into screenshot pixels", () => {
    expect(pagePoint([452, 217], 1.5, view)).toEqual([678, 326]);
    expect(pagePoint({ x: 10.4, y: 20 }, 2, view)).toEqual([21, 40]);
  });
  it("says why a point can't be used", () => {
    expect(pagePoint([452, 625], 1.5, view)).toContain("outside the visible page (1280×529");
    expect(pagePoint("nope", 1.5, view)).toContain("must return [x, y] or {x, y}");
    expect(pagePoint({ x: 1 }, 1.5, view)).toContain("must return");
  });
});

describe("mouse steps at a CSS selector (Phase 46e)", () => {
  it("builds page code that parses, with the selector quoted safely", () => {
    const sel = `#inv-grid .inv-item[data-index="2"]`;
    const code = selectorProbe(sel);
    expect(() => new Function(`return ${code};`)).not.toThrow();
    expect(code).toContain(JSON.stringify(sel));
  });
});

describe("close-up frames (Phase 46f)", () => {
  const view = { w: 1280, h: 529 };
  it("works out the clip from a page point, the device scale and the size", () => {
    expect(closeupClip([600, 260], 320, 1.5, view)).toEqual({
      clip: { x: 440, y: 100, width: 320, height: 320, scale: 1 },
      pixels: 480,
    });
    expect(closeupClip([600, 260], 100, 2, view)).toEqual({
      clip: { x: 550, y: 210, width: 100, height: 100, scale: 1 },
      pixels: 200,
    });
  });
  it("moves the clip inside the viewport at its edges, never bigger than it", () => {
    expect(closeupClip([10, 5], 320, 1, view).clip).toMatchObject({ x: 0, y: 0, width: 320 });
    expect(closeupClip([1275, 525], 320, 1, view).clip).toMatchObject({ x: 960, y: 209 });
    const big = closeupClip([640, 260], 1200, 1.5, view);
    expect(big.clip).toMatchObject({ x: 376, y: 0, width: 529, height: 529 });
    expect(big.pixels).toBe(794);
  });
  it("clamps the size to 80–1200, 320 by default", () => {
    expect(closeupSize(undefined)).toBe(320);
    expect(closeupSize("abc")).toBe(320);
    expect(closeupSize(10)).toBe(80);
    expect(closeupSize(5000)).toBe(1200);
    expect(closeupSize(400.4)).toBe(400);
  });
  it("falls back to the full frame when around fails, saying why once", () => {
    const seen = new Set<string>();
    const why = cssPoint([2000, 10], view);
    expect(typeof why).toBe("string");
    const first = closeupFrame(why, 320, 1.5, view, seen);
    expect(first.clip).toBeUndefined();
    expect(first.note).toContain("full viewport instead of a close-up: the point (2000, 10)");
    expect(closeupFrame(why, 320, 1.5, view, seen)).toEqual({});
    const other = closeupFrame("the expression failed: ReferenceError", 320, 1.5, view, seen);
    expect(other.note).toContain("ReferenceError");
    expect(closeupFrame([600, 260], 320, 1.5, view, seen).clip).toMatchObject({ x: 440 });
  });
  it("uses an element's middle for a selector", () => {
    const el = document.createElement("div");
    el.id = "hero";
    document.body.appendChild(el);
    el.getBoundingClientRect = () =>
      ({ left: 100, top: 50, width: 40, height: 40, right: 140, bottom: 90 }) as DOMRect;
    const hit = new Function(`return ${selectorProbe("#hero")};`)() as {
      x: number;
      y: number;
      el: string;
    };
    expect(hit).toMatchObject({ x: 120, y: 70, el: "div#hero" });
    const at = cssPoint(hit, view) as [number, number];
    expect(closeupFrame(at, 80, 1, view, new Set()).clip).toEqual({
      x: 80,
      y: 30,
      width: 80,
      height: 80,
      scale: 1,
    });
    el.remove();
  });
});
