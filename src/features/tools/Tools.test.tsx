import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { ToolApprovalRequest } from "@/bindings";
import {
  askApproval,
  emitStream,
  fakeState,
  finishReplyWith,
  heldReplyId,
  logToolUse,
} from "@/test/fakeBackend";
import { fakeMcpState } from "@/test/fakeMcp";
import { renderApp } from "@/test/renderApp";
import { callHeadline, replySegments, usageRows } from "./toolView";

async function send(text: string) {
  const box = screen.getByRole("textbox", { name: "Message" });
  fireEvent.change(box, { target: { value: text } });
  fireEvent.keyDown(box, { key: "Enter" });
  expect(await screen.findByText(text)).toBeInTheDocument();
}

function request(messageId: string, toolUseId = "t1"): ToolApprovalRequest {
  return {
    conversationId: "c2",
    messageId,
    toolUseId,
    server: "fs",
    tool: "write_file",
    title: "Write file",
    description: "[fs] Writes a file",
    inputJson: '{\n  "path": "C:/notes.txt"\n}',
    readOnly: false,
    destructive: true,
    skill: null,
    computer: null,
    requestedAt: Date.now(),
  };
}

describe("tool calls in a reply", () => {
  it("asks for approval inline, then shows the call running and its result", async () => {
    renderApp("/chat/c2", { backend: { replies: "hold" } });
    await screen.findByText(/warm neutral palette/);
    await send("Save my notes");
    const live = await screen.findByLabelText("Reply in progress");
    await within(live).findByText("Partial");
    const rid = heldReplyId("c2");

    act(() => {
      emitStream("c2", { type: "toolUse", id: "t1", name: "fs__write_file" });
      emitStream("c2", {
        type: "toolCall",
        id: "t1",
        name: "fs__write_file",
        server: "fs",
        tool: "write_file",
        title: "Write file",
        inputJson: '{"path":"C:/notes.txt"}',
      });
      askApproval(request(rid));
    });
    const card = await screen.findByRole("group", { name: "Approve Write file" });
    expect(card).toHaveTextContent("Allow Oxide to use Write file from fs?");
    expect(card).toHaveTextContent("can change or delete data");
    expect(within(card).getByLabelText("Arguments")).toHaveTextContent('"path": "C:/notes.txt"');
    fireEvent.click(within(card).getByRole("button", { name: "Allow once" }));
    await waitFor(() =>
      expect(fakeState().answers).toEqual([
        { conversationId: "c2", toolUseId: "t1", decision: "allowOnce" },
      ]),
    );

    // The card closes as soon as it's answered, before the call runs.
    expect(screen.queryByRole("group", { name: "Approve Write file" })).not.toBeInTheDocument();
    expect(within(live).getByText("Allowed · starting")).toBeInTheDocument();
    act(() => emitStream("c2", { type: "toolRunning", id: "t1" }));
    expect(await within(live).findByText("Running")).toBeInTheDocument();
    act(() => {
      emitStream("c2", {
        type: "toolResult",
        id: "t1",
        content: [{ type: "text", text: "Wrote 12 bytes" }],
        isError: false,
        durationMs: 40,
      });
      emitStream("c2", { type: "textDelta", text: "Saved them." });
    });
    expect(await within(live).findByText("Saved them.")).toBeInTheDocument();
    // Working again shows only while nothing streams; the text is last now.
    expect(within(live).queryByText("Working")).not.toBeInTheDocument();

    act(() => {
      finishReplyWith("c2", [
        { type: "text", text: "Partial" },
        {
          type: "toolUse",
          id: "t1",
          name: "fs__write_file",
          inputJson: '{"path":"C:/notes.txt"}',
          server: "fs",
          tool: "write_file",
        },
        {
          type: "toolResult",
          toolUseId: "t1",
          content: [{ type: "text", text: "Wrote 12 bytes" }],
          isError: false,
        },
        { type: "text", text: "Saved them." },
      ]);
    });
    const reply = (await screen.findByText("Saved them.")).closest("article") as HTMLElement;
    const toggle = within(reply).getByRole("button", { name: /write_file/ });
    expect(toggle).toHaveTextContent("C:/notes.txt");
    fireEvent.click(toggle);
    expect(within(reply).getByText("Wrote 12 bytes")).toBeInTheDocument();
  });

  it("shows edit blocks as a diff on the approval card and in the call's details", async () => {
    renderApp("/chat/c2", { backend: { replies: "hold" } });
    await screen.findByText(/warm neutral palette/);
    await send("Make the title navy");
    const live = await screen.findByLabelText("Reply in progress");
    await within(live).findByText("Partial");
    const rid = heldReplyId("c2");
    const inputJson = JSON.stringify({
      path: "style.css",
      edits: [
        { old_str: ".title {\n  color: red;\n}", new_str: ".title {\n  color: navy;\n}" },
        { old_str: "  margin: 0;", new_str: "  margin: 4px;" },
      ],
    });
    act(() => {
      emitStream("c2", { type: "toolUse", id: "t1", name: "edit_file" });
      emitStream("c2", {
        type: "toolCall",
        id: "t1",
        name: "edit_file",
        server: null,
        tool: "edit_file",
        title: "Edit file",
        inputJson,
      });
      askApproval({
        ...request(rid),
        server: null,
        tool: "edit_file",
        title: "Edit file",
        inputJson,
      });
    });
    const card = await screen.findByRole("group", { name: "Approve Edit file" });
    expect(within(card).queryByLabelText("Arguments")).not.toBeInTheDocument();
    const diff = within(card).getByLabelText("Changes to style.css");
    const rows = [...diff.querySelectorAll("[data-diff]")].map((r) => [
      r.getAttribute("data-diff"),
      r.textContent,
    ]);
    // Only the changed lines, with a little context, not the whole passages.
    expect(rows).toEqual([
      ["hunk", "@@ Edit 1 of 2 @@"],
      ["same", " .title {"],
      ["remove", "-  color: red;"],
      ["add", "+  color: navy;"],
      ["same", " }"],
      ["hunk", "@@ Edit 2 of 2 @@"],
      ["remove", "-  margin: 0;"],
      ["add", "+  margin: 4px;"],
    ]);
    expect(card).toHaveTextContent("+2−2");
    fireEvent.click(within(card).getByRole("button", { name: "Allow once" }));

    act(() => {
      finishReplyWith("c2", [
        { type: "text", text: "Partial" },
        {
          type: "toolUse",
          id: "t1",
          name: "edit_file",
          inputJson,
          server: null,
          tool: "edit_file",
        },
        {
          type: "toolResult",
          toolUseId: "t1",
          content: [
            { type: "text", text: "Edited style.css: 2 edits applied: lines 1–3, line 6." },
          ],
          isError: false,
        },
        { type: "text", text: "Done." },
      ]);
    });
    const reply = (await screen.findByText("Done.")).closest("article") as HTMLElement;
    // The call's details show the diff, not the JSON.
    fireEvent.click(within(reply).getByRole("button", { name: /style\.css/ }));
    expect(await within(reply).findByLabelText("Changes to style.css")).toBeInTheDocument();
    expect(within(reply).getByText(/2 edits applied/)).toBeInTheDocument();
  });

  it("denies, and offers waiting approvals the window didn't see live", async () => {
    renderApp("/chat/c2");
    await screen.findByText(/warm neutral palette/);
    act(() => askApproval(request("r-old", "t9")));
    // No live reply in this window: the card comes from pendingToolApprovals.
    fireEvent.focus(window);
    const card = await screen.findByRole("group", { name: "Approve Write file" });
    fireEvent.click(within(card).getByRole("button", { name: "Deny" }));
    await waitFor(() => expect(fakeState().answers.at(-1)?.decision).toBe("deny"));
    await waitFor(() =>
      expect(screen.queryByRole("group", { name: "Approve Write file" })).not.toBeInTheDocument(),
    );
  });

  it("lists what the chat used in the details panel", async () => {
    renderApp("/chat/c2", { ui: { rightPanelOpen: true } });
    await screen.findByText(/warm neutral palette/);
    act(() =>
      logToolUse([
        usage("u1", "webSearch", null, "web_search", "rust palettes"),
        usage("u2", "webSearch", null, "web_search", "oxide colors"),
        usage("u3", "webFetch", null, "web_fetch", "https://example.com/a"),
        usage("u4", "connector", "fs", "read_file", "C:/a.txt"),
      ]),
    );
    emitStream("c2", {
      type: "toolResult",
      id: "x",
      content: [],
      isError: false,
      durationMs: 0,
    });
    const list = await screen.findByRole("list", { name: "Used in this session" });
    await waitFor(() => expect(within(list).getAllByRole("listitem")).toHaveLength(3));
    expect(list).toHaveTextContent("Web search2rust palettes · oxide colors");
    expect(list).toHaveTextContent("Web pagesexample.com");
    expect(list).toHaveTextContent("fsread_file");
  });

  it("tells the backend the local time zone", async () => {
    renderApp("/new");
    await waitFor(() => expect(fakeState().clock).not.toBeNull());
    expect(fakeState().clock?.offset).toBe(-new Date().getTimezoneOffset());
  });
});

function usage(
  id: string,
  kind: "webSearch" | "webFetch" | "connector" | "projectSearch",
  server: string | null,
  tool: string,
  label: string,
) {
  return {
    id,
    conversationId: "c2",
    messageId: "m6",
    toolUseId: `tu-${id}`,
    kind,
    server,
    tool,
    label,
    isError: false,
    createdAt: Date.now(),
  };
}

describe("tool helpers", () => {
  it("pairs saved calls with results and summarizes provider searches", () => {
    const segs = replySegments([
      { type: "thinking", text: "plan", signature: null, durationMs: 2400 },
      { type: "text", text: "Looking." },
      { type: "serverToolUse", id: "s1", name: "web_search", inputJson: '{"query":"oxide"}' },
      {
        type: "serverToolResult",
        toolUseId: "s1",
        rawJson: JSON.stringify({ content: [{ title: "Oxide", url: "https://o.example" }] }),
      },
      {
        type: "toolUse",
        id: "t1",
        name: "web_fetch",
        inputJson: '{"url":"https://o.example/docs"}',
        server: null,
        tool: "web_fetch",
      },
      { type: "toolResult", toolUseId: "t1", content: [], isError: true, durationMs: 151_000 },
      { type: "text", text: "Done." },
    ]);
    expect(segs.map((s) => s.kind)).toEqual(["thinking", "text", "tool", "tool", "text"]);
    const [, , search, fetch] = segs;
    if (search?.kind !== "tool" || fetch?.kind !== "tool") throw new Error("tools expected");
    expect(callHeadline(search.call)).toEqual({ action: "Searched the web", detail: "oxide" });
    expect(search.call.result?.[0]).toEqual({
      type: "text",
      text: "1. Oxide\n   https://o.example",
    });
    expect(callHeadline(fetch.call)).toEqual({ action: "Read", detail: "o.example" });
    expect(fetch.call.status).toBe("error");
    // Saved results keep how long the call took (provider tools don't have it).
    expect(fetch.call.durationMs).toBe(151_000);
    expect(search.call.durationMs).toBeNull();
  });

  it("labels project knowledge searches", () => {
    const call = {
      id: "k1",
      name: "project_search",
      server: null,
      tool: "project_search",
      title: "Search project knowledge",
      inputJson: '{"query":"launch code"}',
      status: "done" as const,
      approval: null,
      result: null,
      isError: false,
      durationMs: 3,
      provider: false,
    };
    expect(callHeadline(call)).toEqual({
      action: "Searched project knowledge",
      detail: "launch code",
    });
    expect(
      callHeadline({
        ...call,
        name: "project_read",
        tool: "project_read",
        inputJson: '{"file":"docs/PLAN.md"}',
      }),
    ).toEqual({ action: "Opened project file", detail: "docs/PLAN.md" });
    const rows = usageRows([usage("p", "projectSearch", null, "project_search", "launch code")]);
    expect(rows.map((r) => [r.title, r.details])).toEqual([["Project knowledge", ["launch code"]]]);
  });

  it("collapses repeated uses", () => {
    const rows = usageRows([
      usage("a", "connector", "fs", "read", "x"),
      usage("b", "connector", "fs", "read", "y"),
      usage("c", "connector", "time", "now", "z"),
    ]);
    expect(rows.map((r) => [r.title, r.count, r.details])).toEqual([
      ["fs", 2, ["read"]],
      ["time", 1, ["now"]],
    ]);
  });
});

describe("tool settings", () => {
  it("saves the step limit under Advanced", async () => {
    renderApp("/settings/permissions");
    // Read-only connector tools are on the Plugins page since Phase 49.
    await screen.findByRole("radiogroup", { name: "New chats start in" });
    expect(
      screen.queryByRole("switch", { name: "Run read-only connector tools without asking" }),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Show" }));
    const steps = await screen.findByRole("spinbutton", { name: /Most tool steps per reply/ });
    fireEvent.change(steps, { target: { value: "500" } });
    fireEvent.blur(steps);
    await waitFor(() => expect(fakeState().settings.tools.maxSteps).toBe(500));
    // At most 5000.
    fireEvent.change(steps, { target: { value: "9000" } });
    fireEvent.blur(steps);
    await waitFor(() => expect(fakeState().settings.tools.maxSteps).toBe(5000));
  });

  it("picks a search service, stores its key and tests it", async () => {
    renderApp("/settings/web-search");
    fireEvent.click(await screen.findByRole("radio", { name: /Brave Search/ }));
    await waitFor(() => expect(fakeState().settings.webSearch.provider).toBe("brave"));
    fireEvent.click(await screen.findByRole("button", { name: "Test search" }));
    expect(await screen.findByText(/needs an API key/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("API key"), {
      target: { value: "BSA-secret-key-1234" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save key" }));
    await waitFor(() => expect(fakeState().searchKeys.brave).toBe("••••1234"));
    expect(screen.getByLabelText("API key")).toHaveAttribute("placeholder", "Saved (••••1234)");
    fireEvent.click(screen.getByRole("button", { name: "Test search" }));
    expect(await screen.findByText(/2 results for a test search/)).toBeInTheDocument();
  });

  it("switches web search off for a chat in its permissions menu", async () => {
    renderApp("/chat/c2");
    await screen.findByText(/warm neutral palette/);
    // Not in the + menu any more (Phase 49).
    const plus = await screen.findByRole("button", { name: "Add files, context and tools" });
    fireEvent.keyDown(plus, { key: "Enter" });
    await screen.findByRole("menuitemcheckbox", { name: "Artifacts" });
    expect(screen.queryByRole("menuitemcheckbox", { name: "Web search" })).not.toBeInTheDocument();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("menu")).not.toBeInTheDocument());

    const trigger = await screen.findByRole("button", { name: /^Permission mode:/ });
    fireEvent.keyDown(trigger, { key: "Enter" });
    const menu = await screen.findByRole("menu");
    const web = within(menu).getByRole("menuitem", { name: "Web search & fetch: On" });
    fireEvent.keyDown(web, { key: "ArrowRight" });
    const sub = (await screen.findAllByRole("menu")).at(-1) as HTMLElement;
    fireEvent.click(within(sub).getByRole("menuitemradio", { name: /^Off/ }));
    await waitFor(() =>
      expect(fakeMcpState().chatTools.get("c2")?.capabilities).toEqual([
        { capability: "web", level: "off" },
      ]),
    );
  });
});
