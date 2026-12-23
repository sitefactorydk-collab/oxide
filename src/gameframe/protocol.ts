/**
 * Messages between Oxide's window and the bridge inside a game's frame (Phase 50).
 *
 * The frame says `hello` on every page load; the window answers `connect` with a fresh nonce,
 * and every later message in both directions carries it. Both sides also check the sender's
 * window and origin. Whatever comes from the game is untrusted: it shares its page with the
 * bridge, so its messages are checked for shape and only ever shown as text.
 */

export type GameLogLevel = "error" | "warn" | "info" | "log" | "debug";

/** One line of the game's console. */
export interface GameLogEntry {
  level: GameLogLevel;
  text: string;
  /** Where it came from: `src/main.js:12:5`. */
  at?: string;
}

/** One object of the running scene, in tree order: a parent comes before its children. */
export interface SceneNode {
  /** three.js' own `id`: good until the page loads again. */
  id: number;
  depth: number;
  name: string;
  /** `Mesh`, `Group`, `Bone`, … */
  type: string;
  visible: boolean;
  /** In the world, in metres. */
  position: [number, number, number];
  /** With everything in it. */
  triangles: number;
  /** The model file it was loaded from, when known; only on the topmost object of it. */
  file?: string;
  /** The entity of a scene file it stands for. */
  entity?: SceneEntityRef;
  /** This line stands for so many equal objects, which follow it (their insides left out). */
  group?: number;
  /** Objects inside it that aren't listed. */
  hidden?: number;
}

/** An entity of one of the game's scene files (`scenes/level.json`). */
export interface SceneEntityRef {
  scene: string;
  id: string;
}

export interface SceneMaterial {
  name: string;
  type: string;
  /** `#rrggbb` */
  color?: string;
}

/** What the Scene view shows about the selected object. */
export interface SceneObject {
  id: number;
  name: string;
  type: string;
  visible: boolean;
  /** From the scene down to its parent. */
  path: Array<{ id: number; name: string }>;
  position: [number, number, number];
  /** Degrees, around its parent's axes. */
  rotation: [number, number, number];
  scale: [number, number, number];
  /** The box around it in the world (`null`: it has no visible shape). */
  size: [number, number, number] | null;
  /** The height of its lowest point. */
  bottom: number | null;
  triangles: number;
  materials: SceneMaterial[];
  file?: string;
  /** The entity it belongs to: itself, or something it is part of. */
  entity?: SceneEntityRef;
  /** The object that stands for the entity, when it is another one. */
  holder?: number;
}

export type GameToHost =
  | { source: "oxide-game"; type: "hello" }
  | {
      source: "oxide-game";
      type: "log";
      nonce: string;
      entries: GameLogEntry[];
      /** Lines left out because the game wrote too many at once. */
      dropped: number;
    }
  | { source: "oxide-game"; type: "drawn"; nonce: string }
  | {
      source: "oxide-game";
      type: "picture";
      nonce: string;
      id: number;
      /** A JPEG `data:` URL, or `null` with the reason. */
      data: string | null;
      problem?: string;
    }
  | {
      source: "oxide-game";
      type: "scene";
      nonce: string;
      id: number;
      nodes: SceneNode[];
      /** Why there are none. */
      problem?: string;
    }
  | {
      source: "oxide-game";
      type: "object";
      nonce: string;
      /** The request it answers; `0`: the user picked it in the game. */
      id: number;
      /** `null`: it is gone, or nothing was picked. */
      object: SceneObject | null;
    }
  | {
      source: "oxide-game";
      type: "studied";
      nonce: string;
      id: number;
      /** Sentences for the AI. */
      notes: string[];
      /** The close-up as a JPEG `data:` URL. */
      data: string | null;
    };

export type HostToGame =
  | { source: "oxide-host"; type: "connect"; nonce: string }
  | { source: "oxide-host"; type: "capture"; nonce: string; id: number; maxSide: number }
  | { source: "oxide-host"; type: "scene"; nonce: string; id: number }
  /** Watches the game for `ms`, for the AI: what moves wrongly, and one thing from close by. */
  | {
      source: "oxide-host";
      type: "study";
      nonce: string;
      id: number;
      look: string | null;
      ms: number;
      maxSide: number;
    }
  /** Boxes an object in the game and answers with what is known about it. */
  | { source: "oxide-host"; type: "select"; nonce: string; id: number; object: number | null }
  /** While on, a click selects and the game doesn't get it. */
  | { source: "oxide-host"; type: "pick"; nonce: string; on: boolean };

const LEVELS = new Set<unknown>(["error", "warn", "info", "log", "debug"]);

/** The most lines one message may carry. */
export const MAX_BATCH = 100;
/** The longest line, in characters. */
export const MAX_LINE = 4000;
/** The longest picture, in characters of its `data:` URL. */
export const MAX_PICTURE = 2_000_000;

/** The most objects a scene's tree lists. */
export const MAX_NODES = 2000;
/** The longest name or path in a tree, in characters. */
const MAX_NAME = 300;

const isName = (v: unknown): v is string => typeof v === "string" && v.length <= MAX_NAME;
const isCount = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const isVector = (v: unknown) => Array.isArray(v) && v.length === 3 && v.every(isCount);
const orNone = (v: unknown, is: (v: unknown) => boolean) => v === undefined || is(v);

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null;
}

const isEntity = (v: unknown) => isRecord(v) && isName(v.scene) && isName(v.id);

function isNode(v: unknown): v is SceneNode {
  return (
    isRecord(v) &&
    isCount(v.id) &&
    isCount(v.depth) &&
    isName(v.name) &&
    isName(v.type) &&
    typeof v.visible === "boolean" &&
    isVector(v.position) &&
    isCount(v.triangles) &&
    orNone(v.file, isName) &&
    orNone(v.entity, isEntity) &&
    orNone(v.group, isCount) &&
    orNone(v.hidden, isCount)
  );
}

function isObject(v: unknown): v is SceneObject {
  return (
    isRecord(v) &&
    isCount(v.id) &&
    isName(v.name) &&
    isName(v.type) &&
    typeof v.visible === "boolean" &&
    Array.isArray(v.path) &&
    v.path.length <= 100 &&
    v.path.every((p) => isRecord(p) && isCount(p.id) && isName(p.name)) &&
    isVector(v.position) &&
    isVector(v.rotation) &&
    isVector(v.scale) &&
    (v.size === null || isVector(v.size)) &&
    (v.bottom === null || isCount(v.bottom)) &&
    isCount(v.triangles) &&
    Array.isArray(v.materials) &&
    v.materials.length <= 20 &&
    v.materials.every(
      (m) =>
        isRecord(m) &&
        isName(m.name) &&
        isName(m.type) &&
        orNone(m.color, (c) => typeof c === "string" && /^#[0-9a-f]{6}$/.test(c)),
    ) &&
    orNone(v.file, isName) &&
    orNone(v.entity, isEntity) &&
    orNone(v.holder, isCount)
  );
}

function isEntry(e: unknown): e is GameLogEntry {
  if (typeof e !== "object" || e === null) return false;
  const x = e as Record<string, unknown>;
  return (
    LEVELS.has(x.level) &&
    typeof x.text === "string" &&
    x.text.length <= MAX_LINE &&
    (x.at === undefined || (typeof x.at === "string" && x.at.length <= 500))
  );
}

const isJpeg = (v: unknown) =>
  typeof v === "string" && v.length <= MAX_PICTURE && v.startsWith("data:image/jpeg;base64,");

/** Whether `data` is a well-formed message from a game's bridge. */
export function isGameToHost(data: unknown): data is GameToHost {
  if (typeof data !== "object" || data === null) return false;
  const m = data as Record<string, unknown>;
  if (m.source !== "oxide-game") return false;
  if (m.type === "hello") return true;
  if (typeof m.nonce !== "string") return false;
  switch (m.type) {
    case "drawn":
      return true;
    case "log":
      return (
        Array.isArray(m.entries) &&
        m.entries.length <= MAX_BATCH &&
        m.entries.every(isEntry) &&
        typeof m.dropped === "number"
      );
    case "picture":
      return (
        typeof m.id === "number" &&
        (m.problem === undefined || typeof m.problem === "string") &&
        (m.data === null || isJpeg(m.data))
      );
    case "scene":
      return (
        typeof m.id === "number" &&
        Array.isArray(m.nodes) &&
        m.nodes.length <= MAX_NODES &&
        m.nodes.every(isNode) &&
        orNone(m.problem, isName)
      );
    case "studied":
      return (
        typeof m.id === "number" &&
        Array.isArray(m.notes) &&
        m.notes.length <= 20 &&
        m.notes.every((n) => typeof n === "string" && n.length <= 1000) &&
        (m.data === null || isJpeg(m.data))
      );
    case "object":
      return typeof m.id === "number" && (m.object === null || isObject(m.object));
    default:
      return false;
  }
}
