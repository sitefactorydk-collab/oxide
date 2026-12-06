import { LoaderCircle } from "lucide-react";
import { errorMessage } from "@/lib/api";
import { cn } from "@/lib/cn";
import { diffCounts, fileDiffRows } from "./lineDiff";
import { useFileDiff } from "./queries";

/** A changed file: the version last pushed to GitHub against the app's (read when opened). */
export function FileDiff({ appId, path }: { appId: string; path: string }) {
  const { data, error, isPending } = useFileDiff(appId, path);
  if (isPending) {
    return (
      <p className="flex items-center gap-2 px-6 py-1 text-xs text-fg-muted">
        <LoaderCircle className="size-3.5 animate-spin" /> Reading the pushed version…
      </p>
    );
  }
  if (error) return <p className="px-6 py-1 text-xs text-danger">{errorMessage(error)}</p>;
  if (data.binary) {
    return <p className="px-6 py-1 text-xs text-fg-muted">A binary file: no diff to show.</p>;
  }
  const rows = fileDiffRows(data.before, data.after);
  const { added, removed } = diffCounts(rows);
  return (
    <div className="ml-5 flex flex-col gap-1 pb-2">
      <div className="flex gap-2 text-xs">
        <span className="text-success">+{added}</span>
        <span className="text-danger">−{removed}</span>
      </div>
      <pre
        aria-label={`Changes to ${path}`}
        className="max-h-80 overflow-auto rounded-lg bg-sunken py-2 font-mono text-xs leading-5"
      >
        {rows.length === 0 && <div className="px-3 text-fg-muted">No changes in the text.</div>}
        {rows.map((r, i) => (
          <div
            key={i}
            data-diff={r.kind}
            className={cn(
              "whitespace-pre-wrap break-words px-3",
              r.kind === "hunk"
                ? "mt-1 text-fg-subtle first:mt-0"
                : r.kind === "add"
                  ? "bg-success/10 text-success"
                  : r.kind === "remove"
                    ? "bg-danger-soft text-danger"
                    : "text-fg-muted",
            )}
          >
            {r.kind === "hunk"
              ? `@@ ${r.text} @@`
              : `${r.kind === "add" ? "+" : r.kind === "remove" ? "-" : " "}${r.text || " "}`}
          </div>
        ))}
      </pre>
    </div>
  );
}
