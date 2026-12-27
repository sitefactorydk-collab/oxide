import { useQueryClient } from "@tanstack/react-query";
import {
  Box,
  Code2,
  Globe,
  ListTree,
  Maximize2,
  MessagesSquare,
  Play,
  RotateCw,
  SquareTerminal,
} from "lucide-react";
import {
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { Link, useParams, useSearchParams } from "react-router";
import { commands, type Game, type GameSession } from "@/bindings";
import { IconButton } from "@/components/ui/IconButton";
import { CodePane } from "@/features/builder/CodePane";
import { ViewTabs } from "@/features/builder/ViewTabs";
import { GitHubButton } from "@/features/github/GitHubButton";
import { GitHubPanel } from "@/features/github/GitHubPanel";
import { githubIdOfGame } from "@/features/github/queries";
import { errorMessage, unwrap } from "@/lib/api";
import { useInserts } from "@/features/composer/inserts";
import { cn } from "@/lib/cn";
import { toast } from "@/lib/toast";
import { GAME_CHAT_DEFAULT, useUi } from "@/stores/ui";
import { errorCount } from "./consoleLines";
import { GameChat } from "./GameChat";
import { useAskAboutGame, useGameChats } from "./gameChats";
import { GameCheckpoints } from "./GameCheckpoints";
import type { GameLink } from "./GameFrame";
import { useGameSource } from "./gameSource";
import { useGameOutput, type GameOutput } from "./gameOutput";
import { ModelLook } from "./ModelLook";
import { PlayPane } from "./PlayPane";
import { AssetsPane } from "./AssetsPane";
import { ScenePane } from "./ScenePane";
import { gameKeys, useGames, useOpenGameInBrowser } from "./queries";
import { useGameReload, type GameReload } from "./useGameReload";
import { useSceneView } from "./useSceneView";

const TABS = [
  ["play", "Play", Play],
  ["scene", "Scene", ListTree],
  ["code", "Code", Code2],
  ["assets", "Assets", Box],
] as const;
type Tab = (typeof TABS)[number][0];

/**
 * A game in Creative Studio (`/studio/games/:id`): its chats on the left; on the right the
 * running game, by itself or with its scene beside it, its code and its models (Phases 50 to
 * 51b).
 */
export function GamePage() {
  const { id = "" } = useParams();
  // A page per game: nothing of the last one's console, frame or edits stays.
  return <Workspace key={id} id={id} />;
}

function Gone({ text }: { text: string }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
      <p className="max-w-lg text-md text-fg">{text}</p>
      <Link to="/studio/games" className="text-accent hover:underline">
        Back to Games
      </Link>
    </div>
  );
}

function Workspace({ id }: { id: string }) {
  const { data: games, error, isFetching } = useGames();
  const game = games?.find((g) => g.id === id);
  if (error) return <Gone text={errorMessage(error)} />;
  if (!game) {
    // A game that was just made may not be in the list yet.
    if (!games || isFetching) return <div className="flex-1" aria-busy="true" />;
    return <Gone text="This game isn't on the shelf any more." />;
  }
  if (game.problem === "folderMissing") {
    return <Gone text={`The game's folder is gone: ${game.folder}`} />;
  }
  return <Studio game={game} />;
}

/** Opens the game while the page is shown; the preview server stops serving it afterwards. */
function useGameSession(id: string, attempt: number) {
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
        setError(null);
        setSession(s);
        void qc.invalidateQueries({ queryKey: gameKeys.list() });
      })
      .catch((e: unknown) => {
        if (!left) setError(errorMessage(e));
      });
    return () => {
      left = true;
      setSession(null);
      if (open) stop(open);
    };
  }, [id, attempt, qc]);
  return { session, error };
}

function Studio({ game }: { game: Game }) {
  const play = useGameReload(game.id);
  // A game that couldn't be opened is tried again when its files changed.
  const [attempt, setAttempt] = useState(0);
  const { session, error } = useGameSession(game.id, attempt);
  const failed = error !== null && session === null;
  const tried = useRef(play.key);
  useEffect(() => {
    if (tried.current === play.key) return;
    tried.current = play.key;
    if (failed) setAttempt((n) => n + 1);
  }, [play.key, failed]);

  const output = useGameOutput();
  const [tab, setTab] = useState<Tab>("play");
  const [looking, setLooking] = useState(false);
  const [github, setGitHub] = useState(false);
  const githubId = githubIdOfGame(game.id);
  const [params, setParams] = useSearchParams();
  const { chats, chat, isPending } = useGameChats(game, params.get("chat"));
  const pick = (chatId: string) => setParams({ chat: chatId }, { replace: true });
  const chatOpen = useUi((s) => s.gameChatOpen);
  const toggleChat = useUi((s) => s.toggleGameChat);
  const width = useUi((s) => s.gameChatWidth);
  const ask = useAskAboutGame(game, chat, (c) => pick(c.id));
  const fix = (message: string) => {
    if (!chatOpen) toggleChat();
    ask(message);
  };
  /** Into the message box, for the user to go on with. */
  const insert = useInserts((s) => s.insert);
  const write = (text: string) => {
    if (!chatOpen) toggleChat();
    insert(text);
  };
  const link = useRef<GameLink | null>(null);
  const scene = useSceneView(link, tab === "scene" && session !== null);
  /** The game is showing. */
  const playing = tab === "play" || tab === "scene";
  const stage = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="flex items-center gap-3 border-b border-line px-3 py-2">
        <IconButton
          label={chatOpen ? "Hide the chat" : "Show the chat"}
          active={chatOpen}
          aria-pressed={chatOpen}
          onClick={toggleChat}
        >
          <MessagesSquare className="size-4" />
        </IconButton>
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
        <GitHubButton appId={githubId} open={github} onToggle={() => setGitHub((g) => !g)} />
        <GameCheckpoints gameId={game.id} onRestored={play.changed} />
      </header>
      <div className="relative flex min-h-0 flex-1">
        {chatOpen && (
          <section
            aria-label="Game chat"
            style={{ width }}
            className="relative flex min-w-[320px] max-w-[60%] shrink-0 flex-col border-r border-line"
          >
            {isPending ? (
              <div className="flex-1" aria-busy="true" />
            ) : (
              <GameChat
                game={game}
                chats={chats}
                chat={chat}
                takesFocus={params.has("chat")}
                onPick={pick}
              />
            )}
            <ResizeHandle />
          </section>
        )}
        <section aria-label="Game" className="flex min-w-0 flex-1 flex-col">
          <div className="flex h-10 shrink-0 items-center gap-2 border-b border-line px-3">
            <ViewTabs tabs={TABS} value={tab} onChange={setTab} />
            <span className="flex-1" />
            {playing && session && (
              <PlayActions
                id={game.id}
                play={play}
                output={output}
                onFullScreen={() => fullScreen(stage.current, frame.current)}
              />
            )}
          </div>
          <div className="relative flex min-h-0 flex-1">
            {/* The game stays mounted behind Code and Assets. Invisible, it gets no frames in Chromium, which
                pauses it; while the AI looks at it, it is drawn under the code instead. */}
            <div
              role="tabpanel"
              aria-label="Play"
              aria-hidden={!playing}
              inert={!playing}
              className={cn("absolute inset-0 flex", !playing && !looking && "invisible")}
            >
              {session ? (
                <PlayPane
                  key={session.session}
                  session={session}
                  play={play}
                  output={output}
                  inView={playing}
                  onLooking={setLooking}
                  stageRef={stage}
                  frameRef={frame}
                  linkRef={link}
                  scene={scene}
                  onFix={fix}
                />
              ) : (
                error && (
                  <div
                    role="alert"
                    className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center"
                  >
                    <p className="max-w-lg text-md text-fg">{error}</p>
                    <button
                      type="button"
                      className="text-accent hover:underline"
                      onClick={() => setAttempt((n) => n + 1)}
                    >
                      Try again
                    </button>
                  </div>
                )
              )}
              {tab === "scene" && session && (
                <ScenePane
                  game={game}
                  view={scene}
                  onChanged={() => void play.changed()}
                  onAsk={write}
                  onFix={fix}
                />
              )}
            </div>
            {/* Edits that aren't saved survive a look at the game. */}
            <div
              role="tabpanel"
              aria-label="Code"
              className={cn("absolute inset-0 flex bg-app", tab !== "code" && "hidden")}
            >
              <Opened shown={tab === "code"}>
                <GameFiles game={game} play={play} />
              </Opened>
            </div>
            {session && <ModelLook key={`look ${session.session}`} session={session} />}
            {session && (
              <div
                role="tabpanel"
                aria-label="Assets"
                className={cn("absolute inset-0 flex bg-app", tab !== "assets" && "hidden")}
              >
                <Opened shown={tab === "assets"}>
                  <AssetsPane
                    key={session.session}
                    game={game}
                    session={session}
                    shown={tab === "assets"}
                    onMessage={write}
                    onChanged={() => void play.changed()}
                    onPlaced={(entity) => {
                      scene.selectEntity(entity);
                      setTab("scene");
                    }}
                  />
                </Opened>
              </div>
            )}
          </div>
        </section>
        {github && (
          <GitHubPanel
            appId={githubId}
            appName={game.title}
            description=""
            kind="game"
            onPulled={() => void play.changed()}
            onClose={() => setGitHub(false)}
          />
        )}
      </div>
    </div>
  );
}

/** A view that is made when it is first opened, and stays. */
function Opened({ shown, children }: { shown: boolean; children: ReactNode }) {
  const [opened, setOpened] = useState(shown);
  useEffect(() => {
    if (shown) setOpened(true);
  }, [shown]);
  return opened ? children : null;
}

function GameFiles({ game, play }: { game: Game; play: GameReload }) {
  const { source, error } = useGameSource(game, play.changed);
  if (error) {
    return (
      <p role="alert" className="p-6 text-danger">
        {errorMessage(error)}
      </p>
    );
  }
  return source ? <CodePane source={source} /> : <div className="flex-1" aria-busy="true" />;
}

function fullScreen(stage: HTMLElement | null, frame: HTMLIFrameElement | null) {
  if (!stage?.requestFullscreen) {
    toast("This system can't show the game in full screen here.", "error");
    return;
  }
  stage
    .requestFullscreen()
    .then(() => frame?.focus())
    .catch(() => toast("Full screen didn't start.", "error"));
}

function PlayActions({
  id,
  play,
  output,
  onFullScreen,
}: {
  id: string;
  play: GameReload;
  output: GameOutput;
  onFullScreen: () => void;
}) {
  const browser = useOpenGameInBrowser();
  const errors = errorCount(output.output);
  return (
    <div role="toolbar" aria-label="Game actions" className="flex items-center gap-1">
      <IconButton size="sm" label="Reload" onClick={play.reload}>
        <RotateCw className="size-4" />
      </IconButton>
      <IconButton size="sm" label="Full screen" onClick={onFullScreen}>
        <Maximize2 className="size-4" />
      </IconButton>
      <IconButton
        size="sm"
        label="Open in browser"
        disabled={browser.isPending}
        onClick={() => browser.mutate(id, { onError: (e) => toast(errorMessage(e), "error") })}
      >
        <Globe className="size-4" />
      </IconButton>
      <button
        type="button"
        aria-pressed={output.open}
        onClick={() => output.setOpen(!output.open)}
        className={cn(
          "inline-flex h-7 items-center gap-1.5 rounded-md px-2 text-sm text-fg-muted hover:bg-hover hover:text-fg [&_svg]:size-4",
          output.open && "bg-active text-fg",
        )}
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
  );
}

/** Drag the chat's right edge to resize it; double-click resets. */
function ResizeHandle() {
  const setWidth = useUi((s) => s.setGameChatWidth);
  const [dragging, setDragging] = useState(false);
  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const target = e.currentTarget;
    const startX = e.clientX;
    const startW = target.parentElement?.offsetWidth ?? GAME_CHAT_DEFAULT;
    // Captured, so the drag goes on over the game's frame.
    target.setPointerCapture(e.pointerId);
    setDragging(true);
    const onMove = (ev: PointerEvent) => setWidth(startW + ev.clientX - startX);
    const onUp = () => {
      setDragging(false);
      target.removeEventListener("pointermove", onMove);
      target.removeEventListener("pointerup", onUp);
      target.removeEventListener("pointercancel", onUp);
    };
    target.addEventListener("pointermove", onMove);
    target.addEventListener("pointerup", onUp);
    target.addEventListener("pointercancel", onUp);
  };
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize the chat"
      onPointerDown={onPointerDown}
      onDoubleClick={() => setWidth(GAME_CHAT_DEFAULT)}
      className={cn(
        "absolute -right-[3px] top-0 z-10 h-full w-[6px] cursor-col-resize transition-colors",
        dragging ? "bg-accent/40" : "hover:bg-line-strong",
      )}
    />
  );
}
