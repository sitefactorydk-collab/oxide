import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { fakeState } from "@/test/fakeBackend";
import { setPickedPaths } from "@/test/fakeExtensions";
import { renderApp } from "@/test/renderApp";

// Phase 33: folders linked to a project reach every chat in it.

/** Opens the Context window (its table lists the linked folders) from its row on the page. */
async function openContext() {
  const row = await screen.findByRole("region", { name: "Context" });
  fireEvent.click(within(row).getByRole("button", { name: /^Context/ }));
  return screen.findByRole("dialog", { name: "Context" });
}

async function linkFolder(inside: HTMLElement) {
  fireEvent.keyDown(within(inside).getByRole("button", { name: "Add context" }), { key: "Enter" });
  fireEvent.click(await screen.findByRole("menuitem", { name: "Link local folder" }));
}

function chatPanelFolders() {
  const panel = screen.getByRole("complementary", { name: "Chat details" });
  return within(panel).getByRole("region", { name: "Folders" });
}

describe("project folders", () => {
  it("are linked, opened and unlinked on the project page", async () => {
    renderApp("/project/p1");
    const card = await openContext();
    expect(await within(card).findByText(/Drop files here/)).toBeInTheDocument();

    setPickedPaths("folder", ["C:\\Sites\\joomla6"]);
    await linkFolder(card);
    const list = await within(card).findByRole("table", { name: "Context" });
    const linked = within(list).getByRole("row", { name: /joomla6/ });
    expect(linked).toHaveTextContent("On this computer");
    expect(linked).toHaveAttribute("title", "C:\\Sites\\joomla6");
    expect(
      fakeState()
        .projectFolders.get("p1")
        ?.map((f) => f.path),
    ).toEqual(["C:\\Sites\\joomla6"]);

    fireEvent.click(within(list).getByRole("button", { name: "Open joomla6" }));
    await waitFor(() => expect(fakeState().opened).toContain("C:\\Sites\\joomla6"));

    // A relative path is refused with the backend's message.
    setPickedPaths("folder", ["relative/path"]);
    await linkFolder(card);
    expect(await screen.findByText(/isn't a full path/)).toBeInTheDocument();

    fireEvent.click(within(list).getByRole("button", { name: "Unlink joomla6" }));
    await waitFor(() => expect(fakeState().projectFolders.get("p1")).toEqual([]));
    expect(await within(card).findByText(/Drop files here/)).toBeInTheDocument();
  });

  it("show as fixed chips in the project's new-chat composer and go with the new chat", async () => {
    const { location } = renderApp("/project/p1", {
      backend: { projectFolders: { p1: ["C:\\Sites\\joomla6"] } },
    });
    const chips = await screen.findByRole("list", { name: "Shared folders" });
    expect(chips).toHaveTextContent("joomla6");
    expect(within(chips).getByLabelText("From the project")).toBeInTheDocument();
    expect(
      within(chips).queryByRole("button", { name: "Stop sharing joomla6" }),
    ).not.toBeInTheDocument();

    const box = screen.getByRole("textbox", { name: "Message" });
    fireEvent.change(box, { target: { value: "Set up a Joomla 6 test site here" } });
    fireEvent.keyDown(box, { key: "Enter" });
    await waitFor(() => expect(location.pathname).toMatch(/^\/chat\//));
    const id = location.pathname.split("/").pop() ?? "";
    // Not granted to the chat itself: it has it through the project.
    expect(fakeState().workspaces.get(id)?.folders ?? []).toEqual([]);
    const after = await screen.findByRole("list", { name: "Shared folders" });
    expect(after).toHaveTextContent("joomla6");
  });

  it("reach an older chat in the project beside its own folders, without a remove button", async () => {
    renderApp("/chat/c2", {
      ui: { rightPanelOpen: true },
      backend: { projectFolders: { p1: ["C:\\Sites\\joomla6"] } },
    });
    const folders = await waitFor(() => chatPanelFolders());
    let list = await within(folders).findByRole("list", { name: "Shared folders" });
    expect(list).toHaveTextContent("From the project · C:\\Sites\\joomla6");
    expect(
      within(list).queryByRole("button", { name: "Stop sharing joomla6" }),
    ).not.toBeInTheDocument();

    setPickedPaths("folder", ["C:\\Work"]);
    fireEvent.click(within(folders).getByRole("button", { name: "Add folder" }));
    await waitFor(() => expect(list).toHaveTextContent("Work"));
    list = within(folders).getByRole("list", { name: "Shared folders" });
    const names = within(list)
      .getAllByRole("listitem")
      .map((li) => li.textContent ?? "");
    expect(names[0]).toMatch(/^joomla6/);
    expect(names[1]).toMatch(/^Work/);
    // The chat's own folder can still be removed; the project's stays.
    fireEvent.click(within(list).getByRole("button", { name: "Stop sharing Work" }));
    await waitFor(() => expect(list).not.toHaveTextContent("Work"));
    expect(list).toHaveTextContent("joomla6");
  });

  it("leave the project's chats when unlinked", async () => {
    renderApp("/chat/c1", {
      ui: { rightPanelOpen: true },
      backend: { projectFolders: { p1: ["C:\\Sites\\joomla6"] } },
    });
    const folders = await waitFor(() => chatPanelFolders());
    expect(await within(folders).findByText("joomla6")).toBeInTheDocument();

    // To the project page through the breadcrumb, unlink, and back to the chat.
    const crumbs = screen.getByRole("navigation", { name: "Breadcrumb" });
    fireEvent.click(within(crumbs).getByRole("link", { name: "Oxide" }));
    const card = await openContext();
    fireEvent.click(await within(card).findByRole("button", { name: "Unlink joomla6" }));
    expect(await within(card).findByText(/Drop files here/)).toBeInTheDocument();
    fireEvent.click(within(card).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(card).not.toBeInTheDocument());
    // The chat's link (the sidebar and the project's list both have one).
    const [toChat] = screen.getAllByRole("link", { name: /Tauri custom title bar on Windows/ });
    if (!toChat) throw new Error("no link to the chat");
    fireEvent.click(toChat);

    await waitFor(() => expect(chatPanelFolders()).toHaveTextContent("Share a folder"));
  });
});
