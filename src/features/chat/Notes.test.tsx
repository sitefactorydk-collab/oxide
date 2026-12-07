import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { resetFakeApps } from "@/test/fakeApps";
import { fakeState, finishReply, readNote, setReplyMode } from "@/test/fakeBackend";
import { renderApp } from "@/test/renderApp";

const box = () => screen.getByRole("textbox", { name: "Message" });

function type(text: string) {
  fireEvent.change(box(), { target: { value: text } });
  fireEvent.keyDown(box(), { key: "Enter" });
}

/** Opens a chat and sends a message whose reply keeps running (until `finishReply`). */
async function startWorking(chat = "c2") {
  renderApp(`/chat/${chat}`, { backend: { replies: "hold" } });
  await screen.findByText(/warm neutral palette/);
  type("Research budget monitors");
  await screen.findByLabelText("Reply in progress");
}

const waiting = () => screen.findByRole("group", { name: "Your note" });

describe("notes while Oxide works (Phase 30)", () => {
  it("queues a note while the reply runs and shows it as waiting", async () => {
    await startWorking();
    expect(box()).toHaveAttribute("placeholder", "Add something while Oxide works…");
    fireEvent.change(box(), { target: { value: "only under 300 euros" } });
    // Stop stays; a small send button appears for the note.
    expect(screen.getByRole("button", { name: "Stop" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add to the reply" })).toBeInTheDocument();
    fireEvent.keyDown(box(), { key: "Enter" });

    const note = await waiting();
    expect(within(note).getByText("only under 300 euros")).toBeInTheDocument();
    expect(within(note).getByText(/Waiting — Oxide reads it after the current step/)).toBeVisible();
    await waitFor(() => expect(box()).toHaveValue(""));
    expect(fakeState().notes.get("c2")?.text).toBe("only under 300 euros");

    // Sending again adds to the same note.
    type("and 27 inch");
    await waitFor(() =>
      expect(fakeState().notes.get("c2")?.text).toBe("only under 300 euros\n\nand 27 inch"),
    );
    expect(screen.getAllByRole("group", { name: "Your note" })).toHaveLength(1);
  });

  it("Edit changes the waiting note; Remove puts it back in the message box", async () => {
    await startWorking();
    type("only under 300");
    const note = await waiting();
    fireEvent.click(within(note).getByRole("button", { name: "Edit note" }));
    const editor = within(note).getByRole("textbox", { name: "Edit your note" });
    fireEvent.change(editor, { target: { value: "only under 250" } });
    fireEvent.keyDown(editor, { key: "Enter" });
    await waitFor(() => expect(fakeState().notes.get("c2")?.text).toBe("only under 250"));
    expect(await within(note).findByText("only under 250")).toBeInTheDocument();

    fireEvent.click(within(note).getByRole("button", { name: "Remove note" }));
    await waitFor(() =>
      expect(screen.queryByRole("group", { name: "Your note" })).not.toBeInTheDocument(),
    );
    expect(box()).toHaveValue("only under 250");
    expect(fakeState().notes.has("c2")).toBe(false);
  });

  it("moves the note into the reply where the model read it", async () => {
    await startWorking();
    type("only under 300 euros");
    await waiting();
    act(() => {
      readNote("c2");
    });
    await waitFor(() =>
      expect(screen.queryByRole("group", { name: "Your note" })).not.toBeInTheDocument(),
    );
    const live = screen.getByLabelText("Reply in progress");
    const read = within(live).getByRole("note", { name: "Sent while Oxide was working" });
    expect(within(read).getByText("only under 300 euros")).toBeInTheDocument();

    // Saved with the reply, it stays in place.
    act(() => finishReply("c2"));
    await waitFor(() =>
      expect(screen.queryByLabelText("Reply in progress")).not.toBeInTheDocument(),
    );
    const reply = screen.getAllByRole("article", { name: "Reply" }).at(-1);
    if (!reply) throw new Error("no reply");
    expect(
      within(reply).getByRole("note", { name: "Sent while Oxide was working" }),
    ).toHaveTextContent("only under 300 euros");
  });

  it("sends the note as the next message when the reply ends first", async () => {
    await startWorking();
    type("only under 300 euros");
    await waiting();
    act(() => finishReply("c2"));
    // The note became an ordinary message, and its own reply is being written under it.
    await waitFor(() =>
      expect(screen.queryByRole("group", { name: "Your note" })).not.toBeInTheDocument(),
    );
    const sent = fakeState().messages.find(
      (m) =>
        m.role === "user" &&
        m.content.some((b) => b.type === "text" && b.text === "only under 300 euros"),
    );
    expect(sent).toBeDefined();
    expect(await screen.findByLabelText("Reply in progress")).toBeInTheDocument();
    const log = screen.getByRole("log", { name: "Messages" });
    expect(within(log).getByText("only under 300 euros")).toBeInTheDocument();
    act(() => finishReply("c2"));
    expect(await screen.findByText("Partial Reply to: only under 300 euros")).toBeInTheDocument();
  });

  it("Stop returns the waiting note to the message box", async () => {
    await startWorking();
    type("and in stock");
    await waiting();
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    expect(await screen.findByText("Stopped.")).toBeInTheDocument();
    await waitFor(() => expect(box()).toHaveValue("and in stock"));
    expect(screen.queryByRole("group", { name: "Your note" })).not.toBeInTheDocument();
    expect(
      await screen.findByText("Your note wasn’t sent — it’s back in the message box."),
    ).toBeInTheDocument();
    // Nothing was sent.
    expect(
      fakeState().messages.some((m) =>
        m.content.some((b) => b.type === "text" && b.text === "and in stock"),
      ),
    ).toBe(false);
  });

  it("works in the app builder's chat", async () => {
    resetFakeApps();
    renderApp("/apps");
    fireEvent.click(await screen.findByRole("button", { name: /New app/ }));
    await screen.findByRole("region", { name: "Builder chat" });
    setReplyMode("hold");
    type("Make a chart app");
    await screen.findByLabelText("Reply in progress");
    type("use blue for the chart");
    const note = await waiting();
    expect(within(note).getByText("use blue for the chart")).toBeInTheDocument();
    const chat = [...fakeState().notes.keys()][0] ?? "";
    act(() => {
      readNote(chat);
    });
    expect(
      await screen.findByRole("note", { name: "Sent while Oxide was working" }),
    ).toHaveTextContent("use blue for the chart");
  });
});

describe("notes on the new chat screen", () => {
  beforeEach(() => setReplyMode("auto"));

  it("aren't offered: the home composer has no running reply", async () => {
    renderApp("/new");
    expect(await screen.findByRole("textbox", { name: "Message" })).not.toHaveAttribute(
      "placeholder",
      "Add something while Oxide works…",
    );
  });
});
