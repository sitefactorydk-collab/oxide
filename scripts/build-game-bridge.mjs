// Builds `src/gameframe/bridge.ts` into `crates/oxide-agent/src/games/bridge.js`: one classic
// script on one line, which the preview server puts at the top of a game's page (Phase 50).
// Run `npm run game-bridge` after changing the bridge; a Vitest test fails when it is stale.
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { transformWithEsbuild } from "vite";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const BRIDGE_SOURCE = path.join(ROOT, "src/gameframe/bridge.ts");
const BRIDGE_FILE = path.join(ROOT, "crates/oxide-agent/src/games/bridge.js");

async function gameBridge() {
  const source = readFileSync(BRIDGE_SOURCE, "utf8").replace(/\r\n/g, "\n");
  const { code } = await transformWithEsbuild(source, "bridge.ts", {
    minify: true,
    target: "es2020",
    charset: "ascii",
    sourcemap: false,
    legalComments: "none",
    tsconfigRaw: { compilerOptions: {} },
  });
  const script = code.trim();
  if (/^\s*(import|export)\b/.test(script)) {
    throw new Error("bridge.ts may only import types: it runs as a classic script");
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
