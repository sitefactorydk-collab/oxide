import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { DTS_FILE, sdkTypes } from "../../scripts/sdk-dts.mjs";
import { UI_DTS_FILE, uiTypes } from "../../scripts/ui-dts.mjs";
import * as ui from "./ui";

// The app builder's model learns the SDK from oxide-sdk.d.ts (compiled into Oxide). It must
// say what sdk.ts does: after changing the SDK, run `npm run sdk-types`.
it("oxide-sdk.d.ts matches sdk.ts", async () => {
  const fresh = await sdkTypes();
  expect(readFileSync(DTS_FILE, "utf8").replace(/\r\n/g, "\n")).toBe(fresh);
  expect(fresh).toContain("export declare const ai");
  expect(fresh).not.toContain("function connect");
}, 120_000);

// The same for the parts of the UI kit it learns.
it("oxide-ui.d.ts matches the UI kit", async () => {
  const fresh = await uiTypes();
  expect(readFileSync(UI_DTS_FILE, "utf8").replace(/\r\n/g, "\n")).toBe(fresh);
  const names = [...fresh.matchAll(/^export declare (?:const|function) (\w+)/gm)].map((m) => m[1]);
  expect(names).toContain("ToolShell");
  expect(names.filter((n) => !(String(n) in ui))).toEqual([]);
  // Everything it says is in it: no other file of the kit, no names that aren't declared.
  expect(fresh).not.toMatch(/import\(/);
  const known = new Set([...fresh.matchAll(/(?:interface|type) (\w+)|^ {2}(\w+),$/gm)].flat());
  for (const m of fresh.matchAll(
    /: (?:Array<)?(Run\w*|History\w*|MenuEntry|SaveOption|\w+Props)\b/g,
  )) {
    expect(known).toContain(m[1]);
  }
  // Local models have little room: the prompt has the whole SDK too.
  expect(fresh.length).toBeLessThan(11_000);
}, 120_000);
