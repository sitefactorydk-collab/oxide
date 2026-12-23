/**
 * Messages between Oxide's window and the asset viewer (Phase 51b), the page
 * `crates/oxide-agent/src/games/viewer/` that shows a game's models. It runs in a frame on the
 * game's origin, so what it says is checked like the game's own messages.
 */

/** A model file: its address, and where files a `.gltf` names are. */
export interface ViewedModel {
  url: string;
  base: string;
}

export type HostToViewer =
  /** One model, or two versions of one to compare. */
  | {
      source: "oxide-host";
      type: "show";
      nonce: string;
      models: ViewedModel[];
      background: string;
    }
  | ({ source: "oxide-host"; type: "thumb"; nonce: string; key: string } & ViewedModel)
  /** A picture for the AI: the model from its front and from its side. */
  | ({ source: "oxide-host"; type: "look"; nonce: string } & ViewedModel);

export type ViewerToHost =
  | { source: "oxide-viewer"; type: "hello" }
  /** What `show` asked for is there; a problem for each model that couldn't be loaded. */
  | { source: "oxide-viewer"; type: "shown"; nonce: string; problems: Array<string | null> }
  /** What `look` asked for: a JPEG as a `data:` URL (`null`: it couldn't be made). */
  | { source: "oxide-viewer"; type: "looked"; nonce: string; data: string | null }
  /** A small PNG as a `data:` URL (`null`: it couldn't be made). */
  | { source: "oxide-viewer"; type: "thumb"; nonce: string; key: string; data: string | null };

const isText = (v: unknown, max: number): v is string => typeof v === "string" && v.length <= max;

export function isViewerToHost(data: unknown): data is ViewerToHost {
  if (typeof data !== "object" || data === null) return false;
  const m = data as Record<string, unknown>;
  if (m.source !== "oxide-viewer") return false;
  if (m.type === "hello") return true;
  if (typeof m.nonce !== "string") return false;
  if (m.type === "shown") {
    return (
      Array.isArray(m.problems) &&
      m.problems.length <= 2 &&
      m.problems.every((p) => p === null || isText(p, 300))
    );
  }
  if (m.type === "looked") {
    return (
      m.data === null || (isText(m.data, 1_500_000) && m.data.startsWith("data:image/jpeg;base64,"))
    );
  }
  return (
    m.type === "thumb" &&
    isText(m.key, 1000) &&
    (m.data === null || (isText(m.data, 400_000) && m.data.startsWith("data:image/png;base64,")))
  );
}
