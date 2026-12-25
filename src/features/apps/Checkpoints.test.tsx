import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { createHash } from "node:crypto";
import JSZip from "jszip";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  codeOf,
  edited,
  fakeSdk,
  inFolder,
  memoryFolder,
  mount,
  plugins,
  press,
  sppbApp,
  sppbFiles,
  elementorApp,
  writesFiles,
} from "@/test/creatorApps";
import * as cp from "../../../utility-apps/_shared/workbench/checkpoints";
import { compare, withoutChange } from "../../../utility-apps/_shared/workbench/diff";
import { loadPlugin } from "../../../utility-apps/_shared/workbench/disk";
import { sha256 } from "../../../utility-apps/_shared/workbench/sha256";
import {
  nextVersion,
  phpVersions,
  validVersion,
  versionProblem,
  withVersion,
} from "../../../utility-apps/_shared/workbench/versions";

// Each test loads a whole app: that can take more than 5 s while the PC is busy.
vi.setConfig({ testTimeout: 15_000 });

const FAQ = "plg_sppagebuilder_c10faq";
const SITE = `${FAQ}/addons/c10faq/site.php`;
const ADMIN = `${FAQ}/addons/c10faq/admin.php`;
const CSS = `${FAQ}/addons/c10faq/c10faq.css`;
type Folder = ReturnType<typeof memoryFolder>;

async function openFaq(folder: Folder, stored = {}) {
  const sdk = fakeSdk(folder.api, stored);
  mount(sppbApp);
  fireEvent.click(await screen.findByRole("button", { name: "Edit C10 FAQ widget" }));
  await screen.findByRole("heading", { level: 1, name: /C10 FAQ widget/ });
  return sdk;
}

/** Has the AI change admin.php and add a CSS file. */
async function askAi(sdk: ReturnType<typeof fakeSdk>, request = "Color") {
  sdk.ai.json.mockResolvedValue({
    summary: `Done: ${request}.`,
    files: [
      { path: "addons/c10faq/admin.php", action: "edit", purpose: "a title color field" },
      { path: "addons/c10faq/c10faq.css", action: "create", purpose: "the title color" },
    ],
  });
  sdk.ai.edit.mockImplementation(async (o: { content: string }) =>
    edited(`${o.content}\n// ${request}\n`),
  );
  sdk.ai.text.mockImplementation(writesFiles(() => ".x{}"));
  fireEvent.change(screen.getByLabelText("What to change"), { target: { value: request } });
  press("Apply changes");
  await screen.findByText(`Done: ${request}.`);
  await waitFor(() => expect(screen.getByRole("button", { name: "Checkpoints" })).toBeEnabled());
}

const faqFolder = (more: Record<string, string | Uint8Array> = {}) =>
  memoryFolder({ ...inFolder(FAQ, sppbFiles()), ...more });

/** Opens the restore dialog of a checkpoint. */
async function askRestore(name: RegExp) {
  await waitFor(() => expect(screen.getByRole("button", { name: "Checkpoints" })).toBeEnabled());
  press("Checkpoints");
  const row = (await screen.findByText(name)).closest("li") as HTMLElement;
  fireEvent.click(within(row).getByRole("button", { name: "Restore…" }));
  return screen.findByRole("dialog", { name: "Restore this checkpoint?" });
}
const answer = async (dialog: HTMLElement, name: string) => {
  const button = within(dialog).getByRole("button", { name });
  await waitFor(() => expect(button).toBeEnabled());
  fireEvent.click(button);
};

describe("checkpoints in the creator apps", () => {
  it("an AI change can be undone after a restart, and restored again", async () => {
    const folder = faqFolder();
    const before = Object.fromEntries(folder.fs);
    const sdk = await openFaq(folder);
    await askAi(sdk);
    const changed = plugins(folder.fs);
    expect(changed[ADMIN]).toContain("// Color");

    cleanup();
    await openFaq(folder, Object.fromEntries(sdk.store));
    fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
    await waitFor(() => expect(plugins(folder.fs)).toEqual(before));

    // Undo made a checkpoint of its own.
    await answer(await askRestore(/^Before undoing “Color”$/), "Restore");
    await waitFor(() => expect(plugins(folder.fs)).toEqual(changed));
    // Nothing of it is in the plugin.
    expect(Object.keys(changed).some((p) => p.includes("oxide-history/"))).toBe(false);
  });

  it("restoring asks about unsaved edits, and loses them only when told to", async () => {
    const folder = faqFolder();
    const before = Object.fromEntries(folder.fs);
    const sdk = await openFaq(folder);
    await askAi(sdk);
    const type = async () => {
      fireEvent.click(screen.getByRole("button", { name: /^site\.php/ }));
      fireEvent.change(await codeOf(/site\.php$/), { target: { value: "<?php // mine" } });
    };
    await type();
    const dialog = await askRestore(/^Before “Color”$/);
    expect(await within(dialog).findByText("1 file with unsaved edits")).toBeInTheDocument();
    expect(within(dialog).getByText("addons/c10faq/c10faq.css")).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(await codeOf()).toHaveValue("<?php // mine");

    await answer(await askRestore(/^Before “Color”$/), "Save my edits and restore");
    await waitFor(() => expect(plugins(folder.fs)).toEqual(before));
    // The edits are in the checkpoint that was made first.
    await answer(await askRestore(/^Before an earlier checkpoint was restored$/), "Restore");
    await waitFor(() => expect(folder.fs.get(SITE)).toBe("<?php // mine"));
    expect(folder.fs.get(ADMIN)).toContain("// Color");
  });

  it("a restore that fails halfway changes nothing", async () => {
    const folder = faqFolder();
    const sdk = await openFaq(folder);
    await askAi(sdk);
    const now = plugins(folder.fs);
    const dialog = await askRestore(/^Before “Color”$/);
    const write = folder.api.write.getMockImplementation()!;
    let failed = false;
    folder.api.write.mockImplementation(async (p, d) => {
      if (p === ADMIN && !failed) {
        failed = true;
        throw new Error("The file is locked.");
      }
      await write(p, d);
    });
    await answer(dialog, "Restore");
    expect(await screen.findByText(/The file is locked.*Nothing was changed/)).toBeInTheDocument();
    expect(plugins(folder.fs)).toEqual(now);
  });

  it("without a checkpoint the AI changes nothing", async () => {
    const folder = faqFolder();
    const before = Object.fromEntries(folder.fs);
    const sdk = await openFaq(folder);
    folder.api.write.mockImplementation(async () => {
      throw new Error("The disk is full.");
    });
    sdk.ai.json.mockResolvedValue({
      summary: "x",
      files: [{ path: "script.php", action: "edit", purpose: "x" }],
    });
    fireEvent.change(screen.getByLabelText("What to change"), { target: { value: "Go" } });
    press("Apply changes");
    expect(
      await screen.findByText(/No checkpoint could be made.*disk is full/),
    ).toBeInTheDocument();
    expect(sdk.ai.edit).not.toHaveBeenCalled();
    expect(Object.fromEntries(folder.fs)).toEqual(before);
  });

  it("shows what the AI changed, and puts one file back", async () => {
    const folder = faqFolder();
    const sdk = await openFaq(folder);
    await askAi(sdk);
    press("See the changes");
    const view = await screen.findByRole("region", { name: "Comparison" });
    const admin = within(view).getByRole("article", { name: "addons/c10faq/admin.php" });
    expect(within(admin).getByText("// Color")).toBeInTheDocument();
    const css = within(view).getByRole("article", { name: "addons/c10faq/c10faq.css" });
    expect(within(css).getByText("new")).toBeInTheDocument();
    fireEvent.click(within(css).getByRole("button", { name: "Put this file back" }));
    await waitFor(() => expect(folder.fs.has(CSS)).toBe(false));
    expect(folder.fs.get(ADMIN)).toContain("// Color");
    expect(await within(view).findByText("Put back")).toBeInTheDocument();
    // The rest of the change can still be undone.
    await waitFor(() => expect(screen.getByRole("button", { name: "Undo" })).toBeEnabled());
    press("Undo");
    await waitFor(() => expect(folder.fs.get(ADMIN)).not.toContain("// Color"));
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Undo" })).not.toBeInTheDocument(),
    );
    // Each checkpoint says what came after it.
    press("Checkpoints");
    const list = await screen.findByRole("list", { name: "Checkpoints" });
    expect(
      within(list)
        .getAllByText(/^Before /)
        .map((p) => p.textContent),
    ).toEqual([
      "Before putting back admin.php",
      "Before putting back c10faq.css",
      "Before “Color”",
    ]);
  });

  it("Undo goes back several AI changes, one at a time", async () => {
    const folder = faqFolder();
    const before = Object.fromEntries(folder.fs);
    const sdk = await openFaq(folder);
    await askAi(sdk, "One");
    await askAi(sdk, "Two");
    press("Undo");
    await waitFor(() => expect(folder.fs.get(ADMIN)).not.toContain("// Two"));
    expect(folder.fs.get(ADMIN)).toContain("// One");
    await waitFor(() => expect(screen.getByRole("button", { name: "Undo" })).toBeEnabled());
    press("Undo");
    await waitFor(() => expect(plugins(folder.fs)).toEqual(before));
  });

  it("a deleted addon comes back whole, or goes for good after a second question", async () => {
    const icon = new Uint8Array([0, 255, 7]);
    const folder = faqFolder({ [`${FAQ}/icon.png`]: icon });
    const before = Object.fromEntries(folder.fs);
    fakeSdk(folder.api);
    mount(sppbApp);
    const remove = async () => {
      fireEvent.click(await screen.findByRole("button", { name: "Delete C10 FAQ widget" }));
      fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Delete" }));
      fireEvent.click(await screen.findByRole("button", { name: /1 deleted addon can be/ }));
      expect(plugins(folder.fs)).toEqual({});
      return screen.findByRole("dialog", { name: "Deleted addons" });
    };
    fireEvent.click(within(await remove()).getByRole("button", { name: "Restore" }));
    await waitFor(() => expect(plugins(folder.fs)).toEqual(before));

    const again = await remove();
    fireEvent.click(within(again).getByRole("button", { name: "Delete for good…" }));
    expect(folder.fs.size).toBeGreaterThan(0);
    fireEvent.click(within(again).getByRole("button", { name: "Delete for good" }));
    await waitFor(() => expect(folder.fs.size).toBe(0));
  });

  it("deleting an addon that is in use changes nothing", async () => {
    const folder = faqFolder();
    const before = Object.fromEntries(folder.fs);
    fakeSdk(folder.api);
    mount(sppbApp);
    folder.api.rename.mockRejectedValue(new Error("Access is denied."));
    fireEvent.click(await screen.findByRole("button", { name: "Delete C10 FAQ widget" }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Delete" }));
    expect(await screen.findByText(/Access is denied.*Nothing was deleted/)).toBeInTheDocument();
    expect(Object.fromEntries(folder.fs)).toEqual(before);
  });

  it("an addon replaced from a ZIP can be restored", async () => {
    const folder = faqFolder({ [`${FAQ}/mine.txt`]: "mine" });
    const before = Object.fromEntries(folder.fs);
    const sdk = fakeSdk(folder.api);
    mount(sppbApp);
    const zip = new JSZip();
    for (const [p, v] of Object.entries(sppbFiles())) zip.file(`${FAQ}/${p}`, `${v}\n`);
    const file = new File([await zip.generateAsync({ type: "arraybuffer" })], "a.zip");
    sdk.files.pick.mockResolvedValue([file]);
    fireEvent.click(await screen.findByRole("button", { name: "Import ZIP" }));
    fireEvent.click(
      within(await screen.findByRole("dialog", { name: "Replace it?" })).getByRole("button", {
        name: "Replace",
      }),
    );
    await screen.findByRole("heading", { level: 1, name: /C10 FAQ/ });
    expect(folder.fs.has(`${FAQ}/mine.txt`)).toBe(false);
    await answer(await askRestore(/^Before it was replaced from a ZIP file$/), "Restore");
    await waitFor(() => expect(plugins(folder.fs)).toEqual(before));
  });

  it("deleting a file makes a checkpoint; a new file never empties one that is there", async () => {
    const folder = faqFolder();
    const before = Object.fromEntries(folder.fs);
    await openFaq(folder);
    fireEvent.click(screen.getByRole("button", { name: "script.php" }));
    press("Delete file");
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(folder.fs.has(`${FAQ}/script.php`)).toBe(false));
    await answer(await askRestore(/^Before deleting script\.php$/), "Restore");
    await waitFor(() => expect(plugins(folder.fs)).toEqual(before));

    await waitFor(() => expect(screen.getByRole("button", { name: "New file" })).toBeEnabled());
    press("New file");
    fireEvent.change(screen.getByLabelText("Path inside the plugin"), {
      target: { value: "Script.php" },
    });
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "OK" }));
    expect(await screen.findByText(/Script\.php is there already/)).toBeInTheDocument();
    expect(plugins(folder.fs)).toEqual(before);
  });
});

describe("the workbench", () => {
  it("a save reads no other plugin again, and not this one either", async () => {
    const folder = memoryFolder({
      ...inFolder(FAQ, sppbFiles()),
      ...inFolder("plg_sppagebuilder_other", sppbFiles("other", "Other")),
    });
    fakeSdk(folder.api);
    mount(sppbApp);
    fireEvent.click(
      (await screen.findAllByRole("button", { name: "Edit C10 FAQ widget" }))[0] as HTMLElement,
    );
    const code = await codeOf();
    await waitFor(() => expect(screen.getByRole("button", { name: "Checkpoints" })).toBeEnabled());
    folder.api.list.mockClear();
    folder.api.readText.mockClear();
    fireEvent.change(code, { target: { value: "<?php // saved" } });
    fireEvent.keyDown(code, { key: "s", ctrlKey: true });
    await waitFor(() => expect([...folder.fs.values()]).toContain("<?php // saved"));
    await waitFor(() => expect(screen.queryByText("● unsaved")).not.toBeInTheDocument());
    expect(folder.api.list).not.toHaveBeenCalled();
    expect(folder.api.readText).not.toHaveBeenCalled();
  });

  it("Fix with AI sends the things to check", async () => {
    const folder = faqFolder({ [SITE]: "<?php class Wrong {}" });
    const sdk = await openFaq(folder);
    expect(screen.getByText(/1 thing to check/)).toBeInTheDocument();
    sdk.ai.json.mockResolvedValue({
      summary: "Named it.",
      files: [{ path: "addons/c10faq/site.php", action: "edit", purpose: "the class name" }],
    });
    sdk.ai.edit.mockResolvedValue(edited("<?php class SppagebuilderAddonC10faq {}"));
    fireEvent.change(screen.getByLabelText("What to change"), { target: { value: "Later" } });
    press("Fix with AI");
    await screen.findByText("Named it.");
    const { prompt } = sdk.ai.json.mock.calls[0]?.[0] as { prompt: string };
    expect(prompt).toContain("- addons/c10faq/site.php: the class should be named");
    await waitFor(() => expect(screen.queryByText(/to check before/)).not.toBeInTheDocument());
    // What was being written stays.
    expect(screen.getByLabelText("What to change")).toHaveValue("Later");
  });

  it("asks about the plan first when that is on, and writes nothing after a no", async () => {
    const folder = faqFolder();
    const before = Object.fromEntries(folder.fs);
    const sdk = await openFaq(folder, { settings: { askPlan: true } });
    sdk.ai.json.mockResolvedValue({
      summary: "A plan.",
      files: [{ path: "script.php", action: "edit", purpose: "a comment" }],
    });
    sdk.ai.edit.mockResolvedValue(edited("<?php // yes"));
    fireEvent.change(screen.getByLabelText("What to change"), { target: { value: "Comment" } });
    press("Apply changes");
    expect(
      within(await screen.findByRole("list", { name: "The plan" })).getByText("a comment"),
    ).toBeInTheDocument();
    press("Don't");
    await screen.findByText("Stopped.");
    expect(Object.fromEntries(folder.fs)).toEqual(before);
    press("Apply changes");
    fireEvent.click(await screen.findByRole("button", { name: "Write the files" }));
    await waitFor(() => expect(folder.fs.get(`${FAQ}/script.php`)).toBe("<?php // yes"));
  });

  it("sets the version everywhere at once and packs the ZIP without the history", async () => {
    const site =
      "<?php class SppagebuilderAddonC10faq { const VERSION = '1.0.0'; const MIN_PHP_VERSION = '8.1'; }";
    const folder = faqFolder({ [SITE]: site });
    const sdk = await openFaq(folder);
    expect(screen.getByText(/The version isn't the same everywhere/)).toBeInTheDocument();
    press("Version 1.1.0");
    const dialog = screen.getByRole("dialog", { name: "Version" });
    fireEvent.click(within(dialog).getByRole("button", { name: "1.2.0" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Set and download ZIP" }));
    await waitFor(() => expect(sdk.files.save).toHaveBeenCalled());
    expect(folder.fs.get(SITE)).toBe(site.replace("1.0.0", "1.2.0"));
    const [name, bytes] = sdk.files.save.mock.calls[0]!;
    expect(name).toBe(`${FAQ}-v1.2.0.zip`);
    const names = Object.keys((await JSZip.loadAsync(bytes)).files);
    expect(names.some((n) => n.includes("oxide"))).toBe(false);
    expect(names).toContain(SITE);
  });

  it("sorts and filters the list, and says plainly what isn't an addon", async () => {
    const folder = memoryFolder({
      ...inFolder(FAQ, sppbFiles()),
      "zebra/readme.txt": "x",
    });
    await folder.api.write("zebra/new.txt", "x");
    fakeSdk(folder.api);
    mount(sppbApp);
    expect(await screen.findByText("This folder isn't an addon plugin.")).toBeInTheDocument();
    const names = () => screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent);
    expect(names()).toEqual(["C10 FAQ widget", "zebra"]);
    fireEvent.change(screen.getByLabelText("Sort by"), { target: { value: "changed" } });
    expect(names()).toEqual(["zebra", "C10 FAQ widget"]);
    fireEvent.change(screen.getByLabelText("Show"), { target: { value: "only" } });
    expect(names()).toEqual(["C10 FAQ widget"]);
  });

  it("works for an app that makes several kinds of plugins", async () => {
    // The two creators' kinds in one app, as the Plugin Creator will have four (53e).
    const kindOf = (app: string, name: string) =>
      app
        .slice(0, app.indexOf("const PLATFORM"))
        .replace(/const (addon|widget): Kind/, `export const ${name}: Kind`);
    const { mountApp } = await import("@/test/mountApp");
    const { workbench } = await import("@/test/creatorApps");
    const folder = memoryFolder({
      ...inFolder(FAQ, sppbFiles()),
      "team/team.php": "<?php\n/*\n * Plugin Name: Team\n * Version: 1.0.0\n */",
    });
    const sdk = fakeSdk(folder.api);
    mountApp({
      "a.tsx": kindOf(sppbApp, "a"),
      "b.tsx": kindOf(elementorApp, "b"),
      "App.tsx": `import { Blocks } from "lucide-react";
import { Workbench } from "./workbench";
import { a } from "./a";
import { b } from "./b";
const P = { Icon: Blocks, noun: "plugin", nounPlural: "plugins", kinds: [a, b], categoryLabel: null, categoryHelp: "", vendorLabel: null };
export default function App() { return <Workbench platform={P} />; }`,
      ...workbench,
    });
    expect(await screen.findByText("SP Page Builder addon · FAQ with search.")).toBeInTheDocument();
    expect(screen.getByText("Elementor widget")).toBeInTheDocument();
    press("New plugin");
    const dialog = screen.getByRole("dialog", { name: "New plugin" });
    fireEvent.change(within(dialog).getByLabelText("Name"), { target: { value: "My Thing" } });
    expect(within(dialog).getByText("Folder: plg_sppagebuilder_mything")).toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText("Kind"), { target: { value: "elementor" } });
    expect(within(dialog).getByText("Folder: my-thing")).toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText("What should it do and look like?"), {
      target: { value: "x" },
    });
    sdk.ai.json.mockRejectedValue(new Error("No model."));
    fireEvent.click(within(dialog).getByRole("button", { name: "Generate plugin" }));
    expect(await within(dialog).findByText("No model.")).toBeInTheDocument();
    expect(sdk.ai.json.mock.calls[0]?.[0].system).toContain("Elementor");
  });
});

describe("checkpoints on the disk", () => {
  let folder: Folder;
  const about = { kind: "ai" as const, label: "x", name: "X", version: "1" };
  beforeEach(() => {
    folder = memoryFolder({ "x/a.php": "one", "x/b.png": new Uint8Array([0, 200]), "x/e.txt": "" });
    fakeSdk(folder.api);
  });
  const blobs = () => [...folder.fs.keys()].filter((p) => p.includes("/blobs/"));

  it("keep each content once, and only what is still needed", async () => {
    await cp.snapshot("x", await loadPlugin("x"), about);
    await cp.snapshot("x", await loadPlugin("x"), about);
    expect(blobs()).toHaveLength(3);
    for (let i = 0; i < cp.MOST_CHECKPOINTS; i++) {
      folder.fs.set("x/a.php", `text ${i}`);
      await cp.snapshot("x", await loadPlugin("x"), about);
    }
    const list = await cp.checkpointsOf("x");
    expect(list).toHaveLength(cp.MOST_CHECKPOINTS);
    expect(blobs()).toHaveLength(cp.MOST_CHECKPOINTS + 2);
    // "one" is gone with the checkpoints that had it.
    expect([...folder.fs].filter(([p, v]) => p.includes("/blobs/") && v === "one")).toEqual([]);
    await cp.restore("x", list.at(-1)!, about);
    expect(folder.fs.get("x/a.php")).toBe("text 0");
  });

  it("a damaged copy is noticed before anything is changed", async () => {
    const point = await cp.snapshot("x", await loadPlugin("x"), about);
    folder.fs.set("x/a.php", "two");
    for (const p of blobs()) if (folder.fs.get(p) === "one") folder.fs.set(p, "0ne");
    await expect(cp.restore("x", point, about)).rejects.toThrow(/copy of a\.php is damaged/);
    expect(folder.fs.get("x/a.php")).toBe("two");
  });

  it("restore files, empty ones and folders, and a name in other letters", async () => {
    await folder.api.mkdir("x/empty");
    const point = await cp.snapshot("x", await loadPlugin("x"), about);
    const before = plugins(folder.fs);
    await folder.api.delete("x/empty");
    await folder.api.rename("x/a.php", "x/A.php");
    await folder.api.delete("x/e.txt");
    await folder.api.write("x/new/deep/c.txt", "c");
    folder.api.delete.mockClear();
    await cp.restore("x", point, about);
    expect(plugins(folder.fs)).toEqual(before);
    expect((await loadPlugin("x")).dirs).toEqual(["empty"]);
    // On Windows A.php and a.php are one file: writing must come after deleting.
    const order = (m: { mock: { calls: unknown[][]; invocationCallOrder: number[] } }, p: string) =>
      m.mock.invocationCallOrder[m.mock.calls.map((c) => c[0]).lastIndexOf(p)]!;
    expect(order(folder.api.delete, "x/A.php")).toBeLessThan(order(folder.api.write, "x/a.php"));
  });

  it("an entry whose plugin was never moved isn't listed", async () => {
    folder.api.rename.mockRejectedValueOnce(new Error("in use"));
    await expect(cp.moveAway("x", "x", { ...about, kind: "delete" })).rejects.toThrow("in use");
    expect(await cp.checkpointsOf("x")).toEqual([]);
    expect(folder.fs.has("x/a.php")).toBe(true);
  });
});

describe("the workbench's helpers", () => {
  it("SHA-256 is SHA-256", () => {
    for (const n of [0, 1, 55, 56, 63, 64, 65, 119, 120, 1000, 70_001]) {
      const data = Uint8Array.from({ length: n }, (_, i) => (i * 31 + n) & 255);
      expect(sha256(data), String(n)).toBe(createHash("sha256").update(data).digest("hex"));
    }
  });

  it("compares by line, folds what is the same, and a comparison holds both versions", () => {
    const lines = Array.from({ length: 40 }, (_, i) => `line ${i}`);
    const after = [...lines];
    after.splice(20, 1, "changed", "and more");
    const c = compare(lines.join("\r\n"), after.join("\n"));
    expect([c.gone, c.added]).toEqual([1, 2]);
    expect(c.rows[0]).toEqual({ kind: "gap", lines: 17 });
    expect(c.rows.flatMap((r) => (r.kind === "new" ? [r.b] : []))).toEqual([21, 22]);
    expect(c.rows.at(-1)).toMatchObject({ kind: "gap" });
    expect(compare("a", "a").rows).toEqual([]);
    expect(compare(null, "a\nb").added).toBe(2);
    let seed = 7;
    const random = (n: number) => (seed = (seed * 16807) % 2147483647) % n;
    for (let i = 0; i < 300; i++) {
      const make = () => Array.from({ length: random(9) + 1 }, () => "abcd"[random(4)]).join("\n");
      const [a, b] = [make(), make()];
      const { rows } = compare(a, b, 99);
      const side = (not: string) =>
        rows.flatMap((r) => (r.kind === "gap" || r.kind === not ? [] : [r.text])).join("\n");
      if (a === b) expect(rows).toEqual([]);
      else expect([side("new"), side("gone")]).toEqual([a, b]);
      expect(withoutChange(a, b, b)).toBe(a);
    }
  });

  it("finds a plugin's own version and leaves others alone", () => {
    const f = (path: string, content: string) => ({ path, content, size: content.length });
    const files = [
      f(
        "a.php",
        "define( 'C10_FAQ_VERSION', '2.0.0' );\ndefine('C10_FAQ_MIN_PHP_VERSION', '7.4');",
      ),
      f("b.php", "/**\n * @version 2.0.0\n */\nclass B { public const VERSION = '1.9.0'; }"),
      f("c.php", "/**\n * @version 3.1\n */"),
      f("vendor/lib.php", "const VERSION = '5.0.0';"),
    ];
    const places = phpVersions(files, "C10_FAQ", "2.0.0");
    expect(places.map((p) => [p.path, p.value])).toEqual([
      ["a.php", "2.0.0"],
      ["b.php", "1.9.0"],
      ["b.php", "2.0.0"],
    ]);
    expect(versionProblem(places)).toContain("b.php has 1.9.0");
    const next = withVersion(files, places, "2.10.0");
    expect([...next.keys()].sort()).toEqual(["a.php", "b.php"]);
    expect(next.get("b.php")).toBe(
      "/**\n * @version 2.10.0\n */\nclass B { public const VERSION = '2.10.0'; }",
    );
    expect(nextVersion("1.4", "patch")).toBe("1.4.1");
    expect(validVersion("1.2.0-beta1")).toBe(true);
    expect(validVersion("1.2'; evil")).toBe(false);
  });
});
