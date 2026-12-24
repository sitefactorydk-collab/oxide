import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { numbersFor } from "./random";
import { GameRuntime } from "./runtime";
import { Smooth } from "./smooth";
import { at, differences, leaves, plain } from "./state";
import { memoryStorage } from "./storage";
import type { Movable } from "./types";

const OUT = "game-templates/common/lib/oxide-game";
const file = (name: string) => readFileSync(`${OUT}/${name}`, "utf8").replace(/\r\n/g, "\n");

// New games get the built files: after changing the runtime, run `npm run game-runtime`.
it("the built files match the source", () => {
  const args = ["scripts/build-game-runtime.mjs", "--print"];
  const built = JSON.parse(execFileSync(process.execPath, args, { encoding: "utf8" })) as Record<
    string,
    string
  >;
  expect(readdirSync(OUT).sort()).toEqual(Object.keys(built).sort());
  for (const [name, text] of Object.entries(built)) expect(file(name), name).toBe(text);
}, 60_000);

it("the page for models stays short", () => {
  expect(file("GAME-RUNTIME.md").split(/\s+/).length).toBeLessThan(1000);
});

// Repeating runs, tests in a copy, moments, checks and real input need a browser: see
// `crates/oxide-agent/tests/drive_runtime.py`.

let frames: FrameRequestCallback[] = [];
const show = (ms: number) => frames.splice(0).forEach((f) => f(ms));
beforeEach(() => {
  frames = [];
  vi.stubGlobal("requestAnimationFrame", (f: FrameRequestCallback) => frames.push(f));
});
const real = [Math.random, Date.now, performance.now.bind(performance)] as const;
afterEach(() => {
  vi.unstubAllGlobals();
  [Math.random, Date.now, performance.now] = real;
});

async function started(more: object = {}, options = {}) {
  const state = { steps: 0, dts: new Set<number>(), rolls: [] as number[] };
  const render = vi.fn();
  const rt = new GameRuntime({
    state,
    update(dt) {
      state.steps++;
      state.dts.add(dt);
      state.rolls.push(Math.random());
    },
    render,
    ...more,
  });
  await rt.start(options);
  return { rt, state, render };
}

it("live, a second of frames is 60 steps, whatever the screen does", async () => {
  for (const hz of [30, 60, 59.94, 75, 144, 240]) {
    const { state, render } = await started();
    for (let i = 0; i <= hz * 2; i++) show(1000 + (i * 1000) / hz);
    expect(Math.abs(state.steps - 120), `${hz} Hz`).toBeLessThanOrEqual(1);
    expect(render.mock.calls.length).toBeGreaterThanOrEqual(Math.floor(hz * 2));
    expect([...state.dts]).toEqual([1 / 60]);
  }
});

it("after a pause the game goes on where it was", async () => {
  const { state } = await started();
  show(1000);
  show(61_000);
  expect(state.steps).toBeLessThanOrEqual(6);
  const before = state.steps;
  show(61_000 + 1000 / 60);
  expect(state.steps).toBe(before + 1);
});

it("steps without frames, and stands still while held", async () => {
  const { rt, state, render } = await started();
  expect(rt.step(600)).toMatchObject({ step: 600, time: 10, held: true });
  expect(state.steps).toBe(600);
  expect(render).not.toHaveBeenCalled();
  for (let i = 0; i < 60; i++) show(1000 + i * 16.7);
  expect(state.steps).toBe(600);
  expect(await rt.runUntil(() => state.steps >= 630, 5000)).toMatchObject({ met: true, ms: 500 });
  expect(await rt.runUntil(() => false, 100)).toMatchObject({ met: false, ms: 100 });
  rt.go();
  show(5000);
  show(5000 + 1000 / 60);
  expect(state.steps).toBe(637);
});

it("runs what waits for game time once, in order, and not when cancelled", async () => {
  const { rt } = await started();
  const seen: string[] = [];
  rt.after(500, () => seen.push(`b ${rt.status().step}`));
  rt.after(100, () => seen.push(`a ${rt.status().step}`));
  rt.after(500, () => seen.push("c"));
  rt.after(200, () => seen.push("never"))();
  rt.step(120);
  expect(seen).toEqual(["a 6", "b 30", "c"]);
});

it("a step that fails says so and leaves the game held, with the page's own chance", async () => {
  let bad = false;
  const { rt } = await started({
    update() {
      if (bad) throw new Error("broken");
    },
  });
  bad = true;
  expect(() => rt.step(5)).toThrow("broken");
  expect(rt.status()).toMatchObject({ held: true, step: 1 });
  expect(new Set([Math.random(), Math.random(), Math.random()]).size).toBe(3);
});

it("commands take plain data, and the answers say what was used", async () => {
  const walls = vi.fn((x: number) => x * 2);
  const { rt } = await started({ commands: { walls }, questions: { up: () => ({ yes: true }) } });
  expect(rt.do("walls", 4)).toBe(8);
  expect(rt.ask("up")).toEqual({ yes: true });
  expect(rt.status().used).toBe("1 command; real keys and clicks weren't tested");
  expect(() => rt.do("floors")).toThrow('There is no command "floors". There are: walls.');
  const loop: { me?: object } = {};
  loop.me = loop;
  for (const x of [() => 1, loop, new Map([[1, 2]])]) {
    expect(() => rt.do("walls", x)).toThrow("give an id");
  }
  expect(walls).toHaveBeenCalledTimes(1);
});

it("keeps the last 2,000 notes with their time", async () => {
  const { rt } = await started();
  rt.step(6);
  for (let i = 0; i < 2100; i++) rt.note(i % 2 ? "odd" : "even", { i });
  expect(rt.notes(undefined, 5000)).toHaveLength(2000);
  expect(rt.notes(100)).toEqual(rt.notes(undefined, 100));
  expect(rt.notes(100)).toHaveLength(100);
  expect(rt.notes(0)).toEqual([]);
  expect(rt.notes("odd", 1)).toEqual([{ what: "odd", i: 2099, time: 0.1, step: 6 }]);
});

it("a wait that gives up brings the latest notes along", async () => {
  const { rt } = await started();
  expect(await rt.runUntil(() => false, 50)).not.toHaveProperty("lastNotes");
  for (const i of [1, 2, 3, 4]) rt.note("blocked", { i });
  const { lastNotes } = await rt.runUntil(() => false, 50);
  expect(lastNotes?.map((x) => x.i)).toEqual([2, 3, 4]);
  expect(await rt.runUntil(() => true, 50)).not.toHaveProperty("lastNotes");
});

it("finds what is near", async () => {
  const things = [
    { id: "me", x: 0, z: 0 },
    { id: "far", pos: { x: 9, z: 0 } },
    { name: "close", mesh: { position: { x: 0, y: 0, z: 2 } } },
  ];
  const { rt } = await started({ entities: () => things });
  expect(rt.near("me", 5)).toMatchObject([{ id: "close", distance: 2 }]);
  expect(rt.near("me", 20).map((x) => x.id)).toEqual(["close", "far"]);
  expect(() => rt.near("you", 5)).toThrow("There are: me, far, close.");
});

it("a finished game has no tools and leaves the page's chance alone", async () => {
  const chance = Math.random;
  const { rt, state } = await started({}, { dev: false });
  show(0);
  show(1000 / 60);
  expect(state.steps).toBe(1);
  expect(Math.random).toBe(chance);
  await expect(rt.moment("x")).rejects.toThrow("dev: false");
});

it("chance is even, repeats by seed, and differs between steps", () => {
  const take = (n: number, ...keys: [number, number, number]) => {
    const next = numbersFor(...keys);
    return Array.from({ length: n }, next);
  };
  expect(take(20, 1, 1, 5)).toEqual(take(20, 1, 1, 5));
  expect(take(20, 1, 1, 5)).not.toEqual(take(20, 2, 1, 5));
  // The first number of each step is what most games use.
  const firsts = Array.from({ length: 20_000 }, (_, i) => take(1, 7, 1, i)[0] as number);
  const tenths = Array.from({ length: 10 }, (_, t) =>
    firsts.filter((x) => Math.floor(x * 10) === t),
  );
  for (const t of tenths) expect(Math.abs(t.length - 2000)).toBeLessThan(200);
  const after = firsts
    .slice(1)
    .reduce((s, x, i) => s + (x - 0.5) * ((firsts[i] as number) - 0.5), 0);
  expect(Math.abs(after / 20_000)).toBeLessThan(0.003);
});

class Vector {
  readonly isVector3 = true;
  constructor(
    public x = 1,
    public y = 2,
    public z = 3,
  ) {}
}
class Mesh {
  readonly isObject3D = true;
  position = new Vector();
  children = [];
}
class Enemy {
  life = 5;
  hurt() {}
}

it("reads data and skips what hangs in it", () => {
  const state: Record<string, unknown> = {
    life: 3,
    bad: NaN,
    none: undefined,
    at: new Vector(),
    mesh: new Mesh(),
    enemy: new Enemy(),
    list: [{ a: 1 }, { a: 2 }],
    map: new Map([["k", { v: 1 }]]),
    tiles: new Uint8Array([1, 2, 3]),
    body: { raw: 1, inner: true },
    page: document.body,
    fn: () => 1,
    world: Object.assign(new (class World {})(), { bodies: { raw: {} } }),
  };
  state.self = state;
  const l = leaves(state);
  expect([...l.keys()]).toEqual([
    ...["life", "bad", "none", "at.x", "at.y", "at.z", "enemy.life"],
    ...["list.length", "list.0.a", "list.1.a", "map.k.v", "tiles", "body.raw", "body.inner"],
  ]);
  expect(l.get("bad")).toBe("NaN");
  const before = leaves(state);
  (state.tiles as Uint8Array)[1] = 9;
  (state.list as unknown[]).pop();
  expect(differences(before, leaves(state)).map((d) => d.path)).toEqual([
    ...["list.length", "tiles", "list.1.a"],
  ]);
  expect(plain(state, 1)).toMatchObject({ at: "(3 fields)", list: "(1 items)", self: "(loop)" });
  expect(at(state, "list[0].a")).toBe(1);
  expect(() => at(state, "enemy.lif")).toThrow('There is no "lif" in enemy. It has: life.');
});

it("test storage works like the page's", () => {
  const s = memoryStorage({ a: "1" });
  s.setItem("b", 2 as unknown as string);
  s.c = "3";
  expect([s.length, s.getItem("a"), s.b, s.getItem("c"), s.getItem("d")]).toEqual([
    3,
    "1",
    "2",
    "3",
    null,
  ]);
  delete s.a;
  s.removeItem("b");
  expect([Object.keys(s), s.key(0), "c" in s]).toEqual([["c"], "c", true]);
  s.clear();
  expect(s.length).toBe(0);
});

it("draws between two steps without changing anything the game reads", () => {
  const thing = (x: number) => {
    const o = {
      x,
      turn: 0,
      matrix: { elements: [] as number[] },
      matrixAutoUpdate: true,
      matrixWorldNeedsUpdate: false,
      updateMatrix() {
        const [c, s] = [Math.cos(o.turn), Math.sin(o.turn)];
        o.matrix.elements = [c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, o.x, 0, 0, 1];
      },
    };
    return o satisfies Movable;
  };
  const [hero, cape, box] = [thing(0), thing(5), thing(1)];
  const smooth = new Smooth(() => [hero, [cape, hero], box]);
  smooth.stepped();
  hero.x = 1;
  box.x = 50;
  smooth.stepped();
  const where: number[] = [];
  smooth.draw(0.25, () => {
    for (const o of [hero, cape, box]) where.push(o.matrix.elements[12] as number);
    expect(hero.matrixAutoUpdate).toBe(false);
  });
  // The cape is behind as far as its hero is; a jump isn't movement.
  expect(where).toEqual([0.25, 4.25, 50]);
  expect([hero.x, hero.matrixAutoUpdate]).toEqual([1, true]);
});
