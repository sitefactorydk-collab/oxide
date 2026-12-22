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
    };

export type HostToGame =
  | { source: "oxide-host"; type: "connect"; nonce: string }
  | { source: "oxide-host"; type: "capture"; nonce: string; id: number; maxSide: number };

const LEVELS = new Set<unknown>(["error", "warn", "info", "log", "debug"]);

/** The most lines one message may carry. */
export const MAX_BATCH = 100;
/** The longest line, in characters. */
export const MAX_LINE = 4000;
/** The longest picture, in characters of its `data:` URL. */
export const MAX_PICTURE = 2_000_000;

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
        (m.data === null ||
          (typeof m.data === "string" &&
            m.data.length <= MAX_PICTURE &&
            m.data.startsWith("data:image/jpeg;base64,")))
      );
    default:
      return false;
  }
}
