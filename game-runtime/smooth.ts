// Drawing between two steps: the game moves 60 times a second, the screen may show more. Only
// the objects' matrices are changed, and only while drawing, so the game never sees it.
import type { Movable } from "./types";

interface Seen {
  was: number[];
  now: number[];
}

/** A turn further than this in one step (cosine), or a jump in metres, isn't movement. */
const SAME_WAY = 0.5;
const JUMP = 2;

export class Smooth {
  private seen = new Map<Movable, Seen>();

  constructor(private readonly list: () => (Movable | [Movable, Movable])[]) {}

  /** After each step. */
  stepped() {
    const next = new Map<Movable, Seen>();
    for (const x of this.list()) {
      const o = Array.isArray(x) ? x[0] : x;
      if (!o) continue;
      o.updateMatrix();
      const now = [...o.matrix.elements];
      next.set(o, { was: this.seen.get(o)?.now ?? now, now });
    }
    this.seen = next;
  }

  /** Runs `draw` with everything where it is between the last two steps. */
  draw(between: number, draw: () => void) {
    const moved: [Movable, boolean][] = [];
    const place = (o: Movable, m: number[]) => {
      moved.push([o, o.matrixAutoUpdate]);
      o.matrixAutoUpdate = false;
      o.matrixWorldNeedsUpdate = true;
      for (let i = 0; i < 16; i++) o.matrix.elements[i] = m[i] as number;
    };
    for (const x of this.list()) {
      const [o, leader] = Array.isArray(x) ? x : [x, x];
      const s = leader && this.seen.get(leader);
      const own = o && this.seen.get(o);
      if (!s || !own) continue;
      if (jumped(s)) continue;
      const along = o !== leader;
      const m = own.now.map((n, i) =>
        !along ? mid(s, i, between) : i >= 12 && i < 15 ? n + mid(s, i, between) - s.now[i]! : n,
      );
      place(o, m);
    }
    try {
      draw();
    } finally {
      for (const [o, auto] of moved) {
        o.matrixAutoUpdate = auto;
        o.matrixWorldNeedsUpdate = true;
      }
    }
  }
}

const mid = (s: Seen, i: number, t: number) =>
  (s.was[i] as number) + ((s.now[i] as number) - (s.was[i] as number)) * t;

function jumped({ was, now }: Seen): boolean {
  const n = (m: number[], i: number) => m[i] as number;
  const far = Math.hypot(...[12, 13, 14].map((i) => n(now, i) - n(was, i)));
  if (far > JUMP) return true;
  return [0, 4, 8].some((c) => {
    const dot = [0, 1, 2].reduce((d, i) => d + n(was, c + i) * n(now, c + i), 0);
    const size = [was, now].map((m) => Math.hypot(n(m, c), n(m, c + 1), n(m, c + 2)));
    return dot < SAME_WAY * (size[0] as number) * (size[1] as number);
  });
}
