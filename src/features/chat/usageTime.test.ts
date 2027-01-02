// What a reply's info button shows: tokens, speed and the time split (Phase 46f).
import { describe, expect, it } from "vitest";
import type { Usage } from "@/bindings";
import {
  formatSpeed,
  prefillPerSecond,
  timeToFirstToken,
  tokensPerSecond,
  usageSections,
  usageText,
} from "./usageTime";

const usage = (u: Partial<Usage>): Usage => ({
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  steps: 10,
  modelMs: 0,
  firstTokenMs: 0,
  slowestStepMs: 0,
  replyMs: 0,
  toolMs: 0,
  approvalMs: 0,
  prepareMs: 0,
  reviewInputTokens: 0,
  reviewOutputTokens: 0,
  reviewMs: 0,
  ttftMs: 0,
  prefillTokens: 0,
  prefillMs: 0,
  ...u,
});

const rows = (u: Partial<Usage>, title: string) =>
  usageSections(usage(u), "endTurn")
    .find((s) => s.title === title)
    ?.rows.map((r) => `${r.part ? "- " : ""}${r.label}: ${r.value}`);

describe("output speed", () => {
  const reply = usage({ outputTokens: 1_093, modelMs: 222_000, firstTokenMs: 200_000 });
  it("counts only the time the model was writing", () => {
    expect(tokensPerSecond(reply, "endTurn")).toBeCloseTo(49.68, 2);
  });
  it("is left out when it can't be told", () => {
    // Cut short: the last step's tokens were never reported.
    expect(tokensPerSecond(reply, "stopped")).toBeNull();
    expect(tokensPerSecond(reply, "error")).toBeNull();
    // Saved before Oxide timed replies.
    expect(tokensPerSecond(usage({ steps: 0, outputTokens: 50 }), "endTurn")).toBeNull();
    // The whole answer came in one piece.
    expect(
      tokensPerSecond(usage({ outputTokens: 500, modelMs: 9_000, firstTokenMs: 8_990 }), "endTurn"),
    ).toBeNull();
    expect(tokensPerSecond(usage({ modelMs: 9_000, firstTokenMs: 1_000 }), "endTurn")).toBeNull();
  });
  it("has a decimal below 100", () => {
    expect(formatSpeed(7.04)).toBe("7.0 tok/s");
    expect(formatSpeed(99.96)).toBe("100 tok/s");
    expect(formatSpeed(1_234.5)).toBe("1,235 tok/s");
  });
});

describe("prefill speed and time to first token", () => {
  it("counts the tokens read, in the steps that tell", () => {
    expect(prefillPerSecond(usage({ prefillTokens: 26_606, prefillMs: 200_000 }))).toBeCloseTo(
      133.03,
      2,
    );
    // Not told, or hardly anything to read.
    expect(prefillPerSecond(usage({ inputTokens: 9_000, firstTokenMs: 9_000 }))).toBeNull();
    expect(prefillPerSecond(usage({ prefillTokens: 40, prefillMs: 300 }))).toBeNull();
  });
  it("knows an older reply's first token only when it took one step", () => {
    const older = { modelMs: 9_000, firstTokenMs: 4_000 };
    expect(timeToFirstToken(usage({ ...older, steps: 1 }))).toBe(4_000);
    expect(timeToFirstToken(usage({ ...older, steps: 3 }))).toBeNull();
    expect(timeToFirstToken(usage({ ...older, steps: 3, ttftMs: 1_500 }))).toBe(1_500);
    // Stopped before it wrote anything.
    expect(timeToFirstToken(usage({ steps: 1, modelMs: 900, firstTokenMs: 900 }))).toBeNull();
  });
  it("has its own section, left out when nothing is known", () => {
    expect(
      rows(
        {
          outputTokens: 1_093,
          modelMs: 222_000,
          firstTokenMs: 200_000,
          ttftMs: 158_000,
          prefillTokens: 26_606,
          prefillMs: 200_000,
        },
        "Speed",
      ),
    ).toEqual(["Time to first token: 2 min 38 s", "Prefill: 133 tok/s", "Output: 49.7 tok/s"]);
    expect(rows({ steps: 0, outputTokens: 5 }, "Speed")).toBeUndefined();
  });
});

describe("a reply's tokens", () => {
  it("names the cache only when it was used", () => {
    expect(rows({ inputTokens: 1_200, outputTokens: 30 }, "Tokens")).toEqual([
      "Input: 1,200",
      "Output: 30",
    ]);
    expect(
      rows(
        { inputTokens: 1_200, outputTokens: 30, cacheReadTokens: 900, cacheWriteTokens: 100 },
        "Tokens",
      ),
    ).toEqual(["Input: 1,200", "Read from cache: 900", "Written to cache: 100", "Output: 30"]);
  });
});

describe("where a reply's time went", () => {
  it("names every part, with other when it's over a tenth of the reply", () => {
    expect(
      rows(
        {
          replyMs: 1_080_000,
          modelMs: 522_000,
          firstTokenMs: 400_000,
          slowestStepMs: 90_000,
          toolMs: 50_000,
          approvalMs: 120_000,
          prepareMs: 60_000,
        },
        "Time",
      ),
    ).toEqual([
      "Total: 18 min",
      "Model, 10 steps: 8 min 42 s",
      "- Before the first words: 6 min 40 s",
      "- Writing: 2 min 2 s",
      "- Slowest step: 1 min 30 s",
      "Tools: 50 s",
      "Waiting for approval: 2 min",
      "Preparing requests: 1 min",
      "Other: 5 min 28 s",
    ]);
  });
  it("leaves out what there was none of, and the slowest of one step", () => {
    expect(
      rows(
        { steps: 1, replyMs: 90_000, modelMs: 85_000, firstTokenMs: 60_000, prepareMs: 50 },
        "Time",
      ),
    ).toEqual([
      "Total: 1 min 30 s",
      "Model: 1 min 25 s",
      "- Before the first words: 1 min",
      "- Writing: 25 s",
    ]);
  });
  it("says nothing for replies saved before Oxide timed them", () => {
    expect(rows({ steps: 0 }, "Time")).toBeUndefined();
  });
});

it("has the claim check apart, and reads out in one line", () => {
  const sections = usageSections(
    usage({
      steps: 0,
      inputTokens: 10,
      outputTokens: 5,
      reviewInputTokens: 2_000,
      reviewOutputTokens: 40,
      reviewMs: 3_000,
    }),
    null,
  );
  expect(usageText(sections)).toBe(
    "Tokens: Input 10, Output 5. Claim check: Input 2,000, Output 40, Time 3.0 s",
  );
});
