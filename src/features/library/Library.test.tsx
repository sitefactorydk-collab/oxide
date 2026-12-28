import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { ArtifactSummary, Conversation, ScheduledTask } from "@/bindings";
import { useUi } from "@/stores/ui";
import { fakeState, saveArtifact } from "@/test/fakeBackend";
import { fakeScheduleState, seedTask } from "@/test/fakeSchedule";
import { renderApp } from "@/test/renderApp";
import { dayLabel, groupByDay, listTasks, mergeRecents, timeInDay } from "./lists";
import { TEMPLATES } from "./templates";

const openMenu = (button: HTMLElement) => fireEvent.keyDown(button, { key: "Enter" });
const chat = (id: string) => fakeState().conversations.find((c) => c.id === id);
const choose = async (button: string, choice: string) => {
  openMenu(screen.getByRole("button", { name: button }));
  fireEvent.click(await screen.findByRole("menuitemradio", { name: choice }));
};
const searchBox = () => screen.getByRole("searchbox", { name: "Search the library" });
const search = (value: string) => fireEvent.change(searchBox(), { target: { value } });
const main = () => within(screen.getByRole("main"));

/** Two artifacts in c2, one in c4. */
function seedArtifacts() {
  saveArtifact({
    conversationId: "c2",
    key: "old",
    kind: "code",
    language: "css",
    title: "tokens.css",
    content: ":root {}",
  });
  saveArtifact({
    conversationId: "c2",
    key: "plan",
    kind: "markdown",
    title: "Launch plan",
    content: "# Ship it\n[a link](https://example.com)",
  });
  saveArtifact({
    conversationId: "c4",
    key: "logo",
    kind: "svg",
    title: "Logo sketch",
    content: "<svg xmlns='http://www.w3.org/2000/svg'/>",
  });
}

// Each test loads the whole app, which takes longer on a busy PC.
vi.setConfig({ testTimeout: 15_000 });

describe("the library", () => {
  it("has four tabs in one place, and the old addresses lead to them", async () => {
    const { location, unmount } = renderApp("/library");
    const tabs = await screen.findByRole("navigation", { name: "Your library" });
    expect(within(tabs).getByRole("link", { name: "Recents" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    for (const [name, path] of [
      ["Artifacts", "/library/artifacts"],
      ["Chats", "/library/chats"],
      ["Scheduled", "/library/scheduled"],
    ] as const) {
      fireEvent.click(within(tabs).getByRole("link", { name }));
      await waitFor(() => expect(location.pathname).toBe(path));
      // The sidebar's row stays marked on every tab.
      const row = within(screen.getByRole("complementary", { name: "Sidebar" }));
      expect(row.getByRole("link", { name: "Your library" })).toHaveAttribute(
        "aria-current",
        "page",
      );
    }
    unmount();
    for (const [old, now] of [
      ["/artifacts", "/library/artifacts"],
      ["/chats", "/library/chats"],
      ["/scheduled", "/library/scheduled"],
      ["/library/nothing", "/library"],
    ] as const) {
      const r = renderApp(old);
      await waitFor(() => expect(r.location.pathname).toBe(now));
      r.unmount();
    }
  });

  it("goes to the search field with Ctrl+F, and keeps the text from tab to tab", async () => {
    renderApp("/library/chats");
    await screen.findByRole("list", { name: "Chats" });
    act(() => void fireEvent.keyDown(window, { key: "f", ctrlKey: true }));
    expect(searchBox()).toHaveFocus();
    search("beans");
    fireEvent.click(screen.getByRole("link", { name: "Recents" }));
    expect(searchBox()).toHaveValue("beans");
    await waitFor(() => expect(main().queryByRole("link", { name: /SQLite/ })).toBeNull());
    expect(main().getByRole("link", { name: /broad beans/ })).toBeInTheDocument();
    fireEvent.keyDown(searchBox(), { key: "Escape" });
    expect(await main().findByRole("link", { name: /SQLite/ })).toBeInTheDocument();
  });
});

describe("the Recents tab", () => {
  it("lists chats and artifacts by day; an artifact opens in its chat", async () => {
    const { location, client } = renderApp("/library", {
      backend: {
        setup: (s) => {
          const c = s.conversations.find((x) => x.id === "c4");
          if (c) c.archived = true;
        },
      },
    });
    await main().findByRole("link", { name: /SQLite/ });
    act(seedArtifacts);
    await act(() => client.invalidateQueries({ queryKey: ["artifacts"] }));
    const plan = await main().findByRole("button", { name: /^Launch plan/ });
    expect(plan).toHaveTextContent("Document · just now");
    expect(plan.closest("section")).toHaveAccessibleName("Today");
    // A chat's artifact is archived with it.
    expect(main().queryByRole("button", { name: /^Logo sketch/ })).toBeNull();
    await choose("Status: Active", "Archived");
    expect(await main().findByRole("button", { name: /^Logo sketch/ })).toBeInTheDocument();
    expect(main().queryByRole("button", { name: /^Launch plan/ })).toBeNull();
    await choose("Status: Archived", "All");

    fireEvent.click(await main().findByRole("button", { name: /^Launch plan/ }));
    await waitFor(() => expect(location.pathname).toBe("/chat/c2"));
    expect(await screen.findByRole("complementary", { name: /artifact/i })).toHaveTextContent(
      "Ship it",
    );
  });

  it("starts a chat, a project, a task or an artifact from New", async () => {
    const { location } = renderApp("/library");
    const open = async (item: string) => {
      openMenu(await screen.findByRole("button", { name: "New" }));
      fireEvent.click(await screen.findByRole("menuitem", { name: item }));
    };
    await open("Project");
    const project = await screen.findByRole("dialog", { name: "New project" });
    fireEvent.click(within(project).getByRole("button", { name: "Cancel" }));
    await open("Scheduled task");
    const task = await screen.findByRole("dialog", { name: "New scheduled task" });
    fireEvent.click(within(task).getByRole("button", { name: "Cancel" }));
    await open("Diagram");
    await waitFor(() => expect(location.pathname).toBe("/new"));
    expect(screen.getByRole("textbox", { name: "Message" })).toHaveValue(
      "Draw a diagram as a Mermaid artifact that shows ",
    );
  });
});

describe("the Chats tab", () => {
  it("filters by status and type, searches, and archives selected chats", async () => {
    renderApp("/library/chats", {
      backend: {
        setup: (s) => {
          const c = s.conversations.find((x) => x.id === "c4");
          if (c) c.archived = true;
        },
      },
    });
    const list = () => screen.getByRole("list", { name: "Chats" });
    expect(await screen.findByRole("button", { name: "Status: Active" })).toBeInTheDocument();
    // Project chats are listed too.
    expect(
      await within(list()).findByRole("link", { name: /Tauri custom title bar/ }),
    ).toBeInTheDocument();
    expect(within(list()).queryByRole("link", { name: /Rust lifetimes/ })).not.toBeInTheDocument();

    await choose("Status: Active", "Archived");
    expect(await within(list()).findByRole("link", { name: /Rust lifetimes/ })).toBeInTheDocument();
    await choose("Status: Archived", "Active");

    await choose("Type: All chats", "Without a project");
    await waitFor(() =>
      expect(within(list()).queryByRole("link", { name: /Tauri/ })).not.toBeInTheDocument(),
    );
    expect(within(list()).getByRole("link", { name: /SQLite/ })).toBeInTheDocument();
    await choose("Type: Without a project", "All chats");

    search("beans");
    await waitFor(() => {
      expect(within(list()).queryByRole("link", { name: /SQLite/ })).not.toBeInTheDocument();
      expect(within(list()).getByRole("link", { name: /broad beans/ })).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole("button", { name: "Clear search" }));

    fireEvent.click(await screen.findByRole("button", { name: "Select" }));
    fireEvent.click(await screen.findByRole("checkbox", { name: "Select SQLite FTS5 vs tantivy" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Select When to sow broad beans" }));
    expect(screen.getByText("2 selected")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Archive" }));
    await waitFor(() => expect(chat("c5")?.archived).toBe(true));
    expect(chat("c3")?.archived).toBe(true);
    expect(chat("c1")?.archived).toBe(false);
    expect(await screen.findByRole("button", { name: "Select" })).toBeInTheDocument();
    await waitFor(() =>
      expect(within(list()).queryByRole("link", { name: /SQLite/ })).not.toBeInTheDocument(),
    );
  });

  it("starts selecting from a row's menu and leaves with Exit selection", async () => {
    renderApp("/library/chats");
    const list = await screen.findByRole("list", { name: "Chats" });
    openMenu(
      await within(list).findByRole("button", { name: "More options for SQLite FTS5 vs tantivy" }),
    );
    fireEvent.click(await screen.findByRole("menuitem", { name: "Select" }));
    expect(
      await screen.findByRole("checkbox", { name: "Select SQLite FTS5 vs tantivy" }),
    ).toBeChecked();
    fireEvent.click(screen.getByRole("button", { name: "Select all" }));
    expect(screen.getByText(`${fakeState().conversations.length} selected`)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Exit selection" }));
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
  });
});

describe("the Artifacts tab", () => {
  it("starts a request from a tile, and hides the tiles while searching", async () => {
    const { location } = renderApp("/library/artifacts");
    expect(await screen.findByText(/^No artifacts yet/)).toBeInTheDocument();
    search("zzz");
    expect(await screen.findByText("No artifacts match.")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Make something" })).toBeNull();
    search("");
    const make = await screen.findByRole("region", { name: "Make something" });
    openMenu(within(make).getByRole("button", { name: "More to make" }));
    expect(await screen.findByRole("menuitem", { name: "Game" })).toBeInTheDocument();
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
    fireEvent.click(within(make).getByRole("button", { name: "Slides" }));
    await waitFor(() => expect(location.pathname).toBe("/new"));
    expect((screen.getByRole("textbox", { name: "Message" }) as HTMLTextAreaElement).value).toMatch(
      /^Make a slide deck/,
    );
  });

  it("offers a look through the connected tools when one runs", async () => {
    renderApp("/library/artifacts");
    fireEvent.click(await screen.findByRole("button", { name: "What needs me today?" }));
    expect(
      (screen.getByRole("textbox", { name: "Message" }) as HTMLTextAreaElement).value,
    ).toContain("Only read, don't change anything.");
  });

  it("switches between grid and list, sorts, and remembers both", async () => {
    const { client } = renderApp("/library/artifacts");
    await screen.findByText(/^No artifacts yet/);
    act(seedArtifacts);
    await act(() => client.invalidateQueries({ queryKey: ["artifacts"] }));
    const names = () =>
      within(screen.getByRole("list", { name: "Artifacts" }))
        .getAllByRole("button", { name: /Updated/ })
        .map((b) => b.querySelector(".text-md")?.textContent);
    await waitFor(() => expect(names()).toEqual(["Logo sketch", "Launch plan", "tokens.css"]));
    await choose("Sort", "Name");
    await waitFor(() => expect(names()).toEqual(["Launch plan", "Logo sketch", "tokens.css"]));
    fireEvent.click(screen.getByRole("button", { name: "List" }));
    expect(screen.getByRole("button", { name: "List" })).toHaveAttribute("aria-pressed", "true");
    expect(names()).toEqual(["Launch plan", "Logo sketch", "tokens.css"]);
    expect(useUi.getState()).toMatchObject({ libraryView: "list", artifactsSort: "name" });
  });
});

describe("artifacts in the Chats tab", () => {
  it("shows a chat's newest artifact, how many more there are, and filters by them", async () => {
    const { client } = renderApp("/library/chats");
    await screen.findByRole("list", { name: "Chats" });
    act(seedArtifacts);
    await act(() => client.invalidateQueries({ queryKey: ["artifacts"] }));
    await waitFor(() => expect(screen.getByLabelText("2 artifacts")).toHaveTextContent("+1"));
    await choose("Type: All chats", "With artifacts");
    await waitFor(() =>
      expect(
        within(screen.getByRole("list", { name: "Chats" })).getAllByRole("listitem"),
      ).toHaveLength(2),
    );
  });
});

describe("the Scheduled tab", () => {
  it("starts a task from a template", async () => {
    const { location } = renderApp("/library/scheduled");
    fireEvent.click(await screen.findByRole("button", { name: "Templates" }));
    const all = await screen.findByRole("dialog", { name: "Task templates" });
    expect(within(all).getAllByRole("listitem")).toHaveLength(TEMPLATES.length);
    fireEvent.click(within(all).getByRole("button", { name: /^Week in review/ }));
    const dialog = await screen.findByRole("dialog", { name: "New scheduled task" });
    expect(within(dialog).getByLabelText("Name")).toHaveValue("Week in review");
    expect(within(dialog).getByLabelText("How often")).toHaveValue("weekly");
    expect(within(dialog).getByLabelText("Day of the week")).toHaveValue("5");
    fireEvent.click(within(dialog).getByRole("button", { name: "Create task" }));
    await waitFor(() => expect(location.pathname).toBe("/scheduled/task1"));
    expect(fakeScheduleState().tasks[0]?.schedule).toEqual({ kind: "cron", expr: "0 16 * * 5" });
  });

  it("searches and filters the tasks", async () => {
    renderApp("/library/scheduled");
    await screen.findByText("No scheduled tasks yet");
    act(() => {
      for (const name of ["Weather", "Backup"])
        seedTask({
          name,
          prompt: name === "Backup" ? "Check the disk." : "Look outside.",
          schedule: { kind: "cron", expr: "0 9 * * *" },
          model: "m",
        });
    });
    await screen.findByRole("link", { name: /^Weather/ });
    search("disk");
    await waitFor(() => expect(screen.queryByRole("link", { name: /^Weather/ })).toBeNull());
    expect(screen.getByRole("link", { name: /^Backup/ })).toBeInTheDocument();
    search("");
    openMenu(screen.getByRole("button", { name: "Filter and sort" }));
    fireEvent.click(await screen.findByRole("menuitemradio", { name: "Paused" }));
    expect(await screen.findByText("No tasks match.")).toBeInTheDocument();
  });
});

describe("library lists", () => {
  const now = new Date(2026, 11, 27, 20, 0).getTime();
  const HOUR = 60 * 60 * 1000;

  it("groups by day, also just after midnight", () => {
    const early = new Date(2026, 11, 27, 0, 30).getTime();
    expect(dayLabel(early - HOUR, early)).toBe("Yesterday");
    expect(dayLabel(early, early)).toBe("Today");
    const c = (id: string, updatedAt: number) => ({ id, updatedAt }) as Conversation;
    const a = { artifact: { id: "x", updatedAt: now - 2 * HOUR } } as ArtifactSummary;
    const groups = groupByDay(
      mergeRecents([c("a", now - HOUR), c("b", now - 26 * HOUR), c("c", now - 60 * HOUR)], [a]),
      now,
    );
    expect(groups.map((g) => g.items.map((i) => i.key))).toEqual([
      ["chat:a", "artifact:x"],
      ["chat:b"],
      ["chat:c"],
    ]);
    expect(groups.map((g) => g.label).slice(0, 2)).toEqual(["Today", "Yesterday"]);
    // In the computer's language, so only the day is checked.
    expect(groups[2]?.label).toMatch(/25/);
    expect(timeInDay(now - HOUR, now)).toBe("1 hour ago");
    expect(timeInDay(now - 26 * HOUR, now)).toMatch(/^(18|0?6)[:.]00/);
  });

  it("puts tasks with nothing planned last", () => {
    const t = (name: string, enabled: boolean, nextRunAt: number | null) =>
      ({ name, prompt: "", enabled, nextRunAt }) as ScheduledTask;
    const tasks = [t("a", false, null), t("b", true, 20), t("c", true, 10)];
    const names = (l: ScheduledTask[]) => l.map((x) => x.name);
    expect(names(listTasks(tasks, "", "all", "next"))).toEqual(["c", "b", "a"]);
    expect(names(listTasks(tasks, "", "all", "name"))).toEqual(["a", "b", "c"]);
    expect(names(listTasks(tasks, "", "on", "next"))).toEqual(["c", "b"]);
  });
});
