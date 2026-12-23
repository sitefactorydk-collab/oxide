import type { GameSession } from "@/bindings";
import type { ViewedModel } from "@/gameframe/viewer";

/** One model the viewer shows, with the words under it. */
export interface Shown {
  model: ViewedModel;
  label?: string;
}

/** A file of the open game. `modifiedAt` makes a changed file another address. */
export function assetUrl(session: GameSession, path: string, modifiedAt: number): ViewedModel {
  const encoded = path.split("/").map(encodeURIComponent);
  return {
    url: `${session.baseUrl}${encoded.join("/")}?v=${modifiedAt}`,
    base: `${session.baseUrl}${encoded
      .slice(0, -1)
      .map((p) => `${p}/`)
      .join("")}`,
  };
}

/** An earlier content of the same file. */
export function versionUrl(session: GameSession, path: string, hash: string): ViewedModel {
  const kind = path.toLowerCase().endsWith(".gltf") ? "gltf" : "glb";
  return {
    url: `${session.baseUrl}__oxide/old/${hash}.${kind}`,
    base: assetUrl(session, path, 0).base,
  };
}

/** Small pictures by key (path and time), kept while Oxide runs. */
const pictures = new Map<string, string | null>();
const MAX_PICTURES = 400;

/** Whether a picture was made, or can't be. */
export const hasPicture = (key: string) => pictures.has(key);

export function keepPicture(key: string, data: string | null) {
  const [oldest] = pictures.keys();
  if (pictures.size >= MAX_PICTURES && oldest !== undefined) pictures.delete(oldest);
  pictures.set(key, data);
}

/** The small picture for a key, once it is made. */
export const smallPicture = (key: string) => pictures.get(key) ?? null;
