import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { fakeState } from "@/test/fakeBackend";
import { setPickedPaths } from "@/test/fakeExtensions";
import { addFakeRepo, editOnGitHub, fakeAccount, fakeGitHub } from "@/test/fakeGitHub";
import { renderApp } from "@/test/renderApp";

// Phase 58: a project's repository, for one of its linked folders.

vi.setConfig({ testTimeout: 15_000 });

const SITE = "C:\\Sites\\joomla6";
const OTHER = "C:\\Sites\\notes";

const row = () => screen.findByRole("region", { name: "GitHub" });

/** The project's page with these folders; signed in as octo. */
function openPage(folders: string[], files: Record<string, string> = {}) {
  renderApp("/project/p1", {
    backend: {
      projectFolders: { p1: folders },
      setup: () => {
        fakeGitHub().accounts = [fakeAccount("octo")];
        if (folders[0]) fakeGitHub().folders.set(folders[0], { files });
      },
    },
  });
}

async function openWindow() {
  fireEvent.click(within(await row()).getByRole("button", { name: /^GitHub/ }));
  return within(await screen.findByRole("dialog", { name: "GitHub" }));
}

describe("a project on GitHub", () => {
  it("offers to link a folder when there is none", async () => {
    openPage([]);
    const w = await openWindow();
    setPickedPaths("folder", [SITE]);
    fireEvent.click(await w.findByRole("button", { name: "Link a folder…" }));
    expect(await w.findByText(`Folder: ${SITE}`)).toBeInTheDocument();
    expect(fakeState().projectFolders.get("p1")?.[0]?.path).toBe(SITE);
    expect(await w.findByRole("button", { name: "Create repository" })).toBeInTheDocument();
  });

  it("creates a private repository, pushes, pulls and takes the pull back", async () => {
    openPage([SITE], { "index.php": "one\n", "configuration.php": "password\n" });
    expect(await within(await row()).findByText("Not connected")).toBeInTheDocument();
    const w = await openWindow();
    expect(await w.findByRole("checkbox", { name: /Private/ })).toBeChecked();
    const create = w.getByRole("button", { name: "Create repository" });
    await waitFor(() => expect(create).toBeEnabled());
    fireEvent.click(create);
    expect(await w.findByRole("region", { name: "Not pushed" })).toHaveTextContent(
      "configuration.php",
    );
    const full = [...fakeGitHub().repos.keys()][0] ?? "";
    expect(fakeGitHub().repos.get(full)?.private).toBe(true);
    // The row behind the window says it too.
    await waitFor(() =>
      expect(screen.getByRole("region", { name: "GitHub", hidden: true })).toHaveTextContent(
        `1 to push · ${full.split("/")[1]}`,
      ),
    );
    fireEvent.click(w.getByRole("button", { name: "Push changes to GitHub" }));
    await waitFor(() => expect(w.getByRole("status")).toHaveTextContent("Up to date"));
    expect(fakeGitHub().pushes[0]?.files).toEqual(["index.php"]);
    expect(w.queryByRole("button", { name: /Undo the last pull/ })).toBeNull();

    editOnGitHub(full, { "index.php": "two\n" });
    fireEvent.click(w.getByRole("button", { name: /Refresh|Check/ }));
    fireEvent.click(await w.findByRole("button", { name: "Pull from GitHub" }));
    const undo = await w.findByRole("button", { name: /Undo the last pull/ });
    expect(fakeGitHub().folders.get(SITE)?.files["index.php"]).toBe("two\n");
    fireEvent.click(undo);
    await waitFor(() => expect(fakeGitHub().folders.get(SITE)?.files["index.php"]).toBe("one\n"));
    expect(await screen.findByText("Put 1 file back.")).toBeInTheDocument();
    await waitFor(() => expect(w.queryByRole("button", { name: /Undo the last pull/ })).toBeNull());
  });

  it("asks which of several folders, until one has the repository", async () => {
    addFakeRepo("octo/notes", {});
    openPage([SITE, OTHER]);
    const w = await openWindow();
    const which = await w.findByLabelText("Which folder goes to GitHub?");
    expect(w.queryByRole("button", { name: "Create repository" })).toBeNull();
    fireEvent.change(which, { target: { value: `project:p1/${OTHER}` } });
    const create = await w.findByRole("button", { name: "Create repository" });
    await waitFor(() => expect(create).toBeEnabled());
    fireEvent.click(create);
    expect(await w.findByRole("button", { name: "Push changes to GitHub" })).toBeInTheDocument();
    await waitFor(() => expect(w.queryByLabelText("Which folder goes to GitHub?")).toBeNull());
    expect(w.getByText(`Folder: ${OTHER}`)).toBeInTheDocument();
  });

  it("only shows the repository of a folder under git", async () => {
    renderApp("/project/p1", {
      backend: {
        projectFolders: { p1: [SITE] },
        setup: () => {
          fakeGitHub().folders.set(SITE, {
            files: {},
            git: {
              repo: "octo/joomla6",
              htmlUrl: "https://github.com/octo/joomla6",
              branch: "main",
            },
          });
        },
      },
    });
    expect(await within(await row()).findByText("joomla6")).toBeInTheDocument();
    const w = await openWindow();
    expect(await w.findByText(/Push and pull with git/)).toBeInTheDocument();
    expect(w.getByRole("button", { name: "Open on GitHub" })).toBeInTheDocument();
    expect(w.queryByRole("button", { name: /Push|Pull|Create/ })).toBeNull();
  });
});
