// The game's own time and chance. While a step, an input or a command runs, `Math.random`,
// `Date.now` and `performance.now` give the run's values; the rest of the page (drawing, loading,
// Oxide's tools) has the real ones.
import { numbersFor } from "./random";

export const STEP_MS = 1000 / 60;
export const KIND = { init: 0, step: 1, input: 2, command: 3 } as const;

export interface Start {
  seed: number;
  /** `Date.now()` and `performance.now()` when the run began. */
  date: number;
  now: number;
}

export class Clock {
  start: Start = { seed: 1, date: 0, now: 0 };
  private random: (() => number) | null = null;
  private ms = 0;
  private busy = 0;
  private readonly own = new Map<object, () => number>();
  private readonly timeout = window.setTimeout.bind(window);

  /** `performance.now()` as it was when the runtime was made. */
  readonly realNow = performance.now.bind(performance);

  /** Runs `fn` with the run's time and chance. */
  inside<T>(kind: number, step: number, index: number, fn: () => T): T {
    const before = { random: this.random, ms: this.ms };
    this.enter(kind, step, index);
    this.busy++;
    try {
      return fn();
    } finally {
      this.busy--;
      this.random = before.random;
      this.ms = before.ms;
    }
  }

  /** The same for as long as a promise takes. */
  async during(kind: number, fn: () => unknown) {
    this.enter(kind, 0, 0);
    this.busy++;
    try {
      await fn();
    } finally {
      this.busy--;
      this.random = null;
    }
  }

  /**
   * The same for the page's own event that is being handed out now. There is no moment after its
   * last listener to end it at, so it ends with the next task; what else runs until then uses
   * numbers no one gets again.
   */
  forEvent(step: number, index: number) {
    this.enter(KIND.input, step, index);
    const mine = this.random;
    this.timeout(() => {
      if (this.random === mine) this.random = null;
    });
  }

  leave() {
    this.random = null;
  }

  /** Whether the game's own code is running in a step, a command or `init`. */
  get running() {
    return this.busy > 0;
  }

  private enter(kind: number, step: number, index: number) {
    this.random = numbersFor(this.start.seed, kind, step, index);
    this.ms = step * STEP_MS;
    this.put(Math, "random", () => this.random?.());
    this.put(Date, "now", () => (this.random ? Math.floor(this.start.date + this.ms) : undefined));
    this.put(performance, "now", () => (this.random ? this.start.now + this.ms : undefined));
  }

  /**
   * Puts our function in the place of `on[name]`. Oxide's recordings put theirs there too; then
   * ours goes around it, and the one it already goes around stays as it is.
   */
  private put(on: object, name: "random" | "now", value: () => number | undefined) {
    const there = (on as Record<string, () => number>)[name] as () => number;
    if (there === this.own.get(on)) return;
    const real = there.bind(on);
    const mine = () => value() ?? real();
    this.own.set(on, mine);
    (on as Record<string, () => number>)[name] = mine;
  }
}
