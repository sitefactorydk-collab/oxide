import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { fakeMcpState } from "@/test/fakeMcp";
import { askApproval, emitStream, fakeState, heldReplyId } from "@/test/fakeBackend";
import { renderApp } from "@/test/renderApp";

/** Phase 49: what a chat may use, how much it asks, and what it allowed. */

async function openMenu() {
  const trigger = await screen.findByRole("button", { name: /^Permission mode:/ });
  fireEvent.keyDown(trigger, { key: "Enter" });
  return screen.findByRole("menu");
}

async function openCapability(menu: HTMLElement, name: RegExp) {
  const item = within(menu).getByRole("menuitem", { name });
  fireEvent.keyDown(item, { key: "ArrowRight" });
  return (await screen.findAllByRole("menu")).at(-1) as HTMLElement;
}

describe("Allowed in this chat", () => {
  it("lists the chat's grants and removes one", async () => {
    renderApp("/chat/c2", {
      ui: { rightPanelOpen: true },
      backend: { setup: (st) => st.grants.set("c2", ["sppb/sppb_save", "sppb/*"]) },
    });
    const region = await screen.findByRole("region", { name: "Allowed in this chat" });
    const list = await within(region).findByRole("list", { name: "Allowed in this chat" });
    expect(list).toHaveTextContent("sppb_save · sppb");
    expect(list).toHaveTextContent("All sppb tools");
    fireEvent.click(within(list).getByRole("button", { name: "Remove All sppb tools" }));
    await waitFor(() => expect(fakeState().grants.get("c2")).toEqual(["sppb/sppb_save"]));
    // c2 is in a project: its grants are on the project's page.
    expect(region).toHaveTextContent(/allowed for the project/);
  });

  it("says how to add one when there is none", async () => {
    renderApp("/chat/c2", { ui: { rightPanelOpen: true } });
    const region = await screen.findByRole("region", { name: "Allowed in this chat" });
    expect(await within(region).findByText(/Allow for this chat/)).toBeInTheDocument();
  });
});

describe("A project's Permissions", () => {
  it("sets what the project's chats may use and lists its grants", async () => {
    renderApp("/project/p1", {
      backend: { setup: (st) => st.projectGrants.set("p1", new Map([["sppb/*", "allowed"]])) },
    });
    const row = await screen.findByRole("region", { name: "Permissions" });
    expect(await within(row).findByText("1 allowed")).toBeInTheDocument();
    fireEvent.click(within(row).getByRole("button", { name: "Edit permissions" }));
    const shell = await screen.findByRole("combobox", { name: "Shell commands in this project" });
    expect(shell).toHaveValue("");
    expect(within(shell).getByRole("option", { name: "Full" })).toBeInTheDocument();
    fireEvent.change(shell, { target: { value: "full" } });
    await waitFor(() =>
      expect(fakeState().projectCapabilities.get("p1")?.get("shell")).toBe("full"),
    );
    // Plain capabilities are On or Off.
    const web = screen.getByRole("combobox", { name: "Web search & fetch in this project" });
    expect(within(web).queryByRole("option", { name: "Full" })).not.toBeInTheDocument();

    const list = await screen.findByRole("list", { name: "Allowed in this project" });
    expect(list).toHaveTextContent("All sppb tools");
    fireEvent.click(within(list).getByRole("button", { name: "Remove All sppb tools" }));
    await waitFor(() => expect(fakeState().projectGrants.get("p1")?.size).toBe(0));
    // The row on the page says what is set now.
    await waitFor(() => expect(row).toHaveTextContent("Shell commands: Full"));
    expect(row).not.toHaveTextContent("allowed");
  });
});

describe("The chat's permissions menu", () => {
  it("shows each capability's level and source, and sets the chat's own", async () => {
    renderApp("/chat/c2", {
      backend: { setup: (st) => st.projectCapabilities.set("p1", new Map([["shell", "full"]])) },
    });
    await screen.findByText(/warm neutral palette/);
    const menu = await openMenu();
    await within(menu).findByRole("menuitem", { name: "Shell commands: Full" });
    expect(within(menu).getByRole("menuitem", { name: "Shell commands: Full" })).toHaveTextContent(
      "from project",
    );
    expect(within(menu).getByRole("menuitem", { name: "Python: Off" })).toHaveTextContent(
      "default",
    );
    const sub = await openCapability(menu, /^Shell commands:/);
    fireEvent.click(within(sub).getByRole("menuitemradio", { name: /^Off/ }));
    await waitFor(() =>
      expect(fakeMcpState().chatTools.get("c2")?.capabilities).toEqual([
        { capability: "shell", level: "off" },
      ]),
    );
  });

  it("keeps a new chat's choice as a draft and saves it with the chat", async () => {
    renderApp("/");
    const menu = await openMenu();
    const sub = await openCapability(menu, /^Python:/);
    expect(within(sub).getByRole("menuitemradio", { name: /^Default \(Off\)/ })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    fireEvent.click(within(sub).getByRole("menuitemradio", { name: /^Limited/ }));
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    const box = await screen.findByRole("textbox", { name: "Message" });
    fireEvent.change(box, { target: { value: "Crop the screenshot" } });
    fireEvent.keyDown(box, { key: "Enter" });
    await waitFor(() => {
      const c = fakeState().conversations.find((x) => x.title.startsWith("Crop"));
      expect(c && fakeMcpState().chatTools.get(c.id)?.capabilities).toEqual([
        { capability: "python", level: "limited" },
      ]);
    });
  });
});

describe("A request card", () => {
  it("asks to turn the shell on, and the menu shows it once it's on", async () => {
    renderApp("/chat/c2", { backend: { replies: "hold" } });
    await screen.findByText(/warm neutral palette/);
    const box = screen.getByRole("textbox", { name: "Message" });
    fireEvent.change(box, { target: { value: "Run node --check src\\main.js" } });
    fireEvent.keyDown(box, { key: "Enter" });
    await screen.findByLabelText("Reply in progress");
    const rid = heldReplyId("c2");
    const input = '{"capability":"shell","reason":"to run node --check"}';
    act(() => {
      emitStream("c2", { type: "toolUse", id: "r1", name: "request_capability" });
      emitStream("c2", {
        type: "toolCall",
        id: "r1",
        name: "request_capability",
        server: null,
        tool: "request_capability",
        title: "Ask to turn something on",
        inputJson: input,
      });
      askApproval({
        conversationId: "c2",
        messageId: rid,
        toolUseId: "r1",
        server: null,
        tool: "request_capability",
        title: "Ask to turn something on",
        description: "",
        inputJson: input,
        readOnly: true,
        destructive: false,
        skill: null,
        capability: {
          capability: "shell",
          reason: "to run node --check",
          level: "limited",
          inProject: true,
        },
        requestedAt: Date.now(),
      });
    });
    const card = await screen.findByRole("group", { name: "Turn on Shell commands" });
    expect(card).toHaveTextContent("to run node --check");
    expect(
      within(card).getByRole("button", { name: "Turn on for this project" }),
    ).toBeInTheDocument();
    fireEvent.click(within(card).getByRole("button", { name: "Turn on for this chat" }));
    await waitFor(() =>
      expect(fakeState().answers).toEqual([
        { conversationId: "c2", toolUseId: "r1", decision: "allowChat" },
      ]),
    );
    // The backend saves the level, then the tool's result arrives.
    const t = fakeMcpState().chatTools.get("c2");
    fakeMcpState().chatTools.set("c2", {
      disabledServers: t?.disabledServers ?? [],
      disabledTools: t?.disabledTools ?? [],
      disabledBuiltins: t?.disabledBuiltins ?? [],
      capabilities: [{ capability: "shell", level: "limited" }],
    });
    act(() =>
      emitStream("c2", {
        type: "toolResult",
        id: "r1",
        content: [{ type: "text", text: "The user turned on shell commands (limited)." }],
        isError: false,
        durationMs: 0,
      }),
    );
    await waitFor(async () => {
      const menu = await openMenu();
      expect(
        within(menu).getByRole("menuitem", { name: "Shell commands: Limited" }),
      ).toBeInTheDocument();
    });
  });
});

describe("Settings → Permissions", () => {
  it("sets the defaults for new chats, without Full", async () => {
    renderApp("/settings/permissions");
    const mode = await screen.findByRole("radiogroup", { name: "New chats start in" });
    expect(within(mode).getByRole("radio", { name: /^Auto/ })).toBeChecked();
    fireEvent.click(within(mode).getByRole("radio", { name: /^Manual/ }));
    await waitFor(() => expect(fakeState().settings.tools.defaultMode).toBe("manual"));
    const chrome = screen.getByRole("radiogroup", { name: "Chrome for new chats" });
    fireEvent.click(within(chrome).getByRole("radio", { name: "On" }));
    await waitFor(() => expect(fakeState().settings.capabilities.chrome).toBe("on"));
    const shell = screen.getByRole("radiogroup", { name: "Shell commands for new chats" });
    expect(within(shell).queryByRole("radio", { name: "Full" })).not.toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "Allowed everywhere" })).not.toBeInTheDocument();
  });
});

describe("Plugins → a connector", () => {
  it("can run without asking in every chat", async () => {
    renderApp("/plugins");
    fireEvent.click(await screen.findByRole("button", { name: "Show docs" }));
    const panel = await screen.findByRole("complementary", { name: "docs details" });
    const trust = await within(panel).findByRole("switch", { name: "docs runs without asking" });
    fireEvent.click(trust);
    await waitFor(() => expect(fakeState().settings.tools.trustedConnectors).toEqual(["docs"]));
  });
});
