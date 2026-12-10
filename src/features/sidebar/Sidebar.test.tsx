import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { Conversation, Project } from "@/bindings";
import { DEFAULT_RECENTS_FILTER, useUi } from "@/stores/ui";
import { fakeState } from "@/test/fakeBackend";
import { renderApp } from "@/test/renderApp";
import { groupByDate, movedOrder, pinnedItems, recentChats } from "./lists";

const openMenu = (button: HTMLElement) => fireEvent.keyDown(button, { key: "Enter" });
const pinned = () => screen.getByRole("region", { name: "Pinned" });
const recents = () => screen.getByRole("region", { name: "Recents" });
const project = (id: string) => fakeState().projects.find((p) => p.id === id);
const chat = (id: string) => fakeState().conversations.find((c) => c.id === id);

/** Pins the Oxide project after the two pinned chats of the seed. */
const oxidePinned = {
  setup: (s: { projects: Project[] }) => {
    const p = s.projects.find((x) => x.id === "p1");
    if (p) p.pinOrder = 2;
  },
};

describe("pinned projects and chats", () => {
  it("pins a project from its card; its chats leave Recents", async () => {
    renderApp("/projects");
    expect(
      await within(recents()).findByRole("link", { name: "When to sow broad beans" }),
    ).toBeInTheDocument();

    fireEvent.click(await screen.findByRole("button", { name: "Pin project, Garden planner" }));
    expect(
      await within(pinned()).findByRole("link", { name: "Garden planner" }),
    ).toBeInTheDocument();
    expect(project("p2")?.pinOrder).toBe(2);
    expect(screen.getByRole("button", { name: "Unpin project, Garden planner" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await waitFor(() =>
      expect(
        within(recents()).queryByRole("link", { name: "When to sow broad beans" }),
      ).not.toBeInTheDocument(),
    );

    // Unpinning brings its chats back to Recents.
    fireEvent.click(screen.getByRole("button", { name: "Unpin project, Garden planner" }));
    expect(
      await within(recents()).findByRole("link", { name: "When to sow broad beans" }),
    ).toBeInTheDocument();
    expect(project("p2")?.pinOrder).toBeNull();
  });

  it("expands a pinned project in place; its name opens the project", async () => {
    const { location } = renderApp("/new", { backend: oxidePinned });
    await screen.findByRole("region", { name: "Pinned" });
    fireEvent.click(await within(pinned()).findByRole("button", { name: "Show chats in Oxide" }));
    expect(location.pathname).toBe("/new");
    const chats = await screen.findByRole("list", { name: "Chats in Oxide" });
    expect(
      within(chats).getByRole("link", { name: "Design tokens for light and dark" }),
    ).toBeInTheDocument();
    expect(useUi.getState().expandedProjects).toEqual(["p1"]);
    fireEvent.click(within(chats).getByRole("link", { name: "View all" }));
    await waitFor(() => expect(location.pathname).toBe("/project/p1"));

    fireEvent.click(within(pinned()).getByRole("button", { name: "Hide chats in Oxide" }));
    expect(screen.queryByRole("list", { name: "Chats in Oxide" })).not.toBeInTheDocument();
    fireEvent.click(within(pinned()).getByRole("link", { name: "Oxide" }));
    expect(await screen.findByRole("list", { name: "Chats in Oxide" })).toBeInTheDocument();
  });

  it("reorders pinned rows with the keyboard after Reorder", async () => {
    renderApp("/new", { backend: oxidePinned });
    await screen.findByRole("region", { name: "Pinned" });
    openMenu(await within(pinned()).findByRole("button", { name: "More options for Oxide" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Reorder" }));
    const row = await within(pinned()).findByRole("group", { name: /^Moving Oxide/ });
    fireEvent.keyDown(row, { key: "ArrowUp" });
    await waitFor(() => expect(project("p1")?.pinOrder).toBe(1));
    fireEvent.keyDown(within(pinned()).getByRole("group", { name: /^Moving Oxide/ }), {
      key: "ArrowUp",
    });
    await waitFor(() => expect(project("p1")?.pinOrder).toBe(0));
    expect(chat("c1")?.pinOrder).toBe(1);
    expect(chat("c2")?.pinOrder).toBe(2);
    fireEvent.keyDown(within(pinned()).getByRole("group", { name: /^Moving Oxide/ }), {
      key: "Enter",
    });
    expect(within(pinned()).queryByRole("group", { name: /^Moving/ })).not.toBeInTheDocument();
    const links = within(pinned()).getAllByRole("link");
    expect(links[0]).toHaveTextContent("Oxide");
  });

  it("edits, archives and unpins a pinned project from its menu", async () => {
    renderApp("/new", { backend: oxidePinned });
    await screen.findByRole("region", { name: "Pinned" });
    openMenu(await within(pinned()).findByRole("button", { name: "More options for Oxide" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Edit details" }));
    const dialog = await screen.findByRole("dialog", { name: "Edit details" });
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Name" }), {
      target: { value: "Oxide app" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(await within(pinned()).findByRole("link", { name: "Oxide app" })).toBeInTheDocument();
    expect(project("p1")?.name).toBe("Oxide app");

    // Archived projects leave Pinned, and come back when unarchived (Undo).
    openMenu(within(pinned()).getByRole("button", { name: "More options for Oxide app" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Archive" }));
    await waitFor(() =>
      expect(within(pinned()).queryByRole("link", { name: "Oxide app" })).not.toBeInTheDocument(),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
    expect(await within(pinned()).findByRole("link", { name: "Oxide app" })).toBeInTheDocument();

    openMenu(within(pinned()).getByRole("button", { name: "More options for Oxide app" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Unpin" }));
    await waitFor(() =>
      expect(within(pinned()).queryByRole("link", { name: "Oxide app" })).not.toBeInTheDocument(),
    );
  });

  it("pins and unpins a project from the title bar", async () => {
    renderApp("/project/p2");
    fireEvent.click(await screen.findByRole("button", { name: "Pin project" }));
    expect(
      await within(pinned()).findByRole("link", { name: "Garden planner" }),
    ).toBeInTheDocument();
    fireEvent.click(await screen.findByRole("button", { name: "Unpin project" }));
    await waitFor(() =>
      expect(
        within(pinned()).queryByRole("link", { name: "Garden planner" }),
      ).not.toBeInTheDocument(),
    );
  });

  it("pins a chat with P in its menu, and collapses Pinned", async () => {
    renderApp("/new");
    openMenu(await within(recents()).findByRole("button", { name: /More options for SQLite/ }));
    fireEvent.keyDown(await screen.findByRole("menu"), { key: "p" });
    expect(
      await within(pinned()).findByRole("link", { name: "SQLite FTS5 vs tantivy" }),
    ).toBeInTheDocument();
    expect(chat("c5")?.pinOrder).toBe(2);

    fireEvent.click(within(pinned()).getByRole("button", { name: /^Pinned/ }));
    expect(useUi.getState().pinnedOpen).toBe(false);
    expect(within(pinned()).queryByRole("link")).not.toBeInTheDocument();
    expect(localStorage.getItem("oxide-ui")).toContain('"pinnedOpen":false');
  });
});

describe("Recents", () => {
  it("filters by status and last activity, and View all opens the Recents page", async () => {
    const { location } = renderApp("/new", {
      backend: {
        setup: (s) => {
          const c = s.conversations.find((x) => x.id === "c4");
          if (c) c.archived = true;
        },
      },
    });
    expect(
      await within(recents()).findByRole("link", { name: "SQLite FTS5 vs tantivy" }),
    ).toBeInTheDocument();
    expect(
      within(recents()).queryByRole("link", { name: "Explain Rust lifetimes simply" }),
    ).not.toBeInTheDocument();

    act(() => useUi.getState().setRecentsFilter({ status: "archived" }));
    expect(
      await within(recents()).findByRole("link", { name: "Explain Rust lifetimes simply" }),
    ).toBeInTheDocument();
    expect(
      within(recents()).queryByRole("link", { name: "SQLite FTS5 vs tantivy" }),
    ).not.toBeInTheDocument();

    act(() => useUi.getState().setRecentsFilter({ status: "all", lastActivity: "1d" }));
    expect(
      await within(recents()).findByRole("link", { name: "When to sow broad beans" }),
    ).toBeInTheDocument();
    expect(
      within(recents()).queryByRole("link", { name: "SQLite FTS5 vs tantivy" }),
    ).not.toBeInTheDocument();

    fireEvent.click(within(recents()).getByRole("link", { name: "View all" }));
    await waitFor(() => expect(location.pathname).toBe("/chats"));
    expect(await screen.findByRole("heading", { name: "Recents" })).toBeInTheDocument();
  });

  it("offers the filter choices in a menu", async () => {
    renderApp("/new");
    openMenu(await within(recents()).findByRole("button", { name: "Filter recents" }));
    const menu = await screen.findByRole("menu");
    for (const name of [/^Status/, /^Last activity/, /^Group by/, /^Sort by/]) {
      expect(within(menu).getByRole("menuitem", { name })).toBeInTheDocument();
    }
  });
});

describe("the Recents page", () => {
  it("shows Active and Archived tabs, searches, and archives selected chats", async () => {
    renderApp("/chats", {
      backend: {
        setup: (s) => {
          const c = s.conversations.find((x) => x.id === "c4");
          if (c) c.archived = true;
        },
      },
    });
    const list = () => screen.getByRole("list", { name: "Chats" });
    expect(await screen.findByRole("tab", { name: "Active" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    // Project chats are listed too.
    expect(
      await within(list()).findByRole("link", { name: /Tauri custom title bar/ }),
    ).toBeInTheDocument();
    expect(within(list()).queryByRole("link", { name: /Rust lifetimes/ })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("tab", { name: "Archived" }));
    expect(await within(list()).findByRole("link", { name: /Rust lifetimes/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", { name: "Active" }));

    fireEvent.click(screen.getByRole("button", { name: "Search recents" }));
    fireEvent.change(screen.getByRole("searchbox", { name: "Search recents" }), {
      target: { value: "beans" },
    });
    await waitFor(() => {
      expect(within(list()).queryByRole("link", { name: /SQLite/ })).not.toBeInTheDocument();
      expect(within(list()).getByRole("link", { name: /broad beans/ })).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole("button", { name: "Close search" }));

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
    renderApp("/chats");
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

describe("sidebar lists", () => {
  const now = new Date(2026, 11, 10, 18, 0).getTime();
  const HOUR = 60 * 60 * 1000;
  const c = (id: string, extra: Partial<Conversation> = {}): Conversation => ({
    id,
    title: id,
    projectId: null,
    model: "m",
    pinOrder: null,
    archived: false,
    createdAt: now - 100 * HOUR,
    updatedAt: now - HOUR,
    ...extra,
  });
  const p = (id: string, extra: Partial<Project> = {}): Project => ({
    id,
    name: id,
    description: "",
    instructions: "",
    archived: false,
    pinOrder: null,
    createdAt: 0,
    updatedAt: 0,
    ...extra,
  });

  it("orders pinned rows and moves one", () => {
    const items = pinnedItems(
      [p("a", { pinOrder: 2 }), p("b", { pinOrder: 0, archived: true }), p("c")],
      [c("x", { pinOrder: 1 }), c("y", { pinOrder: 3 })],
    );
    expect(items.map((i) => i.key)).toEqual(["chat:x", "project:a", "chat:y"]);
    expect(movedOrder(items, "chat:y", 0)).toEqual([
      { kind: "chat", id: "y" },
      { kind: "chat", id: "x" },
      { kind: "project", id: "a" },
    ]);
    expect(movedOrder(items, "chat:x", -1)).toBeNull();
  });

  it("leaves pinned chats and chats of pinned projects out of Recents", () => {
    const projects = [p("pinned", { pinOrder: 0 }), p("other")];
    const chats = [
      c("in-pinned", { projectId: "pinned" }),
      c("in-other", { projectId: "other", updatedAt: now - 2 * HOUR }),
      c("pinned-chat", { pinOrder: 1 }),
      c("old", { updatedAt: now - 50 * HOUR }),
      c("archived", { archived: true }),
    ];
    const ids = (f: Partial<typeof DEFAULT_RECENTS_FILTER>) =>
      recentChats(chats, projects, { ...DEFAULT_RECENTS_FILTER, ...f }, now).map((x) => x.id);
    expect(ids({})).toEqual(["in-other", "old"]);
    expect(ids({ lastActivity: "1d" })).toEqual(["in-other"]);
    expect(ids({ status: "archived" })).toEqual(["archived"]);
    expect(ids({ status: "all", sortBy: "name" })).toEqual(["archived", "in-other", "old"]);
  });

  it("groups chats by date", () => {
    const groups = groupByDate(
      [
        c("today", { updatedAt: now - HOUR }),
        c("yesterday", { updatedAt: now - 24 * HOUR }),
        c("week", { updatedAt: now - 4 * 24 * HOUR }),
        c("old", { updatedAt: now - 90 * 24 * HOUR }),
      ],
      now,
    );
    expect(groups.map((g) => [g.label, g.chats.map((x) => x.id)])).toEqual([
      ["Today", ["today"]],
      ["Yesterday", ["yesterday"]],
      ["Previous 7 days", ["week"]],
      ["Older", ["old"]],
    ]);
  });
});
