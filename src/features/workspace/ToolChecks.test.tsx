import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { ToolUsage } from "@/bindings";
import { emitStream, fakeState, heldReplyId, logToolUse, type FakeState } from "@/test/fakeBackend";
import { renderApp } from "@/test/renderApp";
import { statusText, toolNowLine, unitLabel, visibleRows } from "./toolCheckText";

const base = {
  conversationId: "c2",
  messageId: "m6",
  label: null,
  isError: false,
  auto: null,
  durationMs: null,
} satisfies Partial<ToolUsage>;

let n = 0;
function usage(server: string | null, tool: string, extra: Partial<ToolUsage> = {}): ToolUsage {
  n += 1;
  return {
    ...base,
    id: `u${n}`,
    toolUseId: `t${n}`,
    kind: server ? "connector" : tool === "run_python" ? "python" : "webFetch",
    server,
    tool,
    createdAt: n,
    ...extra,
  };
}

/** The Joomla test's chat: SP Page Builder and the Joomla MCP, then built-in tools. */
function joomlaChat(conversationId = "c2"): void {
  const at = (u: ToolUsage) => ({ ...u, conversationId });
  logToolUse(
    [
      usage("sppb", "sppb_save", { auto: "checked" }),
      usage("joomla", "get_article", { auto: "readOnly" }),
      usage("sppb", "sppb_save", { auto: "checked" }),
      usage(null, "web_fetch", { auto: "readOnly" }),
      usage("sppb", "sppb_delete", { auto: "checked" }),
      usage("joomla", "update_article", { auto: "checked" }),
      usage(null, "run_python", { auto: "checked" }),
    ].map(at),
  );
}

type Setup = (s: FakeState) => void;

async function openChat(setup: Setup, path = "/chat/c2", mode: "auto" | "manual" = "auto") {
  const id = path.split("/").pop() ?? "";
  renderApp(path, {
    ui: { rightPanelOpen: true },
    backend: {
      setup: (s) => {
        s.permissionModes.set(id, mode);
        setup(s);
      },
    },
  });
  return screen.findByRole("region", { name: "Tool Checks" });
}

async function gear(region: HTMLElement, name: string) {
  fireEvent.click(await within(region).findByRole("button", { name: `Tool checks for ${name}` }));
  return screen.findByRole("dialog", { name: `Tool checks for ${name}` });
}

describe("Tool Checks", () => {
  it("lists the tools a chat used, grouped by connector, with run counts and states", async () => {
    const region = await openChat(() => joomlaChat());
    await waitFor(() => expect(within(region).getAllByRole("group")).toHaveLength(3));
    const groups = within(region).getAllByRole("group");
    expect(groups.map((g) => g.getAttribute("aria-label"))).toEqual([
      "sppb",
      "joomla",
      "Built-in tools",
    ]);
    const sppb = within(groups[0]!).getAllByRole("listitem");
    expect(sppb[0]).toHaveTextContent("sppb_save");
    expect(within(sppb[0]!).getByLabelText("Ran 2 times")).toBeInTheDocument();
    expect(sppb[0]).toHaveTextContent("Checked");
    expect(within(groups[1]!).getAllByRole("listitem")[0]).toHaveTextContent("Runs freely");
    const builtins = within(groups[2]!).getAllByRole("listitem");
    expect(builtins.map((li) => li.textContent)).toEqual([
      expect.stringContaining("web fetch"),
      expect.stringContaining("Always checked"),
    ]);
    // Connectors have a gear for all their tools; built-in tools don't.
    expect(
      within(groups[0]!).getByRole("button", { name: "Tool checks for all sppb tools" }),
    ).toBeInTheDocument();
    expect(within(groups[2]!).getAllByRole("button", { name: /^Tool checks for/ })).toHaveLength(2);
    // The old section is gone.
    expect(screen.queryByRole("region", { name: "Allowed in this chat" })).not.toBeInTheDocument();
  });

  it("shows the first 8 tools with View all for the rest", async () => {
    const region = await openChat(() =>
      logToolUse(Array.from({ length: 11 }, (_, i) => usage("big", `tool_${i}`))),
    );
    await waitFor(() => expect(within(region).getAllByRole("listitem")).toHaveLength(8));
    fireEvent.click(within(region).getByRole("button", { name: "View all (11)" }));
    expect(within(region).getAllByRole("listitem")).toHaveLength(11);
  });

  it("allows a whole connector for the project from its header", async () => {
    const region = await openChat(() => joomlaChat());
    const menu = await gear(region, "all sppb tools");
    expect(within(menu).getAllByRole("radiogroup")).toHaveLength(3);
    fireEvent.click(
      within(
        within(menu).getByRole("radiogroup", { name: "All sppb tools: This project" }),
      ).getByRole("radio", { name: "Allowed" }),
    );
    await waitFor(() => expect(fakeState().projectGrants.get("p1")?.get("sppb/*")).toBe("allowed"));
    const sppb = within(region).getByRole("group", { name: "sppb" });
    await waitFor(() =>
      expect(within(sppb).getAllByRole("listitem")[0]).toHaveTextContent(
        "Allowed · all sppb tools, this project",
      ),
    );
    // Joomla is still checked.
    const joomla = within(region).getByRole("group", { name: "joomla" });
    expect(within(joomla).getAllByRole("listitem")[1]).toHaveTextContent("Checked");
    expect(
      within(menu).getByText(/all sppb tools are allowed for this project/),
    ).toBeInTheDocument();
  });

  it("sets one tool to Ask for this chat, overriding the connector", async () => {
    const region = await openChat((st) => {
      joomlaChat();
      st.projectGrants.set("p1", new Map([["sppb/*", "allowed"]]));
    });
    const menu = await gear(region, "sppb_delete");
    const chat = within(menu).getByRole("radiogroup", { name: "sppb_delete: This chat" });
    fireEvent.click(within(chat).getByRole("radio", { name: "Ask" }));
    await waitFor(() => expect(fakeState().chatAsk.get("c2")).toEqual(["sppb/sppb_delete"]));
    const sppb = within(region).getByRole("group", { name: "sppb" });
    await waitFor(() =>
      expect(within(sppb).getAllByRole("listitem")[1]).toHaveTextContent("Checked"),
    );
    await waitFor(() => expect(menu).toHaveTextContent(/“Ask” set for this chat overrides/));
    // Back to not set.
    fireEvent.click(within(chat).getByRole("radio", { name: "Not set" }));
    await waitFor(() => expect(fakeState().chatAsk.get("c2")).toEqual([]));
  });

  it("only explains a tool no grant can change", async () => {
    const region = await openChat(() => joomlaChat());
    const menu = await gear(region, "run python");
    expect(menu).toHaveTextContent(/Python runs as you on this computer/);
    expect(within(menu).queryByRole("radiogroup")).not.toBeInTheDocument();
  });

  it("keeps shell commands allowed on cards, with Ask again", async () => {
    const region = await openChat(
      (st) => {
        logToolUse([{ ...usage(null, "run_command"), kind: "shell" }]);
        st.grants.set("c2", ["builtin/run_command:git status"]);
      },
      "/chat/c2",
      "manual",
    );
    const menu = await gear(region, "run command");
    const list = await within(menu).findByRole("list", { name: "Allowed on cards in this chat" });
    expect(list).toHaveTextContent("Command: git status");
    fireEvent.click(
      within(list).getByRole("button", { name: "Ask again for Command: git status" }),
    );
    await waitFor(() => expect(fakeState().grants.get("c2")).toEqual([]));
  });

  it("hides This project for chats outside a project", async () => {
    const region = await openChat(() => joomlaChat("c4"), "/chat/c4");
    const menu = await gear(region, "sppb_save");
    expect(
      within(menu)
        .getAllByRole("radiogroup")
        .map((g) => g.getAttribute("aria-label")),
    ).toEqual(["sppb_save: This chat", "sppb_save: Everywhere"]);
  });

  it("updates while a reply runs", async () => {
    renderApp("/chat/c2", {
      ui: { rightPanelOpen: true },
      backend: { replies: "hold", setup: (st) => st.permissionModes.set("c2", "auto") },
    });
    await screen.findByText(/warm neutral palette/);
    const box = screen.getByRole("textbox", { name: "Message" });
    fireEvent.change(box, { target: { value: "Save the page" } });
    fireEvent.keyDown(box, { key: "Enter" });
    const region = await screen.findByRole("region", { name: "Tool Checks" });
    expect(region).toHaveTextContent("Tools this chat uses show here");
    const rid = heldReplyId("c2");
    act(() => {
      logToolUse([{ ...usage("sppb", "sppb_save", { auto: "checked" }), messageId: rid }]);
      emitStream("c2", {
        type: "toolResult",
        id: `t${n}`,
        content: [],
        isError: false,
        durationMs: 1,
      });
    });
    await waitFor(() => expect(region).toHaveTextContent("sppb_save"));
    expect(region).toHaveTextContent("Checked");
  });

  it("opens on a tool from its Auto mark in the transcript, with the menu open", async () => {
    renderApp("/chat/c2", {
      ui: { rightPanelOpen: false },
      backend: { replies: "hold", setup: (st) => st.permissionModes.set("c2", "auto") },
    });
    await screen.findByText(/warm neutral palette/);
    const box = screen.getByRole("textbox", { name: "Message" });
    fireEvent.change(box, { target: { value: "Update the article" } });
    fireEvent.keyDown(box, { key: "Enter" });
    const live = await screen.findByLabelText("Reply in progress");
    act(() => {
      emitStream("c2", { type: "toolUse", id: "j1", name: "joomla__update_article" });
      emitStream("c2", {
        type: "toolCall",
        id: "j1",
        name: "joomla__update_article",
        server: "joomla",
        tool: "update_article",
        title: null,
        inputJson: "{}",
      });
      emitStream("c2", { type: "toolAuto", id: "j1", mark: "checked" });
      emitStream("c2", { type: "toolRunning", id: "j1" });
      logToolUse([
        {
          ...usage("joomla", "update_article", { auto: "checked" }),
          toolUseId: "j1",
          messageId: heldReplyId("c2"),
        },
      ]);
    });
    const mark = await within(live).findByRole("button", { name: "Auto: checked" });
    fireEvent.click(mark);
    const menu = await screen.findByRole("dialog", { name: "Tool checks for update_article" });
    expect(
      within(menu).getByRole("radiogroup", { name: "update_article: This chat" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("complementary", { name: "Chat details" })).toBeInTheDocument();
  });
});

describe("All tools, from the header's gear", () => {
  it("allows every tool for the project, and a chat Ask takes it back", async () => {
    const region = await openChat(() => joomlaChat());
    const menu = await gear(region, "all tools");
    expect(
      within(menu)
        .getAllByRole("radiogroup")
        .map((g) => g.getAttribute("aria-label")),
    ).toEqual(["All tools: This chat", "All tools: This project"]);
    fireEvent.click(
      within(within(menu).getByRole("radiogroup", { name: "All tools: This project" })).getByRole(
        "radio",
        { name: "Allowed" },
      ),
    );
    await waitFor(() => expect(fakeState().projectGrants.get("p1")?.get("*")).toBe("allowed"));
    const sppb = within(region).getByRole("group", { name: "sppb" });
    await waitFor(() =>
      expect(within(sppb).getAllByRole("listitem")[0]).toHaveTextContent(
        "Allowed · all tools, this project",
      ),
    );
    expect(region).toHaveTextContent("All allowed · this project");
    // Python still always checked.
    const builtins = within(region).getByRole("group", { name: "Built-in tools" });
    expect(within(builtins).getAllByRole("listitem")[1]).toHaveTextContent("Always checked");
    // "Ask" for this chat overrides the project's All tools.
    fireEvent.click(
      within(within(menu).getByRole("radiogroup", { name: "All tools: This chat" })).getByRole(
        "radio",
        { name: "Ask" },
      ),
    );
    await waitFor(() => expect(fakeState().chatAsk.get("c2")).toEqual(["*"]));
    await waitFor(() =>
      expect(within(sppb).getAllByRole("listitem")[0]).toHaveTextContent("Checked"),
    );
    expect(menu).toHaveTextContent(/overrides the project’s All tools/);
  });

  it("offers only This chat outside a project, also before any tool ran", async () => {
    const region = await openChat(() => undefined, "/chat/c4");
    expect(region).toHaveTextContent("Tools this chat uses show here");
    const menu = await gear(region, "all tools");
    expect(
      within(menu)
        .getAllByRole("radiogroup")
        .map((g) => g.getAttribute("aria-label")),
    ).toEqual(["All tools: This chat"]);
    fireEvent.click(within(menu).getByRole("radio", { name: "Allowed" }));
    await waitFor(() => expect(fakeState().grants.get("c4")).toEqual(["*"]));
    await waitFor(() => expect(region).toHaveTextContent("All allowed · this chat"));
  });
});

describe("lists of grants", () => {
  it("Settings → Permissions lists what is allowed everywhere and removes it", async () => {
    renderApp("/settings/permissions", {
      backend: {
        setup: (st) => {
          st.everywhereGrants.set("builtin/web_fetch", "allowed");
          st.everywhereGrants.set("sppb/*", "allowed");
        },
      },
    });
    const list = await screen.findByRole("list", { name: "Allowed everywhere" });
    expect(list).toHaveTextContent("web fetch");
    expect(list).toHaveTextContent("All sppb tools");
    fireEvent.click(within(list).getByRole("button", { name: "Remove web fetch" }));
    await waitFor(() => expect(fakeState().everywhereGrants.has("builtin/web_fetch")).toBe(false));
    await waitFor(() => expect(list).not.toHaveTextContent("web fetch"));
  });

  it("a project's page lists its grants", async () => {
    renderApp("/project/p1", {
      backend: { setup: (st) => st.projectGrants.set("p1", new Map([["sppb/*", "allowed"]])) },
    });
    const list = await screen.findByRole("list", { name: "Allowed in this project" });
    expect(list).toHaveTextContent("All sppb tools");
    fireEvent.click(within(list).getByRole("button", { name: "Remove All sppb tools" }));
    await waitFor(() => expect(fakeState().projectGrants.get("p1")?.size).toBe(0));
  });
});

describe("Tool Checks wording", () => {
  const row = (over: Partial<Parameters<typeof statusText>[0]> = {}) =>
    ({
      toolKey: "sppb/sppb_save",
      server: "sppb",
      tool: "sppb_save",
      runs: 1,
      firstUsedAt: 0,
      toolUseIds: ["t"],
      status: "checked",
      grant: {
        toolKey: "sppb/sppb_save",
        server: "sppb",
        tool: { chat: null, project: null, everywhere: null },
        connector: { chat: null, project: null, everywhere: null },
        resolved: null,
        hardStop: null,
        projectId: "p1",
      },
      ...over,
    }) as Parameters<typeof statusText>[0];

  it("says where a grant comes from", () => {
    const allowed = (level: "chat" | "project" | "everywhere", connector: boolean) =>
      row({
        status: "allowed",
        grant: {
          ...row().grant,
          resolved: { state: "allowed", level, connector, allTools: false },
        },
      });
    expect(statusText(allowed("project", false))).toBe("Allowed · this project");
    expect(statusText(allowed("everywhere", true))).toBe("Allowed · all sppb tools, everywhere");
    expect(statusText(row())).toBe("Checked");
    expect(statusText(row({ status: "alwaysAsks" }))).toBe("Always asks");
    expect(toolNowLine(row(), "auto")).toBe(
      "Now: nothing is set, so Auto sends it to the safety check.",
    );
    expect(toolNowLine(row({ status: "asks" }), "manual")).toBe(
      "Now: nothing is set, so Oxide asks before it runs.",
    );
    expect(unitLabel("sppb/*")).toBe("All sppb tools");
    expect(unitLabel("*")).toBe("All tools");
    expect(
      statusText(
        row({
          status: "allowed",
          grant: {
            ...row().grant,
            resolved: { state: "allowed", level: "project", connector: false, allTools: true },
          },
        }),
      ),
    ).toBe("Allowed · all tools, this project");
    expect(unitLabel("builtin/web_fetch")).toBe("web fetch");
  });

  it("keeps a focused row visible past the first 8", () => {
    const rows = Array.from({ length: 10 }, (_, i) => row({ toolKey: `k${i}` }));
    expect(visibleRows(rows, false, null)).toHaveLength(8);
    expect(
      visibleRows(rows, false, "k9")
        .map((r) => r.toolKey)
        .at(-1),
    ).toBe("k9");
    expect(visibleRows(rows, true, null)).toHaveLength(10);
  });
});
