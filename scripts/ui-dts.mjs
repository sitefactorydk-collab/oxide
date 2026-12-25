// Writes `src/appframe/oxide-ui.d.ts`: the types of the parts of `oxide/ui` (the UI kit in
// `src/appframe/ui/`) that the app builder's model gets (Phase 53e). They are compiled into
// Oxide (`crates/oxide-agent/src/apps/builder.rs`), so they must match the kit:
// `npm run sdk-types` regenerates the file, and a Vitest test fails when it is stale.
//
// Only what a tool needs is in it, written short: the prompt has the whole SDK too, and local
// models have little room. What is left out still works in an app.
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import * as prettier from "prettier";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const KIT = path.join(ROOT, "src/appframe/ui/index.ts");
export const UI_DTS_FILE = path.join(ROOT, "src/appframe/oxide-ui.d.ts");

/** What the model gets, in this order. */
const PARTS = {
  "shell.d.ts": ["ToolShellProps", "ToolShell", "RunNotice"],
  "run.d.ts": ["RunStatus", "RunContext", "Run", "useRun"],
  "store.d.ts": ["useDraft", "HistoryEntry", "History", "useHistory"],
  "history.d.ts": ["HistoryButton"],
  "files.d.ts": ["FileDropProps", "FileDrop"],
  "code.d.ts": ["CodeView"],
  "parts.d.ts": [
    "ButtonProps",
    "Button",
    "IconButton",
    "CopyButton",
    "MenuEntry",
    "MenuButton",
    "SaveOption",
    "SaveMenu",
    "Field",
    "TextInput",
    "TextArea",
    "Select",
    "Toggle",
    "Segmented",
    "Options",
    "Notice",
    "EmptyState",
    "Panel",
    "Badge",
    "Dialog",
  ],
};

const HEADER = `// The main parts of \`oxide/ui\`, Oxide's UI kit (generated from src/appframe/ui by
// scripts/ui-dts.mjs; run \`npm run sdk-types\` after changing the kit; don't edit by hand).
import type { ButtonHTMLAttributes, FC, InputHTMLAttributes, ReactElement, ReactNode, SelectHTMLAttributes, TextareaHTMLAttributes } from "react";
`;

function declarations() {
  const out = {};
  const options = {
    declaration: true,
    emitDeclarationOnly: true,
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    jsx: ts.JsxEmit.ReactJSX,
    strict: true,
    skipLibCheck: true,
    types: [],
    lib: ["lib.es2022.d.ts", "lib.dom.d.ts", "lib.dom.iterable.d.ts"],
    baseUrl: ROOT,
    paths: { "@/*": ["src/*"] },
  };
  const host = ts.createCompilerHost(options);
  host.writeFile = (name, text) => {
    if (/[\\/]appframe[\\/]ui[\\/]/.test(name)) out[path.basename(name)] = text;
  };
  ts.createProgram([KIT], options, host).emit();
  return out;
}

const nameOf = (stmt) =>
  ts.isVariableStatement(stmt)
    ? stmt.declarationList.declarations[0]?.name.getText()
    : stmt.name?.text;

/** Without what only a compiler needs. */
const short = (text) =>
  text
    .replace(/\(\{[^{}]*\}: /g, "(p: ")
    .replace(/import\("react"\)\.JSX\.Element/g, "ReactElement")
    .replace(
      /import\("react"\)\.ForwardRefExoticComponent<([\s\S]*?) & import\("react"\)\.RefAttributes<\w+>>/g,
      "FC<$1>",
    )
    .replace(/\bButtonKind\b/g, '"primary" | "secondary" | "ghost" | "danger"');

/** The picked declarations as one module, formatted like the repo. */
export async function uiTypes() {
  const files = declarations();
  const parts = [];
  for (const [file, names] of Object.entries(PARTS)) {
    const text = files[file];
    if (!text) throw new Error(`tsc emitted no ${file}`);
    const source = ts.createSourceFile(file, text, ts.ScriptTarget.ES2022, true);
    for (const name of names) {
      const stmt = source.statements.find((s) => nameOf(s) === name);
      if (!stmt) throw new Error(`${name} isn't in ${file} any more`);
      parts.push(short(text.slice(stmt.getFullStart(), stmt.end)).replace(/^\n+/, ""));
    }
  }
  const config = (await prettier.resolveConfig(UI_DTS_FILE)) ?? {};
  return prettier.format(`${HEADER}\n${parts.join("\n")}`, { ...config, parser: "typescript" });
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const text = await uiTypes();
  let old = "";
  try {
    old = readFileSync(UI_DTS_FILE, "utf8");
  } catch {
    // first run
  }
  if (old !== text) writeFileSync(UI_DTS_FILE, text);
  console.log(`${old === text ? "Up to date:" : "Wrote"} src/appframe/oxide-ui.d.ts`);
}
