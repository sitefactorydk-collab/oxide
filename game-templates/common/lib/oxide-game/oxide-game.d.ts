/** What a game gives the runtime. Only `state` and `update` are needed. */
export interface GameOptions {
  /** The game's state. Plain data in it is read; 3D objects, page elements and functions aren't. */
  state: object;
  /** Sets the game up, after its files have loaded. Runs once, before the first step. */
  init?: () => void | Promise<void>;
  /** Moves the game on by one step. `dt` is always 1/60 (seconds). */
  update: (dt: number) => void;
  /** Draws. `between` (0 to 1) is how far the time is between the last step and the next. */
  render?: (between: number) => void;
  /**
   * The three.js objects that move, the camera too: they are drawn between two steps, so
   * movement is smooth on every screen. `[a, b]` moves `a` along with `b`. The objects' own
   * positions don't change.
   */
  smooth?: () => (Movable | [Movable, Movable])[];
  /** What a test may tell the game to do: `rt.do(name, ...)`. Arguments are plain data. */
  commands?: Record<string, (...args: never[]) => unknown>;
  /** What a test may ask the game: `rt.ask(name, ...)`. A question changes nothing. */
  questions?: Record<string, (...args: never[]) => unknown>;
  /** Everything that stands somewhere, the player first. */
  entities?: () => object[];
  /** Whether something can stand at a point of the floor. For `check()`. */
  walkable?: (x: number, z: number) => boolean;
  /** Places that must be reachable (exits, items, spawn points). For `check()`. */
  places?: () => Place[];
  /** The map's edges: [smallest x, smallest z, largest x, largest z]. For `check()`. */
  bounds?: () => [number, number, number, number];
}
/** The part of a three.js object that smooth drawing uses. */
export interface Movable {
  matrix: {
    elements: number[];
  };
  matrixAutoUpdate: boolean;
  matrixWorldNeedsUpdate: boolean;
  updateMatrix: () => void;
}
export interface Place {
  id: string | number;
  x: number;
  z: number;
}
/** Where a run is. */
export interface Status {
  /** Seconds since the start, in the game's own time. */
  time: number;
  step: number;
  /** Nothing moves until `go()` or the next `step()`. */
  held: boolean;
  seed: number;
  /** Whether this is a test: what it saves is thrown away. */
  test: boolean;
  /** What moved the game: commands, or real keys and mouse. */
  used: string;
  /** Things that keep the run from being repeated. */
  warnings?: string[];
}
export interface UntilResult extends Status {
  /** Whether the condition became true. */
  met: boolean;
  /** It was true before the first step, so it proves nothing. */
  alreadyTrue: boolean;
  /** How long it took, in milliseconds of game time. */
  ms: number;
  /** When it gave up: the latest notes, which may say why. */
  lastNotes?: Note[];
}
export interface Note {
  /** Seconds since the start. */
  time: number;
  step: number;
  what: string;
  [detail: string]: unknown;
}
export interface Difference {
  path: string;
  was: unknown;
  now: unknown;
}
/** How a repeated run compares with the one the moment was saved in. */
export interface Replay {
  moment: string;
  time: number;
  step: number;
  /** Every value is the same. */
  same: boolean;
  /** What was different before the first step: changed code or numbers. */
  start?: Difference[];
  /** Where the runs part after that. */
  parts?: {
    after: number;
    before: number;
    changes: Difference[];
  };
  /** The first note that differs, with its own time. */
  note?: {
    was: Note | null;
    now: Note | null;
  };
  /** All of it in one sentence. */
  text: string;
}
export interface MomentInfo {
  name: string;
  time: number;
  step: number;
  seed: number;
  used: string;
  warnings?: string[];
}
export interface RunOptions {
  /** A moment to start from. Without it, the run starts at the beginning. */
  from?: string;
  /** The seed for a run from the beginning (default 1). */
  seed?: number;
  /** One run for each of these seeds. */
  seeds?: number[];
  /** What a run from the beginning finds saved: nothing ("empty") or the player's own save. */
  saves?: "empty" | "current";
  /** Plain data for the function's second argument. */
  data?: unknown;
}
export interface RunResult extends Status {
  /** What the function returned. */
  result: unknown;
  /** The error that ended it. */
  error?: string;
  /** With `from`: whether the moment came out as it was. */
  replay?: Replay;
}
export interface Finding {
  kind: "repeat" | "model" | "position" | "wall" | "reach";
  text: string;
  [detail: string]: unknown;
}
export interface CheckResult {
  ok: boolean;
  findings: Finding[];
  /** What was looked at. */
  checked: string[];
  /** What couldn't be looked at, and why. */
  skipped: string[];
}
export interface Runtime {
  /** Runs `init`, then the game. `dev: false` leaves the tools out, for a finished game. */
  start(options?: { dev?: boolean }): Promise<void>;
  /** Calls `fn` after `ms` of game time. Returns a function that cancels it. */
  after(ms: number, fn: () => void): () => void;
  /** Notes a decision and its reason, for `notes()`. */
  note(what: string, details?: Record<string, unknown>): void;
  /** Where the run is. */
  status(): Status;
  /** Stops the game's time. */
  hold(): Status;
  /** Lets it run on. */
  go(): Status;
  /** Holds the game and runs `n` steps (60 are a second) at once, without drawing. */
  step(n?: number): Status;
  /** Holds the game and runs it without drawing until `test()` is true. */
  runUntil(test: () => unknown, maxMs?: number): Promise<UntilResult>;
  /** Runs one of the game's commands. */
  do(name: string, ...args: unknown[]): unknown;
  /** Asks one of the game's questions. */
  ask(name: string, ...args: unknown[]): unknown;
  /** Part of the state: "player.life", "enemies.0". Without a path, an overview. */
  look(path?: string, depth?: number): unknown;
  /** Everything that stands somewhere. */
  entities(): Record<string, unknown>[];
  /** What is within `distance` of an entity, nearest first. */
  near(id: string | number, distance: number): Record<string, unknown>[];
  /** The latest notes (default 20): all of them, or those called `what`. */
  notes(what?: string, last?: number): Note[];
  /** The last `last` notes, whatever they are called. */
  notes(last: number): Note[];
  /** Keeps how the game got here under a name. */
  moment(name: string): Promise<MomentInfo>;
  /** The moments kept, oldest first. */
  moments(): Promise<MomentInfo[]>;
  /** Reloads the page and repeats the game up to a moment, then holds it there. */
  goTo(name: string): Promise<string>;
  /** Reloads the page and starts a test from the beginning, held at the first step. */
  restart(options?: { seed?: number; saves?: "empty" | "current" }): Promise<string>;
  /** After `goTo`: how the repeated run compares. */
  replayed: Replay | null;
  /**
   * Tests in a hidden copy of the page, so the game on the screen isn't touched. `fn` runs inside
   * the copy: it gets the copy's runtime, sees the page's globals, and nothing from around it.
   */
  run(
    options: RunOptions & {
      seeds: number[];
    },
    fn: RunFunction,
  ): Promise<RunResult[]>;
  run(options: RunOptions, fn: RunFunction): Promise<RunResult>;
  /** Looks for faults: runs that can't be repeated, models, positions, walls, reach. */
  check(): Promise<CheckResult>;
}
export type RunFunction = (rt: Runtime, data: never) => unknown;

/** Makes the runtime of this page's game. Call `start()` when the game's files have loaded. */
export declare function createRuntime(options: GameOptions): Runtime;
/** Notes a decision and its reason, from anywhere in the game: `note("attack", { result, because })`. */
export declare function note(what: string, details?: Record<string, unknown>): void;
/** Calls `fn` after `ms` of game time, instead of `setTimeout`. Returns a function that cancels it. */
export declare function after(ms: number, fn: () => void): () => void;
/** `performance.now()` as it really is, to time code with: in steps the game's own time stands in. */
export declare function realNow(): number;
