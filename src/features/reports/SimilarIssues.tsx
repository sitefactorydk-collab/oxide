import { ExternalLink, LoaderCircle, MessageSquare, ThumbsUp } from "lucide-react";
import { useState } from "react";
import { commands, type ReportDuplicate, type ReportDuplicates } from "@/bindings";
import { Button } from "@/features/mcp/ui";
import type { T } from "@/i18n";
import { errorMessage } from "@/lib/api";
import { openExternal } from "@/lib/links";

/**
 * “These look similar”: existing issues with their state, comments and 👍, and what to do
 * instead of a new issue (a 👍, a comment), or “None of these”.
 */
export function SimilarIssues({
  t,
  found,
  account,
  commentText,
  onDismiss,
  onActed,
}: {
  t: T;
  found: ReportDuplicates;
  /** The account to react or comment as; `null`: not signed in (only Open is offered). */
  account: string | null;
  /** What “Add a comment instead” starts with. */
  commentText: string;
  onDismiss?: () => void;
  /** After a 👍 or a comment: what was done, and on which issue. */
  onActed: (notice: string, action: { kind: "upvoted" | "commented"; number: number }) => void;
}) {
  if (found.problem) {
    return <p className="text-sm text-fg-subtle">{found.problem}</p>;
  }
  if (found.items.length === 0) return null;
  return (
    <section aria-label={t("report.similar")} className="flex flex-col gap-2">
      <h3 className="text-sm font-medium text-fg">{t("report.similar")}</h3>
      <p className="text-sm text-fg-muted">{t("report.similarHint")}</p>
      <ul className="flex flex-col gap-2">
        {found.items.map((d) => (
          <SimilarIssue
            key={d.number}
            t={t}
            issue={d}
            account={account}
            commentText={commentText}
            onActed={onActed}
          />
        ))}
      </ul>
      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          className="self-start text-sm text-fg-muted hover:text-fg hover:underline"
        >
          {t("report.noneOfThese")}
        </button>
      )}
    </section>
  );
}

function SimilarIssue({
  t,
  issue,
  account,
  commentText,
  onActed,
}: {
  t: T;
  issue: ReportDuplicate;
  account: string | null;
  commentText: string;
  onActed: (notice: string, action: { kind: "upvoted" | "commented"; number: number }) => void;
}) {
  const [commenting, setCommenting] = useState(false);
  const [text, setText] = useState(commentText);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = (
    f: () => Promise<{ status: "ok" } | { status: "error"; error: { message: string } }>,
    done: () => void,
  ) => {
    setBusy(true);
    setError(null);
    void f()
      .then((r) => (r.status === "ok" ? done() : setError(r.error.message)))
      .catch((e: unknown) => setError(errorMessage(e)))
      .finally(() => setBusy(false));
  };
  return (
    <li
      aria-label={`#${issue.number} ${issue.title}`}
      className="flex flex-col gap-2 rounded-lg border border-line bg-raised px-3 py-2"
    >
      <div className="flex items-start gap-2">
        <span className="min-w-0 flex-1 text-md text-fg">
          <span className="text-fg-subtle">#{issue.number}</span> {issue.title}
        </span>
        <span
          className={
            issue.state === "open"
              ? "shrink-0 rounded bg-accent-soft px-1.5 py-0.5 text-xs text-fg"
              : "shrink-0 rounded bg-sunken px-1.5 py-0.5 text-xs text-fg-muted"
          }
        >
          {t(issue.state === "open" ? "report.stateOpen" : "report.stateClosed")}
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-3 text-xs text-fg-subtle">
        <span className="inline-flex items-center gap-1">
          <MessageSquare aria-hidden className="size-3.5" /> {issue.comments}
        </span>
        <span className="inline-flex items-center gap-1">
          <ThumbsUp aria-hidden className="size-3.5" /> {issue.thumbsUp}
        </span>
        {issue.similarityNote && <span className="italic">{issue.similarityNote}</span>}
      </div>
      <div className="flex flex-wrap gap-2">
        {account && (
          <>
            <Button
              disabled={busy}
              onClick={() =>
                run(
                  () => commands.reportUpvote(issue.number, account),
                  () =>
                    onActed(t("report.upvoted", { n: issue.number }), {
                      kind: "upvoted",
                      number: issue.number,
                    }),
                )
              }
            >
              {busy && !commenting ? <LoaderCircle className="animate-spin" /> : null}
              {t("report.upvote")}
            </Button>
            <Button disabled={busy} onClick={() => setCommenting((c) => !c)}>
              {t("report.commentInstead")}
            </Button>
          </>
        )}
        <Button onClick={() => openExternal(issue.url)}>
          <ExternalLink /> {t("report.open")}
        </Button>
      </div>
      {commenting && account && (
        <div className="flex flex-col gap-2">
          <textarea
            aria-label={`Comment on #${issue.number}`}
            rows={4}
            value={text}
            onChange={(e) => setText(e.target.value)}
            className="w-full resize-y rounded-lg border border-line bg-app px-3 py-2 text-sm leading-5 text-fg outline-none focus:border-accent"
          />
          <Button
            primary
            disabled={busy || !text.trim()}
            onClick={() =>
              run(
                () => commands.reportComment(issue.number, text, account),
                () =>
                  onActed(t("report.commented", { n: issue.number }), {
                    kind: "commented",
                    number: issue.number,
                  }),
              )
            }
          >
            {t("report.commentSend")}
          </Button>
        </div>
      )}
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
    </li>
  );
}
