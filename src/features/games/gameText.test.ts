import { describe, expect, it } from "vitest";
import type { SceneNode, SceneObject } from "@/gameframe/protocol";
import { fakeAsset, fakeEntity } from "@/test/fakeGames";
import {
  assetFileName,
  assetFolder,
  changeAssetMessage,
  designStyle,
  makeAssetMessage,
  newEntityId,
  standingHeight,
} from "./assetText";
import { findAgain, markedLine, parentsOf, reference, treeRows } from "./sceneTree";

const node = (id: number, depth: number, name: string, more: Partial<SceneNode> = {}) =>
  ({
    id,
    depth,
    name,
    type: "Group",
    visible: true,
    position: [0, 0, 0],
    triangles: 12,
    ...more,
  }) satisfies SceneNode;

const entity = (id: string) => ({ entity: { scene: "scenes/level.json", id } });
const NODES = [
  node(1, 0, "Scene"),
  node(2, 1, "enemies"),
  node(3, 2, "skeleton", { group: 2 }),
  node(3, 3, "skeleton-1", { file: "a/skeleton.glb" }),
  node(4, 3, "skeleton-2", { file: "a/skeleton.glb", triangles: 0, ...entity("s2") }),
  node(5, 1, "hero", { file: "a/hero.glb", ...entity("s2") }),
  node(6, 2, "Hips", { type: "Bone" }),
];
const names = (...a: Parameters<typeof treeRows>) => treeRows(...a).map((r) => r.node.name);

describe("the scene's lines", () => {
  it("start with folders open and models closed", () => {
    expect(names(NODES, {}, null, "")).toEqual(["Scene", "enemies", "skeleton", "hero"]);
    expect(names(NODES, { "2": false, "5": true }, null, "")).toEqual([
      "Scene",
      "enemies",
      "hero",
      "Hips",
    ]);
  });
  it("open what is around the selected object", () => {
    expect(names(NODES, { "2": false }, 4, "")).toContain("skeleton-2");
    expect(parentsOf(NODES, 4).map((n) => n.name)).toEqual(["Scene", "enemies", "skeleton"]);
  });
  it("are searched by name, type, file and entity", () => {
    expect(names(NODES, {}, null, "bone")).toEqual(["Hips"]);
    expect(names(NODES, {}, null, " skeleton.glb 2 ")).toEqual(["skeleton-2"]);
    expect(names(NODES, {}, null, "zombie")).toEqual([]);
  });
});

const object: SceneObject = {
  id: 9,
  name: "Skull",
  type: "Mesh",
  visible: true,
  path: [
    { id: 1, name: "Scene" },
    { id: 4, name: "skeleton-2" },
  ],
  position: [54.1234, 0, 12],
  rotation: [0, 0, 0],
  scale: [1, 1, 1],
  size: [0.3, 0.4, 0.3],
  bottom: 1.5,
  triangles: 200,
  materials: [],
  file: "a/skeleton.glb",
  ...entity("s2"),
  holder: 4,
};

describe("an object", () => {
  it("is marked at the nearest line there is", () => {
    expect(markedLine(NODES, object)).toBe(4);
    expect(markedLine(NODES, null)).toBeNull();
  });
  it("is found again after a reload", () => {
    // Two things stand for s2: the one that can be seen.
    expect(findAgain(NODES, { name: "x", type: "", ...entity("s2") })?.name).toBe("hero");
    expect(findAgain(NODES, { name: "Hips", type: "Bone" })?.id).toBe(6);
    expect(findAgain(NODES, { name: "Hips", type: "Mesh" })).toBeUndefined();
  });
  it("is told to the AI with its place, size, file and entity", () => {
    expect(reference(object)).toBe(
      "[In the game: “Skull” (Mesh); in Scene › skeleton-2; at 54.123, 0, 12; " +
        "0.3 × 0.4 × 0.3 m (width, height, depth); model a/skeleton.glb; " +
        "part of entity “s2” in scenes/level.json]",
    );
  });
});

describe("messages about models", () => {
  it("name the file after the asset, beside the others", () => {
    expect(assetFileName("  Rusty Barrel! ")).toBe("rusty-barrel");
    expect(assetFileName("Fässchen #2")).toBe("fasschen-2");
    expect(assetFileName("樽")).toBe("");
    expect(assetFolder([])).toBe("assets/models");
    const at = ["m/a.glb", "models/b.glb", "models/c.glb"].map((p) => fakeAsset(p));
    expect(assetFolder(at)).toBe("models");
  });
  it("take the style from DESIGN.md", () => {
    const design =
      "# Swamp\n\nFrogs.\n\n## How it looks\r\n\r\n- Low poly\n- Mossy greens\n\n## Winning\nx";
    expect(designStyle(design)).toBe("Low poly Mossy greens");
    expect(designStyle("# Swamp\nIt looks nice.")).toBeNull();
    expect(designStyle(`## Art style\n${"moss ".repeat(200)}`)?.length).toBeLessThan(402);
  });
  it("say what to make and what to leave alone", () => {
    const text = makeAssetMessage(
      { name: "Barrel", purpose: "Breaks when hit", height: "1,1", style: "" },
      "assets/models/barrel.glb",
      true,
    );
    expect(text).toContain("game-assets skill");
    expect(text).toContain("saved as assets/models/barrel.glb");
    expect(text).toContain("about 1.1 m high");
    expect(text).not.toContain("Style");
    expect(text).toContain("I place it myself");
    const change = changeAssetMessage(fakeAsset("a/barrel.glb"));
    expect(change).toContain("It has 1 × 1.2 × 1 m and 412 triangles now.");
    expect(change.endsWith("What to change: ")).toBe(true);
  });
  it("give a new copy a free id and stand it on the ground", () => {
    const scene = {
      path: "scenes/level.json",
      entities: [fakeEntity("barrel-1"), fakeEntity("barrel-3")],
      problems: [],
    };
    expect(newEntityId("a/Barrel.glb", scene)).toBe("barrel-2");
    expect(newEntityId("a/Barrel.glb", undefined)).toBe("barrel-1");
    expect(standingHeight(fakeAsset("a.glb", { low: [0, -0.55, 0] }))).toBe("0.55");
    expect(standingHeight(fakeAsset("a.glb"))).toBe("0");
  });
});
