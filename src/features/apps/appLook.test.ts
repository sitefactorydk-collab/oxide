import { describe, expect, it } from "vitest";

// The built-in apps share one look (Phase 53): colours come from Oxide's tokens by name.
const files = import.meta.glob<string>("../../../utility-apps/**/*.{ts,tsx}", {
  query: "?raw",
  import: "default",
  eager: true,
});

/** Apps that aren't on the UI kit yet. This list only gets shorter. */
const NOT_YET = ["ai-plugin-creator", "_template"];

const RAW =
  /\b(?:bg|text|border|ring|from|to|via|fill|stroke|divide|outline|accent|caret)-(?:(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-\d+|white|black|\[#)|\bdark:(?=\S)/g;

const byApp = new Map<string, string[]>();
for (const [path, text] of Object.entries(files)) {
  const app = path.split("/utility-apps/")[1]?.split("/")[0] ?? "";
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
    expect(NOT_YET.filter((app) => (byApp.get(app) ?? []).length === 0)).toEqual([]);
    // What the apps share is looked at too.
    expect(byApp.has("_shared")).toBe(true);
  });
});
