import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { ContentBlock } from "@/bindings";
import type { ToolCallView } from "@/features/chat/streams";
import { translate, type T } from "@/i18n";
import { fakeState, finishReplyWith } from "@/test/fakeBackend";
import { renderApp } from "@/test/renderApp";
import { groupItems, summarizeSteps, summaryText } from "./toolGroups";
import { callHeadline, playDetail, previewUrl, toolKind } from "./toolView";

const URL = "http://127.0.0.1:51234/p/AbCd_123/index.html";
const RESULT = `Preview of C:\\AI Apps\\ThreeJS\\index.html (the page):\n${URL}\n\nThe folder …`;

function preview(over: Partial<ToolCallView> = {}): ToolCallView {
  return {
    id: "p1",
    name: "open_preview",
    server: null,
    tool: "open_preview",
    title: null,
    inputJson: '{"path":"C:\\\\AI Apps\\\\ThreeJS\\\\index.html"}',
    status: "done",
    approval: null,
    result: [{ type: "text", text: RESULT }],
    isError: false,
    durationMs: null,
    provider: false,
    ...over,
  };
}

const en: T = (key, vars) => translate("en", key, vars);
const da: T = (key, vars) => translate("da", key, vars);

describe("open_preview in the transcript", () => {
  it("reads as a preview, with its address", () => {
    expect(toolKind(preview())).toBe("preview");
    expect(callHeadline(preview())).toEqual({ action: "Previewed", detail: "index.html" });
    expect(callHeadline(preview({ status: "running", result: null }))).toEqual({
      action: "Opening a preview of",
      detail: "index.html",
    });
    expect(callHeadline(preview({ inputJson: "{}" })).detail).toBe("the shared folder");
    expect(previewUrl(preview())).toBe(URL);
    expect(previewUrl(preview({ isError: true }))).toBeNull();
    expect(previewUrl(preview({ result: null }))).toBeNull();
  });

  it("is counted in summaries, in English and Danish, and its link stays in view", () => {
    const entries = groupItems([
      { kind: "tool", call: { ...preview(), id: "l", tool: "list_dir", name: "list_dir" } },
      { kind: "tool", call: preview() },
      { kind: "tool", call: preview({ id: "p2" }) },
    ]);
    // Previews with an address stay outside the fold, like a filed report.
    expect(entries.map((e) => e.kind)).toEqual(["group", "outside", "outside"]);
    const s = summarizeSteps([
      { kind: "tool", call: preview() },
      { kind: "tool", call: preview({ id: "p2" }) },
    ]);
    expect(summaryText(s, en)).toBe("Opened 2 previews");
    expect(summaryText(summarizeSteps([{ kind: "tool", call: preview() }]), da)).toBe(
      "Åbnede en forhåndsvisning",
    );
  });

  it("shows the line and opens the address in the system browser", async () => {
    renderApp("/chat/c2", { backend: { replies: "hold" } });
    await screen.findByText(/warm neutral palette/);
    const box = screen.getByRole("textbox", { name: "Message" });
    fireEvent.change(box, { target: { value: "Test the game" } });
    fireEvent.keyDown(box, { key: "Enter" });
    await screen.findByLabelText("Reply in progress");
    const reply: ContentBlock[] = [
      {
        type: "toolUse",
        id: "p1",
        name: "open_preview",
        inputJson: '{"path":"index.html"}',
        server: null,
        tool: "open_preview",
      },
      {
        type: "toolResult",
        toolUseId: "p1",
        content: [{ type: "text", text: RESULT }],
        isError: false,
      },
      { type: "text", text: "The game runs." },
    ];
    act(() => void finishReplyWith("c2", reply));
    const article = (await screen.findByText("The game runs.")).closest("article") as HTMLElement;
    expect(within(article).getByText("Previewed")).toBeInTheDocument();
    fireEvent.click(within(article).getByRole("button", { name: /Open the preview/ }));
    await waitFor(() => expect(fakeState().opened).toContain(URL));
  });
});

describe("chrome__play in the transcript", () => {
  it("reads as a playtest with its steps and length", () => {
    const play = preview({
      name: "chrome__play",
      server: "chrome",
      tool: "play",
      inputJson: JSON.stringify({
        steps: [{ down: "KeyD" }, { wait: 300 }, { press: "Space", ms: 150 }, { up: "KeyD" }],
      }),
    });
    expect(toolKind(play)).toBe("chrome");
    expect(callHeadline(play)).toEqual({
      action: "Playtested in Chrome",
      detail: "4 steps · 0.5 s",
    });
    expect(callHeadline({ ...play, status: "running", result: null }).action).toBe(
      "Playtesting in Chrome",
    );
    expect(playDetail({})).toBe("");
    expect(playDetail({ steps: [{ drag: [0, 0, 1, 1] }] })).toBe("1 step · 0.3 s");
    // until counts its timeout (default 2 s).
    expect(
      playDetail({ steps: [{ until: "x > 1" }, { until: "y", timeout: 500 }, { eval: "x=0" }] }),
    ).toBe("3 steps · 2.5 s");
  });
});
