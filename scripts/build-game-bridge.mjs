// Builds `src/gameframe/bridge.ts` into `crates/oxide-agent/src/games/bridge.js`: one classic
// script on one line, which the preview server puts at the top of a game's page (Phase 50).
// Run `npm run game-bridge` after changing the bridge; a Vitest test fails when it is stale.
import { writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const BRIDGE_SOURCE = path.join(ROOT, "src/gameframe/bridge.ts");
const BRIDGE_FILE = path.join(ROOT, "crates/oxide-agent/src/games/bridge.js");

async function gameBridge() {
  const result = await build({
    root: ROOT,
    configFile: false,
    logLevel: "silent",
    esbuild: { charset: "ascii", legalComments: "none" },
    build: {
      write: false,
      minify: "esbuild",
      // Older targets need helpers, which would be put beside the function: see below.
      target: "es2022",
      sourcemap: false,
      modulePreload: false,
      rollupOptions: { input: BRIDGE_SOURCE, output: { format: "iife" } },
    },
  });
  const [chunk, ...others] = (Array.isArray(result) ? result : [result]).flatMap((r) => r.output);
  if (chunk?.type !== "chunk" || others.length > 0) throw new Error("the bridge must be one file");
  const script = chunk.code.trim();
  // Everything stays inside one function: a `var` beside it would be a global of the game's.
  if (!/^\(\s*(function\s*\(\)|\(\)\s*=>)\s*\{/.test(script) || !/\}\)\(\);?$/.test(script)) {
    throw new Error("the built bridge must be one function that calls itself");
  }
  // One line keeps the page's own line numbers; `</script` would end the tag it sits in.
  if (script.includes("\n")) throw new Error("the built bridge must be one line");
  if (/<\/script|<!--/i.test(script)) throw new Error("the built bridge can't hold </script");
  if (!script.includes("__OXIDE_APP_ORIGINS__")) throw new Error("the origins placeholder is gone");
  return script + "\n";
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const script = await gameBridge();
  // `--print`: for the test that compares it with the committed file.
  if (process.argv.includes("--print")) {
    process.stdout.write(script);
  } else {
    writeFileSync(BRIDGE_FILE, script);
    console.log("Wrote crates/oxide-agent/src/games/bridge.js");
  }
}
