import { render } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { expect, it, vi } from "vitest";
import { AppProviders } from "@/app/AppProviders";
import type { ToolCallView } from "@/features/chat/streams";
import { createQueryClient } from "@/lib/api";
import { resetFakeBackend } from "@/test/fakeBackend";
import { ToolGroup } from "./ToolGroup";
import type { GroupStep } from "./toolGroups";

const drawn = vi.hoisted(() => [] as string[]);
vi.mock("./ToolCallBlock", async (real) => ({
  ...(await real<object>()),
  KindIcon: ({ call }: { call: ToolCallView }) => {
    drawn.push(call.id);
    return null;
  },
}));

const call = (id: string, status: ToolCallView["status"]): ToolCallView => ({
  id,
  name: "search_files",
  server: null,
  tool: "search_files",
  title: null,
  inputJson: '{"query":"x"}',
  status,
  approval: null,
  result: status === "done" ? [{ type: "text", text: "found" }] : null,
  isError: false,
  durationMs: null,
  provider: false,
});

// A reply of 890 steps made the window fall minutes behind: every change drew every row again.
it("a change of one call draws only its row", async () => {
  resetFakeBackend();
  const thought = (): GroupStep => ({ kind: "thinking", text: "Look again.", seconds: 2 });
  const done = [call("a", "done"), call("b", "done")];
  const steps = (last: ToolCallView): GroupStep[] => [
    ...done.map((c) => ({ kind: "tool" as const, call: c })),
    thought(),
    { kind: "tool", call: last },
  ];
  const client = createQueryClient();
  const group = (last: ToolCallView) => (
    <AppProviders client={client}>
      <MemoryRouter>
        <ToolGroup steps={steps(last)} live startedAt={0} />
      </MemoryRouter>
    </AppProviders>
  );
  const page = render(group(call("c", "running")));
  page.getByRole("button", { expanded: false }).click();
  expect(await page.findAllByRole("listitem")).toHaveLength(4);
  drawn.length = 0;
  page.rerender(group(call("c", "done")));
  expect(new Set(drawn)).toEqual(new Set(["c"]));
});
