import { floor, models, nameOf, positions } from "./checks";
import { Clock, KIND, STEP_MS, type Start } from "./clock";
import { allowCapture, isPress, send, TYPES, writeDown, type InputEvent } from "./input";
import { Smooth } from "./smooth";
import {
  at,
  changes,
  differences,
  leaves,
  placeOf,
  plain,
  round,
  type Leaf,
  type Leaves,
} from "./state";
import { pageStorage, readSaves, Shelf, useMemory, type Saves } from "./storage";
import type {
  CheckResult,
  Difference,
  Finding,
  GameOptions,
  MomentInfo,
  Note,
  Replay,
  RunFunction,
  RunOptions,
  RunResult,
  Runtime,
  Status,
  UntilResult,
} from "./types";

const STEP = 1 / 60;
/** Slower than this (10 frames a second), and the game slows down instead of leaping. */
const MAX_FRAME_MS = 100;
/** A frame this close to a step's length is one step: screens aren't exactly 60 Hz. */
const NEAR_MS = 1;
/** How often the state is kept, to tell where two runs part. */
const TRACK_EVERY = 30;
const MAX_NOTES = 2_000;
/** Notes in the answer of a `runUntil` that gave up. */
const LAST_NOTES = 3;
/** A run longer than half an hour isn't kept: what it takes to repeat it is let go. */
const MAX_STEPS = 30 * 60 * 60;
/** Steps run at once before the page gets a turn. */
const AT_ONCE = 60;
const LOAD_MS = 60_000;
const GO_KEY = "oxide-game:go";

type Entry = { n: number } & (
  { do: string; with: unknown[] } | { input: InputEvent } | { size: [number, number] }
);
/** What changed since the one before, by path (`null` in a list: it is gone). */
type Track = { n: number; set: [string, Leaf][]; gone: string[] };

interface Beginning extends Start {
  saves: Saves;
  size: [number, number];
}

interface Moment extends MomentInfo {
  start: Beginning;
  log: Entry[];
  track: Track[];
  end: [string, Leaf][];
  kept: Note[];
}

/** What a page that was loaded for a test is to do. */
interface Task {
  start: Beginning;
  /** The moment to go to; its log is long, so a reloaded page reads it from the shelf. */
  moment?: Moment;
  name?: string;
  ready?: (rt: GameRuntime) => void;
  failed?: (why: string) => void;
}

const shelf = new Shelf<Moment>();
/** The page's own, before a test's takes its place. */
const session = typeof window === "undefined" ? null : pageStorage("sessionStorage");

/** Read as this file loads, before the game's own files look at their saves. */
const task: Task | null = (() => {
  if (typeof window === "undefined") return null;
  let given: Task | null = null;
  try {
    given = (window.frameElement as { oxideGameTask?: Task } | null)?.oxideGameTask ?? null;
  } catch {
    // Inside another site's page.
  }
  if (!given) {
    const kept = session?.getItem(GO_KEY);
    session?.removeItem(GO_KEY);
    if (kept) given = JSON.parse(kept) as Task;
  }
  if (given) useMemory(given.start.saves);
  return given;
})();
const savesAtStart = typeof window === "undefined" ? {} : readSaves(pageStorage("localStorage"));

/** Lets the page do something else. Timers would wait a second in a tab nobody looks at. */
const pause = () =>
  new Promise<void>((done) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => {
      port1.close();
      done();
    };
    port2.postMessage(null);
  });
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

export class GameRuntime implements Runtime {
  replayed: Replay | null = null;

  private readonly clock = new Clock();
  private readonly smooth: Smooth | null;
  private start_: Beginning = { seed: 1, date: 0, now: 0, saves: {}, size: [0, 0] };
  private n = 0;
  private dev = false;
  private started = false;
  private held = false;
  private last: number | null = null;
  private left = 0;
  /** While steps run at once there is nothing to look at. */
  private quiet = 0;
  private timers: { at: number; order: number; fn: () => void }[] = [];
  private order = 0;

  private log: Entry[] = [];
  private inStep = 0;
  private counts = { commands: 0, input: 0, scripted: 0 };
  private track: Track[] = [];
  private tracked: Leaves = new Map();
  private kept: Note[] = [];
  /** The state when the game was held, to see changes from outside. */
  private sealed: Leaves | null = null;
  private warnings = new Set<string>();
  private replaying = false;
  private tooLong = false;

  constructor(private readonly game: GameOptions) {
    this.smooth = game.smooth ? new Smooth(game.smooth) : null;
    for (const type of Object.keys(TYPES)) {
      window.addEventListener(type, (e) => this.heard(e), { capture: true, passive: true });
    }
    window.addEventListener("resize", () => this.resized(), { capture: true });
  }

  async start({ dev = true }: { dev?: boolean } = {}) {
    if (this.started) throw new Error("The game has started already.");
    this.dev = dev;
    if (!dev) {
      await this.game.init?.();
      this.started = true;
      requestAnimationFrame(this.frame);
      return;
    }
    this.start_ = task?.start ?? this.beginning(Math.floor(Math.random() * 2 ** 31), savesAtStart);
    this.clock.start = this.start_;
    this.replaying = task !== null;
    try {
      await this.clock.during(KIND.init, () => this.game.init?.());
      this.started = true;
      this.keepTrack();
      (window as { oxideGame?: Runtime }).oxideGame = this;
      if (task) await this.arrive(task);
      else this.smooth?.stepped();
    } catch (e) {
      task?.failed?.(message(e));
      throw e;
    }
    if (!task?.ready) requestAnimationFrame(this.frame);
    task?.ready?.(this);
  }

  private beginning(seed: number, saves: Saves): Beginning {
    const now = Math.round(this.clock.realNow());
    return { seed, date: Date.now(), now, saves, size: [innerWidth, innerHeight] };
  }

  /** In a page loaded for a test: goes to the moment asked for and holds the game there. */
  private async arrive(t: Task) {
    allowCapture();
    const moment = t.moment ?? (t.name === undefined ? undefined : await shelf.get(t.name));
    if (t.name !== undefined && !moment) throw new Error(`There is no moment "${t.name}".`);
    if (moment) {
      this.replayed = await this.replay(moment);
      if (!t.ready) console.info(this.replayed.text);
    }
    this.replaying = false;
    this.stop();
  }

  // --- Time ---------------------------------------------------------------------------

  private readonly frame = (now: number) => {
    requestAnimationFrame(this.frame);
    this.clock.leave();
    if (!this.held) {
      let ms = Math.min(Math.max(now - (this.last ?? now), 0), MAX_FRAME_MS);
      if (Math.abs(ms - STEP_MS) < NEAR_MS) ms = STEP_MS;
      this.last = now;
      this.left += ms;
      while (this.left > STEP_MS - 1e-6 && !this.held) {
        this.left = Math.max(0, this.left - STEP_MS);
        this.advance();
        this.smooth?.stepped();
      }
    }
    if (this.quiet > 0) return;
    const between = this.held ? 1 : this.left / STEP_MS;
    const draw = () => this.game.render?.(between);
    if (this.smooth) this.smooth.draw(between, draw);
    else draw();
  };

  private advance() {
    const run = () => {
      const due = this.timers.filter((t) => t.at <= this.n);
      this.timers = this.timers.filter((t) => t.at > this.n);
      for (const t of due.sort((a, b) => a.at - b.at || a.order - b.order)) t.fn();
      this.game.update(STEP);
    };
    try {
      if (this.dev) this.clock.inside(KIND.step, this.n, 0, run);
      else run();
    } finally {
      this.n++;
      this.inStep = 0;
      if (this.dev && this.n % TRACK_EVERY === 0) this.keepTrack();
      if (this.n >= MAX_STEPS) this.letGo();
    }
  }

  private letGo() {
    this.tooLong = true;
    this.log = [];
    this.track = [];
  }

  after(ms: number, fn: () => void) {
    const t = { at: this.n + Math.max(1, Math.round(ms / STEP_MS)), order: this.order++, fn };
    this.timers.push(t);
    return () => void (this.timers = this.timers.filter((x) => x !== t));
  }

  realNow() {
    return this.clock.realNow();
  }

  status(): Status {
    const { commands, input, scripted } = this.counts;
    const parts = [
      commands && `${commands} command${commands === 1 ? "" : "s"}`,
      input && `${input} real key${input === 1 ? "" : "s"} or click${input === 1 ? "" : "s"}`,
      scripted && `${scripted} event${scripted === 1 ? "" : "s"} sent by a script`,
    ].filter(Boolean);
    const used = parts.length === 0 ? "nothing: no command, key or click" : parts.join(", ");
    return {
      time: round(this.n * STEP),
      step: this.n,
      held: this.held,
      seed: this.start_.seed,
      test: task !== null,
      used: commands && !input ? `${used}; real keys and clicks weren't tested` : used,
      ...(this.warnings.size ? { warnings: [...this.warnings] } : {}),
    };
  }

  hold() {
    this.stop();
    return this.status();
  }

  go() {
    this.compareSealed();
    this.sealed = null;
    this.held = false;
    this.last = null;
    return this.status();
  }

  step(n = 1) {
    this.release();
    try {
      for (let i = 0; i < n; i++) this.advance();
    } finally {
      this.stop();
    }
    return this.status();
  }

  async runUntil(test: () => unknown, maxMs = 10_000): Promise<UntilResult> {
    if (typeof test !== "function") throw new Error("runUntil needs a function: () => condition.");
    this.release();
    const from = this.n;
    const most = from + Math.ceil(maxMs / STEP_MS);
    const alreadyTrue = Boolean(test());
    this.quiet++;
    let met = alreadyTrue;
    try {
      while (!met && this.n < most) {
        this.advance();
        met = Boolean(test());
        if (!met && (this.n - from) % AT_ONCE === 0) await pause();
      }
    } finally {
      this.quiet--;
      this.stop();
    }
    const ms = Math.round((this.n - from) * STEP_MS);
    // When it gave up, the latest notes often say why (a wall in the way, for one).
    const lastNotes = met ? [] : this.notes(LAST_NOTES);
    return { met, alreadyTrue, ms, ...this.status(), ...(lastNotes.length ? { lastNotes } : {}) };
  }

  private stop() {
    this.held = true;
    this.left = 0;
    this.smooth?.stepped();
    this.sealed = this.read();
  }

  private release() {
    this.compareSealed();
    this.held = true;
    this.sealed = null;
  }

  /** While the game is held only commands and input may change it. */
  private compareSealed() {
    if (!this.sealed) return;
    const [first] = changes(this.sealed, this.read()).keys();
    if (first === undefined) return;
    this.warnings.add(
      `${first} was changed from outside at ${round(this.n * STEP)} s, so this run can't be ` +
        "repeated. Change the game with do() instead.",
    );
  }

  // --- What moves the game --------------------------------------------------------------

  private write(e: Entry) {
    if (!this.tooLong) this.log.push(e);
  }

  do(name: string, ...args: unknown[]) {
    const command = this.game.commands?.[name] as ((...a: unknown[]) => unknown) | undefined;
    if (!command) throw new Error(`There is no command "${name}".${this.known("commands")}`);
    // In a command of the game's own that uses `do`, only the outer one counts.
    if (this.clock.running) return command(...args);
    const given = asData(args);
    if (!this.replaying) this.compareSealed();
    this.write({ n: this.n, do: name, with: given });
    this.counts.commands++;
    const result = this.clock.inside(KIND.command, this.n, this.inStep++, () => command(...given));
    if (this.held && !this.replaying) this.sealed = this.read();
    return plain(result, 3);
  }

  ask(name: string, ...args: unknown[]) {
    const question = this.game.questions?.[name] as ((...a: unknown[]) => unknown) | undefined;
    if (!question) throw new Error(`There is no question "${name}".${this.known("questions")}`);
    return plain(question(...args), 4);
  }

  private known(what: "commands" | "questions") {
    const names = Object.keys(this.game[what] ?? {});
    return names.length ? ` There are: ${names.join(", ")}.` : ` This game has no ${what}.`;
  }

  private heard(e: Event) {
    // Events of `init`, and ones the game's own code sends, come again by themselves.
    if (!this.dev || !this.started || this.replaying || this.clock.running) return;
    if (this.held && this.sealed) {
      this.compareSealed();
      // One press is several events: the state is looked at again after all of them.
      this.sealed = null;
      setTimeout(() => {
        if (this.held) this.sealed = this.read();
      });
    }
    const input = writeDown(e);
    this.write({ n: this.n, input });
    if (isPress(input)) this.counts[input.s ? "scripted" : "input"]++;
    this.clock.forEvent(this.n, this.inStep++);
  }

  private resized() {
    if (!this.dev || !this.started || this.replaying || task?.ready) return;
    this.write({ n: this.n, size: [innerWidth, innerHeight] });
  }

  // --- Answers --------------------------------------------------------------------------

  note(what: string, details: Record<string, unknown> = {}) {
    if (!this.dev) return;
    const said = plain(details, 2) as Record<string, unknown>;
    this.kept.push({ ...said, time: round(this.n * STEP), step: this.n, what });
    if (this.kept.length > MAX_NOTES) this.kept.shift();
  }

  notes(what?: string | number, last = 20): Note[] {
    // `notes(100)` asks for the last hundred, whatever they are called.
    if (typeof what === "number") return this.notes(undefined, what);
    if (last <= 0) return [];
    return this.kept.filter((x) => what === undefined || x.what === what).slice(-last);
  }

  look(path = "", depth = path ? 4 : 1) {
    return plain(at(this.game.state, path), depth);
  }

  entities() {
    return (this.game.entities?.() ?? []).map((e, i) => {
      const p = placeOf(e);
      return {
        id: nameOf(e, i),
        ...(p ? (plain(p, 1) as object) : {}),
        ...(plain(e, 1) as Record<string, unknown>),
      };
    });
  }

  near(id: string | number, distance: number) {
    const all = this.game.entities?.() ?? [];
    const me = all.findIndex((e, i) => String(nameOf(e, i)) === String(id));
    const from = placeOf(all[me] ?? {});
    if (!from) {
      const ids = all.map(nameOf).slice(0, 30).join(", ");
      throw new Error(`There is no entity "${id}" with a position. There are: ${ids || "none"}.`);
    }
    return this.entities()
      .flatMap((e, i) => {
        const p = i === me ? null : placeOf(all[i] as object);
        if (!p) return [];
        const far = Math.hypot(
          p.x - from.x,
          (p.y ?? 0) - (from.y ?? 0),
          (p.z ?? 0) - (from.z ?? 0),
        );
        return far <= distance ? [{ ...e, distance: round(far) }] : [];
      })
      .sort((a, b) => a.distance - b.distance);
  }

  // --- Moments --------------------------------------------------------------------------

  private read() {
    return leaves(this.game.state);
  }

  private keepTrack() {
    if (this.tooLong) return;
    const now = this.read();
    const found = changes(this.tracked, now);
    this.tracked = now;
    const set: [string, Leaf][] = [];
    const gone: string[] = [];
    for (const [k, v] of found) {
      if (v === undefined) gone.push(k);
      else set.push([k, v]);
    }
    this.track.push({ n: this.n, set, gone });
  }

  private capture(name: string): Moment {
    if (this.tooLong) {
      throw new Error("This run is longer than half an hour, too long to repeat. Reload the page.");
    }
    this.compareSealed();
    const { time, step, seed, used, warnings } = this.status();
    return {
      ...{ name, time, step, seed, used },
      ...(warnings ? { warnings } : {}),
      start: this.start_,
      log: [...this.log],
      track: [...this.track],
      end: [...this.read()],
      kept: [...this.kept],
    };
  }

  async moment(name: string): Promise<MomentInfo> {
    this.needsDev();
    const m = this.capture(name);
    await shelf.put(m);
    return about(m);
  }

  async moments() {
    return (await shelf.all()).map(about);
  }

  private needsDev() {
    if (!this.dev) throw new Error("The game was started without its tools (dev: false).");
  }

  async goTo(name: string) {
    this.needsDev();
    const m = await shelf.get(name);
    if (!m) {
      const names = (await shelf.all()).map((x) => `"${x.name}"`).join(", ") || "none";
      throw new Error(`There is no moment "${name}". There are: ${names}.`);
    }
    return this.reload({ start: m.start, name }, `the moment "${name}"`);
  }

  async restart({
    seed = 1,
    saves = "empty",
  }: { seed?: number; saves?: "empty" | "current" } = {}) {
    this.needsDev();
    return this.reload({ start: this.fresh(seed, saves) }, "a test from the beginning");
  }

  private fresh(seed: number, saves: "empty" | "current") {
    return this.beginning(seed, saves === "current" ? readSaves(pageStorage("localStorage")) : {});
  }

  private reload(t: Task, what: string) {
    if (!session) throw new Error("This browser keeps nothing between two loads of the page.");
    session.setItem(GO_KEY, JSON.stringify(t));
    // Later, so whoever asked gets the answer first.
    setTimeout(() => location.reload(), 50);
    return `The page loads again for ${what}. It is there when window.oxideGame?.status().test is true.`;
  }

  /** Repeats a moment's run from the first step. */
  private async replay(m: Moment): Promise<Replay> {
    const was: Leaves = new Map();
    const tracks = [...m.track];
    let start: Difference[] = [];
    let parts: Replay["parts"];
    let same = 0;
    const compare = () => {
      const t = tracks[0];
      if (t?.n !== this.n) return;
      tracks.shift();
      for (const [k, v] of t.set) was.set(k, v);
      for (const k of t.gone) was.delete(k);
      if (parts) return;
      const found = differences(was, this.tracked);
      if (this.n === 0) {
        start = found;
        return;
      }
      const old = new Map(start.map((d) => [d.path, d.now]));
      const fresh = found.filter((d) => !old.has(d.path) || old.get(d.path) !== d.now);
      if (fresh.length === 0) same = this.n;
      else parts = between(same, this.n, fresh);
    };
    compare();
    let next = 0;
    const lost = new Set<string>();
    for (;;) {
      for (let e = m.log[next]; e?.n === this.n; e = m.log[++next]) {
        if ("do" in e) this.do(e.do, ...e.with);
        else if ("size" in e) this.resize(e.size);
        else {
          const { input } = e;
          this.write(e);
          if (isPress(input)) this.counts[input.s ? "scripted" : "input"]++;
          const sent = this.clock.inside(KIND.input, this.n, this.inStep++, () => send(input));
          if (!sent) lost.add(input.to);
        }
      }
      if (this.n >= m.step) break;
      this.advance();
      compare();
      if (this.n % AT_ONCE === 0) await pause();
    }
    for (const x of lost) this.warnings.add(`${x}, which an event went to, isn't in the page.`);
    const seesSize = m.log.some((e) => "input" in e && "clientX" in e.input.f);
    const [w, h] = m.start.size;
    if (seesSize && (innerWidth !== w || innerHeight !== h) && !m.log.some((e) => "size" in e)) {
      this.warnings.add(
        `The page is ${innerWidth} × ${innerHeight} now and was ${w} × ${h}, so clicks may land elsewhere.`,
      );
    }
    const end = differences(new Map(m.end), this.read());
    if (end.length > 0 && !parts) {
      const old = new Set(start.map((d) => d.path));
      const fresh = end.filter((d) => !old.has(d.path));
      if (fresh.length > 0) parts = between(same, this.n, fresh);
    }
    const i = firstOther(m.kept, this.kept);
    const note = i < 0 ? undefined : { was: m.kept[i] ?? null, now: this.kept[i] ?? null };
    const { time, step } = this.status();
    const all = { moment: m.name, time, step, same: end.length === 0 && !parts && !note };
    const more = { ...(start.length ? { start: brief(start) } : {}), ...(parts ? { parts } : {}) };
    const r = { ...all, ...more, ...(note ? { note } : {}) };
    return { ...r, text: inWords(r, start.length) };
  }

  private resize(size: [number, number]) {
    this.write({ n: this.n, size });
    const frame = task?.ready ? (window.frameElement as HTMLElement | null) : null;
    if (frame) Object.assign(frame.style, { width: `${size[0]}px`, height: `${size[1]}px` });
    window.dispatchEvent(new Event("resize"));
  }

  // --- Tests in a copy --------------------------------------------------------------------

  run(options: RunOptions & { seeds: number[] }, fn: RunFunction): Promise<RunResult[]>;
  run(options: RunOptions, fn: RunFunction): Promise<RunResult>;
  async run(options: RunOptions, fn: RunFunction): Promise<RunResult | RunResult[]> {
    this.needsDev();
    if (typeof fn !== "function")
      throw new Error("run needs options and a function: run({}, (rt) => …).");
    const { from, seed = 1, seeds, saves = "empty", data } = options;
    const moment = from === undefined ? undefined : await shelf.get(from);
    if (from !== undefined && !moment) throw new Error(`There is no moment "${from}".`);
    const one = (s: number) =>
      this.inCopy(
        { start: moment?.start ?? this.fresh(s, saves), ...(moment ? { moment } : {}) },
        fn,
        data,
      );
    if (!seeds) return one(seed);
    if (moment) throw new Error("A moment has its own seed: leave out seeds, or from.");
    const out: RunResult[] = [];
    for (const s of seeds) out.push(await one(s));
    return out;
  }

  private async inCopy(t: Task, fn: RunFunction, data: unknown): Promise<RunResult> {
    return this.copy(t, async (rt, page) => {
      const replay = rt.replayed ? { replay: rt.replayed } : {};
      // Made anew in the copy, so the names in it mean the copy's things.
      const inside = page.eval(`(${fn.toString()})`) as RunFunction;
      try {
        const result = plain(await inside(rt, data as never), 6);
        return { ...rt.status(), ...replay, result };
      } catch (e) {
        // An error of the copy's isn't an `Error` of this page's.
        const { name, message: why = String(e) } = (e ?? {}) as { name?: string; message?: string };
        const hint =
          name === "ReferenceError"
            ? " (the function runs in a copy of the page: give it what it needs with `data`)"
            : "";
        return { ...rt.status(), ...replay, result: null, error: why + hint };
      }
    });
  }

  /** Loads the page once more, hidden, as `t` says, and takes it away after `work`. */
  private async copy<R>(
    t: Task,
    work: (rt: GameRuntime, page: { eval: (code: string) => unknown }) => R | Promise<R>,
  ): Promise<R> {
    if (task?.ready) throw new Error("This is a copy already; start tests from the page itself.");
    const frame = document.createElement("iframe");
    const [w, h] = t.start.size;
    frame.style.cssText =
      "position:fixed;left:-20000px;top:0;border:0;visibility:hidden;" +
      `width:${w}px;height:${h}px`;
    const still = this.held ? 1 : 0;
    this.quiet += still;
    try {
      const rt = await new Promise<GameRuntime>((ready, no) => {
        const failed = (why: string) => no(new Error(`The copy of the game didn't start: ${why}`));
        Object.assign(frame, { oxideGameTask: { ...t, ready, failed } satisfies Task });
        frame.src = location.href.replace(/#.*/, "");
        setTimeout(() => failed("it took more than a minute."), LOAD_MS);
        document.body.append(frame);
      });
      return await work(rt, frame.contentWindow as Window & { eval: (code: string) => unknown });
    } finally {
      this.quiet -= still;
      frame.remove();
    }
  }

  async check(): Promise<CheckResult> {
    this.needsDev();
    const things = this.game.entities?.() ?? [];
    const checked: string[] = [];
    const skipped: string[] = [];
    const findings: Finding[] = [];
    const look = (what: string, why: string | false, find: () => Finding[]) => {
      if (why) skipped.push(`${what}: ${why}`);
      else {
        checked.push(what);
        findings.push(...find());
      }
    };
    look("models", !things.length && "the game gives no entities", () => models(things));
    look("positions", false, () => positions(this.game, things));
    const noFloor = !this.game.walkable
      ? "the game gives no walkable(x, z)"
      : !things.length && "the game gives no entities";
    look("walls and reach", noFloor, () => floor(this.game, things));

    if (task?.ready) skipped.push("repeating the run: this is a copy already");
    else if (this.warnings.size) skipped.push(`repeating the run: ${[...this.warnings].join(" ")}`);
    else {
      checked.push("repeating the run");
      const wasHeld = this.held;
      this.stop();
      const m = this.capture("this run");
      if (!wasHeld) this.go();
      const again = (moment: Moment) =>
        this.copy({ start: m.start, moment }, (rt) => ({
          replay: rt.replayed as Replay,
          moment: rt.capture("the same run without drawing"),
        }));
      const first = await again(m);
      if (!first.replay.same) {
        const second = await again(first.moment);
        const chance = !second.replay.same;
        const { parts, note } = chance ? second.replay : first.replay;
        findings.push({
          kind: "repeat",
          ...(parts ? { parts } : {}),
          ...(note ? { note } : {}),
          text: chance
            ? "Two runs with the same seed and input differ, so something in the game can't be " +
              "repeated: a timer or a load that isn't the runtime's, or something the page keeps."
            : "The run on the screen differs from the same run without drawing. Something changed " +
              "the game outside its steps (drawing, setTimeout, the console), or its files " +
              "changed since the page loaded.",
        });
      }
    }
    return { ok: findings.length === 0, findings, checked, skipped };
  }
}

/** A command's arguments as they are written down. */
function asData(args: unknown[]): unknown[] {
  let given: unknown[] | null = null;
  try {
    given = JSON.parse(JSON.stringify(args)) as unknown[];
  } catch {
    // A loop.
  }
  const lost = (g: unknown[]) =>
    args.some((a) => typeof a === "function") || changes(leaves(args), leaves(g)).size > 0;
  if (!given || lost(given)) {
    throw new Error("A command's arguments are plain data: give an id, not the thing itself.");
  }
  return given;
}

const about = ({ name, time, step, seed, used, warnings }: Moment): MomentInfo => ({
  ...{ name, time, step, seed, used },
  ...(warnings ? { warnings } : {}),
});

const brief = (d: Difference[]) => d.slice(0, 8);
const between = (from: number, to: number, d: Difference[]) => ({
  after: round(from * STEP),
  before: round(to * STEP),
  changes: brief(d),
});

function firstOther(was: Note[], now: Note[]) {
  for (let i = 0; i < Math.max(was.length, now.length); i++) {
    if (JSON.stringify(was[i]) !== JSON.stringify(now[i])) return i;
  }
  return -1;
}

const say = (d: Difference) => `${d.path} ${JSON.stringify(d.was)} → ${JSON.stringify(d.now)}`;

function inWords(r: Omit<Replay, "text">, changed: number): string {
  const where = `The moment "${r.moment}" at ${r.time} s`;
  if (r.same) return `${where} came out exactly as before.`;
  const out = [`${where} came out differently.`];
  if (r.start) {
    const more = changed > 3 ? ` and ${changed - 3} more` : "";
    out.push(`Different from the start: ${r.start.slice(0, 3).map(say).join("; ")}${more}.`);
  }
  if (r.parts) {
    const { after, before, changes: c } = r.parts;
    out.push(
      `The runs part between ${after} s and ${before} s: ${c.slice(0, 3).map(say).join("; ")}.`,
    );
  } else if (r.start) out.push("Nothing else differs up to there.");
  if (r.note) {
    const one = (n: Note | null) => (n ? JSON.stringify(n) : "none");
    out.push(`First note that differs: ${one(r.note.was)} → ${one(r.note.now)}.`);
  }
  return out.join(" ");
}
