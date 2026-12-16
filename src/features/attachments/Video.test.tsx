import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeState } from "@/test/fakeBackend";
import { renderApp } from "@/test/renderApp";
import { stillTimes, takeVideoStills } from "./videoStills";

vi.mock("./videoStills", async (importOriginal) => {
  const real = await importOriginal<typeof import("./videoStills")>();
  return { ...real, takeVideoStills: vi.fn() };
});

const composer = () => screen.getByRole("textbox", { name: "Message" });

function pasteVideo(name: string) {
  const file = new File(["not really a video"], name, { type: "video/mp4" });
  fireEvent.paste(composer(), { clipboardData: { files: [file], types: ["Files"] } });
  return file;
}

describe("stills from a video", () => {
  it("takes one a second, spread out over longer videos", () => {
    expect(stillTimes(0)).toEqual([0]);
    expect(stillTimes(Number.NaN)).toEqual([0]);
    expect(stillTimes(800)).toEqual([400]);
    expect(stillTimes(3_000)).toEqual([500, 1_500, 2_500]);
    const long = stillTimes(64_000);
    expect(long).toHaveLength(16);
    expect(long[0]).toBe(2_000);
    expect(long.at(-1)).toBe(62_000);
  });
});

describe("video attachments", () => {
  beforeEach(() => {
    vi.mocked(takeVideoStills).mockReset();
  });

  it("attaches an mp4 with its stills and sends it as a video", async () => {
    vi.mocked(takeVideoStills).mockResolvedValue({
      frames: [
        { timeMs: 500, data: "/9j/AAAA" },
        { timeMs: 1_500, data: "/9j/BBBB" },
      ],
      info: { durationMs: 2_000, width: 1920, height: 1080 },
    });
    renderApp("/chat/c2");
    await screen.findByText(/warm neutral palette/);
    const file = pasteVideo("Recording 2026-12-16.mp4");
    const chips = await screen.findByRole("list", { name: "Attachments" });
    await waitFor(() => expect(within(chips).getByText(/^Video · /)).toBeInTheDocument());
    // The window's player got the pasted file itself, not a copy read back.
    expect(takeVideoStills).toHaveBeenCalledWith(file);
    const chip = within(chips).getByText("Recording 2026-12-16.mp4").closest("li")!;
    expect(chip.querySelector("img")).toHaveAttribute("src", "data:image/jpeg;base64,/9j/AAAA");

    const sendButton = screen.getByRole("button", { name: "Send" });
    await waitFor(() => expect(sendButton).toBeEnabled());
    fireEvent.change(composer(), { target: { value: "Why does the cape flip?" } });
    fireEvent.keyDown(composer(), { key: "Enter" });
    await screen.findByText("Reply to: Why does the cape flip?");
    const sent = fakeState().messages.find(
      (m) =>
        m.role === "user" &&
        m.content.some((b) => b.type === "text" && b.text === "Why does the cape flip?"),
    );
    expect(sent?.content[0]).toMatchObject({
      type: "document",
      mediaType: "video/mp4",
      name: "Recording 2026-12-16.mp4",
    });
    // In the thread it gets a player with a download button.
    expect(
      await screen.findByRole("button", { name: "Download Recording 2026-12-16.mp4" }),
    ).toBeInTheDocument();
  });

  it("still attaches a video it can't take stills from, and says so", async () => {
    vi.mocked(takeVideoStills).mockRejectedValue(new Error("the video couldn't be played"));
    renderApp("/chat/c2");
    await screen.findByText(/warm neutral palette/);
    pasteVideo("clip.mp4");
    const chips = await screen.findByRole("list", { name: "Attachments" });
    await waitFor(() => expect(within(chips).getByText(/^Video · /)).toBeInTheDocument());
    expect(within(chips).queryByText("Can’t attach")).not.toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("button", { name: "Send" })).toBeEnabled());
  });
});
