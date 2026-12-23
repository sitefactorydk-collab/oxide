import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { SceneNode, SceneObject } from "@/gameframe/protocol";
import { fakeState, gameFilesChanged, gameModelRequest } from "@/test/fakeBackend";
import { fakeAsset, fakeEntity, fakeGame, fakeGames } from "@/test/fakeGames";
import { renderApp } from "@/test/renderApp";

vi.setConfig({ testTimeout: 20_000 });

const open = (setup: () => void = () => {}) =>
  renderApp("/studio/games/game-1", {
    backend: {
      setup: () => {
        fakeGames().games = [fakeGame()];
        setup();
      },
    },
  });

/** Speaks as the page in a frame, and keeps what Oxide tells it. */
async function speaker(title: string, source: string) {
  const iframe = (await screen.findByTitle(title)) as HTMLIFrameElement;
  const win = iframe.contentWindow;
  if (!win) throw new Error("no frame window");
  const sent: Array<Record<string, unknown> & { type: string }> = [];
  let answer: ((m: (typeof sent)[number]) => object | null) | undefined;
  const say = (data: object) => {
    const origin = new URL(iframe.src).origin;
    window.dispatchEvent(
      new MessageEvent("message", { data: { source, ...data }, source: win, origin }),
    );
  };
  win.postMessage = ((m: (typeof sent)[number]) => {
    sent.push(m);
    const back = answer?.(m);
    if (back) queueMicrotask(() => act(() => say({ nonce: m.nonce, id: m.id, ...back })));
  }) as typeof win.postMessage;
  return {
    iframe,
    sent,
    say: (data: object) => act(async () => say(data)),
    answers: (f: NonNullable<typeof answer>) => (answer = f),
  };
}

const LEVEL = "scenes/level.json";
const node = (
  id: number,
  depth: number,
  name: string,
  more: Partial<SceneNode> = {},
): SceneNode => ({
  id,
  depth,
  name,
  type: "Mesh",
  visible: true,
  position: [0, 0, 0],
  triangles: 12,
  ...more,
});
const object = (id: number, name: string, more: Partial<SceneObject> = {}): SceneObject => ({
  id,
  name,
  type: "Mesh",
  visible: true,
  path: [{ id: 1, name: "Scene" }],
  position: [4, 0.5, -2],
  rotation: [0, 0, 0],
  scale: [1, 1, 1],
  size: [1, 1, 1],
  bottom: 0,
  triangles: 12,
  materials: [{ name: "Oak", type: "MeshStandardMaterial", color: "#aa7744" }],
  ...more,
});

/** A game with a crate from a scene file and a hero made by its code. */
async function running(ids = { crate: 5, hero: 6 }) {
  const b = await speaker("Emberfall", "oxide-game");
  const objects = [
    object(ids.crate, "crate-1", { entity: { scene: LEVEL, id: "crate-1" } }),
    object(ids.hero, "hero", { type: "Group", file: "assets/hero.glb" }),
    object(ids.crate + 10, "lid", {
      path: [
        { id: 1, name: "Scene" },
        { id: ids.crate, name: "crate-1" },
      ],
      entity: { scene: LEVEL, id: "crate-1" },
      holder: ids.crate,
    }),
  ];
  b.answers((m) => {
    if (m.type === "scene") {
      const nodes = [
        node(1, 0, "Scene", { type: "Scene" }),
        node(ids.crate, 1, "crate-1", { entity: { scene: LEVEL, id: "crate-1" } }),
        node(ids.hero, 1, "hero", { type: "Group", file: "assets/hero.glb" }),
      ];
      return { type: "scene", nodes };
    }
    if (m.type === "select") {
      return { type: "object", object: objects.find((o) => o.id === m.object) ?? null };
    }
    return null;
  });
  await b.say({ type: "hello" });
  const nonce = String(b.sent.find((m) => m.type === "connect")?.nonce);
  await b.say({ type: "drawn", nonce });
  return { ...b, nonce, objects };
}

const withLevel = () => {
  fakeGames().scenes = [
    { path: LEVEL, entities: [fakeEntity("crate-1", { position: [4, 0.5, -2] })], problems: [] },
  ];
};
const tab = (name: string) => fireEvent.click(screen.getByRole("tab", { name }));
const pane = () => screen.findByRole("complementary", { name: "Scene" });
/** What the user sent (the fake backend starts with a chat). */
const sentByUser = () => fakeState().messages.filter((m) => m.role === "user").length;
const box = () => screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Message" });

describe("the scene of a game", () => {
  it("lists it beside the running game, selects, and asks the AI about something", async () => {
    open(withLevel);
    const b = await running();
    // Nothing is asked while nobody looks.
    expect(b.sent.some((m) => m.type === "scene")).toBe(false);
    tab("Scene");
    const p = within(await pane());
    fireEvent.click(await p.findByRole("button", { name: /^hero/ }));
    const details = within(await p.findByRole("region", { name: "Selected object" }));
    expect(details.getByText("4, 0.5, -2")).toBeInTheDocument();
    expect(details.getByText("Oak")).toBeInTheDocument();
    // Made by code: nothing to type in.
    expect(details.getByText(/game's code makes this/)).toBeInTheDocument();
    expect(details.queryByRole("textbox")).not.toBeInTheDocument();
    // The game plays on beside it, in the same frame.
    expect(screen.getByTitle("Emberfall")).toBe(b.iframe);
    expect(b.iframe.closest("[role=tabpanel]")).not.toHaveClass("invisible");

    const before = sentByUser();
    fireEvent.change(box(), { target: { value: "Look:" } });
    fireEvent.click(details.getByRole("button", { name: "Ask about this" }));
    await waitFor(() => expect(box().value).toContain("“hero” (Group)"));
    expect(box().value).toMatch(/^Look:\n\[In the game: .*model assets\/hero\.glb\]$/);
    expect(sentByUser()).toBe(before);

    fireEvent.change(p.getByRole("searchbox"), { target: { value: "crate" } });
    expect(p.queryByRole("button", { name: /^hero/ })).not.toBeInTheDocument();
    // Out of sight, the box around the object goes.
    tab("Play");
    await waitFor(() =>
      expect(b.sent.filter((m) => m.type === "select").at(-1)?.object).toBeNull(),
    );
  });

  it("selects with a click in the game while Pick is on", async () => {
    open(withLevel);
    const b = await running();
    tab("Scene");
    const p = within(await pane());
    const pick = p.getByRole("button", { name: "Pick" });
    fireEvent.click(pick);
    await waitFor(() => expect(b.sent.at(-1)).toMatchObject({ type: "pick", on: true }));
    await b.say({ type: "object", nonce: b.nonce, id: 0, object: b.objects[2] });
    // A part of a placed thing leads to the thing.
    const details = within(await p.findByRole("region", { name: "Selected object" }));
    expect(details.getByRole("heading", { name: "lid" })).toBeInTheDocument();
    // Its own line isn't listed: that of the thing around it is marked.
    const line = within(p.getByRole("list", { name: "Objects in the scene" }))
      .getByRole("button", { name: /^crate-1/ })
      .closest("li");
    expect(line).toHaveAttribute("aria-current", "true");
    const part = details.getByText(/Part of/);
    fireEvent.click(within(part).getByRole("button", { name: "crate-1" }));
    await waitFor(() =>
      expect(details.getByRole("heading", { name: "crate-1" })).toBeInTheDocument(),
    );
    await b.say({ type: "object", nonce: "stranger", id: 0, object: null });
    expect(details.getByRole("heading")).toBeInTheDocument();
    await b.say({ type: "object", nonce: b.nonce, id: 0, object: null });
    expect(p.queryByRole("region", { name: "Selected object" })).not.toBeInTheDocument();
    tab("Code");
    await waitFor(() =>
      expect(b.sent.filter((m) => m.type === "pick").at(-1)).toMatchObject({ on: false }),
    );
  });

  it("saves typed numbers once, reloads the game and selects the same thing again", async () => {
    open(withLevel);
    await running();
    tab("Scene");
    const p = within(await pane());
    fireEvent.click(await p.findByRole("button", { name: /^crate-1/ }));
    const x = await p.findByRole("textbox", { name: "Position x" });
    for (const axis of ["x", "y", "z"]) expect(p.getByText(axis)).toBeVisible();
    const y = p.getByRole("textbox", { name: "Position y" });
    expect(x).toHaveValue("4");
    x.focus();
    fireEvent.change(x, { target: { value: "6,25" } });
    y.focus();
    fireEvent.change(y, { target: { value: "" } });
    fireEvent.keyDown(y, { key: "Enter" });
    expect(p.getByText("Each field needs a number.")).toBeInTheDocument();
    expect(fakeGames().changes).toEqual([]);
    fireEvent.change(y, { target: { value: "1" } });
    fireEvent.keyDown(y, { key: "Enter" });
    await waitFor(() =>
      expect(fakeGames().changes).toEqual([
        {
          path: LEVEL,
          change: {
            kind: "transform",
            id: "crate-1",
            position: [6.25, 1, -2],
            rotation: [0, 0, 0],
            scale: [1, 1, 1],
          },
        },
      ]),
    );
    // The game loads again; its objects have other ids now.
    const b = await running({ crate: 25, hero: 26 });
    await waitFor(() => expect(b.sent.filter((m) => m.type === "select").at(-1)?.object).toBe(25));
    expect(await p.findByRole("textbox", { name: "Position x" })).toHaveValue("6.25");

    // A refusal says why and keeps what was typed.
    fakeGames().refuse = "“crate-1”: each scale must be between 0.0001 and 10000.";
    const scale = p.getByRole("textbox", { name: "Scale x" });
    scale.focus();
    fireEvent.change(scale, { target: { value: "0" } });
    fireEvent.blur(scale);
    expect(await p.findByRole("alert")).toHaveTextContent("each scale must be");
    expect(scale).toHaveValue("0");
    fireEvent.keyDown(scale, { key: "Escape" });
    expect(scale).toHaveValue("1");
  });

  it("says why there is no tree, and what is wrong with a scene file", async () => {
    open(() => {
      withLevel();
      const [scene] = fakeGames().scenes;
      if (scene) scene.problems = ["“crate-1”: the model “a.glb” isn't there."];
    });
    const b = await speaker("Emberfall", "oxide-game");
    b.answers((m) =>
      m.type === "scene" ? { type: "scene", nodes: [], problem: "Not a three.js game." } : null,
    );
    await b.say({ type: "hello" });
    tab("Scene");
    const p = within(await pane());
    expect(await p.findByText("Not a three.js game.")).toBeInTheDocument();
    expect(await p.findByRole("alert")).toHaveTextContent(`${LEVEL}: “crate-1”: the model`);
    fireEvent.click(p.getByRole("button", { name: "Fix with AI" }));
    await waitFor(() =>
      expect(JSON.stringify(fakeState().messages)).toContain("problems in the game's scene files"),
    );
  });
});

describe("the models of a game", () => {
  const withModels = () => {
    withLevel();
    fakeGames().assets = {
      assets: [
        fakeAsset("assets/barrel.glb", { animations: ["Open"] }),
        fakeAsset("assets/rock.glb", {
          low: [-0.5, -0.6, -0.5],
          warnings: [{ kind: "origin", text: "Its origin is 0.6 m above its lowest point." }],
        }),
      ],
      missing: [{ name: "assets/tree.glb", usedIn: "src/map.js" }],
      more: false,
    };
    fakeGames().versions.set("assets/barrel.glb", [
      { hash: "a".repeat(64), size: 10, checkpoint: "After: a barrel", createdAt: 1 },
    ]);
  };
  const assets = async () => {
    await screen.findByTitle("Emberfall");
    tab("Assets");
    return within(await screen.findByRole("tabpanel", { name: "Assets" }));
  };

  it("shows them with warnings, compares versions and places one", async () => {
    open(withModels);
    const p = await assets();
    const v = await speaker("Model preview", "oxide-viewer");
    expect(v.iframe.src).toBe("http://g-game-1.localhost:47861/__oxide/viewer.html");
    await v.say({ type: "hello" });
    const shows = () => v.sent.filter((m) => m.type === "show");
    await waitFor(() => expect(shows()).toHaveLength(1));
    const base = "http://g-game-1.localhost:47861/assets/";
    expect(shows()[0]?.models).toEqual([{ url: `${base}barrel.glb?v=1`, base }]);
    expect(p.getByText(/1 × 1\.2 × 1 m .* 412 triangles · 20 KB · Animation: Open/)).toBeVisible();
    // A small picture for each, once it is made.
    const thumbs = v.sent.filter((m) => m.type === "thumb");
    expect(thumbs).toHaveLength(2);
    const data = "data:image/png;base64,AAAA";
    await v.say({ type: "thumb", nonce: thumbs[1]?.nonce, key: thumbs[1]?.key, data });
    const models = within(p.getByRole("navigation", { name: "Models" }));
    const rock = models.getByRole("button", { name: /rock\.glb/ });
    expect(rock.querySelector("img")?.src).toBe(data);
    expect(within(rock).getByRole("img", { name: "1 warning" })).toBeInTheDocument();
    expect(models.getByText("Missing: src/map.js names it.")).toBeInTheDocument();

    fireEvent.click(await p.findByRole("button", { name: "Compare" }));
    await waitFor(() => expect(shows()).toHaveLength(2));
    expect(shows()[1]?.models).toEqual([
      { url: `http://g-game-1.localhost:47861/__oxide/old/${"a".repeat(64)}.glb`, base },
      { url: `${base}barrel.glb?v=1`, base },
    ]);
    expect(p.getByText(/^After: a barrel, /)).toBeInTheDocument();
    expect(p.getByText("Now")).toBeInTheDocument();

    fireEvent.click(rock);
    expect(await p.findByText("Its origin is 0.6 m above its lowest point.")).toBeInTheDocument();
    fireEvent.click(p.getByRole("button", { name: "Place in scene…" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Place rock.glb" }));
    expect(dialog.getByRole("textbox", { name: "Id" })).toHaveValue("rock-1");
    // It stands on the ground whatever its origin.
    expect(dialog.getByRole("textbox", { name: "Position y" })).toHaveValue("0.6");
    // The letters are on the screen too, not only in the labels.
    for (const axis of ["x", "y", "z"]) expect(dialog.getByText(axis)).toBeVisible();
    fireEvent.change(dialog.getByRole("textbox", { name: "Position x" }), {
      target: { value: "3" },
    });
    fireEvent.click(dialog.getByRole("button", { name: "Place in scene" }));
    // Then the Scene view shows it.
    await pane();
    expect(fakeGames().changes).toEqual([
      {
        path: LEVEL,
        change: {
          kind: "place",
          id: "rock-1",
          model: "assets/rock.glb",
          position: [3, 0.6, 0],
          solid: true,
        },
      },
    ]);
  });

  it("asks for a changed model's picture and preview again", async () => {
    open(withModels);
    await assets();
    const v = await speaker("Model preview", "oxide-viewer");
    await v.say({ type: "hello" });
    await waitFor(() => expect(v.sent.some((m) => m.type === "show")).toBe(true));
    fakeGames().assets.assets[0] = fakeAsset("assets/barrel.glb", { modifiedAt: 2 });
    await act(async () => {
      await gameFilesChanged.emit({ gameId: "game-1", conversationId: "m1", ended: false });
    });
    await waitFor(() =>
      expect(JSON.stringify(v.sent.filter((m) => m.type === "show").at(-1))).toContain(
        "barrel.glb?v=2",
      ),
    );
    expect(JSON.stringify(v.sent.filter((m) => m.type === "thumb").at(-1))).toContain("?v=2");
  });

  it("prepares messages for Blender in the message box", async () => {
    open(() => {
      withModels();
      fakeGames().files.set("DESIGN.md", "# Emberfall\n\n## How it looks\n\nMossy stone.\n");
    });
    const p = await assets();
    expect(await p.findByText("Blender is ready.")).toBeInTheDocument();
    const before = sentByUser();
    fireEvent.click(p.getByRole("button", { name: "Make an asset…" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Make an asset" }));
    const name = dialog.getByRole("textbox", { name: /^Name/ });
    await waitFor(() =>
      expect(dialog.getByRole("textbox", { name: "Style" })).toHaveValue("Mossy stone."),
    );
    fireEvent.change(name, { target: { value: "Rock" } });
    expect(dialog.getByRole("alert")).toHaveTextContent("There is a assets/rock.glb already");
    fireEvent.change(name, { target: { value: "Old Well" } });
    fireEvent.click(dialog.getByRole("button", { name: "Write the message" }));
    await waitFor(() => expect(box().value).toContain("saved as assets/old-well.glb"));
    expect(box().value).toContain("Style: Mossy stone.");

    fireEvent.change(box(), { target: { value: "" } });
    fireEvent.click(p.getByRole("button", { name: "Change this one…" }));
    await waitFor(() => expect(box().value).toMatch(/^Change the model assets\/barrel\.glb/));
    expect(box().value).toMatch(/What to change: $/);
    expect(sentByUser()).toBe(before);
  });

  it.each([
    ["missing", null, /isn't connected/, "Open Plugins"],
    ["stopped", "spawn failed", /“3d” isn't running: spawn failed/, "Open Plugins"],
    ["closed", null, /Blender doesn't answer/, "Check again"],
  ] as const)("says when Blender is %s", async (state, problem, words, action) => {
    open(() => {
      withLevel();
      const server = state === "missing" ? null : "3d";
      fakeGames().blender = { state, server, problem };
    });
    const p = await assets();
    const status = await p.findByRole("status");
    expect(status).toHaveTextContent(words);
    expect(p.getByRole("button", { name: "Make an asset…" })).toBeDisabled();
    expect(p.getByText("This game has no 3D models yet.")).toBeInTheDocument();
    if (action === "Open Plugins") {
      const link = within(status).getByRole("link", { name: action });
      expect(link).toHaveAttribute("href", "/plugins?kind=connectors");
      return;
    }
    fakeGames().blender = { state: "ready", server: "3d", problem: null };
    fireEvent.click(within(status).getByRole("button", { name: action }));
    expect(await p.findByText("Blender is ready.")).toBeInTheDocument();
  });
});

describe("the AI's look at a model", () => {
  const ask = (requestId: string, gameId = "game-1") =>
    act(async () => {
      const path = "assets/hero.glb";
      await gameModelRequest.emit({ requestId, gameId, path, modifiedAt: 7 });
    });

  it("makes a picture out of sight and answers one request after the other", async () => {
    open();
    await screen.findByTitle("Emberfall");
    await ask("r0", "another");
    expect(screen.queryByTitle("Model picture")).not.toBeInTheDocument();
    await ask("r1");
    await ask("r2");
    const picture = "data:image/jpeg;base64,AAAA";
    for (const [request, data] of [
      ["r1", picture],
      ["r2", null],
    ] as const) {
      const v = await speaker("Model picture", "oxide-viewer");
      v.answers((m) => (m.type === "look" ? { type: "looked", data } : null));
      await v.say({ type: "hello" });
      await waitFor(() => expect(fakeGames().looks.at(-1)).toEqual([request, data]));
      const asked = v.sent.find((m) => m.type === "look");
      expect(asked?.url).toMatch(/\/assets\/hero\.glb\?v=7$/);
    }
    await waitFor(() => expect(screen.queryByTitle("Model picture")).not.toBeInTheDocument());
  });

  it("turns a model around from the Assets view", async () => {
    open(() => {
      fakeGames().assets = {
        assets: [fakeAsset("assets/hero.glb")],
        missing: [],
        more: false,
      };
    });
    await screen.findByTitle("Emberfall");
    tab("Assets");
    const button = await screen.findByRole("button", { name: "Turn around" });
    fireEvent.click(button);
    await waitFor(() => expect(fakeGames().turned).toEqual(["assets/hero.glb"]));
    fakeGames().refuse = "There is nothing in this model to turn.";
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);
    expect(await screen.findByRole("alert")).toHaveTextContent("nothing in this model to turn");
  });
});
