import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { ai, app, settingsChanged } from "@/appframe/sdk";
import { fakeHost, type Answer } from "@/test/mountApp";
import { CodeEditor } from "@/features/builder/CodeEditor";
import { indentOf, isHeavy } from "@/features/builder/editorText";
import {
  CopyButton,
  EmptyState,
  Field,
  HistoryButton,
  TextInput,
  ToolShell,
  useDraft,
  useHistory,
  useRun,
  WorkbenchShell,
} from ".";

/** A small tool on the kit: the text goes to the model, the answer is the result. */
function Tool() {
  const [d, set] = useDraft({ text: "" });
  const run = useRun();
  const history = useHistory<string>();
  const [out, setOut] = useDraft({ out: "" }, "out");
  const go = () =>
    void run.start(async (c) => {
      c.step("Writing");
      const r = await ai.text({
        prompt: d.text,
        signal: c.signal,
        onText: (_piece, all) => setOut({ out: all }),
      });
      setOut({ out: r.text });
      if (r.truncated) c.cutOff();
      await history.add({ title: d.text, data: r.text });
    });
  return (
    <ToolShell
      inputTitle="Text"
      inputActions={<HistoryButton history={history} onOpen={(o) => setOut({ out: o })} />}
      input={
        <Field label="Your text" hint="Any text">
          <TextInput value={d.text} onChange={(e) => set({ text: e.target.value })} />
        </Field>
      }
      run={run}
      runLabel="Generate"
      canRun={d.text !== ""}
      onRun={go}
      needsVision
    >
      {out.out ? <p>{out.out}</p> : <EmptyState title="Nothing yet" />}
    </ToolShell>
  );
}

const says =
  (text: string, truncated = false): Answer =>
  () => ({ text, model: "m", truncated });

async function type(text: string) {
  const input = await screen.findByLabelText("Your text");
  fireEvent.change(input, { target: { value: text } });
}
const generate = () => fireEvent.click(screen.getByRole("button", { name: "Generate" }));

describe("the UI kit", () => {
  it("runs with Ctrl+Enter, shows the result and keeps the inputs and the result", async () => {
    const host = fakeHost({ "text.generate": says("Hello") });
    const first = render(<Tool />);
    expect(screen.getByRole("button", { name: "Generate" })).toBeDisabled();
    fireEvent.keyDown(window, { key: "Enter", ctrlKey: true });
    expect(host.of("text.generate")).toHaveLength(0);
    await type("hi");
    expect(screen.getByLabelText("Your text")).toHaveAccessibleDescription("Any text");
    fireEvent.keyDown(window, { key: "Enter", ctrlKey: true });
    expect(await screen.findByText("Hello")).toBeInTheDocument();
    first.unmount();

    // Next visit: the text is there again, and the result in the history.
    render(<Tool />);
    await waitFor(() => expect(screen.getByLabelText("Your text")).toHaveValue("hi"));
    fireEvent.click(screen.getByRole("button", { name: "History" }));
    const list = await screen.findByRole("dialog", { name: "History" });
    expect(await within(list).findByText("hi")).toBeInTheDocument();
    fireEvent.click(within(list).getByRole("button", { name: "Delete hi" }));
    expect(await within(list).findByText(/will be listed here/)).toBeInTheDocument();
    await waitFor(() =>
      expect([...host.store.keys()].filter((k) => k.startsWith("results:"))).toEqual([]),
    );
  });

  it("stops, and keeps what had arrived", async () => {
    fakeHost({
      "text.generate": async (_p, { event }) => {
        event({ type: "delta", text: "Half a" });
        await new Promise(() => {});
      },
    });
    render(<Tool />);
    await type("hi");
    generate();
    expect(await screen.findByText("Half a")).toBeInTheDocument();
    expect(screen.getByText(/^Writing/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    expect(await screen.findByText(/^Stopped/)).toBeInTheDocument();
    expect(screen.getByText("Half a")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Generate" })).toBeEnabled();
  });

  it("says when an answer was cut off, failed, or wasn't allowed", async () => {
    let answer: Answer = says("Half", true);
    const host = fakeHost({ "text.generate": (p, o) => answer(p, o) });
    render(<Tool />);
    await type("hi");
    generate();
    expect(await screen.findByText("The answer isn't complete")).toBeInTheDocument();

    answer = () => {
      throw { code: "failed", message: "The server is down." };
    };
    generate();
    const failed = await screen.findByRole("alert");
    expect(failed).toHaveTextContent("The server is down.");

    answer = () => {
      throw { code: "denied", message: "no" };
    };
    fireEvent.click(within(failed).getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("This needs your permission")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Open settings" }));
    await waitFor(() => expect(host.of("app.openSettings")).toHaveLength(1));
  });

  it("warns about a model that sees no images, and follows the app's settings", async () => {
    let info = { textModel: "lmstudio/small", vision: false };
    fakeHost({ "app.info": () => info });
    render(<Tool />);
    expect(await screen.findByText("This model may not see images")).toBeInTheDocument();
    expect(screen.getByText("small")).toBeInTheDocument();
    info = { textModel: "strata/big", vision: true };
    await act(async () => settingsChanged());
    expect(await screen.findByText("big")).toBeInTheDocument();
    expect(screen.queryByText("This model may not see images")).not.toBeInTheDocument();
  });

  it("saves the last 20 results, fewer when the storage is full, none when it is off", async () => {
    let room = Infinity;
    const store = new Map<string, unknown>();
    fakeHost({
      "text.generate": (p) => ({ text: `re: ${String(p.prompt)}`, model: "m", truncated: false }),
      "storage.get": (p) => store.get(String(p.key)) ?? null,
      "storage.set": (p) => {
        const key = String(p.key);
        const held = [...store.keys()].filter((k) => k.startsWith("results:")).length;
        if (key.startsWith("results:") && key !== "results:off" && held >= room) {
          throw { code: "failed", message: "full" };
        }
        store.set(key, structuredClone(p.value));
      },
      "storage.delete": (p) => void store.delete(String(p.key)),
    });
    render(<Tool />);
    const run = async (text: string) => {
      await type(text);
      generate();
      await screen.findByText(`re: ${text}`);
      await waitFor(() => expect(screen.getByRole("button", { name: "Generate" })).toBeEnabled());
    };
    const saved = () => (store.get("results") as Array<{ title: string }>).map((e) => e.title);
    for (let i = 1; i <= 22; i++) await run(`n${i}`);
    expect(saved()).toHaveLength(20);
    expect(saved()[0]).toBe("n22");
    expect([...store.keys()].filter((k) => k.startsWith("results:"))).toHaveLength(20);

    room = 12;
    await run("tight");
    expect(saved()[0]).toBe("tight");
    expect(saved()).toHaveLength(10);

    fireEvent.click(screen.getByRole("button", { name: "History" }));
    fireEvent.click(await screen.findByRole("switch", { name: "Save results" }));
    await run("not kept");
    expect(saved()[0]).toBe("tight");
  });

  it("says that the model is being looked up, not that there is none", async () => {
    let answer: (v: unknown) => void = () => undefined;
    fakeHost({ "app.info": () => new Promise((resolve) => (answer = resolve)) });
    render(<Tool />);
    expect(await screen.findByText("Looking up the model…")).toBeInTheDocument();
    await act(async () => answer({ textModel: null, vision: null }));
    expect(await screen.findByText("No chat model available")).toBeInTheDocument();
  });

  it("says when copying didn't work, instead of failing", async () => {
    fakeHost({
      "app.copy": () => {
        throw { code: "failed", message: "Document is not focused." };
      },
    });
    render(<CopyButton text="x" />);
    fireEvent.click(screen.getByRole("button", { name: "Copy" }));
    expect(await screen.findByRole("button", { name: "Couldn't copy" })).toBeInTheDocument();
  });

  it("tells an app about its settings until it stops listening", () => {
    let n = 0;
    const off = app.onSettings(() => n++);
    settingsChanged();
    off();
    settingsChanged();
    expect(n).toBe(1);
  });
});

describe("WorkbenchShell", () => {
  const width = window.innerWidth;
  afterEach(() => {
    window.innerWidth = width;
  });
  const shell = () =>
    render(
      <WorkbenchShell
        bar="My thing"
        mainTitle="Code"
        files={{ title: "Files", children: <p>the files</p> }}
        side={{ title: "Helper", children: <p>the helper</p> }}
      >
        <p>the code</p>
      </WorkbenchShell>,
    );

  it("folds its panels and makes them wider, and remembers both", async () => {
    window.innerWidth = 1100;
    const host = fakeHost();
    const first = shell();
    fireEvent.keyDown(screen.getByRole("separator", { name: "Width of Files" }), {
      key: "ArrowRight",
    });
    // The right panel grows to the left.
    fireEvent.keyDown(screen.getByRole("separator", { name: "Width of Helper" }), {
      key: "ArrowLeft",
    });
    fireEvent.click(screen.getByRole("button", { name: "Hide Files" }));
    expect(screen.queryByText("the files")).not.toBeInTheDocument();
    await waitFor(() =>
      expect(host.store.get("ui:panels")).toEqual({
        files: { width: 224, open: false },
        side: { width: 320, open: true },
      }),
    );
    first.unmount();
    shell();
    fireEvent.click(await screen.findByRole("button", { name: "Show Files" }));
    expect(screen.getByText("the files")).toBeInTheDocument();
    expect(screen.getByRole("separator", { name: "Width of Files" })).toHaveAttribute(
      "aria-valuenow",
      "224",
    );
  });

  it("shows one part at a time in a narrow place", () => {
    window.innerWidth = 600;
    fakeHost();
    shell();
    expect(screen.getByText("the code")).toBeInTheDocument();
    expect(screen.queryByText("the files")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("radio", { name: "Files" }));
    expect(screen.getByText("the files")).toBeInTheDocument();
    expect(screen.queryByText("the code")).not.toBeInTheDocument();
  });
});

describe("the code editor", () => {
  function Editor({ start, path = "a.php" }: { start: string; path?: string }) {
    const [value, setValue] = useState(start);
    return <CodeEditor path={path} value={value} onChange={setValue} />;
  }
  const area = () => screen.getByRole<HTMLTextAreaElement>("textbox");
  /** Presses a key; whether the browser would still do its own thing. */
  const key = (k: string, more = {}) => fireEvent.keyDown(area(), { key: k, ...more });

  it("Tab indents as the file does; after Esc it leaves the editor", () => {
    render(<Editor start={"<?php\nif (x) {\n\tfoo();\n}"} />);
    area().setSelectionRange(0, 0);
    expect(key("Tab")).toBe(false);
    expect(area()).toHaveValue("\t<?php\nif (x) {\n\tfoo();\n}");
    key("Escape");
    expect(key("Tab")).toBe(true);
    // Typing goes on editing.
    key("a");
    expect(key("Tab")).toBe(false);
  });

  it("Tab and Shift+Tab move all the selected lines", () => {
    render(<Editor start={"a\n\nb\nc"} />);
    area().setSelectionRange(0, 4);
    key("Tab");
    expect(area()).toHaveValue("    a\n\n    b\nc");
    area().setSelectionRange(0, 12);
    key("Tab", { shiftKey: true });
    expect(area()).toHaveValue("a\n\nb\nc");
  });

  it("reads how a file is indented, and doesn't colour what is too much", () => {
    expect(indentOf("a.php", "")).toBe("    ");
    expect(indentOf("a.ts", "x\n  a\n    b\n  c")).toBe("  ");
    expect(indentOf("a.ts", "x\n    a\n        b\n    c")).toBe("    ");
    expect(indentOf("a.php", "x\n\ta\n\t\tb\n    c")).toBe("\t");
    expect(isHeavy("x\n".repeat(1000))).toBe(false);
    expect(isHeavy("x".repeat(6000))).toBe(true);
  });
});
