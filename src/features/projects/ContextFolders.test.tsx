import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { FolderScan, KnowledgeFile } from "@/bindings";
import { fakeCommands, fakeState, resetFakeBackend, type FakeSeed } from "@/test/fakeBackend";
import { renderApp } from "@/test/renderApp";
import { fileTree, filesIn } from "./folderTree";
import { useContextAdd } from "./useContextAdd";

// Phase 54b, part 2: whole folders in a project's Context.

// Whole apps are loaded here; the Windows machine needs longer than Vitest's 5 s.
vi.setConfig({ testTimeout: 15_000 });

const file = (id: string, name: string, more: Partial<KnowledgeFile> = {}): KnowledgeFile => ({
  id,
  projectId: "p1",
  name,
  kind: "text",
  mediaType: "text/plain",
  chars: 4000,
  tokens: 1000,
  pages: null,
  note: null,
  about: "",
  always: false,
  createdAt: 1,
  ...more,
});

const seeded: FakeSeed = {
  setup: (s) => {
    for (const f of [
      file("k1", "Garden/README.md"),
      file("k2", "Garden/docs/plan.md"),
      file("k3", "Garden/docs/beds/north.md"),
      file("k4", "loose.md"),
      file("k5", "Meeting 24/12", { kind: "note" }),
    ]) {
      s.knowledge.push({ file: f, text: f.name });
    }
  },
};

const PATH = "C:\\Work\\Garden";
const scan = (files: string[], more: Partial<FolderScan> = {}): FolderScan => ({
  path: PATH,
  name: "Garden",
  files: files.map((path) => ({ path, size: 4000 })),
  leftOut: [],
  ...more,
});

async function openContext() {
  const row = await screen.findByRole("region", { name: "Context" });
  fireEvent.click(within(row).getByRole("button", { name: /^Context/ }));
  const dialog = await screen.findByRole("dialog", { name: "Context" });
  await within(dialog).findByRole("meter", { name: "Knowledge budget used" });
  return dialog;
}

const names = (dialog: HTMLElement) =>
  within(dialog)
    .getAllByRole("row")
    .slice(1)
    .map((r) => within(r).getAllByRole("cell")[0]?.textContent);
const click = (dialog: HTMLElement, name: string) =>
  fireEvent.click(within(dialog).getByRole("button", { name }));

/** Add → Upload folder, with `PATH` picked. */
async function upload(folder: FolderScan, seed: FakeSeed = {}) {
  const pick = vi
    .spyOn(fakeCommands, "pickPaths")
    .mockResolvedValue({ status: "ok", data: [PATH] } as never);
  renderApp("/project/p1", { backend: seed });
  const row = await screen.findByRole("region", { name: "Context" });
  fakeState().folderScans.set(PATH, folder);
  fireEvent.keyDown(within(row).getByRole("button", { name: "Add context" }), { key: "Enter" });
  fireEvent.click(await screen.findByRole("menuitem", { name: "Upload folder" }));
  const dialog = await screen.findByRole("dialog", { name: "Upload a folder" });
  pick.mockRestore();
  return dialog;
}

const stored = () => fakeState().knowledge.map((k) => k.file.name);

describe("folders in the Context window", () => {
  it("list their files in place, and fold again", async () => {
    renderApp("/project/p1", { backend: seeded });
    const dialog = await openContext();
    // A note's title is no path.
    expect(names(dialog)).toEqual(["Garden", "loose.md", "Meeting 24/12"]);
    expect(within(dialog).getByRole("row", { name: /Garden/ })).toHaveTextContent(
      "Garden12.0 kB3 files · ~3k tokens",
    );
    const garden = within(dialog).getByRole("button", { name: "Garden" });
    expect(garden).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(garden);
    expect(garden).toHaveAttribute("aria-expanded", "true");
    expect(names(dialog)).toEqual(["Garden", "docs", "README.md", "loose.md", "Meeting 24/12"]);
    click(dialog, "docs");
    click(dialog, "beds");
    expect(names(dialog)).toEqual([
      "Garden",
      "docs",
      "beds",
      "north.md",
      "plan.md",
      "README.md",
      "loose.md",
      "Meeting 24/12",
    ]);
    // Folded and opened again, the folders in it are as they were.
    click(dialog, "Garden");
    expect(names(dialog)).toHaveLength(3);
    click(dialog, "Garden");
    expect(names(dialog)).toHaveLength(8);
    fireEvent.keyDown(document.activeElement ?? dialog, { key: "Escape" });
    await waitFor(() => expect(dialog).not.toBeInTheDocument());
  });

  it("are searched whole, and say where a file is", async () => {
    renderApp("/project/p1", { backend: seeded });
    const dialog = await openContext();
    click(dialog, "Search context");
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Search context" }), {
      target: { value: "north" },
    });
    expect(names(dialog)).toEqual(["Garden/docs/beds/north.md"]);
  });

  it("are selected with their files, in part too, and removed after asking", async () => {
    renderApp("/project/p1", { backend: seeded });
    const dialog = await openContext();
    click(dialog, "Select");
    fireEvent.click(within(dialog).getByRole("checkbox", { name: "Select Garden" }));
    expect(within(dialog).getByRole("status")).toHaveTextContent("3 selected");
    // Unticked inside: the folder is taken in part.
    fireEvent.click(within(dialog).getByRole("checkbox", { name: "Select Garden" }));
    click(dialog, "Done");
    click(dialog, "Garden");
    click(dialog, "Select");
    fireEvent.click(within(dialog).getByRole("checkbox", { name: "Select docs" }));
    const garden = within(dialog).getByRole("checkbox", { name: "Select Garden" });
    expect((garden as HTMLInputElement).indeterminate).toBe(true);
    expect(garden).not.toBeChecked();
    click(dialog, "Done");

    // Without selecting: its own button asks with the number.
    click(dialog, "Remove Garden");
    const ask = await screen.findByRole("dialog", {
      name: "Remove “Garden” and the 3 files in it?",
    });
    expect(ask).toHaveTextContent("Nothing changes on your disk.");
    fireEvent.click(within(ask).getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(stored()).toEqual(["loose.md", "Meeting 24/12"]));
    await waitFor(() => expect(names(dialog)).toEqual(["loose.md", "Meeting 24/12"]));
  });

  it("are gone with their last file", async () => {
    renderApp("/project/p1", { backend: seeded });
    const dialog = await openContext();
    click(dialog, "Garden");
    click(dialog, "docs");
    click(dialog, "beds");
    click(dialog, "Remove north.md");
    await waitFor(() =>
      expect(names(dialog)).toEqual([
        "Garden",
        "docs",
        "plan.md",
        "README.md",
        "loose.md",
        "Meeting 24/12",
      ]),
    );
  });
});

describe("uploading a folder", () => {
  it("shows what is in it first, and adds what is ticked", async () => {
    const dialog = await upload(
      scan(["docs/beds.md", "docs/plan.md", "README.md", "seeds.pdf"], {
        leftOut: [
          { reason: "folders", count: 4, examples: [".git", "node_modules", "target"] },
          { reason: "keys", count: 1, examples: ["server.pem"] },
        ],
      }),
    );
    const status = await within(dialog).findByRole("status");
    expect(status).toHaveTextContent("4 files · about 3k tokens · 1 PDF not counted");
    expect(dialog).toHaveTextContent(
      "Left out: 4 folders with tool files or hidden (.git, node_modules, target, …), 1 file that may hold keys (server.pem).",
    );
    expect(stored()).toEqual([]);

    click(dialog, "Open Garden/docs");
    fireEvent.click(within(dialog).getByRole("checkbox", { name: "Garden/docs/beds.md" }));
    const docs = within(dialog).getByRole("checkbox", { name: "Garden/docs, 2 files" });
    expect((docs as HTMLInputElement).indeterminate).toBe(true);
    fireEvent.click(within(dialog).getByRole("checkbox", { name: "Garden/seeds.pdf" }));
    expect(status).toHaveTextContent("2 files · about 2k tokens");
    click(dialog, "Upload");
    await waitFor(() => expect(dialog).not.toBeInTheDocument());
    expect(stored()).toEqual(["Garden/docs/plan.md", "Garden/README.md"]);
    expect(await screen.findByText("Added 2 files")).toBeInTheDocument();
  });

  it("again replaces what changed and makes no doubles; one bad file doesn't stop the rest", async () => {
    const dialog = await upload(scan(["a.md", "b.md", "c.md", "new.md"]), {
      setup: (s) => {
        const text = (n: string, size: number) => `Contents of Garden/${n}, ${size} bytes.`;
        s.knowledge.push(
          { file: file("k1", "Garden/a.md"), text: text("a.md", 4000) },
          { file: file("k2", "Garden/b.md"), text: text("b.md", 1) },
        );
        s.brokenFolderFiles.add("c.md");
      },
    });
    await waitFor(() =>
      expect(dialog).toHaveTextContent("2 files here already, updated if changed"),
    );
    click(dialog, "Upload");
    expect(
      await screen.findByText("Added 1 file · Updated 1 file · 1 file unchanged"),
    ).toBeInTheDocument();
    expect(screen.getByText("c.md couldn't be read")).toBeInTheDocument();
    expect(stored().sort()).toEqual(["Garden/a.md", "Garden/b.md", "Garden/new.md"]);
  });

  it("says when it is more than a project holds", async () => {
    const dialog = await upload(scan(Array.from({ length: 501 }, (_, i) => `f${i}.md`)));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("Untick at least 1.");
    expect(within(dialog).getByRole("button", { name: "Upload" })).toBeDisabled();
    fireEvent.click(within(dialog).getByRole("checkbox", { name: "Garden/f7.md" }));
    expect(within(dialog).queryByRole("alert")).toBeNull();
    expect(within(dialog).getByRole("button", { name: "Upload" })).toBeEnabled();
  });

  it("says when there is nothing to add, or no folder", async () => {
    const dialog = await upload(
      scan([], { leftOut: [{ reason: "noText", count: 1, examples: ["a.png"] }] }),
    );
    expect(
      await within(dialog).findByText("“Garden” has no text, code or PDF files to add."),
    ).toBeInTheDocument();
    expect(dialog).toHaveTextContent("Left out: 1 file without text (a.png).");
  });
});

describe("dropping", () => {
  it("adds files at once and shows each folder first, one after another", async () => {
    resetFakeBackend();
    fakeState().folderScans.set(PATH, scan(["a.md"]));
    fakeState().folderScans.set("C:\\Work\\Other", {
      ...scan(["b.md"]),
      path: "C:\\Work\\Other",
      name: "Other",
    });
    const Host = () => {
      const add = useContextAdd("p1", false);
      return (
        <>
          <button onClick={() => add.addPaths(["C:\\x\\notes.md", PATH, "C:\\Work\\Other"])}>
            Drop
          </button>
          {add.parts}
        </>
      );
    };
    render(
      <QueryClientProvider client={new QueryClient()}>
        <Host />
      </QueryClientProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Drop" }));
    expect(await screen.findByRole("checkbox", { name: "Garden/a.md" })).toBeChecked();
    await waitFor(() => expect(stored()).toEqual(["notes.md"]));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(await screen.findByRole("checkbox", { name: "Other/b.md" })).toBeChecked();
    await waitFor(() => expect(screen.getByRole("button", { name: "Upload" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "Upload" }));
    await waitFor(() => expect(stored()).toEqual(["notes.md", "Other/b.md"]));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });
});

describe("the file tree", () => {
  it("puts paths into folders", () => {
    const top = fileTree(["b/x.md", "a.md", "b/c/y.md", "B2/z.md"], (p) => p);
    expect(top.folders.map((f) => f.path)).toEqual(["b", "B2"]);
    expect(top.files.map((f) => f.name)).toEqual(["a.md"]);
    expect(filesIn(top)).toEqual(["b/c/y.md", "b/x.md", "B2/z.md", "a.md"]);
    expect(top.folders[0]?.folders[0]?.path).toBe("b/c");
  });
});
