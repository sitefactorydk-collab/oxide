import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { GameLogEntry } from "@/gameframe/protocol";
import { fakeState, gameFilesChanged, gamePreviewRequest } from "@/test/fakeBackend";
import { setPickedPaths } from "@/test/fakeExtensions";
import { fakeCheckpoint, fakeGame, fakeGames } from "@/test/fakeGames";
import { renderApp } from "@/test/renderApp";

vi.setConfig({ testTimeout: 15_000 });

const PAGE = "/studio/games/game-1";
const open = (setup: () => void = () => {}, path = PAGE) =>
  renderApp(path, {
    backend: {
      setup: () => {
        fakeGames().games = [fakeGame()];
        setup();
      },
    },
  });
const chat = () => screen.findByRole("region", { name: "Game chat" });
const frame = () => screen.getByTitle("Emberfall") as HTMLIFrameElement;
const openMenu = (trigger: HTMLElement) => fireEvent.keyDown(trigger, { key: "Enter" });

/** Speaks as the bridge in the frame there is now. */
async function bridge() {
  const iframe = (await screen.findByTitle("Emberfall")) as HTMLIFrameElement;
  const win = iframe.contentWindow;
  if (!win) throw new Error("no frame window");
  const posted = vi.spyOn(win, "postMessage").mockImplementation(() => {});
  const say = (data: object) =>
    act(async () => {
      window.dispatchEvent(
        new MessageEvent("message", {
          data: { source: "oxide-game", ...data },
          source: win,
          origin: new URL(iframe.src).origin,
        }),
      );
    });
  await say({ type: "hello" });
  const sent = () =>
    posted.mock.calls.map((c) => c[0] as { type: string; nonce: string; id: number });
  const nonce = sent().find((m) => m.type === "connect")?.nonce ?? "";
  const log = (...entries: GameLogEntry[]) => say({ type: "log", nonce, dropped: 0, entries });
  return { iframe, say, sent, nonce, log };
}

function say(text: string) {
  const box = screen.getByRole("textbox", { name: "Message" });
  fireEvent.change(box, { target: { value: text } });
  fireEvent.keyDown(box, { key: "Enter" });
}

const texts = (cid?: string) =>
  fakeState()
    .messages.filter((m) => m.role === "user" && (!cid || m.conversationId === cid))
    .flatMap((m) => m.content.map((b) => (b.type === "text" ? b.text : "")));

describe("new game", () => {
  it("asks for a name, a template and a folder, and opens the workspace", async () => {
    const { location } = renderApp("/studio/games");
    fireEvent.click(await screen.findByRole("button", { name: "New game" }));
    const dialog = within(await screen.findByRole("dialog", { name: "New game" }));
    const create = dialog.getByRole("button", { name: "Create game" });
    expect(create).toBeDisabled();
    fireEvent.change(dialog.getByLabelText("Name"), { target: { value: "Swamp" } });
    expect(dialog.getByRole("radio", { name: /Top-down action/ })).toBeChecked();
    fireEvent.click(dialog.getByRole("radio", { name: /Platformer/ }));
    fakeGames().taken.add("C:\\Games\\swamp");
    setPickedPaths("folder", ["C:\\Games"]);
    fireEvent.click(dialog.getByRole("button", { name: /Choose/ }));
    // The folder has something in it: another name, another folder.
    expect(await dialog.findByText(/something in this folder/)).toBeInTheDocument();
    expect(create).toBeDisabled();
    fireEvent.change(dialog.getByLabelText("Name"), { target: { value: "Frogs" } });
    expect(await dialog.findByText("C:\\Games\\frogs")).toBeInTheDocument();
    await waitFor(() => expect(create).toBeEnabled());
    fireEvent.click(create);
    await waitFor(() => expect(location.pathname).toMatch(/^\/studio\/games\/game-\d+$/));
    expect(fakeGames().games[0]).toMatchObject({ title: "Frogs", template: "platformer" });
    // The first chat explains that a plan comes first; its message starts a chat of the game.
    const region = within(await chat());
    expect(await region.findByText("What should Frogs be?")).toBeInTheDocument();
    say("a race of frogs");
    expect(await region.findByText("Reply to: a race of frogs")).toBeInTheDocument();
    const started = fakeState().conversations.at(-1);
    expect(started?.projectId).toBe(fakeGames().games[0]?.projectId);
  });
});

describe("the chat beside a game", () => {
  const twoChats = () => {
    const now = Date.now();
    const c = { projectId: "p1", model: "anthropic/claude-sonnet-4-5", pinOrder: null };
    fakeState().conversations.push(
      { ...c, id: "m1", title: "Milestone 1", archived: false, createdAt: 1, updatedAt: now + 1 },
      { ...c, id: "m2", title: "Milestone 2", archived: false, createdAt: 2, updatedAt: now + 2 },
    );
    fakeGames().chats.set("game-1", ["m1", "m2"]);
  };

  it("shows the game's last chat, switches, starts new ones and can be hidden", async () => {
    open(twoChats);
    const region = within(await chat());
    const menu = await region.findByRole("button", { name: "Chats about this game" });
    expect(menu).toHaveTextContent("Milestone 2");
    openMenu(menu);
    // Only this game's chats, not its project's others.
    const items = await screen.findAllByRole("menuitem");
    expect(items.map((i) => i.textContent?.trim())).toEqual([
      "New chat",
      expect.stringContaining("Milestone 2"),
      expect.stringContaining("Milestone 1"),
    ]);
    fireEvent.click(items[2] as HTMLElement);
    await waitFor(() => expect(menu).toHaveTextContent("Milestone 1"));
    say("tick it");
    await waitFor(() => expect(texts("m1")).toContain("tick it"));

    fireEvent.click(region.getByRole("button", { name: "New chat about this game" }));
    expect(await region.findByText("A new chat about Emberfall")).toBeInTheDocument();
    const game = frame();
    fireEvent.click(screen.getByRole("button", { name: "Hide the chat" }));
    expect(screen.queryByRole("region", { name: "Game chat" })).not.toBeInTheDocument();
    expect(frame()).toBe(game);
  });

  it("notes which game a chat is for when the project has several", async () => {
    open(() => {
      twoChats();
      fakeGames().games.push(fakeGame({ id: "game-2", title: "Other", folder: "C:\\other" }));
    });
    await chat();
    await waitFor(() => expect(fakeGames().linked).toContainEqual(["game-1", "m2"]));
  });

  it("sends console errors with Fix with AI", async () => {
    open(twoChats);
    const b = await bridge();
    await b.log(
      { level: "log", text: "loading" },
      { level: "error", text: "x is not defined", at: "src/main.js:3:1" },
    );
    fireEvent.click(await screen.findByRole("button", { name: /Fix with AI/ }));
    await waitFor(() => expect(texts("m2").at(-1)).toContain("x is not defined (src/main.js:3:1)"));
    expect(texts("m2").at(-1)).not.toContain("loading");
  });
});

describe("the game follows its files", () => {
  const change = (ended: boolean, gameId = "game-1") =>
    act(async () => {
      await gameFilesChanged.emit({ gameId, conversationId: "m1", ended });
    });

  it("waits for the end of the reply, and reloads at once when asked", async () => {
    open();
    await chat();
    const first = await waitFor(frame);
    await change(false, "another");
    expect(screen.queryByText(/AI changed files/)).not.toBeInTheDocument();
    await change(false);
    expect(screen.getByText(/AI changed files/)).toBeInTheDocument();
    expect(frame()).toBe(first);
    await change(true);
    expect(screen.queryByText(/AI changed files/)).not.toBeInTheDocument();
    const second = frame();
    expect(second).not.toBe(first);
    // Reloaded by hand during the reply: its end doesn't throw the player out again.
    await change(false);
    fireEvent.click(screen.getByRole("button", { name: "Reload now" }));
    const third = frame();
    expect(third).not.toBe(second);
    await change(true);
    expect(frame()).toBe(third);
  });

  it("leaves the keyboard where it is when the game reloads by itself", async () => {
    open();
    await chat();
    const b = await bridge();
    // The first start: nothing else had the keyboard.
    expect(document.activeElement).toBe(b.iframe);
    const button = screen.getByRole("button", { name: "Checkpoints" });
    button.focus();
    await change(false);
    await change(true);
    await bridge();
    expect(document.activeElement).toBe(button);
    fireEvent.click(screen.getByRole("button", { name: "Reload" }));
    const again = await bridge();
    expect(document.activeElement).toBe(again.iframe);
    await change(false);
    await change(true);
    const last = await bridge();
    expect(last.iframe).not.toBe(again.iframe);
    expect(document.activeElement).toBe(last.iframe);
  });

  it("answers game_preview with the console and a picture", async () => {
    open();
    await bridge();
    const old = frame();
    // The user reads code: the game is paused, except while the AI looks at it.
    fireEvent.click(screen.getByRole("tab", { name: "Code" }));
    const panel = old.closest("[role=tabpanel]") as HTMLElement;
    expect(panel).toHaveClass("invisible");
    await act(async () => {
      await gamePreviewRequest.emit({
        requestId: "r0",
        gameId: "another",
        waitMs: 0,
        lookAt: null,
      });
      await gamePreviewRequest.emit({
        requestId: "r1",
        gameId: "game-1",
        waitMs: 50,
        lookAt: "troll",
      });
    });
    await waitFor(() => expect(frame()).not.toBe(old));
    expect(panel).not.toHaveClass("invisible");
    const b = await bridge();
    await b.log({ level: "log", text: "ready" }, { level: "error", text: "no sound" });
    // An error before the first drawing ends the wait for it: the game still gets its look.
    await act(() => new Promise((r) => setTimeout(r, 300)));
    await b.say({ type: "drawn", nonce: b.nonce });
    const watched = await waitFor(
      () => {
        const m = b.sent().find((x) => x.type === "study");
        expect(m).toMatchObject({ look: "troll", ms: 50 });
        return m as { id: number };
      },
      { timeout: 10_000 },
    );
    const near = "data:image/jpeg;base64,BBBB";
    const notes = ["troll stands on bridge"];
    await b.say({ type: "studied", nonce: b.nonce, id: watched.id, notes, data: near });
    // Real timers run before this (the wait for a drawing, `waitMs`), slowly on a busy machine.
    const asked = await waitFor(
      () => {
        const m = b.sent().find((x) => x.type === "capture");
        expect(m).toBeDefined();
        return m as { id: number };
      },
      { timeout: 10_000 },
    );
    const data = "data:image/jpeg;base64,AAAA";
    await b.say({ type: "picture", nonce: b.nonce, id: asked.id, data });
    await waitFor(() => expect(fakeGames().answers).toHaveLength(1));
    expect(fakeGames().answers[0]).toEqual({
      requestId: "r1",
      report: {
        started: true,
        drawn: true,
        console: [
          { level: "error", text: "no sound", at: null, count: 1 },
          { level: "log", text: "ready", at: null, count: 1 },
        ],
        picture: data,
        note: null,
        seen: notes,
        closeUp: near,
      },
    });
    await waitFor(() => expect(panel).toHaveClass("invisible"));
    // That picture was for the AI, not for the card.
    expect(fakeGames().pictures.size).toBe(0);
  });

  it("opens a game again once its page is back", async () => {
    open(() => void (fakeGames().games = [fakeGame({ problem: "pageMissing" })]));
    expect(await screen.findByRole("button", { name: "Try again" })).toBeInTheDocument();
    expect(await chat()).toBeInTheDocument();
    fakeGames().games = [fakeGame()];
    await change(false);
    await change(true);
    expect(await screen.findByTitle("Emberfall")).toBeInTheDocument();
  });
});

describe("the code of a game", () => {
  it("edits a file, keeps the edit over a look at the game, saves and reloads", async () => {
    open();
    await chat();
    const before = await waitFor(frame);
    fireEvent.click(screen.getByRole("tab", { name: "Code" }));
    const files = within(await screen.findByRole("navigation", { name: "Files" }));
    // Libraries and assets start closed.
    expect(files.queryByText("three.module.js")).not.toBeInTheDocument();
    fireEvent.click(files.getByRole("button", { name: "assets" }));
    fireEvent.click(files.getByRole("button", { name: "hero.glb" }));
    expect(await screen.findByText("This isn't a text file.")).toBeInTheDocument();
    fireEvent.click(files.getByRole("button", { name: "main.js" }));
    const editor = await screen.findByRole("textbox", { name: "src/main.js" });
    expect(editor).toHaveValue("start();\n");
    fireEvent.change(editor, { target: { value: "start(2);\n" } });
    fireEvent.click(screen.getByRole("tab", { name: "Play" }));
    fireEvent.click(screen.getByRole("tab", { name: "Code" }));
    expect(editor).toHaveValue("start(2);\n");
    expect(frame()).toBe(before);
    fireEvent.keyDown(editor, { key: "s", ctrlKey: true });
    await waitFor(() => expect(fakeGames().files.get("src/main.js")).toBe("start(2);\n"));
    await waitFor(() => expect(frame()).not.toBe(before));
  });

  it("says when the AI changed the file meanwhile", async () => {
    open();
    await chat();
    fireEvent.click(screen.getByRole("tab", { name: "Code" }));
    const editor = await screen.findByRole("textbox", { name: "src/main.js" });
    fireEvent.change(editor, { target: { value: "mine\n" } });
    fakeGames().files.set("src/main.js", "theirs\n");
    await act(async () => {
      await gameFilesChanged.emit({ gameId: "game-1", conversationId: "m1", ended: false });
    });
    expect(await screen.findByText(/changed while you were editing/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Use the changed file" }));
    expect(await screen.findByRole("textbox", { name: "src/main.js" })).toHaveValue("theirs\n");
  });
});

describe("checkpoints of a game", () => {
  it("shows what a restore changes, and deletes newer files only when ticked", async () => {
    open(() => {
      fakeGames().checkpoints = [
        fakeCheckpoint("c2", "After: make him faster", {
          changes: [{ path: "src/config.js", kind: "changed" }],
          changeCount: 4,
          leftOut: [{ path: "big.glb", size: 62 * 1024 * 1024, reason: "tooLarge" }],
        }),
        fakeCheckpoint("c1", "The new game"),
      ];
      fakeGames().plan = {
        replaced: ["src/config.js"],
        returned: ["src/old.js"],
        newer: [
          { path: "src/a.js", size: 10, modifiedAt: 1 },
          { path: "src/b.js", size: 10, modifiedAt: 1 },
        ],
      };
    });
    const before = await waitFor(frame);
    const button = await screen.findByRole("button", { name: "Checkpoints" });
    await waitFor(() => expect(button).toHaveTextContent("2"));
    openMenu(button);
    const latest = await screen.findByRole("menuitem", { name: /make him faster/ });
    expect(latest).toHaveTextContent("+3 more");
    expect(screen.getByText("big.glb (62.0 MB)")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("menuitem", { name: /The new game/ }));
    const dialog = within(await screen.findByRole("dialog", { name: /Restore “The new game”/ }));
    const back = await dialog.findByRole("region", { name: "Go back to how they were" });
    expect(back).toHaveTextContent("src/config.js");
    expect(dialog.getByRole("region", { name: "Come back" })).toHaveTextContent("src/old.js");
    fireEvent.click(dialog.getByRole("checkbox", { name: /src\/b\.js/ }));
    expect(fakeGames().restored).toEqual([]);
    fireEvent.click(dialog.getByRole("button", { name: "Restore" }));
    await waitFor(() =>
      expect(fakeGames().restored).toEqual([{ checkpoint: "c1", remove: ["src/b.js"] }]),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(frame()).not.toBe(before);
  });
});
