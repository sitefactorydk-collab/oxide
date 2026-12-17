// The usage tooltip's time split (Phase 46f).
import { describe, expect, it } from "vitest";
import type { Usage } from "@/bindings";
import { usageTimeText } from "./usageTime";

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
  ...u,
});

describe("where a reply's time went", () => {
  it("names every part, with other when it's over a tenth of the reply", () => {
    expect(
      usageTimeText(
        usage({
          replyMs: 1_080_000,
          modelMs: 522_000,
          toolMs: 50_000,
          approvalMs: 120_000,
          prepareMs: 60_000,
        }),
      ),
    ).toBe(
      "18 min in all: 8 min 42 s model, 50 s tools, 2 min waiting for approval, 1 min preparing requests, 5 min 28 s other",
    );
  });
  it("leaves out other at a tenth or less, and approval and preparation when there were none", () => {
    expect(usageTimeText(usage({ replyMs: 100_000, modelMs: 80_000, toolMs: 10_000 }))).toBe(
      "1 min 40 s in all: 1 min 20 s model, 10 s tools",
    );
    expect(
      usageTimeText(usage({ replyMs: 100_000, modelMs: 79_000, toolMs: 10_000, prepareMs: 50 })),
    ).toBe("1 min 40 s in all: 1 min 19 s model, 10 s tools, 11 s other");
  });
  it("says nothing for replies saved before the split", () => {
    expect(usageTimeText(usage({ modelMs: 5_000 }))).toBeNull();
  });
});
