import type {
  BlenderStatus,
  CommandError,
  Game,
  GameAsset,
  GameAssets,
  GameAssetVersion,
  GameCheckpoint,
  GameFolderInfo,
  GamePreviewReport,
  GameRestorePlan,
  GameScene,
  Result,
  SceneChange,
  SceneEntity,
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
  /** The files of every game, by path; `null`: not a text file. */
  files: Map<string, string | null>;
  /** Folders "New game" finds something in. */
  taken: Set<string>;
  checkpoints: GameCheckpoint[];
  plan: Omit<GameRestorePlan, "checkpoint">;
  restored: Array<{ checkpoint: string; remove: string[] }>;
  /** Chats of a game, when they aren't all its project's. */
  chats: Map<string, string[]>;
  linked: Array<[string, string]>;
  answers: Array<{ requestId: string; report: GamePreviewReport }>;
  /** The pictures of models the window made, by request. */
  looks: Array<[string, string | null]>;
  turned: string[];
  scenes: GameScene[];
  /** Changes made in the Scene and Assets views. */
  changes: Array<{ path: string; change: SceneChange }>;
  /** Refuses the next change with this. */
  refuse: string | null;
  assets: GameAssets;
  versions: Map<string, GameAssetVersion[]>;
  blender: BlenderStatus;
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
    files: new Map([
      ["index.html", "<canvas></canvas>"],
      ["src/main.js", "start();\n"],
      ["lib/three/three.module.js", "export {};"],
      ["assets/hero.glb", null],
    ]),
    taken: new Set(),
    checkpoints: [],
    plan: { replaced: [], returned: [], newer: [] },
    restored: [],
    chats: new Map(),
    linked: [],
    looks: [],
    turned: [],
    answers: [],
    scenes: [],
    changes: [],
    refuse: null,
    assets: { assets: [], missing: [], more: false },
    versions: new Map(),
    blender: { state: "ready", server: "3d", problem: null },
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
    template: null,
    problem: null,
    ...change,
  };
}

/** An entity of a scene file. */
export function fakeEntity(id: string, change: Partial<SceneEntity> = {}): SceneEntity {
  return {
    id,
    model: null,
    shape: "box",
    position: [0, 0, 0],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
    solid: false,
    tags: [],
    ...change,
  };
}

/** A model of 1 × 1.2 × 1 m that stands on its origin. */
export function fakeAsset(path: string, change: Partial<GameAsset> = {}): GameAsset {
  return {
    path,
    size: 20_480,
    modifiedAt: 1,
    triangles: 412,
    low: [-0.5, 0, -0.5],
    dimensions: [1, 1.2, 1],
    animations: [],
    warnings: [],
    ...change,
  };
}

export const fakeGameUrl = (id: string) => `http://g-${id}.localhost:47861/`;

const ok = <T>(data: T): Promise<Result<T, CommandError>> =>
  Promise.resolve({ status: "ok", data: structuredClone(data) });
const fail = (kind: CommandError["kind"], message: string): Promise<Result<never, CommandError>> =>
  Promise.resolve({ status: "error", error: { kind, message } });

/** A checkpoint as the list shows it. */
export function fakeCheckpoint(
  id: string,
  label: string,
  change: Partial<GameCheckpoint["summary"]> = {},
): GameCheckpoint {
  return {
    id,
    label,
    createdAt: Date.now(),
    summary: { files: 4, changes: [], changeCount: 0, leftOut: [], ...change },
  };
}

export function fakeGameCommands(
  all: () => Pick<C, "createProject" | "listProjects" | "listConversations">,
) {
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
      const url = fakeGameUrl(id);
      return ok({ game, session, url, baseUrl: url, ownOrigin: g.ownOrigin });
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
    newGameFolder: (place, title) => {
      const folder = `${place}\\${title.toLowerCase().replace(/\W+/g, "-")}`;
      return ok({
        folder,
        problem: g.taken.has(folder) ? "There is something in this folder already." : null,
      });
    },
    createGame: async (input) => {
      const made = await all().createProject({ name: input.title, description: "" });
      if (made.status === "error") return made;
      const game = fakeGame({
        id: `game-${g.next++}`,
        projectId: made.data.id,
        projectName: made.data.name,
        folder: `${input.place}\\${input.title.toLowerCase()}`,
        title: input.title,
        template: input.template,
      });
      g.games.unshift(game);
      return ok(game);
    },
    gameChats: async (id) => {
      const own = g.chats.get(id);
      if (own) return ok(own);
      const chats = await all().listConversations();
      const project = find(id)?.projectId;
      return ok(
        chats.status === "ok"
          ? chats.data.filter((c) => c.projectId === project).map((c) => c.id)
          : [],
      );
    },
    linkGameChat: (id, chat) => {
      g.linked.push([id, chat]);
      return ok(null);
    },
    listGameFiles: () =>
      ok({
        files: [...g.files].map(([path, text]) => ({
          path,
          size: text?.length ?? 1000,
          modifiedAt: 1,
        })),
        more: false,
      }),
    readGameFile: (_id, path) => {
      const text = g.files.get(path);
      if (text === undefined) return fail("invalid", `${path} is gone.`);
      return ok({ text, problem: text === null ? "This isn't a text file." : null });
    },
    saveGameFile: (_id, path, text, base) => {
      const now = g.files.get(path);
      if (now !== undefined && now !== base) {
        return fail("invalid", `${path} changed on disk while you were editing it.`);
      }
      g.files.set(path, text);
      return ok(null);
    },
    renameGameFile: (_id, from, to) => {
      g.files.set(to, g.files.get(from) ?? "");
      g.files.delete(from);
      return ok(null);
    },
    deleteGameFile: (_id, path) => {
      g.files.delete(path);
      return ok(null);
    },
    gameCheckpoints: () => ok({ list: g.checkpoints, problem: null }),
    gameRestorePlan: (_id, checkpointId) => {
      const checkpoint = g.checkpoints.find((c) => c.id === checkpointId);
      return checkpoint ? ok({ checkpoint, ...g.plan }) : fail("notFound", "no checkpoint");
    },
    restoreGameCheckpoint: (_id, checkpoint, remove) => {
      g.restored.push({ checkpoint, remove });
      return ok([]);
    },
    answerGamePreview: (requestId, report) => {
      g.answers.push({ requestId, report });
      return ok(true);
    },
    answerGameModel: (requestId, picture) => {
      g.looks.push([requestId, picture]);
      return ok(true);
    },
    turnGameModel: (_id, path) => {
      if (g.refuse) return fail("invalid", g.refuse);
      g.turned.push(path);
      return ok(null);
    },
    gameScenes: () => ok(g.scenes),
    changeGameScene: (_id, path, change) => {
      if (g.refuse) return fail("invalid", g.refuse);
      g.changes.push({ path, change });
      const scene = g.scenes.find((s) => s.path === path);
      if (!scene) return fail("invalid", `${path} isn't there.`);
      if (change.kind === "place") {
        const { id, model, position, solid } = change;
        scene.entities.push(fakeEntity(id, { model, shape: null, position, solid }));
      } else {
        const { position, rotation, scale } = change;
        const entity = scene.entities.find((e) => e.id === change.id);
        Object.assign(entity ?? {}, { position, rotation, scale });
      }
      return ok(null);
    },
    gameAssets: () => ok(g.assets),
    gameAssetVersions: (_id, path) => ok(g.versions.get(path) ?? []),
    blenderStatus: () => ok(g.blender),
  } satisfies Partial<C>;
}
