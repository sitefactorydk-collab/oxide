/**
 * What the game bridge knows about a running three.js game (Phase 51b): which scenes it draws,
 * what is in them, which object is under the mouse, and the box around the selected one.
 *
 * three.js tells `window.__THREE_DEVTOOLS__` about every scene and renderer it makes when that
 * object exists before three.js loads, so games need no change. Their objects are read as they
 * are, whatever the version; nothing is added to a scene and nothing in one is changed.
 */
import type { SceneEntityRef, SceneMaterial, SceneNode, SceneObject } from "./protocol";

type Vec = [number, number, number];
type Mat = ArrayLike<number>;

interface XYZ {
  x: number;
  y: number;
  z: number;
}

interface Attribute {
  count: number;
  version?: number;
  getX(i: number): number;
  getY(i: number): number;
  getZ(i: number): number;
}

interface Geometry {
  attributes?: { position?: Attribute };
  index?: { count: number; getX(i: number): number } | null;
}

interface Material {
  name?: string;
  type?: string;
  visible?: boolean;
  transparent?: boolean;
  opacity?: number;
  /** 0: front, 1: back, 2: both. */
  side?: number;
  color?: { getHexString?: () => string };
}

/** A three.js `Object3D`, as far as it is used here. */
export interface Obj {
  id: number;
  name?: string;
  type?: string;
  visible?: boolean;
  parent?: Obj | null;
  children: Obj[];
  matrixWorld: { elements: Mat };
  position: XYZ;
  rotation: XYZ;
  scale: XYZ;
  layers?: { mask: number };
  userData?: Record<string, unknown>;
  geometry?: Geometry;
  material?: Material | Material[];
  isScene?: boolean;
  isMesh?: boolean;
  isSkinnedMesh?: boolean;
  isInstancedMesh?: boolean;
  instanceMatrix?: { array: Mat };
  count?: number;
  /** A vertex as it is drawn: moved by bones and morphs (`Mesh`). */
  getVertexPosition?: (i: number, target: XYZ) => XYZ;
}

export interface Camera extends Obj {
  projectionMatrix: { elements: Mat };
  matrixWorldInverse: { elements: Mat };
  isOrthographicCamera?: boolean;
}

/** A copy of the game's camera, as far as a close-up sets it. */
interface OwnCamera extends Camera {
  position: XYZ & { set: (x: number, y: number, z: number) => void };
  matrixAutoUpdate: boolean;
  view?: unknown;
  fov?: number;
  aspect?: number;
  zoom: number;
  near: number;
  far: number;
  left?: number;
  right?: number;
  top?: number;
  bottom?: number;
  lookAt: (x: number, y: number, z: number) => void;
  updateProjectionMatrix: () => void;
}

interface Renderer {
  render: (scene: Obj, camera: Camera, ...rest: unknown[]) => unknown;
  domElement?: Element;
  getRenderTarget?: () => unknown;
}

interface Box {
  low: Vec;
  high: Vec;
}

/** So many equal siblings become one line of the tree. */
const GROUP_FROM = 5;
/** The largest thing made of parts by the game's code that a click selects as a whole. */
const PARTS = 30;
const MAX_NAME = 200;
/** Scenes not drawn for this long, while others are, are no longer shown. */
const FRESH_MS = 1000;
/** Vertices looked at to box a skinned mesh, and how long that box holds. */
const SKIN_SAMPLES = 1500;
const SKIN_MS = 400;
const MAX_INSTANCES = 20_000;

// ----- Numbers -----

const at = (m: Mat, i: number) => m[i] ?? 0;

function apply(m: Mat, [x, y, z]: Vec): Vec {
  return [
    at(m, 0) * x + at(m, 4) * y + at(m, 8) * z + at(m, 12),
    at(m, 1) * x + at(m, 5) * y + at(m, 9) * z + at(m, 13),
    at(m, 2) * x + at(m, 6) * y + at(m, 10) * z + at(m, 14),
  ];
}

/** Without the translation. */
function turn(m: Mat, [x, y, z]: Vec): Vec {
  return [
    at(m, 0) * x + at(m, 4) * y + at(m, 8) * z,
    at(m, 1) * x + at(m, 5) * y + at(m, 9) * z,
    at(m, 2) * x + at(m, 6) * y + at(m, 10) * z,
  ];
}

function multiply(a: Mat, b: Mat): number[] {
  const out: number[] = [];
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      let sum = 0;
      for (let k = 0; k < 4; k++) sum += at(a, k * 4 + r) * at(b, c * 4 + k);
      out.push(sum);
    }
  }
  return out;
}

/** `null` for a matrix that flattens space. */
export function invert(m: Mat): number[] | null {
  // Gauss-Jordan on rows of [m | 1].
  const rows = [0, 1, 2, 3].map((r) => [
    ...[0, 1, 2, 3].map((c) => at(m, c * 4 + r)),
    ...[0, 1, 2, 3].map((c) => (c === r ? 1 : 0)),
  ]);
  for (let c = 0; c < 4; c++) {
    let best = c;
    for (let r = c + 1; r < 4; r++) {
      if (Math.abs(rows[r]?.[c] ?? 0) > Math.abs(rows[best]?.[c] ?? 0)) best = r;
    }
    const top = rows[best];
    const pivot = top?.[c] ?? 0;
    if (!top || Math.abs(pivot) < 1e-14) return null;
    rows[best] = rows[c] ?? top;
    rows[c] = top.map((v) => v / pivot);
    for (let r = 0; r < 4; r++) {
      const by = rows[r]?.[c] ?? 0;
      if (r !== c && by !== 0) {
        rows[r] = (rows[r] ?? []).map((v, i) => v - by * (rows[c]?.[i] ?? 0));
      }
    }
  }
  return [0, 1, 2, 3].flatMap((c) => [0, 1, 2, 3].map((r) => rows[r]?.[4 + c] ?? 0));
}

const noBox = (): Box => ({
  low: [Infinity, Infinity, Infinity],
  high: [-Infinity, -Infinity, -Infinity],
});

function grow(b: Box, p: Vec) {
  for (const i of [0, 1, 2] as const) {
    if (p[i] < b.low[i]) b.low[i] = p[i];
    if (p[i] > b.high[i]) b.high[i] = p[i];
  }
}

const isBox = (b: Box) => b.low.every(Number.isFinite) && b.high.every(Number.isFinite);

const corners = ({ low, high }: Box): Vec[] =>
  [0, 1, 2, 3, 4, 5, 6, 7].map((k) => [
    k & 1 ? high[0] : low[0],
    k & 2 ? high[1] : low[1],
    k & 4 ? high[2] : low[2],
  ]);

const finite = (n: number) => (Number.isFinite(n) ? n : 0);
const tidy = (n: number) => Math.round(finite(n) * 1e4) / 1e4 + 0;
const vec = (x: number, y: number, z: number): Vec => [tidy(x), tidy(y), tidy(z)];

// ----- Objects -----

const kids = (o: Obj): Obj[] => (Array.isArray(o.children) ? o.children : []);
const typeOf = (o: Obj) => String(o.type ?? "Object3D").slice(0, MAX_NAME);

export function entityOf(o: Obj): SceneEntityRef | undefined {
  const e = o.userData?.entity as Partial<SceneEntityRef> | undefined;
  return typeof e === "object" &&
    e !== null &&
    typeof e.scene === "string" &&
    typeof e.id === "string"
    ? { scene: e.scene.slice(0, MAX_NAME), id: e.id.slice(0, MAX_NAME) }
    : undefined;
}

const nameOf = (o: Obj) =>
  (String(o.name || entityOf(o)?.id || "") || typeOf(o)).slice(0, MAX_NAME);

/** The name without a number at its end: `Skeleton_03` → `Skeleton`. */
const baseName = (name: string) => name.replace(/[\s._-]*\d+$/, "") || name;

const materialsOf = (o: Obj): Material[] =>
  Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];

function trianglesOf(o: Obj): number {
  const g = o.isMesh ? o.geometry : undefined;
  const corners = g?.index?.count ?? g?.attributes?.position?.count ?? 0;
  return Math.floor(corners / 3) * (o.isInstancedMesh ? (o.count ?? 0) : 1);
}

const boxes = new WeakMap<Geometry, { version: number; box: Box }>();

/** The box around a geometry's vertices as they were made. */
function geometryBox(g: Geometry): Box | null {
  const p = g.attributes?.position;
  if (!p) return null;
  const version = p.version ?? 0;
  const known = boxes.get(g);
  if (known?.version === version) return isBox(known.box) ? known.box : null;
  const box = noBox();
  for (let i = 0; i < p.count; i++) grow(box, [p.getX(i), p.getY(i), p.getZ(i)]);
  boxes.set(g, { version, box });
  return isBox(box) ? box : null;
}

const posed = new WeakMap<Obj, { at: number; box: Box }>();

/** The box around a mesh in its own space, a skinned one as it stands now. */
function meshBox(o: Obj): Box | null {
  if (!o.geometry) return null;
  const n = o.geometry.attributes?.position?.count ?? 0;
  if (!o.isSkinnedMesh || typeof o.getVertexPosition !== "function") {
    return geometryBox(o.geometry);
  }
  const now = Date.now();
  const known = posed.get(o);
  if (known && now - known.at < SKIN_MS) return isBox(known.box) ? known.box : null;
  const box = noBox();
  const step = Math.max(1, Math.floor(n / SKIN_SAMPLES));
  const p = vertexReader(o);
  for (let i = 0; i < n; i += step) grow(box, p(i));
  posed.set(o, { at: now, box });
  return isBox(box) ? box : null;
}

/** Reads a mesh's vertices as they are drawn. */
function vertexReader(o: Obj): (i: number) => Vec {
  const p = o.geometry?.attributes?.position;
  if (o.isSkinnedMesh && typeof o.getVertexPosition === "function") {
    // A vector of the game's own three.js, for its own method.
    const target = (o.position as XYZ & { clone: () => XYZ }).clone();
    return (i) => {
      o.getVertexPosition?.(i, target);
      return [target.x, target.y, target.z];
    };
  }
  return (i) => (p ? [p.getX(i), p.getY(i), p.getZ(i)] : [0, 0, 0]);
}

/** The world matrix of each copy a mesh draws. */
function* placesOf(o: Obj): Generator<Mat> {
  if (!o.isInstancedMesh || !o.instanceMatrix) {
    yield o.matrixWorld.elements;
    return;
  }
  const n = Math.min(o.count ?? 0, MAX_INSTANCES);
  for (let i = 0; i < n; i++) {
    const own = Array.from({ length: 16 }, (_, k) => at(o.instanceMatrix?.array ?? [], i * 16 + k));
    yield multiply(o.matrixWorld.elements, own);
  }
}

/** The box around an object and what is in it, in the world. Hidden parts don't count. */
export function worldBox(root: Obj): Box | null {
  const out = noBox();
  const open = [root];
  while (open.length > 0) {
    const o = open.pop() as Obj;
    if (o.visible === false && o !== root) continue;
    const box = o.geometry ? meshBox(o) : null;
    if (box) {
      const c = corners(box);
      for (const m of placesOf(o)) for (const p of c) grow(out, apply(m, p));
    }
    open.push(...kids(o));
  }
  return isBox(out) ? out : null;
}

// ----- Which file a mesh came from -----

const near = (n: number) => String(Number(finite(n).toPrecision(5)) + 0);
const meshKey = (count: number, low: ArrayLike<number>, high: ArrayLike<number>) =>
  [
    count,
    ...[0, 1, 2].map((i) => near(at(low, i))),
    ...[0, 1, 2].map((i) => near(at(high, i))),
  ].join();

interface GltfJson {
  accessors?: Array<{ count?: number; min?: number[]; max?: number[] }>;
  meshes?: Array<{ primitives?: Array<{ attributes?: { POSITION?: number } }> }>;
  nodes?: Array<{ mesh?: number }>;
}

/**
 * Knows the models a page loaded. A loaded model's objects don't say where they came from, but
 * the file notes the vertex count and the bounds of every mesh, which tell them apart.
 */
export class ModelFiles {
  /** mesh → file (`null`: the same mesh is in several). */
  private readonly meshes = new Map<string, string | null>();
  /** How many meshes a copy of the file has. */
  private readonly parts = new Map<string, number>();
  private readonly wanted = new Map<string, Promise<void>>();

  constructor(private readonly read: (url: string) => Promise<GltfJson | null>) {}

  /** The page loaded this file. */
  loaded(url: string, name: string) {
    if (this.wanted.has(url) || this.wanted.size >= 500) return;
    // Read when it is first asked for.
    this.wanted.set(url, Promise.resolve());
    this.pending.push([url, name]);
  }
  private readonly pending: Array<[string, string]> = [];

  /** Reads what is new. */
  async ready(): Promise<void> {
    for (const [url, name] of this.pending.splice(0)) {
      this.wanted.set(
        url,
        this.read(url)
          .then((json) => json && this.add(name, json))
          .then(() => {})
          .catch(() => {}),
      );
    }
    await Promise.all(this.wanted.values());
  }

  add(name: string, json: GltfJson) {
    const drawn = (json.meshes ?? []).map((m) => m.primitives?.length ?? 0);
    const count = (json.nodes ?? []).reduce(
      (sum, n) => sum + (n.mesh === undefined ? 0 : (drawn[n.mesh] ?? 0)),
      0,
    );
    this.parts.set(name, Math.max(1, count));
    for (const p of (json.meshes ?? []).flatMap((m) => m.primitives ?? [])) {
      const a = json.accessors?.[p.attributes?.POSITION ?? -1];
      if (!a?.count || !a.min || !a.max) continue;
      const key = meshKey(a.count, a.min, a.max);
      const known = this.meshes.get(key);
      this.meshes.set(key, known === undefined || known === name ? name : null);
    }
  }

  of(o: Obj): string | undefined {
    if (this.meshes.size === 0 || !o.isMesh || !o.geometry) return undefined;
    const box = geometryBox(o.geometry);
    const n = o.geometry.attributes?.position?.count ?? 0;
    return (box && this.meshes.get(meshKey(n, box.low, box.high))) || undefined;
  }

  partsOf(file: string): number {
    return this.parts.get(file) ?? 1;
  }
}

/** The JSON of a `.glb` or `.gltf`, without loading a GLB's meshes and pictures again. */
export async function readModel(get: typeof fetch, url: string): Promise<GltfJson | null> {
  const part = async (from: number, to: number) => {
    const r = await get(url, { headers: { Range: `bytes=${from}-${to}` } });
    if (!r.ok) return null;
    const b = await r.arrayBuffer();
    return r.status === 206 ? b : b.slice(from, to + 1);
  };
  if (!/\.glb([?#]|$)/i.test(url)) {
    const r = await get(url);
    return r.ok ? ((await r.json()) as GltfJson) : null;
  }
  const head = await part(0, 19);
  if (!head || head.byteLength < 20) return null;
  const view = new DataView(head);
  if (view.getUint32(0, true) !== 0x46546c67 || view.getUint32(16, true) !== 0x4e4f534a)
    return null;
  const json = await part(20, 19 + view.getUint32(12, true));
  return json ? (JSON.parse(new TextDecoder().decode(json)) as GltfJson) : null;
}

// ----- The tree -----

/** What is known about an object with everything in it. */
interface Info {
  triangles: number;
  /** Objects inside it. */
  inside: number;
  meshes: number;
  /** The file all its meshes are from (`null`: from several, or not known). */
  file: string | null;
  /** Said by the game itself (`userData.file`). */
  told: boolean;
}

function study(roots: Obj[], files: ModelFiles): Map<Obj, Info> {
  const all = new Map<Obj, Info>();
  const order: Obj[] = [];
  const open = [...roots];
  while (open.length > 0) {
    const o = open.pop() as Obj;
    order.push(o);
    open.push(...kids(o));
  }
  // Children before their parents.
  for (const o of order.reverse()) {
    const told = typeof o.userData?.file === "string" ? o.userData.file.slice(0, MAX_NAME) : null;
    const info: Info = {
      triangles: trianglesOf(o),
      inside: 0,
      meshes: o.isMesh ? 1 : 0,
      file: o.isMesh ? (files.of(o) ?? null) : null,
      told: told !== null,
    };
    let known = !o.isMesh || info.file !== null;
    for (const c of kids(o)) {
      const i = all.get(c);
      if (!i) continue;
      info.triangles += i.triangles;
      info.inside += i.inside + 1;
      info.meshes += i.meshes;
      if (i.meshes === 0) continue;
      if (!i.file || (info.file !== null && info.file !== i.file)) known = false;
      info.file ??= i.file;
    }
    if (!known) info.file = null;
    info.file = told ?? info.file;
    all.set(o, info);
  }
  return all;
}

/** Whether an object is one copy of a model, not several of them or a part of the level. */
const isCopy = (i: Info | undefined, files: ModelFiles): i is Info & { file: string } =>
  i !== undefined && i.file !== null && (i.told || i.meshes <= files.partsOf(i.file));

interface Line {
  node: SceneNode;
  of: Obj;
  under: Line[];
  /** What is in it isn't listed. */
  closed: boolean;
}

/** The scenes' objects, a parent before its children, at most `cap` of them. */
export function sceneTree(roots: Obj[], files: ModelFiles, cap: number): SceneNode[] {
  const infos = study(roots, files);
  const same = (o: Obj) => {
    const i = infos.get(o);
    return [typeOf(o), baseName(nameOf(o)), i?.triangles, i?.inside, i?.file, o.visible].join("|");
  };
  const line = (of: Obj, depth: number, inModel: boolean, closed = false): Line => {
    const i = infos.get(of);
    const e = of.matrixWorld.elements;
    const node: SceneNode = {
      id: of.id,
      depth,
      name: nameOf(of),
      type: typeOf(of),
      visible: of.visible !== false,
      position: vec(at(e, 12), at(e, 13), at(e, 14)),
      triangles: i?.triangles ?? 0,
    };
    if (!inModel && isCopy(i, files)) node.file = i.file;
    const entity = entityOf(of);
    if (entity) node.entity = entity;
    if (closed && i && i.inside > 0) node.hidden = i.inside;
    return { node, of, under: [], closed };
  };
  let left = cap;
  const top = roots.slice(0, left).map((r) => line(r, 0, false));
  left -= top.length;
  // Level by level, so a deep object can't push out what stands beside it.
  const open: Array<{ line: Line; inModel: boolean }> = top.map((l) => ({
    line: l,
    inModel: false,
  }));
  for (let next = open.shift(); next; next = open.shift()) {
    const { line: parent, inModel } = next;
    if (parent.closed) continue;
    const children = kids(parent.of);
    const alike = new Map<string, Obj[]>();
    for (const c of children) {
      const key = same(c);
      const others = alike.get(key);
      if (others) others.push(c);
      else alike.set(key, [c]);
    }
    const depth = parent.node.depth + 1;
    let hidden = 0;
    const within = inModel || parent.node.file !== undefined;
    for (const c of children) {
      const group = alike.get(same(c)) ?? [c];
      if (group.length < GROUP_FROM) {
        if (left > 0) {
          left -= 1;
          const l = line(c, depth, within);
          parent.under.push(l);
          open.push({ line: l, inModel: within });
        } else {
          hidden += (infos.get(c)?.inside ?? 0) + 1;
        }
      } else if (group[0] === c) {
        if (left < 2) {
          hidden += group.reduce((n, o) => n + (infos.get(o)?.inside ?? 0) + 1, 0);
          continue;
        }
        const head = line(c, depth, true);
        head.node.name = baseName(head.node.name);
        head.node.group = group.length;
        head.node.triangles *= group.length;
        delete head.node.entity;
        left -= 1;
        head.under = group.slice(0, left).map((o) => line(o, depth + 1, within, true));
        left -= head.under.length;
        const rest = group.slice(head.under.length);
        if (rest.length > 0) {
          head.node.hidden = rest.reduce((n, o) => n + (infos.get(o)?.inside ?? 0) + 1, 0);
        }
        parent.under.push(head);
      }
    }
    if (hidden > 0) parent.node.hidden = hidden;
  }
  const out: SceneNode[] = [];
  const add = (l: Line) => {
    out.push(l.node);
    l.under.forEach(add);
  };
  top.forEach(add);
  return out;
}

// ----- One object -----

const degrees = (r: number) => (r * 180) / Math.PI;

function ancestors(o: Obj): Obj[] {
  const out: Obj[] = [];
  for (let p = o.parent; p && out.length < 100; p = p.parent) out.unshift(p);
  return out;
}

const rootOf = (o: Obj) => ancestors(o)[0] ?? o;

export function describe(o: Obj, files: ModelFiles): SceneObject {
  const up = ancestors(o);
  const infos = study([o], files);
  const info = infos.get(o);
  const box = worldBox(o);
  const e = o.matrixWorld.elements;
  const seen = new Set<Material>();
  for (const x of infos.keys()) for (const m of materialsOf(x)) seen.add(m);
  const materials = [...seen].slice(0, 20).map((m): SceneMaterial => {
    const color = `#${m.color?.getHexString?.() ?? ""}`;
    return {
      name: String(m.name ?? "").slice(0, MAX_NAME),
      type: String(m.type ?? "").slice(0, MAX_NAME),
      ...(/^#[0-9a-f]{6}$/.test(color) ? { color } : {}),
    };
  });
  const holder = [...up, o].reverse().find((x) => entityOf(x));
  const told = [...up, o].reverse().find((x) => typeof x.userData?.file === "string");
  const file = told ? String(told.userData?.file).slice(0, MAX_NAME) : info?.file;
  return {
    id: o.id,
    name: nameOf(o),
    type: typeOf(o),
    visible: o.visible !== false,
    path: up.map((p) => ({ id: p.id, name: nameOf(p) })),
    position: vec(at(e, 12), at(e, 13), at(e, 14)),
    rotation: vec(degrees(o.rotation.x), degrees(o.rotation.y), degrees(o.rotation.z)),
    scale: vec(o.scale.x, o.scale.y, o.scale.z),
    size: box && vec(box.high[0] - box.low[0], box.high[1] - box.low[1], box.high[2] - box.low[2]),
    bottom: box && tidy(box.low[1]),
    triangles: info?.triangles ?? 0,
    materials,
    ...(file ? { file } : {}),
    ...(holder ? { entity: entityOf(holder) } : {}),
    ...(holder && holder !== o ? { holder: holder.id } : {}),
  };
}

// ----- What is under the mouse -----

/** A ray through the point `x`, `y` of the picture (-1 to 1, y up). */
function rayAt(
  camera: Camera,
  x: number,
  y: number,
): { from: Vec; to: Vec; behind: boolean } | null {
  const back = invert(
    multiply(camera.projectionMatrix.elements, camera.matrixWorldInverse.elements),
  );
  if (!back) return null;
  const point = (z: number): Vec => {
    const w = at(back, 3) * x + at(back, 7) * y + at(back, 11) * z + at(back, 15);
    const p = apply(back, [x, y, z]);
    return [p[0] / w, p[1] / w, p[2] / w];
  };
  const a = point(0);
  const b = point(0.5);
  const len = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  if (!(len > 0)) return null;
  const to: Vec = [(b[0] - a[0]) / len, (b[1] - a[1]) / len, (b[2] - a[2]) / len];
  if (camera.isOrthographicCamera) return { from: a, to, behind: true };
  const e = camera.matrixWorld.elements;
  return { from: [at(e, 12), at(e, 13), at(e, 14)], to, behind: false };
}

function hitsBox(b: Box, from: Vec, to: Vec, slack: number): boolean {
  let near = -Infinity;
  let far = Infinity;
  for (const i of [0, 1, 2] as const) {
    const pad = (b.high[i] - b.low[i]) * slack + 1e-6;
    const lo = (b.low[i] - pad - from[i]) / to[i];
    const hi = (b.high[i] + pad - from[i]) / to[i];
    if (to[i] === 0) {
      if (from[i] < b.low[i] - pad || from[i] > b.high[i] + pad) return false;
      continue;
    }
    near = Math.max(near, Math.min(lo, hi));
    far = Math.min(far, Math.max(lo, hi));
  }
  return near <= far;
}

/** Where the ray meets a triangle, or `null`. `side` as three.js has it. */
function hitsTriangle(from: Vec, to: Vec, a: Vec, b: Vec, c: Vec, side: number): number | null {
  const e1: Vec = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const e2: Vec = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  const cross = (p: Vec, q: Vec): Vec => [
    p[1] * q[2] - p[2] * q[1],
    p[2] * q[0] - p[0] * q[2],
    p[0] * q[1] - p[1] * q[0],
  ];
  const dot = (p: Vec, q: Vec) => p[0] * q[0] + p[1] * q[1] + p[2] * q[2];
  const h = cross(to, e2);
  const det = dot(e1, h);
  if (det === 0 || (side === 0 && det < 0) || (side === 1 && det > 0)) return null;
  const s: Vec = [from[0] - a[0], from[1] - a[1], from[2] - a[2]];
  const u = dot(s, h) / det;
  if (u < 0 || u > 1) return null;
  const q = cross(s, e1);
  const v = dot(to, q) / det;
  if (v < 0 || u + v > 1) return null;
  return dot(e2, q) / det;
}

/** The nearest mesh under a point of the picture (-1 to 1, y up). */
export function meshAt(scene: Obj, camera: Camera, x: number, y: number): Obj | null {
  const ray = rayAt(camera, x, y);
  return ray && (cast(scene, ray, camera.layers?.mask ?? 1)?.mesh ?? null);
}

/** The nearest mesh a ray meets, and how far away. `skip`: left out with everything in it. */
function cast(
  scene: Obj,
  ray: { from: Vec; to: Vec; behind: boolean },
  layers: number,
  skip?: (o: Obj) => boolean,
): { mesh: Obj; away: number } | null {
  let best: Obj | null = null;
  let nearest = Infinity;
  const open = [scene];
  while (open.length > 0) {
    const o = open.pop() as Obj;
    if (o.visible === false || skip?.(o)) continue;
    open.push(...kids(o));
    const g = o.geometry;
    if (!o.isMesh || !g?.attributes?.position) continue;
    if (((o.layers?.mask ?? 1) & layers) === 0) continue;
    const looks = materialsOf(o).filter(
      (m) => m.visible !== false && !(m.transparent && (m.opacity ?? 1) <= 0.01),
    );
    if (looks.length === 0) continue;
    const box = meshBox(o);
    if (!box) continue;
    const side = looks.some((m) => m.side === 2) ? 2 : (looks[0]?.side ?? 0);
    const vertex = vertexReader(o);
    const count = g.index?.count ?? g.attributes.position.count;
    const corner = (i: number) => vertex(g.index ? g.index.getX(i) : i);
    for (const place of placesOf(o)) {
      const back = invert(place);
      if (!back) continue;
      // Not made a length of 1 again, so a distance counts in the world.
      const from = apply(back, ray.from);
      const to = turn(back, ray.to);
      // A pose is boxed from some of its vertices only.
      if (!hitsBox(box, from, to, o.isSkinnedMesh ? 0.1 : 0)) continue;
      for (let i = 0; i + 2 < count; i += 3) {
        const t = hitsTriangle(from, to, corner(i), corner(i + 1), corner(i + 2), side);
        if (t !== null && t < nearest && (ray.behind || t > 0)) {
          nearest = t;
          best = o;
        }
      }
    }
  }
  return best && { mesh: best, away: nearest };
}

// ----- What stands where, for the AI -----

/** Closer than this to the ground counts as standing on it. */
const STANDS = 0.15;
/** Higher than this above the ground, or with none, counts as in the air. */
const IN_AIR = 0.3;
/** Something that moves is watched at least so long: a patrol goes to and fro. */
const PATROL_MS = 4500;
const MAX_THINGS = 300;
const MAX_NOTES = 12;

const metre = (n: number) => String(Math.round(finite(n) * 100) / 100 + 0);
const middle = (b: Box): Vec => [
  (b.low[0] + b.high[0]) / 2,
  (b.low[1] + b.high[1]) / 2,
  (b.low[2] + b.high[2]) / 2,
];

/** The things drawn for the entities of a scene file, by id: the largest one of each. */
export function entityThings(roots: Obj[]): Map<string, { o: Obj; box: Box }> {
  const out = new Map<string, { o: Obj; box: Box }>();
  const large = (b: Box) => Math.hypot(...[0, 1, 2].map((i) => at(b.high, i) - at(b.low, i)));
  const open = roots.filter((r) => r.visible !== false);
  while (open.length > 0) {
    const o = open.pop() as Obj;
    if (o.visible === false) continue;
    const entity = entityOf(o);
    if (!entity) {
      open.push(...kids(o));
      continue;
    }
    const known = out.get(entity.id);
    if (!known && out.size >= MAX_THINGS) continue;
    const box = worldBox(o);
    if (box && (!known || large(box) > large(known.box))) out.set(entity.id, { o, box });
  }
  return out;
}

/** Where the empty objects are that only mark the place of an entity, by its id. */
export function entityMarks(roots: Obj[]): Map<string, Vec> {
  const out = new Map<string, Vec>();
  const open = [...roots];
  while (open.length > 0 && out.size < MAX_THINGS) {
    const o = open.pop() as Obj;
    const entity = entityOf(o);
    if (!entity) {
      open.push(...kids(o));
    } else if (!worldBox(o)) {
      const e = o.matrixWorld.elements;
      out.set(entity.id, [at(e, 12), at(e, 13), at(e, 14)]);
    }
  }
  return out;
}

/** How far apart the places something was at are. */
function reach(places: Vec[]): number {
  const box = noBox();
  for (const p of places) grow(box, p);
  return isBox(box) ? Math.hypot(...[0, 1, 2].map((i) => at(box.high, i) - at(box.low, i))) : 0;
}

/** Says when the game moves an entity's empty mark, and not what is drawn for it. */
export function leftBehind(id: string, mark: Vec[], drawn: Vec[]): string | null {
  // Turning on the spot shifts the middle of a lopsided model a little.
  if (reach(mark) < 0.2 || reach(drawn) > reach(mark) * 0.3) return null;
  const [x, y, z] = (drawn[0] ?? [0, 0, 0]).map(metre);
  return (
    `${id} stays where it is, though the game moves it: the code changes the position of an ` +
    `empty object (the entity's own), while the model is in another object that stays at about ` +
    `x ${x}, y ${y}, z ${z}. Move the object that holds the model.`
  );
}

interface Ground {
  /** From its lowest point down to the ground; below 0 it is that deep in it. */
  gap: number;
  on: Obj;
}

/** What is straight under a thing's middle, from its top down (`null`: nothing). */
export function groundUnder(scene: Obj, o: Obj, box: Box): Ground | null {
  const [x, , z] = middle(box);
  const id = entityOf(o)?.id;
  const own = (p: Obj) => p === o || (id !== undefined && entityOf(p)?.id === id);
  const ray = { from: [x, box.high[1], z] as Vec, to: [0, -1, 0] as Vec, behind: false };
  const hit = cast(scene, ray, 0xffffffff, own);
  return hit && { gap: box.low[1] - (box.high[1] - hit.away), on: hit.mesh };
}

interface Step {
  middle: Vec;
  low: number;
  height: number;
  /** `undefined`: not looked at then. */
  ground: Ground | null | undefined;
}

/** What is wrong with how a thing moved: over an edge, or in the ground. */
export function walkNotes(id: string, steps: Step[], nameOfGround: (o: Obj) => string): string[] {
  const looked = steps.filter((s) => s.ground !== undefined);
  const held = looked.filter((s) => s.ground && s.ground.gap <= STANDS);
  const last = held[held.length - 1];
  if (!last?.ground) return [];
  const on = nameOfGround(last.ground.on);
  const out: string[] = [];
  // Still as high as where it stood: it didn't jump or fall, it goes on over nothing.
  const lost = looked.filter(
    (s) => (!s.ground || s.ground.gap > IN_AIR) && held.some((h) => Math.abs(h.low - s.low) < 0.05),
  );
  if (lost.length > 0) {
    const span = (axis: 0 | 2) => {
      const all = lost.map((s) => s.middle[axis]);
      const [a, b] = [metre(Math.min(...all)), metre(Math.max(...all))];
      return a === b ? a : `${a} to ${b}`;
    };
    out.push(
      `${id} goes over the edge of ${on} and on through the air: with its middle at x ${span(0)}, z ${span(2)} nothing is under it. Its path is longer than what it stands on.`,
    );
  }
  const deep = held.every((h) => h.ground && h.ground.gap < -Math.max(0.05, h.height * 0.1));
  if (deep) {
    out.push(`${id} is ${metre(-last.ground.gap)} m deep in ${on} instead of standing on it.`);
  }
  return out;
}

const stays = (o: Obj) =>
  [o.position.x, o.position.y, o.position.z, o.rotation.x, o.rotation.y, o.rotation.z].every(
    (n) => Math.abs(n) < 1e-6,
  ) && [o.scale.x, o.scale.y, o.scale.z].every((n) => Math.abs(n - 1) < 1e-6);

/** What a click on a mesh means: the entity, the model or the thing it is part of. */
export function thingOf(mesh: Obj, files: ModelFiles): Obj {
  const up = [...ancestors(mesh).slice(1), mesh];
  const entity = [...up].reverse().find((o) => entityOf(o));
  if (entity) return entity;
  const root = up[0] ?? mesh;
  const infos = study([root], files);
  const file = infos.get(mesh)?.file ?? null;
  const fits = up.filter((o) => {
    const i = infos.get(o);
    if (!i) return false;
    return file === null && !i.told ? i.file === null && i.meshes <= PARTS : isCopy(i, files);
  });
  // A folder for things stays where it is; a thing has a place.
  return fits.find((o) => !stays(o)) ?? (file === null ? mesh : (fits[0] ?? mesh));
}

// ----- Watching the game -----

interface Drawn {
  camera: Camera;
  canvas: Element | undefined;
  at: number;
  /** Drawn to the page, not into a picture of the game's own. */
  shown: boolean;
}

const EDGES = [
  [0, 1],
  [2, 3],
  [4, 5],
  [6, 7],
  [0, 2],
  [1, 3],
  [4, 6],
  [5, 7],
  [0, 4],
  [1, 5],
  [2, 6],
  [3, 7],
] as const;

/** The lines of a box on the page (an SVG path), cut off where they go behind the camera. */
export function outline(box: Box, camera: Camera, view: DOMRect): string {
  const m = multiply(camera.projectionMatrix.elements, camera.matrixWorldInverse.elements);
  const points = corners(box).map((p) => {
    const w = at(m, 3) * p[0] + at(m, 7) * p[1] + at(m, 11) * p[2] + at(m, 15);
    const [x, y] = apply(m, p);
    return { x, y, w };
  });
  const NEAR = 0.01;
  let d = "";
  for (const [i, j] of EDGES) {
    let a = points[i];
    let b = points[j];
    if (!a || !b || (a.w < NEAR && b.w < NEAR)) continue;
    if (a.w < NEAR || b.w < NEAR) {
      const t = (NEAR - a.w) / (b.w - a.w);
      const cut = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, w: NEAR };
      if (a.w < NEAR) a = cut;
      else b = cut;
    }
    const on = (p: { x: number; y: number; w: number }) => {
      const clamp = (n: number) => Math.max(-1e5, Math.min(1e5, n));
      const px = view.left + ((p.x / p.w + 1) / 2) * view.width;
      const py = view.top + ((1 - p.y / p.w) / 2) * view.height;
      return `${clamp(px).toFixed(1)} ${clamp(py).toFixed(1)}`;
    };
    d += `M${on(a)}L${on(b)}`;
  }
  return d;
}

/** A copy of the game's camera that looks the same way, but from close to a box. */
function closeCamera(camera: Camera, box: Box): Camera | null {
  const { clone } = camera as Camera & { clone?: (deep: boolean) => OwnCamera };
  const own = clone?.call(camera, false);
  if (!own) return null;
  const m = camera.matrixWorld.elements;
  // A camera looks along its -z.
  const back: Vec = [at(m, 8), at(m, 9), at(m, 10)];
  const long = Math.hypot(...back) || 1;
  const size = [0, 1, 2].map((i) => at(box.high, i) - at(box.low, i));
  const around = Math.max(Math.hypot(...size) / 2, 0.02) * 1.6;
  let away = around * 4;
  own.view = null;
  if (camera.isOrthographicCamera) {
    const wide = Math.abs((own.right ?? 1) - (own.left ?? -1));
    const high = Math.abs((own.top ?? 1) - (own.bottom ?? -1));
    own.zoom = Math.min(wide, high) / (2 * around);
  } else {
    own.zoom = 1;
    const half = Math.tan((((own.fov ?? 50) / 2) * Math.PI) / 180) * Math.min(1, own.aspect ?? 1);
    away = around / Math.sin(Math.atan(half));
  }
  own.near = away / 100;
  own.far = away * 100;
  own.matrixAutoUpdate = true;
  const [x, y, z] = middle(box);
  const from = (i: 0 | 1 | 2) => (back[i] / long) * away;
  own.position.set(x + from(0), y + from(1), z + from(2));
  own.lookAt(x, y, z);
  own.updateProjectionMatrix();
  return own;
}

export class SceneWatch {
  private readonly drawn = new Map<Obj, Drawn>();
  private announced: Array<WeakRef<Obj>> = [];
  private three = false;
  private selected: Obj | null = null;
  private frame: { host: HTMLElement; paths: SVGPathElement[] } | null = null;
  /** The selected object's box, and when it was worked out. */
  private box: { box: Box | null; at: number; cost: number } | null = null;
  private readonly now = performance.now.bind(performance);
  /** A close-up to make at the next drawing. */
  private close: { target: Obj; done: (canvas: HTMLCanvasElement) => void } | null = null;

  constructor(readonly files: ModelFiles) {
    const w = window as unknown as { __THREE_DEVTOOLS__?: EventTarget };
    const target = (w.__THREE_DEVTOOLS__ ??= new EventTarget());
    target.addEventListener("register", () => (this.three = true));
    target.addEventListener("observe", (e) => this.observe((e as CustomEvent<unknown>).detail));
  }

  private observe(what: unknown) {
    if (typeof what !== "object" || what === null) return;
    this.three = true;
    if ((what as Obj).isScene) {
      this.announced = [...this.announced.slice(-19), new WeakRef(what as Obj)];
      return;
    }
    const r = what as Renderer;
    if (typeof r.render !== "function" || !r.domElement) return;
    const original = r.render;
    r.render = (scene, camera, ...rest) => {
      const out = original.call(r, scene, camera, ...rest);
      try {
        if (scene?.isScene && camera?.projectionMatrix) {
          this.draws(r, scene, camera);
          this.shoot(r, scene, camera, (own) => original.call(r, scene, own, ...rest));
        }
      } catch {
        // The game goes on without the Scene view.
      }
      return out;
    };
  }

  private draws(r: Renderer, scene: Obj, camera: Camera) {
    const at = this.now();
    const shown = !r.getRenderTarget?.();
    const last = this.drawn.get(scene);
    // A mirror or a shadow drawn on the side doesn't change where the player looks from.
    if (!shown && last?.shown && at - last.at < FRESH_MS) return;
    this.drawn.set(scene, { camera, canvas: r.domElement, at, shown });
    if (this.drawn.size > 4) {
      for (const [s, d] of this.drawn) if (at - d.at > FRESH_MS) this.drawn.delete(s);
    }
    if (this.selected && rootOf(this.selected) === scene) this.outline(scene);
  }

  /** The scenes the game shows now, the fullest first. */
  scenes(): Obj[] {
    const last = Math.max(...[...this.drawn.values()].map((d) => d.at));
    const fresh = [...this.drawn].filter(([, d]) => last - d.at < FRESH_MS);
    const shown = fresh.some(([, d]) => d.shown) ? fresh.filter(([, d]) => d.shown) : fresh;
    if (shown.length > 0) {
      const size = (o: Obj): number => kids(o).reduce((n, c) => n + 1 + size(c), 0);
      return shown
        .map(([s]) => s)
        .sort((a, b) => size(b) - size(a))
        .slice(0, 4);
    }
    // Nothing was drawn yet, or by a renderer that didn't announce itself.
    const made = this.announced.map((r) => r.deref()).filter((s) => s !== undefined);
    const newest = made[made.length - 1];
    return newest ? [newest] : [];
  }

  /** Why there is no tree. */
  problem(): string {
    return this.three
      ? "three.js is there, but the game has no scene yet."
      : "This game didn't announce a three.js scene. Scene shows games made with three.js.";
  }

  tree(cap: number): SceneNode[] {
    return sceneTree(this.scenes(), this.files, cap);
  }

  private find(id: number): Obj | null {
    const open = this.scenes();
    while (open.length > 0) {
      const o = open.pop() as Obj;
      if (o.id === id) return o;
      open.push(...kids(o));
    }
    return null;
  }

  /** Boxes an object; the answer is what is known about it (`null`: it isn't there). */
  select(id: number | null): SceneObject | null {
    const o = id === null ? null : this.find(id);
    if (o !== this.selected) this.box = null;
    this.selected = o;
    if (!o) {
      this.frame?.host.remove();
      this.frame = null;
      return null;
    }
    return describe(o, this.files);
  }

  /** Draws once more from close by, takes the picture, and draws the game's own view again. */
  private shoot(r: Renderer, scene: Obj, camera: Camera, draw: (camera: Camera) => unknown) {
    const { target, done } = this.close ?? {};
    if (!target || !done || rootOf(target) !== scene || r.getRenderTarget?.()) return;
    if (!(r.domElement instanceof HTMLCanvasElement)) return;
    this.close = null;
    const box = worldBox(target);
    const own = box && closeCamera(camera, box);
    if (!own) return;
    try {
      draw(own);
      done(r.domElement);
    } finally {
      draw(camera);
    }
  }

  /** What an AI means by a name: an entity's id, an object's name or a model file's. */
  private named(name: string): { o: Obj; box: Box | null } | null {
    const roots = this.scenes();
    const things = entityThings(roots);
    const wanted = name.trim().toLowerCase();
    for (const [id, t] of things) if (id.toLowerCase() === wanted) return t;
    const fits: Array<(o: Obj) => boolean> = [
      (o) => entityOf(o)?.id.toLowerCase() === wanted,
      (o) => String(o.name ?? "").toLowerCase() === wanted,
      (o) => {
        const file = typeof o.userData?.file === "string" ? o.userData.file.toLowerCase() : "";
        return file !== "" && (file === wanted || file.endsWith(`/${wanted}.glb`));
      },
    ];
    let mark: Obj | null = null;
    for (const fit of fits) {
      const open = [...roots];
      while (open.length > 0) {
        const o = open.shift() as Obj;
        if (fit(o)) {
          const box = worldBox(o);
          if (box) return { o, box };
          mark ??= o;
        }
        open.push(...kids(o));
      }
    }
    return mark && { o: mark, box: null };
  }

  /**
   * Watches the game for `ms`: what is wrong with how the entities move, and about `look` what
   * it is, where, and on what it stands, with a picture from close by.
   */
  async study(
    look: string | null,
    ms: number,
    wait: (ms: number) => Promise<unknown>,
    picture: (canvas: HTMLCanvasElement) => string | null,
  ): Promise<{ notes: string[]; data: string | null }> {
    const steps = new Map<string, Step[]>();
    const seen = new Map<string, Step[]>();
    const ground = (o: Obj, box: Box) => groundUnder(rootOf(o), o, box);
    const step = (o: Obj, box: Box, moved: boolean): Step => ({
      middle: middle(box),
      low: box.low[1],
      height: box.high[1] - box.low[1],
      ground: moved ? ground(o, box) : undefined,
    });
    const marks = new Map<string, Vec[]>();
    let marksMove = false;
    const began = this.now();
    let end = began + ms;
    for (;;) {
      const start = this.now();
      for (const [id, { o, box }] of entityThings(this.scenes())) {
        const all = steps.get(id) ?? [];
        const was = all[all.length - 1]?.middle;
        const [x, , z] = middle(box);
        const moved = was !== undefined && Math.hypot(x - was[0], z - was[2]) > 0.01;
        if (moved) seen.set(id, all);
        all.push(step(o, box, moved));
        steps.set(id, all);
      }
      for (const [id, place] of entityMarks(this.scenes())) {
        const all = marks.get(id) ?? [];
        all.push(place);
        marks.set(id, all);
        marksMove ||= reach(all) > 0.02;
      }
      if (seen.size > 0 || marksMove) end = Math.max(end, began + PATROL_MS);
      if (this.now() >= end) break;
      // A crowded scene is looked at less often, so the game keeps its speed.
      await wait(Math.min(end - this.now(), Math.max(120, (this.now() - start) * 10)));
    }
    const label = (o: Obj) => nameOf(thingOf(o, this.files));
    const notes: string[] = [];
    const found = look?.trim() ? this.named(look) : null;
    if (look?.trim()) {
      notes.push(...this.about(look, found, label));
      const way = found && steps.get(entityOf(found.o)?.id ?? "");
      if (way && way.length > 1) {
        // Over the whole time: a patrol may be back where it began.
        const box = noBox();
        for (const s of way) grow(box, s.middle);
        const seconds = metre((this.now() - began) / 1000);
        const span = (["x", "y", "z"] as const).flatMap((axis, i) => {
          const [a, b] = [at(box.low, i), at(box.high, i)];
          return b - a > 0.02 ? [`${axis} ${metre(a)} and ${metre(b)}`] : [];
        });
        notes.push(
          span.length > 0
            ? `In ${seconds} s it moved between ${span.join(", ")}.`
            : `It didn't move from its place in ${seconds} s.`,
        );
      }
    }
    for (const [id, places] of marks) {
      const drawn = steps.get(id)?.map((s) => s.middle);
      const note = drawn && leftBehind(id, places, drawn);
      if (note) notes.push(note);
    }
    for (const [id, all] of seen) notes.push(...walkNotes(id, all, label));
    let data: string | null = null;
    if (found?.box) {
      const target = found.o;
      await Promise.race([
        new Promise<void>((resolve) => {
          this.close = {
            target,
            done: (canvas) => {
              data = picture(canvas);
              resolve();
            },
          };
        }),
        wait(1500),
      ]);
      this.close = null;
    }
    return { notes: notes.slice(0, MAX_NOTES).map((n) => n.slice(0, 600)), data };
  }

  /** What a thing is, how large, where, and what it stands on. */
  private about(
    look: string,
    found: { o: Obj; box: Box | null } | null,
    label: (o: Obj) => string,
  ): string[] {
    if (!found) {
      const ids = [...entityThings(this.scenes()).keys()].slice(0, 30);
      return [
        `Nothing in the running game is called “${look.slice(0, 100)}”.` +
          (ids.length > 0 ? ` What is drawn for the scene file: ${ids.join(", ")}.` : ""),
      ];
    }
    const { o, box } = found;
    const name = nameOf(o);
    if (!box) {
      return [`“${name}” is there, but nothing is drawn for it: it has no model and no shape.`];
    }
    const size = [0, 1, 2].map((i) => metre(at(box.high, i) - at(box.low, i))).join(" × ");
    const [x, y, z] = middle(box).map(metre);
    const hidden = [...ancestors(o), o].find((p) => p.visible === false);
    const under = groundUnder(rootOf(o), o, box);
    const height = box.high[1] - box.low[1];
    const stands = !under
      ? "Nothing is under it."
      : under.gap < -Math.max(0.05, height * 0.1)
        ? `${metre(-under.gap)} m of it is inside ${label(under.on)}, which hides that part.`
        : under.gap > STANDS
          ? `It is ${metre(under.gap)} m above ${label(under.on)}.`
          : `It stands on ${label(under.on)}.`;
    return [
      `“${name}” is ${size} m (along x, y and z), with its middle at x ${x}, y ${y}, z ${z}. ` +
        (hidden ? `It isn't visible: “${nameOf(hidden)}” has visible = false. ` : "") +
        `${stands} ${this.onScreen(o, box)}`,
    ];
  }

  /** How large a thing is in the picture the player sees. */
  private onScreen(o: Obj, box: Box): string {
    const d = this.drawn.get(rootOf(o));
    const view = d?.canvas?.getBoundingClientRect();
    if (!d || !view) return "";
    const m = multiply(d.camera.projectionMatrix.elements, d.camera.matrixWorldInverse.elements);
    const points = corners(box).map((p) => {
      const w = at(m, 3) * p[0] + at(m, 7) * p[1] + at(m, 11) * p[2] + at(m, 15);
      const [px, py] = apply(m, p);
      return { x: px / w, y: py / w, w };
    });
    if (points.some((p) => p.w <= 0)) return "The player doesn't see it now: it is off the screen.";
    const xs = points.map((p) => p.x);
    const ys = points.map((p) => p.y);
    if (Math.min(...xs) > 1 || Math.max(...xs) < -1 || Math.min(...ys) > 1 || Math.max(...ys) < -1)
      return "The player doesn't see it now: it is off the screen.";
    const wide = Math.round(((Math.max(...xs) - Math.min(...xs)) / 2) * view.width);
    const high = Math.round(((Math.max(...ys) - Math.min(...ys)) / 2) * view.height);
    return `The player sees it about ${wide} × ${high} pixels large, in a view of ${Math.round(view.width)} × ${Math.round(view.height)}.`;
  }

  /** Selects what is at a point of the page. */
  pick(x: number, y: number): SceneObject | null {
    for (const scene of this.scenes()) {
      const d = this.drawn.get(scene);
      const view = d?.canvas?.getBoundingClientRect();
      if (!d || !view || view.width === 0 || view.height === 0) continue;
      const hit = meshAt(
        scene,
        d.camera,
        ((x - view.left) / view.width) * 2 - 1,
        1 - ((y - view.top) / view.height) * 2,
      );
      if (hit) return this.select(thingOf(hit, this.files).id);
    }
    return this.select(null);
  }

  private outline(scene: Obj) {
    const o = this.selected;
    const d = this.drawn.get(scene);
    const view = d?.canvas?.getBoundingClientRect();
    if (!o || !d || !view) return;
    const start = this.now();
    // A whole map takes a while to measure: not on every frame.
    const known = this.box;
    if (!known || start - known.at > known.cost * 50) {
      let box = worldBox(o);
      if (!box) {
        // A light or an empty group: a small box where it is.
        const e = o.matrixWorld.elements;
        const [px, py, pz] = [at(e, 12), at(e, 13), at(e, 14)];
        box = { low: [px - 0.15, py - 0.15, pz - 0.15], high: [px + 0.15, py + 0.15, pz + 0.15] };
      }
      this.box = { box, at: start, cost: this.now() - start };
    }
    const path = this.box?.box ? outline(this.box.box, d.camera, view) : "";
    this.frame ??= this.makeFrame();
    for (const p of this.frame.paths) p.setAttribute("d", path);
  }

  /** The lines are drawn over the page, so the game's scene and its pictures stay as they are. */
  private makeFrame() {
    const host = document.createElement("oxide-selection");
    host.style.cssText =
      "all:initial;position:fixed;inset:0;pointer-events:none;z-index:2147483647";
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.style.cssText = "position:absolute;inset:0;width:100%;height:100%;overflow:hidden";
    const paths = [
      ["#000", 4, 0.45],
      ["#ff9d5c", 2, 1],
    ].map(([color, width, opacity]) => {
      const p = document.createElementNS("http://www.w3.org/2000/svg", "path");
      p.style.cssText = `fill:none;stroke:${color};stroke-width:${width}px;stroke-opacity:${opacity}`;
      svg.append(p);
      return p;
    });
    host.append(svg);
    document.documentElement.append(host);
    return { host, paths };
  }
}
