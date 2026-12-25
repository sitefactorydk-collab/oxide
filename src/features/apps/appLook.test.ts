import { describe, expect, it } from "vitest";

// The built-in apps share one look (Phase 53): colours come from Oxide's tokens by name.
const files = import.meta.glob<string>("../../../utility-apps/*/*.{ts,tsx}", {
  query: "?raw",
  import: "default",
  eager: true,
});

/** Apps that aren't on the UI kit yet. This list only gets shorter. */
const NOT_YET = [
  "readability-tone-analyzer",
  "ai-html-table-from-image",
  "ai-svg-creator",
  "multi-purpose-ai-translator",
  "llms-txt-generator",
  "ai-plugin-creator",
  "sp-page-builder-addon-creator",
  "elementor-widget-creator",
  "_template",
];

const RAW =
  /\b(?:bg|text|border|ring|from|to|via|fill|stroke|divide|outline|accent|caret)-(?:(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-\d+|white|black|\[#)|\bdark:/g;

const byApp = new Map<string, string[]>();
for (const [path, text] of Object.entries(files)) {
  const app = path.split("/").at(-2) ?? "";
  const list = byApp.get(app) ?? [];
  list.push(...(text.match(RAW) ?? []).map((m) => `${path.split("/").at(-1)}: ${m}`));
  byApp.set(app, list);
}

describe("the built-in apps' look", () => {
  it.each([...byApp].filter(([app]) => !NOT_YET.includes(app)))(
    "%s uses no raw colours",
    (_app, raw) => expect(raw).toEqual([]),
  );

  it("the list of apps that aren't converted yet is right", () => {
    expect(NOT_YET.filter((app) => (byApp.get(app) ?? []).length === 0 && byApp.has(app))).toEqual(
      // The creators' App.tsx have no classes of their own; their Workbench.tsx does.
      [],
    );
    expect(NOT_YET.every((app) => byApp.has(app))).toBe(true);
  });
});
