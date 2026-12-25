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

`npm run typecheck` checks these apps against the SDK's types (`tsconfig.json` here).
