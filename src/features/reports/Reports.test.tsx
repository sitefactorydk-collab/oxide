import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import type { ReportCard, ToolApprovalRequest } from "@/bindings";
import { useUi } from "@/stores/ui";
import { translate } from "@/i18n";
import { da } from "@/i18n/da";
import { en } from "@/i18n/en";
import { askApproval, emitStream, fakeState, heldReplyId } from "@/test/fakeBackend";
import { fakeAccount, fakeGitHub } from "@/test/fakeGitHub";
import { FAKE_REPO, fakeReports } from "@/test/fakeReports";
import { renderApp } from "@/test/renderApp";
import { toast } from "@/lib/toast";
import { useReportDialog } from "./store";

function signIn(login = "octo") {
  fakeGitHub().accounts = [fakeAccount(login)];
}

async function openFromHelp(item: "Report a bug…" | "Request a feature…") {
  // Radix menus open from the keyboard too, which jsdom handles more reliably than pointers.
  fireEvent.keyDown(screen.getByRole("button", { name: "Profile and settings" }), {
    key: "Enter",
  });
  fireEvent.click(await screen.findByRole("menuitem", { name: "Help" }));
  fireEvent.click(await screen.findByRole("menuitem", { name: item }));
  return screen.findByRole("dialog");
}

async function describeAndWriteUp(dialog: HTMLElement, text: string) {
  fireEvent.change(within(dialog).getByRole("textbox", { name: /What happened|What would/ }), {
    target: { value: text },
  });
  fireEvent.click(within(dialog).getByRole("button", { name: "Write it up with AI" }));
  return within(dialog).findByRole("textbox", { name: "Title" });
}

describe("bug reports and feature requests", () => {
  // The dialog's store outlives a test; an open dialog would hide the next test's app.
  beforeEach(() => useReportDialog.setState({ open: false, prefill: {} }));

  it("writes a report up with AI, shows what's attached and sends it signed in", async () => {
    renderApp("/new");
    signIn();
    const dialog = await openFromHelp("Report a bug…");
    expect(within(dialog).getByText("Report a bug")).toBeInTheDocument();
    const title = await describeAndWriteUp(dialog, "typed stuff, switched chat, gone");
    expect(title).toHaveValue("Composer loses text when switching chats");
    expect(within(dialog).getByRole("textbox", { name: "Description" })).toHaveValue(
      fakeReports().writeUp.body,
    );
    expect(fakeReports().writeUps[0]).toMatchObject({
      kind: "bug",
      description: "typed stuff, switched chat, gone",
    });
    expect(within(dialog).getByText(/Written up by/)).toBeInTheDocument();

    // Undo goes back to the user's own text.
    fireEvent.click(within(dialog).getByRole("button", { name: "Undo" }));
    expect(within(dialog).getByRole("textbox", { name: "What happened?" })).toHaveValue(
      "typed stuff, switched chat, gone",
    );
    await describeAndWriteUp(dialog, "typed stuff, switched chat, gone");

    // What's attached can be viewed exactly and unticked.
    fireEvent.click(within(dialog).getByRole("button", { name: "View: Version and system info" }));
    expect(
      within(dialog).getByLabelText("Version and system info", { selector: "pre" }),
    ).toHaveTextContent("OS: Windows 11 (10.0.26100)");
    fireEvent.click(within(dialog).getByRole("button", { name: /View: Recent log lines/ }));
    expect(
      within(dialog).getByLabelText("Recent log lines", { selector: "pre" }),
    ).toHaveTextContent("WARN chat: export failed");
    fireEvent.click(within(dialog).getByRole("button", { name: "View the whole issue" }));
    const whole = within(dialog).getByLabelText("The whole issue");
    await waitFor(() => expect(whole).toHaveTextContent("Recent log (last 2 lines)"));
    fireEvent.click(within(dialog).getByRole("checkbox", { name: /Recent log lines/ }));
    await waitFor(() => expect(whole).not.toHaveTextContent("Recent log"));
    await waitFor(() => expect(whole).toHaveTextContent("Architecture: x86_64"));

    expect(dialog).toHaveTextContent(
      `This creates a public issue on github.com/${FAKE_REPO} under your GitHub account.`,
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "Send as @octo" }));
    expect(await within(dialog).findByText("Sent as #42.")).toBeInTheDocument();
    const [sent] = fakeReports().sent;
    expect(sent?.account).toBe("octo");
    expect(sent?.draft).toMatchObject({ kind: "bug", includeSystem: true, includeLogs: false });
    expect(sent?.body).toContain("<summary>System</summary>");
    expect(sent?.body).not.toContain("Recent log");
  });

  it("offers a 👍 on a similar feature request instead of a new one", async () => {
    renderApp("/new");
    signIn();
    fakeReports().duplicates = {
      items: [
        {
          number: 7,
          title: "Dark mode for the sidebar",
          url: `https://github.com/${FAKE_REPO}/issues/7`,
          state: "open",
          comments: 4,
          thumbsUp: 12,
          similarityNote: "the same wish",
        },
      ],
      problem: null,
    };
    const dialog = await openFromHelp("Request a feature…");
    expect(within(dialog).getByRole("radio", { name: "Feature request" })).toBeChecked();
    await describeAndWriteUp(dialog, "dark sidebar please");
    const similar = await within(dialog).findByRole("region", { name: "These look similar" });
    const item = within(similar).getByRole("listitem", { name: "#7 Dark mode for the sidebar" });
    expect(item).toHaveTextContent("12");
    expect(item).toHaveTextContent("the same wish");
    fireEvent.click(within(item).getByRole("button", { name: "Add my 👍" }));
    expect(await within(dialog).findByText("Your 👍 was added to #7.")).toBeInTheDocument();
    expect(fakeReports().upvotes).toEqual([{ number: 7, account: "octo" }]);
    expect(fakeReports().sent).toEqual([]);
  });

  it("comments on a similar issue instead", async () => {
    renderApp("/new");
    signIn();
    fakeReports().duplicates = {
      items: [
        {
          number: 9,
          title: "Composer loses text",
          url: `https://github.com/${FAKE_REPO}/issues/9`,
          state: "closed",
          comments: 1,
          thumbsUp: 0,
          similarityNote: null,
        },
      ],
      problem: null,
    };
    const dialog = await openFromHelp("Report a bug…");
    await describeAndWriteUp(dialog, "text vanished");
    const item = await within(dialog).findByRole("listitem", { name: "#9 Composer loses text" });
    expect(item).toHaveTextContent("Closed");
    fireEvent.click(within(item).getByRole("button", { name: "Add a comment instead" }));
    fireEvent.click(within(item).getByRole("button", { name: "Send comment" }));
    expect(await within(dialog).findByText("Your comment was added to #9.")).toBeInTheDocument();
    expect(fakeReports().comments[0]?.text).toContain("The text I typed disappeared.");
  });

  it("signed out: says an account is needed and opens a pre-filled issue on GitHub", async () => {
    renderApp("/new");
    const dialog = await openFromHelp("Report a bug…");
    await describeAndWriteUp(dialog, "it crashed");
    expect(dialog).toHaveTextContent("Sending a report needs a GitHub account");
    expect(dialog).toHaveTextContent(`opens a new public issue on github.com/${FAKE_REPO}`);
    expect(within(dialog).queryByRole("button", { name: /Send as/ })).not.toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Open on GitHub" }));
    expect(await within(dialog).findByText(/opened in your browser/)).toBeInTheDocument();
    expect(fakeReports().opened[0]).toMatch(
      /issues\/new\?labels=bug%2Cfrom-oxide&title=Composer%20loses%20text/,
    );

    // Signing in from the dialog asks for the reports scope, then Send appears.
    fireEvent.click(within(dialog).getByRole("button", { name: "Sign in to GitHub" }));
    expect(await within(dialog).findByText("RPRT-0001")).toBeInTheDocument();
    expect(
      await within(dialog).findByRole("button", { name: "Send as @octo" }, { timeout: 3000 }),
    ).toBeInTheDocument();
    expect(fakeReports().signInStarts).toBe(1);
  });

  it("reads the accounts again each time it opens (signed out in Settings meanwhile)", async () => {
    renderApp("/new");
    signIn();
    let dialog = await openFromHelp("Report a bug…");
    await describeAndWriteUp(dialog, "it crashed");
    expect(
      await within(dialog).findByRole("button", { name: "Send as @octo" }),
    ).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    // Signed out in Settings → GitHub.
    fakeGitHub().accounts = [];
    dialog = await openFromHelp("Report a bug…");
    await describeAndWriteUp(dialog, "it crashed");
    expect(
      await within(dialog).findByText(/Sending a report needs a GitHub account/),
    ).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Open on GitHub" })).toBeInTheDocument();
    expect(within(dialog).queryByRole("button", { name: /Send as/ })).not.toBeInTheDocument();
  });

  it("an error toast's Report this opens a bug report with the error", async () => {
    renderApp("/new");
    act(() => toast("The export failed: disk full", "error"));
    fireEvent.click(await screen.findByRole("button", { name: "Report this" }));
    const dialog = await screen.findByRole("dialog");
    expect(
      (within(dialog).getByRole("textbox", { name: "What happened?" }) as HTMLTextAreaElement)
        .value,
    ).toContain("The export failed: disk full");
  });

  it("Ctrl+K offers reporting a bug", async () => {
    renderApp("/new");
    act(() => useUi.getState().setSearchOpen(true));
    const box = await screen.findByRole("textbox", { name: "Search chats" });
    fireEvent.change(box, { target: { value: "bug" } });
    fireEvent.click(await screen.findByRole("option", { name: "Report a bug…" }));
    expect(await screen.findByRole("dialog")).toHaveTextContent("Report a bug");
  });

  it("Settings → About has the buttons and My reports with Refresh", async () => {
    renderApp("/new");
    const r = fakeReports();
    r.list = [
      {
        number: 42,
        url: `https://github.com/${FAKE_REPO}/issues/42`,
        kind: "bug",
        title: "Composer loses text",
        account: "octo",
        createdAt: Date.now(),
      },
    ];
    r.states.set(42, { state: "open", comments: 0 });
    // Open About after the report exists, so My reports reads it.
    fireEvent.keyDown(screen.getByRole("button", { name: "Profile and settings" }), {
      key: "Enter",
    });
    fireEvent.click(await screen.findByRole("menuitem", { name: "Help" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "About Oxide" }));
    const mine = await screen.findByRole("region", { name: "My reports" });
    expect(
      await within(mine).findByRole("listitem", { name: "#42 Composer loses text" }),
    ).toBeInTheDocument();
    expect(await within(mine).findByTestId("report-state-42")).toHaveTextContent("Open");
    // Closed on github.com, then Refresh.
    r.states.set(42, { state: "closed", comments: 2 });
    fireEvent.click(within(mine).getByRole("button", { name: "Refresh" }));
    await waitFor(() =>
      expect(within(mine).getByTestId("report-state-42")).toHaveTextContent("Closed"),
    );
    expect(mine).toHaveTextContent("2 comments");
    fireEvent.click(screen.getByRole("button", { name: "Request a feature…" }));
    expect(useReportDialog.getState()).toMatchObject({ open: true, kind: "feature" });
  });

  it("the chat tool's card shows the issue, lets attachments be unticked, and Edit… opens the dialog", async () => {
    renderApp("/chat/c2", { backend: { replies: "hold" } });
    signIn();
    await screen.findByText(/warm neutral palette/);
    const box = screen.getByRole("textbox", { name: "Message" });
    fireEvent.change(box, { target: { value: "Report this as a bug" } });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(await screen.findByText("Report this as a bug")).toBeInTheDocument();
    const rid = heldReplyId("c2");
    const card: ReportCard = {
      draft: {
        kind: "bug",
        title: "Export crashes",
        body: "### What happened\nExport **crashed**.",
        includeSystem: true,
        includeLogs: true,
      },
      context: fakeReports().context,
      body: "### What happened\nExport **crashed**.\n\n---\nBug report · sent from Oxide v1.0.14",
      repo: FAKE_REPO,
      account: "octo",
      duplicates: {
        items: [
          {
            number: 5,
            title: "Export crashes on big chats",
            url: `https://github.com/${FAKE_REPO}/issues/5`,
            state: "open",
            comments: 2,
            thumbsUp: 3,
            similarityNote: null,
          },
        ],
        problem: null,
      },
    };
    const input = JSON.stringify({ kind: "bug", title: "Export crashes", body: "x" });
    const request = (id: string): ToolApprovalRequest => ({
      conversationId: "c2",
      messageId: rid,
      toolUseId: id,
      server: null,
      tool: "report_issue",
      title: "Report a bug or request a feature",
      description: null,
      inputJson: input,
      readOnly: false,
      destructive: false,
      skill: null,
      report: card,
      requestedAt: Date.now(),
    });
    act(() => {
      emitStream("c2", { type: "toolUse", id: "r1", name: "report_issue" });
      emitStream("c2", {
        type: "toolCall",
        id: "r1",
        name: "report_issue",
        server: null,
        tool: "report_issue",
        title: "Report a bug or request a feature",
        inputJson: input,
      });
      askApproval(request("r1"));
    });
    const group = await screen.findByRole("group", { name: "Send this report to GitHub?" });
    expect(within(group).getByLabelText("The report")).toHaveTextContent("Export crashes");
    expect(within(group).getByText("crashed").tagName).toBe("STRONG");
    expect(group).toHaveTextContent(`public issue on github.com/${FAKE_REPO}`);
    expect(group).toHaveTextContent("@octo");
    expect(
      within(group).getByRole("listitem", { name: "#5 Export crashes on big chats" }),
    ).toBeInTheDocument();
    expect(within(group).queryByRole("button", { name: /Allow always/ })).not.toBeInTheDocument();
    fireEvent.click(within(group).getByRole("checkbox", { name: /Recent log lines/ }));
    expect(fakeReports().options).toEqual([
      { toolUseId: "r1", includeSystem: true, includeLogs: false },
    ]);

    fireEvent.click(within(group).getByRole("button", { name: "Edit…" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("textbox", { name: "Title" })).toHaveValue("Export crashes");
    // What's attached appears once the dialog has read it.
    expect(
      await within(dialog).findByRole("checkbox", { name: /Recent log lines/ }),
    ).not.toBeChecked();
    await waitFor(() =>
      expect(fakeState().answers).toEqual([
        { conversationId: "c2", toolUseId: "r1", decision: "deny" },
      ]),
    );
    expect(fakeReports().outcomes).toEqual([{ toolUseId: "r1", outcome: { kind: "edited" } }]);
  });

  it("Danish has every report string", () => {
    const keys = Object.keys(en).filter((k) => k.startsWith("report."));
    expect(keys.length).toBeGreaterThan(40);
    for (const k of keys) expect(Object.keys(da)).toContain(k);
    expect(translate("da", "report.menu.bug")).toBe("Rapportér en fejl…");
    expect(translate("da", "toolsum.report.many", { n: 2 })).toBe("indsendte 2 rapporter");
  });
});
