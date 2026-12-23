// Reading a game's state: plain data only, whatever else hangs in it.
import type { Difference } from "./types";

export type Leaf = string | number | boolean | null;
/** Every value of a state by its path. */
export type Leaves = Map<string, Leaf>;

/** More values than this aren't compared. */
const MAX_LEAVES = 20_000;
const MAX_DEPTH = 12;

type Any = Record<string, unknown>;

const isPlain = (v: object) => {
  const p: unknown = Object.getPrototypeOf(v);
  return p === null || p === Object.prototype || Object.getPrototypeOf(p as object) === null;
};

/** three.js' small number types, as plain data. */
function numbers(v: Any): unknown {
  if (v.isEuler) return { x: v.x, y: v.y, z: v.z };
  if (v.isVector2) return { x: v.x, y: v.y };
  if (v.isVector3) return { x: v.x, y: v.y, z: v.z };
  if (v.isVector4 || v.isQuaternion) return { x: v.x, y: v.y, z: v.z, w: v.w };
  if (v.isColor) return { r: v.r, g: v.g, b: v.b };
  if (v.isMatrix3 || v.isMatrix4) return [...(v.elements as number[])];
  return undefined;
}

/**
 * Things that aren't the game's data: page elements, three.js objects (each says what it is with
 * an `is…` field), a physics engine's handles, promises, modules.
 */
function foreign(v: object): boolean {
  if (Array.isArray(v) || ArrayBuffer.isView(v)) return false;
  const o = v as Any;
  if (typeof o.nodeType === "number" || o.window === v) return true;
  if (v instanceof WeakMap || v instanceof WeakSet || v instanceof Promise) return true;
  if ((v as { [Symbol.toStringTag]?: string })[Symbol.toStringTag] === "Module") return true;
  if (isPlain(v) || numbers(o) !== undefined) return false;
  if ("__wbg_ptr" in o || "raw" in o || "rawSet" in o) return true;
  for (const k in o) {
    if (/^is[A-Z]/.test(k) && o[k] === true) return true;
    const inner = o[k];
    if (isObject(inner) && ("__wbg_ptr" in inner || "raw" in inner)) return true;
  }
  return false;
}

/** The fields of a value that hold data, or null when it is a leaf itself. */
function fields(v: object): [string, unknown][] | null {
  if (v instanceof Map) return [...v].map(([k, x]) => [String(k), x]);
  if (v instanceof Set) return [...v].map((x, i) => [String(i), x]);
  if (v instanceof Date || ArrayBuffer.isView(v)) return null;
  const small = numbers(v as Any);
  return Object.entries((small as object | undefined) ?? v);
}

const isData = (v: unknown) =>
  typeof v !== "function" && typeof v !== "symbol" && !(isObject(v) && foreign(v));
export const isObject = (v: unknown): v is object => typeof v === "object" && v !== null;

/** A list of numbers as one value: its length and a hash. */
function digest(v: ArrayBufferView): string {
  const b = new Uint8Array(v.buffer, v.byteOffset, v.byteLength);
  let h = 0x811c9dc5;
  for (const x of b) h = Math.imul(h ^ x, 0x01000193);
  return `(${b.length} bytes, ${(h >>> 0).toString(16)})`;
}

const leaf = (v: unknown): Leaf => {
  if (typeof v === "number") return Number.isFinite(v) ? v : String(v);
  if (typeof v === "string" || typeof v === "boolean" || v === null) return v;
  if (v instanceof Date) return `Date ${v.getTime()}`;
  if (ArrayBuffer.isView(v)) return digest(v);
  return String(v);
};

/** Every value of a state. Loops are left out. */
export function leaves(state: object): Leaves {
  const out: Leaves = new Map();
  const around = new Set<object>();
  const walk = (v: unknown, path: string, depth: number) => {
    if (out.size >= MAX_LEAVES || !isData(v)) return;
    const inner = isObject(v) ? fields(v) : null;
    if (inner === null || !isObject(v)) {
      out.set(path, leaf(v));
      return;
    }
    if (around.has(v) || depth > MAX_DEPTH) return;
    around.add(v);
    // So an emptied list isn't the same as one that was never there.
    if (Array.isArray(v)) out.set(`${path}.length`, v.length);
    for (const [k, x] of inner) walk(x, path ? `${path}.${k}` : k, depth + 1);
    around.delete(v);
  };
  walk(state, "", 0);
  return out;
}

/** What changed from `was` to `now`; a value that went is `undefined`. */
export function changes(was: Leaves, now: Leaves): Map<string, Leaf | undefined> {
  const out = new Map<string, Leaf | undefined>();
  for (const [k, v] of now) if (!was.has(k) || was.get(k) !== v) out.set(k, v);
  for (const k of was.keys()) if (!now.has(k)) out.set(k, undefined);
  return out;
}

export function differences(was: Leaves, now: Leaves): Difference[] {
  return [...changes(was, now)].map(([path, v]) => ({ path, was: was.get(path), now: v }));
}

/** A value as plain data to look at, `depth` levels deep, with what is deeper only counted. */
export function plain(v: unknown, depth: number, around: object[] = []): unknown {
  if (!isObject(v)) {
    if (typeof v === "function") return "(function)";
    return typeof v === "number" ? round(v) : v === undefined ? undefined : leaf(v);
  }
  if (around.includes(v)) return "(loop)";
  if (foreign(v)) return `(${v.constructor?.name || "object"})`;
  const inner = fields(v);
  if (inner === null) return leaf(v);
  const kept = inner.filter(([, x]) => isData(x));
  const list = Array.isArray(v) || v instanceof Set;
  if (depth <= 0 && kept.length > 0)
    return list ? `(${kept.length} items)` : `(${kept.length} fields)`;
  const next = kept.map(([k, x]) => [k, plain(x, depth - 1, [...around, v])] as const);
  return list ? next.map(([, x]) => x) : Object.fromEntries(next);
}

/** Enough digits to read, not to compare. */
export const round = (n: number) =>
  Number.isFinite(n) ? Math.round(n * 1000) / 1000 : (String(n) as unknown as number);

/** The value at a path like "enemies.0.pos". Says what there is when it isn't there. */
export function at(state: object, path: string): unknown {
  let v: unknown = state;
  const keys = path
    .replace(/\[(\w+)\]/g, ".$1")
    .split(".")
    .filter(Boolean);
  for (const [i, k] of keys.entries()) {
    const inside = isObject(v)
      ? v instanceof Map || v instanceof Set
        ? new Map(fields(v))
        : new Map(Object.entries(v as Any))
      : new Map<string, unknown>();
    if (!inside.has(k) && !(isObject(v) && k in v)) {
      const here = keys.slice(0, i).join(".") || "the state";
      const has = [...inside.keys()].slice(0, 30).join(", ") || "nothing";
      throw new Error(`There is no "${k}" in ${here}. It has: ${has}.`);
    }
    v = inside.has(k) ? inside.get(k) : (v as Any)[k];
  }
  return v;
}

/** Where a thing stands: its own numbers, or those of the object it is drawn with. */
export function placeOf(e: object): { x: number; y?: number; z?: number } | null {
  const o = e as Any;
  const drawn = ["object3d", "object", "mesh"].map((k) => (o[k] as Any | undefined)?.position);
  for (const p of [o.pos, o.position, o, ...drawn]) {
    if (isObject(p) && "x" in p && ("y" in p || "z" in p)) {
      const { x, y, z } = p as { x: number; y?: number; z?: number };
      return { x, ...(y === undefined ? {} : { y }), ...(z === undefined ? {} : { z }) };
    }
  }
  return null;
}
