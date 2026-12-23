import { afterEach, expect, it, vi } from "vitest";
import { isGameToHost } from "./protocol";
import {
  describe as about,
  invert,
  leftBehind,
  meshAt,
  ModelFiles,
  readModel,
  SceneWatch,
  sceneTree,
  thingOf,
  walkNotes,
  worldBox,
  type Camera,
  type Obj,
} from "./scene";
import { isViewerToHost } from "./viewer";

// Objects as three.js makes them, as far as the bridge reads them. The real ones are tried in
// Chrome: `cargo test -p oxide-agent --test real_games -- --ignored`.

let next = 1;
const at = (x: number, y: number, z: number) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1];
const xyz = (x = 0, y = 0, z = 0) => ({ x, y, z });

function obj(name: string, more: Partial<Obj> = {}, children: Obj[] = []): Obj {
  const o: Obj = {
    id: next++,
    name,
    type: "Group",
    visible: true,
    children,
    matrixWorld: { elements: at(0, 0, 0) },
    position: xyz(),
    rotation: xyz(),
    scale: xyz(1, 1, 1),
    ...more,
  };
  for (const c of children) c.parent = o;
  return o;
}
const scene = (name: string, children: Obj[]) =>
  obj(name, { type: "Scene", isScene: true }, children);

/** A square of 2 m, seen from +z, with a point in front so that it has some depth. */
function square(name: string, x: number, more: Partial<Obj> = {}, size = 1): Obj {
  const p = [
    [-size, -size, 0],
    [size, -size, 0],
    [size, size, 0],
    [-size, size, 0],
  ];
  const get = (axis: number) => (i: number) => p[i]?.[axis] ?? 0;
  const index = [0, 1, 2, 0, 2, 3];
  return obj(name, {
    type: "Mesh",
    isMesh: true,
    geometry: {
      attributes: { position: { count: 4, getX: get(0), getY: get(1), getZ: get(2) } },
      index: { count: 6, getX: (i) => index[i] ?? 0 },
    },
    material: {
      name: "Oak",
      type: "MeshStandardMaterial",
      color: { getHexString: () => "aa7744" },
    },
    matrixWorld: { elements: at(x, 0, 0) },
    position: xyz(x),
    ...more,
  });
}

/** Looks along -z from z = 10, 8 m wide and high. */
const camera = {
  ...obj("camera"),
  isOrthographicCamera: true,
  matrixWorld: { elements: at(0, 0, 10) },
  matrixWorldInverse: { elements: at(0, 0, -10) },
  projectionMatrix: {
    elements: [0.25, 0, 0, 0, 0, 0.25, 0, 0, 0, 0, -0.1, 0, 0, 0, -1, 1],
  },
} as Camera;

const none = () => new ModelFiles(async () => null);
const entity = (id: string) => ({ userData: { entity: { scene: "scenes/level.json", id } } });

it("lists objects in tree order, with equal ones in one group", () => {
  const crates = [1, 2, 3, 4, 5, 6].map((n) => square(`Crate_00${n}`, n, {}, 1));
  crates[2]?.children.push(obj("lid"));
  const s = scene("level", [
    obj("props", {}, [...crates, square("sign", 9)]),
    obj("spawn", { ...entity("spawn-1"), visible: false }),
  ]);
  const nodes = sceneTree([s], none(), 100);
  expect(nodes.map((n) => [n.depth, n.name, n.group ?? 0])).toEqual([
    [0, "level", 0],
    [1, "props", 0],
    [2, "Crate", 5],
    [3, "Crate_001", 0],
    [3, "Crate_002", 0],
    [3, "Crate_004", 0],
    [3, "Crate_005", 0],
    [3, "Crate_006", 0],
    // Not like the others: something is on it.
    [2, "Crate_003", 0],
    [3, "lid", 0],
    [2, "sign", 0],
    [1, "spawn", 0],
  ]);
  expect(nodes[0]?.triangles).toBe(14);
  expect(nodes[2]?.triangles).toBe(10);
  expect(nodes[3]?.position).toEqual([1, 0, 0]);
  expect(nodes.at(-1)).toMatchObject({
    visible: false,
    entity: { scene: "scenes/level.json", id: "spawn-1" },
  });
  expect(isGameToHost({ source: "oxide-game", type: "scene", nonce: "n", id: 1, nodes })).toBe(
    true,
  );
});

it("stops at the cap without losing what stands beside something deep", () => {
  const deep = obj(
    "deep",
    {},
    [..."abcdefghij"].map((c) => obj(c, {}, [obj(`${c}${c}`)])),
  );
  const s = scene("level", [deep, obj("last")]);
  const nodes = sceneTree([s], none(), 6);
  expect(nodes.map((n) => n.name)).toEqual(["level", "deep", "a", "b", "c", "last"]);
  expect(nodes[1]?.hidden).toBe(14);
  // a, b and c didn't get to show what is in them.
  expect(nodes.slice(2, 5).map((n) => n.hidden)).toEqual([1, 1, 1]);
  const many = scene(
    "many",
    Array.from({ length: 50 }, (_, i) => obj(`n${i}`)),
  );
  const [, head, ...members] = sceneTree([many], none(), 12);
  expect(head).toMatchObject({ group: 50, hidden: 40 });
  expect(members).toHaveLength(10);
});

const GLTF = {
  accessors: [{ count: 4, min: [-1, -1, 0], max: [1, 1, 0] }],
  meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
  nodes: [{ mesh: 0 }],
};

it("knows a model's file by its meshes, and one copy of it from several", async () => {
  const read = vi.fn(async () => GLTF);
  const files = new ModelFiles(read);
  files.loaded("http://g/crate.glb?v=1", "crate.glb");
  files.loaded("http://g/crate.glb?v=1", "crate.glb");
  await files.ready();
  await files.ready();
  expect(read).toHaveBeenCalledTimes(1);
  const holder = (x: number) => obj(`h${x}`, { position: xyz(x) }, [square("Crate", x)]);
  const s = scene("level", [obj("crates", {}, [holder(1), holder(2)]), square("own", 9, {}, 3)]);
  const nodes = sceneTree([s], files, 100);
  const named = nodes.filter((n) => n.file).map((n) => [n.name, n.file]);
  expect(named).toEqual([
    ["h1", "crate.glb"],
    ["h2", "crate.glb"],
  ]);
  // A click on the mesh means the holder the game moves.
  const mesh = s.children[0]?.children[1]?.children[0] as Obj;
  expect(thingOf(mesh, files).name).toBe("h2");
  // The same mesh in two files says nothing.
  files.add("other.glb", GLTF);
  expect(sceneTree([s], files, 100).some((n) => n.file)).toBe(false);
});

it("reads only the JSON of a GLB, also from a server without ranges", async () => {
  const json = new TextEncoder().encode(JSON.stringify(GLTF));
  const file = new Uint8Array(20 + json.length + 1000);
  const view = new DataView(file.buffer);
  [0x46546c67, 2, file.length, json.length, 0x4e4f534a].forEach((n, i) =>
    view.setUint32(i * 4, n, true),
  );
  file.set(json, 20);
  const asked: string[] = [];
  const serve = (ranges: boolean) =>
    (async (_url: unknown, init?: RequestInit) => {
      const range = new Headers(init?.headers).get("Range") ?? "";
      asked.push(range);
      const [from = 0, to = 0] = range.replace("bytes=", "").split("-").map(Number);
      const body = ranges ? file.slice(from, to + 1) : file;
      return {
        ok: true,
        status: ranges ? 206 : 200,
        arrayBuffer: async () => body.buffer.slice(0, body.length),
      };
    }) as unknown as typeof fetch;
  expect(await readModel(serve(true), "a.glb?v=2")).toEqual(GLTF);
  expect(asked).toEqual(["bytes=0-19", `bytes=20-${19 + json.length}`]);
  expect(await readModel(serve(false), "a.GLB")).toEqual(GLTF);
  file[0] = 0;
  expect(await readModel(serve(true), "a.glb")).toBeNull();
});

it("finds the nearest visible mesh under the mouse", () => {
  const behind = square("behind", 0, { matrixWorld: { elements: at(0, 0, -5) } }, 3);
  const front = square("front", 0);
  const ghost = square("ghost", 0, { visible: false, matrixWorld: { elements: at(0, 0, 3) } }, 3);
  const glass = square("glass", 0, {
    material: { transparent: true, opacity: 0 },
    matrixWorld: { elements: at(0, 0, 2) },
  });
  const away = square("away", 0, {
    matrixWorld: { elements: [-1, 0, 0, 0, 0, 1, 0, 0, 0, 0, -1, 0, 0, 0, 4, 1] },
  });
  const s = scene("level", [behind, front, ghost, glass, away]);
  expect(meshAt(s, camera, 0, 0)?.name).toBe("front");
  // 4 m from the middle to the edge of the picture.
  expect(meshAt(s, camera, 0.5, 0)?.name).toBe("behind");
  expect(meshAt(s, camera, 0.9, 0)).toBeNull();
  // Three copies of one mesh.
  const copies = square("copies", 0, {
    isInstancedMesh: true,
    count: 3,
    instanceMatrix: { array: [...at(-3, 0, 0), ...at(0, 0, 0), ...at(3, 0, 0)] },
  });
  const rows = scene("rows", [copies]);
  expect(meshAt(rows, camera, 0.75, 0)?.name).toBe("copies");
  expect(meshAt(rows, camera, 0.4, 0)).toBeNull();
  expect(worldBox(copies)).toEqual({ low: [-4, -1, 0], high: [4, 1, 0] });
});

it("takes parts made in code for one thing, and a folder of them for a folder", () => {
  const parts = [square("torso", 0), square("nose", 0)];
  const hero = obj("hero", { position: xyz(3) }, parts);
  const stone = square("", 5);
  scene("level", [obj("actors", {}, [hero, stone])]);
  expect(thingOf(parts[1] as Obj, none())).toBe(hero);
  expect(thingOf(stone, none())).toBe(stone);
  const sign = square("sign", 0);
  const placed = obj("post", entity("post-1"), [sign]);
  scene("level", [placed]);
  expect(thingOf(sign, none())).toBe(placed);
  const seen = about(sign, none());
  expect(seen).toMatchObject({
    name: "sign",
    path: [{ name: "level" }, { name: "post" }],
    size: [2, 2, 0],
    bottom: -1,
    triangles: 2,
    materials: [{ name: "Oak", type: "MeshStandardMaterial", color: "#aa7744" }],
    entity: { scene: "scenes/level.json", id: "post-1" },
    holder: placed.id,
  });
  expect(about(placed, none())).not.toHaveProperty("holder");
  const message = { source: "oxide-game", type: "object", nonce: "n", id: 0, object: seen };
  expect(isGameToHost(message)).toBe(true);
  expect(isGameToHost({ ...message, object: { ...seen, name: 7 } })).toBe(false);
  expect(isGameToHost({ ...message, object: { ...seen, position: [0, NaN, 0] } })).toBe(false);
});

const w = window as unknown as { __THREE_DEVTOOLS__?: EventTarget };
afterEach(() => {
  delete w.__THREE_DEVTOOLS__;
  document.querySelector("oxide-selection")?.remove();
  vi.restoreAllMocks();
});

const announce = (detail: unknown, type = "observe") =>
  w.__THREE_DEVTOOLS__?.dispatchEvent(new CustomEvent(type, { detail }));

it("follows the scene the game draws", () => {
  let now = 0;
  vi.spyOn(performance, "now").mockImplementation(() => now);
  const watch = new SceneWatch(none());
  expect(watch.tree(10)).toEqual([]);
  expect(watch.problem()).toMatch(/didn't announce/);
  announce({ revision: "188" }, "register");
  expect(watch.problem()).toMatch(/no scene yet/);

  const first = scene("first", [square("box", 0)]);
  const second = scene("second", [square("ball", 0)]);
  announce(first);
  announce(second);
  // Nothing is drawn yet: the one made last.
  expect(watch.tree(10)[0]?.name).toBe("second");
  const drawn: unknown[] = [];
  let target: unknown = null;
  const canvas = document.createElement("canvas");
  canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: 400, height: 400 }) as DOMRect;
  const renderer = {
    domElement: canvas,
    getRenderTarget: () => target,
    render(s: unknown) {
      drawn.push(s);
      return "done";
    },
  };
  announce(renderer);
  const draw = renderer.render as (...a: unknown[]) => unknown;
  expect(draw(first, camera)).toBe("done");
  // A picture of the other scene, for a texture, isn't what the player sees.
  target = {};
  draw(second, camera);
  target = null;
  expect(watch.scenes().map((s) => s.name)).toEqual(["first"]);

  // The box is drawn over the page, not into the scene.
  const box = first.children[0] as Obj;
  expect(watch.select(box.id)?.name).toBe("box");
  draw(first, camera);
  const line = () => document.querySelector("oxide-selection path")?.getAttribute("d");
  expect(line()).toContain("150.0 250.0");
  expect(first.children).toHaveLength(1);

  now = 5000;
  draw(second, camera);
  expect(watch.scenes().map((s) => s.name)).toEqual(["second"]);
  // What was selected isn't in it.
  expect(watch.select(box.id)).toBeNull();
  expect(line()).toBeUndefined();
  expect(watch.pick(200, 200)?.name).toBe("ball");
  expect(watch.pick(5, 5)).toBeNull();
  expect(drawn).toHaveLength(4);
});

it("inverts matrices, and says when it can't", () => {
  const m = [2, 0, 0, 0, 0, 0, 3, 0, 0, -1, 0, 0, 5, 6, 7, 1];
  const back = invert(m) ?? [];
  const one = [0, 1, 2, 3].map((r) =>
    [0, 1, 2, 3].map((c) =>
      [0, 1, 2, 3].reduce((n, k) => n + (m[k * 4 + r] ?? 0) * (back[c * 4 + k] ?? 0), 0),
    ),
  );
  one.forEach((row, r) => row.forEach((v, c) => expect(v).toBeCloseTo(r === c ? 1 : 0)));
  expect(invert([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1])).toBeNull();
});

it("checks what the asset viewer says", () => {
  const m = { source: "oxide-viewer", nonce: "n" };
  expect(isViewerToHost({ source: "oxide-viewer", type: "hello" })).toBe(true);
  expect(isViewerToHost({ ...m, type: "shown", problems: [null, "It can't be shown."] })).toBe(
    true,
  );
  expect(isViewerToHost({ ...m, type: "shown", problems: [1] })).toBe(false);
  const thumb = { ...m, type: "thumb", key: "k", data: "data:image/png;base64,AA" };
  expect(isViewerToHost(thumb)).toBe(true);
  expect(isViewerToHost({ ...thumb, data: "data:text/html,<script>" })).toBe(false);
  expect(isViewerToHost({ ...thumb, nonce: undefined })).toBe(false);
});

it("says when a thing walks on over nothing, and when it is in the ground", () => {
  const on = obj("platform-1");
  const step = (x: number, low: number, gap: number | null) => ({
    middle: [x, low + 0.2, 0] as [number, number, number],
    low,
    height: 0.4,
    ground: gap === null ? null : { gap, on },
  });
  const say = (...steps: Array<ReturnType<typeof step>>) =>
    walkNotes("hedgehog", steps, (o) => String(o.name));
  // To and fro on its platform, and a jump over a gap: nothing to say.
  expect(say(step(10, 1.5, 0), step(12, 1.5, 0.02))).toEqual([]);
  expect(say(step(10, 1.5, 0), step(12, 2.6, null), step(14, 1.5, 0))).toEqual([]);
  // A bird was never on the ground.
  expect(say(step(10, 5, 3), step(12, 5, null))).toEqual([]);
  const [over] = say(step(12, 1.5, 0), step(12.8, 1.5, null), step(13.5, 1.5, 4));
  expect(over).toContain("hedgehog goes over the edge of platform-1");
  expect(over).toContain("at x 12.8 to 13.5, z 0");
  expect(say(step(10, 1.3, -0.2), step(11, 1.3, -0.2))).toEqual([
    "hedgehog is 0.2 m deep in platform-1 instead of standing on it.",
  ]);
});

it("says when the game moves something else than what is drawn", () => {
  const still: Array<[number, number, number]> = [
    [10.5, 1.7, 0],
    [10.6, 1.7, 0],
  ];
  const walks: Array<[number, number, number]> = [
    [10.5, 1.5, 0],
    [12, 1.5, 0],
  ];
  expect(leftBehind("hedgehog", walks, still)).toContain("hedgehog stays where it is");
  // Both move, or neither does.
  expect(leftBehind("hedgehog", walks, walks)).toBeNull();
  expect(leftBehind("hedgehog", still, still)).toBeNull();
});
