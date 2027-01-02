import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { fakeState, type FakeState } from "@/test/fakeBackend";
import { renderApp } from "@/test/renderApp";

const composer = () => screen.getByRole("textbox", { name: "Message" });

function pasteFile(name: string, type: string, content = "x") {
  const file = new File([content], name, { type });
  fireEvent.paste(composer(), { clipboardData: { files: [file], types: ["Files"] } });
}

async function send(text: string) {
  fireEvent.change(composer(), { target: { value: text } });
  fireEvent.keyDown(composer(), { key: "Enter" });
  expect(await screen.findByText(text)).toBeInTheDocument();
}

describe("branch navigator", () => {
  it("switches between edited versions of a message", async () => {
    renderApp("/chat/c2");
    const original = await screen.findByText(/warm neutral palette/);
    const bubble = original.closest(".group") as HTMLElement;
    fireEvent.click(within(bubble).getByRole("button", { name: "Edit" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Edit message" }), {
      target: { value: "Suggest a cool palette." },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByText("Reply to: Suggest a cool palette.");

    const nav = screen.getAllByRole("group", { name: "Versions" })[0]!;
    expect(within(nav).getByLabelText("Version 2 of 2")).toBeInTheDocument();
    fireEvent.click(within(nav).getByRole("button", { name: "Previous version" }));
    expect(await screen.findByText(/warm neutral palette/)).toBeInTheDocument();
    expect(screen.getByText(/iron-oxide accent/)).toBeInTheDocument();
    expect(screen.queryByText("Suggest a cool palette.")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Version 1 of 2")).toBeInTheDocument();

    // A message sent now continues the branch on screen.
    await send("Darker please");
    const added = fakeState().messages.find(
      (m) =>
        m.role === "user" && m.content.some((b) => b.type === "text" && b.text === "Darker please"),
    );
    expect(added?.parentId).toBe("m6");
  });

  it("switches between regenerated replies", async () => {
    renderApp("/chat/c2");
    const old = await screen.findByText(/iron-oxide accent/);
    fireEvent.click(
      within(old.closest(".group") as HTMLElement).getByRole("button", { name: "Retry" }),
    );
    await screen.findByText("Reply to: Suggest a warm neutral palette with a rust accent.");
    fireEvent.click(screen.getByRole("button", { name: "Previous version" }));
    expect(await screen.findByText(/iron-oxide accent/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Next version" }));
    expect(
      await screen.findByText("Reply to: Suggest a warm neutral palette with a rust accent."),
    ).toBeInTheDocument();
  });
});

describe("message actions", () => {
  it("rates a reply, asks what went wrong for thumbs down, and stores it locally", async () => {
    renderApp("/chat/c2");
    const reply = (await screen.findByText(/iron-oxide accent/)).closest(".group") as HTMLElement;
    fireEvent.click(within(reply).getByRole("button", { name: "Good response" }));
    await waitFor(() =>
      expect(fakeState().messages.find((m) => m.id === "m6")?.feedback?.rating).toBe("good"),
    );
    expect(within(reply).getByRole("button", { name: "Remove rating" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    fireEvent.click(within(reply).getByRole("button", { name: "Bad response" }));
    const form = await within(reply).findByRole("form", { name: "What went wrong" });
    fireEvent.change(within(form).getByRole("textbox"), { target: { value: "Too pale" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(fakeState().messages.find((m) => m.id === "m6")?.feedback).toMatchObject({
        rating: "bad",
        note: "Too pale",
      }),
    );
  });

  it("shows token usage for replies that report it", async () => {
    renderApp("/chat/c2", { backend: { replies: "auto" } });
    await screen.findByText(/warm neutral palette/);
    await send("Short answer");
    await screen.findByText("Reply to: Short answer");
    expect(
      screen.getByRole("button", {
        name: /Token usage: .*Tokens: Input 10, Output 5\. Speed: Time to first token 12 s, Prefill 100 tok\/s, Output 0\.1 tok\/s\. Time: Total 2 min 20 s, Model, 2 steps 1 min 35 s, Before the first words 1 min 1 s, Writing 34 s, Slowest step 1 min 10 s, Tools 20 s, Preparing requests 3\.0 s, Other 22 s$/,
      }),
    ).toBeInTheDocument();
  });

  it("keeps the token usage open after a click, until the next click, Escape or one elsewhere", async () => {
    renderApp("/chat/c2", { backend: { replies: "auto" } });
    await screen.findByText(/warm neutral palette/);
    await send("Short answer");
    await screen.findByText("Reply to: Short answer");
    const info = screen.getByRole("button", { name: /Token usage/ });
    // A mouse press, as the browser sends it.
    const press = (el: Element) => {
      fireEvent.pointerDown(el);
      fireEvent.pointerUp(el);
      fireEvent.click(el);
    };
    const closed = () => waitFor(() => expect(screen.queryByRole("tooltip")).toBeNull());

    press(info);
    expect(await screen.findByRole("tooltip")).toHaveTextContent("Time to first token");
    expect(info).toHaveAttribute("aria-expanded", "true");
    // The mouse leaves and moves far away (jsdom's own pointer events have no coordinates).
    fireEvent(info, new MouseEvent("pointerleave", { clientX: 0, clientY: 0 }));
    fireEvent(
      document.body,
      new MouseEvent("pointermove", { bubbles: true, clientX: 900, clientY: 900 }),
    );
    expect(screen.getByRole("tooltip")).toBeInTheDocument();
    press(info);
    await closed();

    press(info);
    await screen.findByRole("tooltip");
    fireEvent.keyDown(document.body, { key: "Escape" });
    await closed();

    press(info);
    await screen.findByRole("tooltip");
    // Radix starts listening for presses elsewhere a tick after it opens.
    await new Promise((r) => setTimeout(r, 0));
    press(screen.getByText("Reply to: Short answer"));
    await closed();
    expect(info).toHaveAttribute("aria-expanded", "false");
  });

  it("exports a chat as Markdown from the title bar menu", async () => {
    renderApp("/chat/c2");
    await screen.findByText(/warm neutral palette/);
    const crumbs = screen.getByRole("navigation", { name: "Breadcrumb" });
    const trigger = within(crumbs).getByRole("button", {
      name: /Design tokens for light and dark/,
    });
    fireEvent.keyDown(trigger, { key: "Enter" });
    fireEvent.click(await screen.findByRole("menuitem", { name: "Export as Markdown" }));
    await waitFor(() =>
      expect(fakeState().exports).toEqual([{ id: "c2", leafId: null, format: "markdown" }]),
    );
    expect(await screen.findByText(/Exported to/)).toBeInTheDocument();
  });

  it("exports a chat as a web page", async () => {
    renderApp("/chat/c2");
    await screen.findByText(/warm neutral palette/);
    const crumbs = screen.getByRole("navigation", { name: "Breadcrumb" });
    const trigger = within(crumbs).getByRole("button", {
      name: /Design tokens for light and dark/,
    });
    fireEvent.keyDown(trigger, { key: "Enter" });
    fireEvent.click(await screen.findByRole("menuitem", { name: "Export as web page" }));
    await waitFor(() =>
      expect(fakeState().exports).toEqual([{ id: "c2", leafId: null, format: "html" }]),
    );
    expect(await screen.findByText(/export\.html/)).toBeInTheDocument();
  });
});

describe("attachments", () => {
  it("pastes a screenshot, shows its chip and sends it with the message", async () => {
    renderApp("/chat/c2");
    await screen.findByText(/warm neutral palette/);
    pasteFile("image.png", "image/png");
    const chips = await screen.findByRole("list", { name: "Attachments" });
    await waitFor(() => expect(within(chips).getByText("640×400")).toBeInTheDocument());
    expect(within(chips).getByText(/^Pasted image /)).toBeInTheDocument();

    await send("What is this?");
    await screen.findByText("Reply to: What is this?");
    const sent = fakeState().messages.find(
      (m) =>
        m.role === "user" && m.content.some((b) => b.type === "text" && b.text === "What is this?"),
    );
    expect(sent?.content[0]).toMatchObject({ type: "image", mediaType: "image/png" });
    expect(screen.queryByRole("list", { name: "Attachments" })).not.toBeInTheDocument();
    expect(
      await screen.findByRole("button", { name: "Open attached image 1" }),
    ).toBeInTheDocument();
  });

  it("can send files without text", async () => {
    renderApp("/chat/c2");
    await screen.findByText(/warm neutral palette/);
    pasteFile("notes.md", "text/markdown", "# hi");
    await screen.findByText("notes.md");
    const sendButton = screen.getByRole("button", { name: "Send" });
    await waitFor(() => expect(sendButton).toBeEnabled());
    fireEvent.click(sendButton);
    await waitFor(() =>
      expect(fakeState().messages.at(-2)?.content).toEqual([
        expect.objectContaining({ type: "document", name: "notes.md" }),
      ]),
    );
  });

  it("refuses unsupported files on the chip and doesn't send them", async () => {
    renderApp("/chat/c2");
    await screen.findByText(/warm neutral palette/);
    pasteFile("setup.exe", "application/octet-stream");
    const chips = await screen.findByRole("list", { name: "Attachments" });
    expect(await within(chips).findByText("Can’t attach")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
    fireEvent.click(within(chips).getByRole("button", { name: "Remove setup.exe" }));
    expect(screen.queryByRole("list", { name: "Attachments" })).not.toBeInTheDocument();
  });

  it("starts a new chat with a file", async () => {
    const { location } = renderApp("/new");
    await screen.findByRole("button", { name: /Model:/ });
    pasteFile("report.pdf", "application/pdf");
    await screen.findByText("PDF · 3 pages");
    await act(async () => {
      fireEvent.change(composer(), { target: { value: "Summarize" } });
      fireEvent.keyDown(composer(), { key: "Enter" });
    });
    await waitFor(() => expect(location.pathname).toMatch(/^\/chat\//));
    const id = location.pathname.split("/")[2];
    const first = fakeState().messages.find((m) => m.conversationId === id && m.role === "user");
    expect(first?.content).toEqual([
      expect.objectContaining({ type: "document", name: "report.pdf" }),
      { type: "text", text: "Summarize" },
    ]);
  });
});

/** Opens the model picker and its Effort submenu; returns the submenu (or null when absent). */
async function openEffort(modelName: string | RegExp) {
  const pill = await screen.findByRole("button", { name: modelName });
  fireEvent.keyDown(pill, { key: "Enter" });
  const menu = await screen.findByRole("menu");
  const row = within(menu).queryByRole("menuitem", { name: /^Effort:/ });
  if (!row) return null;
  fireEvent.keyDown(row, { key: "ArrowRight" });
  const menus = await screen.findAllByRole("menu");
  await waitFor(() => expect(screen.getAllByRole("menu").length).toBeGreaterThan(1));
  return screen.getAllByRole("menu").at(-1) ?? menus[0]!;
}

const choices = (menu: HTMLElement) =>
  within(menu)
    .getAllByRole("menuitemradio")
    .map((i) => i.textContent);

/** A Strata model like Qwen3.8-Flash-Next for chat c5. */
function strataModel(st: FakeState) {
  const strata = st.models.find((p) => p.providerId === "strata");
  const lm = st.models.find((p) => p.providerId === "lmstudio")?.models[0];
  if (!strata || !lm) throw new Error("fixtures changed");
  strata.error = null;
  strata.models = [
    {
      ...lm,
      id: "strata/qwen3.8-flash-next",
      providerId: "strata",
      model: "qwen3.8-flash-next",
      label: "qwen3.8-flash-next",
      capabilities: {
        ...lm.capabilities,
        thinking: "switch",
        thinkingOff: true,
        effort: ["low", "medium", "xhigh"],
        defaultEffort: "xhigh",
      },
    },
  ];
  const c5 = st.conversations.find((c) => c.id === "c5");
  if (c5) c5.model = "strata/qwen3.8-flash-next";
}

describe("effort, in the model picker", () => {
  it("offers the model's levels, shows the choice on the pill and sends it", async () => {
    renderApp("/chat/c2");
    await screen.findByText(/warm neutral palette/);
    const menu = await openEffort(/^Model: /);
    if (!menu) throw new Error("no Effort row");
    // Opus always thinks: no "Thinking disabled"; Medium is its default.
    expect(choices(menu)).toEqual([
      expect.stringContaining("Low"),
      expect.stringContaining("Medium"),
      expect.stringContaining("High"),
      expect.stringContaining("Extra"),
      expect.stringContaining("Max"),
    ]);
    expect(within(menu).getByRole("menuitemradio", { name: /Medium/ })).toHaveTextContent(
      "Default",
    );
    expect(within(menu).getByRole("menuitemradio", { name: /Max/ })).toHaveTextContent(
      "Slowest, most tokens",
    );
    fireEvent.click(within(menu).getByRole("menuitemradio", { name: /^Low/ }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /^Model: / })).toHaveTextContent("Low"),
    );
    await send("Quick one");
    await screen.findByText("Reply to: Quick one");
    expect(fakeState().replyOptions.at(-1)).toEqual({ thinking: true, effort: "low" });
  });

  it("has no Effort row and no thinking button for models without either", async () => {
    renderApp("/chat/c5");
    expect(await openEffort("Model: qwen/qwen3-14b")).toBeNull();
    expect(screen.queryByRole("button", { name: "Extended thinking" })).not.toBeInTheDocument();
  });

  it("starts Strata's list with Thinking disabled and sends the chosen level", async () => {
    renderApp("/chat/c5", { ui: { thinking: false }, backend: { setup: strataModel } });
    // The pill says thinking is off.
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Model: qwen3.8-flash-next" })).toHaveTextContent(
        "No thinking",
      ),
    );
    const menu = await openEffort("Model: qwen3.8-flash-next");
    if (!menu) throw new Error("no Effort row");
    expect(choices(menu)).toEqual([
      expect.stringContaining("Thinking disabled"),
      expect.stringContaining("Low"),
      expect.stringContaining("Medium"),
      expect.stringContaining("Extra"),
    ]);
    expect(within(menu).getByRole("menuitemradio", { name: /Thinking disabled/ })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    fireEvent.click(within(menu).getByRole("menuitemradio", { name: /^Low/ }));
    await send("Quick one");
    await screen.findByText("Reply to: Quick one");
    expect(fakeState().replyOptions.at(-1)).toEqual({ thinking: true, effort: "low" });
    // And back to no thinking.
    const again = await openEffort("Model: qwen3.8-flash-next");
    if (!again) throw new Error("no Effort row");
    fireEvent.click(within(again).getByRole("menuitemradio", { name: /Thinking disabled/ }));
    await send("Another");
    await screen.findByText("Reply to: Another");
    expect(fakeState().replyOptions.at(-1)).toEqual({ thinking: false, effort: null });
  });

  it("sets a model's effort levels in Settings → Models, which the picker then offers", async () => {
    renderApp("/settings/models");
    const list = await screen.findByRole("region", { name: "LM Studio models" });
    const field = within(list).getByRole("combobox", { name: "qwen/qwen3-14b effort levels" });
    expect(field).toHaveValue("auto");
    expect(field).toHaveTextContent("Effort: none (auto)");
    fireEvent.change(field, { target: { value: "low,medium,xhigh" } });
    await waitFor(() =>
      expect(fakeState().settings.models.effort).toEqual([
        { model: "lmstudio/qwen/qwen3-14b", levels: ["low", "medium", "xhigh"] },
      ]),
    );
    await waitFor(() =>
      expect(
        within(list).getByRole("combobox", { name: "qwen/qwen3-14b effort levels" }),
      ).toHaveValue("low,medium,xhigh"),
    );
    fireEvent.change(within(list).getByRole("combobox", { name: "qwen/qwen3-14b effort levels" }), {
      target: { value: "auto" },
    });
    await waitFor(() => expect(fakeState().settings.models.effort).toEqual([]));
  });

  it("offers levels set by hand", async () => {
    renderApp("/chat/c5", {
      backend: {
        setup: (st) => {
          st.settings.models.effort = [
            { model: "lmstudio/qwen/qwen3-14b", levels: ["low", "medium"] },
          ];
        },
      },
    });
    const menu = await openEffort("Model: qwen/qwen3-14b");
    if (!menu) throw new Error("no Effort row");
    expect(choices(menu)).toEqual([
      expect.stringContaining("Default"),
      expect.stringContaining("Low"),
      expect.stringContaining("Medium"),
    ]);
  });
});

describe("scrolling", () => {
  it("offers to jump to the latest message after scrolling up", async () => {
    renderApp("/chat/c2");
    await screen.findByText(/warm neutral palette/);
    const log = screen.getByRole("log", { name: "Messages" });
    const scroller = log.parentElement as HTMLElement;
    Object.defineProperty(scroller, "scrollHeight", { configurable: true, value: 3000 });
    Object.defineProperty(scroller, "clientHeight", { configurable: true, value: 600 });
    scroller.scrollTop = 100;
    fireEvent.scroll(scroller);
    const jump = await screen.findByRole("button", { name: "Jump to latest" });
    fireEvent.click(jump);
    expect(screen.queryByRole("button", { name: "Jump to latest" })).not.toBeInTheDocument();
  });
});
