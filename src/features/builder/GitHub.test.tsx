import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Page-heavy tests: a busy Windows run took over the default 5 s (Phase 39 run 1).
vi.setConfig({ testTimeout: 15_000 });
import { fileDiffRows } from "@/features/github/lineDiff";
import {
  draftFile,
  fakeModelCheckpoint,
  modelWritesDraftFile,
  resetFakeApps,
} from "@/test/fakeApps";
import { fakeState } from "@/test/fakeBackend";
import { addFakeRepo, editOnGitHub, fakeAccount, fakeGitHub } from "@/test/fakeGitHub";
import { renderApp } from "@/test/renderApp";

const panel = () => screen.findByRole("complementary", { name: "GitHub" });
const statusText = async () => within(await panel()).findByRole("status");

/** A new app in the builder, with the GitHub panel open. */
async function openPanel(seed: () => void = () => {}) {
  const view = renderApp("/apps");
  // renderApp resets the fake backend: seed GitHub after it.
  seed();
  fireEvent.click(await screen.findByRole("button", { name: /New app/ }));
  await waitFor(() => expect(view.location.pathname).toBe("/apps/new-app/build"));
  // The builder page can take more than findBy's 1 s on a busy Windows run.
  fireEvent.click(await screen.findByRole("button", { name: /^GitHub/ }, { timeout: 5_000 }));
  return { view, panel: await panel() };
}

/** Signed in as octo, and the new app linked to a new repository `octo/new-app`. */
async function linkedApp() {
  const opened = await openPanel(() => {
    fakeGitHub().accounts = [fakeAccount("octo")];
  });
  const p = opened.panel;
  const name = await within(p).findByLabelText("Repository name");
  expect(name).toHaveValue("new-app");
  const create = within(p).getByRole("button", { name: "Create repository" });
  await waitFor(() => expect(create).toBeEnabled());
  fireEvent.click(create);
  await within(p).findByText(/ready to push/);
  return opened;
}

describe("Utility Apps on GitHub", () => {
  beforeEach(resetFakeApps);

  it("signs in with GitHub's code in Settings, and signs out", async () => {
    renderApp("/settings/github");
    fakeGitHub().pollsBeforeApproval = 2;
    fireEvent.click(await screen.findByRole("button", { name: "Sign in to GitHub" }));
    const code = await screen.findByRole("region", { name: "GitHub sign-in code" });
    expect(within(code).getByLabelText("Code")).toHaveTextContent("WDJB-MJHT");
    // The device page opens in the browser.
    await waitFor(() => expect(fakeState().opened).toContain("https://github.com/login/device"));
    const row = await screen.findByRole("listitem", { name: "octo" });
    expect(row).toHaveTextContent("Signed in with GitHub");
    expect(fakeGitHub().polls).toBe(3);
    fireEvent.click(within(row).getByRole("button", { name: /Sign out/ }));
    expect(await screen.findByText("Not signed in")).toBeInTheDocument();
    expect(fakeGitHub().accounts).toEqual([]);
  });

  it("signs in with a personal access token", async () => {
    renderApp("/settings/github");
    fireEvent.click(await screen.findByRole("button", { name: /Use a token/ }));
    const form = await screen.findByRole("form", { name: "Sign in with a token" });
    const field = within(form).getByLabelText("Personal access token");
    fireEvent.change(field, { target: { value: "ghp_wrong" } });
    fireEvent.click(within(form).getByRole("button", { name: "Sign in" }));
    expect(await within(form).findByRole("alert")).toHaveTextContent("didn't accept the token");
    fireEvent.change(field, { target: { value: "ghp_good" } });
    fireEvent.click(within(form).getByRole("button", { name: "Sign in" }));
    const row = await screen.findByRole("listitem", { name: "octo" });
    expect(row).toHaveTextContent("Personal access token");
  });

  it("asks to sign in from the builder, then makes a repository and pushes the app", async () => {
    const { panel: p } = await openPanel();
    expect(await within(p).findByText(/Sign in to GitHub to keep New app/)).toBeInTheDocument();
    fireEvent.click(within(p).getByRole("button", { name: /Use a token/ }));
    fireEvent.change(within(p).getByLabelText("Personal access token"), {
      target: { value: "ghp_good" },
    });
    fireEvent.click(within(p).getByRole("button", { name: "Sign in" }));
    // Create a new repository: private, named after the app.
    const name = await within(p).findByLabelText("Repository name");
    expect(name).toHaveValue("new-app");
    expect(within(p).getByLabelText(/Private/)).toBeChecked();
    expect(within(p).getByLabelText("Owner")).toHaveValue("octo");
    fireEvent.change(name, { target: { value: "bad name" } });
    expect(await within(p).findByText(/Use letters, digits/)).toBeInTheDocument();
    fireEvent.change(name, { target: { value: "csv-charts" } });
    const create = within(p).getByRole("button", { name: "Create repository" });
    await waitFor(() => expect(create).toBeEnabled());
    fireEvent.click(create);
    expect(await statusText()).toHaveTextContent(/changed files ready to push/);
    expect(fakeGitHub().repos.get("octo/csv-charts")?.private).toBe(true);
    // The button has a dot while there is something to push.
    expect(
      await screen.findByRole("button", { name: "GitHub: changes to push" }),
    ).toBeInTheDocument();
    const files = within(p).getByRole("region", { name: "Changed files" });
    expect(within(files).getByText("oxide-app.json")).toBeInTheDocument();
    // The README GitHub made is replaced by Oxide's: its diff shows both.
    fireEvent.click(within(files).getByRole("button", { name: /README\.md/ }));
    const diff = await within(files).findByLabelText("Changes to README.md");
    expect(diff).toHaveTextContent("-# csv-charts");
    expect(diff).toHaveTextContent("+# New app");
    expect(within(p).getByLabelText("Commit message")).toHaveValue("Add New app");
    fireEvent.click(within(p).getByRole("button", { name: "Push changes to GitHub" }));
    expect(await statusText()).toHaveTextContent("Up to date");
    const pushed = fakeGitHub().pushes[0];
    expect(pushed?.message).toBe("Add New app");
    expect(fakeGitHub().repos.get("octo/csv-charts")?.files["App.tsx"]).toContain("New app");
    // The commit links to GitHub.
    fireEvent.click(within(p).getByRole("button", { name: /Pushed .* see it on GitHub/ }));
    expect(fakeState().opened.at(-1)).toMatch(/github\.com\/octo\/csv-charts\/commit\//);
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "GitHub: changes to push" })).toBeNull(),
    );
  });

  it("lists the builder's changes with a message from its checkpoints", async () => {
    const { panel: p } = await linkedApp();
    fireEvent.click(within(p).getByRole("button", { name: "Push changes to GitHub" }));
    expect(await statusText()).toHaveTextContent("Up to date");
    modelWritesDraftFile("new-app", "lib/csv.ts", "export const csv = 1;\n");
    fakeModelCheckpoint("new-app", "After: add CSV export");
    fireEvent.click(within(p).getByRole("button", { name: "Refresh" }));
    expect(await statusText()).toHaveTextContent("1 changed file ready to push");
    expect(within(p).getByLabelText("Commit message")).toHaveValue("Add CSV export");
    fireEvent.click(within(p).getByRole("button", { name: /lib\/csv\.ts/ }));
    expect(await within(p).findByLabelText("Changes to lib/csv.ts")).toHaveTextContent(
      "+export const csv = 1;",
    );
    fireEvent.click(within(p).getByRole("button", { name: "Push changes to GitHub" }));
    expect(await statusText()).toHaveTextContent("Up to date");
    expect(fakeGitHub().pushes.at(-1)).toMatchObject({
      message: "Add CSV export",
      files: ["lib/csv.ts"],
      onTop: false,
    });
  });

  it("pulls changes made on GitHub as a checkpoint that Restore undoes", async () => {
    const { panel: p } = await linkedApp();
    fireEvent.click(within(p).getByRole("button", { name: "Push changes to GitHub" }));
    expect(await statusText()).toHaveTextContent("Up to date");
    editOnGitHub("octo/new-app", { "README.md": "# Edited on GitHub\n", ".github/ci.yml": "x" });
    fireEvent.click(within(p).getByRole("button", { name: "Refresh" }));
    expect(await statusText()).toHaveTextContent("GitHub has changes made elsewhere");
    expect(within(p).queryByRole("button", { name: "Push changes to GitHub" })).toBeNull();
    fireEvent.click(within(p).getByRole("button", { name: /Pull from GitHub/ }));
    expect(await statusText()).toHaveTextContent("Up to date");
    await waitFor(() => expect(draftFile("new-app", "README.md")).toBe("# Edited on GitHub\n"));
    expect(draftFile("new-app", ".github/ci.yml")).toBeUndefined();
    expect(
      await screen.findByText(/Not pulled \(not app files\): \.github\/ci\.yml/),
    ).toBeInTheDocument();
    // Restore the checkpoint before the pull.
    fireEvent.keyDown(screen.getByRole("button", { name: "Checkpoints" }), { key: "Enter" });
    expect(
      await screen.findByRole("menuitem", { name: /Pulled from GitHub \(/ }),
    ).toBeInTheDocument();
    fireEvent.click(await screen.findByRole("menuitem", { name: /Start/ }));
    await waitFor(() => expect(draftFile("new-app", "README.md")).toBeUndefined());
  });

  it("offers Pull or Push mine on top when both changed", async () => {
    const { panel: p } = await linkedApp();
    fireEvent.click(within(p).getByRole("button", { name: "Push changes to GitHub" }));
    expect(await statusText()).toHaveTextContent("Up to date");
    modelWritesDraftFile("new-app", "App.tsx", "export default () => 1;\n");
    editOnGitHub("octo/new-app", { "NOTES.md": "theirs\n" });
    fireEvent.click(within(p).getByRole("button", { name: "Refresh" }));
    expect(await statusText()).toHaveTextContent(/Both changed/);
    expect(within(p).getByRole("button", { name: /Pull from GitHub/ })).toBeInTheDocument();
    fireEvent.click(within(p).getByRole("button", { name: /Push mine on top/ }));
    expect(await statusText()).toHaveTextContent("Up to date");
    expect(fakeGitHub().pushes.at(-1)?.onTop).toBe(true);
    // GitHub's commit stays in the history.
    const repo = fakeGitHub().repos.get("octo/new-app");
    expect(repo?.history.length).toBe(4);
  });

  it("stops a push that looks like it holds a key, until Push anyway", async () => {
    const { panel: p } = await linkedApp();
    modelWritesDraftFile(
      "new-app",
      "lib/config.ts",
      "// settings\nexport const KEY = 'sk-proj-abcdefghijklmnopqrstu';\n",
    );
    fireEvent.click(within(p).getByRole("button", { name: "Refresh" }));
    await within(p).findByText("lib/config.ts");
    fireEvent.click(within(p).getByRole("button", { name: "Push changes to GitHub" }));
    const warning = await within(p).findByRole("alert", { name: "Possible keys" });
    expect(warning).toHaveTextContent("lib/config.ts, line 2");
    expect(fakeGitHub().pushes).toHaveLength(0);
    fireEvent.click(within(warning).getByRole("button", { name: "Push anyway" }));
    expect(await statusText()).toHaveTextContent("Up to date");
    expect(fakeGitHub().pushes).toHaveLength(1);
  });

  it("links an existing repository and says when it holds another app", async () => {
    const { panel: p } = await openPanel(() => {
      fakeGitHub().accounts = [fakeAccount("octo")];
      addFakeRepo("octo/old-tool", {
        "oxide-app.json": JSON.stringify({ id: "old-tool", name: "Old tool" }),
        "App.tsx": "export default () => null;\n",
      });
    });
    fireEvent.click(await within(p).findByRole("tab", { name: "Link an existing one" }));
    fireEvent.click(await within(p).findByRole("button", { name: /octo\/old-tool/ }));
    expect(await within(p).findByText(/already holds 2 files/)).toHaveTextContent(
      "another app (“old-tool”)",
    );
    expect(within(p).queryByRole("button", { name: /Pull its files/ })).toBeNull();
    fireEvent.click(within(p).getByRole("button", { name: /Replace them with this app/ }));
    expect(await statusText()).toHaveTextContent("Up to date");
    expect(fakeGitHub().pushes.at(-1)?.message).toBe("Replace with New app");
    // Unlink leaves the repository on GitHub.
    fireEvent.click(within(p).getByRole("button", { name: "Unlink" }));
    fireEvent.click(within(p).getByRole("button", { name: "Click again to unlink" }));
    expect(
      await within(p).findByRole("tab", { name: "Create a new repository" }),
    ).toBeInTheDocument();
    expect(fakeGitHub().repos.has("octo/old-tool")).toBe(true);
    expect(fakeGitHub().links.has("new-app")).toBe(false);
  });

  it("imports an app from GitHub after the preview, linked to its repository", async () => {
    const { location } = renderApp("/apps");
    addFakeRepo("acme/csv-charts", {
      "oxide-app.json": JSON.stringify({
        id: "csv-charts",
        name: "CSV Charts",
        capabilities: ["text"],
      }),
      "App.tsx": "export default () => null;\n",
    });

    fireEvent.keyDown(await screen.findByRole("button", { name: /^Import/ }), { key: "Enter" });
    fireEvent.click(await screen.findByRole("menuitem", { name: /Import from GitHub/ }));
    const ask = await screen.findByRole("dialog", { name: "Import from GitHub" });
    fireEvent.change(within(ask).getByLabelText("Repository"), { target: { value: "acme/nope" } });
    fireEvent.click(within(ask).getByRole("button", { name: "Read" }));
    expect(await within(ask).findByRole("alert")).toHaveTextContent("can't find acme/nope");
    fireEvent.change(within(ask).getByLabelText("Repository"), {
      target: { value: "https://github.com/acme/csv-charts" },
    });
    fireEvent.click(within(ask).getByRole("button", { name: "Read" }));
    const dialog = await screen.findByRole("dialog", { name: "Import app" });
    expect(dialog).toHaveTextContent("CSV Charts");
    expect(dialog).toHaveTextContent("use your AI models");
    fireEvent.click(within(dialog).getByRole("button", { name: "Install" }));
    await waitFor(() => expect(location.pathname).toBe("/apps/csv-charts"));
    expect(fakeGitHub().links.get("csv-charts")?.link.owner).toBe("acme");
  });

  it("says built-in apps must be cloned first", async () => {
    renderApp("/apps/ai-meta-tag-generator");
    const toolbar = await screen.findByRole("toolbar", { name: "App actions" });
    fireEvent.click(within(toolbar).getByRole("button", { name: "GitHub" }));
    expect(await screen.findByText(/Clone the app first/)).toBeInTheDocument();
    expect(screen.queryByRole("complementary", { name: "GitHub" })).toBeNull();
  });

  it("shows a whole-file diff with context around the changes", () => {
    const before = Array.from({ length: 20 }, (_, i) => `line ${i + 1}`).join("\n");
    const after = before.replace("line 10", "line ten");
    const rows = fileDiffRows(before, after);
    expect(rows.filter((r) => r.kind === "remove").map((r) => r.text)).toEqual(["line 10"]);
    expect(rows.filter((r) => r.kind === "add").map((r) => r.text)).toEqual(["line ten"]);
    expect(rows[0]?.kind).toBe("hunk");
    expect(rows.filter((r) => r.kind === "same")).toHaveLength(6);
    expect(fileDiffRows(null, "a\nb")).toEqual([
      { kind: "add", text: "a" },
      { kind: "add", text: "b" },
    ]);
  });
});
