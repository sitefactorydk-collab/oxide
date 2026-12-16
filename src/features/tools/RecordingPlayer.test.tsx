// The recording player under a recorded playtest (Phase 46g): frames, times and watched values
// from the `recording_frame` command (the fake backend here).
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { AppProviders } from "@/app/AppProviders";
import type { ToolCallView } from "@/features/chat/streams";
import { createQueryClient } from "@/lib/api";
import { resetFakeBackend } from "@/test/fakeBackend";
import { addFakeRecording } from "@/test/fakeChrome";
import { RecordingPlayer } from "./RecordingPlayer";
import { callHeadline, framesDetail, recordingOf } from "./toolView";

function player() {
  resetFakeBackend();
  addFakeRecording("c1", "rec-1a2b3c4d", [
    { tMs: 0, values: ["box.x = 10"] },
    { tMs: 50, values: ["box.x = 20"] },
    { tMs: 100, values: ["box.x = 120"] },
  ]);
  return render(
    <AppProviders client={createQueryClient()}>
      <RecordingPlayer conversationId="c1" recording="rec-1a2b3c4d" />
    </AppProviders>,
  );
}

function play(over: Partial<ToolCallView> = {}): ToolCallView {
  return {
    id: "p1",
    name: "chrome__play",
    server: "chrome",
    tool: "play",
    title: null,
    inputJson: '{"steps":[{"wait":100}],"record":{"fps":20}}',
    status: "done",
    approval: null,
    result: [
      { type: "text", text: "Played 1 step." },
      {
        type: "text",
        text: "Recording rec-1a2b3c4d: 3 frames, stepped clock, 20 fps, 0.10 s long.",
      },
    ],
    isError: false,
    durationMs: null,
    provider: false,
    ...over,
  };
}

describe("the recording player", () => {
  it("steps through frames with their time and values", async () => {
    player();
    expect(await screen.findByText("Frame 1 / 3 · 0.00 s")).toBeInTheDocument();
    expect(screen.getByText("box.x = 10")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Frame"), { target: { value: "3" } });
    expect(await screen.findByText("Frame 3 / 3 · 0.10 s")).toBeInTheDocument();
    expect(screen.getByText("box.x = 120")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Frame 3 of recording rec-1a2b3c4d" })).toHaveAttribute(
      "src",
      "data:image/jpeg;base64,ZnJhbWUt3",
    );
  });

  it("plays to the end and stops", async () => {
    player();
    await screen.findByText("Frame 1 / 3 · 0.00 s");
    act(() => {
      fireEvent.click(screen.getByRole("button", { name: "Play" }));
    });
    await waitFor(() => expect(screen.getByText("Frame 3 / 3 · 0.10 s")).toBeInTheDocument());
    await waitFor(() => expect(screen.getByRole("button", { name: "Play" })).toBeInTheDocument());
  });

  it("finds the recording in a play result and names frames calls", () => {
    expect(recordingOf(play())).toBe("rec-1a2b3c4d");
    expect(recordingOf(play({ result: [{ type: "text", text: "Played 1 step." }] }))).toBeNull();
    expect(recordingOf(play({ tool: "screenshot" }))).toBeNull();
    expect(callHeadline(play()).detail).toBe("1 step · 0.1 s · recorded");
    const frames = play({ tool: "frames", inputJson: '{"from_ms":1200,"to_ms":1600}' });
    expect(callHeadline(frames)).toEqual({
      action: "Looked at recorded frames",
      detail: "1.20–1.60 s",
    });
    expect(framesDetail({ frames: [3, 4] })).toBe("frames 3, 4");
  });

  it("says when the recording is gone", async () => {
    resetFakeBackend();
    render(
      <AppProviders client={createQueryClient()}>
        <RecordingPlayer conversationId="c1" recording="rec-gone" />
      </AppProviders>,
    );
    expect(
      await screen.findByText("The recording rec-gone isn’t available any more."),
    ).toBeInTheDocument();
  });
});
