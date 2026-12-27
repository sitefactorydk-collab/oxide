import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { gameFilesChanged } from "@/test/fakeBackend";
import { fakeGame, fakeGames } from "@/test/fakeGames";
import { addFakeRepo, editOnGitHub, fakeAccount, fakeGitHub } from "@/test/fakeGitHub";
import { renderApp } from "@/test/renderApp";

vi.setConfig({ testTimeout: 15_000 });

/** A game's page with the GitHub panel open; signed in as octo unless `signedOut`. */
async function openPanel({ signedOut = false, setup = () => {} } = {}) {
  renderApp("/studio/games/game-1", {
    backend: {
      setup: () => {
        fakeGames().games = [fakeGame()];
        setup();
      },
    },
  });
  if (!signedOut) fakeGitHub().accounts = [fakeAccount("octo")];
  const button = await screen.findByRole("button", { name: /^GitHub/ }, { timeout: 5_000 });
  // Beside Checkpoints, as in the app builder.
  expect(button.nextElementSibling).toBe(screen.getByRole("button", { name: "Checkpoints" }));
  fireEvent.click(button);
  return within(await screen.findByRole("complementary", { name: "GitHub" }));
}

describe("a game on GitHub", () => {
  it("asks to sign in first", async () => {
    const p = await openPanel({ signedOut: true });
    expect(await p.findByText(/Sign in to GitHub to keep Emberfall/)).toHaveTextContent(
      "back into the game's folder",
    );
  });

  it("makes a repository, pushes the game and pulls what changed on GitHub", async () => {
    const p = await openPanel({
      setup: () => fakeGames().files.set("big/world.bin", null),
    });
    expect(await p.findByLabelText("Repository name")).toHaveValue("emberfall");
    const create = p.getByRole("button", { name: "Create repository" });
    await waitFor(() => expect(create).toBeEnabled());
    fireEvent.click(create);
    expect(await p.findByRole("status")).toHaveTextContent(/ready to push/);
    expect(p.getByRole("region", { name: "Not pushed" })).toHaveTextContent(
      "big/world.bin (larger than 25 MB)",
    );
    expect(
      await screen.findByRole("button", { name: "GitHub: changes to push" }),
    ).toBeInTheDocument();
    fireEvent.click(p.getByRole("button", { name: "Push changes to GitHub" }));
    await waitFor(() => expect(p.getByRole("status")).toHaveTextContent("Up to date"));
    expect(fakeGitHub().pushes[0]).toMatchObject({
      appId: "game:game-1",
      message: "Add Emberfall",
    });
    await waitFor(() => expect(screen.getByRole("button", { name: "GitHub" })).toBeVisible());

    // The AI changes a file: the open panel and the dot follow.
    fakeGames().files.set("src/main.js", "start(2);\n");
    await act(() => gameFilesChanged.emit({ gameId: "game-1", conversationId: "c1", ended: true }));
    await waitFor(() => expect(p.getByRole("status")).toHaveTextContent("1 changed file"));
    fireEvent.click(p.getByRole("button", { name: "Push changes to GitHub" }));
    await waitFor(() => expect(p.getByRole("status")).toHaveTextContent("Up to date"));

    editOnGitHub("octo/emberfall", { "src/main.js": "start(3);\n" });
    fireEvent.click(p.getByRole("button", { name: "Refresh" }));
    const frame = screen.getByTitle("Emberfall");
    fireEvent.click(await p.findByRole("button", { name: "Pull from GitHub" }));
    await waitFor(() => expect(fakeGames().files.get("src/main.js")).toBe("start(3);\n"));
    // The game starts again with its new files, and the pull can be undone.
    await waitFor(() => expect(screen.getByTitle("Emberfall")).not.toBe(frame));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Checkpoints" })).toHaveTextContent("1"),
    );
  });

  it("says when a repository doesn't hold the game", async () => {
    const p = await openPanel();
    addFakeRepo("octo/tools", { "run.sh": "x" });
    fireEvent.click(await p.findByRole("tab", { name: "Link an existing one" }));
    fireEvent.click(await p.findByRole("button", { name: "octo/tools" }));
    expect(await p.findByText(/This game's page isn't among them/)).toBeInTheDocument();
    expect(p.queryByRole("button", { name: /Pull its files/ })).toBeNull();
    expect(p.getByRole("button", { name: "Replace them with this game" })).toBeEnabled();
  });
});
