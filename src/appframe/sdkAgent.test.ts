import { describe, expect, it, vi } from "vitest";

import { ai, connect, deliver, skills } from "./sdk";

interface Posted {
  type: string;
  id: string;
  method: string;
  params: Record<string, unknown>;
}

function wire(): Posted[] {
  const posted: Posted[] = [];
  connect((m) => posted.push(m as Posted), { id: "app", name: "App", theme: "light" });
  return posted;
}

async function lastCall(posted: Posted[]): Promise<Posted> {
  await vi.waitFor(() => expect(posted.length).toBeGreaterThan(0));
  const c = posted[posted.length - 1];
  if (!c) throw new Error("nothing posted");
  return c;
}

describe("ai.agent (Phase 27)", () => {
  it("sends the task, reports steps and each turn's text, and returns the result", async () => {
    const posted = wire();
    const steps: unknown[] = [];
    const texts: string[] = [];
    const run = ai.agent<{ verdict: string }>({
      prompt: "Check it",
      skills: ["web-research"],
      tools: ["webFetch", "chrome"],
      schema: { type: "object" },
      maxSteps: 5,
      onStep: (s) => steps.push(s),
      onText: (_delta, text) => texts.push(text),
    });
    const c = await lastCall(posted);
    expect(c).toMatchObject({
      type: "call",
      method: "agent.run",
      params: {
        prompt: "Check it",
        skills: ["web-research"],
        tools: ["webFetch", "chrome"],
        json: { type: "object" },
        maxSteps: 5,
      },
    });
    const ev = (event: unknown) => deliver({ type: "event", id: c.id, event });
    ev({ type: "turn", step: 1 });
    ev({ type: "delta", text: "Let me " });
    ev({ type: "delta", text: "look." });
    ev({ type: "step", kind: "tool", tool: "web_fetch", label: "https://ex.com/" });
    ev({
      type: "step",
      kind: "result",
      tool: "web_fetch",
      label: "https://ex.com/",
      isError: false,
      durationMs: 12,
    });
    ev({ type: "turn", step: 2 });
    ev({ type: "delta", text: "False." });
    const result = {
      text: "False.",
      json: { verdict: "false" },
      model: "lmstudio/fake-model",
      steps: 2,
      calls: [{ tool: "web_fetch", label: "https://ex.com/", isError: false, durationMs: 12 }],
      sources: ["https://ex.com/"],
      truncated: false,
      stoppedAtLimit: false,
    };
    deliver({ type: "result", id: c.id, ok: true, value: result });
    await expect(run).resolves.toEqual(result);
    // Each turn's text starts afresh.
    expect(texts).toEqual(["Let me ", "Let me look.", "False."]);
    expect(steps).toEqual([
      { kind: "tool", tool: "web_fetch", label: "https://ex.com/" },
      {
        kind: "result",
        tool: "web_fetch",
        label: "https://ex.com/",
        isError: false,
        durationMs: 12,
      },
    ]);
  });

  it("rejects with the backend's error, e.g. a skill that isn't installed", async () => {
    const posted = wire();
    const run = ai.agent({ prompt: "x", skills: ["nope"] });
    const c = await lastCall(posted);
    deliver({
      type: "result",
      id: c.id,
      ok: false,
      error: { code: "failed", message: "There's no skill called “nope”." },
    });
    await expect(run).rejects.toMatchObject({
      code: "failed",
      message: expect.stringContaining("nope"),
    });
  });

  it("skills.list asks the backend", async () => {
    const posted = wire();
    const list = skills.list();
    const c = await lastCall(posted);
    expect(c.method).toBe("skills.list");
    deliver({
      type: "result",
      id: c.id,
      ok: true,
      value: [{ name: "web-research", description: "Research.", always: false }],
    });
    await expect(list).resolves.toEqual([
      { name: "web-research", description: "Research.", always: false },
    ]);
  });
});
