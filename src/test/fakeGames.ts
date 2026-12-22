import type {
  CommandError,
  Game,
  GameFolderInfo,
  Result,
  commands as RealCommands,
} from "@/bindings";

/**
 * The shelf of games in the fake backend (Phase 50): folders the picker can find, the games,
 * the open sessions, and what was opened, captured and stopped.
 */
type C = typeof RealCommands;

interface FakeGamesState {
  games: Game[];
  /** What `inspectGameFolder` finds, by path. */
  folders: Map<string, GameFolderInfo>;
  /** Sessions `playGame` opened that aren't stopped. */
  open: string[];
  browser: string[];
  opened: string[];
  pictures: Map<string, string>;
  ownOrigin: boolean;
  next: number;
}

let g: FakeGamesState;

export function resetFakeGames(): void {
  g = {
    games: [],
    folders: new Map(),
    open: [],
    browser: [],
    opened: [],
    pictures: new Map(),
    ownOrigin: true,
    next: 1,
  };
}
resetFakeGames();

export function fakeGames(): FakeGamesState {
  return g;
}

/** A game on the shelf. */
export function fakeGame(change: Partial<Game> = {}): Game {
  return {
    id: "game-1",
    projectId: "p1",
    projectName: "Emberfall",
    folder: "C:\\AI Apps\\emberfall",
    entry: "index.html",
    title: "Emberfall",
    createdAt: Date.now(),
    lastPlayedAt: null,
    pictureAt: null,
    problem: null,
    ...change,
  };
}

export const fakeGameUrl = (id: string) => `http://g-${id}.localhost:47861/`;

const ok = <T>(data: T): Promise<Result<T, CommandError>> =>
  Promise.resolve({ status: "ok", data: structuredClone(data) });
const fail = (kind: CommandError["kind"], message: string): Promise<Result<never, CommandError>> =>
  Promise.resolve({ status: "error", error: { kind, message } });

export function fakeGameCommands(all: () => Pick<C, "createProject" | "listProjects">) {
  const find = (id: string) => g.games.find((x) => x.id === id);
  const missing = () => fail("notFound", "game not found");
  return {
    listGames: () => ok(g.games),
    inspectGameFolder: (path) => {
      const info = g.folders.get(path);
      return info ? ok(info) : fail("invalid", `There is no web page (.html) in “${path}”.`);
    },
    addGame: async (input) => {
      let projectId = input.projectId;
      if (!projectId) {
        const made = await all().createProject({ name: input.title, description: "" });
        if (made.status === "error") return made;
        projectId = made.data.id;
      }
      const projects = await all().listProjects();
      const project =
        projects.status === "ok" ? projects.data.find((p) => p.id === projectId) : undefined;
      const game = fakeGame({
        id: `game-${g.next++}`,
        projectId,
        projectName: project?.name ?? "",
        folder: input.folder,
        entry: input.entry,
        title: input.title,
      });
      g.games.unshift(game);
      return ok(game);
    },
    renameGame: (id, title) => {
      const game = find(id);
      if (!game) return missing();
      game.title = title;
      return ok(game);
    },
    removeGame: (id) => {
      g.games = g.games.filter((x) => x.id !== id);
      return ok(null);
    },
    playGame: (id) => {
      const game = find(id);
      if (!game) return missing();
      if (game.problem) return fail("invalid", `The game's folder is gone: ${game.folder}`);
      game.lastPlayedAt = Date.now();
      const session = `s${g.next++}`;
      g.open.push(session);
      return ok({ game, session, url: fakeGameUrl(id), ownOrigin: g.ownOrigin });
    },
    stopGame: (_id, session) => {
      g.open = g.open.filter((s) => s !== session);
      return ok(null);
    },
    openGameInBrowser: (id) => {
      g.browser.push(id);
      return ok(null);
    },
    openGameFolder: (id) => {
      g.opened.push(find(id)?.folder ?? "");
      return ok(null);
    },
    saveGamePicture: (id, dataUrl) => {
      const game = find(id);
      if (!game) return missing();
      g.pictures.set(id, dataUrl);
      game.pictureAt = Date.now();
      return ok(null);
    },
    gamePicture: (id) => ok(g.pictures.get(id) ?? null),
  } satisfies Partial<C>;
}
