import { describe, expect, it } from "vitest";

// The built-in apps share one look (Phase 53): colours come from Oxide's tokens by name.
const files = import.meta.glob<string>("../../../utility-apps/**/*.{ts,tsx}", {
  query: "?raw",
  import: "default",
  eager: true,
});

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
  it.each([...byApp])("%s uses no raw colours", (_app, raw) => expect(raw).toEqual([]));

  it("what the apps share and what new apps start from is looked at too", () => {
    expect(byApp.has("_shared")).toBe(true);
    expect(byApp.has("_template")).toBe(true);
    expect(byApp.size).toBe(11);
  });
});
