import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { seedHiddenChat, setTaskList } from "@/test/fakeBackend";
import {
  fakeBenchmarkLive,
  fakeBenchmarkState,
  fakeRun,
  finishFakeBenchmark,
  seedFakeBenchmarks,
} from "@/test/fakeBenchmarks";
import { useReportDialog } from "@/features/reports/store";
import { renderApp } from "@/test/renderApp";
import { taskChips } from "./format";

async function openBenchmarks() {
  const r = renderApp("/new");
  fireEvent.click(await screen.findByRole("link", { name: "Benchmarks" }));
  await waitFor(() => expect(r.location.pathname).toBe("/benchmarks"));
  return r;
}

describe("Benchmarks", () => {
  it("sits between Creative Studio and Plugins, and starts with the empty state", async () => {
    await openBenchmarks();
    const nav = screen.getByRole("navigation", { name: "Primary" });
    const names = within(nav)
      .getAllByRole("link")
      .map((l) => l.textContent?.trim());
    const at = names.indexOf("Benchmarks");
    expect(names[at - 1]).toBe("Creative Studio");
    expect(names[at + 1]).toBe("Plugins");
    expect(await screen.findByText("No benchmark runs yet")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "New run" }).length).toBeGreaterThan(0);
  });

  it("starts a run from the dialog, follows it live, and stops it", async () => {
    await openBenchmarks();
    fireEvent.click((await screen.findAllByRole("button", { name: "New run" }))[0]!);
    const dialog = await screen.findByRole("dialog", { name: "New benchmark run" });
    expect(within(dialog).getByText(/takes over a fresh benchmark workspace/)).toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText("Label"), {
      target: { value: "qwen3 8B q4" },
    });
    fireEvent.change(within(dialog).getByLabelText("Approval timeout in minutes"), {
      target: { value: "3" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Start" }));
    await waitFor(() => expect(fakeBenchmarkState().started).toHaveLength(1));
    const [started] = fakeBenchmarkState().started;
    expect(started).toMatchObject({ label: "qwen3 8B q4", approvalTimeoutSecs: 180 });
    expect(started?.model).toBeTruthy();

    const card = await screen.findByRole("region", { name: "Current run" });
    expect(within(card).getByText("qwen3 8B q4")).toBeInTheDocument();
    expect(within(card).getByRole("link", { name: /Open chat/ })).toHaveAttribute(
      "href",
      expect.stringContaining("/chat/bench-chat-"),
    );
    // The sidebar shows a running dot; New run is off while a run goes.
    const nav = screen.getByRole("navigation", { name: "Primary" });
    expect(
      within(within(nav).getByRole("link", { name: /Benchmarks/ })).getByRole("status"),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "New run" })).toBeDisabled();

    // Task chips follow the run's task list; the latest call and a waiting card show.
    const cid = fakeBenchmarkState().live?.conversationId ?? "";
    act(() =>
      setTaskList(cid, [
        { title: "T01-invoice.md", status: "done" },
        { title: "T02-sales.md", status: "inProgress" },
      ]),
    );
    await waitFor(() =>
      expect(within(card).getByText("T01")).toHaveAttribute("data-state", "done"),
    );
    expect(within(card).getByText("T02")).toHaveAttribute("data-state", "running");
    expect(within(card).getByText("T03")).toHaveAttribute("data-state", "pending");
    act(() =>
      fakeBenchmarkLive({
        lastTool: "read_file tasks/T02-sales.md",
        approval: { toolUseId: "c1", tool: "write_file", deadline: Date.now() + 90_000 },
      }),
    );
    expect(await within(card).findByText("read_file tasks/T02-sales.md")).toBeInTheDocument();
    expect(within(card).getByRole("status")).toHaveTextContent(/denied in \d+s/);

    fireEvent.click(within(card).getByRole("button", { name: "Stop" }));
    await waitFor(() => expect(fakeBenchmarkState().stops).toBe(1));
    expect(await within(card).findByText(/Stopped before the end/)).toBeInTheDocument();
    expect(within(card).getByRole("link", { name: "View details" })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("button", { name: "New run" })).toBeEnabled());
  });

  it("shows the summary when a run is scored", async () => {
    await openBenchmarks();
    fireEvent.click((await screen.findAllByRole("button", { name: "New run" }))[0]!);
    const dialog = await screen.findByRole("dialog", { name: "New benchmark run" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Start" }));
    const card = await screen.findByRole("region", { name: "Current run" });
    act(() => void finishFakeBenchmark(0.9));
    expect(await within(card).findByText("90.0%")).toBeInTheDocument();
    expect(within(card).getByText("T08")).toHaveAttribute("data-state", "scored");
    fireEvent.click(within(card).getByRole("button", { name: "Dismiss" }));
    await waitFor(() =>
      expect(screen.queryByRole("region", { name: "Current run" })).not.toBeInTheDocument(),
    );
  });

  it("has a sortable leaderboard, runs per label, details and findings to report", async () => {
    renderApp("/new");
    seedFakeBenchmarks(
      [fakeRun("small", 0.6), fakeRun("big", 0.95), fakeRun("big", 0.85)],
      [
        {
          severity: "medium",
          title: "approval card answered by the timeout",
          labels: ["big", "small"],
          examples: ["big: write_file '{}' was denied"],
          runs: 3,
        },
      ],
    );
    fireEvent.click(await screen.findByRole("link", { name: "Benchmarks" }));
    const table = await screen.findByRole("table");
    const firstLabel = () =>
      within(within(table).getAllByRole("row")[1]!).getAllByRole("button")[0]!.textContent;
    await waitFor(() => expect(firstLabel()).toBe("big"));
    expect(within(table).getByText("90.0%")).toBeInTheDocument();
    // Sort by accuracy (highest first), then again (lowest first).
    fireEvent.click(within(table).getByRole("button", { name: "Accuracy" }));
    expect(firstLabel()).toBe("big");
    fireEvent.click(within(table).getByRole("button", { name: "Accuracy" }));
    expect(firstLabel()).toBe("small");

    // A row opens that label's runs.
    fireEvent.click(within(table).getByRole("button", { name: "big" }));
    expect(await screen.findByText(/Runs labelled/)).toBeInTheDocument();
    const runs = await screen.findByRole("table");
    expect(within(runs).getAllByRole("link", { name: "big" })).toHaveLength(2);
    expect(within(runs).queryByRole("link", { name: "small" })).not.toBeInTheDocument();

    // The details page.
    fireEvent.click(within(runs).getAllByRole("link", { name: "big" })[0]!);
    expect(await screen.findByRole("heading", { name: "big" })).toBeInTheDocument();
    expect(screen.getByText("Reliability checks")).toBeInTheDocument();
    expect(screen.getByText("No approval timeouts")).toBeInTheDocument();
    expect(screen.getByText("parrot_owner 'Ana' (Cleo)")).toBeInTheDocument();
    expect(screen.getByText("(search_files) odd results")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Open chat/ })).toBeInTheDocument();

    // Harness findings → Report issue… opens the reporter filled in.
    const nav = screen.getByRole("navigation", { name: "Primary" });
    fireEvent.click(within(nav).getByRole("link", { name: "Benchmarks" }));
    fireEvent.click(await screen.findByRole("tab", { name: "Harness findings" }));
    expect(await screen.findByText("approval card answered by the timeout")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Report issue/ }));
    expect(
      await screen.findByDisplayValue(/Benchmark finding: approval card answered by the timeout/),
    ).toBeInTheDocument();
    // Nothing is sent without the user: close it.
    act(() => useReportDialog.getState().close());
  });

  it("opens a run's chat, which stays out of Recents", async () => {
    renderApp("/new");
    seedHiddenChat(
      {
        id: "bench-chat-x",
        title: "Benchmark · big",
        projectId: null,
        model: "lmstudio/qwen3-8b",
        pinOrder: null,
        archived: false,
        createdAt: 1,
        updatedAt: 1,
      },
      [
        {
          id: "m1",
          conversationId: "bench-chat-x",
          parentId: null,
          role: "user",
          content: [{ type: "text", text: "Begin" }],
          model: null,
          createdAt: 1,
          stopReason: null,
          usage: null,
          feedback: null,
        },
      ],
    );
    seedFakeBenchmarks([fakeRun("big", 0.9, { conversationId: "bench-chat-x" })]);
    fireEvent.click(await screen.findByRole("link", { name: "Benchmarks" }));
    fireEvent.click(await screen.findByRole("tab", { name: "Runs" }));
    fireEvent.keyDown(await screen.findByRole("button", { name: "More for big" }), {
      key: "Enter",
    });
    fireEvent.click(await screen.findByRole("menuitem", { name: "Open chat" }));
    expect(await screen.findByText("Begin")).toBeInTheDocument();
    // No row for it in the sidebar's Recents.
    expect(screen.queryByRole("link", { name: /Benchmark · big/ })).not.toBeInTheDocument();
  });

  it("imports results and exports the leaderboard", async () => {
    await openBenchmarks();
    fireEvent.click(await screen.findByRole("button", { name: /Import results/ }));
    expect(await screen.findByText(/Imported 1 run/)).toBeInTheDocument();
    expect(fakeBenchmarkState().imports).toBe(1);
    expect(await screen.findByText("smoke test")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Export/ }));
    expect(await screen.findByText(/Saved the leaderboard/)).toBeInTheDocument();
    expect(fakeBenchmarkState().exports).toBe(1);
  });

  it("maps a task list to chips", () => {
    const chips = taskChips({
      conversationId: "c",
      updatedAt: 0,
      items: [
        { title: "T14 — read RFC 2324", status: "done" },
        { title: "t99-report.md", status: "inProgress" },
      ],
    });
    expect(chips.T14).toBe("done");
    expect(chips.T99).toBe("running");
    expect(chips.T01).toBe("pending");
  });
});
