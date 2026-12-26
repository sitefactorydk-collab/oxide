import { fireEvent, screen } from "@testing-library/react";
import { afterEach, vi } from "vitest";
import * as realSdk from "@/appframe/sdk";
import sppbApp from "../../utility-apps/sp-page-builder-addon-creator/App.tsx?raw";
import elementorApp from "../../utility-apps/elementor-widget-creator/App.tsx?raw";
import { fakeHost, mountApp, type Answer } from "./mountApp";

// For the tests of the apps that make plugins: the real SDK and UI kit against a stand-in for
// Oxide whose `folder` is in memory.

export { sppbApp, elementorApp };

const shared = import.meta.glob<string>("../../utility-apps/_shared/workbench/*", {
  query: "?raw",
  import: "default",
  eager: true,
});
export const workbench = Object.fromEntries(
  Object.entries(shared).map(([path, text]) => [`workbench/${path.split("/").at(-1)}`, text]),
);

/** The Plugin Creator's own files. */
const pluginCreator = Object.fromEntries(
  Object.entries(
    import.meta.glob<string>("../../utility-apps/ai-plugin-creator/*.{ts,tsx}", {
      query: "?raw",
      import: "default",
      eager: true,
    }),
  ).map(([path, text]) => [path.split("/").at(-1) ?? "", text]),
);

export type Data = string | Uint8Array;

/** Reads and writes that aren't answered yet. */
let working = 0;

/**
 * A test may end while its app is still writing (a checkpoint, the log). The rest would land
 * in the next test's folder, so every test waits for it here.
 */
afterEach(async () => {
  for (let quiet = 0, i = 0; quiet < 3 && i < 1000; i++) {
    await new Promise((done) => setTimeout(done, 2));
    quiet = working === 0 ? quiet + 1 : 0;
  }
});

/** An in-memory folder with the SDK's `folder` methods (paths relative to it). */
export function memoryFolder(files: Record<string, Data> = {}, chosen = true) {
  const fs = new Map<string, Data>(Object.entries(files));
  /** Folders made without a file in them. */
  const empty = new Set<string>();
  const changed = new Map<string, number>();
  let clock = 1000;
  let info: { path: string; name: string; exists: boolean } | null = chosen
    ? { path: "C:\\work\\addons", name: "addons", exists: true }
    : null;
  const under = (p: string, base: string) => (base ? p.startsWith(`${base}/`) : true);
  const api = {
    get: vi.fn(async () => info),
    choose: vi.fn(async () => {
      info = { path: "C:\\work\\addons", name: "addons", exists: true };
      return info;
    }),
    list: vi.fn(async (path = "", o: { depth?: number } = {}) => {
      const depth = o.depth ?? 1;
      if (path && !empty.has(path) && ![...fs.keys()].some((p) => under(p, path))) {
        throw new Error(`“${path}” doesn't exist in the app's folder.`);
      }
      const out = new Map<string, { path: string; kind: "file" | "dir"; size: number }>();
      for (const [p, v] of fs) {
        if (!under(p, path)) continue;
        const rest = path ? p.slice(path.length + 1) : p;
        const parts = rest.split("/");
        for (let i = 1; i < parts.length && i <= depth; i++) {
          const d = [path, ...parts.slice(0, i)].filter(Boolean).join("/");
          out.set(d, { path: d, kind: "dir", size: 0 });
        }
        if (parts.length <= depth) {
          const size = typeof v === "string" ? new TextEncoder().encode(v).length : v.length;
          out.set(p, { path: p, kind: "file", size });
        }
      }
      for (const d of empty) {
        const parts = (path ? d.slice(path.length + 1) : d).split("/");
        if (under(d, path) && parts.length <= depth) out.set(d, { path: d, kind: "dir", size: 0 });
      }
      return [...out.values()]
        .sort((a, b) => a.path.localeCompare(b.path))
        .map((e) => ({ ...e, modified: changed.get(e.path) ?? 0 }));
    }),
    readText: vi.fn(async (p: string) => {
      const v = fs.get(p);
      if (v === undefined) throw new Error(`${p} doesn't exist`);
      return typeof v === "string" ? v : new TextDecoder().decode(v);
    }),
    readBytes: vi.fn(async (p: string) => {
      const v = fs.get(p);
      if (v === undefined) throw new Error(`${p} doesn't exist`);
      return typeof v === "string" ? new TextEncoder().encode(v) : v;
    }),
    write: vi.fn(async (p: string, d: Data | Blob) => {
      fs.set(p, d instanceof Blob ? new Uint8Array(await d.arrayBuffer()) : d);
      changed.set(p, ++clock);
    }),
    mkdir: vi.fn(async (p: string) => void empty.add(p)),
    delete: vi.fn(async (p: string) => {
      const all = [...fs.keys(), ...empty].filter((k) => k === p || k.startsWith(`${p}/`));
      if (all.length === 0) throw new Error(`“${p}” doesn't exist in the app's folder.`);
      for (const k of all) {
        fs.delete(k);
        empty.delete(k);
      }
    }),
    rename: vi.fn(async (from: string, to: string) => {
      const has = (p: string) => [...fs.keys(), ...empty].some((k) => k === p || under(k, p));
      if (!has(from)) throw new Error(`“${from}” doesn't exist in the app's folder.`);
      if (has(to)) throw new Error(`“${to}” already exists.`);
      for (const k of [...empty]) {
        if (k !== from && !k.startsWith(`${from}/`)) continue;
        empty.delete(k);
        empty.add(to + k.slice(from.length));
      }
      for (const [k, v] of [...fs]) {
        if (k === from || k.startsWith(`${from}/`)) {
          fs.delete(k);
          fs.set(to + k.slice(from.length), v);
        }
      }
    }),
  };
  return { api, fs };
}

/** Oxide's side: `ai`, `files` and `folder` are mocks, the rest is `fakeHost`'s. */
export function fakeSdk(folder: ReturnType<typeof memoryFolder>["api"], stored = {}) {
  let model = "lmstudio/fake-model";
  let vision: boolean | null = true;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  type Call = (o: any) => any;
  const ai = { text: vi.fn<Call>(), json: vi.fn<Call>(), edit: vi.fn<Call>() };
  const files = {
    pick: vi.fn(async () => [] as File[]),
    save: vi.fn<(name: string, bytes: Uint8Array) => Promise<boolean>>(async () => true),
  };
  const call =
    (work: (p: Record<string, unknown>, event: (e: unknown) => void) => unknown): Answer =>
    async (p, o) =>
      work(p, o.event);
  // A busy PC's disk answers a little after the file is there. `VITE_SLOW_DISK=60 npm test`
  // finds the tests that don't wait for it.
  const lag = Number(import.meta.env.VITE_SLOW_DISK ?? 0);
  const busy = (work: (p: Record<string, unknown>) => unknown): Answer =>
    call(async (p) => {
      working++;
      try {
        return await work(p);
      } finally {
        working--;
      }
    });
  const late = (work: (p: Record<string, unknown>) => unknown): Answer =>
    busy(async (p) => {
      const r = await work(p);
      if (lag > 0) await new Promise((done) => setTimeout(done, lag));
      return r;
    });
  const text = (p: Record<string, unknown>) => String(p.path ?? "");
  const host = fakeHost(
    {
      "app.info": () => ({ textModel: model, vision }),
      "text.generate": call(async (p, event) => {
        if (p.json) return { json: await ai.json(p) };
        const onText = (piece: string) => event({ type: "delta", text: piece });
        return ai.text({ ...p, onText });
      }),
      "text.edit": call((p, event) =>
        ai.edit({
          ...p,
          onStage: (stage: string, note: string | null = null) =>
            event({ type: "stage", stage, note }),
        }),
      ),
      "folder.get": () => folder.get(),
      "folder.choose": () => folder.choose(),
      "folder.list": busy(async (p) => ({
        entries: await folder.list(text(p), { depth: p.depth as number | undefined }),
      })),
      "folder.read": busy(async (p) => {
        if (p.as !== "base64") return { content: await folder.readText(text(p)) };
        const bytes = await folder.readBytes(text(p));
        return { content: btoa(String.fromCharCode(...bytes)) };
      }),
      "folder.write": late((p) =>
        folder.write(
          text(p),
          typeof p.text === "string"
            ? p.text
            : Uint8Array.from(atob(String(p.base64)), (c) => c.charCodeAt(0)),
        ),
      ),
      "folder.mkdir": late((p) => folder.mkdir(text(p))),
      "folder.delete": late((p) => folder.delete(text(p))),
      "folder.rename": late((p) => folder.rename(String(p.from), String(p.to))),
    },
    stored,
  );
  vi.spyOn(realSdk.files, "pick").mockImplementation(files.pick);
  vi.spyOn(realSdk.files, "save").mockImplementation(files.save as never);
  return {
    ai,
    files,
    host,
    store: host.store,
    /** Another model is chosen in the app's settings. */
    choose(name: string, sees: boolean | null = true) {
      model = name;
      vision = sees;
      realSdk.settingsChanged();
    },
  };
}

export function mount(app: string) {
  return mountApp({ "App.tsx": app, ...workbench });
}

export const mountPluginCreator = () => mountApp({ ...pluginCreator, ...workbench });

/** The code window, once Oxide's editor is there. */
export const codeOf = (file = /\.\w+$/) =>
  screen.findByRole("textbox", { name: file }) as Promise<HTMLTextAreaElement>;
export const press = (name: string | RegExp) =>
  fireEvent.click(screen.getByRole("button", { name }));
/** Without what Oxide keeps beside the plugins. */
export const plugins = (fs: Map<string, Data>) =>
  Object.fromEntries([...fs].filter(([p]) => !p.startsWith(".oxide-history/")));

/** A small, valid SP Page Builder addon plugin (`c10faq`), its paths inside the plugin. */
export function sppbFiles(el = "c10faq", P = "C10faq"): Record<string, string> {
  const up = el.toUpperCase();
  return {
    [`${el}.xml`]: `<?xml version="1.0" encoding="utf-8"?>
<extension type="plugin" group="sppagebuilder" method="upgrade">
	<name>PLG_SPPAGEBUILDER_${up}</name>
	<version>1.1.0</version>
	<description>PLG_SPPAGEBUILDER_${up}_XML_DESCRIPTION</description>
	<namespace path="src">C10\\Plugin\\Sppagebuilder\\${P}</namespace>
	<scriptfile>script.php</scriptfile>
	<files>
		<folder plugin="${el}">services</folder>
		<folder>src</folder>
		<folder>addons</folder>
		<folder>language</folder>
	</files>
</extension>`,
    "script.php": "<?php \\defined('_JEXEC') or die;",
    "services/provider.php": `<?php use C10\\Plugin\\Sppagebuilder\\${P}\\Extension\\${P};`,
    [`src/Extension/${P}.php`]: `<?php namespace C10\\Plugin\\Sppagebuilder\\${P}\\Extension; final class ${P} {}`,
    [`language/en-GB/plg_sppagebuilder_${el}.sys.ini`]: `PLG_SPPAGEBUILDER_${up}="SP Page Builder - C10 FAQ widget"\nPLG_SPPAGEBUILDER_${up}_XML_DESCRIPTION="FAQ with search."`,
    [`addons/${el}/admin.php`]: `<?php SpAddonsConfig::addonConfig(['type' => 'repeatable', 'addon_name' => '${el}', 'title' => 'C10 FAQ widget']);`,
    [`addons/${el}/site.php`]: `<?php class SppagebuilderAddon${P} extends SppagebuilderAddons { public function render() { return '<div class="sppb-addon-${el} ${el}__grid"></div>'; } }`,
  };
}

/** The file a per-file request asks for. */
export const askedFile = (prompt: string) =>
  prompt.match(/Write the complete (?:content of|new version of) (\S+) \(/)?.[1] ?? "";

/** `ai.text` answering each file request from `files` (as `filesFor(path)`). */
export const writesFiles =
  (filesFor: (path: string) => string) =>
  async (o: { prompt: string; onText?: (d: string, t: string) => void }) => {
    const text = filesFor(askedFile(o.prompt));
    o.onText?.(text, text);
    return { text, model: "lmstudio/fake-model", truncated: false };
  };

/** What `ai.edit` answers: the new content, edited with `n` blocks or rewritten. */
export const edited = (content: string, n = 1, rewritten = false) => ({
  content,
  changed: true,
  edits: rewritten
    ? []
    : Array.from({ length: n }, () => ({ old: "x", new: "y", replaceAll: false })),
  ranges: [],
  summary: "",
  rewritten,
  retried: false,
  model: "lmstudio/fake-model",
});

export const inFolder = (folderName: string, files: Record<string, string>) =>
  Object.fromEntries(Object.entries(files).map(([p, v]) => [`${folderName}/${p}`, v]));
