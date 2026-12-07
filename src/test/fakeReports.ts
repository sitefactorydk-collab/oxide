import type {
  CommandError,
  ReportCardOutcome,
  ReportContext,
  ReportDraft,
  ReportDuplicates,
  Result,
  SentReport,
  commands as RealCommands,
} from "@/bindings";
import { fakeGitHub } from "./fakeGitHub";

/**
 * Bug reports in the fake backend (Phase 31): the repository, what's attached, a canned AI
 * write-up, similar issues, sent issues, 👍s, comments, issue states, the browser address
 * opened, and what happened on `report_issue` cards. Sending needs a signed-in account (the
 * fake GitHub's accounts), like the real one.
 */
type C = typeof RealCommands;

export const FAKE_REPO = "sitefactorydk-collab/oxide";

interface FakeReportsState {
  context: ReportContext;
  writeUp: { title: string; body: string };
  writeUps: Array<{ kind: string; description: string; model: string }>;
  duplicates: ReportDuplicates;
  duplicateCalls: number;
  sent: Array<{ draft: ReportDraft; account: string; body: string }>;
  list: SentReport[];
  upvotes: Array<{ number: number; account: string | null }>;
  comments: Array<{ number: number; text: string }>;
  states: Map<number, { state: string; comments: number }>;
  opened: string[];
  outcomes: Array<{ toolUseId: string; outcome: ReportCardOutcome }>;
  options: Array<{ toolUseId: string; includeSystem: boolean; includeLogs: boolean }>;
  signInStarts: number;
  next: number;
}

let r: FakeReportsState;

export function resetFakeReports(): void {
  r = {
    context: {
      version: "1.0.14",
      os: "Windows 11 (10.0.26100)",
      arch: "x86_64",
      providerKind: null,
      model: null,
      logTail: "2026-12-07 INFO oxide: started\n2026-12-07 WARN chat: export failed",
      logLines: 2,
    },
    writeUp: {
      title: "Composer loses text when switching chats",
      body: "### What happened\nThe text I typed disappeared.\n\n### Steps to reproduce\nNot given.",
    },
    writeUps: [],
    duplicates: { items: [], problem: null },
    duplicateCalls: 0,
    sent: [],
    list: [],
    upvotes: [],
    comments: [],
    states: new Map(),
    opened: [],
    outcomes: [],
    options: [],
    signInStarts: 0,
    next: 42,
  };
}
resetFakeReports();

export function fakeReports(): FakeReportsState {
  return r;
}

const ok = <T>(data: T): Promise<Result<T, CommandError>> =>
  Promise.resolve({ status: "ok", data: JSON.parse(JSON.stringify(data)) as T });
const fail = (message: string): Promise<Result<never, CommandError>> =>
  Promise.resolve({ status: "error", error: { kind: "invalid", message } });

function systemText(ctx: ReportContext): string {
  const lines = [`Oxide: ${ctx.version}`, `OS: ${ctx.os}`, `Architecture: ${ctx.arch}`];
  if (ctx.providerKind) lines.push(`Provider: ${ctx.providerKind}`);
  if (ctx.model) lines.push(`Model: ${ctx.model}`);
  return lines.join("\n");
}

/** Like `oxide_core::report::issue_body`. */
export function fakeIssueBody(d: ReportDraft, ctx: ReportContext): string {
  const parts = [d.body.trim() || "_No description given._"];
  if (d.includeSystem) {
    parts.push(
      `<details><summary>System</summary>\n\n\`\`\`text\n${systemText(ctx)}\n\`\`\`\n\n</details>`,
    );
  }
  if (d.includeLogs && ctx.logTail.trim()) {
    parts.push(
      `<details><summary>Recent log (last ${ctx.logLines} lines)</summary>\n\n\`\`\`text\n${ctx.logTail}\n\`\`\`\n\n</details>`,
    );
  }
  parts.push(
    `---\n${d.kind === "bug" ? "Bug report" : "Feature request"} · sent from Oxide v${ctx.version}`,
  );
  return parts.join("\n\n");
}

function account(given: string | null): string | null {
  return given ?? fakeGitHub().accounts[0]?.login ?? null;
}

export function fakeReportCommands(): Pick<
  C,
  | "reportContext"
  | "reportTarget"
  | "reportPreview"
  | "reportDraft"
  | "reportDuplicates"
  | "reportSend"
  | "reportUpvote"
  | "reportComment"
  | "reportList"
  | "reportStatus"
  | "reportOpenUrl"
  | "reportSignInStart"
  | "reportCardOutcome"
  | "reportCardOptions"
> {
  return {
    reportContext: (chatId) =>
      ok(chatId ? { ...r.context, providerKind: "lmstudio", model: "gemma-4-12b" } : r.context),
    reportTarget: () =>
      ok({ repo: FAKE_REPO, accounts: fakeGitHub().accounts.map((a) => a.login) }),
    reportPreview: (draft, ctx) => Promise.resolve(fakeIssueBody(draft, ctx)),
    reportDraft: (kind, description, model) => {
      if (!description.trim()) return fail("Describe what happened (or what you'd like) first.");
      r.writeUps.push({ kind, description, model });
      return ok({ ...r.writeUp, model, structured: true });
    },
    reportDuplicates: () => {
      r.duplicateCalls += 1;
      return ok(r.duplicates);
    },
    reportSend: (draft, ctx, given) => {
      const login = account(given);
      if (!login) return fail("A GitHub account is needed to send a report.");
      const n = r.next++;
      r.sent.push({ draft, account: login, body: fakeIssueBody(draft, ctx) });
      const sent: SentReport = {
        number: n,
        url: `https://github.com/${FAKE_REPO}/issues/${n}`,
        kind: draft.kind,
        title: draft.title,
        account: login,
        createdAt: Date.now(),
      };
      r.list.unshift(sent);
      r.states.set(n, { state: "open", comments: 0 });
      return ok(sent);
    },
    reportUpvote: (number, given) => {
      r.upvotes.push({ number, account: account(given) });
      return ok(null);
    },
    reportComment: (number, text) => {
      r.comments.push({ number, text });
      return ok(`https://github.com/${FAKE_REPO}/issues/${number}#issuecomment-1`);
    },
    reportList: () => ok(r.list),
    reportStatus: (number) => {
      const s = r.states.get(number);
      return s
        ? ok({ number, state: s.state, comments: s.comments, updatedAt: Date.now() })
        : fail("GitHub can't find that issue.");
    },
    reportOpenUrl: (draft) => {
      const url = `https://github.com/${FAKE_REPO}/issues/new?labels=${draft.kind === "bug" ? "bug" : "enhancement"}%2Cfrom-oxide&title=${encodeURIComponent(draft.title)}&body=…`;
      r.opened.push(url);
      return ok(url);
    },
    reportSignInStart: () => {
      r.signInStarts += 1;
      fakeGitHub().polls = 0;
      return ok({
        flow: "flow-report",
        userCode: "RPRT-0001",
        verificationUri: "https://github.com/login/device",
        expiresIn: 900,
        interval: 0,
      });
    },
    reportCardOutcome: (toolUseId, outcome) => {
      r.outcomes.push({ toolUseId, outcome });
      return Promise.resolve();
    },
    reportCardOptions: (toolUseId, includeSystem, includeLogs) => {
      r.options.push({ toolUseId, includeSystem, includeLogs });
      return Promise.resolve();
    },
  };
}
