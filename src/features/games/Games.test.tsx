import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { Game, GameFolderInfo } from "@/bindings";
import { fakeState } from "@/test/fakeBackend";
import { setPickedPaths } from "@/test/fakeExtensions";
import { fakeGame, fakeGames, fakeGameUrl } from "@/test/fakeGames";
import { renderApp } from "@/test/renderApp";

vi.setConfig({ testTimeout: 15_000 });

const FOLDER = "C:\\AI Apps\\emberfall";
const info = (change: Partial<GameFolderInfo> = {}): GameFolderInfo => ({
  folder: FOLDER,
  title: "Emberfall",
  entry: "index.html",
  pages: ["index.html"],
  project: { id: "p1", name: "Oxide" },
  existing: null,
  ...change,
});
const shelf = (...games: Game[]) => ({
  backend: { setup: () => void (fakeGames().games = games) },
});
const card = (name: string) => screen.findByRole("article", { name });
const openMenu = (trigger: HTMLElement) => fireEvent.keyDown(trigger, { key: "Enter" });

/** The user picks `found.folder` in the folder picker. */
async function pick(found: GameFolderInfo) {
  setPickedPaths("folder", [found.folder]);
  fakeGames().folders.set(found.folder, found);
  fireEvent.click(screen.getByRole("button", { name: /Add existing game/ }));
  return within(await screen.findByRole("dialog", { name: "Add a game" }));
}

describe("the shelf of games", () => {
  it("adds a folder with the project that already links it", async () => {
    renderApp("/studio/games");
    const dialog = await pick(info());
    expect(dialog.getByLabelText("Title")).toHaveValue("Emberfall");
    expect(dialog.getByLabelText("Project")).toHaveDisplayValue("Oxide (has this folder)");
    // The page is clear, so it isn't asked.
    expect(dialog.queryByLabelText(/page that starts/)).not.toBeInTheDocument();
    fireEvent.click(dialog.getByRole("button", { name: "Add game" }));
    const c = within(await card("Emberfall"));
    expect(c.getByRole("link", { name: "Oxide" })).toHaveAttribute("href", "/project/p1");
    expect(c.getByText(FOLDER)).toBeInTheDocument();
    expect(c.getByText(/Not played yet/)).toBeInTheDocument();
  });

  it("asks for the page when there is no index.html, and can make a project", async () => {
    renderApp("/studio/games");
    const before = fakeState().projects.length;
    const dialog = await pick(
      info({ title: "Maze", entry: null, pages: ["a.html", "b.html"], project: null }),
    );
    expect(dialog.getByLabelText("Project")).toHaveDisplayValue("New project with this title");
    const add = dialog.getByRole("button", { name: "Add game" });
    expect(add).toBeDisabled();
    fireEvent.change(dialog.getByLabelText(/page that starts/), { target: { value: "b.html" } });
    fireEvent.click(add);
    await card("Maze");
    expect(fakeGames().games[0]?.entry).toBe("b.html");
    expect(fakeState().projects).toHaveLength(before + 1);
  });

  it("says when a folder is already there, or has no page", async () => {
    renderApp("/studio/games", shelf(fakeGame({ title: "My Emberfall" })));
    await card("My Emberfall");
    setPickedPaths("folder", [FOLDER]);
    fakeGames().folders.set(FOLDER, info({ existing: "game-1" }));
    fireEvent.click(screen.getByRole("button", { name: /Add existing game/ }));
    expect(await screen.findByText(/already on the shelf as “My Emberfall”/)).toBeInTheDocument();
    setPickedPaths("folder", ["C:\\empty"]);
    fireEvent.click(screen.getByRole("button", { name: /Add existing game/ }));
    expect(await screen.findByText(/There is no web page/)).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("renames, opens the folder, and removes without deleting files", async () => {
    renderApp("/studio/games", shelf(fakeGame()));
    const options = within(await card("Emberfall")).getByRole("button", { name: /Options/ });
    openMenu(options);
    fireEvent.click(await screen.findByRole("menuitem", { name: "Rename" }));
    const field = await screen.findByLabelText("Game title");
    fireEvent.change(field, { target: { value: "Ember II" } });
    fireEvent.keyDown(field, { key: "Enter" });
    const renamed = within(await card("Ember II"));

    openMenu(renamed.getByRole("button", { name: /Options/ }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Open folder" }));
    await waitFor(() => expect(fakeGames().opened).toEqual([FOLDER]));

    openMenu(renamed.getByRole("button", { name: /Options/ }));
    fireEvent.click(await screen.findByRole("menuitem", { name: /Remove from the shelf/ }));
    const ask = within(await screen.findByRole("alertdialog"));
    expect(ask.getByText(/No files are deleted/)).toBeInTheDocument();
    fireEvent.click(ask.getByRole("button", { name: "Remove from the shelf" }));
    expect(await screen.findByText("No games on the shelf")).toBeInTheDocument();
  });

  it("says on the card when a folder or page is gone", async () => {
    renderApp(
      "/studio/games",
      shelf(
        fakeGame({ id: "a", title: "Gone", problem: "folderMissing" }),
        fakeGame({ id: "b", title: "No page", problem: "pageMissing", entry: "play.html" }),
      ),
    );
    const gone = within(await card("Gone"));
    expect(gone.getByText(/The folder is gone/)).toBeInTheDocument();
    expect(gone.getByRole("button", { name: "Play Gone" })).toBeDisabled();
    expect(within(await card("No page")).getByText(/play\.html is gone/)).toBeInTheDocument();
  });
});

/** The running game's frame, with ways to speak as its bridge (or as someone else). */
async function frameOf(title: string) {
  const iframe = (await screen.findByTitle(title)) as HTMLIFrameElement;
  const win = iframe.contentWindow;
  if (!win) throw new Error("no frame window");
  const posted = vi.spyOn(win, "postMessage").mockImplementation(() => {});
  const say = (data: object, from: { source?: Window; origin?: string } = {}) =>
    act(async () => {
      window.dispatchEvent(
        new MessageEvent("message", {
          data: { source: "oxide-game", ...data },
          source: from.source ?? win,
          origin: from.origin ?? new URL(iframe.src).origin,
        }),
      );
    });
  const connected = () =>
    posted.mock.calls
      .map((c) => c[0] as { type: string; nonce: string })
      .filter((m) => m.type === "connect")
      .map((m) => m.nonce);
  return { iframe, posted, say, connected };
}
const error = (text: string, at?: string) => ({ level: "error", text, ...(at ? { at } : {}) });
const consoleDrawer = () => within(screen.getByRole("region", { name: "Console" }));

describe("playing a game", () => {
  const play = () => renderApp("/studio/games/game-1", shelf(fakeGame()));

  it("runs in a frame with its own origin, and stops being served afterwards", async () => {
    const { location } = play();
    const { iframe } = await frameOf("Emberfall");
    expect(iframe.src).toBe(fakeGameUrl("game-1"));
    expect(iframe.getAttribute("sandbox")).toBe(
      "allow-scripts allow-same-origin allow-pointer-lock",
    );
    expect(fakeGames().open).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Open in browser" }));
    await waitFor(() => expect(fakeGames().browser).toEqual(["game-1"]));
    fireEvent.click(
      within(screen.getByRole("navigation", { name: "Breadcrumb" })).getByRole("link", {
        name: "Games",
      }),
    );
    await waitFor(() => expect(location.pathname).toBe("/studio/games"));
    await waitFor(() => expect(fakeGames().open).toHaveLength(0));
    expect(within(await card("Emberfall")).getByText(/Played/)).toBeInTheDocument();
  });

  it("shows a game that fails to start: errors first, with file and line", async () => {
    play();
    const f = await frameOf("Emberfall");
    await f.say({ type: "hello" });
    const [nonce] = f.connected();
    expect(f.posted).toHaveBeenCalledWith(
      { source: "oxide-host", type: "connect", nonce },
      "http://g-game-1.localhost:47861",
    );
    await f.say({
      type: "log",
      nonce,
      dropped: 0,
      entries: [
        { level: "log", text: "loading" },
        error("Uncaught SyntaxError: Unexpected token '}'", "src/main.js:12:5"),
      ],
    });
    // Nothing was drawn, so the drawer opens by itself.
    const lines = consoleDrawer().getAllByRole("listitem");
    expect(lines[0]).toHaveTextContent("Unexpected token");
    expect(lines[0]).toHaveTextContent("src/main.js:12:5");
    expect(lines[1]).toHaveTextContent("loading");
    expect(screen.getByLabelText("1 error")).toBeInTheDocument();
    // The same error every frame stays one line.
    for (let i = 0; i < 3; i++) {
      await f.say({ type: "log", nonce, dropped: 0, entries: [error("boom")] });
    }
    expect(consoleDrawer().getByText("×3")).toBeInTheDocument();

    // A new page load starts with an empty console and a nonce of its own.
    await f.say({ type: "hello" });
    expect(consoleDrawer().getByText(/Nothing yet/)).toBeInTheDocument();
    expect(f.connected()).toHaveLength(2);
    expect(f.connected()[1]).not.toBe(nonce);
    await f.say({ type: "log", nonce, dropped: 0, entries: [error("late")] });
    expect(consoleDrawer().queryByText("late")).not.toBeInTheDocument();
  });

  it("only listens to the game's own window and origin", async () => {
    play();
    const f = await frameOf("Emberfall");
    await f.say({ type: "hello" }, { origin: "http://g-other.localhost:47861" });
    await f.say({ type: "hello" }, { source: window });
    expect(f.connected()).toHaveLength(0);
    await f.say({ type: "hello" });
    const [nonce] = f.connected();
    fireEvent.click(screen.getByRole("button", { name: /Console/ }));
    const entries = [error("not mine")];
    await f.say({ type: "log", nonce, dropped: 0, entries }, { origin: "http://evil.example" });
    await f.say({ type: "log", nonce: "guess", dropped: 0, entries });
    await f.say({ type: "log", nonce, dropped: 0, entries: [{ level: "x", text: 1 }] });
    expect(consoleDrawer().getByText(/Nothing yet/)).toBeInTheDocument();
  });

  it("keeps a frame of the game for its card", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      play();
      const f = await frameOf("Emberfall");
      await f.say({ type: "hello" });
      const [nonce] = f.connected();
      await f.say({ type: "drawn", nonce });
      await act(async () => void vi.advanceTimersByTime(3_100));
      const ask = f.posted.mock.calls.map((c) => c[0]).find((m) => m.type === "capture");
      expect(ask).toMatchObject({ nonce, id: 1 });
      const data = "data:image/jpeg;base64,AAAA";
      await f.say({ type: "picture", nonce, id: 99, data });
      expect(fakeGames().pictures.size).toBe(0);
      await f.say({ type: "picture", nonce, id: 1, data: "data:text/html;base64,AAAA" });
      expect(fakeGames().pictures.size).toBe(0);
      await f.say({ type: "picture", nonce, id: 1, data });
      await waitFor(() => expect(fakeGames().pictures.get("game-1")).toBe(data));
      // An error in a running game doesn't cover it.
      await f.say({ type: "log", nonce, dropped: 0, entries: [error("later")] });
      expect(screen.queryByRole("region", { name: "Console" })).not.toBeInTheDocument();
      expect(screen.getByLabelText("1 error")).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it("reloads in a fresh frame and says when a game stays silent", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      play();
      const { iframe } = await frameOf("Emberfall");
      await act(async () => void vi.advanceTimersByTime(8_100));
      expect(screen.getByText(/hasn't answered yet/)).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Reload" }));
      expect(screen.queryByText(/hasn't answered yet/)).not.toBeInTheDocument();
      expect(screen.getByTitle("Emberfall")).not.toBe(iframe);
    } finally {
      vi.useRealTimers();
    }
  });

  it("says why a game can't be opened, and when games share their saves", async () => {
    const view = renderApp("/studio/games/game-1", shelf(fakeGame({ problem: "folderMissing" })));
    expect(await screen.findByText(/folder is gone/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to Games" })).toBeInTheDocument();
    view.unmount();
    renderApp("/studio/games/game-1", {
      backend: {
        setup: () => {
          fakeGames().games = [fakeGame()];
          fakeGames().ownOrigin = false;
        },
      },
    });
    expect(await screen.findByText(/share one place for saves/)).toBeInTheDocument();
  });
});
