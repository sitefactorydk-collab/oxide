import js from "@eslint/js";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";
import globals from "globals";
import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    ignores: [
      "dist",
      ".vitest",
      "extension/dist",
      "node_modules",
      "target",
      "src-tauri",
      "crates",
      "src/bindings",
      // Hand-over files and test games, one of them broken on purpose.
      "Claude outputs",
    ],
  },
  {
    files: ["**/*.{ts,tsx}"],
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    languageOptions: {
      ecmaVersion: 2022,
      globals: globals.browser,
    },
    plugins: {
      "react-hooks": reactHooks,
      "react-refresh": reactRefresh,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      "react-refresh/only-export-components": ["warn", { allowConstantExport: true }],
    },
  },
  {
    // Test files and helpers are never hot-reloaded.
    files: ["src/**/*.test.{ts,tsx}", "src/test/**", "game-runtime/**"],
    rules: { "react-refresh/only-export-components": "off" },
  },
);
