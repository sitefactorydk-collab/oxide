// Builds `game-templates/libs.zip`: three.js and Rapier as new games get them (Phase 51), with
// their licences. The file is committed and compiled into `oxide-agent`; run
// `npm run game-libs` only to move to other versions (change them here first), then run
// `cargo test -p oxide-agent --test real_games -- --ignored`.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import JSZip from "jszip";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/** The npm packages and what a game gets of them: [file in the package, file in `lib/`]. */
const PACKAGES = [
  {
    spec: "three@0.188.0",
    files: [
      ["LICENSE", "three/LICENSE"],
      ["build/three.core.js", "three/three.core.js"],
      ["build/three.module.js", "three/three.module.js"],
      ...[
        "controls/OrbitControls.js",
        "loaders/GLTFLoader.js",
        "utils/BufferGeometryUtils.js",
        "utils/SkeletonUtils.js",
      ].map((f) => [`examples/jsm/${f}`, `three/addons/${f}`]),
    ],
  },
  {
    spec: "@dimforge/rapier3d-compat@0.21.0",
    files: [
      ["LICENSE", "rapier/LICENSE"],
      ["dist/rapier.mjs", "rapier/rapier.mjs"],
    ],
  },
];

const zip = new JSZip();
// The same input gives the same file.
const options = { date: new Date(Date.UTC(2026, 0, 1)), createFolders: false };
const dir = mkdtempSync(path.join(tmpdir(), "oxide-game-libs-"));
try {
  for (const [i, { spec, files }] of PACKAGES.entries()) {
    const npm = (args) =>
      execFileSync("npm", args, { cwd: dir, shell: process.platform === "win32" }).toString();
    const [{ filename }] = JSON.parse(npm(["pack", spec, "--json"]));
    const at = path.join(dir, `p${i}`);
    mkdirSync(at);
    execFileSync("tar", ["xzf", path.join(dir, filename), "-C", at]);
    for (const [from, to] of files) {
      const text = readFileSync(path.join(at, "package", from), "utf8");
      // The maps aren't copied.
      zip.file(to, text.replace(/\n?\/\/# sourceMappingURL=.*\s*$/, "\n"), options);
    }
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
const out = await zip.generateAsync({
  type: "nodebuffer",
  compression: "DEFLATE",
  compressionOptions: { level: 9 },
});
writeFileSync(path.join(ROOT, "game-templates/libs.zip"), out);
console.log(`Wrote game-templates/libs.zip (${Math.round(out.length / 1024)} KB)`);
