import type { KnowledgeFile, KnowledgeKind, ProjectKnowledge } from "@/bindings";

/** "1.2k", "12k", "950". */
export function formatTokens(n: number): string {
  if (n < 1000) return String(n);
  const k = n / 1000;
  return `${k < 10 ? k.toFixed(1).replace(/\.0$/, "") : Math.round(k)}k`;
}

/** Share of the knowledge budget the files use, 0–100 (can't exceed 100 on the bar). */
export function budgetPercent(k: Pick<ProjectKnowledge, "totalTokens" | "budgetTokens">): number {
  if (k.budgetTokens <= 0) return 100;
  return Math.min(100, Math.round((k.totalTokens / k.budgetTokens) * 100));
}

/** The line under the knowledge bar. */
export function knowledgeSummary(k: ProjectKnowledge): string {
  switch (k.mode) {
    case "empty":
      return "No files yet. Add documents, code or notes for chats in this project to use.";
    case "full":
      return `${budgetPercent(k)}% of the knowledge budget. Chats get every file in full.`;
    case "index": {
      const { count: marked, tokens, fit } = alwaysIncluded(k);
      const always =
        marked === 0
          ? ""
          : fit
            ? ` ${count(marked, "file")} always in full (${formatTokens(tokens)} tokens).`
            : ` The ${count(marked, "file")} marked “always” are too large to all go in full.`;
      return `More than the knowledge budget (${formatTokens(k.totalTokens)} of ${formatTokens(
        k.budgetTokens,
      )} tokens). Chats get an index and open the files they need.${always}`;
    }
  }
}

/** The files marked to go into every chat in full, and whether they fit the budget. */
function alwaysIncluded(k: ProjectKnowledge) {
  const marked = k.files.filter((f) => f.always);
  const tokens = marked.reduce((n, f) => n + f.tokens, 0);
  return { count: marked.length, tokens, fit: tokens <= k.budgetTokens };
}

/** "1 file", "12 files". */
export function count(n: number, one: string, many = `${one}s`): string {
  return `${n.toLocaleString()} ${n === 1 ? one : many}`;
}

/** "12 files · 1 linked folder"; empty when there is nothing. */
export function contextCounts(files: number, folders: number): string {
  return [files > 0 && count(files, "file"), folders > 0 && count(folders, "linked folder")]
    .filter(Boolean)
    .join(" · ");
}

/** "0.4 kB", "128.2 kB", "1.9 MB" (from the characters of stored text). */
export function formatSize(chars: number): string {
  if (chars >= 999_950) return `${(chars / 1_000_000).toFixed(1)} MB`;
  return `${Math.max(0.1, chars / 1000).toFixed(1)} kB`;
}

const KIND_LABELS: Record<KnowledgeKind, string> = { text: "Text", pdf: "PDF", note: "Note" };

/** "PDF · 12 pages · ~3.4k tokens". */
export function fileDetails(f: Pick<KnowledgeFile, "kind" | "pages" | "tokens">): string {
  return [
    KIND_LABELS[f.kind],
    f.pages && count(f.pages, "page"),
    `~${formatTokens(f.tokens)} tokens`,
  ]
    .filter(Boolean)
    .join(" · ");
}
