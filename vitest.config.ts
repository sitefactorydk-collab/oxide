import { existsSync } from "node:fs";
import { fileURLToPath, URL } from "node:url";
import react from "@vitejs/plugin-react";
import type { Plugin } from "vite";
import { defineConfig } from "vitest/config";

const APPS = fileURLToPath(new URL("./utility-apps/", import.meta.url)).replace(/\\/g, "/");

/** `./scripts` in a built-in app is `utility-apps/_shared/scripts.ts`, as in `builtin.rs`. */
const sharedAppFiles: Plugin = {
  name: "oxide-shared-app-files",
  enforce: "pre",
  resolveId(source, importer) {
    const from = importer?.replace(/\\/g, "/") ?? "";
    if (!source.startsWith("./") || !from.startsWith(APPS) || from.includes("/_shared/")) return;
    return [`${source}.ts`, `${source}/index.ts`]
      .map((p) => `${APPS}_shared/${p.slice(2)}`)
      .find((p) => existsSync(p));
  },
};

export default defineConfig({
  plugins: [sharedAppFiles, react()],
  resolve: {
    alias: [
      { find: "@", replacement: fileURLToPath(new URL("./src", import.meta.url)) },
      // What the app frame gives to apps, for tests that import an app's files directly.
      {
        find: /^oxide$/,
        replacement: fileURLToPath(new URL("./src/appframe/sdk.ts", import.meta.url)),
      },
      {
        find: /^oxide\/ui$/,
        replacement: fileURLToPath(new URL("./src/appframe/ui/index.ts", import.meta.url)),
      },
    ],
  },
  test: {
    environment: "jsdom",
    setupFiles: ["./src/test/setup.ts"],
    // Tests that load the whole app can need more than the usual 5 s on the Windows machine.
    testTimeout: 15_000,
    include: ["src/**/*.test.{ts,tsx}", "game-runtime/*.test.ts"],
  },
});
