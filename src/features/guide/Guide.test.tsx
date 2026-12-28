import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { Markdown } from "@/components/markdown/Markdown";
import { fakeCommands } from "@/test/fakeBackend";
import { renderApp } from "@/test/renderApp";
import { render } from "@testing-library/react";

const title = (name: string) => screen.findByRole("heading", { level: 1, name });

describe("the User guide", () => {
  it("opens from Help, and from Ctrl+K", async () => {
    const { location } = renderApp("/new");
    fireEvent.keyDown(await screen.findByRole("button", { name: "Profile and settings" }), {
      key: "Enter",
    });
    fireEvent.keyDown(await screen.findByRole("menuitem", { name: "Help" }), { key: "ArrowRight" });
    fireEvent.click(await screen.findByRole("menuitem", { name: "User guide" }));
    expect(await title("Quick start")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("link", { name: "New chat" }));
    await waitFor(() => expect(location.pathname).toBe("/new"));
    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    const search = await screen.findByRole("textbox", { name: "Search chats" });
    fireEvent.change(search, { target: { value: "help" } });
    fireEvent.click(await screen.findByRole("button", { name: "User guide" }));
    expect(await title("Quick start")).toBeInTheDocument();
  });

  it("goes from topic to topic, and shows Quick start for one that doesn't exist", async () => {
    const { location } = renderApp("/guide/nonsense");
    await title("Quick start");
    const topics = screen.getByRole("navigation", { name: "Topics" });
    expect(within(topics).getByRole("link", { name: "Quick start" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    fireEvent.click(within(topics).getByRole("link", { name: "Models" }));
    await title("Models");
    fireEvent.click(screen.getByRole("link", { name: "Next: Permissions" }));
    await title("Permissions");
    fireEvent.click(screen.getByRole("link", { name: "Previous: Models" }));
    await title("Models");
    expect(location.pathname).toBe("/guide/models");
  });

  it("opens the part of Settings a button names, and comes back to the topic", async () => {
    const { location } = renderApp("/guide/quick-start");
    await title("Quick start");
    fireEvent.click(screen.getAllByRole("button", { name: "Settings → Models" })[0]!);
    await screen.findByRole("dialog", { name: "Settings" });
    expect(location.pathname).toBe("/settings/models/providers");
    fireEvent.click(screen.getByRole("button", { name: "Close settings" }));
    await waitFor(() => expect(location.pathname).toBe("/guide/quick-start"));
    await title("Quick start");
  });

  it("searches, and opens a hit at its heading", async () => {
    const scrolled = vi.spyOn(Element.prototype, "scrollIntoView");
    renderApp("/guide");
    await title("Quick start");
    const search = screen.getByRole("searchbox", { name: "Search the guide" });
    fireEvent.change(search, { target: { value: "auto" } });
    const results = screen.getByRole("list", { name: "Matching places in the guide" });
    fireEvent.click(within(results).getByRole("link", { name: /^Permissions › Auto and Manual/ }));
    await title("Permissions");
    expect(scrolled.mock.contexts.at(-1)).toBe(
      screen.getByRole("heading", { level: 2, name: "Auto and Manual" }),
    );
    scrolled.mockRestore();

    fireEvent.change(search, { target: { value: "xyzzy" } });
    expect(screen.getByText("Nothing in the guide matches “xyzzy”.")).toBeInTheDocument();
    fireEvent.keyDown(search, { key: "Escape" });
    expect(screen.getByRole("navigation", { name: "Topics" })).toBeInTheDocument();
  });

  it("opens from the “?” of a page in Settings", async () => {
    const { location } = renderApp("/settings/memory");
    fireEvent.click(
      await screen.findByRole("button", { name: "Read about this in the User guide" }),
    );
    await title("Chats");
    expect(location.pathname).toBe("/guide/chats");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("keeps app: links out of everything else that shows Markdown", () => {
    render(<Markdown text="[Settings](app:/settings/models)" />);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(screen.getByText("Settings").getAttribute("href") ?? "").toBe("");
  });
});

describe("New chat without a model", () => {
  const line = "Connect a model to start.";

  it("says so, and stops when there is one", async () => {
    let lists: Awaited<ReturnType<typeof fakeCommands.listModels>> | undefined;
    const real = fakeCommands.listModels;
    const spy = vi.spyOn(fakeCommands, "listModels").mockImplementation(async (r) => {
      lists = await real(r);
      return { status: "ok", data: [] };
    });
    const { location } = renderApp("/new");
    expect(await screen.findByText(line)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Quick start" }));
    await title("Quick start");
    fireEvent.click(screen.getByRole("link", { name: "New chat" }));
    fireEvent.click(await screen.findByRole("button", { name: "Open Settings" }));
    expect(location.pathname).toBe("/settings/models/providers");

    // The user started LM Studio in another window and comes back.
    spy.mockImplementation(async () => lists!);
    act(() => void window.dispatchEvent(new Event("focus")));
    await waitFor(() => expect(screen.queryByText(line)).not.toBeInTheDocument());
    spy.mockRestore();
  });

  it("isn't there with a model", async () => {
    renderApp("/new");
    await screen.findByRole("button", { name: /^Model: / });
    await act(async () => {});
    expect(screen.queryByText(line)).not.toBeInTheDocument();
  });

  it("says when the list couldn't be loaded", async () => {
    const spy = vi.spyOn(fakeCommands, "listModels").mockResolvedValue({
      status: "error",
      error: { kind: "internal", message: "database is locked" },
    } as never);
    renderApp("/new");
    expect(
      await screen.findByText(
        /couldn’t load the list of models: database is locked/,
        {},
        { timeout: 10_000 },
      ),
    ).toBeInTheDocument();
    spy.mockRestore();
  });
});
