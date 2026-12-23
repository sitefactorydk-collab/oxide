// Builds `game-runtime/` into `game-templates/common/lib/oxide-game/`: one readable ES module,
// its types, its page for models and its licence, as every new game gets them (Phase 52). The
// files are committed and compiled into `oxide-agent`. Run `npm run game-runtime` after changing
// the runtime; a Vitest test fails when they are stale.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { format, resolveConfig } from "prettier";
import ts from "typescript";
import { build } from "vite";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SOURCE = path.join(ROOT, "game-runtime");
const OUT = path.join(ROOT, "game-templates/common/lib/oxide-game");

async function script() {
  const result = await build({
    root: ROOT,
    configFile: false,
    logLevel: "silent",
    esbuild: { charset: "utf8", legalComments: "none" },
    build: {
      write: false,
      minify: false,
      target: "es2022",
      modulePreload: false,
      lib: { entry: path.join(SOURCE, "index.ts"), formats: ["es"], fileName: "oxide-game" },
    },
  });
  const [chunk, ...others] = (Array.isArray(result) ? result : [result]).flatMap((r) => r.output);
  if (chunk?.type !== "chunk" || others.length > 0) throw new Error("the runtime must be one file");
  if (chunk.imports.length > 0) throw new Error("the runtime must not import anything");
  return `// Oxide Game Runtime (MIT, see LICENSE). How to use it: GAME-RUNTIME.md\n${chunk.code}`;
}

function types() {
  const parts = [];
  const program = ts.createProgram([path.join(SOURCE, "index.ts")], {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    lib: ["lib.es2022.d.ts", "lib.dom.d.ts", "lib.dom.iterable.d.ts"],
    types: [],
    strict: true,
    declaration: true,
    emitDeclarationOnly: true,
  });
  program.emit(undefined, (file, text) => {
    if (/(types|index)\.d\.ts$/.test(file)) parts.push(text);
  });
  if (parts.length !== 2) throw new Error("the runtime's types have moved");
  return parts.join("\n").replace(/^(import|export) (type )?.*from "\.\/.*";$/gm, "");
}

async function files() {
  const config = await resolveConfig(path.join(SOURCE, "index.ts"));
  const pretty = (text, parser) => format(text, { ...config, parser });
  const copy = (name) => readFileSync(path.join(SOURCE, name), "utf8").replace(/\r\n/g, "\n");
  return {
    "oxide-game.js": await pretty(await script(), "babel"),
    "oxide-game.d.ts": await pretty(types(), "typescript"),
    "GAME-RUNTIME.md": copy("GAME-RUNTIME.md"),
    LICENSE: copy("LICENSE"),
  };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const all = await files();
  // `--print`: for the test that compares them with the committed files.
  if (process.argv.includes("--print")) {
    process.stdout.write(JSON.stringify(all));
  } else {
    mkdirSync(OUT, { recursive: true });
    for (const [name, text] of Object.entries(all)) writeFileSync(path.join(OUT, name), text);
    console.log("Wrote game-templates/common/lib/oxide-game/");
  }
}
