import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useMemo, useRef, type RefObject } from "react";
import { commands, type GameSession } from "@/bindings";
import { unwrap } from "@/lib/api";
import { platform } from "@/lib/platform";
import {
  addLines,
  EMPTY_CONSOLE,
  errorCount,
  fixGameMessage,
  type ConsoleState,
} from "./consoleLines";
import { GameConsole } from "./GameConsole";
import { GameFrame, type GameEvents, type GameLink } from "./GameFrame";
import type { GameOutput } from "./gameOutput";
import { gameKeys } from "./queries";
import { useGamePreview, type PageRun } from "./useGamePreview";
import type { GameReload } from "./useGameReload";
import type { SceneView } from "./useSceneView";

/**
 * WebKit (macOS, Linux) forgets what a framed page of another origin stored when the app
 * closes; WebView2 (Chromium) keeps it.
 */
const keepsSaves = platform !== "macos" && platform !== "linux";

/** Play: the running game with its console, answering `game_preview`. */
export function PlayPane({
  session,
  play,
  output,
  inView,
  onLooking,
  stageRef,
  frameRef,
  linkRef,
  scene,
  onFix,
}: {
  session: GameSession;
  play: GameReload;
  output: GameOutput;
  /** The game is showing. */
  inView: boolean;
  /** The AI looks at the game (`game_preview`): it has to be drawn, whatever is showing. */
  onLooking: (looking: boolean) => void;
  /** What full screen shows. */
  stageRef: RefObject<HTMLDivElement | null>;
  frameRef: RefObject<HTMLIFrameElement | null>;
  linkRef: RefObject<GameLink | null>;
  scene: Pick<SceneView, "onStart" | "onDrawn" | "onPicked">;
  onFix: (message: string) => void;
}) {
  const id = session.game.id;
  const qc = useQueryClient();
  const run = useRef<PageRun>({ loads: 0, drawn: false, output: EMPTY_CONSOLE });
  /** The console opened because the game failed to start. */
  const openedItself = useRef(false);
  const { set, setOpen } = output;
  const { onStart, onDrawn, onPicked } = scene;
  const show = useCallback(
    (next: ConsoleState) => {
      run.current.output = next;
      set(next);
    },
    [set],
  );
  const events = useMemo<GameEvents>(
    () => ({
      onStart: () => {
        run.current.loads += 1;
        run.current.drawn = false;
        show(EMPTY_CONSOLE);
        onStart();
      },
      onLog: (entries, dropped) => {
        show(addLines(run.current.output, entries, dropped));
        // A game that never got to draw shows why; a running one isn't covered.
        if (!run.current.drawn && entries.some((e) => e.level === "error")) {
          openedItself.current = true;
          setOpen(true);
        }
      },
      onDrawn: () => {
        run.current.drawn = true;
        // It works again: the drawer goes as it came.
        if (openedItself.current && errorCount(run.current.output) === 0) setOpen(false);
        openedItself.current = false;
        onDrawn();
      },
      onPicked,
      onPicture: (data) => {
        void unwrap(commands.saveGamePicture(id, data))
          .then(() => qc.invalidateQueries({ queryKey: gameKeys.list() }))
          .catch(() => {});
      },
    }),
    [id, qc, setOpen, show, onStart, onDrawn, onPicked],
  );
  useGamePreview(id, run, linkRef, play.refresh, onLooking);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {(!keepsSaves || !session.ownOrigin) && (
        <p className="border-b border-line bg-sunken px-4 py-1.5 text-sm text-fg-muted">
          {!keepsSaves &&
            "On this system, what a game saves in here is gone when Oxide closes. Open it in your browser to keep it. "}
          {!session.ownOrigin && "Your games share one place for saves and options."}
        </p>
      )}
      {play.stale && (
        <p
          role="status"
          className="flex items-center gap-3 border-b border-line bg-sunken px-4 py-1.5 text-sm text-fg-muted"
        >
          <span className="min-w-0 flex-1">
            The AI changed files. The game loads again when the reply is done.
          </span>
          <button type="button" onClick={play.reload} className="text-accent hover:underline">
            Reload now
          </button>
        </p>
      )}
      <div ref={stageRef} className="flex min-h-0 flex-1 flex-col bg-sunken">
        <GameFrame
          session={session}
          reloadKey={play.key}
          frameRef={frameRef}
          events={events}
          mayFocus={() => inView && play.mayFocus()}
          linkRef={linkRef}
        />
      </div>
      {output.open && (
        <GameConsole
          state={output.output}
          onClear={() => show(EMPTY_CONSOLE)}
          onClose={() => setOpen(false)}
          onFix={() => onFix(fixGameMessage(output.output))}
        />
      )}
    </div>
  );
}
