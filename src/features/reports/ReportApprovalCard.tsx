import { Bug, ExternalLink, Lightbulb } from "lucide-react";
import { useState } from "react";
import {
  commands,
  type ApprovalDecision,
  type ReportCard,
  type ReportCardOutcome,
  type ToolApprovalRequest,
} from "@/bindings";
import { Markdown } from "@/components/markdown/Markdown";
import { useStreams, type ToolCallView } from "@/features/chat/streams";
import { GitHubSignIn } from "@/features/github/SignIn";
import { Button } from "@/features/mcp/ui";
import { filedNumber, filedUrl } from "@/features/tools/toolView";
import { useAnswerApproval } from "@/features/tools/queries";
import { useT } from "@/i18n";
import { errorMessage } from "@/lib/api";
import { openExternal } from "@/lib/links";
import { SimilarIssues } from "./SimilarIssues";
import { systemText } from "./queries";
import { useReportDialog } from "./store";

/**
 * The `report_issue` card (Phase 31): the whole issue as it will appear, where it goes, that
 * it's public, the account, similar issues (👍 or comment there instead), the attachments to
 * untick, and Send / Edit… / Don't send. It never offers Allow always.
 */
export function ReportApprovalCard({
  request,
  card,
}: {
  request: ToolApprovalRequest;
  card: ReportCard;
}) {
  const t = useT();
  const answer = useAnswerApproval();
  const openReport = useReportDialog((s) => s.openReport);
  const [includeSystem, setIncludeSystem] = useState(card.draft.includeSystem);
  const [includeLogs, setIncludeLogs] = useState(card.draft.includeLogs);
  const [view, setView] = useState<"system" | "logs" | null>(null);
  const [account, setAccount] = useState(card.account);
  const [error, setError] = useState<string | null>(null);
  const id = request.toolUseId;
  const reply = (decision: ApprovalDecision) => {
    useStreams
      .getState()
      .markAnswered(request.conversationId, request.toolUseId, decision !== "deny");
    answer.mutate({ conversationId: request.conversationId, toolUseId: id, decision });
  };
  /** Tells the model what the user did instead, then closes the card. */
  const instead = async (outcome: ReportCardOutcome) => {
    await commands.reportCardOutcome(id, outcome).catch(() => {});
    reply("deny");
  };
  const setTicks = (sys: boolean, logs: boolean) => {
    setIncludeSystem(sys);
    setIncludeLogs(logs);
    void commands.reportCardOptions(id, sys, logs).catch(() => {});
  };
  const draft = { ...card.draft, includeSystem, includeLogs };
  const Icon = card.draft.kind === "bug" ? Bug : Lightbulb;
  const hasLog = card.context.logTail.trim() !== "";
  return (
    <div
      role="group"
      aria-label={t("report.cardAsk")}
      className="flex flex-col gap-3 border-t border-line px-3 pb-3 pt-3"
    >
      <div className="flex items-start gap-2.5">
        <Icon aria-hidden className="mt-0.5 size-4 shrink-0 text-accent" />
        <div className="min-w-0 text-md">
          <p className="text-fg">{t("report.cardAsk")}</p>
          <p className="mt-0.5 text-sm text-fg-muted">
            {t(account ? "report.public" : "report.publicBrowser", { repo: card.repo })}
          </p>
        </div>
      </div>
      <article
        aria-label="The report"
        className="max-h-80 overflow-auto rounded-lg border border-line bg-app px-3 py-2"
      >
        <p className="mb-1 font-semibold text-fg">{card.draft.title}</p>
        <Markdown text={card.draft.body} className="ox-prose select-text text-base" />
      </article>
      <div className="flex flex-col gap-1.5 text-sm">
        <label className="flex items-center gap-2 text-fg">
          <input
            type="checkbox"
            checked={includeSystem}
            onChange={(e) => setTicks(e.target.checked, includeLogs)}
            className="size-4 accent-[var(--ox-accent)]"
          />
          <span className="flex-1">{t("report.includeSystem")}</span>
          <button
            type="button"
            onClick={() => setView((v) => (v === "system" ? null : "system"))}
            className="text-accent hover:underline"
          >
            {t(view === "system" ? "report.hide" : "report.view")}
          </button>
        </label>
        {view === "system" && (
          <pre className="max-h-40 overflow-auto rounded-lg bg-sunken px-3 py-2 font-mono text-xs leading-5 text-fg">
            {systemText(card.context)}
          </pre>
        )}
        {hasLog && (
          <label className="flex items-center gap-2 text-fg">
            <input
              type="checkbox"
              checked={includeLogs}
              onChange={(e) => setTicks(includeSystem, e.target.checked)}
              className="size-4 accent-[var(--ox-accent)]"
            />
            <span className="flex-1">{t("report.includeLogs", { n: card.context.logLines })}</span>
            <button
              type="button"
              onClick={() => setView((v) => (v === "logs" ? null : "logs"))}
              className="text-accent hover:underline"
            >
              {t(view === "logs" ? "report.hide" : "report.view")}
            </button>
          </label>
        )}
        {view === "logs" && (
          <pre className="max-h-56 overflow-auto rounded-lg bg-sunken px-3 py-2 font-mono text-xs leading-5 text-fg">
            {card.context.logTail}
          </pre>
        )}
      </div>
      <SimilarIssues
        t={t}
        found={card.duplicates}
        account={account}
        commentText={card.draft.body}
        onActed={(_notice, action) =>
          void instead(
            action.kind === "upvoted"
              ? { kind: "upvoted", number: action.number }
              : { kind: "commented", number: action.number },
          )
        }
      />
      {!account && (
        <div className="flex flex-col gap-2">
          <p className="text-sm text-fg">{t("report.needAccount")}</p>
          <GitHubSignIn
            label={t("report.signIn")}
            start={() => commands.reportSignInStart()}
            onSignedIn={(a) => setAccount(a.login)}
          />
        </div>
      )}
      <div className="flex flex-wrap items-center justify-end gap-2">
        {account && <span className="mr-auto text-sm text-fg-subtle">@{account}</span>}
        <button
          type="button"
          disabled={answer.isPending}
          onClick={() => reply("deny")}
          className="h-8 rounded-lg px-3 text-sm text-fg-muted hover:bg-hover hover:text-fg disabled:opacity-50"
        >
          {t("report.cardDontSend")}
        </button>
        <button
          type="button"
          disabled={answer.isPending}
          onClick={() => {
            openReport(card.draft.kind, {
              title: card.draft.title,
              body: card.draft.body,
              includeSystem,
              includeLogs,
              chatId: request.conversationId,
            });
            void instead({ kind: "edited" });
          }}
          className="h-8 rounded-lg border border-line-strong px-3 text-sm text-fg hover:bg-hover disabled:opacity-50"
        >
          {t("report.cardEdit")}
        </button>
        {account ? (
          <button
            type="button"
            autoFocus
            disabled={answer.isPending}
            onClick={() => reply("allowOnce")}
            className="h-8 rounded-lg bg-fg px-3 text-sm font-medium text-app disabled:opacity-50"
          >
            {t("report.cardSend")}
          </button>
        ) : (
          <Button
            primary
            onClick={() => {
              setError(null);
              void commands
                .reportOpenUrl(draft, card.context)
                .then((r) =>
                  r.status === "ok"
                    ? instead({ kind: "openedOnGitHub" })
                    : setError(r.error.message),
                )
                .catch((e: unknown) => setError(errorMessage(e)));
            }}
          >
            <ExternalLink /> {t("report.openOnGitHub")}
          </Button>
        )}
      </div>
      {(error ?? answer.error) && (
        <p role="alert" className="text-sm text-danger">
          {error ?? errorMessage(answer.error)}
        </p>
      )}
    </div>
  );
}

/** “Open #42 on GitHub” under a `report_issue` call that filed an issue. */
export function FiledReportLink({ call }: { call: ToolCallView }) {
  const t = useT();
  const n = filedNumber(call);
  const url = filedUrl(call);
  if (n === null || !url) return null;
  return (
    <div className="border-t border-line px-3 py-2">
      <button
        type="button"
        onClick={() => openExternal(url)}
        className="inline-flex items-center gap-1.5 text-sm text-accent hover:underline"
      >
        <ExternalLink aria-hidden className="size-3.5" /> {t("report.openIssue", { n })}
      </button>
    </div>
  );
}
