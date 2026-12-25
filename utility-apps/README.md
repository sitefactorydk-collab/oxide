# Built-in Utility Apps

Each folder is one app that ships with Oxide (compiled into the binary by
`crates/oxide-agent/src/apps/builtin.rs`, which lists the files). An app is an
`oxide-app.json` manifest plus React + TypeScript files; the entry file's default export is
the app. Apps import only `react`, `lucide-react`, `react-markdown`, `remark-gfm`, `jszip`,
`oxide` (the SDK in `src/appframe/sdk.ts`), `oxide/ui` (the UI kit in `src/appframe/ui/`), and
their own files.

**The look (Phase 53).** Apps on the kit use `ToolShell` for the layout, the kit's fields and
buttons, `useRun` (progress and Stop), `useDraft` (inputs kept between visits) and `useHistory`
(the last results). `FileDrop` takes files (pick, drop, Ctrl+V). No title of their own: Oxide's header has it. Colours only by token name
(`bg-raised`, `text-fg-muted`, `border-line`, …); a test refuses raw ones. Sizes in pixels
(`text-[13px]`, `rounded-[8px]`): `text-sm` is Tailwind's size in the app frame, not Oxide's.

`WorkbenchShell` is the layout for apps with files, a main part and a panel at the side.

**Shared files.** What several apps use is kept once, in `_shared/`, and is part of each app that
uses it: `builtin.rs` puts it beside the app's own files, so `_shared/workbench/` is `./workbench`
in the app, and a clone is complete. TypeScript finds it through `rootDirs` in the root
`tsconfig.json`, Vitest through `vitest.config.ts`. `_shared/workbench/` is the workbench of the
apps that make plugins (an app describes its `Kind`s and passes a `Platform`), `_shared/scripts.ts`
finds characters from a language that doesn't belong in a text. A Rust test fails when a file
isn't listed.

`npm run typecheck` checks these apps against the SDK's types (`tsconfig.json` here).
