import * as Babel from "@babel/standalone";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import JSZip from "jszip";
import * as JSZipNs from "jszip";
import * as Lucide from "lucide-react";
import * as React from "react";
import * as ReactMarkdown from "react-markdown";
import * as RemarkGfm from "remark-gfm";
import { describe, expect, it, vi } from "vitest";
import type { Transform } from "@/frame/run";
import { appComponent, loadApp } from "@/appframe/loader";
import pluginApp from "../../../utility-apps/ai-plugin-creator/App.tsx?raw";

const transform = ((Babel as { transform?: Transform }).transform ??
  (Babel as unknown as { default: { transform: Transform } }).default.transform) as Transform;

const esm = (ns: object) => ({
  ...ns,
  __esModule: true,
  default: (ns as { default?: unknown }).default ?? ns,
});

/** A stand-in for the `oxide` SDK, the way a fake provider would answer. */
function fakeSdk(over: Record<string, unknown> = {}) {
  const sdk = {
    ai: {
      text: vi.fn(),
      json: vi.fn(),
      info: vi.fn(async () => ({ textModel: "lmstudio/fake-model" })),
    },
    web: { fetch: vi.fn(), crawl: vi.fn() },
    files: {
      pick: vi.fn(async () => []),
      save: vi.fn(async () => true),
      zip: vi.fn(async () => new Blob(["zip"])),
      readText: vi.fn(async () => "file text"),
      toBase64: vi.fn(async () => "QkFTRTY0"),
    },
    storage: { get: vi.fn(async () => undefined), set: vi.fn(async () => undefined) },
    app: { copy: vi.fn(async () => undefined), id: "x", name: "x", theme: "light" },
    ...over,
  };
  return sdk;
}

function mount(source: string, sdk: ReturnType<typeof fakeSdk>) {
  const exports = loadApp([{ path: "App.tsx", content: source }], "App.tsx", {
    transform,
    modules: {
      react: esm(React),
      "lucide-react": esm(Lucide),
      "react-markdown": esm(ReactMarkdown),
      "remark-gfm": esm(RemarkGfm),
      jszip: esm(JSZipNs),
      oxide: esm(sdk),
    },
  });
  const App = appComponent(exports) as React.ComponentType;
  return render(<App />);
}

describe("the built-in Utility Apps", () => {
  it("Plugin Creator: generates a WordPress plugin, shows its files and saves a ZIP", async () => {
    const sdk = fakeSdk();
    sdk.ai.json.mockResolvedValue({
      files: [
        { path: "awesome-seo/awesome-seo.php", content: "<?php // main" },
        { path: "../evil/readme.txt", content: "notes" },
      ],
    });
    mount(pluginApp, sdk);
    fireEvent.change(screen.getByPlaceholderText("e.g. Awesome SEO"), {
      target: { value: "Awesome SEO" },
    });
    fireEvent.change(screen.getByPlaceholderText(/Describe what the extension should do/), {
      target: { value: "Add meta tags" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Generate Extension/ }));
    expect(await screen.findByText("awesome-seo.php")).toBeInTheDocument();
    expect(screen.getByText("<?php // main")).toBeInTheDocument();
    expect(screen.getByText("evil")).toBeInTheDocument();
    const req = sdk.ai.json.mock.calls[0]?.[0] as { prompt: string; schema: object };
    expect(req.prompt).toContain("expert CMS developer for WordPress");
    expect(req.prompt).toContain("Create a new installable extension");
    expect(req.prompt).toContain("Add meta tags");
    expect(req.schema).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Save to ZIP file/ }));
    await waitFor(() => expect(sdk.files.save).toHaveBeenCalled());
    const [name, blob] = sdk.files.save.mock.calls[0] as unknown as [string, Blob];
    expect(name).toBe("awesome-seo-v1.0.0.zip");
    const zip = await JSZip.loadAsync(blob);
    expect(
      Object.keys(zip.files)
        .filter((p) => !zip.files[p]?.dir)
        .sort(),
    ).toEqual(["awesome-seo/awesome-seo.php", "evil/readme.txt"]);
  });

  it("Plugin Creator: modifies an uploaded ZIP and keeps the files the model left alone", async () => {
    const sdk = fakeSdk();
    const old = new JSZip();
    old.file("old/old.php", "<?php // old");
    old.file("old/logo.png", new Uint8Array([137, 80, 78, 71]));
    const bytes = await old.generateAsync({ type: "arraybuffer" });
    sdk.files.pick.mockResolvedValue([new File([bytes], "old.zip")] as never);
    sdk.ai.json.mockResolvedValue({ files: [{ path: "old/old.php", content: "<?php // new" }] });
    mount(pluginApp, sdk);
    await act(async () => {
      fireEvent.click(screen.getByText("Drag & drop a ZIP file here"));
    });
    expect(await screen.findByText("old.zip")).toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText("e.g. Awesome SEO"), { target: { value: "Old" } });
    fireEvent.change(screen.getByPlaceholderText(/Describe what the extension should do/), {
      target: { value: "Rename things" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Modify Extension/ }));
    expect(await screen.findByText("logo.png")).toBeInTheDocument();
    const req = sdk.ai.json.mock.calls[0]?.[0] as { prompt: string };
    expect(req.prompt).toContain("Modify the provided extension");
    expect(req.prompt).toContain("--- FILE: old/old.php ---\n<?php // old");
    expect(req.prompt).not.toContain("logo.png");
    fireEvent.click(screen.getByRole("button", { name: /Save to ZIP file/ }));
    await waitFor(() => expect(sdk.files.save).toHaveBeenCalled());
    const blob = (sdk.files.save.mock.calls[0] as unknown as [string, Blob])[1];
    const zip = await JSZip.loadAsync(blob);
    expect(await zip.file("old/old.php")?.async("string")).toBe("<?php // new");
    expect(Array.from((await zip.file("old/logo.png")?.async("uint8array")) ?? [])).toEqual([
      137, 80, 78, 71,
    ]);
  });

  it("Plugin Creator: the ZIP keeps its images when the upload is removed or swapped", async () => {
    const zipFile = async (name: string, logo: number) => {
      const z = new JSZip();
      z.file("old/old.php", "<?php // old");
      z.file("old/logo.png", new Uint8Array([logo]));
      return new File([await z.generateAsync({ type: "arraybuffer" })], name);
    };
    const sdk = fakeSdk();
    sdk.files.pick.mockResolvedValue([await zipFile("old.zip", 1)] as never);
    sdk.ai.json.mockResolvedValue({ files: [{ path: "old/old.php", content: "<?php // new" }] });
    mount(pluginApp, sdk);
    fireEvent.click(screen.getByText("Drag & drop a ZIP file here"));
    await screen.findByText("old.zip");
    fireEvent.change(screen.getByPlaceholderText("e.g. Awesome SEO"), { target: { value: "Old" } });
    fireEvent.change(screen.getByPlaceholderText(/Describe what the extension should do/), {
      target: { value: "Rename things" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Modify Extension/ }));
    await screen.findByText("logo.png");
    const savedLogo = async () => {
      sdk.files.save.mockClear();
      fireEvent.click(screen.getByRole("button", { name: /Save to ZIP file/ }));
      await waitFor(() => expect(sdk.files.save).toHaveBeenCalled());
      const blob = (sdk.files.save.mock.calls[0] as unknown as [string, Blob])[1];
      const zip = await JSZip.loadAsync(blob);
      return Array.from((await zip.file("old/logo.png")?.async("uint8array")) ?? []);
    };

    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    expect(await savedLogo()).toEqual([1]);

    // Another ZIP chosen for the next run doesn't get into this one.
    sdk.files.pick.mockResolvedValue([await zipFile("other.zip", 2)] as never);
    fireEvent.click(screen.getByText("Drag & drop a ZIP file here"));
    await screen.findByText("other.zip");
    expect(await savedLogo()).toEqual([1]);
  });
});
