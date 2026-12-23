import { useEffect, useRef, useState, type RefObject } from "react";
import type { GameSession } from "@/bindings";
import {
  isGameToHost,
  type GameLogEntry,
  type GameToHost,
  type HostToGame,
  type SceneNode,
  type SceneObject,
} from "@/gameframe/protocol";

/**
 * What a game's frame may do. `allow-same-origin` keeps the game's own origin (its saves);
 * that origin is never Oxide's, and no window gives a remote origin any command.
 */
export const GAME_FRAME_SANDBOX = "allow-scripts allow-same-origin allow-pointer-lock";

/** How long a game may stay silent before Oxide says so. */
const SILENT_MS = 8_000;
/** The first picture is taken this long after the first drawing (past a loading screen). */
const FIRST_PICTURE_MS = 3_000;
const PICTURE_EVERY_MS = 60_000;
/** The shortest time between two pictures taken when the player leaves the game. */
const PICTURE_GAP_MS = 5_000;
const PICTURE_SIDE = 640;

export interface GameEvents {
  /** A page of the game started loading (also when the game reloads itself). */
  onStart: () => void;
  onLog: (entries: GameLogEntry[], dropped: number) => void;
  /** The game drew something for the first time since `onStart`. */
  onDrawn: () => void;
  onPicture: (dataUrl: string) => void;
  /** The user clicked something while picking (`null`: nothing was there). */
  onPicked: (object: SceneObject | null) => void;
}

/** What can be asked of the running game. */
export interface GameLink {
  /** A picture of its canvas, or why there is none. */
  capture: (maxSide: number) => Promise<{ data: string | null; why?: string }>;
  /** Watches it for `ms`: what moves wrongly, and `look` from close by (`null`: no answer). */
  study: (
    look: string | null,
    ms: number,
    maxSide: number,
  ) => Promise<{ notes: string[]; data: string | null } | null>;
  /** What is in its scene (`null`: it didn't answer). */
  scene: () => Promise<{ nodes: SceneNode[]; problem?: string } | null>;
  /** Boxes an object in the game and tells about it (`null`: it isn't there). */
  select: (object: number | null) => Promise<SceneObject | null>;
  /** While on, a click in the game selects instead of playing. */
  pick: (on: boolean) => void;
}

/** How long the game may take to answer. */
const ANSWER_MS = 5_000;

/**
 * Runs a game in a frame with an origin of its own and talks to the bridge the preview
 * server puts in its page (`src/gameframe/bridge.ts`).
 */
export function GameFrame({
  session,
  reloadKey,
  frameRef,
  events,
  mayFocus,
  linkRef,
}: {
  session: GameSession;
  reloadKey: number;
  frameRef: RefObject<HTMLIFrameElement | null>;
  events: GameEvents;
  /** Whether a game that starts may have the keyboard. */
  mayFocus: () => boolean;
  /** Filled in while the frame is there. */
  linkRef?: RefObject<GameLink | null>;
}) {
  const [silent, setSilent] = useState(false);
  const handlers = useRef(events);
  useEffect(() => {
    handlers.current = events;
  }, [events]);
  const canFocus = useRef(mayFocus);
  useEffect(() => {
    canFocus.current = mayFocus;
  }, [mayFocus]);

  useEffect(() => {
    const origin = new URL(session.url).origin;
    let nonce: string | null = null;
    let asked = 0;
    /** The last picture asked for the game's card. */
    let card = 0;
    let drawn = false;
    let lastPicture = 0;
    let first: number | undefined;
    const quiet = window.setTimeout(() => setSilent(true), SILENT_MS);

    // What was asked through `linkRef`, by id; `null` is no answer in time.
    const wanted = new Map<number, (m: GameToHost | null) => void>();
    const send = (m: HostToGame) => frameRef.current?.contentWindow?.postMessage(m, origin);
    const capture = () => {
      if (!nonce || !drawn) return;
      asked += 1;
      card = asked;
      lastPicture = Date.now();
      send({ source: "oxide-host", type: "capture", nonce, id: card, maxSide: PICTURE_SIDE });
    };

    const ask = (what: (id: number, nonce: string) => HostToGame, patience = ANSWER_MS) =>
      new Promise<GameToHost | null>((resolve) => {
        if (!nonce) return resolve(null);
        asked += 1;
        const id = asked;
        const done = (m: GameToHost | null) => {
          wanted.delete(id);
          window.clearTimeout(late);
          resolve(m);
        };
        const late = window.setTimeout(() => done(null), patience);
        wanted.set(id, done);
        send(what(id, nonce));
      });
    const link: GameLink = {
      capture: async (maxSide) => {
        if (!nonce) return { data: null, why: "The game isn't running." };
        const m = await ask((id, n) => ({
          source: "oxide-host",
          type: "capture",
          nonce: n,
          id,
          maxSide,
        }));
        return m?.type === "picture"
          ? { data: m.data, why: m.problem }
          : { data: null, why: "The game didn't answer when asked for a picture." };
      },
      study: async (look, ms, maxSide) => {
        const m = await ask(
          (id, n) => ({
            source: "oxide-host",
            type: "study",
            nonce: n,
            id,
            look,
            ms,
            maxSide,
          }),
          // The bridge watches a patrol longer, and may wait for the close-up.
          ms + ANSWER_MS * 2,
        );
        return m?.type === "studied" ? { notes: m.notes, data: m.data } : null;
      },
      scene: async () => {
        const m = await ask((id, n) => ({ source: "oxide-host", type: "scene", nonce: n, id }));
        return m?.type === "scene" ? { nodes: m.nodes, problem: m.problem } : null;
      },
      select: async (object) => {
        const m = await ask((id, n) => ({
          source: "oxide-host",
          type: "select",
          nonce: n,
          id,
          object,
        }));
        return m?.type === "object" ? m.object : null;
      },
      pick: (on) => {
        if (nonce) send({ source: "oxide-host", type: "pick", nonce, on });
      },
    };
    if (linkRef) linkRef.current = link;

    const onMessage = (e: MessageEvent<unknown>) => {
      if (e.origin !== origin || !e.source || e.source !== frameRef.current?.contentWindow) return;
      const m = e.data;
      if (!isGameToHost(m)) return;
      if (m.type === "hello") {
        // Every page load gets a nonce of its own: late messages of the one before don't count.
        nonce = crypto.randomUUID();
        drawn = false;
        window.clearTimeout(quiet);
        window.clearTimeout(first);
        setSilent(false);
        handlers.current.onStart();
        send({ source: "oxide-host", type: "connect", nonce });
        // The keyboard goes to the game at once, unless the user is busy elsewhere.
        if (
          canFocus.current() &&
          !document.activeElement?.closest("input, textarea, select, [role*=dialog]")
        ) {
          frameRef.current?.focus();
        }
        return;
      }
      if (m.nonce !== nonce) return;
      switch (m.type) {
        case "log":
          handlers.current.onLog(m.entries, m.dropped);
          break;
        case "drawn":
          if (drawn) return;
          drawn = true;
          handlers.current.onDrawn();
          first = window.setTimeout(capture, FIRST_PICTURE_MS);
          break;
        case "picture":
          if (m.id !== card) wanted.get(m.id)?.(m);
          else if (m.data) handlers.current.onPicture(m.data);
          break;
        case "scene":
        case "studied":
          wanted.get(m.id)?.(m);
          break;
        case "object":
          if (m.id === 0) handlers.current.onPicked(m.object);
          else wanted.get(m.id)?.(m);
          break;
      }
    };
    // The window gets the focus back when the player clicks outside the game, often on the
    // way out: a good moment for the card's picture.
    const onFocus = () => {
      if (Date.now() - lastPicture > PICTURE_GAP_MS) capture();
    };
    const regular = window.setInterval(capture, PICTURE_EVERY_MS);
    window.addEventListener("message", onMessage);
    window.addEventListener("focus", onFocus);
    return () => {
      if (linkRef?.current === link) linkRef.current = null;
      for (const done of [...wanted.values()]) done(null);
      window.clearTimeout(quiet);
      window.clearTimeout(first);
      window.clearInterval(regular);
      window.removeEventListener("message", onMessage);
      window.removeEventListener("focus", onFocus);
      setSilent(false);
    };
  }, [session.url, reloadKey, frameRef, linkRef]);

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      {silent && (
        <p
          role="status"
          className="absolute inset-x-0 top-3 z-10 mx-auto w-fit max-w-[90%] rounded-lg border border-line bg-app px-3 py-2 text-sm text-fg-muted shadow-lg"
        >
          The game hasn&apos;t answered yet. If the frame stays empty, reload it or open the game in
          your browser.
        </p>
      )}
      <iframe
        key={`${session.session}:${reloadKey}`}
        ref={frameRef}
        title={session.game.title}
        src={session.url}
        sandbox={GAME_FRAME_SANDBOX}
        allow="autoplay; fullscreen; gamepad"
        className="min-h-0 w-full flex-1 border-0 bg-sunken"
      />
    </div>
  );
}
