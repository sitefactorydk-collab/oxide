import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ReferenceDraft, ReferenceResult, ToolApprovalRequest } from "@/bindings";
import {
  askApproval,
  emitStream,
  fakeState,
  heldReplyId,
  resetFakeBackend,
} from "@/test/fakeBackend";
import { renderApp } from "@/test/renderApp";
import { useReference } from "./store";

// Phase 54b, part 3: a chat's findings saved in its project's Context.

vi.setConfig({ testTimeout: 15_000 });

// The dialog's store lives as long as the app does.
beforeEach(() => useReference.getState().discard());

const PORTS: ReferenceDraft = {
  name: "From chats/Ports.md",
  text: "# Ports\n\n8080 is taken by the shop.",
  update: false,
  diff: null,
};
const CHANGED: ReferenceDraft = {
  name: "From chats/Ports.md",
  text: "# Ports\n\n8080 is free again.",
  update: true,
  diff: "--- a\n+++ b\n@@ -3 +3 @@\n-8080 is taken by the shop.\n+8080 is free again.\n",
};

/** Opens the app on a project's chat, with `answers` for each reading in turn. */
async function openChat(...answers: ReferenceResult[]) {
  resetFakeBackend();
  renderApp("/chat/c2", {
    backend: {
      replies: "hold",
      setup: (s) => {
        s.conversations = s.conversations.map((c) =>
          c.id === "c2" ? { ...c, projectId: "p1" } : c,
        );
        s.referenceAnswer = () => {
          const data = answers.shift();
          return data ? Promise.resolve({ status: "ok", data }) : new Promise(() => {});
        };
      },
    },
  });
  return screen.findByRole("button", { name: "Save to project context" });
}

const dialog = () => screen.findByRole("dialog", { name: "Save to project context" });

describe("Save to project context", () => {
  it("drafts a note, lets the user change it and saves it under From chats", async () => {
    fireEvent.click(await openChat({ type: "draft", draft: PORTS }));
    const d = await dialog();
    const name = await within(d).findByLabelText(/^Name/);
    expect(name).toHaveValue("Ports");
    expect(fakeState().knowledge.some((k) => k.file.name.startsWith("From chats"))).toBe(false);
    fireEvent.change(name, { target: { value: "Taken ports" } });
    fireEvent.change(within(d).getByLabelText("The note"), {
      target: { value: "# Ports\n\nMine" },
    });
    fireEvent.click(within(d).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    const saved = fakeState().knowledge.find((k) => k.file.name === "From chats/Taken ports.md");
    expect(saved?.text).toBe("# Ports\n\nMine");
    expect(await screen.findByText(/Saved to the project: From chats/)).toBeInTheDocument();
  });

  it("shows what an update changes, and the whole note on demand", async () => {
    fireEvent.click(await openChat({ type: "draft", draft: CHANGED }));
    const d = await dialog();
    const changes = await within(d).findByLabelText("Changes to the note");
    expect(changes).toHaveTextContent("+8080 is free again.");
    expect(within(d).queryByLabelText(/^Name/)).not.toBeInTheDocument();
    fireEvent.click(within(d).getByRole("button", { name: "Whole note" }));
    expect(within(d).getByLabelText("The note")).toHaveValue(CHANGED.text);
    expect(within(d).getByRole("button", { name: "Update note" })).toBeEnabled();
  });

  it("says when nothing is worth saving, and can try again", async () => {
    fireEvent.click(
      await openChat(
        { type: "nothing", reason: "Only a greeting." },
        { type: "draft", draft: PORTS },
      ),
    );
    const d = await dialog();
    expect(await within(d).findByText("Only a greeting.")).toBeInTheDocument();
    fireEvent.click(within(d).getByRole("button", { name: "Try again" }));
    expect(await within(d).findByLabelText("The note")).toHaveValue(PORTS.text);
  });

  it("stops the reading", async () => {
    fireEvent.click(await openChat());
    const d = await dialog();
    fireEvent.click(await within(d).findByRole("button", { name: "Stop" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(fakeState().referenceStopped).toEqual(["c2"]);
  });

  it("keeps a draft closed by accident, and throws it away on Cancel", async () => {
    const button = await openChat({ type: "draft", draft: PORTS }, { type: "draft", draft: PORTS });
    fireEvent.click(button);
    let d = await dialog();
    fireEvent.change(await within(d).findByLabelText("The note"), { target: { value: "Mine" } });
    fireEvent.click(within(d).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    fireEvent.click(button);
    d = await dialog();
    expect(within(d).getByLabelText("The note")).toHaveValue("Mine");
    expect(fakeState().referenceAsked).toHaveLength(1);
    fireEvent.click(within(d).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    fireEvent.click(button);
    d = await dialog();
    expect(await within(d).findByLabelText("The note")).toHaveValue(PORTS.text);
    expect(fakeState().referenceAsked).toHaveLength(2);
  });

  it("isn't offered in a chat outside a project", async () => {
    resetFakeBackend();
    renderApp("/chat/c2", {
      backend: {
        setup: (s) => {
          s.conversations = s.conversations.map((c) => ({ ...c, projectId: null }));
        },
      },
    });
    await screen.findByRole("button", { name: /chat details/ });
    expect(
      screen.queryByRole("button", { name: "Save to project context" }),
    ).not.toBeInTheDocument();
  });

  it("shows the note on the model's card, with Save and Don’t save only", async () => {
    await openChat();
    const box = await screen.findByRole("textbox", { name: "Message" });
    fireEvent.change(box, { target: { value: "Save this to the project" } });
    fireEvent.keyDown(box, { key: "Enter" });
    const live = await screen.findByLabelText("Reply in progress");
    const inputJson = JSON.stringify({ name: "Ports", text: PORTS.text });
    const request: ToolApprovalRequest = {
      conversationId: "c2",
      messageId: heldReplyId("c2"),
      toolUseId: "k1",
      server: null,
      tool: "project_save",
      title: "Save to the project",
      description: "Save what this chat found out.",
      inputJson,
      readOnly: false,
      destructive: false,
      skill: null,
      reference: PORTS,
      computer: null,
      requestedAt: Date.now(),
    };
    act(() => {
      emitStream("c2", { type: "toolUse", id: "k1", name: "project_save" });
      emitStream("c2", {
        type: "toolCall",
        id: "k1",
        name: "project_save",
        server: null,
        tool: "project_save",
        title: "Save to the project",
        inputJson,
      });
      askApproval(request);
    });
    const card = await screen.findByRole("group", { name: "Approve Save to the project" });
    expect(card).toHaveTextContent("Save to the project as From chats/Ports.md?");
    expect(within(card).getByLabelText("The note")).toHaveTextContent("8080 is taken");
    expect(within(card).queryByRole("button", { name: /Allow/ })).not.toBeInTheDocument();
    expect(within(card).getByRole("button", { name: "Don’t save" })).toBeInTheDocument();
    fireEvent.click(within(card).getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(fakeState().answers).toEqual([
        { conversationId: "c2", toolUseId: "k1", decision: "allowOnce" },
      ]),
    );
    act(() =>
      emitStream("c2", {
        type: "toolResult",
        id: "k1",
        content: [{ type: "text", text: "Saved." }],
        isError: false,
        durationMs: 5,
      }),
    );
    expect(await within(live).findByText("Saved to the project")).toBeInTheDocument();
  });
});
