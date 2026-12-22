import { useQueryClient } from "@tanstack/react-query";
import { Globe, Maximize2, RotateCw, SquareTerminal } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useParams } from "react-router";
import { commands, type GameSession } from "@/bindings";
import { errorMessage, unwrap } from "@/lib/api";
import { cn } from "@/lib/cn";
import { platform } from "@/lib/platform";
import { toast } from "@/lib/toast";
import { addLines, EMPTY_CONSOLE, errorCount } from "./consoleLines";
import { GameConsole } from "./GameConsole";
import { GameFrame, type GameEvents } from "./GameFrame";
import { gameKeys, useOpenGameInBrowser } from "./queries";

/**
 * WebKit (macOS, Linux) forgets what a framed page of another origin stored when the app
 * closes; WebView2 (Chromium) keeps it.
 */
const keepsSaves = platform !== "macos" && platform !== "linux";

/** Plays a game inside Oxide (`/studio/games/:id`, Phase 50). */
export function GamePage() {
  const { id = "" } = useParams();
  // A page per game: nothing of the last one's console or frame stays.
  return <PlayGame key={id} id={id} />;
}

/** Opens the game while the page is shown; the preview server stops serving it afterwards. */
function useGameSession(id: string) {
  const qc = useQueryClient();
  const [session, setSession] = useState<GameSession | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let left = false;
    let open: GameSession | null = null;
    const stop = (s: GameSession) => void commands.stopGame(s.game.id, s.session).catch(() => {});
    unwrap(commands.playGame(id))
      .then((s) => {
        if (left) return stop(s);
        open = s;
        setSession(s);
        void qc.invalidateQueries({ queryKey: gameKeys.list() });
      })
      .catch((e: unknown) => {
        if (!left) setError(errorMessage(e));
      });
    return () => {
      left = true;
      if (open) stop(open);
    };
  }, [id, qc]);
  return { session, error };
}

function PlayGame({ id }: { id: string }) {
  const { session, error } = useGameSession(id);
  const qc = useQueryClient();
  const browser = useOpenGameInBrowser();
  const [reloadKey, setReloadKey] = useState(0);
  const [output, setOutput] = useState(EMPTY_CONSOLE);
  const [showConsole, setShowConsole] = useState(false);
  const frame = useRef<HTMLIFrameElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const drawn = useRef(false);
  const errors = errorCount(output);

  const clear = useCallback(() => setOutput(EMPTY_CONSOLE), []);
  const events = useMemo<GameEvents>(
    () => ({
      onStart: () => {
        drawn.current = false;
        clear();
      },
      onLog: (entries, dropped) => {
        setOutput((s) => addLines(s, entries, dropped));
        // A game that never got to draw shows why; a running one isn't covered.
        if (!drawn.current && entries.some((e) => e.level === "error")) setShowConsole(true);
      },
      onDrawn: () => {
        drawn.current = true;
      },
      onPicture: (data) => {
        void unwrap(commands.saveGamePicture(id, data))
          .then(() => qc.invalidateQueries({ queryKey: gameKeys.list() }))
          .catch(() => {});
      },
    }),
    [clear, id, qc],
  );

  if (error) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
        <p className="max-w-lg text-md text-fg">{error}</p>
        <Link to="/studio/games" className="text-accent hover:underline">
          Back to Games
        </Link>
      </div>
    );
  }
  if (!session) return <div className="flex-1" aria-busy="true" />;

  const { game } = session;
  const button =
    "inline-flex h-8 items-center gap-1.5 rounded-lg border border-line px-2.5 text-sm text-fg hover:bg-hover disabled:opacity-40 [&_svg]:size-4";
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="flex items-center gap-3 border-b border-line px-4 py-2">
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-md font-medium text-fg">{game.title}</h1>
          <p className="truncate text-sm text-fg-subtle">
            <Link to={`/project/${game.projectId}`} className="hover:text-fg hover:underline">
              {game.projectName}
            </Link>
            {" · "}
            <span title={game.folder}>{game.folder}</span>
          </p>
        </div>
        <div role="toolbar" aria-label="Game actions" className="flex items-center gap-2">
          <button
            type="button"
            className={button}
            title="Load the game again, with its files as they are now"
            onClick={() => setReloadKey((k) => k + 1)}
          >
            <RotateCw /> Reload
          </button>
          <button
            type="button"
            className={button}
            title="Esc leaves full screen"
            onClick={() => {
              const el = stage.current;
              if (!el?.requestFullscreen) {
                toast("This system can't show the game in full screen here.", "error");
                return;
              }
              el.requestFullscreen()
                .then(() => frame.current?.focus())
                .catch(() => toast("Full screen didn't start.", "error"));
            }}
          >
            <Maximize2 /> Full screen
          </button>
          <button
            type="button"
            className={button}
            disabled={browser.isPending}
            title="Opens the game in your browser, which keeps saves of its own. The address works while Oxide runs."
            onClick={() => browser.mutate(id, { onError: (e) => toast(errorMessage(e), "error") })}
          >
            <Globe /> Open in browser
          </button>
          <button
            type="button"
            className={cn(button, showConsole && "bg-active")}
            aria-pressed={showConsole}
            onClick={() => setShowConsole((v) => !v)}
          >
            <SquareTerminal /> Console
            {errors > 0 && (
              <span
                aria-label={errors === 1 ? "1 error" : `${errors} errors`}
                className="rounded-full bg-danger px-1.5 text-xs font-medium text-app"
              >
                {errors}
              </span>
            )}
          </button>
        </div>
      </header>
      {(!keepsSaves || !session.ownOrigin) && (
        <p className="border-b border-line bg-sunken px-4 py-1.5 text-sm text-fg-muted">
          {!keepsSaves &&
            "On this system, what a game saves in here is gone when Oxide closes. Open it in your browser to keep it. "}
          {!session.ownOrigin && "Your games share one place for saves and options."}
        </p>
      )}
      <div ref={stage} className="flex min-h-0 flex-1 flex-col bg-sunken">
        <GameFrame session={session} reloadKey={reloadKey} frameRef={frame} events={events} />
      </div>
      {showConsole && (
        <GameConsole state={output} onClear={clear} onClose={() => setShowConsole(false)} />
      )}
    </div>
  );
}
