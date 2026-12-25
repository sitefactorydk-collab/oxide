import { fireEvent, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { fakeHost, mountApp } from "@/test/mountApp";
import example from "../../../utility-apps/_template/Example.tsx?raw";
import template from "../../../utility-apps/_template/App.tsx?raw";

// What new apps start from, and the example the builder's model goes by (Phase 53e).
vi.setConfig({ testTimeout: 15_000 });

it("a new app says where to start, in Oxide's look", async () => {
  fakeHost();
  mountApp({ "App.tsx": template });
  expect(await screen.findByText("Your new app will appear here")).toBeInTheDocument();
});

it("the example in the builder's instructions works: result, history, inputs, Stop", async () => {
  let hold = false;
  const host = fakeHost({
    "text.generate": async (_p, { event }) => {
      // As from Oxide: never in the same moment as the call.
      await new Promise((r) => setTimeout(r));
      event({ type: "delta", text: "It is " });
      if (hold) await new Promise(() => {});
      return { text: "It is short.", model: "strata/fake-model", truncated: false };
    },
  });
  mountApp({ "App.tsx": example });
  const button = await screen.findByRole("button", { name: "Summarize" });
  expect(button).toBeDisabled();
  fireEvent.change(screen.getByLabelText("Text", { selector: "textarea" }), {
    target: { value: "A long text" },
  });
  fireEvent.click(button);
  expect(await screen.findByText("It is short.")).toBeInTheDocument();
  expect(host.of("text.generate")[0]?.prompt).toContain("(short)");
  expect(await screen.findByRole("button", { name: /History/ })).toBeEnabled();
  await waitFor(() => expect(host.store.get("draft")).toMatchObject({ text: "A long text" }));

  hold = true;
  fireEvent.click(await screen.findByRole("button", { name: "Summarize" }));
  await screen.findByText("It is");
  fireEvent.click(screen.getByRole("button", { name: "Stop" }));
  expect(await screen.findByText("Stopped.")).toBeInTheDocument();
  // What arrived is kept.
  expect(screen.getByText("It is")).toBeInTheDocument();
});
