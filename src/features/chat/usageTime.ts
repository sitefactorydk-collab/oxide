// What a reply's info button shows: its tokens, its speed and where its time went (Phase 46f).
import type { StopReason, Usage } from "@/bindings";
import { formatDuration } from "@/lib/time";

export interface UsageRow {
  label: string;
  value: string;
  /** A part of the row above it. */
  part?: boolean;
}

export interface UsageSection {
  title: string;
  rows: UsageRow[];
}

const number = new Intl.NumberFormat("en-US");

/** A duration without a trailing "0 s" ("18 min", not "18 min 0 s"). */
const short = (ms: number) => formatDuration(ms).replace(/ 0 s$/, "");

/** Less writing time than this means the answer came in one piece: no speed to measure. */
const MIN_WRITING_MS = 250;

/**
 * Output tokens (thinking and tool calls included) per second of writing: the model's time after
 * each step's first output, so reading the prompt doesn't count. Null when it can't be told: no
 * times saved, an answer that came in one piece, or a reply that was cut short, whose last step
 * has no token count.
 */
export function tokensPerSecond(usage: Usage, stopReason: StopReason | null): number | null {
  if (stopReason === "stopped" || stopReason === "error") return null;
  const writing = usage.modelMs - usage.firstTokenMs;
  if (!usage.outputTokens || writing < MIN_WRITING_MS) return null;
  return usage.outputTokens / (writing / 1000);
}

/** With less than this to read, the time is mostly the request itself: no speed to measure. */
const MIN_PREFILL_TOKENS = 256;

/**
 * Prompt tokens read per second until the first token (the prefill), without those from the
 * cache. Null when the server doesn't tell them apart, for replies saved before Oxide kept them,
 * and when there was hardly anything to read.
 */
export function prefillPerSecond(usage: Usage): number | null {
  if (usage.prefillTokens < MIN_PREFILL_TOKENS || !usage.prefillMs) return null;
  return usage.prefillTokens / (usage.prefillMs / 1000);
}

/**
 * Time to first token: the first step's wait, in ms. Replies saved before Oxide kept it have it
 * only when they took one step (and wrote something).
 */
export function timeToFirstToken(usage: Usage): number | null {
  if (usage.ttftMs) return usage.ttftMs;
  if (usage.steps === 1 && usage.firstTokenMs < usage.modelMs) return usage.firstTokenMs;
  return null;
}

/** "49.7 tok/s", "128 tok/s". */
export function formatSpeed(perSecond: number): string {
  return `${perSecond < 99.95 ? perSecond.toFixed(1) : number.format(Math.round(perSecond))} tok/s`;
}

/**
 * The rows, by section. Rows with nothing to tell are left out: replies saved before Oxide timed
 * them have only tokens. "Other" (not model, tool, approval or preparation time) is named only
 * when it's over a tenth of the reply.
 */
export function usageSections(usage: Usage, stopReason: StopReason | null): UsageSection[] {
  const tokens: UsageRow[] = [{ label: "Input", value: number.format(usage.inputTokens) }];
  if (usage.cacheReadTokens)
    tokens.push({ label: "Read from cache", value: number.format(usage.cacheReadTokens) });
  if (usage.cacheWriteTokens)
    tokens.push({ label: "Written to cache", value: number.format(usage.cacheWriteTokens) });
  tokens.push({ label: "Output", value: number.format(usage.outputTokens) });
  const sections: UsageSection[] = [{ title: "Tokens", rows: tokens }];

  const speed: UsageRow[] = [];
  const ttft = timeToFirstToken(usage);
  if (ttft !== null) speed.push({ label: "Time to first token", value: short(ttft) });
  const prefill = prefillPerSecond(usage);
  if (prefill !== null) speed.push({ label: "Prefill", value: formatSpeed(prefill) });
  const output = tokensPerSecond(usage, stopReason);
  if (output !== null) speed.push({ label: "Output", value: formatSpeed(output) });
  if (speed.length > 0) sections.push({ title: "Speed", rows: speed });

  const time: UsageRow[] = [];
  if (usage.replyMs > 0) time.push({ label: "Total", value: short(usage.replyMs) });
  if (usage.steps > 0) {
    time.push(
      {
        label: usage.steps === 1 ? "Model" : `Model, ${usage.steps} steps`,
        value: short(usage.modelMs),
      },
      { label: "Before the first words", value: short(usage.firstTokenMs), part: true },
      {
        label: "Writing",
        value: short(usage.modelMs - usage.firstTokenMs),
        part: true,
      },
    );
    if (usage.steps > 1)
      time.push({ label: "Slowest step", value: short(usage.slowestStepMs), part: true });
  }
  if (usage.toolMs > 0) time.push({ label: "Tools", value: short(usage.toolMs) });
  if (usage.approvalMs > 0)
    time.push({ label: "Waiting for approval", value: short(usage.approvalMs) });
  if (usage.prepareMs >= 100)
    time.push({ label: "Preparing requests", value: short(usage.prepareMs) });
  const other = usage.replyMs - usage.modelMs - usage.toolMs - usage.approvalMs - usage.prepareMs;
  if (usage.replyMs > 0 && other > usage.replyMs / 10)
    time.push({ label: "Other", value: short(other) });
  if (time.length > 0) sections.push({ title: "Time", rows: time });

  // The claim reviewer's own request (Phase 47).
  if (usage.reviewMs > 0)
    sections.push({
      title: "Claim check",
      rows: [
        { label: "Input", value: number.format(usage.reviewInputTokens) },
        { label: "Output", value: number.format(usage.reviewOutputTokens) },
        { label: "Time", value: short(usage.reviewMs) },
      ],
    });
  return sections;
}

/** The same in one line, for screen readers. */
export function usageText(sections: UsageSection[]): string {
  return sections
    .map((s) => `${s.title}: ${s.rows.map((r) => `${r.label} ${r.value}`).join(", ")}`)
    .join(". ");
}
