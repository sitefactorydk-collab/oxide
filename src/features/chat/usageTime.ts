// Where a reply's time went (Phase 46f): the usage tooltip's time split.
import type { Usage } from "@/bindings";
import { formatDuration } from "@/lib/time";

/** A duration without a trailing "0 s" ("18 min", not "18 min 0 s"). */
const short = (ms: number) => formatDuration(ms).replace(/ 0 s$/, "");

/**
 * "18 min in all: 8 min 42 s model, 50 s tools, 2 min waiting for approval, 1 min preparing
 * requests, 5 min other", or null for replies saved before Oxide split the time. Approval and
 * preparation are named when there was any; "other" (what isn't model, tool, approval or
 * preparation time) only when it's over a tenth of the reply.
 */
export function usageTimeText(usage: Usage): string | null {
  if (!usage.replyMs) return null;
  const parts = [`${short(usage.modelMs)} model`, `${short(usage.toolMs)} tools`];
  if (usage.approvalMs > 0) parts.push(`${short(usage.approvalMs)} waiting for approval`);
  if (usage.prepareMs >= 100) parts.push(`${short(usage.prepareMs)} preparing requests`);
  const other = usage.replyMs - usage.modelMs - usage.toolMs - usage.approvalMs - usage.prepareMs;
  if (other > usage.replyMs / 10) parts.push(`${short(other)} other`);
  return `${short(usage.replyMs)} in all: ${parts.join(", ")}`;
}
