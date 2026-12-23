import type { GameAsset, GameScene } from "@/bindings";
import { metres, number } from "./sceneTree";

/** `Rusty Barrel!` → `rusty-barrel`: a file name every system and web server takes. */
export function assetFileName(name: string): string {
  return name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
}

export const fileOf = (path: string) => path.split("/").pop() ?? path;
const stemOf = (path: string) => fileOf(path).replace(/\.[^.]+$/, "");

/** Where new models go: beside the game's other ones. */
export function assetFolder(assets: GameAsset[]): string {
  const folders = assets.map((a) => a.path.split("/").slice(0, -1).join("/"));
  const count = (f: string) => folders.filter((x) => x === f).length;
  const [most] = [...new Set(folders)].sort((a, b) => count(b) - count(a));
  return most || "assets/models";
}

/** What a game's DESIGN.md says about how things look, in a few hundred characters. */
export function designStyle(design: string): string | null {
  const lines = design.replace(/\r\n/g, "\n").split("\n");
  const at = lines.findIndex((l) =>
    /^#{1,6}\s.*\b(looks?|styles?|visuals?|art|graphics)\b/i.test(l),
  );
  if (at < 0) return null;
  const rest = lines.slice(at + 1);
  const end = rest.findIndex((l) => /^#{1,6}\s/.test(l));
  const text = rest
    .slice(0, end < 0 ? undefined : end)
    .map((l) => l.replace(/^\s*[-*]\s+/, "").trim())
    .filter(Boolean)
    .join(" ");
  if (text.length <= 400) return text || null;
  return `${text.slice(0, 400).replace(/\s+\S*$/, "")}…`;
}

export interface NewAsset {
  name: string;
  /** What it is for in the game. */
  purpose: string;
  /** In metres; empty: the model decides. */
  height: string;
  style: string;
}

/** The message **Make an asset…** prepares. The work follows the game-assets skill. */
export function makeAssetMessage(a: NewAsset, path: string, hasScene: boolean): string {
  return [
    "Make a 3D model in Blender for this game, with the game-assets skill.",
    `- Name: ${a.name.trim()}, saved as ${path}`,
    a.purpose.trim() && `- What it is for: ${a.purpose.trim()}`,
    a.height.trim() && `- Size: about ${a.height.trim().replace(",", ".")} m high`,
    a.style.trim() && `- Style: ${a.style.trim()}`,
    hasScene
      ? "Don't put it into the game yet: I place it myself."
      : "Then load it in the game where it belongs.",
  ]
    .filter(Boolean)
    .join("\n");
}

/** The message **Change this one…** starts; the user writes the rest. */
export function changeAssetMessage(a: GameAsset): string {
  const facts = [
    a.dimensions && metres(a.dimensions),
    a.triangles > 0 && `${a.triangles} triangles`,
  ].filter(Boolean);
  return (
    `Change the model ${a.path} in Blender, with the game-assets skill. ` +
    (facts.length > 0 ? `It has ${facts.join(" and ")} now. ` : "") +
    "Keep its file name, its origin and what I don't mention.\nWhat to change: "
  );
}

/** A free id for another copy: `barrel-1`, `barrel-2`, … */
export function newEntityId(path: string, scene: GameScene | undefined): string {
  const base = assetFileName(stemOf(path)) || "model";
  const taken = new Set(scene?.entities.map((e) => e.id));
  let n = 1;
  while (taken.has(`${base}-${n}`)) n++;
  return `${base}-${n}`;
}

/** How high to put a model so that it stands on the ground (y = 0). */
export const standingHeight = (a: GameAsset) => (a.low ? number(-a.low[1]) : "0");
