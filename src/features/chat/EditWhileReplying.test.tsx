// Editing a sent message while a reply is being written.
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { commands } from "@/bindings";
import { fakeState, finishReply } from "@/test/fakeBackend";
import { renderApp } from "@/test/renderApp";

afterEach(() => vi.restoreAllMocks());

const box = () => screen.getByRole("textbox", { name: "Message" });
const editor = () => screen.getByRole("textbox", { name: "Edit message" });
const answerThis = () => screen.getByRole("button", { name: "Stop and answer this" });

/** Sends a message whose reply keeps running, and changes the message's text. */
async function editWhileReplying() {
  renderApp("/chat/c2", { backend: { replies: "hold" } });
  await screen.findByText(/warm neutral palette/);
  fireEvent.change(box(), { target: { value: "First question" } });
  fireEvent.keyDown(box(), { key: "Enter" });
  await screen.findByLabelText("Reply in progress");
  const bubble = (await screen.findByText("First question")).closest(".group") as HTMLElement;
  fireEvent.click(within(bubble).getByRole("button", { name: "Edit" }));
  fireEvent.change(editor(), { target: { value: "Better question" } });
}

const userMessage = (text: string) =>
  fakeState().messages.find(
    (m) => m.role === "user" && m.content.some((b) => b.type === "text" && b.text === text),
  );

describe("editing a message while Oxide answers", () => {
  it("stops the running reply, keeps what it wrote, and answers the new version", async () => {
    await editWhileReplying();
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    expect(screen.getByText(/Oxide is still answering/)).toBeInTheDocument();
    fireEvent.click(answerThis());

    await waitFor(() => expect(userMessage("Better question")).toBeDefined());
    await waitFor(() => expect(screen.queryByRole("textbox", { name: "Edit message" })).toBeNull());
    expect(await screen.findByText("Better question")).toBeInTheDocument();
    expect(await screen.findByLabelText("Reply in progress")).toBeInTheDocument();
    expect(screen.queryByText(/already being written/)).toBeNull();
    const first = userMessage("First question");
    expect(userMessage("Better question")?.parentId).toBe(first?.parentId);
    expect(fakeState().messages.find((m) => m.parentId === first?.id)?.stopReason).toBe("stopped");
  });

  it("offers Save again once the reply is done", async () => {
    await editWhileReplying();
    act(() => finishReply("c2"));
    expect(await screen.findByRole("button", { name: "Save" })).toBeInTheDocument();
    expect(editor()).toHaveValue("Better question");
  });

  it("keeps the edited text when it can't be sent", async () => {
    await editWhileReplying();
    vi.spyOn(commands, "stopGeneration").mockResolvedValue({
      status: "error",
      error: { kind: "invalid", message: "couldn't stop" },
    } as never);
    fireEvent.click(answerThis());
    expect(await screen.findByText("couldn't stop")).toBeInTheDocument();
    expect(editor()).toHaveValue("Better question");
    await waitFor(() => expect(answerThis()).toBeEnabled());
    expect(userMessage("Better question")).toBeUndefined();
  });
});
