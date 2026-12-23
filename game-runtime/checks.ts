// What `check()` looks at besides repeating the run.
import { placeOf, leaves } from "./state";
import type { Finding, GameOptions } from "./types";

/** The grid the floor is walked on, in metres, and how many cells are looked at at most. */
const CELL = 0.5;
const MAX_CELLS = 1_000_000;
const MODEL = /\.(glb|gltf|fbx|obj)(\?|$)/i;

/** Model files that didn't come. The browser's own list of loads leaves out ones like these. */
const failed = new Set<string>();
if (typeof window !== "undefined" && typeof window.fetch === "function") {
  const get = window.fetch.bind(window);
  window.fetch = async (what, how) => {
    const url = what instanceof Request ? what.url : String(what);
    const note = () => MODEL.test(url) && failed.add(new URL(url, location.href).href);
    try {
      const answer = await get(what, how);
      if (!answer.ok) note();
      return answer;
    } catch (e) {
      note();
      throw e;
    }
  };
}

type Any = Record<string, unknown>;
export const nameOf = (e: object, i: number): string | number => {
  const { id, name } = e as Any;
  return typeof id === "string" || typeof id === "number"
    ? id
    : typeof name === "string" && name
      ? name
      : i;
};

/** Models that didn't load, and things drawn with a stand-in or nothing. */
export function models(entities: object[]): Finding[] {
  const out: Finding[] = [];
  for (const url of failed) {
    const file = decodeURIComponent(new URL(url, location.href).pathname);
    out.push({ kind: "model", file, text: `${file} couldn't be loaded.` });
  }
  entities.forEach((e, i) => {
    const o = e as Any;
    const drawn = (o.object3d ?? o.object ?? o.mesh) as Drawn | undefined;
    if (!drawn?.isObject3D) return;
    let meshes = 0;
    let standIn = false;
    drawn.traverse((x) => {
      if (x.isMesh || x.isSprite) meshes++;
      if (x.userData?.placeholder) standIn = true;
    });
    const id = nameOf(e, i);
    if (standIn) out.push({ kind: "model", id, text: `"${id}" is drawn with a placeholder.` });
    else if (meshes === 0) out.push({ kind: "model", id, text: `"${id}" has nothing to draw.` });
  });
  return out;
}

interface Drawn {
  isObject3D?: boolean;
  isMesh?: boolean;
  isSprite?: boolean;
  userData?: { placeholder?: unknown };
  traverse: (fn: (o: Drawn) => void) => void;
}

/** Numbers that aren't numbers, and things outside the map. */
export function positions(g: GameOptions, entities: object[]): Finding[] {
  const out: Finding[] = [];
  const bad = [...leaves(g.state)].filter(([, v]) => v === "NaN").map(([k]) => k);
  if (bad.length > 0) {
    out.push({
      kind: "position",
      paths: bad.slice(0, 10),
      text: `Not a number: ${bad.slice(0, 10).join(", ")}${bad.length > 10 ? ` and ${bad.length - 10} more` : ""}.`,
    });
  }
  const edges = g.bounds?.();
  entities.forEach((e, i) => {
    const p = placeOf(e);
    const id = nameOf(e, i);
    if (!p) return;
    const { x, y = 0, z = 0 } = p;
    if (![x, y, z].every(Number.isFinite)) {
      out.push({ kind: "position", id, text: `"${id}" is at ${x}, ${y}, ${z}.` });
    } else if (edges && (x < edges[0] || z < edges[1] || x > edges[2] || z > edges[3])) {
      out.push({ kind: "position", id, x, z, text: `"${id}" is off the map, at x ${x}, z ${z}.` });
    }
  });
  return out;
}

/** Things inside walls, and things the first entity can't walk to. */
export function floor(g: GameOptions, entities: object[]): Finding[] {
  if (!g.walkable) return [];
  const on = g.walkable;
  const edges = g.bounds?.();
  const within = (x: number, z: number) =>
    !edges || (x >= edges[0] && z >= edges[1] && x <= edges[2] && z <= edges[3]);
  const walkable = (x: number, z: number) => within(x, z) && on(x, z);
  const out: Finding[] = [];
  const standing = entities.flatMap((e, i) => {
    const p = placeOf(e);
    // Those that are off the map are found by their position.
    if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.z) || !within(p.x, p.z as number))
      return [];
    return [{ id: nameOf(e, i), x: p.x, z: p.z as number }];
  });
  const places = g.places?.() ?? [];
  const inWall = new Set<unknown>();
  for (const p of [...standing, ...places]) {
    if (walkable(p.x, p.z)) continue;
    inWall.add(p);
    const { id, x, z } = p;
    out.push({ kind: "wall", id, x, z, text: `"${id}" is inside a wall, at x ${x}, z ${z}.` });
  }
  const [from, ...others] = standing;
  if (!from || inWall.has(from)) return out;
  const reached = reach(walkable, from);
  for (const p of [...others, ...places]) {
    if (inWall.has(p) || reached(p.x, p.z)) continue;
    const { id, x, z } = p;
    out.push({
      kind: "reach",
      id,
      x,
      z,
      text: `"${from.id}" can't walk to "${id}", at x ${x}, z ${z}.`,
    });
  }
  return out;
}

/** Walks the floor from a point; says whether another one was come by. */
function reach(walkable: (x: number, z: number) => boolean, from: { x: number; z: number }) {
  const seen = new Set<string>(["0,0"]);
  const open: [number, number][] = [[0, 0]];
  for (let next = open.pop(); next && seen.size < MAX_CELLS; next = open.pop()) {
    const [c, r] = next;
    for (const [dc, dr] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ] as const) {
      const key = `${c + dc},${r + dr}`;
      if (seen.has(key)) continue;
      // Half-way too, so a thin wall between two cells counts.
      const x = from.x + c * CELL;
      const z = from.z + r * CELL;
      if (!walkable(x + (dc * CELL) / 2, z + (dr * CELL) / 2)) continue;
      if (!walkable(x + dc * CELL, z + dr * CELL)) continue;
      seen.add(key);
      open.push([c + dc, r + dr]);
    }
  }
  return (x: number, z: number) => {
    const c = (x - from.x) / CELL;
    const r = (z - from.z) / CELL;
    return [Math.floor(c), Math.ceil(c)].some((a) =>
      [Math.floor(r), Math.ceil(r)].some((b) => seen.has(`${a},${b}`)),
    );
  };
}
