import type { ClaimCheckSegment } from "@/features/tools/toolView";

/** The block's one line: what the check found, is doing, or why it couldn't run. */
export function claimCheckTitle(check: ClaimCheckSegment): string {
  if (check.checking) return "Claim check: looking at what this reply wrote…";
  if (check.error) return "Claim check couldn't run";
  const n = check.findings.length;
  if (n === 0) return "Claim check: nothing to look at";
  return `Claim check: ${n} claim${n === 1 ? "" : "s"} to look at`;
}
