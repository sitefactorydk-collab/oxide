import { useQueryClient } from "@tanstack/react-query";
import { Bug, Check, Copy, ExternalLink, Lightbulb, LoaderCircle, Undo2, X } from "lucide-react";
import { Dialog } from "radix-ui";
import { useEffect, useState } from "react";
import { useLocation } from "react-router";
import {
  commands,
  type ReportContext,
  type ReportDraft,
  type ReportDuplicates,
  type ReportKind,
  type SentReport,
} from "@/bindings";
import { IconButton } from "@/components/ui/IconButton";
import { GitHubSignIn } from "@/features/github/SignIn";
import { Button, inputClass } from "@/features/mcp/ui";
import { useNewChatModel } from "@/features/models/queries";
import { useT, type T } from "@/i18n";
import { errorMessage } from "@/lib/api";
import { cn } from "@/lib/cn";
import { openExternal } from "@/lib/links";
import { useCopy } from "@/lib/useCopy";
import { SimilarIssues } from "./SimilarIssues";
import {
  modelName,
  reportKeys,
  systemText,
  useReportContext,
  useReportPreview,
  useReportTarget,
  useSendReport,
  useWriteUp,
} from "./queries";
import { chatIdOf, useReportDialog } from "./store";

/**
 * Report a bug or request a feature (Phase 31): a rough description, written up with AI if
 * wanted, similar issues, what's attached (each part viewable and untickable), the public
 * notice, then Send as the signed-in GitHub account — or, signed out, sign in right here or
 * open a pre-filled issue on github.com.
 */
export function ReportDialog() {
  const open = useReportDialog((s) => s.open);
  const session = useReportDialog((s) => s.session);
  const close = useReportDialog((s) => s.close);
  const t = useT();
  return (
    <Dialog.Root open={open} onOpenChange={(o) => !o && close()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-overlay" />
        <Dialog.Content
          aria-describedby={undefined}
          className="ox-pop fixed left-1/2 top-[6vh] z-50 flex max-h-[88vh] w-[min(680px,calc(100vw-48px))] -translate-x-1/2 flex-col rounded-2xl border border-line bg-app shadow-lg outline-none"
        >
          {open && <ReportForm key={session} t={t} onClose={close} />}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function ReportForm({ t, onClose }: { t: T; onClose: () => void }) {
  const initialKind = useReportDialog((s) => s.kind);
  const prefill = useReportDialog((s) => s.prefill);
  const session = useReportDialog((s) => s.session);
  const location = useLocation();
  const chatId = prefill.chatId !== undefined ? prefill.chatId : chatIdOf(location.pathname);
  const [kind, setKind] = useState<ReportKind>(initialKind);
  const [description, setDescription] = useState(prefill.description ?? "");
  // Title and body appear once the report is written up (or written by hand).
  const written = prefill.title !== undefined || prefill.body !== undefined;
  const [stage, setStage] = useState<"describe" | "edit">(written ? "edit" : "describe");
  const [title, setTitle] = useState(prefill.title ?? "");
  const [body, setBody] = useState(prefill.body ?? "");
  const [writtenBy, setWrittenBy] = useState<string | null>(null);
  const [includeSystem, setIncludeSystem] = useState(prefill.includeSystem ?? true);
  const [includeLogs, setIncludeLogs] = useState(prefill.includeLogs ?? true);
  const [dupesDone, setDupesDone] = useState(false);
  // The title the similar issues were looked up for (searched again after it changes).
  const [searchedTitle, setSearchedTitle] = useState("");
  const [sent, setSent] = useState<SentReport | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [account, setAccount] = useState<string | null>(null);
  const [model] = useNewChatModel();
  const context = useReportContext(chatId, session);
  const target = useReportTarget(session);
  const writeUp = useWriteUp();
  const send = useSendReport();
  const qc = useQueryClient();
  const accounts = target.data?.accounts ?? [];
  const repo = target.data?.repo ?? "";
  const login = account && accounts.includes(account) ? account : (accounts[0] ?? null);
  const draft: ReportDraft = { kind, title, body, includeSystem, includeLogs };
  const ctx: ReportContext | undefined = context.data;

  const runWriteUp = () => {
    setError(null);
    writeUp.mutate(
      { kind, description, model },
      {
        onSuccess: (w) => {
          setTitle(w.title);
          setBody(w.body);
          setWrittenBy(modelName(w.model));
          setStage("edit");
        },
        onError: (e) => setError(errorMessage(e)),
      },
    );
  };

  const doSend = () => {
    if (!ctx) return;
    setError(null);
    send.mutate(
      { draft, context: ctx, account: login },
      {
        onSuccess: setSent,
        onError: (e) => {
          setError(errorMessage(e));
          // A sign-in that stopped working: show the signed-out choices.
          void qc.invalidateQueries({ queryKey: reportKeys.target });
        },
      },
    );
  };

  const Icon = kind === "bug" ? Bug : Lightbulb;
  return (
    <>
      <div className="flex items-center justify-between gap-3 border-b border-line px-6 py-4">
        <Dialog.Title className="flex items-center gap-2 font-serif text-xl font-normal text-fg">
          <Icon aria-hidden className="size-5 text-accent" />
          {t(kind === "bug" ? "report.title.bug" : "report.title.feature")}
        </Dialog.Title>
        <Dialog.Close asChild>
          <IconButton tooltip={false} size="sm" label={t("report.close")}>
            <X className="size-4" />
          </IconButton>
        </Dialog.Close>
      </div>
      {sent ? (
        <div className="flex flex-col gap-3 px-6 py-6" role="status">
          <p className="text-lg text-fg">{t("report.sent", { n: sent.number })}</p>
          <p className="text-sm text-fg-muted">{t("report.sentHint")}</p>
          <div className="flex gap-2">
            <Button primary onClick={() => openExternal(sent.url)}>
              <ExternalLink /> {t("report.openOnGitHub")}
            </Button>
            <Button onClick={onClose}>{t("report.close")}</Button>
          </div>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-6 py-5">
          <div role="radiogroup" aria-label={t("report.kind")} className="flex gap-2">
            {(["bug", "feature"] as const).map((k) => (
              <button
                key={k}
                type="button"
                role="radio"
                aria-checked={kind === k}
                onClick={() => {
                  setKind(k);
                  setDupesDone(false);
                }}
                className={cn(
                  "h-8 rounded-lg border px-3 text-sm transition-colors",
                  kind === k
                    ? "border-accent text-fg ring-2 ring-accent-soft"
                    : "border-line text-fg-muted hover:border-line-strong hover:text-fg",
                )}
              >
                {t(k === "bug" ? "report.kind.bug" : "report.kind.feature")}
              </button>
            ))}
          </div>

          {stage === "describe" ? (
            <section className="flex flex-col gap-2">
              <label htmlFor="report-description" className="text-sm font-medium text-fg-muted">
                {t(kind === "bug" ? "report.describe.bug" : "report.describe.feature")}
              </label>
              <textarea
                id="report-description"
                autoFocus
                rows={6}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder={t(
                  kind === "bug" ? "report.placeholder.bug" : "report.placeholder.feature",
                )}
                className="w-full resize-y rounded-lg border border-line bg-raised px-3 py-2 text-md leading-6 text-fg outline-none focus:border-accent"
              />
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  primary
                  disabled={!description.trim() || !model || writeUp.isPending}
                  onClick={runWriteUp}
                >
                  {writeUp.isPending ? (
                    <>
                      <LoaderCircle className="animate-spin" /> {t("report.writingUp")}
                    </>
                  ) : (
                    t("report.writeUp")
                  )}
                </Button>
                <Button
                  disabled={!description.trim() || writeUp.isPending}
                  onClick={() => {
                    setBody(description);
                    setTitle(description.trim().split("\n")[0]?.slice(0, 80) ?? "");
                    setWrittenBy(null);
                    setStage("edit");
                  }}
                >
                  {t("report.writeMyself")}
                </Button>
                {model && <span className="text-xs text-fg-subtle">{modelName(model)}</span>}
              </div>
              {!model && <p className="text-sm text-fg-subtle">{t("report.noModel")}</p>}
            </section>
          ) : (
            <section className="flex flex-col gap-3">
              {writtenBy && (
                <div className="flex items-center gap-2 text-sm text-fg-muted">
                  <span className="min-w-0 flex-1">
                    {t("report.writtenBy", { model: writtenBy })}
                  </span>
                  <Button
                    onClick={() => {
                      setStage("describe");
                      setWrittenBy(null);
                      setDupesDone(false);
                    }}
                  >
                    <Undo2 /> {t("report.undo")}
                  </Button>
                </div>
              )}
              <label className="flex flex-col gap-1.5 text-sm font-medium text-fg-muted">
                {t("report.titleLabel")}
                <input
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  onBlur={() => {
                    if (title.trim() !== searchedTitle) {
                      setSearchedTitle(title.trim());
                      setDupesDone(false);
                    }
                  }}
                  className={inputClass}
                />
              </label>
              <label className="flex flex-col gap-1.5 text-sm font-medium text-fg-muted">
                {t("report.bodyLabel")}
                <textarea
                  rows={10}
                  value={body}
                  onChange={(e) => setBody(e.target.value)}
                  className="w-full resize-y rounded-lg border border-line bg-raised px-3 py-2 font-mono text-sm leading-5 text-fg outline-none focus:border-accent"
                />
              </label>
              {title.trim() && !dupesDone && (
                <SimilarIssuesFor
                  key={searchedTitle}
                  kind={kind}
                  title={title}
                  body={body}
                  model={model}
                  account={login}
                  t={t}
                  onDone={(n) => {
                    setDupesDone(true);
                    setNotice(n);
                  }}
                />
              )}
              {notice && (
                <p role="status" className="text-sm text-success">
                  {notice}
                </p>
              )}
            </section>
          )}

          {ctx && (
            <Included
              t={t}
              ctx={ctx}
              includeSystem={includeSystem}
              includeLogs={includeLogs}
              setIncludeSystem={setIncludeSystem}
              setIncludeLogs={setIncludeLogs}
              draft={draft}
              showWhole={stage === "edit"}
            />
          )}

          {error && (
            <p role="alert" className="text-sm text-danger">
              {error}
            </p>
          )}
        </div>
      )}
      {!sent && (
        <Footer
          t={t}
          repo={repo}
          accounts={accounts}
          login={login}
          setAccount={setAccount}
          canSend={stage === "edit" && !!title.trim() && !!body.trim() && !!ctx}
          sending={send.isPending}
          onSend={doSend}
          draft={draft}
          ctx={ctx}
          onSignedIn={() => void qc.invalidateQueries({ queryKey: reportKeys.target })}
          setError={setError}
        />
      )}
    </>
  );
}

/** Looks for similar issues once and shows them (or nothing when there are none). */
function SimilarIssuesFor({
  kind,
  title,
  body,
  model,
  account,
  t,
  onDone,
}: {
  kind: ReportKind;
  title: string;
  body: string;
  model: string;
  account: string | null;
  t: T;
  onDone: (notice: string | null) => void;
}) {
  const [found, setFound] = useState<ReportDuplicates | null>(null);
  useEffect(() => {
    let alive = true;
    void commands
      .reportDuplicates(kind, title, body, model || null)
      .then((r) => {
        if (!alive) return;
        setFound(r.status === "ok" ? r.data : { items: [], problem: r.error.message });
      })
      .catch((e: unknown) => alive && setFound({ items: [], problem: errorMessage(e) }));
    return () => {
      alive = false;
    };
    // Looked up once per title; the parent remounts this after an edit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  if (!found) {
    return (
      <p className="flex items-center gap-2 text-sm text-fg-subtle">
        <LoaderCircle className="size-3.5 animate-spin" /> {t("report.checking")}
      </p>
    );
  }
  return (
    <SimilarIssues
      t={t}
      found={found}
      account={account}
      commentText={body}
      onDismiss={() => onDone(null)}
      onActed={(notice) => onDone(notice)}
    />
  );
}

function Included({
  t,
  ctx,
  includeSystem,
  includeLogs,
  setIncludeSystem,
  setIncludeLogs,
  draft,
  showWhole,
}: {
  t: T;
  ctx: ReportContext;
  includeSystem: boolean;
  includeLogs: boolean;
  setIncludeSystem: (v: boolean) => void;
  setIncludeLogs: (v: boolean) => void;
  draft: ReportDraft;
  showWhole: boolean;
}) {
  const [view, setView] = useState<"system" | "logs" | "all" | null>(null);
  const preview = useReportPreview(draft, ctx);
  const hasLog = ctx.logTail.trim() !== "";
  const toggle = (v: "system" | "logs" | "all") => setView((cur) => (cur === v ? null : v));
  return (
    <section aria-label={t("report.included")} className="flex flex-col gap-2">
      <h3 className="text-sm font-medium text-fg-muted">{t("report.included")}</h3>
      <div className="flex items-center gap-2 text-md text-fg">
        <input
          id="report-system"
          type="checkbox"
          checked={includeSystem}
          onChange={(e) => setIncludeSystem(e.target.checked)}
          className="size-4 accent-[var(--ox-accent)]"
        />
        <label htmlFor="report-system" className="flex-1">
          {t("report.includeSystem")}
        </label>
        <button
          type="button"
          aria-expanded={view === "system"}
          aria-label={`${t(view === "system" ? "report.hide" : "report.view")}: ${t("report.includeSystem")}`}
          onClick={() => toggle("system")}
          className="text-sm text-accent hover:underline"
        >
          {t(view === "system" ? "report.hide" : "report.view")}
        </button>
      </div>
      {view === "system" && (
        <pre
          aria-label={t("report.includeSystem")}
          className="max-h-40 overflow-auto rounded-lg bg-sunken px-3 py-2 font-mono text-xs leading-5 text-fg"
        >
          {systemText(ctx)}
        </pre>
      )}
      {hasLog && (
        <>
          <div className="flex items-center gap-2 text-md text-fg">
            <input
              id="report-logs"
              type="checkbox"
              checked={includeLogs}
              onChange={(e) => setIncludeLogs(e.target.checked)}
              className="size-4 accent-[var(--ox-accent)]"
            />
            <label htmlFor="report-logs" className="flex-1">
              {t("report.includeLogs", { n: ctx.logLines })}
            </label>
            <button
              type="button"
              aria-expanded={view === "logs"}
              aria-label={`${t(view === "logs" ? "report.hide" : "report.view")}: ${t("report.includeLogs", { n: ctx.logLines })}`}
              onClick={() => toggle("logs")}
              className="text-sm text-accent hover:underline"
            >
              {t(view === "logs" ? "report.hide" : "report.view")}
            </button>
          </div>
          {view === "logs" && (
            <pre
              aria-label="Recent log lines"
              className="max-h-56 overflow-auto rounded-lg bg-sunken px-3 py-2 font-mono text-xs leading-5 text-fg"
            >
              {ctx.logTail}
            </pre>
          )}
        </>
      )}
      {showWhole && (
        <>
          <button
            type="button"
            aria-expanded={view === "all"}
            onClick={() => toggle("all")}
            className="self-start text-sm text-accent hover:underline"
          >
            {t(view === "all" ? "report.hide" : "report.viewAll")}
          </button>
          {view === "all" && (
            <pre
              aria-label="The whole issue"
              className="max-h-72 overflow-auto whitespace-pre-wrap rounded-lg bg-sunken px-3 py-2 font-mono text-xs leading-5 text-fg"
            >
              {preview.data ?? ""}
            </pre>
          )}
        </>
      )}
    </section>
  );
}

function Footer({
  t,
  repo,
  accounts,
  login,
  setAccount,
  canSend,
  sending,
  onSend,
  draft,
  ctx,
  onSignedIn,
  setError,
}: {
  t: T;
  repo: string;
  accounts: string[];
  login: string | null;
  setAccount: (a: string) => void;
  canSend: boolean;
  sending: boolean;
  onSend: () => void;
  draft: ReportDraft;
  ctx: ReportContext | undefined;
  onSignedIn: () => void;
  setError: (e: string | null) => void;
}) {
  const [copied, copy] = useCopy();
  const [opened, setOpened] = useState(false);
  const preview = useReportPreview(draft, ctx);
  const openOnGitHub = () => {
    if (!ctx) return;
    setError(null);
    void commands
      .reportOpenUrl(draft, ctx)
      .then((r) => (r.status === "ok" ? setOpened(true) : setError(r.error.message)))
      .catch((e: unknown) => setError(errorMessage(e)));
  };
  return (
    <div className="flex flex-col gap-3 border-t border-line px-6 py-4">
      <p className="text-sm text-fg-muted">
        {t(login ? "report.public" : "report.publicBrowser", { repo })}
      </p>
      {login ? (
        <div className="flex flex-wrap items-center justify-end gap-2">
          {accounts.length > 1 && (
            <label className="mr-auto flex items-center gap-2 text-sm text-fg-muted">
              {t("report.account")}
              <select
                value={login}
                onChange={(e) => setAccount(e.target.value)}
                className="h-8 rounded-lg border border-line bg-raised px-2 text-sm text-fg"
              >
                {accounts.map((a) => (
                  <option key={a} value={a}>
                    @{a}
                  </option>
                ))}
              </select>
            </label>
          )}
          <Button primary disabled={!canSend || sending} onClick={onSend}>
            {sending ? (
              <>
                <LoaderCircle className="animate-spin" /> {t("report.sending")}
              </>
            ) : (
              t("report.sendAs", { login })
            )}
          </Button>
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          <p className="text-sm text-fg">{t("report.needAccount")}</p>
          <GitHubSignIn
            label={t("report.signIn")}
            start={() => commands.reportSignInStart()}
            onSignedIn={onSignedIn}
          />
          <div className="flex flex-wrap gap-2">
            <Button disabled={!canSend} onClick={openOnGitHub}>
              <ExternalLink /> {t("report.openOnGitHub")}
            </Button>
            <Button disabled={!canSend || !preview.data} onClick={() => copy(preview.data ?? "")}>
              {copied ? <Check /> : <Copy />} {t(copied ? "report.copied" : "report.copyDetails")}
            </Button>
          </div>
          {opened && (
            <p role="status" className="text-sm text-success">
              {t("report.openedOnGitHub")}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
