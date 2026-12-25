import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import JSZip from "jszip";
import { describe, expect, it, vi } from "vitest";
import {
  codeOf,
  edited,
  fakeSdk,
  inFolder,
  memoryFolder,
  mount,
  plugins,
  sppbFiles,
  writesFiles,
  type Data,
} from "@/test/creatorApps";
import sppbApp from "../../../utility-apps/sp-page-builder-addon-creator/App.tsx?raw";
import elementorApp from "../../../utility-apps/elementor-widget-creator/App.tsx?raw";

// Each test loads a whole app: that can take more than 5 s while the PC is busy.
vi.setConfig({ testTimeout: 15_000 });

// SP Page Builder Addons and Elementor Widgets.

describe("the plugin creator apps", () => {
  it("SP Page Builder: asks for a folder, generates an addon and opens it in the editor", async () => {
    const { api, fs } = memoryFolder({}, false);
    const sdk = fakeSdk(api);
    const files = sppbFiles();
    sdk.ai.json.mockResolvedValue({
      summary: "Made the FAQ addon.",
      files: Object.keys(files).map((path) => ({ path, action: "create", purpose: `the ${path}` })),
    });
    sdk.ai.text.mockImplementation(writesFiles((path) => files[path] ?? ""));
    mount(sppbApp);
    fireEvent.click(await screen.findByRole("button", { name: /Choose folder/ }));
    expect(await screen.findByText(/No addons in addons yet/)).toBeInTheDocument();
    expect(api.choose).toHaveBeenCalled();

    fireEvent.click(screen.getAllByRole("button", { name: /New addon/ })[0] as HTMLElement);
    const dialog = screen.getByRole("dialog", { name: "New addon" });
    fireEvent.change(within(dialog).getByLabelText("Name"), { target: { value: "C10 FAQ" } });
    expect(within(dialog).getByText("Folder: plg_sppagebuilder_c10faq")).toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText("What should it do and look like?"), {
      target: { value: "An FAQ with categories" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: /Generate addon/ }));

    // The editor: the addon's name from its language file, its files, no problems.
    expect(
      await screen.findByRole("heading", { level: 1, name: /C10 FAQ widget/ }),
    ).toBeInTheDocument();
    const req = sdk.ai.json.mock.calls[0]?.[0] as { system: string; prompt: string };
    expect(req.system).toContain("SppagebuilderAddon");
    expect(req.system).toContain("Joomla 6");
    expect(req.prompt).toContain("Element name (E): c10faq");
    expect(req.prompt).toContain("An FAQ with categories");
    expect(req.prompt).toContain("Step 1: the plan");
    // Then one plain-text request per planned file, each with the plan and the files so far.
    const fileReqs = sdk.ai.text.mock.calls.map((c) => (c[0] as { prompt: string }).prompt);
    expect(fileReqs).toHaveLength(Object.keys(files).length);
    expect(fileReqs[0]).toContain("## The plan");
    expect(fileReqs[0]).toContain("Write the complete content of c10faq.xml");
    expect(fileReqs[1]).toContain("--- FILE: c10faq.xml ---");
    expect(fs.has("plg_sppagebuilder_c10faq/addons/c10faq/site.php")).toBe(true);
    expect(screen.queryByText(/things? to check/)).not.toBeInTheDocument();
    expect(screen.getByText("Made the FAQ addon.")).toBeInTheDocument();

    // Download ZIP: the plugin's folder inside, named with the version.
    fireEvent.click(screen.getByRole("button", { name: "Download ZIP" }));
    await waitFor(() => expect(sdk.files.save).toHaveBeenCalled());
    const [name, bytes] = sdk.files.save.mock.calls[0] as unknown as [string, Uint8Array];
    expect(name).toBe("plg_sppagebuilder_c10faq-v1.1.0.zip");
    const zip = await JSZip.loadAsync(bytes);
    expect(zip.file("plg_sppagebuilder_c10faq/c10faq.xml")).toBeTruthy();
    expect(zip.file("plg_sppagebuilder_c10faq/addons/c10faq/admin.php")).toBeTruthy();
  });

  it("SP Page Builder: edits a file by hand, changes it with AI and undoes the change", async () => {
    const { api, fs } = memoryFolder(inFolder("plg_sppagebuilder_c10faq", sppbFiles()));
    const sdk = fakeSdk(api);
    mount(sppbApp);
    fireEvent.click(await screen.findByRole("button", { name: "Edit C10 FAQ widget" }));
    expect(
      await screen.findByRole("heading", { level: 1, name: /C10 FAQ widget/ }),
    ).toBeInTheDocument();

    // By hand: Ctrl+S saves the file.
    fireEvent.click(screen.getByRole("button", { name: "site.php" }));
    const code = await codeOf(/site\.php$/);
    expect(code.value).toContain("class SppagebuilderAddonC10faq");
    fireEvent.change(code, { target: { value: `${code.value}\n// mine` } });
    expect(screen.getByText("● unsaved")).toBeInTheDocument();
    fireEvent.keyDown(code, { key: "s", ctrlKey: true });
    await waitFor(() =>
      expect(fs.get("plg_sppagebuilder_c10faq/addons/c10faq/site.php")).toContain("// mine"),
    );

    // With AI: the files go to the model, the answer is written, Undo puts them back.
    sdk.ai.json.mockResolvedValue({
      summary: "Added a title color.",
      files: [
        { path: "addons/c10faq/admin.php", action: "update", purpose: "a title color field" },
        {
          path: "plg_sppagebuilder_c10faq/addons/c10faq/assets/css/c10faq.css",
          action: "create",
          purpose: "the title color",
        },
      ],
    });
    // The existing file is changed through ai.edit, the new one written whole.
    sdk.ai.edit.mockResolvedValue(edited("<?php // with color\n"));
    sdk.ai.text.mockImplementation(writesFiles(() => "```css\n.x{}\n```"));
    fireEvent.change(screen.getByLabelText("What to change"), {
      target: { value: "Add a title color" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Apply changes/ }));
    expect(await screen.findByText("Added a title color.")).toBeInTheDocument();
    const req = sdk.ai.json.mock.calls[0]?.[0] as { prompt: string };
    expect(req.prompt).toContain("--- FILE: addons/c10faq/site.php ---");
    expect(req.prompt).toContain("// mine");
    expect(req.prompt).toContain("Add a title color");
    const ed = sdk.ai.edit.mock.calls[0]?.[0] as {
      path: string;
      content: string;
      request: string;
      context: string;
      mode: string;
    };
    expect(ed.path).toBe("addons/c10faq/admin.php");
    expect(ed.content).toContain("addon_name");
    expect(ed.mode).toBe("edit");
    expect(ed.request).toContain("a title color field");
    expect(ed.context).toContain("## The plan");
    expect(ed.context).toContain("--- FILE: addons/c10faq/site.php ---");
    expect((sdk.ai.text.mock.calls[0]?.[0] as { thinking?: boolean }).thinking).toBe(false);
    const second = (sdk.ai.text.mock.calls[0]?.[0] as { prompt: string }).prompt;
    expect(second).toContain("Write the complete content of addons/c10faq/assets/css/c10faq.css");
    expect(second).toContain("--- FILE: addons/c10faq/admin.php ---\n<?php // with color");
    expect(fs.get("plg_sppagebuilder_c10faq/addons/c10faq/admin.php")).toBe(
      "<?php // with color\n",
    );
    expect(fs.get("plg_sppagebuilder_c10faq/addons/c10faq/assets/css/c10faq.css")).toBe(".x{}\n");

    fireEvent.click(screen.getByRole("button", { name: /Undo/ }));
    await waitFor(() =>
      expect(fs.get("plg_sppagebuilder_c10faq/addons/c10faq/admin.php")).toContain("addon_name"),
    );
    expect(fs.has("plg_sppagebuilder_c10faq/addons/c10faq/assets/css/c10faq.css")).toBe(false);
  });

  it("SP Page Builder: a file cut off at the output limit stops the change, Undo keeps working", async () => {
    const { api, fs } = memoryFolder(inFolder("plg_sppagebuilder_c10faq", sppbFiles()));
    const sdk = fakeSdk(api);
    mount(sppbApp);
    fireEvent.click(await screen.findByRole("button", { name: "Edit C10 FAQ widget" }));
    await screen.findByRole("heading", { level: 1, name: /C10 FAQ widget/ });
    sdk.ai.json.mockResolvedValue({
      summary: "A new layout.",
      files: [
        { path: "addons/c10faq/admin.php", action: "update", purpose: "layout fields" },
        { path: "addons/c10faq/site.php", action: "update", purpose: "the new layout" },
        { path: "script.php", action: "delete", purpose: "not needed" },
      ],
    });
    sdk.ai.edit
      .mockResolvedValueOnce(edited("<?php // new admin\n"))
      .mockRejectedValueOnce(
        new Error(
          "The model's rewrite of addons/c10faq/site.php was cut off at its output limit after 16 characters, so the file wasn't changed.",
        ),
      );
    fireEvent.change(screen.getByLabelText("What to change"), {
      target: { value: "A new layout" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Apply changes/ }));
    // In the error bar and in the history.
    expect(
      await screen.findAllByText(/Stopped after 1 file: addons\/c10faq\/site.php: .*was cut off/),
    ).toHaveLength(2);
    expect(fs.get("plg_sppagebuilder_c10faq/addons/c10faq/admin.php")).toBe("<?php // new admin\n");
    expect(fs.get("plg_sppagebuilder_c10faq/addons/c10faq/site.php")).toContain(
      "SppagebuilderAddon",
    );
    expect(fs.has("plg_sppagebuilder_c10faq/script.php")).toBe(true);
    // The request stays for another try; Undo puts back the written file.
    expect((screen.getByLabelText("What to change") as HTMLTextAreaElement).value).toBe(
      "A new layout",
    );
    fireEvent.click(screen.getByRole("button", { name: /Undo/ }));
    await waitFor(() =>
      expect(fs.get("plg_sppagebuilder_c10faq/addons/c10faq/admin.php")).toContain("addon_name"),
    );
  });

  it("SP Page Builder: edits one function of site.php with edit blocks and shows a rewrite fallback", async () => {
    const site = [
      "<?php",
      "class SppagebuilderAddonC10faq extends SppagebuilderAddons {",
      "\tpublic function render() {",
      "\t\treturn '<div class=\"c10faq\"></div>';",
      "\t}",
      "",
      "\tpublic function stylesheets() {",
      "\t\treturn [];",
      "\t}",
      "}",
      "",
    ].join("\r\n");
    const files = { ...sppbFiles(), "addons/c10faq/site.php": site };
    const { api, fs } = memoryFolder(inFolder("plg_sppagebuilder_c10faq", files));
    const sdk = fakeSdk(api);
    mount(sppbApp);
    fireEvent.click(await screen.findByRole("button", { name: "Edit C10 FAQ widget" }));
    await screen.findByRole("heading", { level: 1, name: /C10 FAQ widget/ });
    sdk.ai.json.mockResolvedValue({
      summary: "Added a subtitle.",
      files: [
        { path: "addons/c10faq/site.php", action: "edit", purpose: "render the subtitle" },
        { path: "addons/c10faq/admin.php", action: "edit", purpose: "a subtitle field" },
      ],
    });
    // site.php: one block replacing render()'s body (as the engine would); admin.php: the
    // blocks didn't apply, so it came back rewritten. The second answer waits, so the
    // progress list can be read.
    const before = "\t\treturn '<div class=\"c10faq\"></div>';";
    const after = "\t\treturn '<div class=\"c10faq\"><p>' . $subtitle . '</p></div>';";
    sdk.ai.edit.mockImplementationOnce(
      async (o: { content: string; onStage?: (s: string) => void }) => {
        o.onStage?.("edits");
        return edited(o.content.replace(before, after));
      },
    );
    let finish: (v: unknown) => void = () => undefined;
    sdk.ai.edit.mockImplementationOnce((o: { onStage?: (s: string, n: string | null) => void }) => {
      o.onStage?.("edits", null);
      o.onStage?.("retry", "not found");
      o.onStage?.("rewrite", "the corrected edit blocks didn't apply either");
      return new Promise((resolve) => {
        finish = resolve;
      });
    });
    fireEvent.change(screen.getByLabelText("What to change"), {
      target: { value: "Add a subtitle field" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Apply changes/ }));

    const progress = await screen.findByLabelText("Progress");
    expect(await within(progress).findByText("edited (1 change)")).toBeInTheDocument();
    expect(within(progress).getByText("rewriting")).toBeInTheDocument();
    // Only render() changed; everything else in site.php is byte for byte the same.
    const written = fs.get("plg_sppagebuilder_c10faq/addons/c10faq/site.php") as string;
    expect(written).toBe(site.replace(before, after));
    expect(written.split("\r\n").filter((l, i) => l !== site.split("\r\n")[i])).toEqual([after]);
    const asked = sdk.ai.edit.mock.calls.map(
      (c) => c[0] as { path: string; mode: string; content: string; context: string },
    );
    expect(asked.map((a) => [a.path, a.mode])).toEqual([
      ["addons/c10faq/site.php", "edit"],
      ["addons/c10faq/admin.php", "edit"],
    ]);
    // A smaller request: the related files in full (same folder, top level), the file being
    // edited only once (as `content`), the others by name.
    const ctx = asked[0]?.context ?? "";
    expect(ctx).toContain("--- FILE: addons/c10faq/admin.php ---");
    expect(ctx).toContain("--- FILE: c10faq.xml ---");
    expect(ctx).not.toContain("--- FILE: addons/c10faq/site.php ---");
    expect(ctx).not.toContain("--- FILE: services/provider.php ---");
    expect(ctx).toMatch(/other files \(not shown here[^)]*\): .*services\/provider\.php/);
    expect(ctx).toContain("## The plan");
    // The file requests ask for no thinking; the plan keeps the model's default.
    expect((sdk.ai.edit.mock.calls[0]?.[0] as { thinking?: boolean }).thinking).toBe(false);
    expect((sdk.ai.json.mock.calls[0]?.[0] as { thinking?: boolean }).thinking).toBe(true);
    // The second edit sees the first one's result.
    expect(asked[1]?.context).toContain(after);

    await act(async () => finish(edited("<?php // rewritten admin\n", 0, true)));
    expect(await screen.findByText("Added a subtitle.")).toBeInTheDocument();
    expect(fs.get("plg_sppagebuilder_c10faq/addons/c10faq/admin.php")).toBe(
      "<?php // rewritten admin\n",
    );
    // The history says what was done to each file.
    expect(
      screen.getByText(
        "addons/c10faq/site.php (edited, 1 change), addons/c10faq/admin.php (rewritten, fallback)",
      ),
    ).toBeInTheDocument();
    expect(sdk.ai.text).not.toHaveBeenCalled();
  });

  it("SP Page Builder: Settings turn thinking on or off for the plan and the files", async () => {
    const { api } = memoryFolder(inFolder("plg_sppagebuilder_c10faq", sppbFiles()));
    const sdk = fakeSdk(api);
    mount(sppbApp);
    // Settings is on the addon list. Defaults: think before planning, not before each file.
    // Switch both.
    await screen.findByRole("button", { name: "Edit C10 FAQ widget" });
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    const plan = await screen.findByRole("switch", { name: /Think before planning/ });
    const files = screen.getByRole("switch", { name: /Think before writing or editing/ });
    expect(plan).toBeChecked();
    expect(files).not.toBeChecked();
    fireEvent.click(plan);
    fireEvent.click(files);
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(sdk.store.get("settings")).toMatchObject({ thinkPlan: false, thinkFiles: true }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Edit C10 FAQ widget" }));
    await screen.findByRole("heading", { level: 1, name: /C10 FAQ widget/ });
    sdk.ai.json.mockResolvedValue({
      summary: "Done.",
      files: [{ path: "addons/c10faq/site.php", action: "edit", purpose: "a subtitle" }],
    });
    sdk.ai.edit.mockResolvedValue(edited("<?php // edited\n"));
    fireEvent.change(screen.getByLabelText("What to change"), {
      target: { value: "Add a subtitle" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Apply changes/ }));
    expect(await screen.findByText("Done.")).toBeInTheDocument();
    expect((sdk.ai.json.mock.calls[0]?.[0] as { thinking?: boolean }).thinking).toBe(false);
    expect((sdk.ai.edit.mock.calls[0]?.[0] as { thinking?: boolean }).thinking).toBe(true);
  });

  it("SP Page Builder: a planned rewrite writes the whole file through ai.edit", async () => {
    const { api, fs } = memoryFolder(inFolder("plg_sppagebuilder_c10faq", sppbFiles()));
    const sdk = fakeSdk(api);
    mount(sppbApp);
    fireEvent.click(await screen.findByRole("button", { name: "Edit C10 FAQ widget" }));
    await screen.findByRole("heading", { level: 1, name: /C10 FAQ widget/ });
    sdk.ai.json.mockResolvedValue({
      summary: "New layout.",
      files: [{ path: "addons/c10faq/site.php", action: "rewrite", purpose: "a new layout" }],
    });
    sdk.ai.edit.mockResolvedValue(edited("<?php // all new\n", 0, true));
    fireEvent.change(screen.getByLabelText("What to change"), {
      target: { value: "Redo the layout" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Apply changes/ }));
    expect(await screen.findByText("New layout.")).toBeInTheDocument();
    expect((sdk.ai.edit.mock.calls[0]?.[0] as { mode: string }).mode).toBe("rewrite");
    expect(fs.get("plg_sppagebuilder_c10faq/addons/c10faq/site.php")).toBe("<?php // all new\n");
    expect(screen.getByText("addons/c10faq/site.php (rewritten)")).toBeInTheDocument();
  });

  it("SP Page Builder: the browser clones (renaming the element), deletes and imports", async () => {
    const { api, fs } = memoryFolder(inFolder("plg_sppagebuilder_c10faq", sppbFiles()));
    const sdk = fakeSdk(api);
    mount(sppbApp);
    expect(await screen.findByText("C10 FAQ widget")).toBeInTheDocument();
    expect(screen.getByText("v1.1.0")).toBeInTheDocument();
    expect(screen.getByText("FAQ with search.")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Clone C10 FAQ widget" }));
    const dialog = screen.getByRole("dialog", { name: /Clone/ });
    fireEvent.change(within(dialog).getByLabelText("Name of the copy"), {
      target: { value: "Team FAQ" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: /Clone/ }));
    await waitFor(() => expect(fs.has("plg_sppagebuilder_teamfaq/teamfaq.xml")).toBe(true));
    const site = fs.get("plg_sppagebuilder_teamfaq/addons/teamfaq/site.php") as string;
    expect(site).toContain("class SppagebuilderAddonTeamfaq");
    expect(site).toContain("sppb-addon-teamfaq teamfaq__grid");
    const xml = fs.get("plg_sppagebuilder_teamfaq/teamfaq.xml") as string;
    expect(xml).toContain("PLG_SPPAGEBUILDER_TEAMFAQ");
    expect(xml).toContain('plugin="teamfaq"');
    expect(xml).toContain("Sppagebuilder\\Teamfaq");
    expect(fs.has("plg_sppagebuilder_teamfaq/src/Extension/Teamfaq.php")).toBe(true);
    expect(fs.get("plg_sppagebuilder_c10faq/addons/c10faq/site.php")).toContain("C10faq");

    // Back in the browser: delete the original.
    fireEvent.click(await screen.findByRole("button", { name: "Back to addons" }));
    fireEvent.click(await screen.findByRole("button", { name: "Delete C10 FAQ widget" }));
    fireEvent.click(
      within(screen.getByRole("dialog", { name: /Delete/ })).getByRole("button", {
        name: /Delete/,
      }),
    );
    // It is out of the folder, whole, and can come back (see Checkpoints.test.tsx).
    await waitFor(() =>
      expect(fs.has("plg_sppagebuilder_c10faq/addons/c10faq/site.php")).toBe(false),
    );
    expect(Object.keys(plugins(fs)).every((p) => p.startsWith("plg_sppagebuilder_teamfaq/"))).toBe(
      true,
    );
    expect([...fs.keys()].some((p) => /^\.oxide-history\/.*\/site\.php$/.test(p))).toBe(true);

    // Import: a ZIP with the plugin's folder inside.
    const zip = new JSZip();
    for (const [p, v] of Object.entries(sppbFiles("hello", "Hello"))) {
      zip.file(`plg_sppagebuilder_hello/${p}`, v);
    }
    zip.file("plg_sppagebuilder_hello/addons/hello/assets/images/icon.png", new Uint8Array([1, 2]));
    zip.file("__MACOSX/._junk", "x");
    const bytes = await zip.generateAsync({ type: "arraybuffer" });
    sdk.files.pick.mockResolvedValue([new File([bytes], "hello.zip")]);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Import ZIP/ }));
    });
    await waitFor(() => expect(fs.has("plg_sppagebuilder_hello/hello.xml")).toBe(true));
    expect(fs.get("plg_sppagebuilder_hello/addons/hello/assets/images/icon.png")).toEqual(
      new Uint8Array([1, 2]),
    );
    expect([...fs.keys()].some((k) => k.includes("__MACOSX"))).toBe(false);
  });

  /** Opens the c10faq addon and has the AI change its admin.php and add a CSS file. */
  async function changedByAi() {
    const { api, fs } = memoryFolder(inFolder("plg_sppagebuilder_c10faq", sppbFiles()));
    const sdk = fakeSdk(api);
    mount(sppbApp);
    fireEvent.click(await screen.findByRole("button", { name: "Edit C10 FAQ widget" }));
    await screen.findByRole("heading", { level: 1, name: /C10 FAQ widget/ });
    sdk.ai.json.mockResolvedValue({
      summary: "Added a title color.",
      files: [
        { path: "addons/c10faq/admin.php", action: "edit", purpose: "a title color field" },
        { path: "addons/c10faq/c10faq.css", action: "create", purpose: "the title color" },
      ],
    });
    sdk.ai.edit.mockResolvedValue(edited("<?php // with color\n"));
    sdk.ai.text.mockImplementation(writesFiles(() => ".x{}"));
    fireEvent.change(screen.getByLabelText("What to change"), { target: { value: "Color" } });
    fireEvent.click(screen.getByRole("button", { name: /Apply changes/ }));
    await screen.findByText("Added a title color.");
    const at = (p: string) => fs.get(`plg_sppagebuilder_c10faq/addons/c10faq/${p}`);
    /** Types into a file's code; Ctrl+S when `save`. */
    const type = async (file: string, value: string, save: boolean) => {
      fireEvent.click(screen.getByRole("button", { name: new RegExp(`^${file}`) }));
      const code = await codeOf(new RegExp(`${file}$`));
      fireEvent.change(code, { target: { value } });
      if (!save) return;
      fireEvent.keyDown(code, { key: "s", ctrlKey: true });
      await waitFor(() => expect(at(file)).toBe(value));
    };
    return { api, fs, at, type };
  }

  it("Undo asks before it takes back files edited by hand since the AI change", async () => {
    const { at, type } = await changedByAi();
    await type("admin.php", "<?php // with color, and mine\n", true);

    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    let dialog = await screen.findByRole("dialog", { name: "Undo the AI change?" });
    expect(within(dialog).getByText("addons/c10faq/admin.php")).toBeInTheDocument();
    expect(within(dialog).queryByText("addons/c10faq/c10faq.css")).not.toBeInTheDocument();
    // The same line was changed by both, so the edit can't be told from the AI's.
    expect(within(dialog).getByText("stays as it is")).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(at("admin.php")).toBe("<?php // with color, and mine\n");
    expect(at("c10faq.css")).toBe(".x{}\n");

    // Keeping them undoes the rest; the kept file can still be undone afterwards.
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    dialog = await screen.findByRole("dialog", { name: "Undo the AI change?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Keep my edits" }));
    await waitFor(() => expect(at("c10faq.css")).toBeUndefined());
    expect(at("admin.php")).toBe("<?php // with color, and mine\n");

    fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
    dialog = await screen.findByRole("dialog", { name: "Undo the AI change?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Undo everything" }));
    await waitFor(() => expect(at("admin.php")).toContain("addon_name"));
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Undo" })).not.toBeInTheDocument(),
    );
  });

  it("Undo keeps unsaved edits in other files, and asks about those in changed ones", async () => {
    const { at, type } = await changedByAi();
    await type("site.php", "<?php // half a thought", false);
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(at("admin.php")).toContain("addon_name"));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(await screen.findByText("● unsaved")).toBeInTheDocument();
    expect(await codeOf()).toHaveValue("<?php // half a thought");
  });

  it("Undo asks about unsaved edits in a file the AI changed", async () => {
    const { at, type } = await changedByAi();
    await type("admin.php", "<?php // not saved yet", false);
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    const dialog = await screen.findByRole("dialog", { name: "Undo the AI change?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Keep my edits" }));
    await waitFor(() => expect(at("c10faq.css")).toBeUndefined());
    expect(at("admin.php")).toBe("<?php // with color\n");
    await waitFor(async () => expect(await codeOf()).toHaveValue("<?php // not saved yet"));
  });

  it("Undo takes back only the AI's lines in a file edited since", async () => {
    const { api, fs } = memoryFolder({
      ...inFolder("plg_sppagebuilder_c10faq", sppbFiles()),
      // Windows line ends; the code window writes plain ones.
      "plg_sppagebuilder_c10faq/addons/c10faq/site.php":
        "<?php\r\nconst VERSION = '1.0.0';\r\n$a = 1;\r\n$b = 2;\r\n",
    });
    const sdk = fakeSdk(api);
    mount(sppbApp);
    fireEvent.click(await screen.findByRole("button", { name: "Edit C10 FAQ widget" }));
    await screen.findByRole("heading", { level: 1, name: /C10 FAQ widget/ });
    sdk.ai.json.mockResolvedValue({
      summary: "Raised the version.",
      files: [{ path: "addons/c10faq/site.php", action: "edit", purpose: "the version" }],
    });
    sdk.ai.edit.mockResolvedValue(
      edited("<?php\r\n// AI was here\r\nconst VERSION = '9.9.9';\r\n$a = 1;\r\n$b = 2;\r\n"),
    );
    fireEvent.change(screen.getByLabelText("What to change"), { target: { value: "Version" } });
    fireEvent.click(screen.getByRole("button", { name: /Apply changes/ }));
    await screen.findByText("Raised the version.");

    // One edit saved, one not yet.
    fireEvent.click(screen.getByRole("button", { name: /^site\.php/ }));
    const site = "plg_sppagebuilder_c10faq/addons/c10faq/site.php";
    const saved = "<?php\n// AI was here\nconst VERSION = '9.9.9';\n$a = 1;\n$b = 2;\n// mine\n";
    const code = await codeOf(/site\.php$/);
    fireEvent.change(code, { target: { value: saved } });
    fireEvent.keyDown(code, { key: "s", ctrlKey: true });
    await waitFor(() => expect(fs.get(site)).toBe(saved));
    fireEvent.change(code, { target: { value: `${saved}// not saved\n` } });

    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    const dialog = await screen.findByRole("dialog", { name: "Undo the AI change?" });
    expect(within(dialog).queryByText(/stays as it is/)).not.toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Keep my edits" }));
    const back = "<?php\nconst VERSION = '1.0.0';\n$a = 1;\n$b = 2;\n// mine\n";
    await waitFor(() => expect(fs.get(site)).toBe(back));
    await waitFor(async () => expect(await codeOf()).toHaveValue(`${back}// not saved\n`));
    expect(screen.queryByRole("button", { name: "Undo" })).not.toBeInTheDocument();
  });

  it("shows the model chosen in the app's settings while the editor is open", async () => {
    const { api } = memoryFolder(inFolder("plg_sppagebuilder_c10faq", sppbFiles()));
    const sdk = fakeSdk(api);
    mount(sppbApp);
    fireEvent.click(await screen.findByRole("button", { name: "Edit C10 FAQ widget" }));
    expect(await screen.findByText("fake-model")).toBeInTheDocument();
    act(() => sdk.choose("strata/other-model"));
    expect(await screen.findByText("other-model")).toBeInTheDocument();
  });

  /** Picks a ZIP of the c10faq addon (its script.php says `new`) and answers Replace. */
  async function replaceFromZip(sdk: ReturnType<typeof fakeSdk>) {
    const zip = new JSZip();
    const list = { ...sppbFiles(), "script.php": "<?php // new" };
    for (const [p, v] of Object.entries(list)) zip.file(`plg_sppagebuilder_c10faq/${p}`, v);
    const bytes = await zip.generateAsync({ type: "arraybuffer" });
    sdk.files.pick.mockResolvedValue([new File([bytes], "c10faq.zip")]);
    fireEvent.click(await screen.findByRole("button", { name: /Import ZIP/ }));
    const dialog = await screen.findByRole("dialog", { name: "Replace it?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Replace" }));
  }

  it("Import → Replace swaps the folder and leaves nothing half done", async () => {
    const old = { ...sppbFiles(), "mine.txt": "only in the old one" };
    const { api, fs } = memoryFolder(inFolder("plg_sppagebuilder_c10faq", old));
    const sdk = fakeSdk(api);
    mount(sppbApp);
    await screen.findByText("C10 FAQ widget");
    await replaceFromZip(sdk);
    await screen.findByRole("heading", { level: 1, name: /C10 FAQ widget/ });
    expect(await api.readText("plg_sppagebuilder_c10faq/script.php")).toBe("<?php // new");
    expect(fs.has("plg_sppagebuilder_c10faq/mine.txt")).toBe(false);
    // The old one is a checkpoint; nothing is left of the swap itself.
    expect(Object.keys(plugins(fs)).filter((k) => k.startsWith("."))).toEqual([]);
    const kept = [...fs].find(([p]) => p.startsWith(".oxide-history/") && p.endsWith("/mine.txt"));
    expect(kept?.[1]).toBe("only in the old one");
  });

  it("Import → Replace keeps the old plugin when the new one can't be written", async () => {
    const before = inFolder("plg_sppagebuilder_c10faq", sppbFiles());
    const { api, fs } = memoryFolder(before);
    const sdk = fakeSdk(api);
    mount(sppbApp);
    await screen.findByText("C10 FAQ widget");
    const write = api.write.getMockImplementation() as (p: string, d: Data) => Promise<void>;
    let n = 0;
    api.write.mockImplementation(async (p, d) => {
      if (++n > 3) throw new Error("The disk is full.");
      await write(p, d as Data);
    });
    await replaceFromZip(sdk);
    expect(await screen.findByText(/The disk is full.*wasn't changed/)).toBeInTheDocument();
    expect(Object.fromEntries(fs)).toEqual(before);
  });

  it("Import → Replace puts the old plugin back when the swap fails halfway", async () => {
    const before = inFolder("plg_sppagebuilder_c10faq", sppbFiles());
    const { api, fs } = memoryFolder(before);
    const sdk = fakeSdk(api);
    mount(sppbApp);
    await screen.findByText("C10 FAQ widget");
    const rename = api.rename.getMockImplementation() as (a: string, b: string) => Promise<void>;
    api.rename.mockImplementation(async (from, to) => {
      if (from.startsWith(".oxide-new-")) throw new Error("Access is denied.");
      await rename(from, to);
    });
    await replaceFromZip(sdk);
    expect(await screen.findByText(/Access is denied.*wasn't changed/)).toBeInTheDocument();
    expect(Object.fromEntries(fs)).toEqual(before);
  });

  it("a plugin left aside by a swap that was cut short is put back", async () => {
    const { api, fs } = memoryFolder(inFolder(".oxide-old-plg_sppagebuilder_c10faq", sppbFiles()));
    fakeSdk(api);
    mount(sppbApp);
    expect(await screen.findByText("C10 FAQ widget")).toBeInTheDocument();
    expect(fs.has("plg_sppagebuilder_c10faq/c10faq.xml")).toBe(true);
    expect([...fs.keys()].some((k) => k.startsWith("."))).toBe(false);
  });

  it("Elementor: imports a widget plugin, flags problems and clones it under a new slug", async () => {
    const { api, fs } = memoryFolder();
    const sdk = fakeSdk(api);
    const zip = new JSZip();
    zip.file(
      "c10-faq/c10-faq.php",
      `<?php
/**
 * Plugin Name: C10 FAQ
 * Description: An FAQ widget.
 * Version: 2.0.0
 * Text Domain: c10-faq
 */
if ( ! defined( 'ABSPATH' ) ) exit;
define( 'C10_FAQ_VERSION', '2.0.0' );
add_action( 'elementor/widgets/register', function ( $m ) { $m->register( new \\C10Faq\\C10_Faq_Widget() ); } );`,
    );
    zip.file(
      "c10-faq/widgets/class-c10-faq-widget.php",
      `<?php
namespace C10Faq;
if ( ! defined( 'ABSPATH' ) ) exit;
class C10_Faq_Widget extends \\Elementor\\Widget_Base {
  public function get_name(): string { return 'c10_faq'; }
  protected function render(): void { echo '<div class="c10-faq">'; }
}`,
    );
    sdk.files.pick.mockResolvedValue([
      new File([await zip.generateAsync({ type: "arraybuffer" })], "c10-faq-2.0.0.zip"),
    ]);
    mount(elementorApp);
    expect(await screen.findByText(/No widgets in addons yet/)).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getAllByRole("button", { name: /Import ZIP/ })[0] as HTMLElement);
    });
    expect(await screen.findByRole("heading", { level: 1, name: /C10 FAQ/ })).toBeInTheDocument();
    expect(fs.has("c10-faq/widgets/class-c10-faq-widget.php")).toBe(true);
    // The header lacks "Requires Plugins: elementor".
    expect(screen.getByText(/1 thing to check/)).toBeInTheDocument();
    expect(screen.getByText(/Requires Plugins: elementor/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /^Clone$/ }));
    const dialog = screen.getByRole("dialog", { name: /Clone/ });
    fireEvent.change(within(dialog).getByLabelText("Name of the copy"), {
      target: { value: "Team FAQ" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: /Clone/ }));
    await waitFor(() => expect(fs.has("team-faq/team-faq.php")).toBe(true));
    const main = fs.get("team-faq/team-faq.php") as string;
    expect(main).toContain("Plugin Name: Team FAQ");
    expect(main).toContain("TEAM_FAQ_VERSION");
    expect(main).toContain("\\TeamFaq\\Team_Faq_Widget");
    expect(main).toContain("Text Domain: team-faq");
    const widget = fs.get("team-faq/widgets/class-team-faq-widget.php") as string;
    expect(widget).toContain("return 'team_faq';");
    expect(widget).toContain('class="team-faq"');

    // The ZIP has the slug folder inside.
    fireEvent.click(await screen.findByRole("button", { name: "Download ZIP" }));
    await waitFor(() => expect(sdk.files.save).toHaveBeenCalled());
    const [name, bytes] = sdk.files.save.mock.calls[0] as unknown as [string, Uint8Array];
    expect(name).toBe("team-faq-2.0.0.zip");
    expect((await JSZip.loadAsync(bytes)).file("team-faq/team-faq.php")).toBeTruthy();
  });

  it("Elementor: a new widget's prompt names every identifier from the slug", async () => {
    const { api } = memoryFolder();
    const sdk = fakeSdk(api);
    sdk.ai.json.mockRejectedValue(Object.assign(new Error("Stopped."), { code: "cancelled" }));
    mount(elementorApp);
    fireEvent.click(
      (await screen.findAllByRole("button", { name: /New widget/ }))[0] as HTMLElement,
    );
    const dialog = screen.getByRole("dialog", { name: "New widget" });
    fireEvent.change(within(dialog).getByLabelText("Name"), { target: { value: "Price Table" } });
    fireEvent.change(within(dialog).getByLabelText("What should it do and look like?"), {
      target: { value: "Three plans" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: /Generate widget/ }));
    await waitFor(() => expect(sdk.ai.json).toHaveBeenCalled());
    const req = sdk.ai.json.mock.calls[0]?.[0] as { system: string; prompt: string };
    expect(req.system).toContain("\\Elementor\\Widget_Base");
    expect(req.system).toContain("elementor/widgets/register");
    expect(req.prompt).toContain("Slug (S): price-table");
    expect(req.prompt).toContain("Class name: Price_Table_Widget");
    expect(req.prompt).toContain("Namespace: PriceTable");
  });
});
