import { act, createEvent, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { KnowledgeFile } from "@/bindings";
import { fakeCommands, fakeState, type FakeSeed } from "@/test/fakeBackend";
import { fakeScheduleState } from "@/test/fakeSchedule";
import { renderApp } from "@/test/renderApp";
import { contextCounts, fileDetails, formatSize } from "./knowledge";

// Phase 54a: the project page's rows and their windows.

// Whole apps are loaded here; the Windows machine needs longer than Vitest's 5 s.
vi.setConfig({ testTimeout: 15_000 });

const row = (name: string) => screen.findByRole("region", { name });

const file = (id: string, name: string, more: Partial<KnowledgeFile> = {}): KnowledgeFile => ({
  id,
  projectId: "p1",
  name,
  kind: "text",
  mediaType: "text/plain",
  chars: 4200,
  tokens: 1050,
  pages: null,
  note: null,
  about: "",
  always: false,
  createdAt: 1,
  ...more,
});

const withContext: FakeSeed = {
  projectFolders: { p1: ["C:\\Sites\\joomla6"] },
  setup: (s) => {
    s.knowledge.push(
      { file: file("k1", "plan.md"), text: "The plan." },
      { file: file("k2", "report.pdf", { kind: "pdf", pages: 12 }), text: "The report." },
      { file: file("k3", "ideas"), text: "Ideas." },
    );
  },
};

async function openContext() {
  const r = await row("Context");
  fireEvent.click(within(r).getByRole("button", { name: /^Context/ }));
  const dialog = await screen.findByRole("dialog", { name: "Context" });
  await within(dialog).findByRole("meter", { name: "Knowledge budget used" });
  return dialog;
}

const names = (dialog: HTMLElement) =>
  within(dialog)
    .getAllByRole("row")
    .slice(1)
    .map((r) => r.getAttribute("title"));

describe("the rows of a project's page", () => {
  it("are quiet when nothing is set, and each has its action beside it", async () => {
    renderApp("/project/p1", {
      backend: {
        setup: (s) => {
          for (const p of s.projects) p.instructions = "";
        },
      },
    });
    const permissions = await row("Permissions");
    expect(await within(permissions).findByText("Default")).toBeInTheDocument();
    for (const [name, action] of [
      ["Instructions", "Add instructions"],
      ["Context", "Add context"],
      ["GitHub", "Connect to GitHub"],
      ["Scheduled", "Add scheduled task"],
      ["Permissions", "Edit permissions"],
    ] as const) {
      const buttons = within(await row(name)).getAllByRole("button");
      expect(buttons.map((b) => b.getAttribute("aria-label") ?? b.textContent)).toEqual([
        name === "Permissions"
          ? "PermissionsDefault"
          : name === "GitHub"
            ? "GitHubNot connected"
            : name,
        action,
      ]);
      // A button inside a button can't be reached with the keyboard.
      expect(buttons[0]).not.toContainElement(buttons[1] ?? null);
    }
  });

  it("say what is set, and again after a change", async () => {
    renderApp("/project/p1", { backend: withContext });
    const context = await row("Context");
    expect(await within(context).findByText("3 files · 1 linked folder")).toBeInTheDocument();
    expect(await row("Instructions")).toHaveTextContent(/Answer as a senior Rust/);

    const dialog = await openContext();
    fireEvent.click(within(dialog).getByRole("button", { name: "Remove ideas" }));
    await waitFor(() => expect(context).toHaveTextContent("2 files · 1 linked folder"));
    fireEvent.click(within(dialog).getByRole("button", { name: "Unlink joomla6" }));
    await waitFor(() => expect(context).toHaveTextContent(/2 filesAdd/));
  });

  it("shorten the permissions, and say them in full on hover", async () => {
    renderApp("/project/p1", {
      backend: { setup: (s) => s.projectCapabilities.set("p1", new Map([["web", "off"]])) },
    });
    const permissions = await row("Permissions");
    const one = await within(permissions).findByText("Web: Off");
    expect(one).toHaveAttribute("title", "Web search & fetch: Off");

    fireEvent.click(within(permissions).getByRole("button", { name: "Edit permissions" }));
    fireEvent.change(await screen.findByRole("combobox", { name: "Python in this project" }), {
      target: { value: "full" },
    });
    await waitFor(() => expect(permissions).toHaveTextContent("2 changed"));
    expect(within(permissions).getByText("2 changed", { exact: false })).toHaveAttribute(
      "title",
      "Web search & fetch: Off · Python: Full",
    );
  });

  it("say when something can't be loaded", async () => {
    const broken = vi.spyOn(fakeCommands, "projectKnowledge").mockResolvedValue({
      status: "error",
      error: { kind: "internal", message: "The database is locked." },
    } as never);
    try {
      renderApp("/project/p1");
      expect(
        await within(await row("Context")).findByText(/database is locked/, undefined, {
          timeout: 10_000,
        }),
      ).toBeInTheDocument();
    } finally {
      broken.mockRestore();
    }
  });
});

describe("the Context window", () => {
  it("lists folders first, then files with size and details", async () => {
    renderApp("/project/p1", { backend: withContext });
    const dialog = await openContext();
    expect(names(dialog)).toEqual(["C:\\Sites\\joomla6", "plan.md", "report.pdf", "ideas"]);
    expect(within(dialog).getByRole("row", { name: /report\.pdf/ })).toHaveTextContent(
      "report.pdf4.2 kBPDF · 12 pages · ~1.1k tokens",
    );
    expect(within(dialog).getByText(/Chats get every file in full/)).toBeInTheDocument();
  });

  it("marks files that go into every chat in full, also when the rest is only listed", async () => {
    renderApp("/project/p1", {
      backend: {
        ...withContext,
        setup: (st) => {
          withContext.setup?.(st);
          st.settings.projects.knowledgeBudget = 1500;
        },
      },
    });
    const dialog = await openContext();
    expect(dialog).toHaveTextContent("Chats get an index and open the files they need.");
    const pin = within(dialog).getByRole("button", { name: "Always include plan.md in full" });
    expect(pin).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(pin);
    await waitFor(() => expect(pin).toHaveAttribute("aria-pressed", "true"));
    expect(fakeState().knowledge[0]?.file.always).toBe(true);
    expect(dialog).toHaveTextContent("1 file always in full (1.1k tokens).");
    // Two no longer fit.
    fireEvent.click(within(dialog).getByRole("button", { name: "Always include ideas in full" }));
    await waitFor(() => expect(dialog).toHaveTextContent("too large to all go in full"));
    // Folders have no such mark: chats open their files themselves.
    expect(within(dialog).queryByRole("button", { name: /include joomla6/ })).toBeNull();
  });

  it("searches; Esc closes the field, then the window", async () => {
    renderApp("/project/p1", { backend: withContext });
    const dialog = await openContext();
    fireEvent.click(within(dialog).getByRole("button", { name: "Search context" }));
    const box = within(dialog).getByRole("textbox", { name: "Search context" });
    fireEvent.change(box, { target: { value: "PLAN" } });
    expect(names(dialog)).toEqual(["plan.md"]);
    fireEvent.change(box, { target: { value: "nowhere" } });
    expect(within(dialog).getByText("Nothing here is called “nowhere”.")).toBeInTheDocument();

    fireEvent.keyDown(box, { key: "Escape" });
    expect(within(dialog).queryByRole("textbox")).not.toBeInTheDocument();
    expect(names(dialog)).toHaveLength(4);
    fireEvent.keyDown(dialog, { key: "Escape" });
    await waitFor(() => expect(dialog).not.toBeInTheDocument());
  });

  it("removes several at once after asking; one failure doesn't stop the rest", async () => {
    renderApp("/project/p1", { backend: withContext });
    const dialog = await openContext();
    fireEvent.click(within(dialog).getByRole("button", { name: "Select" }));
    expect(within(dialog).getByRole("button", { name: "Remove selected" })).toBeDisabled();
    fireEvent.click(within(dialog).getByRole("checkbox", { name: "Select all" }));
    fireEvent.click(within(dialog).getByRole("checkbox", { name: "Select ideas" }));
    expect(within(dialog).getByText("3 selected")).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole("button", { name: "Remove selected" }));
    const ask = await screen.findByRole("dialog", { name: "Remove 2 files and unlink 1 folder?" });
    expect(ask).toHaveTextContent("Unlinking deletes nothing on your disk");
    expect(fakeState().knowledge).toHaveLength(3);

    const real = fakeCommands.deleteKnowledgeFile;
    const spy = vi.spyOn(fakeCommands, "deleteKnowledgeFile").mockImplementation((id) =>
      id === "k1"
        ? (Promise.resolve({
            status: "error",
            error: { kind: "internal", message: "plan.md is busy." },
          }) as never)
        : real(id),
    );
    try {
      fireEvent.click(within(ask).getByRole("button", { name: "Remove" }));
      expect(await screen.findByText("Removed 1 file · Unlinked 1 folder")).toBeInTheDocument();
      expect(screen.getByText("plan.md is busy.")).toBeInTheDocument();
    } finally {
      spy.mockRestore();
    }
    expect(fakeState().knowledge.map((k) => k.file.id)).toEqual(["k1", "k3"]);
    expect(fakeState().projectFolders.get("p1")).toEqual([]);
    await waitFor(() => expect(names(dialog)).toEqual(["plan.md", "ideas"]));
  });

  it("takes dropped files; the text box behind it doesn't get them", async () => {
    renderApp("/project/p1");
    const drop = (name: string) => {
      const event = createEvent.drop(document.body);
      Object.defineProperty(event, "dataTransfer", {
        value: { types: ["Files"], files: [new File(["hello"], name, { type: "text/plain" })] },
      });
      act(() => void fireEvent(document.body, event));
    };
    const dialog = await openContext();
    drop("dropped.txt");
    expect(await within(dialog).findByRole("button", { name: "dropped.txt" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Remove dropped\.txt/, hidden: true })).toBe(
      within(dialog).getByRole("button", { name: "Remove dropped.txt" }),
    );

    // With the window closed, a file goes to the text box again.
    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(dialog).not.toBeInTheDocument());
    drop("for-the-chat.txt");
    expect(await screen.findByText("for-the-chat.txt")).toBeInTheDocument();
    expect(fakeState().knowledge.map((k) => k.file.name)).toEqual(["dropped.txt"]);
  });
});

describe("windows opened from a menu", () => {
  it("put the cursor in their first field, and give the focus back", async () => {
    renderApp("/project/p1");
    const add = within(await row("Context")).getByRole("button", { name: "Add context" });
    fireEvent.keyDown(add, { key: "Enter" });
    fireEvent.click(await screen.findByRole("menuitem", { name: "Add text content" }));
    const title = await screen.findByRole("textbox", { name: "Title" });
    await waitFor(() => expect(title).toHaveFocus());
    fireEvent.keyDown(title, { key: "Escape" });
    await waitFor(() => expect(title).not.toBeInTheDocument());
    await waitFor(() => expect(add).toHaveFocus());

    fireEvent.keyDown(screen.getByRole("button", { name: "Project options" }), { key: "Enter" });
    fireEvent.click(await screen.findByRole("menuitem", { name: "Edit details" }));
    const name = await screen.findByRole("textbox", { name: "Name" });
    // The menu is gone by now, and the cursor is still there.
    await waitFor(() => expect(screen.queryByRole("menu")).not.toBeInTheDocument());
    await waitFor(() => expect(name).toHaveFocus());
  });
});

describe("the project's scheduled tasks", () => {
  it("start in the project, show in the row and can be paused in the window", async () => {
    const { location } = renderApp("/project/p1");
    const scheduled = await row("Scheduled");
    const create = async (name: string) => {
      const dialog = await screen.findByRole("dialog", { name: "New scheduled task" });
      expect(within(dialog).getByRole("combobox", { name: "Project" })).toHaveValue("p1");
      fireEvent.change(within(dialog).getByRole("textbox", { name: "Name" }), {
        target: { value: name },
      });
      fireEvent.change(within(dialog).getByRole("textbox", { name: "What should it do?" }), {
        target: { value: "Look at the news." },
      });
      const button = within(dialog).getByRole("button", { name: "Create task" });
      await waitFor(() => expect(button).toBeEnabled());
      fireEvent.click(button);
      await waitFor(() => expect(dialog).not.toBeInTheDocument());
    };

    // With nothing to list, the row itself starts a new task.
    await screen.findByText("Default"); // Everything the rows show is loaded.
    fireEvent.click(within(scheduled).getByRole("button", { name: /^Scheduled/ }));
    await create("Morning brief");
    expect(fakeScheduleState().saved[0]?.projectId).toBe("p1");
    await waitFor(() => expect(scheduled).toHaveTextContent(/\d\d:\d\d/));

    fireEvent.click(within(scheduled).getByRole("button", { name: "Add scheduled task" }));
    await create("Evening brief");
    await waitFor(() => expect(scheduled).toHaveTextContent("2 tasks"));

    fireEvent.click(within(scheduled).getByRole("button", { name: /^Scheduled/ }));
    const list = await screen.findByRole("dialog", { name: "Scheduled" });
    fireEvent.click(within(list).getByRole("switch", { name: "Pause Morning brief" }));
    expect(
      await within(list).findByRole("switch", { name: "Resume Morning brief" }),
    ).not.toBeChecked();
    fireEvent.click(within(list).getByRole("link", { name: /Morning brief/ }));
    await waitFor(() => expect(location.pathname).toMatch(/^\/scheduled\//));
  });

  it("don't count another project's tasks", async () => {
    renderApp("/project/p2");
    await act(async () => {
      await fakeCommands.createScheduledTask({
        name: "Elsewhere",
        prompt: "x",
        model: "anthropic/claude-sonnet-5-5",
        schedule: { kind: "cron", expr: "0 9 * * *" },
        projectId: "p1",
      });
    });
    const scheduled = await row("Scheduled");
    await screen.findByText("Default");
    expect(scheduled).toHaveTextContent(/^ScheduledAdd$/);
  });
});

describe("the line below the text box", () => {
  it.each(["/new", "/project/p1"])("has the model and the permission mode on %s", async (path) => {
    renderApp(path);
    const box = await screen.findByRole("textbox", { name: "Message" });
    const frame = box.parentElement as HTMLElement;
    expect(within(frame).getByRole("button", { name: "Send" })).toBeInTheDocument();
    expect(within(frame).queryByRole("button", { name: /^Model:/ })).not.toBeInTheDocument();
    const model = screen.getByRole("button", { name: /^Model:/ });
    const mode = screen.getByRole("button", { name: /^Permission mode:/ });
    expect(frame.parentElement).toContainElement(model);
    expect(frame.parentElement).toContainElement(mode);
  });
});

describe("context helpers", () => {
  it("count, size and describe", () => {
    expect(contextCounts(0, 0)).toBe("");
    expect(contextCounts(1, 0)).toBe("1 file");
    expect(contextCounts(12, 2)).toBe("12 files · 2 linked folders");
    expect(formatSize(12)).toBe("0.1 kB");
    expect(formatSize(128_240)).toBe("128.2 kB");
    expect(formatSize(1_900_000)).toBe("1.9 MB");
    expect(fileDetails({ kind: "note", pages: null, tokens: 40 })).toBe("Note · ~40 tokens");
    expect(fileDetails({ kind: "pdf", pages: 1, tokens: 1200 })).toBe(
      "PDF · 1 page · ~1.2k tokens",
    );
  });
});
