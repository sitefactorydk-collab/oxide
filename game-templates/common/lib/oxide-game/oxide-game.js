// Oxide Game Runtime (MIT, see LICENSE). How to use it: GAME-RUNTIME.md
const MAX_LEAVES = 2e4;
const MAX_DEPTH = 12;
const isPlain = (v) => {
  const p = Object.getPrototypeOf(v);
  return p === null || p === Object.prototype || Object.getPrototypeOf(p) === null;
};
function numbers(v) {
  if (v.isEuler) return { x: v.x, y: v.y, z: v.z };
  if (v.isVector2) return { x: v.x, y: v.y };
  if (v.isVector3) return { x: v.x, y: v.y, z: v.z };
  if (v.isVector4 || v.isQuaternion) return { x: v.x, y: v.y, z: v.z, w: v.w };
  if (v.isColor) return { r: v.r, g: v.g, b: v.b };
  if (v.isMatrix3 || v.isMatrix4) return [...v.elements];
  return void 0;
}
function foreign(v) {
  if (Array.isArray(v) || ArrayBuffer.isView(v)) return false;
  const o = v;
  if (typeof o.nodeType === "number" || o.window === v) return true;
  if (v instanceof WeakMap || v instanceof WeakSet || v instanceof Promise) return true;
  if (v[Symbol.toStringTag] === "Module") return true;
  if (isPlain(v) || numbers(o) !== void 0) return false;
  if ("__wbg_ptr" in o || "raw" in o || "rawSet" in o) return true;
  for (const k in o) {
    if (/^is[A-Z]/.test(k) && o[k] === true) return true;
    const inner = o[k];
    if (isObject(inner) && ("__wbg_ptr" in inner || "raw" in inner)) return true;
  }
  return false;
}
function fields(v) {
  if (v instanceof Map) return [...v].map(([k, x]) => [String(k), x]);
  if (v instanceof Set) return [...v].map((x, i) => [String(i), x]);
  if (v instanceof Date || ArrayBuffer.isView(v)) return null;
  const small = numbers(v);
  return Object.entries(small ?? v);
}
const isData = (v) =>
  typeof v !== "function" && typeof v !== "symbol" && !(isObject(v) && foreign(v));
const isObject = (v) => typeof v === "object" && v !== null;
function digest(v) {
  const b = new Uint8Array(v.buffer, v.byteOffset, v.byteLength);
  let h = 2166136261;
  for (const x of b) h = Math.imul(h ^ x, 16777619);
  return `(${b.length} bytes, ${(h >>> 0).toString(16)})`;
}
const leaf = (v) => {
  if (typeof v === "number") return Number.isFinite(v) ? v : String(v);
  if (typeof v === "string" || typeof v === "boolean" || v === null) return v;
  if (v instanceof Date) return `Date ${v.getTime()}`;
  if (ArrayBuffer.isView(v)) return digest(v);
  return String(v);
};
function leaves(state) {
  const out = /* @__PURE__ */ new Map();
  const around = /* @__PURE__ */ new Set();
  const walk = (v, path, depth) => {
    if (out.size >= MAX_LEAVES || !isData(v)) return;
    const inner = isObject(v) ? fields(v) : null;
    if (inner === null || !isObject(v)) {
      out.set(path, leaf(v));
      return;
    }
    if (around.has(v) || depth > MAX_DEPTH) return;
    around.add(v);
    if (Array.isArray(v)) out.set(`${path}.length`, v.length);
    for (const [k, x] of inner) walk(x, path ? `${path}.${k}` : k, depth + 1);
    around.delete(v);
  };
  walk(state, "", 0);
  return out;
}
function changes(was, now) {
  const out = /* @__PURE__ */ new Map();
  for (const [k, v] of now) if (!was.has(k) || was.get(k) !== v) out.set(k, v);
  for (const k of was.keys()) if (!now.has(k)) out.set(k, void 0);
  return out;
}
function differences(was, now) {
  return [...changes(was, now)].map(([path, v]) => ({ path, was: was.get(path), now: v }));
}
function plain(v, depth, around = []) {
  if (!isObject(v)) {
    if (typeof v === "function") return "(function)";
    return typeof v === "number" ? round(v) : v === void 0 ? void 0 : leaf(v);
  }
  if (around.includes(v)) return "(loop)";
  if (foreign(v)) return `(${v.constructor?.name || "object"})`;
  const inner = fields(v);
  if (inner === null) return leaf(v);
  const kept = inner.filter(([, x]) => isData(x));
  const list = Array.isArray(v) || v instanceof Set;
  if (depth <= 0 && kept.length > 0)
    return list ? `(${kept.length} items)` : `(${kept.length} fields)`;
  const next = kept.map(([k, x]) => [k, plain(x, depth - 1, [...around, v])]);
  return list ? next.map(([, x]) => x) : Object.fromEntries(next);
}
const round = (n) => (Number.isFinite(n) ? Math.round(n * 1e3) / 1e3 : String(n));
function at(state, path) {
  let v = state;
  const keys = path
    .replace(/\[(\w+)\]/g, ".$1")
    .split(".")
    .filter(Boolean);
  for (const [i, k] of keys.entries()) {
    const inside = isObject(v)
      ? v instanceof Map || v instanceof Set
        ? new Map(fields(v))
        : new Map(Object.entries(v))
      : /* @__PURE__ */ new Map();
    if (!inside.has(k) && !(isObject(v) && k in v)) {
      const here = keys.slice(0, i).join(".") || "the state";
      const has = [...inside.keys()].slice(0, 30).join(", ") || "nothing";
      throw new Error(`There is no "${k}" in ${here}. It has: ${has}.`);
    }
    v = inside.has(k) ? inside.get(k) : v[k];
  }
  return v;
}
function placeOf(e) {
  const o = e;
  const drawn = ["object3d", "object", "mesh"].map((k) => o[k]?.position);
  for (const p of [o.pos, o.position, o, ...drawn]) {
    if (isObject(p) && "x" in p && ("y" in p || "z" in p)) {
      const { x, y, z } = p;
      return { x, ...(y === void 0 ? {} : { y }), ...(z === void 0 ? {} : { z }) };
    }
  }
  return null;
}
const CELL = 0.5;
const MAX_CELLS = 1e6;
const MODEL = /\.(glb|gltf|fbx|obj)(\?|$)/i;
const failed = /* @__PURE__ */ new Set();
if (typeof window !== "undefined" && typeof window.fetch === "function") {
  const get = window.fetch.bind(window);
  window.fetch = async (what, how) => {
    const url = what instanceof Request ? what.url : String(what);
    const note2 = () => MODEL.test(url) && failed.add(new URL(url, location.href).href);
    try {
      const answer = await get(what, how);
      if (!answer.ok) note2();
      return answer;
    } catch (e) {
      note2();
      throw e;
    }
  };
}
const nameOf = (e, i) => {
  const { id, name } = e;
  return typeof id === "string" || typeof id === "number"
    ? id
    : typeof name === "string" && name
      ? name
      : i;
};
function models(entities) {
  const out = [];
  for (const url of failed) {
    const file = decodeURIComponent(new URL(url, location.href).pathname);
    out.push({ kind: "model", file, text: `${file} couldn't be loaded.` });
  }
  entities.forEach((e, i) => {
    const o = e;
    const drawn = o.object3d ?? o.object ?? o.mesh;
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
function positions(g, entities) {
  const out = [];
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
function floor(g, entities) {
  if (!g.walkable) return [];
  const on = g.walkable;
  const edges = g.bounds?.();
  const within = (x, z) =>
    !edges || (x >= edges[0] && z >= edges[1] && x <= edges[2] && z <= edges[3]);
  const walkable = (x, z) => within(x, z) && on(x, z);
  const out = [];
  const standing = entities.flatMap((e, i) => {
    const p = placeOf(e);
    if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.z) || !within(p.x, p.z)) return [];
    return [{ id: nameOf(e, i), x: p.x, z: p.z }];
  });
  const places = g.places?.() ?? [];
  const inWall = /* @__PURE__ */ new Set();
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
function reach(walkable, from) {
  const seen = /* @__PURE__ */ new Set(["0,0"]);
  const open = [[0, 0]];
  for (let next = open.pop(); next && seen.size < MAX_CELLS; next = open.pop()) {
    const [c, r] = next;
    for (const [dc, dr] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ]) {
      const key = `${c + dc},${r + dr}`;
      if (seen.has(key)) continue;
      const x = from.x + c * CELL;
      const z = from.z + r * CELL;
      if (!walkable(x + (dc * CELL) / 2, z + (dr * CELL) / 2)) continue;
      if (!walkable(x + dc * CELL, z + dr * CELL)) continue;
      seen.add(key);
      open.push([c + dc, r + dr]);
    }
  }
  return (x, z) => {
    const c = (x - from.x) / CELL;
    const r = (z - from.z) / CELL;
    return [Math.floor(c), Math.ceil(c)].some((a) =>
      [Math.floor(r), Math.ceil(r)].some((b) => seen.has(`${a},${b}`)),
    );
  };
}
const mix = (h, n) => {
  h = Math.imul(h ^ (n | 0), 2654435761);
  return h ^ (h >>> 15);
};
function numbersFor(seed, kind, step, index = 0) {
  let a = mix(mix(49734321, seed), kind);
  let b = mix(mix(a, step), index);
  let c = mix(b, seed ^ step);
  let d = 1;
  const next = () => {
    const t = (((a + b) | 0) + d) | 0;
    d = (d + 1) | 0;
    a = b ^ (b >>> 9);
    b = (c + (c << 3)) | 0;
    c = (c << 21) | (c >>> 11);
    c = (c + t) | 0;
    return (t >>> 0) / 4294967296;
  };
  for (let i = 0; i < 12; i++) next();
  return next;
}
const STEP_MS = 1e3 / 60;
const KIND = { init: 0, step: 1, input: 2, command: 3 };
class Clock {
  start = { seed: 1, date: 0, now: 0 };
  random = null;
  ms = 0;
  busy = 0;
  own = /* @__PURE__ */ new Map();
  timeout = window.setTimeout.bind(window);
  /** `performance.now()` as it was when the runtime was made. */
  realNow = performance.now.bind(performance);
  /** Runs `fn` with the run's time and chance. */
  inside(kind, step, index, fn) {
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
  async during(kind, fn) {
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
  forEvent(step, index) {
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
  enter(kind, step, index) {
    this.random = numbersFor(this.start.seed, kind, step, index);
    this.ms = step * STEP_MS;
    this.put(Math, "random", () => this.random?.());
    this.put(Date, "now", () => (this.random ? Math.floor(this.start.date + this.ms) : void 0));
    this.put(performance, "now", () => (this.random ? this.start.now + this.ms : void 0));
  }
  /**
   * Puts our function in the place of `on[name]`. Oxide's recordings put theirs there too; then
   * ours goes around it, and the one it already goes around stays as it is.
   */
  put(on, name, value) {
    const there = on[name];
    if (there === this.own.get(on)) return;
    const real = there.bind(on);
    const mine = () => value() ?? real();
    this.own.set(on, mine);
    on[name] = mine;
  }
}
const MODIFIERS = ["ctrlKey", "shiftKey", "altKey", "metaKey"];
const KEY = ["key", "code", "location", "repeat", ...MODIFIERS];
const MOUSE = ["clientX", "clientY", "screenX", "screenY", "movementX", "movementY", "button"];
const POINTER = [
  ...[...MOUSE, "buttons", "detail", "pointerId", "pointerType", "isPrimary", "pressure"],
  ...MODIFIERS,
];
const WHEEL = [...POINTER, "deltaX", "deltaY", "deltaZ", "deltaMode"];
const over = (kind) => ["over", "out", "enter", "leave"].map((x) => kind + x);
const TYPES = {
  keydown: KEY,
  keyup: KEY,
  wheel: WHEEL,
  blur: [],
  focus: [],
  ...Object.fromEntries(
    [
      ...["pointerdown", "pointerup", "pointermove", "pointercancel"],
      ...["mousedown", "mouseup", "mousemove", "click", "dblclick", "auxclick", "contextmenu"],
      ...over("pointer"),
      ...over("mouse"),
    ].map((t) => [t, POINTER]),
  ),
};
const PRESS = /^(keydown|pointerdown|wheel)$/;
const isPress = (e) => PRESS.test(e.t);
function selectorOf(target) {
  if (target === document) return "document";
  if (!(target instanceof Element)) return "window";
  const parts = [];
  let e = target;
  while (e) {
    if (e.id) {
      parts.unshift(`#${CSS.escape(e.id)}`);
      break;
    }
    const parent = e.parentElement;
    if (!parent) {
      parts.unshift(":root");
      break;
    }
    parts.unshift(`:nth-child(${[...parent.children].indexOf(e) + 1})`);
    e = parent;
  }
  return parts.join(" > ");
}
const find = (to) =>
  to === "window" ? window : to === "document" ? document : document.querySelector(to);
function writeDown(e) {
  const from = e;
  const f = {};
  for (const k of TYPES[e.type] ?? []) {
    const v = from[k];
    if (v !== void 0 && v !== 0 && v !== false && v !== "") f[k] = v;
  }
  return { t: e.type, to: selectorOf(e.target), f, ...(e.isTrusted ? {} : { s: 1 }) };
}
function send(e) {
  const target = find(e.to);
  if (!target) return false;
  const inside = /enter$|leave$/.test(e.t);
  const how = { bubbles: !inside, cancelable: !inside, composed: true, view: window, ...e.f };
  const Type = e.t.startsWith("key")
    ? KeyboardEvent
    : e.t === "wheel"
      ? WheelEvent
      : e.t === "blur" || e.t === "focus"
        ? FocusEvent
        : /^pointer|click$|contextmenu/.test(e.t) && typeof PointerEvent === "function"
          ? PointerEvent
          : MouseEvent;
  target.dispatchEvent(new Type(e.t, how));
  return true;
}
function allowCapture() {
  for (const name of ["setPointerCapture", "releasePointerCapture"]) {
    const original = Element.prototype[name];
    if (typeof original !== "function") continue;
    Element.prototype[name] = function (id) {
      try {
        original.call(this, id);
      } catch {}
    };
  }
}
const SAME_WAY = 0.5;
const JUMP = 2;
class Smooth {
  constructor(list) {
    this.list = list;
  }
  list;
  seen = /* @__PURE__ */ new Map();
  /** After each step. */
  stepped() {
    const next = /* @__PURE__ */ new Map();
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
  draw(between2, draw) {
    const moved = [];
    const place = (o, m) => {
      moved.push([o, o.matrixAutoUpdate]);
      o.matrixAutoUpdate = false;
      o.matrixWorldNeedsUpdate = true;
      for (let i = 0; i < 16; i++) o.matrix.elements[i] = m[i];
    };
    for (const x of this.list()) {
      const [o, leader] = Array.isArray(x) ? x : [x, x];
      const s = leader && this.seen.get(leader);
      const own = o && this.seen.get(o);
      if (!s || !own) continue;
      if (jumped(s)) continue;
      const along = o !== leader;
      const m = own.now.map((n, i) =>
        !along ? mid(s, i, between2) : i >= 12 && i < 15 ? n + mid(s, i, between2) - s.now[i] : n,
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
const mid = (s, i, t) => s.was[i] + (s.now[i] - s.was[i]) * t;
function jumped({ was, now }) {
  const n = (m, i) => m[i];
  const far = Math.hypot(...[12, 13, 14].map((i) => n(now, i) - n(was, i)));
  if (far > JUMP) return true;
  return [0, 4, 8].some((c) => {
    const dot = [0, 1, 2].reduce((d, i) => d + n(was, c + i) * n(now, c + i), 0);
    const size = [was, now].map((m) => Math.hypot(n(m, c), n(m, c + 1), n(m, c + 2)));
    return dot < SAME_WAY * size[0] * size[1];
  });
}
function readSaves(from) {
  const out = {};
  if (!from) return out;
  for (let i = 0; i < from.length; i++) {
    const k = from.key(i);
    if (k !== null) out[k] = from.getItem(k) ?? "";
  }
  return out;
}
function pageStorage(kind) {
  try {
    return window[kind];
  } catch {
    return null;
  }
}
function memoryStorage(start) {
  const kept = new Map(Object.entries(start));
  const own = {
    getItem: (k) => kept.get(String(k)) ?? null,
    setItem: (k, v) => void kept.set(String(k), String(v)),
    removeItem: (k) => void kept.delete(String(k)),
    clear: () => kept.clear(),
    key: (i) => [...kept.keys()][i] ?? null,
  };
  return new Proxy(own, {
    get: (t, k) => (k === "length" ? kept.size : k in t ? Reflect.get(t, k) : kept.get(String(k))),
    set: (_, k, v) => (kept.set(String(k), String(v)), true),
    has: (t, k) => k in t || kept.has(String(k)),
    deleteProperty: (_, k) => (kept.delete(String(k)), true),
    ownKeys: () => [...kept.keys()],
    getOwnPropertyDescriptor: (_, k) =>
      kept.has(String(k))
        ? { value: kept.get(String(k)), writable: true, enumerable: true, configurable: true }
        : void 0,
  });
}
function useMemory(start) {
  const put = (name, value) =>
    Object.defineProperty(window, name, { configurable: true, get: () => value });
  put("localStorage", memoryStorage(start));
  put("sessionStorage", memoryStorage({}));
}
const DATABASE = "oxide-game";
const TABLE = "moments";
class Shelf {
  memory = /* @__PURE__ */ new Map();
  page = `${location.pathname} `;
  async table(mode, ask) {
    const done = (r) =>
      new Promise((ok, no) => {
        r.onsuccess = () => ok(r.result);
        r.onerror = () => no(r.error ?? new Error("The database refused."));
      });
    const open = indexedDB.open(DATABASE, 1);
    open.onupgradeneeded = () => open.result.createObjectStore(TABLE);
    const db = await done(open);
    try {
      return await done(ask(db.transaction(TABLE, mode).objectStore(TABLE)));
    } finally {
      db.close();
    }
  }
  async put(x) {
    this.memory.delete(x.name);
    this.memory.set(x.name, x);
    await this.table("readwrite", (t) => t.put(x, this.page + x.name)).catch(() => {});
  }
  async get(name) {
    const here = this.memory.get(name);
    if (here) return here;
    return this.table("readonly", (t) => t.get(this.page + name)).catch(() => void 0);
  }
  async all() {
    const range = () => IDBKeyRange.bound(this.page, `${this.page}￿`);
    const kept = await this.table("readonly", (t) => t.getAll(range())).catch(() => []);
    const all = new Map(kept.map((x) => [x.name, x]));
    for (const [k, x] of this.memory) all.set(k, x);
    return [...all.values()];
  }
}
const STEP = 1 / 60;
const MAX_FRAME_MS = 100;
const NEAR_MS = 1;
const TRACK_EVERY = 30;
const MAX_NOTES = 2e3;
const LAST_NOTES = 3;
const MAX_STEPS = 30 * 60 * 60;
const AT_ONCE = 60;
const LOAD_MS = 6e4;
const GO_KEY = "oxide-game:go";
const shelf = new Shelf();
const session = typeof window === "undefined" ? null : pageStorage("sessionStorage");
const task = (() => {
  if (typeof window === "undefined") return null;
  let given = null;
  try {
    given = window.frameElement?.oxideGameTask ?? null;
  } catch {}
  if (!given) {
    const kept = session?.getItem(GO_KEY);
    session?.removeItem(GO_KEY);
    if (kept) given = JSON.parse(kept);
  }
  if (given) useMemory(given.start.saves);
  return given;
})();
const savesAtStart = typeof window === "undefined" ? {} : readSaves(pageStorage("localStorage"));
const pause = () =>
  new Promise((done) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => {
      port1.close();
      done();
    };
    port2.postMessage(null);
  });
const message = (e) => (e instanceof Error ? e.message : String(e));
class GameRuntime {
  constructor(game) {
    this.game = game;
    this.smooth = game.smooth ? new Smooth(game.smooth) : null;
    for (const type of Object.keys(TYPES)) {
      window.addEventListener(type, (e) => this.heard(e), { capture: true, passive: true });
    }
    window.addEventListener("resize", () => this.resized(), { capture: true });
  }
  game;
  replayed = null;
  clock = new Clock();
  smooth;
  start_ = { seed: 1, date: 0, now: 0, saves: {}, size: [0, 0] };
  n = 0;
  dev = false;
  started = false;
  held = false;
  last = null;
  left = 0;
  /** While steps run at once there is nothing to look at. */
  quiet = 0;
  timers = [];
  order = 0;
  log = [];
  inStep = 0;
  counts = { commands: 0, input: 0, scripted: 0 };
  track = [];
  tracked = /* @__PURE__ */ new Map();
  kept = [];
  /** The state when the game was held, to see changes from outside. */
  sealed = null;
  warnings = /* @__PURE__ */ new Set();
  replaying = false;
  tooLong = false;
  async start({ dev = true } = {}) {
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
      window.oxideGame = this;
      if (task) await this.arrive(task);
      else this.smooth?.stepped();
    } catch (e) {
      task?.failed?.(message(e));
      throw e;
    }
    if (!task?.ready) requestAnimationFrame(this.frame);
    task?.ready?.(this);
  }
  beginning(seed, saves) {
    const now = Math.round(this.clock.realNow());
    return { seed, date: Date.now(), now, saves, size: [innerWidth, innerHeight] };
  }
  /** In a page loaded for a test: goes to the moment asked for and holds the game there. */
  async arrive(t) {
    allowCapture();
    const moment = t.moment ?? (t.name === void 0 ? void 0 : await shelf.get(t.name));
    if (t.name !== void 0 && !moment) throw new Error(`There is no moment "${t.name}".`);
    if (moment) {
      this.replayed = await this.replay(moment);
      if (!t.ready) console.info(this.replayed.text);
    }
    this.replaying = false;
    this.stop();
  }
  // --- Time ---------------------------------------------------------------------------
  frame = (now) => {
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
    const between2 = this.held ? 1 : this.left / STEP_MS;
    const draw = () => this.game.render?.(between2);
    if (this.smooth) this.smooth.draw(between2, draw);
    else draw();
  };
  advance() {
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
  letGo() {
    this.tooLong = true;
    this.log = [];
    this.track = [];
  }
  after(ms, fn) {
    const t = { at: this.n + Math.max(1, Math.round(ms / STEP_MS)), order: this.order++, fn };
    this.timers.push(t);
    return () => void (this.timers = this.timers.filter((x) => x !== t));
  }
  realNow() {
    return this.clock.realNow();
  }
  status() {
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
  async runUntil(test, maxMs = 1e4) {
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
    const lastNotes = met ? [] : this.notes(LAST_NOTES);
    return { met, alreadyTrue, ms, ...this.status(), ...(lastNotes.length ? { lastNotes } : {}) };
  }
  stop() {
    this.held = true;
    this.left = 0;
    this.smooth?.stepped();
    this.sealed = this.read();
  }
  release() {
    this.compareSealed();
    this.held = true;
    this.sealed = null;
  }
  /** While the game is held only commands and input may change it. */
  compareSealed() {
    if (!this.sealed) return;
    const [first] = changes(this.sealed, this.read()).keys();
    if (first === void 0) return;
    this.warnings.add(
      `${first} was changed from outside at ${round(this.n * STEP)} s, so this run can't be repeated. Change the game with do() instead.`,
    );
  }
  // --- What moves the game --------------------------------------------------------------
  write(e) {
    if (!this.tooLong) this.log.push(e);
  }
  do(name, ...args) {
    const command = this.game.commands?.[name];
    if (!command) throw new Error(`There is no command "${name}".${this.known("commands")}`);
    if (this.clock.running) return command(...args);
    const given = asData(args);
    if (!this.replaying) this.compareSealed();
    this.write({ n: this.n, do: name, with: given });
    this.counts.commands++;
    const result = this.clock.inside(KIND.command, this.n, this.inStep++, () => command(...given));
    if (this.held && !this.replaying) this.sealed = this.read();
    return plain(result, 3);
  }
  ask(name, ...args) {
    const question = this.game.questions?.[name];
    if (!question) throw new Error(`There is no question "${name}".${this.known("questions")}`);
    return plain(question(...args), 4);
  }
  known(what) {
    const names = Object.keys(this.game[what] ?? {});
    return names.length ? ` There are: ${names.join(", ")}.` : ` This game has no ${what}.`;
  }
  heard(e) {
    if (!this.dev || !this.started || this.replaying || this.clock.running) return;
    if (this.held && this.sealed) {
      this.compareSealed();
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
  resized() {
    if (!this.dev || !this.started || this.replaying || task?.ready) return;
    this.write({ n: this.n, size: [innerWidth, innerHeight] });
  }
  // --- Answers --------------------------------------------------------------------------
  note(what, details = {}) {
    if (!this.dev) return;
    const said = plain(details, 2);
    this.kept.push({ ...said, time: round(this.n * STEP), step: this.n, what });
    if (this.kept.length > MAX_NOTES) this.kept.shift();
  }
  notes(what, last = 20) {
    if (typeof what === "number") return this.notes(void 0, what);
    if (last <= 0) return [];
    return this.kept.filter((x) => what === void 0 || x.what === what).slice(-last);
  }
  look(path = "", depth = path ? 4 : 1) {
    return plain(at(this.game.state, path), depth);
  }
  entities() {
    return (this.game.entities?.() ?? []).map((e, i) => {
      const p = placeOf(e);
      return {
        id: nameOf(e, i),
        ...(p ? plain(p, 1) : {}),
        ...plain(e, 1),
      };
    });
  }
  near(id, distance) {
    const all = this.game.entities?.() ?? [];
    const me = all.findIndex((e, i) => String(nameOf(e, i)) === String(id));
    const from = placeOf(all[me] ?? {});
    if (!from) {
      const ids = all.map(nameOf).slice(0, 30).join(", ");
      throw new Error(`There is no entity "${id}" with a position. There are: ${ids || "none"}.`);
    }
    return this.entities()
      .flatMap((e, i) => {
        const p = i === me ? null : placeOf(all[i]);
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
  read() {
    return leaves(this.game.state);
  }
  keepTrack() {
    if (this.tooLong) return;
    const now = this.read();
    const found = changes(this.tracked, now);
    this.tracked = now;
    const set = [];
    const gone = [];
    for (const [k, v] of found) {
      if (v === void 0) gone.push(k);
      else set.push([k, v]);
    }
    this.track.push({ n: this.n, set, gone });
  }
  capture(name) {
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
  async moment(name) {
    this.needsDev();
    const m = this.capture(name);
    await shelf.put(m);
    return about(m);
  }
  async moments() {
    return (await shelf.all()).map(about);
  }
  needsDev() {
    if (!this.dev) throw new Error("The game was started without its tools (dev: false).");
  }
  async goTo(name) {
    this.needsDev();
    const m = await shelf.get(name);
    if (!m) {
      const names = (await shelf.all()).map((x) => `"${x.name}"`).join(", ") || "none";
      throw new Error(`There is no moment "${name}". There are: ${names}.`);
    }
    return this.reload({ start: m.start, name }, `the moment "${name}"`);
  }
  async restart({ seed = 1, saves = "empty" } = {}) {
    this.needsDev();
    return this.reload({ start: this.fresh(seed, saves) }, "a test from the beginning");
  }
  fresh(seed, saves) {
    return this.beginning(seed, saves === "current" ? readSaves(pageStorage("localStorage")) : {});
  }
  reload(t, what) {
    if (!session) throw new Error("This browser keeps nothing between two loads of the page.");
    session.setItem(GO_KEY, JSON.stringify(t));
    setTimeout(() => location.reload(), 50);
    return `The page loads again for ${what}. It is there when window.oxideGame?.status().test is true.`;
  }
  /** Repeats a moment's run from the first step. */
  async replay(m) {
    const was = /* @__PURE__ */ new Map();
    const tracks = [...m.track];
    let start = [];
    let parts;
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
    const lost = /* @__PURE__ */ new Set();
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
    const note2 = i < 0 ? void 0 : { was: m.kept[i] ?? null, now: this.kept[i] ?? null };
    const { time, step } = this.status();
    const all = { moment: m.name, time, step, same: end.length === 0 && !parts && !note2 };
    const more = { ...(start.length ? { start: brief(start) } : {}), ...(parts ? { parts } : {}) };
    const r = { ...all, ...more, ...(note2 ? { note: note2 } : {}) };
    return { ...r, text: inWords(r, start.length) };
  }
  resize(size) {
    this.write({ n: this.n, size });
    const frame = task?.ready ? window.frameElement : null;
    if (frame) Object.assign(frame.style, { width: `${size[0]}px`, height: `${size[1]}px` });
    window.dispatchEvent(new Event("resize"));
  }
  async run(options, fn) {
    this.needsDev();
    if (typeof fn !== "function")
      throw new Error("run needs options and a function: run({}, (rt) => …).");
    const { from, seed = 1, seeds, saves = "empty", data } = options;
    const moment = from === void 0 ? void 0 : await shelf.get(from);
    if (from !== void 0 && !moment) throw new Error(`There is no moment "${from}".`);
    const one = (s) =>
      this.inCopy(
        { start: moment?.start ?? this.fresh(s, saves), ...(moment ? { moment } : {}) },
        fn,
        data,
      );
    if (!seeds) return one(seed);
    if (moment) throw new Error("A moment has its own seed: leave out seeds, or from.");
    const out = [];
    for (const s of seeds) out.push(await one(s));
    return out;
  }
  async inCopy(t, fn, data) {
    return this.copy(t, async (rt, page) => {
      const replay = rt.replayed ? { replay: rt.replayed } : {};
      const inside = page.eval(`(${fn.toString()})`);
      try {
        const result = plain(await inside(rt, data), 6);
        return { ...rt.status(), ...replay, result };
      } catch (e) {
        const { name, message: why = String(e) } = e ?? {};
        const hint =
          name === "ReferenceError"
            ? " (the function runs in a copy of the page: give it what it needs with `data`)"
            : "";
        return { ...rt.status(), ...replay, result: null, error: why + hint };
      }
    });
  }
  /** Loads the page once more, hidden, as `t` says, and takes it away after `work`. */
  async copy(t, work) {
    if (task?.ready) throw new Error("This is a copy already; start tests from the page itself.");
    const frame = document.createElement("iframe");
    const [w, h] = t.start.size;
    frame.style.cssText = `position:fixed;left:-20000px;top:0;border:0;visibility:hidden;width:${w}px;height:${h}px`;
    const still = this.held ? 1 : 0;
    this.quiet += still;
    try {
      const rt = await new Promise((ready, no) => {
        const failed2 = (why) => no(new Error(`The copy of the game didn't start: ${why}`));
        Object.assign(frame, { oxideGameTask: { ...t, ready, failed: failed2 } });
        frame.src = location.href.replace(/#.*/, "");
        setTimeout(() => failed2("it took more than a minute."), LOAD_MS);
        document.body.append(frame);
      });
      return await work(rt, frame.contentWindow);
    } finally {
      this.quiet -= still;
      frame.remove();
    }
  }
  async check() {
    this.needsDev();
    const things = this.game.entities?.() ?? [];
    const checked = [];
    const skipped = [];
    const findings = [];
    const look = (what, why, find2) => {
      if (why) skipped.push(`${what}: ${why}`);
      else {
        checked.push(what);
        findings.push(...find2());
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
      const again = (moment) =>
        this.copy({ start: m.start, moment }, (rt) => ({
          replay: rt.replayed,
          moment: rt.capture("the same run without drawing"),
        }));
      const first = await again(m);
      if (!first.replay.same) {
        const second = await again(first.moment);
        const chance = !second.replay.same;
        const { parts, note: note2 } = chance ? second.replay : first.replay;
        findings.push({
          kind: "repeat",
          ...(parts ? { parts } : {}),
          ...(note2 ? { note: note2 } : {}),
          text: chance
            ? "Two runs with the same seed and input differ, so something in the game can't be repeated: a timer or a load that isn't the runtime's, or something the page keeps."
            : "The run on the screen differs from the same run without drawing. Something changed the game outside its steps (drawing, setTimeout, the console), or its files changed since the page loaded.",
        });
      }
    }
    return { ok: findings.length === 0, findings, checked, skipped };
  }
}
function asData(args) {
  let given = null;
  try {
    given = JSON.parse(JSON.stringify(args));
  } catch {}
  const lost = (g) =>
    args.some((a) => typeof a === "function") || changes(leaves(args), leaves(g)).size > 0;
  if (!given || lost(given)) {
    throw new Error("A command's arguments are plain data: give an id, not the thing itself.");
  }
  return given;
}
const about = ({ name, time, step, seed, used, warnings }) => ({
  ...{ name, time, step, seed, used },
  ...(warnings ? { warnings } : {}),
});
const brief = (d) => d.slice(0, 8);
const between = (from, to, d) => ({
  after: round(from * STEP),
  before: round(to * STEP),
  changes: brief(d),
});
function firstOther(was, now) {
  for (let i = 0; i < Math.max(was.length, now.length); i++) {
    if (JSON.stringify(was[i]) !== JSON.stringify(now[i])) return i;
  }
  return -1;
}
const say = (d) => `${d.path} ${JSON.stringify(d.was)} → ${JSON.stringify(d.now)}`;
function inWords(r, changed) {
  const where = `The moment "${r.moment}" at ${r.time} s`;
  if (r.same) return `${where} came out exactly as before.`;
  const out = [`${where} came out differently.`];
  if (r.start) {
    const more = changed > 3 ? ` and ${changed - 3} more` : "";
    out.push(`Different from the start: ${r.start.slice(0, 3).map(say).join("; ")}${more}.`);
  }
  if (r.parts) {
    const { after: after2, before, changes: c } = r.parts;
    out.push(
      `The runs part between ${after2} s and ${before} s: ${c.slice(0, 3).map(say).join("; ")}.`,
    );
  } else if (r.start) out.push("Nothing else differs up to there.");
  if (r.note) {
    const one = (n) => (n ? JSON.stringify(n) : "none");
    out.push(`First note that differs: ${one(r.note.was)} → ${one(r.note.now)}.`);
  }
  return out.join(" ");
}
let current = null;
function createRuntime(options) {
  if (current) throw new Error("This page has a runtime already.");
  current = new GameRuntime(options);
  return current;
}
function note(what, details) {
  current?.note(what, details);
}
function after(ms, fn) {
  if (!current) throw new Error("after() needs createRuntime() first.");
  return current.after(ms, fn);
}
function realNow() {
  return current?.realNow() ?? performance.now();
}
export { after, createRuntime, note, realNow };
