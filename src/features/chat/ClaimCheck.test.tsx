// The claim check (Phase 47): the block under a reply, its stream events, how saved replies show
// it, and the two new settings (Settings → Models → Claim reviewer, Settings → Chrome →
// Playtest viewport).
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render as rtlRender, screen, waitFor, within } from "@testing-library/react";
import type { ReactElement } from "react";
import { describe, expect, it } from "vitest";
import type { ChatStreamEvent, ContentBlock, StreamEvent } from "@/bindings";
import { groupItems } from "@/features/tools/toolGroups";
import { replySegments } from "@/features/tools/toolView";
import { fakeState } from "@/test/fakeBackend";
import { renderApp } from "@/test/renderApp";
import { ClaimCheckBlock } from "./ClaimCheck";
import { claimCheckTitle } from "./claimCheckTitle";
import { reduceStream } from "./streams";

/** Renders with the query client the model label needs. */
const render = (ui: ReactElement) =>
  rtlRender(<QueryClientProvider client={new QueryClient()}>{ui}</QueryClientProvider>);

const ev = (event: StreamEvent): ChatStreamEvent => ({ conversationId: "c1", event });
const empty = { live: {}, failures: {}, notes: {}, returned: {} };
const finding = {
  claim: "Fight a skeleton: proven",
  why: "No playtest clicked the skeleton's body.",
  kind: "claim" as const,
};

describe("the claim check under a reply", () => {
  it("shows a checking line while the reviewer works, then its findings in its place", () => {
    let s = reduceStream(
      empty,
      ev({ type: "started", messageId: "r1", parentId: "u1", model: "lmstudio/x", startedAt: 1 }),
      1,
    );
    s = reduceStream(s, ev({ type: "claimChecking", model: "anthropic/claude-opus-5-5" }), 2);
    expect(s.live["c1"]?.blocks.at(-1)).toMatchObject({ kind: "claimCheck", checking: true });
    const block: ContentBlock = {
      type: "claimCheck",
      model: "anthropic/claude-opus-5-5",
      findings: [finding],
      error: null,
    };
    s = reduceStream(s, ev({ type: "claimChecked", block }), 3);
    const checks = s.live["c1"]?.blocks.filter((b) => b.kind === "claimCheck") ?? [];
    expect(checks).toEqual([
      {
        kind: "claimCheck",
        model: "anthropic/claude-opus-5-5",
        findings: [finding],
        error: null,
      },
    ]);
  });

  it("opens to the claims it couldn't find support for", () => {
    render(
      <ClaimCheckBlock
        check={{ kind: "claimCheck", model: "lmstudio/x", findings: [finding], error: null }}
      />,
    );
    const button = screen.getByRole("button", { name: /Claim check: 1 claim to look at/ });
    expect(screen.queryByText(finding.why)).not.toBeInTheDocument();
    fireEvent.click(button);
    expect(button).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText(finding.claim)).toBeInTheDocument();
    expect(screen.getByText(finding.why)).toBeInTheDocument();
  });

  it("says when there was nothing to look at, when it couldn't run, and while it checks", () => {
    const base = { kind: "claimCheck" as const, model: "lmstudio/x", error: null };
    expect(claimCheckTitle({ ...base, findings: [] })).toBe("Claim check: nothing to look at");
    expect(claimCheckTitle({ ...base, findings: [finding, finding] })).toBe(
      "Claim check: 2 claims to look at",
    );
    expect(claimCheckTitle({ ...base, findings: [], error: "timed out" })).toBe(
      "Claim check couldn't run",
    );
    expect(claimCheckTitle({ ...base, findings: [], checking: true })).toMatch(/looking at/);
    render(<ClaimCheckBlock check={{ ...base, findings: [] }} />);
    expect(screen.getByRole("button", { name: /nothing to look at/ })).toBeDisabled();
  });

  it("is part of a saved reply and ends a group of tool work", () => {
    const content: ContentBlock[] = [
      { type: "toolUse", id: "p1", name: "chrome__play", inputJson: "{}" },
      { type: "toolResult", toolUseId: "p1", content: [], isError: false },
      { type: "claimCheck", model: "lmstudio/x", findings: [finding], error: null },
      { type: "toolUse", id: "w1", name: "write_file", inputJson: "{}" },
      { type: "toolResult", toolUseId: "w1", content: [], isError: false },
    ];
    const entries = groupItems(replySegments(content));
    expect(entries.map((e) => e.kind)).toEqual(["group", "claimCheck", "group"]);
  });
});

describe("the claim check's settings", () => {
  it("picks a claim reviewer in Settings → Models (off by default)", async () => {
    renderApp("/settings/models");
    const field = await screen.findByRole("combobox", { name: "Claim reviewer" });
    expect(field).toHaveValue("");
    await waitFor(() => expect(within(field).getAllByRole("option").length).toBeGreaterThan(1));
    const option = within(field)
      .getAllByRole("option")
      .find((o) => (o as HTMLOptionElement).value !== "") as HTMLOptionElement;
    fireEvent.change(field, { target: { value: option.value } });
    await waitFor(() => expect(fakeState().settings.models.claimReviewer).toBe(option.value));
  });

  it("turns on a playtest viewport in Settings → Chrome and sets its size", async () => {
    renderApp("/settings/chrome");
    const toggle = await screen.findByRole("switch", { name: "Playtest viewport" });
    expect(toggle).toHaveAttribute("aria-checked", "false");
    expect(screen.queryByRole("spinbutton", { name: "Height" })).not.toBeInTheDocument();
    fireEvent.click(toggle);
    await waitFor(() => expect(fakeState().settings.chrome.playtestViewport.enabled).toBe(true));
    const height = await screen.findByRole("spinbutton", { name: "Height" });
    expect(height).toHaveValue(800);
    fireEvent.change(height, { target: { value: "900" } });
    fireEvent.blur(height);
    await waitFor(() =>
      expect(fakeState().settings.chrome.playtestViewport).toEqual({
        enabled: true,
        width: 1280,
        height: 900,
      }),
    );
  });
});
