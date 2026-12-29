# Oxide — Build Plan

Oxide is a cross-platform desktop AI assistant (Windows, macOS, Linux) written in Rust on Tauri v2. It recreates the features and look of the Claude desktop app, working from its **visible behavior and public specs only**. Its model backends are Anthropic, OpenAI, LM Studio and Strata.

This file is the single source of truth. Each phase below is sized to fit in **one chat**. Start a new chat in this project for every phase (see "How to run a phase").

---

## 0. Ground rules

### Clean-room boundary
- Reference material: the Claude desktop app's visible UI and behavior, the public MCP specification, and the public `claude_desktop_config.json` format and `.mcpb` (desktop extension) manifest format.
- Never unpack, decompile or copy Anthropic's app bundle, code, icons, illustrations, fonts or copy text.
- The UI should *look and feel* very close to Claude desktop: the same layout, information architecture, spacing rhythm, warm neutral palette, interactions and shortcuts. It uses **Oxide's own logo, name and open-licensed fonts**:
  - UI and body text: **Inter**.
  - Headings and assistant prose: **Source Serif 4**.
  - Code: **JetBrains Mono**.
  - All three are bundled locally under OFL.

### Decisions already made
| Area | Decision |
|---|---|
| Desktop shell | Tauri v2. Rust backend, React 18 + TypeScript + Vite frontend |
| Async | `tokio` |
| Providers | Hand-written clients on `reqwest` with one shared SSE parser. Anthropic Messages API (thinking, tool use, images, PDFs and prompt caching are first-class). OpenAI, LM Studio and Strata through one OpenAI-compatible Chat Completions client (changed from `async-openai` in Phase 3; see PROGRESS.md) |
| Strata default | `http://127.0.0.1:47831/v1` |
| LM Studio default | `http://127.0.0.1:1234/v1` |
| Models | **Only models with native function calling.** Capability is detected per provider; models without it are hidden, with a toggle to show them greyed out |
| MCP | Own client crate. JSON-RPC 2.0 over stdio (`tokio::process::Command`) plus Streamable HTTP. **Dual-era:** speaks the stateless 2026-07-28 protocol and falls back to the legacy `initialize` handshake (2025-11-25 / 2025-06-18 / 2025-03-26) for older servers |
| MCP config | Oxide owns `oxide_config.json` in the app config dir. Its `mcpServers` block uses **exactly** Claude desktop's schema (`command`, `args`, `env`), so entries paste 1:1. Remote servers add `"type": "http", "url", "headers"`. Oxide-only keys live under a separate top-level `"oxide"` object, never inside a server entry. Settings has a one-click **"Import from Claude desktop"** that reads `claude_desktop_config.json` read-only and merges after confirmation |
| Desktop extensions | `.mcpb` bundles unpack into `<app data>\extensions\<name>` with Oxide's own zip reader (`oxide-mcp/src/archive.rs`). Each has a managed entry under `oxide.extensions.<name>` in `oxide_config.json` (enabled, version, non-sensitive settings); sensitive settings live in the OS keychain. The command line is built from the manifest at start-up and run by the MCP manager like any server (Phase 10) |
| Skills | Folders with a `SKILL.md` in `<app data>\skills`; names and descriptions go into the system prompt and the built-in `load_skill` tool returns the rest (Phase 10) |
| Python | Oxide manages its own `uv` (a Tauri sidecar per target, pinned to one release in `scripts/uv-pins.json` and fetched by `npm run fetch-uv`). On first use it installs CPython 3.12 and a venv under `<app data>\python\` with the packages in the locked `python/uv.lock` (embedded in the app). `run_python` always asks for approval: the code is not sandboxed (Phase 12) |
| Docker sandbox | Own crate `oxide-sandbox` driving the `docker` CLI (works with Docker Desktop's context). A container per chat (`oxide-sandbox-<chat id>`), workspace volume or folder at `/workspace`, no network by default; the reference filesystem MCP server runs per chat from its image and is **not** an MCP-manager entry (manager servers are shared by all chats). Default image `python:3.12-bookworm` (Phase 12b) |
| Browser agent | Browser-Use (1.0) wrapped as a local MCP server (`python/oxide_browser_agent`, official `mcp` SDK 2.x, stdio), run **per chat** from the uv venv by `oxide-pyenv` (not an MCP-manager entry), with granular tools on Playwright sharing the browser over CDP. Its packages are the `browser` dependency group, installed on first use. It drives Chrome or Edge installed on the computer (own throwaway profile), else Playwright's Chromium, or the user's own Chrome over CDP (Phase 13) |
| Chrome link | Own MV3 extension (`extension/`, TypeScript built with `tsc`) that talks to Oxide over a localhost **WebSocket with token pairing** (`oxide-bridge`, its own small RFC 6455 implementation; JSON-RPC 2.0). Its tools reach models as `chrome__<tool>` while a paired Chrome is connected (Phase 14) |
| Storage | SQLite via `sqlx` (migrations checked in). API keys in the OS keychain via `keyring`. Project knowledge search uses SQLite FTS5 with BM25 ranking (Phase 7) |
| OS dialogs and links | `tauri-plugin-dialog` (file picker, save dialog) and `tauri-plugin-opener` (links open in the system browser), called from Rust commands so the frontend still only uses `@/bindings` (Phase 4) |
| IPC typing | `tauri-specta` generates TS bindings from Rust commands and events. No hand-written IPC types |
| Frontend state | Zustand for UI state, TanStack Query for backend data |
| Styling | Tailwind CSS v4 + CSS variables design tokens. Radix UI primitives for menus, dialogs and tooltips |
| Markdown | `react-markdown` + `remark-gfm` + `remark-math`/`rehype-katex` + Shiki for code (JavaScript regex engine, since the CSP blocks WASM; colours from a CSS-variables theme in `tokens.css`). Model output is pre-processed (`components/markdown/prepare.ts`) for LaTeX delimiters, prices vs `$math$`, and partial input while streaming |
| Desktop integration | Official Tauri plugins: single-instance (registered first), deep-link (`oxide://`), global-shortcut, autostart (`--hidden` starts in the tray), notification, window-state. Tray via Tauri's `tray-icon` feature. Quick entry is a second, hidden-at-startup webview window (`index.html?window=quick`); screenshots via `xcap` in `oxide-computer` (Phase 9) |
| Artifacts | Built-in `artifact` tool (create / update / rewrite). HTML and React run in an `<iframe>` sandboxed without `allow-same-origin`, loaded from Oxide's own `oxide-artifact` URI scheme with its own CSP (inline scripts yes, network requests no) — not `srcdoc`, which would inherit the app's CSP (Phase 8) |
| Computer use | `oxide-computer`: xcap screens, enigo input, Win32 + UI Automation for the app under the pointer and the focused field. Claude gets Anthropic's own computer tool (version per model); other models one `computer` function with the same input. Each chat asks once, then per app; a top bar with Stop and Ctrl+Alt+Esc stop it. **Windows only for now** (Phase 16) |
| Packaging & updates | `tauri build` per platform (`tauri.<os>.conf.json` pick the targets): NSIS + MSI (WebView2 download bootstrapper), a universal `.dmg` (ad hoc signed unless Apple secrets are set), AppImage + `.deb` + `.rpm`. The `uv` sidecar and the built Chrome extension (`bundle.resources`) ship in every installer. `tauri-plugin-updater` with minisign-signed bundles; the public key is committed, the update URL is compiled in by the release workflow (`OXIDE_UPDATE_URL`), so local builds don't update. GitHub Actions: `ci.yml` (checks on 3 OSes), `release.yml` (tauri-action → draft release + `latest.json` + extension zip). See `docs/RELEASING.md` (Phase 17) |
| IPC permissions | Oxide's commands are declared to Tauri (`AppManifest`, read from `collect_commands!` by `build.rs`), so each window may call only what its capability lists: the main window every command, quick entry five, the computer-use bar two; no `core:default`, no plugin calls from the frontend, no remote origins (artifact frames get no IPC) (Phase 17) |
| Secrets on Linux | The Secret Service (`keyring`'s `sync-secret-service` + `crypto-rust`, behind `oxide-store`'s `secret-service` feature, which `src-tauri` enables), with kernel keyutils as the fallback. Old keyutils keys move over when read (Phase 18) |
| MCP command trust | A local server's command line (command, args, env) must be trusted before it runs. A SHA-256 fingerprint per server name is kept in `<data>/mcp-trust.json`, outside the config. Saves in Settings, the import and extensions are trusted as they are saved; anything else waits in `needsTrust` for **Trust and start** (Phase 18) |
| Logging | `tracing` to stderr and `<logs>/oxide.log` through a redacting writer (`oxide_core::redact`); the file starts over past 5 MB (Phase 18) |
| Paths from the window | Commands that grant folders or install from disk accept only paths from Oxide's pickers or drops (`src-tauri/src/chosen.rs`); others need a native confirmation (Phase 18). See `docs/SECURITY.md` |
| i18n | Own small `src/i18n` (`useT`, flat keys, `en.ts`/`da.ts` with matching key sets), language in `appearance.language` (system/en/da). Danish covers the shell; other text is English until translated (Phase 18) |
| Dictation | Provider speech-to-text through an OpenAI-compatible `/audio/transcriptions` endpoint chosen in Settings → Voice (MediaRecorder in the web view, base64 to `transcribe_audio`), not local `whisper-rs` (Phase 18) |
| Media generation | OpenAI-compatible only: `oxide-llm::generation` (`/images/generations` and `/images/edits`, `/videos` with polling, `/music/generations` (synchronous; the shape of the user's comfy-bridge server, since OpenAI has no music API), `GET /models`). Settings → Media generation keeps an endpoint per kind (image, video, music; text comes from the chat models in Providers and Models): a provider or a custom URL, a model, and an optional key of its own in the keychain (`generation:<kind>`). Chats get `generate_image`, `generate_video` and `generate_music`, which ask first; results are stored with the attachments and played via `blob:` URLs (CSP `media-src 'self' blob:`) (Phase 19) |
| Long chats | A message window (newest 40 mounted, older ones on scrolling up) plus `content-visibility: auto`, not a virtualized list (Phase 18) |
| Utility Apps | Folders with `oxide-app.json` (built-in ones compiled in from `utility-apps/`, own ones in `<app data>\apps\<id>`), run in a frame on the `oxide-app` scheme (opaque origin, no IPC, CSP without any network), compiled by Babel with a module map (react, react-dom, lucide-react, react-markdown, remark-gfm, jszip, `oxide`). The `oxide` SDK (`src/appframe/sdk.ts`) talks to the main window by `postMessage`; the backend (`oxide-agent/src/apps`) checks each capability against the manifest and the per-app grant (asked once). Settings, grants and storage live in SQLite, keys as `app:<id>:generation:<kind>` (Phase 20) |
| Utility App builder | A draft per app in `<app data>\app-drafts\<id>` (Preview and Code show it; **Save to Utility Apps** copies it over the saved app), its builder chat an ordinary chat hidden from the chat list and search (`app_builder_chats`) with builder tools confined to the draft (`oxide-agent/src/apps/builder.rs`), checkpoints as whole copies in SQLite (`app_checkpoints`, 60 per app), the Preview calling the SDK as `draft:<id>` with the app's grants, screenshots drawn by the frame (DOM → SVG → PNG), the SDK's types for the model generated into `src/appframe/oxide-sdk.d.ts` (`npm run sdk-types`), Oxide's own Shiki-highlighted code editor (Phase 21) |
| Utility Apps' folders | The `folder` capability: one folder per app, picked with the system's folder picker in Rust (`choose_app_folder`), which also grants it; stored in `AppPrefs.folder`; relative paths resolved like the file tools'; Oxide's data, config and log folders never reachable (Phase 25) |
| Permission modes | **Manual** (ask, as before) and **Auto** per chat, picked in the composer. Auto lets reads, Allow-always grants and changes inside granted folders run, always asks for permanent deletes, computer use, paid generation and skills, and sends the rest to a safety-check model that sees only the user's messages and the tool calls (no assistant text, no tool results), two-stage and fail-closed; a stop shows the approval card with the reason (Phase 23) |
| Scenes as data | `scenes/<name>.json` in a game: `version` and `entities` (`id`, `model` or `shape`, `position`, `rotation` in degrees, `scale`, `collider` `"box"`, `tags`, `props`). Read and written only by `oxide-agent/src/games/scenes.rs` (one entity per line, as Prettier formats it) and by the game's own `src/scene.js`; an object says which entity it is with `userData.entity = { scene, id }` (Phase 51b) |
| Game runtime | `game-runtime/` (TypeScript, MIT, no dependencies), built to one ES module that new games get in `lib/oxide-game/`: steps of exactly 1/60 s, a seed per run, `Math.random` and the clocks of the run in steps, input and commands; moments that repeat the logged input; tests in a hidden copy of the page with `localStorage` in memory; `window.oxideGame`. It works without Oxide (Phase 52) |
| Edit blocks | One engine, `oxide_core::edit::apply_edits` (exact → line endings → trimmed → trailing whitespace → indentation; one match unless `replace_all`; all or nothing; errors quote the closest lines). Used by `edit_file`, `app_edit_file`, the artifact tool's `update` and the SDK's `ai.edit` (`text.edit`: edit blocks as structured output, one corrected retry, then a whole-file rewrite). Arguments read by `oxide-agent/src/tools/edits.rs` (Phase 26) |
| Tool history | A reply's consecutive tool calls and the thinking between them fold into one group (`features/tools/toolGroups.ts`): a muted summary line built from the calls' kinds and counts (i18n keys `toolsum.*`), opening to a box of compact rows. Artifacts, generated media, computer use, the browser's screenshots, Python's charts and approval cards stay visible. Settings → Appearance → Show tool steps (`appearance.toolSteps`: collapsed / expanded) (Phase 24) |
| Connector catalogue | The official MCP Registry's REST API (`/v0.1/servers`, `version=latest`), read by `oxide-mcp::registry` and cached a day in `<data>\mcp-registry-cache.json` (offline from the saved copy); Oxide's suggested list is `crates/oxide-mcp/catalogue.json`. Remotes become HTTP entries; npm, PyPI and OCI packages run with `npx -y`, `uvx` (Oxide's own uv via `uv tool run` when no uvx is installed) and `docker run -i --rm`. Secrets are `${oxide-secret:<field>}` placeholders in the entry, their values in the keychain (`mcp-secret:<server>:<field>`), filled in by the manager at start-up. Local servers show their exact command before the first start (**Add and start** trusts it; otherwise it waits for Trust and start). Where it came from is `oxide.servers.<name>.registry`, for **Update** (Phase 28b) |
| Remote sign-in | Client order per MCP 2026-07-28: a client ID set for the server (Plugins → ⋯ → OAuth client…, secret in the keychain) → Oxide's Client ID Metadata Document (`docs/oauth/client-metadata.json`, served by GitHub Pages at `sitefactorydk-collab.github.io/oxide/oauth/client-metadata.json`; loopback ports 47852–47855) when the authorization server supports it and the document is online → dynamic client registration (`application_type: native`) → ask for a client ID (Phase 28b) |
| Plugin bundles | Claude Code's public plugin format read by `oxide-agent/src/bundles` (Phase 28c): marketplaces from GitHub (downloaded as GitHub's zips, no git) or a `marketplace.json` address, plugins installed under `<app data>\plugins\<marketplace>\<plugin>`; their skills copied into the skills folder, their MCP servers saved in `oxide_config.json` (secrets in the keychain); other parts listed as "not used by Oxide". A bundle is one row on the Plugins page with its parts under it |
| Notes while working | One waiting note per running chat in `ChatService` (`pending_notes`), read after a step's tools as a `ContentBlock::UserNote` in the reply (sent to models as text after the tool results, prefixed “[The user added this while you were working:]”), else sent as the next message when the reply ends on its own, given back to the composer on Stop or an error (Phase 30) |
| Bug reports | GitHub Issues on `sitefactorydk-collab/oxide` (`ISSUES_REPO`, `OXIDE_ISSUES_REPO` for forks) through Phase 29's GitHub client (`oxide-agent/src/reports.rs`); a GitHub account is required (signed out: a pre-filled `issues/new` page in the browser). Attachments (version, system, the tail of `oxide.log`) are cleaned by `report::scrub` and shown before sending; the `report_issue` chat tool always asks; the report dialog's sign-in asks only for `public_repo` (Phase 31) |
| Benchmarks | The kit's fixtures, instructions and handbook (`benchmark\`) compiled into `oxide-agent` (`build.rs` → `benchmark/kit.rs`); a hidden project (`projects.kind = 'benchmark'`) links `<app data>\benchmark\workspace`; one run at a time, unattended in Auto with only the kit's tools and a step limit of 300 (`ChatService::set_run_limits`); `bench.py`'s scorer ported to Rust (`benchmark/score.rs`, T09 with the managed venv); runs in `benchmark_runs` with the score as JSON (Phase 37) |
| Location | `C:\AI Apps\Oxide` |

### Repository layout (target)
```
Oxide/
├─ PLAN.md                  ← this file
├─ PROGRESS.md              ← phase log / hand-off notes (updated every phase)
├─ CLAUDE.md                ← conventions for any agent working in the repo
├─ Cargo.toml               ← workspace
├─ package.json, vite.config.ts, tsconfig.json, index.html
├─ src/                     ← React app
│  ├─ app/                  routes, layout, providers
│  ├─ components/           ui primitives + feature components
│  ├─ features/             chat, projects, artifacts, settings, quick-entry, …
│  ├─ bindings/             generated by tauri-specta (do not edit)
│  └─ styles/               tokens.css, fonts
├─ src-tauri/               ← Tauri app crate (thin: commands, events, windows, tray)
│  ├─ capabilities/         Tauri v2 permission files
│  ├─ binaries/             sidecars (uv-<target-triple>)
│  └─ tauri.conf.json
├─ crates/
│  ├─ oxide-core/           domain types: Conversation, Message, ContentBlock, ToolCall…
│  ├─ oxide-store/          SQLite repo layer + migrations
│  ├─ oxide-llm/            Provider trait + anthropic / openai_compat impls, streaming
│  ├─ oxide-mcp/            MCP client: transports, protocol, server manager, mcpb
│  ├─ oxide-agent/          reply generation, agent loop, tool registry, approvals, built-in tools
│  ├─ oxide-bridge/         Chrome WebSocket bridge server
│  ├─ oxide-pyenv/          uv bootstrap, venv management, python sidecar processes
│  ├─ oxide-sandbox/        Docker sandbox: workspace container per chat, exec, copies, file server
│  └─ oxide-computer/       screenshots + input (xcap, enigo) for computer use
├─ python/
│  └─ oxide_browser_agent/  Browser-Use MCP server (pyproject.toml, uv.lock)
├─ extension/               MV3 Chrome extension (TypeScript, built with tsc)
└─ .github/workflows/       CI + release matrix
```

---

## 1. How to run a phase (workflow)

**Start each phase chat with:**
> Run Phase N of PLAN.md for Oxide. Read PLAN.md and PROGRESS.md (in the project and in `C:\AI Apps\Oxide`) first.

**Every phase chat does this, in order:**
1. Read `PLAN.md` and `PROGRESS.md`. Check that the previous phase's exit criteria are met. If not, fix that first.
2. Create a task list from the phase's tasks.
3. Implement. Write files into `C:\AI Apps\Oxide` through the desktop app link.
4. **Verify** (see "Build & verify loop"). A phase is not done until its exit criteria pass on Windows.
5. Update `PROGRESS.md` with what was done, deviations from the plan, known issues, and notes for the next phase. Save it to the repo **and** to the project (`project_write`), so the next chat sees it without the folder.
6. If a decision in this plan changed, edit `PLAN.md` (in both places) and record why in `PROGRESS.md`.
7. Commit with message `phase N: <title>`.

### Build & verify loop
- **Editing files:** through the desktop link's file tools into `C:\AI Apps\Oxide`.
- **Running on Windows:** the Linux workspace on the PC cannot launch Windows GUI apps. `npm install`, `cargo tauri dev` and screenshot checks run in **PowerShell on Windows**, through computer use, or by the user when computer use isn't available.
- **Never share build outputs between Linux and Windows.** `node_modules/` and `target/` contain platform-specific binaries. Any quick Linux-side check uses `CARGO_TARGET_DIR=$HOME/oxide-target-linux` and a separate scratch copy for npm.
- **Checks per phase:** `cargo clippy --workspace -- -D warnings`, `cargo test --workspace`, `npm run typecheck`, `npm run lint`, `npm test` (Vitest), then a manual run of `cargo tauri dev` against the exit criteria.

### Prerequisites (verify in Phase 0)
- **Windows:** Rust stable (MSVC), Visual Studio Build Tools ("Desktop development with C++"), WebView2 (preinstalled on Win 11), Node 20+, `cargo install tauri-cli --version "^2"`.
- **macOS:** Xcode Command Line Tools.
- **Linux:** `libwebkit2gtk-4.1-dev`, `libayatana-appindicator3-dev`, `librsvg2-dev`, `libxdo-dev`, `libssl-dev`.
- Local test endpoints: LM Studio server running; Strata on `127.0.0.1:47831`.

---

## 2. Feature inventory (parity target)

This is what "all major features" means for Oxide. The phase that delivers each item is in brackets.

**Context management:** automatic chat compaction (older parts of a long conversation, and old tool results inside a long agentic reply, are replaced by a summary so the request fits the model's context window), a context meter, and recovery from "context full" errors [P13b].

**Chat:** streaming replies, stop, retry/regenerate, edit-and-resend with branch navigation (‹ 1/3 ›), copy, conversation title auto-generation, rename, star, delete, search, keyboard shortcuts [P3–P4]. Extended thinking toggle and collapsible thinking blocks [P3–P4]. Model picker in the composer [P3]. Attachments: images, PDFs, text and code files, drag-drop and paste [P4].

**Projects:** custom instructions, knowledge files, project-scoped chats, project memory [P7].

**Artifacts:** side panel, versions, code / Markdown / HTML / SVG / Mermaid / React renderers, copy and download, full-screen [P8].

**Connectors and tools:**
- Local MCP servers and remote (HTTP) MCP servers [P5].
- Tool approval prompts ("Allow once" / "Allow always" / "Deny") [P6].
- Desktop extensions (`.mcpb`) install and settings UI [P10].
- Skills (folders with `SKILL.md`) [P10]; models create and edit skills, with approval [P14c].
- Web search and web fetch tools [P6].

**Agentic work ("Cowork-style" tasks):**
- Folder access grants and a file tools sandbox [P11].
- Task list widget and a long-running task view [P11].
- Session side panel (like Claude desktop's): **Progress** (the task list) and **Used in this session** (tools, connectors, searches, files and folders the chat used) [P6 records usage, P11 panel].
- Code execution in the managed Python venv [P12].
- Docker sandbox workspace: a container per chat or task where the model can read, write, build and test code without touching the host, with files served by the official filesystem MCP server's Docker image [P12b].
- Scheduled tasks [P15].

**Browser:** Browser-Use agent [P13], Chrome extension control [P14].
**Computer use:** screenshot + mouse/keyboard with a visible control overlay and stop hotkey [P16].
**Desktop integration:**
- Tray icon, global quick-entry hotkey and floating window, screenshot-to-chat [P9].
- Notifications, single instance, `oxide://` deep links, start at login, window state restore [P9].

**Settings:** profile name, appearance (light / dark / system, chat font), providers and API keys, models, connectors, extensions, skills, permissions, data export and delete [P2, P5, P10, P17].
**Memory:** opt-in memory across chats, viewable and editable [P7].
**Voice dictation** [P18, stretch].
**Packaging:** installers for all three OSes, auto-update, CI [P17].
**Media generation:** images, video and music from chats (and Utility Apps) through OpenAI-compatible endpoints, with global default models per kind in Settings → Media generation [P19].
**Permission modes:** Manual and Auto (runs on its own, pauses to ask when an action looks risky), per chat, also for scheduled tasks [P23].
**Compact tool history:** a reply's tool calls fold into one quiet summary line that opens to a compact list, so long agentic replies don't fill the screen [P24].
**Edit blocks:** models change existing files with edit blocks (exact text → new text) through one shared engine, a whole-file rewrite as the fallback, in chats, the app builder, artifacts and Utility Apps [P26].
**Plugin creator apps:** SP Page Builder Addon Creator (Joomla) and Elementor Widget Creator (WordPress), working in a folder of the user's [P25].
**Utility Apps:** a sidebar page (after Projects) with a gallery of AI utility apps — small React apps in a sandboxed frame that use everything a chat can (each capability asked once per app), per-app model overrides, clone, export/import — and an AI Studio-style builder (chat + Preview/Code) to create and edit them [P20–P22].
**Plugins:** a sidebar page that brings together everything models can use (connectors, extensions, skills and the built-in tools) with search, filters, on/off switches and one **Add** menu [P28]; a catalogue of ready-made connectors from the official MCP Registry, with sign-in for remote servers [P28b]; plugin bundles and marketplaces in Claude Code's public plugin format [P28c].
**Creative Studio:** a sidebar page (in place of Utility Apps) with the Utility Apps and a **Game Creator**: games play inside Oxide [P50], a chat beside the running game with templates and checkpoints [P51], a scene tree and a Blender asset library [P51b], and a game runtime that models can step, replay and question [P52, P52b].
**Utility Apps on GitHub:** link an app to a GitHub repository from the builder (sign in with GitHub, create or link a repository), see what changed, push with a commit message, pull changes made on GitHub, and import an app from a repository [P29].
**Bug reports and feature requests:** from inside the app to GitHub Issues, written up with AI, with duplicate search and a chat tool that always asks [P31].
**Settings:** 13 entries in four groups with search [P32], and pages as calm rows [P32b].

---

## 3. Phases

Each phase lists **Goal → Tasks → Exit criteria**. Phases are ordered so the app runs and is testable after every one.

### Phase 0 — Scaffold & toolchain
**Goal:** an empty Oxide window runs with `cargo tauri dev` on Windows.
- Verify prerequisites (list above). Record versions in `PROGRESS.md`.
- `git init`. Add `.gitignore` (target, node_modules, dist, `src-tauri/binaries/*` except a README) and `.gitattributes` (LF for source).
- Create the Cargo workspace and empty crates from the layout. Use the Rust 2024 edition and pin the toolchain with `rust-toolchain.toml`.
- Scaffold the Tauri v2 app with React + TS + Vite. Set app id `dev.oxide.app`, product name `Oxide`, window 1200×800 with a minimum size of 760×520.
- Add Tailwind v4, ESLint, Prettier, Vitest, `tauri-specta` (with one `ping` command proving bindings generate), and a placeholder Oxide icon set.
- Write `CLAUDE.md` with repo conventions: crate boundaries, no `unwrap()` outside tests, `thiserror` in libraries and `anyhow` only in the app crate, `tracing` for logs, frontend folder rules, never edit `src/bindings`.
- Create `PROGRESS.md`.

**Exit:** `cargo tauri dev` opens a window that shows "Oxide" and the result of `ping`. Clippy, typecheck and lint pass.

### Phase 1 — Design system & app shell (static)
**Goal:** the UI looks like Claude desktop, running on mock data.
- `tokens.css`: warm off-white / near-black surfaces, a terracotta-style accent of Oxide's own choosing, borders, radii, shadows, and the type scale. Light and dark themes, system-follow.
- Load the bundled fonts.
- Custom title bar: Windows controls on the right, macOS traffic-light inset, Linux native decorations as a fallback.
- **Sidebar** (collapsible, resizable):
  - Oxide logo, "New chat" button.
  - Nav: Chats, Projects, Artifacts.
  - "Starred" and "Recents" lists.
  - User/profile menu at the bottom with Settings, Appearance and Help.
- **Home / new chat:** greeting with the user's name, a centered large composer, quick-action chips.
- **Conversation view:**
  - Centered column with a max width of about 768px.
  - User messages in subtle bubbles on the right. Assistant prose in serif with no bubble.
  - Hover actions (copy, retry, edit), and a "thinking" block style.
- **Composer:** auto-grow textarea, "+" menu (attach, add from project, connectors and tools toggles), model picker pill, extended-thinking toggle, send/stop button, drop-zone overlay.
- Static settings modal shell with left-nav sections.
- Routing: `/new`, `/chat/:id`, `/chats`, `/projects`, `/project/:id`, `/artifacts`, `/settings/*` (settings is a modal over the previous page).
- Keyboard shortcuts: Ctrl/Cmd+K (search), Ctrl/Cmd+Shift+O (new chat), Ctrl/Cmd+/ (shortcuts), Ctrl/Cmd+B (toggle sidebar).

**Exit:** side-by-side comparison screenshots (Oxide vs Claude desktop) are saved to `docs/ui-parity/`, layout differences are listed in `PROGRESS.md`, and both themes work.

### Phase 2 — Persistence, settings & secrets
**Goal:** real data replaces mocks.
- `oxide-core` types:
  - `Conversation { id, title, project_id?, model, starred, created_at, updated_at }`.
  - `Message { id, conversation_id, parent_id?, role, content: Vec<ContentBlock>, … }` (a parent pointer gives a tree for branches).
  - `ContentBlock` = Text | Image | Document | Thinking | ToolUse | ToolResult | ArtifactRef.
- `oxide-store`: sqlx + SQLite in the app data dir, migrations, repository functions, FTS5 table for search.
- Settings stored as typed JSON in SQLite. Provider API keys go through `keyring` and never appear in logs or IPC responses (masked).
- Providers settings page: add, edit and test endpoints for Anthropic, OpenAI, LM Studio and Strata, with prefilled defaults.
- Wire the sidebar lists, rename, star, delete and search to the store.

**Exit:** create, rename, star and delete persist across restarts. Search finds message text. Keys are stored in Windows Credential Manager.

### Phase 3 — LLM layer & streaming chat
**Goal:** real conversations with all four providers.
- `oxide-llm`:
  - `trait Provider { list_models(), stream(ChatRequest) -> Stream<ChatEvent> }`.
  - Unified `ChatEvent`: TextDelta, ThinkingDelta, ToolUseStart/Delta/End, Usage, Stop(reason), Error.
- **Anthropic client:** Messages API with SSE, tool use, extended thinking, images, PDFs, prompt-caching breakpoints, `anthropic-version` header, retry with backoff on 429/529.
- **OpenAI-compatible client** (hand-written on `reqwest`, sharing the SSE parser; custom base URL per provider): streaming, tool calls including parallel calls, images.
- **Capability detection:**
  - Anthropic and OpenAI: curated capability table, refreshed from the model list.
  - LM Studio: query its native models endpoint for the `tool_use` capability.
  - Strata: probe once with a tiny tool-call request and cache the result.
  - Models without native tools are hidden.
- Tauri commands: `send_message`, `stop_generation`, `regenerate`, `edit_and_resend`. Events stream to the frontend through a channel per conversation.
- Model picker lists models grouped by provider, with each conversation's model saved.
- Auto-title after the first exchange, using a cheap model chosen in settings.

**Exit:** streaming, stop, regenerate and edit-branching work against Anthropic, OpenAI, LM Studio and Strata. Thinking shows for Anthropic.

### Phase 4 — Chat UX completeness
- Markdown rendering: GFM tables, KaTeX, Shiki code blocks with language label, copy and wrap toggle. Streaming-safe rendering with no flicker or layout jump.
- Branch navigator ‹ n/m › on edited messages.
- Attachments: drag-drop, paste and file picker. Thumbnails and file chips. Images are resized and compressed in Rust (`image` crate; fit 1568 px, JPEG q85 or PNG when transparent). Files are copied into `<app data>\attachments` and messages store the copy's path.
  - PDFs go natively to Anthropic and as extracted text (`pdf-extract`) to others.
  - Text and code files are inlined with filename headers.
  - Size limits shown in the UI.
- Message actions: copy (Markdown), retry, edit, feedback (stored locally). Token and usage tooltip.
- **Thinking effort control** (requested after Phase 3; same idea as Claude desktop's Low / Medium / High / Extra / Max). Per model in the composer:
  - Anthropic: `output_config.effort`, with the levels from the Models API `capabilities.effort`.
  - OpenAI reasoning models: `reasoning_effort`.
  - LM Studio / Strata: whatever the server honors (tested first). At least thinking on/off.
    - Tested on 2026-11-05 (`scripts\win\local-thinking.ps1`): Strata honors `chat_template_kwargs.enable_thinking=false` and `reasoning_effort: "none"`; low/high made no measurable difference. So Strata gets an on/off switch (`ThinkingStyle::Switch`). LM Studio wasn't running and stays untested.
- Search modal (Ctrl+K) across titles and content.
- Export a conversation as Markdown or JSON.
- Scroll anchoring and a "jump to latest" button. Accessibility pass (focus rings, ARIA on composer and menus).

**Exit:** a 50-message conversation with code, math and images renders correctly and scrolls smoothly. Vitest covers markdown edge cases.

### Phase 5 — MCP client
- `oxide-mcp`:
  - JSON-RPC 2.0 framing over stdio: newline-delimited, stderr captured to a per-server log.
  - Streamable HTTP transport (POST with JSON or SSE response, `Mcp-Method` / `Mcp-Name` headers for 2026-07-28 servers, `Mcp-Session-Id` for legacy servers).
  - Version negotiation and dual-era fallback.
  - Supported: `tools/list|call`, `resources/list|read|templates`, `prompts/list|get`, `notifications/*_list_changed`, progress, cancellation, logging, `ping`, sampling (shown as a user-approved request), elicitation (rendered as a form), roots.
- **Server manager:** spawn, restart with backoff, stop on quit, status (starting / running / error), and env merge.
- **Windows specifics:**
  - Resolve `npx`/`node`/`uvx` through PATH plus `.cmd`/`.exe` suffixes.
  - Create child processes with `CREATE_NO_WINDOW`.
  - Kill the process tree on exit using a Job Object.
- `oxide_config.json` read and write with file-watch hot reload. "Import from Claude desktop" button (Windows `%APPDATA%\Claude\claude_desktop_config.json`, macOS `~/Library/Application Support/Claude/…`, Linux `~/.config/Claude/…`).
- **Settings → Developer / Connectors page:** server list with status dot, tool list, log viewer, "Edit config" button, add-server form.
- OAuth 2.1 + PKCE for remote servers that require it, via the system browser and a loopback redirect.
- Composer "+" menu shows connected servers with per-chat tool toggles. MCP prompts appear as attachable items and resources as attachable context.

**Exit:** the reference "everything" test server, the filesystem server (`npx`) and one `uvx` Python server all connect on Windows, list tools and run calls from a debug panel. A remote HTTP server connects.

### Phase 6 — Agent loop, approvals & built-in tools
- `oxide-agent`: the tool loop runs model → tool calls (in parallel where safe) → results → model, until a stop. Configurable max steps, cancellation, and partial results kept on stop.
- **Tool registry:** MCP tools (namespaced `server__tool`) plus built-in tools. JSON-schema normalization so the same tool definition works for both Anthropic and OpenAI formats.
- **Approval dialog:** inline card with tool name, server, arguments (pretty JSON) and "Allow once" / "Allow always for this chat" / "Deny". Read-only tool annotations can be set to auto-allow in Settings → Permissions.
- **Tool UI:** collapsible tool-call blocks that show input and result, with images rendered and errors styled.
- **Session usage log:** every tool call is recorded per chat (tool, server or built-in, a short label such as the search query, file or URL, time, and the message it belongs to), so the Phase 11 side panel can list what the chat used. Until then, the existing right-hand "In this chat" panel shows a simple "Used in this chat" list from this log.
- **Built-in tools:**
  - `web_search`, with selectable providers: Brave Search API, Tavily, SearXNG URL, or Anthropic's server-side web search when on Anthropic.
  - `web_fetch`: `reqwest` + Oxide's own HTML → Markdown extraction of the main content (`oxide-agent/src/tools/html.rs`; changed in Phase 6, see PROGRESS.md), with size caps.
- System prompt builder: date and time, user name, OS, enabled tools, project instructions slot, and memory slot.

**Exit:** a model chains several MCP and web tools with approvals in one turn on both Anthropic and an LM Studio model. Stop mid-loop is clean.

### Phase 7 — Projects & memory
- Projects: Phase 2 already stores projects (table, CRUD commands, "New project" dialog). This phase adds editing, archive, instructions editing, knowledge files (upload; text extracted and stored), and a project page listing its chats and knowledge.
- Context strategy: knowledge that fits the budget is included in full with cache breakpoints. Above the budget, a local BM25 index (SQLite FTS5's `bm25()` over passages of the files; changed from `tantivy` in Phase 7, see PROGRESS.md) and a `project_search` tool are used.
- Chats can be moved into and out of projects.
- **Memory (opt-in):**
  - After a conversation, a summarizer model proposes memory items.
  - Items are stored, then viewable, editable and deletable in Settings → Memory.
  - Memory is injected into the system prompt, per project or global.

**Exit:** project instructions and knowledge measurably change answers, large knowledge falls back to search, and memory can be viewed and deleted.

### Phase 8 — Artifacts
- Artifacts are created by a built-in `artifact` tool (`create` / `update` / `rewrite`, with id, type, title and content). This uses native tool calling and needs no tag parsing.
- Side panel opens beside the chat (resizable split), with a version switcher, copy, download, full-screen and a "Code ↔ Preview" toggle.
- **Renderers:**
  - Markdown and code (Shiki).
  - SVG (sanitized).
  - Mermaid (bundled).
  - HTML in a sandboxed iframe with its own CSP and no Tauri IPC.
  - React, transpiled with bundled `@babel/standalone` and rendered with bundled React, Tailwind and lucide. It works offline.
- Artifacts gallery page (`/artifacts`) across conversations.
- Inline artifact cards in the transcript.

**Exit:** each artifact type renders, updates create versions, and an HTML artifact cannot reach `window.__TAURI__`.

### Phase 9 — Desktop integration
- **Tray:** show/hide, new chat, quick entry, quit. The window close button hides to the tray (configurable).
- **Quick entry:**
  - Global shortcut (default Alt+Space on Windows/Linux, Option+Space on macOS, configurable) via `tauri-plugin-global-shortcut`.
  - A frameless always-on-top floating composer. Submitting opens the chat in the main window.
  - Optional screenshot or window capture attachment (`xcap`).
- Plugins: single-instance, deep-link (`oxide://chat/<id>`, `oxide://new?q=`), autostart, notifications (reply finished while hidden), window-state.
- Native menus: macOS app menu and Edit menu, plus standard accelerators.

**Exit:** the quick entry hotkey works system-wide on Windows, deep links open the right chat, and the app stays single-instance.

### Phase 10 — Extensions (.mcpb) & Skills
- **Desktop extensions:**
  - Install a `.mcpb` file (drag-drop or file picker). Unzip it and validate `manifest.json` (server type node/python/binary, entry point, `user_config` fields, compatibility).
  - Render the `user_config` form, with sensitive fields stored in the keychain.
  - Write a managed entry to the config and offer enable, disable, update and uninstall.
  - Node extensions use the system Node, or an error tells the user how to install it. Python extensions run through Oxide's uv.
- **Skills:** a folder containing `SKILL.md` with name and description frontmatter. The skills directory lives in app data. Skill names and descriptions go in the system prompt, and a built-in `load_skill` tool returns the body and files.
- Settings pages for Extensions and Skills (add, enable/disable, remove).

**Exit:** a sample `.mcpb` installs, configures and runs, and a sample skill is discovered and used by the model.

### Phase 11 — Agentic tasks (Cowork-style)
- **Folder grants:** the user adds folders to a chat (picker). Built-in file tools (`list_dir`, `read_file`, `search_files`, `write_file`, `edit_file`, `move_file`, `delete_file`; names changed in Phase 11, see PROGRESS.md) are confined to granted roots after symlink and `..` resolution. Reading never asks; changes ask. Delete moves files to a `_to_delete` folder by default, or deletes for good when the chat allows it.
- **Session side panel** (extends the right-hand "In this chat" panel; requested by the user after Phase 4, modelled on Claude desktop's visible behavior):
  - **Progress:** a `task_list` tool (create/update) renders the chat's steps with live status (pending / in progress / done) and a "Step n of m" pill in the title bar that opens the panel.
  - **Used in this session:** a list built from the Phase 6 usage log: web searches (with the query), web fetches, MCP connectors and their tools, files and granted folders, the linked computer or browser. Repeated uses of the same kind collapse into one row with a count or source icons; clicking a row scrolls to the tool call in the transcript.
  - The panel can be closed and reopened, and remembers its state per chat.
- Long-running mode: the agent keeps going while the window is hidden, sends a notification on completion or question, and shows a "needs your input" badge.
- **Shell tool (off by default):** commands run in a granted folder, with an approval per command or an allowlist, a timeout, output capture, and Windows PowerShell vs POSIX sh detection.

**Exit:** "organize this folder by file type and write a summary" runs end-to-end with approvals and a live task list in the session panel (Progress and Used in this session both fill in), and path escape attempts are blocked by tests.

### Phase 12 — Managed Python (uv) & code execution
- `oxide-pyenv`:
  - The `uv` sidecar per target triple is fetched by `scripts/fetch-uv.mjs` (`npm run fetch-uv`) into `src-tauri/binaries/` and checksum-pinned in `scripts/uv-pins.json` (a hash is recorded the first time a target is downloaded; release builds fail when the sidecar is missing).
  - First run: `uv python install` a pinned CPython, then `uv venv` in `<app_data>/python/venv` (changed from `.venv` in Phase 12), then `uv sync` from `python/` using a locked `uv.lock`.
  - Progress UI on first run, with repair and reset in Settings → Advanced.
- `run_python` built-in tool: executes in a per-chat working dir inside app data (or a granted folder) with a timeout and stdout/stderr/file capture. Generated files (charts, CSV) attach to the reply and can open in Artifacts.
- Pre-installed analysis packages: pandas, numpy, matplotlib, openpyxl.

**Exit:** a fresh Windows user profile goes from no Python to working `run_python` without manual steps, and a chart image comes back into the chat.

### Phase 12b — Docker sandbox workspace
Requested by the user after Phase 5: give Oxide's agent an isolated workspace like the cloud workspace the build agent used, inside a Docker container on the user's machine.
- **Detection and setup:** check that Docker (Docker Desktop on Windows/macOS, Docker Engine on Linux) is installed and running, with a readable message and an install link if not. Settings → Sandbox: on/off, image, CPU/memory limits, network on/off (off by default), and where workspaces live.
- **Workspace container per chat or task:** a named volume (or a folder under app data) mounted at `/workspace`, created on first use, kept until the chat is deleted or the user clears it. Containers run without privileges, with resource limits, no host mounts beyond the workspace, and stop when idle.
- **Files:** the official reference filesystem MCP server, run from its Docker image (`mcp/filesystem` at the time of writing; check the modelcontextprotocol/servers README), launched as a stdio server per chat (`docker run -i --rm --mount type=volume,src=<workspace>,dst=/workspace mcp/filesystem /workspace`) through `oxide-mcp`'s client, not as an MCP-manager entry (manager servers are shared by all chats; changed in Phase 12b, see PROGRESS.md). It shows in Connectors as a built-in server and its tools go through the sandbox's approvals.
- **Running code:** a built-in `sandbox_exec` tool runs commands inside the workspace container (`docker exec`), with a timeout, output capture and a size cap, so the model can install packages, build and run tests there. Default image: a small Linux image with common toolchains (configurable).
- **Moving files in and out:** "Copy into sandbox" from a granted folder (Phase 11), and "Save to folder" / download for results, both with approval. Nothing in the sandbox can reach the host otherwise.
- **UI:** the session side panel's "Used in this session" lists the sandbox, and a Sandbox tab shows its files, running commands and a Reset button.

**Exit:** with Docker running on Windows, a chat can create a project in its sandbox, build and test it there (including a failing test the model then fixes), and copy the result to a granted folder; with Docker stopped, the user gets a clear message; host paths outside the workspace are unreachable (tested).

### Phase 13 — Browser agent (Browser-Use)
(Built as one server per chat, preferring an installed Chrome or Edge; changed in Phase 13, see PROGRESS.md.)
- `python/oxide_browser_agent`: an MCP server (official `mcp` Python SDK, stdio) wrapping Browser-Use.
  - Tools: `browser_task(goal)` for autonomous mode, plus granular `navigate`, `read_page`, `click`, `type`, `screenshot` and `close`.
  - Browser-Use's own LLM calls go back through **Oxide's selected provider** via env-provided endpoint and key, so it uses the same models.
- Playwright Chromium is installed into the managed venv on first use (with progress), or an existing Chrome is reused via CDP when the user allows it.
- Registered as a built-in MCP server (shown in Connectors, can be toggled), with a live screenshot feed in the tool block.

**Exit:** "find the opening hours of X and summarize" completes with screenshots on Windows.

### Phase 13b — Context management & chat compaction
(Anthropic uses server-side clearing, not server-side compaction; see PROGRESS.md.)
Requested by the user after Phase 13: a long agentic reply on Strata `swift-iq2_xs` (128K context) made 35 tool calls in one reply (mostly `web_fetch` of 3–40k characters each, ≈ 410 KB of tool results) and filled the context to 100% before failing. Nothing in Oxide limits how much a conversation or a single reply sends.
- **Know the budget:** each model's context window (`ModelInfo.context_window` where the provider reports it; Strata and LM Studio from their model listing or a per-model override in Settings → Models; a safe default when unknown) minus the reply's output reserve. Token counts are estimated locally (characters/4, calibrated per chat from the provider's reported input tokens of the previous request).
- **Inside a running reply (the tool loop):** before every model request, if the estimated prompt is above a threshold (default 75% of the window):
  1. **Clear old tool results first:** results older than the last few steps are replaced by a short stub (`[cleared: web_fetch https://… · 40k characters — call it again if you need it]`), keeping the tool calls themselves, so the model sees what it already did.
  2. **Then compact:** if still above, the oldest part of the conversation is summarized by a model (the chat's own, or a configurable "compaction model") into a structured summary (the task, decisions, facts found with their sources, files made, what is left) that replaces it in the request.
- **Across turns:** the same compaction runs before a new reply when the history no longer fits. The summary is **stored** with the chat (it replaces the covered messages in requests; the transcript keeps everything), so it is made once, not every turn.
- **Tool output sizes follow the window:** `web_fetch`, `read_page`, file reads and MCP results get per-result caps scaled to the context window (e.g. at most ~10% of it), so a small-context model is never handed 40k characters at once.
- **Recovery:** a "context full" answer from the provider (`StopReason::ContextFull`, HTTP 400 "context length", Strata/LM Studio's equivalents) triggers one automatic compaction and a retry instead of failing the reply.
- **Anthropic:** use the API's own context-management features (server-side clearing of old tool results / compaction) when the model supports them, checked against the API docs at implementation time; Oxide's own compaction is the fallback everywhere else.
- **UI:** a context meter in the composer (fill of the current chat vs the model's window), a "Conversation compacted" divider in the transcript with the summary viewable, a **Compact now** action, and Settings → Models: compaction on/off, threshold, compaction model.
- **Tests:** a fake provider with a tiny window drives a long tool loop and a long multi-turn chat through clearing, compaction and the context-full retry; the stored summary is reused.

**Exit:** the reply that failed on 2026-11-12 (“can you make me a spread sheet with all the greatest male badminton players over the last 10 years?” on Strata `swift-iq2_xs`, 128K) finishes on Windows with the context staying below the window (Strata's monitor never reaches 100%), the transcript shows where it compacted, and a 50-turn chat keeps working past the window.

### Phase 14 — Chrome extension & WebSocket bridge
(WebSocket hand-written instead of `tokio-tungstenite`, extension built with `tsc` instead of Vite; see PROGRESS.md.)
- `oxide-bridge` (Rust, `tokio-tungstenite`):
  - Listens on `127.0.0.1` only, on a fixed default port that can be changed.
  - Accepts only `chrome-extension://<id>` origins and requires a **pairing token**: Oxide shows a 6-word code, the user pastes it into the extension popup, and the bridge exchanges it for a long-lived token stored in the keychain and in `chrome.storage.local`.
  - Messages are JSON-RPC 2.0 with heartbeat and reconnect.
- `extension/` (MV3, TypeScript, Vite):
  - Service worker plus content scripts and a popup (pairing, status, site permissions).
  - Tools: `tabs_list/create/select/close`, `navigate`, `read_page` (accessibility-tree-style text with element refs), `find`, `click`, `type`, `press_key`, `scroll`, `form_input`, `screenshot` (`captureVisibleTab`), `get_console`.
  - A per-site permission prompt in the extension, a visible "Oxide is controlling this tab" banner, and a Stop button.
  - Keep-alive is handled via the WebSocket and an alarms fallback for MV3 service-worker sleep.
- Oxide exposes these as a built-in tool group ("Chrome"), with pairing UI in Settings → Chrome.
- Load-unpacked instructions now; Chrome Web Store packaging notes go in `extension/README.md`.

**Exit:** pairing works, and the model can open a tab, read it, click, type and screenshot. Unpaired or foreign-origin connections are rejected (tested).

### Phase 14c — Models create and edit skills
Requested by the user after Phase 14: today models can only read skills (`load_skill`); creating, editing, switching off and removing them is done by hand in Settings → Skills (Phase 10). The skill store (`oxide-agent/src/skills.rs`: `Skills::create`, `update`, `detail`, `skill_md`) already does the work.
- **A built-in `save_skill` tool:** create a new skill or change an existing one (by name or folder) with `name`, `description` and the instructions (the body of `SKILL.md`), plus optional extra text files inside the skill's folder (e.g. `reference.md`, `scripts/x.py`), confined to that folder (no `..`, no absolute paths, size caps).
- **Always asks:** a skill shapes later chats, so every save shows an approval card with the whole `SKILL.md` (and, for an edit, what changes: a diff against the current version) and "Allow once" / "Deny" — no "Allow always". A skill installed from a folder or zip can only be changed after the card says so plainly.
- **Discovery:** `load_skill`'s listing (or a small `list_skills` tool) gives models the existing skills' names, descriptions and folders, so they edit instead of duplicating; names stay unique (`skill_slug`).
- **System prompt:** when the tool is offered, models may propose turning a repeated workflow into a skill ("turn what we just did into a skill") but save only when the user asks or agrees.
- **UI:** the saved skill appears in Settings → Skills like any other (edit, switch off, delete there); the tool line reads "Created skill …" / "Updated skill …" with a link to it; the chat's "+" menu can switch the tool off per chat; "Used in this session" lists it.
- **Tests:** create, edit, unique names, files confined to the skill's folder, the approval card's content and diff, a denied save writes nothing, the new skill is offered to the next reply.

**Exit:** in a chat, "turn what we just did into a skill" shows the skill in an approval card, saves it on Allow, and a new chat uses it; asking to change it later edits the same skill (diff shown) instead of making a second one.

### Phase 15 — Scheduled tasks
- Scheduler in Rust (cron expressions plus one-shot jobs) persisted in SQLite. Each run starts a fresh conversation with the saved prompt, model, tools and folder grants.
- The approval mode per task is chosen at creation, and "needs approval" runs pause and notify.
- UI: Scheduled tasks page (create, edit, pause, run now, history).
- Runs while Oxide is in the tray. Missed runs are handled on next launch (configurable).

**Exit:** a daily task runs on time from the tray, and its history shows outputs.

### Phase 16 — Computer use
- `oxide-computer`: screen capture (`xcap`, multi-monitor, scaled for the model), input (`enigo`: move, click, drag, type, keys, scroll), DPI handling on Windows.
- Exposed as the Anthropic computer-use tool type when on Anthropic, and as equivalent function tools for OpenAI-compatible models.
- **Safety:**
  - An explicit per-session enable, and a per-app allowlist prompt.
  - A visible always-on-top "Oxide is controlling your computer" bar with Stop.
  - A global panic hotkey (Ctrl+Alt+Esc).
  - Credential and financial fields are never typed into.

**Exit:** the model opens Notepad, types text and saves a file, and the panic hotkey stops it immediately.

### Phase 17 — Packaging, updates & CI
- Bundles:
  - Windows: NSIS + MSI with WebView2 bootstrapper.
  - macOS: `.dmg` with universal binary, signing and notarization notes.
  - Linux: AppImage + `.deb` + `.rpm`.
- Sidecars included per target.
- `tauri-plugin-updater` with signed update manifests.
- GitHub Actions: lint and test on 3 OSes, plus a release matrix producing artifacts. The extension zip is built in CI.
- Settings → Data: export all (zip of JSON and attachments), delete all.
- CSP and capabilities audit: least privilege per window (main, quick entry, artifact frames).

**Exit:** installers from CI install and run on clean Windows 11, macOS and Ubuntu VMs.

### Phase 18 — Hardening & polish (+ stretch)
- **Security review:**
  - Path sandbox tests, IPC permission review, bridge fuzzing.
  - MCP stdio command trust prompts on first launch of a new server.
  - Secret redaction in logs.
  - Linux keychain: `keyring`'s `linux-native` (kernel keyutils) loses keys at reboot; switch Linux to the Secret Service (`sync-secret-service`, needs D-Bus) with keyutils as the fallback (found in Phase 17).
- Performance: virtualized message list, startup time under 1.5 s target, memory profile.
- i18n scaffolding (English and Danish).
- **Stretch:** voice dictation (local `whisper-rs` or provider STT), a usage dashboard (tokens per provider), and conversation sharing via export to HTML.

**Exit:** every checklist in this plan is ticked, and known issues are triaged in `PROGRESS.md`.

*Done 2026-11-19* (see PROGRESS.md). Deviations: a message window instead of a virtualized list; provider speech-to-text instead of `whisper-rs`; start-up time to be measured on the next release build. Remaining `npm audit` findings (Vitest/tinypool, dev-only) are closed by upgrading Vitest to 5 before Phase 19.

### Phase 19 — Generation endpoints & media generation (OpenAI-compatible)
Requested by the user after Phase 17 (planning for Utility Apps): Oxide must generate images, video and audio, with global default models per kind of generation. **Decided with the user (2026-11-14): every generation endpoint speaks the OpenAI-compatible API** — OpenAI itself, Gemini's and Groq's compatible endpoints, and most local setups (LM Studio, Strata, LocalAI, vLLM, …). Anthropic's and Google's own APIs come later. Chats keep their existing providers.
- **Media generation** in `oxide-llm` on the OpenAI-compatible API only: images (`/images/generations`, and `/images/edits` with reference images; size, count, base64 or URL results), video (`/videos`: create, poll the job with progress, download the result) and music (`/music/generations`: style tags, optional lyrics, duration; one synchronous request; changed from speech `/audio/speech` by the user on 2026-11-19, see PROGRESS.md). Shapes are checked against OpenAI's API reference when the phase is built. A server without an endpoint gets a plain “this endpoint doesn't offer … generation” message; no provider-specific native calls.
- **Settings → Media generation** (global defaults; renamed from “Generation”, and the Text group dropped, by the user on 2026-11-19, since text comes from the chat models in Providers and Models): three groups — **Image, Video, Music generation endpoint** — each with a model (picked from an endpoint's model list, or typed), an optional **custom URL** (`https://…/v1`) and an optional **API key** (keychain) overriding the endpoint's key, the chosen model shown in the group's header (like AI Studio's “Generation endpoints”), and **Test** per group.
- **Chat tools** `generate_image`, `generate_video`, `generate_audio` (ask before running; costs can be high): results saved as attachments, shown in the transcript (image, video player, audio player) with download, and listed in Used in this chat.
- **Tests**: fake OpenAI-compatible servers for images, speech and video (incl. job polling, failures and missing endpoints), settings round trip, tool results.

**Exit:** in a chat on Windows, “make an image of …”, “make a 5-second video of …” and “make a 30-second song about …” work against OpenAI-compatible endpoints set in Settings → Media generation (a local server where one offers the endpoint, else OpenAI); changing a default changes which model and endpoint are used.

*Built 2026-11-19* (see PROGRESS.md). OpenAI shut down its Videos API (Sora 2) on 2026-09-24, so the video check uses a gateway that kept OpenAI's `/videos` API. Test in Settings → Media generation checks the model against the endpoint's model list instead of generating (no cost).

### Phase 20 — Utility Apps: runtime and gallery
Requested by the user after Phase 17: a **Utility Apps** page (sidebar item after **Projects**) with a collection of AI utility apps, modelled on the user's AI-Toolkit (`github.com/sitefactorydk-collab/AI-Toolkit`, built in Google AI Studio). Apps can be used, cloned, modified and created; sharing as a community platform may come later.
- **What an app is:** a small React + TypeScript web app (several files) with a manifest `oxide-app.json` (id, name, description, icon, category, version, entry file, the capabilities it uses, default models per kind of generation). Stored in `<app data>\apps\<id>\`. It runs in a sandboxed frame on its own URI scheme (`oxide-app`, like the artifact frame: own origin, no Tauri IPC), compiled in the frame with the bundled Babel and an import map of bundled libraries (React, Tailwind, lucide, react-markdown, jszip, …).
- **The `oxide` SDK in the frame** (postMessage to Oxide, typed, with a `.d.ts` for the builder): everything a chat can do — text generation with streaming, images and PDFs as input, structured JSON output; image, video and music generation (Phase 19); web search, web fetch (page → Markdown), site crawl that respects robots.txt; MCP connector tools; files (pick, drop, save, zip); managed Python, the Docker sandbox, the browser agent and Chrome; per-app storage. **Each capability asks once per app** (an approval card naming the app and the capability, “Allow for this app” / “Deny”), revocable in the app's settings.
- **Per-app settings:** the app's text model (a chat model from Providers and Models; default: the first available, or the one the app's manifest names) and overrides of the global media generation defaults (Image, Video, Music: model, custom URL, API key) for that app; the app's granted capabilities; its storage (clear).
- **Gallery** (`/apps`): cards with icon, name, description and category, search, filter by category; an app opens full-page with a slim header (name, **Settings**, **Clone**, **Edit** for own apps, **Export**). Built-in apps are read-only; **Clone** makes an editable copy under “My apps”.
- **Built-in apps** (ported from AI-Toolkit onto the SDK; the rest come in Phase 22): **AI Meta Tag Generator**, **Readability & Tone Analyzer**, **AI HTML Table from Image** and **AI SVG Creator** (text, page fetching, image input and code/SVG output between them). The user can change this pick.
- **Sharing groundwork:** export an app as one `.oxideapp` file (zip of the folder) and import one (with its manifest and capabilities shown before installing); apps are included in Settings → Data → Export all and removed by Delete all.
- **Tests**: manifest validation, SDK messages and capability approvals (once per app, revoke), the frame has no IPC (as in Phase 8), export/import round trip, the four built-in apps' happy paths against fake providers.

**Exit:** on Windows, the four built-in apps run from the Utility Apps page with the global models and with a per-app override; each capability asks once; a cloned app can be exported and imported again.

*Done 2026-11-20* (see PROGRESS.md). Deviations: files and storage don't ask; Deny lasts for the visit; Edit is a plain file editor until Phase 21; JSON output by instruction with one retry; the app frame's CSP allows no network at all.

### Phase 21 — Utility App builder (build mode)
Requested by the user: creating and editing apps “much like AI Studio's build mode”, with a switch between **Preview** and **Code**.
- **Builder view** for **New app**, **Clone** and **Edit**: a chat on the left with a chat model picked in the builder (from Providers and Models) that builds the app; on the right **Preview | Code**. Preview reloads live after each change; Code shows the file tree and an editor (syntax highlighting, save, find) so the user can read and edit any file.
- **Builder tools for the model** (scoped to the app's folder): list/read/write/edit/delete files, update the manifest (name, description, icon, category, capabilities, default models), read the preview's build errors and console, and take a screenshot of the preview. The system prompt carries the SDK's types and the app conventions. Errors in the preview offer **Fix with AI**.
- **Checkpoints:** every model turn and every manual save makes a version; **Restore** goes back. New apps start from a template.
- **Publish:** an app under construction is a draft until **Save to Utility Apps**; changing name, icon and category from the builder.
- **Tests**: builder tools confined to the app folder, checkpoints and restore, compile errors reported to the model, the code editor's save reaching the preview.

**Exit:** on Windows, “build an app that turns a pasted CSV into a chart and lets me download it as PNG” is built from scratch in the builder, its code is changed by hand in Code view, a built-in app is cloned and modified, and both are exported.

*Done 2026-11-20* (see PROGRESS.md). Deviations: the builder chat is an ordinary hidden chat; drafts are folders and the Preview runs them as `draft:<id>`; screenshots are drawn by the frame; the code editor is Oxide's own (no new dependency); builder tools don't ask (checkpoints undo); Clone stays a copy in My apps and Edit opens the builder.

### Phase 22 — More Utility Apps (rest of AI-Toolkit)
- Port three more AI-Toolkit tools onto the SDK, as picked by the user on 2026-11-20: **Multi Purpose AI Translator**, **AI Plugin Creator** and **llms.txt Generator**; each as a built-in app with its own test. The other AI-Toolkit tools (AI Web Auditor, AI SEO Recommendations, AI Schema Markup Generator, AI FAQ Questions Generator, Markdown for AI Agents testing tool, AI SFT Dataset Generator, SP Page Builder - AI) are not ported.
- Later (not planned yet): a community catalogue for sharing apps.

**Exit:** each of the three ported apps does on Windows what its AI-Toolkit original does, using Oxide's models and capabilities.

*Built 2026-11-20* (see PROGRESS.md). Deviations: llms.txt crawls with Oxide's `web.crawl` (≤ 50 pages per site, same origin, robots.txt); the Translator shows the model instead of token counts and translates text files like pasted text; translation styles live in the app's storage; no temperature option in the Plugin Creator.

### Phase 23 — Permission modes: Manual and Auto
Requested by the user on 2026-11-21: an **Auto** mode like the Claude desktop app's, where the model works on its own and pauses to ask only when something looks unsafe. The design follows Anthropic's public description of auto mode (anthropic.com/engineering/claude-code-auto-mode, read 2026-11-21) and the desktop app's visible picker; the wording in Oxide's UI is Oxide's own.
- **The picker:** a **Permission mode** menu in the composer, beside the model picker, with two entries, each with a one-line description: **Manual** (today's behaviour: Oxide asks before tools that change things, with Allow once / Allow always for this chat / Deny) and **Auto** (Oxide works on its own and stops to ask when an action looks risky). The button shows the current mode. The mode is kept per chat; new chats take the default from Settings → Permissions (Manual unless changed).
- **How Auto decides, in order (the first step that applies wins):**
  1. **Always ask**, even in Auto: deleting files for good (not `_to_delete`), computer use (its own per-app consent stays), `generate_image`/`generate_video`/`generate_music` (they can cost money), `save_skill`, and anything the user marked "always ask" in Settings → Permissions.
  2. **Runs without a check:** read-only tools (built-in reads and searches, web search and fetch, MCP tools annotated read-only, the task list), and what the user already allowed for this chat with Allow always — except Allow always for the shell and `run_python`, which in Auto still go to the check (they run arbitrary code).
  3. **Runs without a check:** changes inside the chat's granted folders (write, edit, move, delete to `_to_delete`), and `sandbox_exec` when the sandbox has no network.
  4. **Everything else goes to the safety check:** shell, `run_python`, MCP tools that change things, the browser agent and Chrome actions, the sandbox with network on, file actions outside granted folders.
- **The safety check:** a classifier model (Settings → Permissions → **Safety check model**: default the chat's own model; a local model is recommended to keep costs down). It sees the user's messages and the model's tool calls in this chat, including the one to judge, but **not** the model's own text or any tool results, so neither the model nor injected page or file content can argue it into allowing something. Two stages: a fast yes/no that leans toward asking, then, only when stage 1 flags the call, a second look with reasoning to cut false alarms. It blocks by default anything that destroys or sends away data (mass deletes, uploading files or secrets to outside services), weakens security (changing Oxide's own permissions or config, disabling protections, installing things that start themselves), crosses trust boundaries (running code downloaded from the internet, reading credential stores), or affects other people or shared things (sending messages or e-mail, publishing, pushing, deploying, payments) — unless the user's own messages clearly asked for exactly that. Anything the model decided on its own counts as not asked for. If the check fails, times out or gives an unreadable answer, Oxide asks (fail closed).
- **When the check stops an action:** the reply pauses on the usual approval card, now with the check's short reason (“Stopped because: it sends the folder's files to an outside server”); Allow lets it run, Deny tells the model it was refused and to find a safer way without working around the refusal. Hidden in the tray, Oxide sends a notification and shows the “needs your input” badge (as in Phase 11).
- **Visible afterwards:** tool lines run in Auto get a small **Auto** mark (with why: read-only, in your folder, checked), and **Used in this session** shows how many actions ran automatically and how many were stopped.
- **Scheduled tasks:** **Auto** becomes an extra approval mode beside the existing ones (Phase 15); a stopped action pauses the run as “needs approval” and notifies. Utility Apps and the app builder are unchanged.
- **Tests:** each step's routing (always-ask list, read-only, granted folders, Allow always kept or not), the check's input (no assistant text, no tool results), the two stages, fail closed on errors and timeouts, a stop shows the card with its reason and Deny reaches the model, the mode per chat and its default, scheduled tasks in Auto, the picker and the Auto marks in Vitest.

**Exit:** on Windows, a chat with a granted folder in **Auto**: “organize this folder by file type and write a summary” runs to the end with no approval cards and Auto marks on its tool lines; asking it to delete the files for good, to write outside the folder, or to run a shell command that downloads and runs a script stops with a card and a sensible reason; switching to **Manual** brings today's cards back; the same works with a local model (LM Studio) and with Claude; a scheduled task in Auto runs and pauses on a stopped action.

**Changed by the user on 2026-12-23:** only commands and scripts that could do harm go to the safety check (the shell, Python, and code handed to a connector). Step 4 is now "everything else runs", also connectors that change things and the browser and Chrome on websites; a tool set to Ask shows its card. See PROGRESS.md, Phase 51b's second follow-up.

*Done 2026-11-22* (see PROGRESS.md). Deviations: generation runs in Auto once allowed always for the chat; file changes outside the shared folders always ask with a reason instead of going to the check (the file tools can't reach there in any mode); the shell allowlist and the browser, Chrome and sandbox "don't ask" switches don't skip the check in Auto; scheduled tasks keep "Run them without asking" as a third mode. Added after the manual checks: download-and-run shell commands always ask (Oxide's own pattern check, not the model), and cards Auto shows every time have no Allow always.

### Phase 24 — Compact tool history in the transcript
Requested by the user on 2026-11-21 (with side-by-side screenshots): in a long agentic reply every tool call is a full-width bordered card (icon, verb, target, Auto mark, chevron), each thinking step a line of its own, so twelve calls fill a whole screen before the answer. The Claude desktop app shows the same work as one quiet line. Oxide's version follows that visible behaviour; the wording is Oxide's own.
- **Groups:** consecutive tool calls in a reply (and the thinking between them) form one group, ended by the model's prose. A finished group is **one muted line** with no card around it: a summary of what was done, built from the calls' kinds and counts in plain words (“Listed a folder 4 times, ran 3 commands, wrote a file”; failures counted, e.g. “1 failed”), and a chevron. Prose stays as it is.
- **Opened:** the line opens a single bordered box with a compact row per step (no box per row, thin dividers, smaller text): thinking as a short muted line (its first sentence; click for all), each call as “Ran mkdir …”, “Listed C:\…\Downloads” with a chevron that opens its input and result as today. Auto marks shrink to a small ⚡ icon with the mark's text in a tooltip; **Failed** stays visible in red on its row and in the summary.
- **While a reply runs:** the current group is open and shows its steps live, ending with the running one (“Running mkdir …”, “Safety check …”); when the model starts writing prose the group collapses to its summary line. A setting (Settings → Appearance: **Show tool steps** collapsed / expanded) keeps groups open for users who want them.
- **Never hidden:** approval cards (also Auto's stops with their reason), computer-use cards, artifacts, generated images, video and music, and the browser's live screenshots stay outside the fold, in place, as now. A group with a waiting approval stays open.
- **Elsewhere:** “jump to the tool call” from Used in this session opens the group and scrolls to the row; search, export (Markdown, JSON, HTML) and Copy are unchanged (they use the messages, not the view).
- **Tests (Vitest):** grouping (prose splits groups; approvals, artifacts and media stay outside), the summary wording (kinds, counts, failures, singular/plural, Danish keys), open/close and the live group collapsing when prose starts, the setting, failures and Auto marks in compact rows, jump-to-call opens the group.

**Exit:** on Windows, the “organize this folder” chat from Phase 23's checks shows its tool work as one or two summary lines above the answer; opening one shows the compact rows with their marks and failures; a running reply shows its steps live and folds them when the answer starts; approval cards still appear in full; Settings → Appearance → Show tool steps: expanded brings back open groups.

*Done 2026-11-22* (see PROGRESS.md). **Changed by the user during the phase (2026-11-22, with a screen recording of the Claude desktop app):** while a reply runs, its current group is **one status line**, not an open list: a dot spinner on the left (four dots for tool work, three while thinking), a label that fades from one state to the next — the running step (“Running mkdir PDFs”, “Safety check”, “Waiting for your approval”), the newest whole sentence of the thought being written (each held at least 2 s), or the work so far — then the reply's elapsed time (“12m 53s”) and a chevron that opens the rows. Other deviations: Python's charts and files stay outside the fold too; the browser's steps fold once finished unless they returned a picture; a compaction divider ends a group; the setting isn't in the first-paint cache.


### Phase 25 — Plugin creator apps: SP Page Builder and Elementor
Requested by the user on 2026-11-22: two built-in Utility Apps, **SP Page Builder Addon Creator** (SP Page Builder 6 Pro addons as installable Joomla 5/6 plugins; the user's own `plg_sppagebuilder_c10faq` is the reference for the package) and **Elementor Widget Creator** (Elementor widgets as installable WordPress plugins), one addon/widget at a time.
- **A folder of the user's** (new SDK capability `folder`): picked in the app's settings (the app's own and Oxide's), a folder inside it per addon/widget; list, read, write, mkdir, delete, rename with relative paths, nothing outside it and never Oxide's own folders.
- **Browser** of the folder's addons/widgets with **Edit**, **Clone** (a copy under a new machine name, identifiers renamed), **Delete**, **Download installable zip**, **New** (name + description and/or screenshots → the model writes every file) and **Import ZIP**.
- **Editor**: the full file tree, a code window for the user's own edits, **Change with AI** (request + screenshots, the plugin's files sent along, whole files back, Undo of the last change, history), checks of what an installer or the page builder would trip on, and **Download installable zip**. No Preview.
- **Tests**: the folder's confinement (Rust), the picker granting it, the settings dialog, and both apps' flows against fake SDK calls (Vitest).

**Exit:** on Windows: in each app, choose a folder; make a new addon/widget from a description (and a screenshot with a vision model); edit a file by hand and save; change it with AI and undo; clone it and check the copy's machine name; import the user's `plg_sppagebuilder_c10faq` ZIP (SP Page Builder) and see it in the browser with its name and version; download the installable ZIP and install it in Joomla 5/6 with SP Page Builder 6 Pro (the addon appears in its category) and in WordPress with Elementor (the widget appears in the panel); delete one.

*Done 2026-11-25* (see PROGRESS.md; `fb2626e` and follow-ups, every manual check confirmed by the user). Deviations: a new SDK capability `folder` instead of files.pick/save; the workbench is an identical file in each app; Delete is for good (the app asks first); changes are planned first and then made file by file (output limits of local models), with edit blocks since Phase 26.


### Phase 26 — Edit blocks everywhere (with full rewrites as the fallback)
Requested by the user on 2026-11-23, after asking how the plugin creator apps change a file (they rewrite every file they touch in full): changes to existing files should work **exactly like Claude Code's approach**: the model sends edit blocks ("this exact existing text" → "this new text") and only those parts change; a whole-file rewrite is the fallback. **In all of Oxide, not only the two new apps.**

**Before starting:** the plan-then-file-by-file change of the creator apps (`scripts\win\plan-files.cmd`, message `logs\commit-msg-plan-files.txt`; see PROGRESS.md) must be committed. If it isn't yet, run it first and fix what fails.

**Where Oxide edits files today** (three separate exact-match implementations, to be replaced by one):
- Chats: the built-in `edit_file` tool (`oxide-agent/src/tools/files.rs`, `old_str` / `new_str`, one replacement per call).
- The app builder: `app_edit_file` (`oxide-agent/src/apps/builder.rs`, `old_text` / `new_text` / `replace_all`, CRLF-tolerant).
- Artifacts: the `artifact` tool's `update` (`oxide-agent/src/artifacts.rs`, `old_str` / `new_str`), with `rewrite` as the full replacement.
- Utility Apps: the SP Page Builder Addon Creator and the Elementor Widget Creator (`utility-apps/*/Workbench.tsx`, `runPlan`), which write every planned file in full.
- Also check: `save_skill` (Phase 14c, edits a skill by sending the whole `SKILL.md`), and the Docker sandbox's file server (the reference filesystem MCP server has its own `edit_file`; leave it as it is).

**Tasks:**
- **One edit engine** (`oxide-core`, pure, no I/O): `apply_edits(text, &[Edit]) -> Result<EditResult, EditError>`, where `Edit { old, new, replace_all }`, applied in order, each to the result of the one before.
  - Matching, in order: exact; then with line endings normalized (CRLF/LF; the file keeps its own); then line by line ignoring trailing whitespace; then ignoring indentation (the replacement is re-indented to the match's indentation).
  - `old` must match exactly once unless `replace_all`. Errors say which edit failed and why ("not found", "found 3 times: include more surrounding lines"), and for "not found" quote the closest lines in the file, so the model can correct itself.
  - Empty `old` is only allowed for an empty or new file. All-or-nothing: if any edit fails, nothing is written.
  - `EditResult` gives the new text and the changed line ranges (for diffs and the UI).
  - Thorough unit tests: exact, CRLF, trailing spaces, indentation, unique / ambiguous / missing, `replace_all`, edits in sequence, overlapping edits, Unicode, no-op edits.
- **Chats — `edit_file` becomes multi-edit:** `path` plus `edits: [{ old_str, new_str, replace_all? }]` (a single `old_str`/`new_str` is still accepted). Through the engine; the result tells the model which edits applied and shows the changed lines. `write_file` stays for new files and full rewrites. The tool description and the system prompt say: read the file first, prefer `edit_file` for changes to existing files, use `write_file` only for new files or when most of a file changes. Approval cards (Manual mode) show a diff of the edits; Auto routing is unchanged (a change inside a shared folder).
- **App builder — `app_edit_file`:** the same `edits` list through the engine; the builder prompt says the same as the chat prompt.
- **Artifacts — `update`:** `edits` through the engine (a single `old_str`/`new_str` still works); `rewrite` stays. A failed update tells the model why and suggests `rewrite`.
- **SDK (`oxide.ai`)** for Utility Apps: `ai.edit({ path?, content, request, system?, images?, … }) → { content, edits, rewritten }`. It asks the app's model for edit blocks (structured output: `{ edits: [{ old, new, replace_all? }] }`), applies them with the engine in the backend (`text.edit` in `apps/runtime.rs`), on a failed edit sends the error back once for corrected blocks, and as the last resort asks for the whole file (plain text, `truncated` checked). Run `npm run sdk-types` after changing `sdk.ts`.
- **The plugin creator apps** (`Workbench.tsx`, both copies identical): in the plan, each existing file to change gets `"edit"` (small, local changes) or `"rewrite"` (most of the file changes); new files are still written in full. Edits go through `ai.edit`; the progress list shows "edited (n changes)" or "rewritten (fallback)"; Undo and history as now. The model still sees the whole plugin.
- **UI:** where Oxide shows a file change (the tool line's details, approval cards, the builder's checkpoints), show the edit blocks as a compact diff (removed lines red, added green) instead of the whole new file.
- **Tests:** the engine (Rust unit tests); `edit_file` with several edits, the fallback messages and the approval diff (Rust + Vitest); `app_edit_file`; artifact `update` with edits; `text.edit` (edit blocks applied, one corrected retry, the rewrite fallback, a cut-off rewrite) against the fake provider; the creator apps editing one function of `site.php` without touching the rest, and falling back to a rewrite when the blocks don't match (Vitest).

**Exit:** on Windows:
1. In a chat with a shared folder, "change the title color in style.css and rename the function in app.js" changes only those lines: the tool line shows the edits as a diff, and the rest of the files is byte-for-byte the same.
2. A model that misquotes a line gets the error, corrects itself, and the edit applies.
3. In the SP Page Builder Addon Creator with Gemma 4 12B (LM Studio), "add a subtitle field" on the user's `c10faq` addon edits `admin.php` and `site.php` with edit blocks, in a fraction of the time a full rewrite took, and the progress list says so. A change that rewrites most of a file falls back to a full rewrite.
4. The app builder and an artifact update use edit blocks too.

*Done 2026-11-25* (see PROGRESS.md; `8ecb103`, every manual check passed). Deviations: a “trimmed” matching level (kept from the old artifact matcher); `old == new` is an error; the builder's checkpoints show changed files with +/− line counts (full diffs are in the builder chat's tool lines); `save_skill` keeps whole files (its card already shows a diff); `ai.edit` also takes `context`, `mode: "rewrite"` and `onStage`.

### Phase 27 — Skills and agent runs in Utility Apps
Requested by the user on 2026-12-01, after building "Veritas Fact Checker" in the app builder and asking it to "make use of the web-research skill": the builder couldn't, because apps have no way to use skills. The SDK's `ai.text`/`ai.json` is one model call without tools, and the builder never sees the installed skills (its chats drop them), so it quietly used `browser.call("browser_task")` and called that the skill.

**Tasks:**
- **`ai.agent` in the SDK** (`agent.run` in `apps/runtime.rs`, the loop in `apps/agent.rs`): `ai.agent({ prompt, system?, skills?, tools?, schema?, maxSteps?, images?, onStep?, onText?, signal })` runs a small agent loop in the backend with the app's chat model: the named skills' instructions go into the system prompt (as `load_skill` returns them, so a skill's other files can still be read with `load_skill`), and the model gets the tools the app may use: `webSearch` (`web_search`), `webFetch` (`web_fetch`), `browser` (`browser__*`) and `chrome` (`chrome__*`), the same tools and names as in a chat, so a skill written for chats works unchanged. `tools` left out: every one of these the manifest declares.
  - Needs `text` plus each tool's own capability: an undeclared one fails with `undeclared`, one not yet allowed asks (`needsPermission`, the host asks once per capability; up to 6 asks per call). No new capability.
  - A skill that isn't installed or is turned off fails with a clear message (Settings → Skills).
  - Up to `maxSteps` model turns (default 20, at most 50); stop cancels the run and the tool in flight. Chrome tabs the run opened close at the end (as in chats, when the setting is on). The browser agent runs with the app's model.
  - `schema`: after the tools, one more request without tools asks for the final answer as JSON (structured output, parsed like `ai.json`, one retry without structured output).
  - Result: `{ text, json?, model, steps, calls: [{ tool, label, isError, durationMs }], sources: [urls], truncated, stoppedAtLimit }`. Events: `onStep({ kind: "tool" | "result", tool, label, isError? })`, `onText` for the final answer.
- **`skills.list()`** in the SDK (no capability): the installed skills that can be used (`name`, `description`, `always`), so an app can say when one is missing.
- **App builder prompt:** lists the installed, usable skills (name and description) and says: when the user asks the app to use a skill, call `ai.agent({ skills: [...] })` and declare the tools the skill needs; never rebuild a skill from `web`/`browser` calls or say a skill is used when it isn't; tell the user when a skill they name isn't installed.
- **Tests:** Rust (`agent.run` against the fake provider: a tool call and its result go back to the model, skills in the system prompt, an unknown skill, an undeclared/unallowed tool, the step limit, JSON at the end, `skills.list`); the builder prompt lists skills; Vitest (the SDK's `ai.agent` events and result, the host asking for a second capability).

**Exit:** on Windows, in the app builder, "make the app use the web-research skill when verifying claims" on Veritas makes it call `ai.agent` with `skills: ["web-research"]`; checking "The Great Wall of China is visible from space" runs Chrome (or the browser / web search, as the skill says), shows the steps live, and returns a verdict with its sources; the Chrome tabs it opened close afterwards.

### Phase 28 — Plugins page: everything models can use, in one place
Requested by the user on 2026-12-05, after comparing with Claude desktop's **Plugins** page. Oxide already has the parts, but they sit in four Settings sections among about twenty (Connectors, Extensions, Skills, Chrome; plus Browser and Computer use), so "what can my models use?" takes four visits. This phase is a new page over the existing backend; the catalogue and bundles are Phases 28b and 28c. Clean-room: Oxide's own layout, wording and icons; only the idea of one page is taken.

**Tasks:**
- **Sidebar and route:** **Plugins** after Scheduled, route `/plugins` (filters in the query string: `/plugins?kind=skills&q=…`), `Ctrl/Cmd+Shift+P` opens it.
- **One list from the backend** (`oxide-core` `plugin.rs`: `PluginEntry { id, kind, name, description, source, enabled, status, tools, icon?, settings }`, `PluginKind` = Connector (an MCP server from `oxide_config.json`, local or remote) | Extension (`.mcpb`) | Skill | BuiltIn (Chrome, Browser agent, Computer use, Web search), `PluginStatus` = Connected | Starting | Failed(message) | NeedsSignIn | Off). Built in `oxide-agent` `plugins.rs` from the MCP manager, the extensions, `Skills` and the built-in tools' settings; no new storage.
  - Commands: `list_plugins`, `set_plugin_enabled(id, on)` (calls what each kind already has: a server's enable, an extension's enable, `Skills::set_enabled`, a built-in's setting) and `remove_plugin(id)` (not for built-ins). `#[specta::specta]`, `collect_commands!`, `allow-*` in `capabilities/default.json`, bindings regenerated.
  - The query refreshes on the MCP status events and on skill and settings changes, so a server that fails shows it within a second.
- **The page** (`features/plugins/`):
  - Title, search (name, description, tool names), filter chips **All / Connectors / Skills**, a filter menu (on, off, needs attention; kind: local, remote, extension, built-in) and **Add**.
  - **Your plugins:** one row per entry: icon (the extension's own, otherwise a letter tile in a token colour), name, a small tag (Local, Remote, Extension, Skill, Included), status, tool count, a switch, and a ⋯ menu (Details, Configure, Sign in again, Turn off, Remove).
  - **Needs attention** first: failed servers, sign-ins that expired, extensions missing Node or Python, with the fix in one click.
  - **Details** open in a side panel that reuses what exists: `ServerDetails` (tools, prompts, resources, log, the debug panel), `ExtensionForm` (`user_config`), the skill's `SKILL.md`, its files and its **Always include** switch (as Settings → Skills shows them today), and a link to the built-in tool's Settings section (Chrome, Browser, Computer use, Web search).
  - Empty states that say what each kind is for and how to add one.
- **Add menu:** Upload a file (`.mcpb`, a `.skill` or `.zip` with `SKILL.md`, or a skill folder; drag and drop onto the page too), Custom connector (the existing local and remote forms), Import from Claude desktop (existing), and **Create a skill with Oxide** (a new chat that starts with the skill tools from Phase 14c).
- **Settings:** the Connectors, Extensions and Skills sections become short pages that say they moved and open `/plugins` with the matching filter; old links and `useOpenSettings` targets keep working. Developer (the MCP debug tools), Chrome, Browser, Computer use and Web search stay in Settings, because they hold settings rather than a list.
- **Tests:** Rust (`list_plugins` holds each kind with the right status; `set_plugin_enabled` reaches each kind; a turned-off skill leaves the system prompt; built-ins can't be removed); Vitest (the list, search, filters, the switch, Needs attention, the Add menu with a dropped `.mcpb`, the details panel, the old Settings links landing on `/plugins`).

**Exit:** on Windows, **Plugins** shows the user's connectors, extensions, skills and Chrome in one list; searching "chrome" finds it; turning web-research off removes it from the next chat's skills and turning it on brings it back; a `.mcpb` dropped on the page installs and shows its tools; a server with a wrong command shows **Failed** with its error under Needs attention; Settings → Skills opens the page filtered to skills.

### Phase 28b — Connector catalogue from the MCP Registry
**Goal:** add a ready-made connector without writing its config.

**Tasks:**
- **Source:** the official MCP Registry's REST API (`https://registry.modelcontextprotocol.io`, `GET /v0.1/servers` with `search`, `limit`, `cursor`, `version=latest`; `/v0.1/servers/{name}/versions/{version}`, names URL-encoded). `oxide-mcp` `registry.rs` reads it; results are cached in app data for a day and the page works offline from the cache. Check the API version against the registry's docs when the phase starts.
- **Suggested:** a short list Oxide keeps in the repo (`crates/oxide-mcp/catalogue.json`: registry names, a category and why it's there), shown first, because the registry is large and moderates permissively. Everything else is under **Browse the MCP Registry** with the note that Oxide hasn't checked it.
- **Adding one:**
  - A `remotes` entry (Streamable HTTP) becomes a remote server in `oxide_config.json`; its headers and variables are asked in a form, secrets go to the keychain.
  - A `packages` entry (npm, PyPI, OCI) becomes a local server run with `npx`, `uvx` (Oxide's uv) or Docker; its environment variables and arguments are asked in the same form. Before the first start Oxide shows the exact command it will run and asks (the MCP spec asks clients to get consent before running a local server).
  - Entries keep their registry name and version under the top-level `"oxide"` object, so the page can offer **Update** when the registry has a newer one.
- **Sign-in for remote servers:** `oauth.rs` today registers with dynamic client registration (RFC 7591), which the 2026-07-28 MCP spec marks deprecated in favour of **Client ID Metadata Documents**. Add CIMD: Oxide's `client_id` is an HTTPS URL serving its client metadata (published from the public repo, e.g. GitHub Pages; loopback redirect URIs, `token_endpoint_auth_method: none`), used when the authorization server's metadata has `client_id_metadata_document_supported`; then dynamic registration; then a form for a client ID the user got from the service. Tokens stay in the keychain; **Sign in again** on the Plugins row.
- **Tests:** Rust (registry parsing from saved responses, paging, the cache, `remotes` and `packages` → config entries, the consent before a first start, CIMD chosen over registration when offered and registration as the fallback, against a fake authorization server); Vitest (Suggested, search in the registry, the form for variables, the consent dialog, Update).

**Exit:** on Windows, a remote server with OAuth is added from the catalogue, signs in through the browser and lists its tools in a chat; a local npm server is added, asks before its first start, and runs; offline, the page shows the cached catalogue.

*Done 2026-12-05* (see PROGRESS.md; `df1c5d9`, every manual check passed). Deviations: legacy SSE remotes, packages that serve HTTP, `.mcpb`, NuGet and Cargo packages are listed with why Oxide can't add them; registry icons aren't shown (the window's CSP allows no remote images), cards use letter tiles; a repeated argument takes one value; the CIMD document needs GitHub Pages on for the public repo (until then Oxide notices and registers instead); a client ID set by the user listens on the same fixed ports.

### Phase 28c — Plugin bundles and marketplaces (Claude Code format)
**Goal:** install a bundle of skills and MCP servers in one go, from a marketplace the user adds.

**Tasks:**
- **Format:** Claude Code's public plugin format (`.claude-plugin/plugin.json`; `skills/`, `.mcp.json` or `mcpServers`, `userConfig`; marketplaces in `.claude-plugin/marketplace.json` with `name`, `owner` and `plugins`, each entry a `name` and a `source`). Read the current manifest and marketplace references when the phase starts and record the version in PROGRESS.md; Oxide reads the format but copies none of Claude Code's code.
- **What Oxide uses:** skills and MCP servers, with the plugin's root and its `userConfig` values substituted in server commands as the reference describes. Parts Oxide has no equivalent for (hooks, agents, commands, output styles and the like) are listed on the plugin's details as "not used by Oxide" instead of failing the install.
- **Marketplaces:** **Add → Marketplace** takes a GitHub `owner/repo` or a URL to a `marketplace.json`. Oxide downloads over HTTPS (no git needed), lists the plugins under **Browse**, installs into app data `plugins/<marketplace>/<plugin>/`, and offers Update and Remove. Removing a plugin removes its skills and servers together. No marketplace is added by default.
- **A bundle from a file:** a `.zip` holding `.claude-plugin/plugin.json` installs like a marketplace plugin.
- **The list:** a plugin shows as one row with its parts underneath (each skill and server keeps its own switch); `PluginKind::Bundle`.
- **Tests:** Rust (manifest and marketplace parsing from fixtures, relative and GitHub sources, `..` refused, root and `userConfig` substitution, unsupported parts listed, install, update and remove leaving nothing behind); Vitest (adding a marketplace, Browse, the bundle row and its parts, the `userConfig` form).

**Exit:** on Windows, a test marketplace on GitHub is added; one of its plugins with a skill and an MCP server installs, both are used in a chat, and removing the plugin removes both.

*Done 2026-12-05* (see PROGRESS.md; `7a712c5`, every manual check passed). Deviations: Oxide fetches relative, GitHub and zip sources (npm, command and git on other hosts are listed as not supported); skills are copied into the skills folder (an update replaces the copies); `${CLAUDE_PROJECT_DIR}` and other `${VAR}`s aren't filled in (warned); dependencies and `.mcpb` bundles inside a plugin aren't installed; private repositories can't be read; `docs/samples/test-marketplace` is the test marketplace.

### Phase 29 — Utility Apps on GitHub (push, pull, import)
Requested by the user on 2026-12-06, with a screenshot of Google AI Studio's app builder: its **GitHub** tab links an app to a repository (`sitefactorydk-collab/Zombie-Survivor-1`, branch `main`), shows the account, the sync status (“Changes … are ready to be pushed”, last synced), a commit message, the changed files (“20 changed files”) and **Push changes to GitHub**, with buttons to unlink and to open the repository. The Utility App builder should do the same. Clean-room: only the idea and the visible flow are taken; layout, wording and icons are Oxide's own.

**Before starting:** the user registers a GitHub **OAuth App** named Oxide under `sitefactorydk-collab` (github.com → Settings → Developer settings → OAuth Apps → New; homepage `https://github.com/sitefactorydk-collab/oxide`; callback URL `http://127.0.0.1/` (unused); **Enable Device Flow** ticked) and gives the agent its **client ID** (public, no secret is needed for the device flow). It is compiled in as the default (`OXIDE_GITHUB_CLIENT_ID` at build time overrides it, like `OXIDE_CLIENT_METADATA_URL`). Check GitHub's REST API docs (device flow, Git Database API, repositories) when the phase starts and record the API version (`X-GitHub-Api-Version`) in PROGRESS.md.

**Decided for this phase (the user can change them before it starts):**
- **No git on the computer.** Everything goes through GitHub's REST API with `reqwest` (`oxide-agent`, new module `apps/github.rs`), like Phase 28c's downloads. Blob hashes are computed locally (`sha1` of `blob <len>\0<bytes>`; `sha1` is already in the workspace), so “what changed” needs no network.
- **What is pushed is what the builder shows** (the draft), as in AI Studio. The saved app is pushed from its page when there is no draft.
- **Pushing and pulling are always the user's click.** The builder model gets no GitHub tool, Auto mode doesn't apply, and nothing syncs by itself.
- **Never a force push.** When GitHub has commits Oxide hasn't seen, the user pulls first or pushes on top of them (a normal commit whose parent is GitHub's latest).

**Tasks:**
- **Sign-in** (Settings → **GitHub**, a new section; also offered from the builder's panel):
  - **Device flow:** `POST github.com/login/device/code` (scopes `repo read:org`) → Oxide shows the user code with **Copy** and opens `github.com/login/device` in the system browser → polls `login/oauth/access_token` at GitHub's interval (honouring `slow_down`, `authorization_pending`, `expired_token`, `access_denied`) → reads `GET /user` for the login and avatar.
  - **Or a token:** a field for a fine-grained personal access token (for users who don't want the OAuth App; the help text names the permissions: Contents read/write, Administration read/write to create repositories, Metadata read), checked with `GET /user`.
  - Tokens in the keychain (`github:<login>`), never in IPC responses or logs (`oxide_core::redact` already masks `gho_`/`ghp_`/`github_pat_`). More than one account can be signed in; each linked app remembers its account (the dropdown in the panel). **Sign out** deletes the token; links stay and ask for sign-in again.
  - Errors in plain words: 401 → “Sign in to GitHub again”; 403 with SAML SSO → “Authorize Oxide for <org>” with GitHub's link; 403 rate limit → when it resets.
- **Linking an app** (`oxide-store`, migration `0016_app_github.sql`: `app_github(app_id PK, account, owner, repo, branch, head_sha, files_json, synced_at)`, where `files_json` maps each path to its blob hash at the last sync):
  - **Create a new repository:** owner (the account or one of its organizations, `GET /user/orgs`), name (from the app's name, slugged; checked with `GET /repos/{owner}/{repo}` while typing), description (the manifest's), **Private** by default. `POST /user/repos` or `/orgs/{org}/repos` with `auto_init: true` (an empty repository has no branch to commit on), then the first push replaces its README.
  - **Link an existing repository:** pick from the account's repositories (search) and a branch (`GET /repos/{o}/{r}/branches`). If the branch already holds files, Oxide says so and offers **Pull its files into the builder** (when it holds an `oxide-app.json`) or **Replace them with this app** (a normal commit; GitHub keeps the history).
  - **Unlink** forgets the link (the repository stays on GitHub); **Open on GitHub** opens it in the browser.
- **The GitHub panel in the builder** (a **GitHub** button in `BuilderHeader` beside the checkpoints menu, with a dot when there is something to push; a side panel like AI Studio's):
  - Not linked: sign in, then Create / Link.
  - Linked: account, `owner/repo` with the branch, unlink and open buttons, the **sync status** with the last sync time: *Up to date* / *n changed files ready to push* / *GitHub has changes made elsewhere* / *Both changed* / *Can't reach GitHub* (checked when the panel opens and on Refresh: one `GET /repos/{o}/{r}/branches/{branch}`).
  - **Changed files:** added, changed and deleted files against `files_json`, each opening a diff (the Phase 26 diff view) of the last pushed version (read from GitHub only when opened) against the draft.
  - **Commit message:** prefilled from the builder's checkpoints since the last push (“Add CSV export; fix chart colours”), editable.
  - **Push changes to GitHub:** blobs for changed files (`POST /git/blobs`, base64), a tree on the last pushed tree with deletions as `sha: null` (`POST /git/trees`), a commit (`POST /git/commits`, parent = `head_sha`), then `PATCH /git/refs/heads/{branch}` (`force: false`). A 422 “not a fast forward” → refresh status and show *GitHub has changes made elsewhere*. Progress while it runs; afterwards the commit's short hash links to GitHub.
  - **Pull from GitHub** (when GitHub is ahead): reads the branch's tree (`GET /git/trees/{sha}?recursive=1`) and the changed blobs, checks them like an import (manifest valid, same app id, `valid_app_path`, `MAX_APP_FILES`, `MAX_APP_FILE_BYTES`, `MAX_APP_BYTES`; other files listed as skipped, e.g. `.github/`), writes them into the draft as a checkpoint “Pulled from GitHub (abc1234)”, so **Restore** undoes it. *Both changed*: Pull is offered first (the draft's state is checkpointed before), or **Push mine on top** (a commit whose parent is GitHub's latest, with the draft's files; GitHub's changes stay in the history).
- **What goes into the repository:** the app's files exactly as they are in the builder, plus a `README.md` Oxide writes from the manifest (name, description, icon, category, capabilities, “Import into Oxide: Utility Apps → Import from GitHub, or download the repository as a zip and rename it `.oxideapp`”) **only when the app has no `README.md` of its own**; once the user edits the README on GitHub and pulls, it is the app's file. Settings, grants, storage and keys are never in the folder (Phase 20), so they are never pushed. Before pushing, a check for things that look like keys or tokens in the files (the `redact` prefixes) stops with the file and line, with **Push anyway**.
- **Import from GitHub** (Utility Apps → **Import** menu, next to Import from file): `owner/repo` (optionally `@branch` or a GitHub address); public repositories need no sign-in, private ones use the signed-in account. Read through the API's zipball (`GET /repos/{o}/{r}/zipball/{ref}`), then the existing `preview_import` → `install_import` (the preview shows manifest and capabilities first). The installed app is linked to the repository, so later **Pull** brings updates.
- **The app page** (outside the builder): the ⋯ menu gets **GitHub…** (the same panel, pushing the saved app) for own apps; built-in apps say to clone first.
- **Commands** (`src-tauri/src/commands/github.rs`): `github_accounts`, `github_sign_in_start` / `github_sign_in_poll` (or one command with progress events), `github_sign_in_token`, `github_sign_out`, `github_owners`, `github_repos`, `github_branches`, `github_link_new`, `github_link_existing`, `github_unlink`, `github_status`, `github_file_diff`, `github_push`, `github_pull`, `github_import`; `#[specta::specta]`, `collect_commands!`, `allow-*` in `capabilities/default.json`, bindings regenerated. Only the main window gets them; the app frame and the builder's Preview never see GitHub (no SDK capability).
- **Data:** Settings → Data → Export all includes `app_github` (no tokens); Delete all removes it and the `github:*` keychain entries. Deleting an app removes its link.
- **Tests:**
  - Rust (`apps/github_tests.rs` against a fake GitHub server, like the fake OpenAI servers): the device flow (pending, `slow_down`, success, denied, expired), a token sign-in, blob hashes (`"hello\n"` → `ce013625030ba8dba906f756967f9e9ca394464a`), status for each state, creating a repository and the first push replacing the auto-init README, a push sending only changed blobs and deletions, nothing to push, a 422 non-fast-forward, push on top, pull into the draft as a checkpoint (and skipped/oversized files, a different app id refused), the README only when the app has none, the key check, import from a public and a private repository, unlink, 401/403 messages, every command future `Send` (Phase 28b's lesson).
  - Vitest (`src/features/builder/GitHub.test.tsx`, fake backend `fakeGitHub.ts`): sign-in with the code, create and link, the status states and the dot on the button, changed files and their diff, the commit message from checkpoints, push and its link, pull and Restore, Both changed, the key warning, Import from GitHub, Settings → GitHub sign out.

**Exit:** on Windows:
1. Settings → GitHub → **Sign in** shows a code, the browser sign-in works, and the account shows with its avatar.
2. In the builder, on a clone of a built-in app: **GitHub** → **Create a new repository** (private) → **Push changes to GitHub** → the repository on github.com holds the app's files and Oxide's README.
3. Ask the builder for a change → the panel shows the changed files with their diffs and a prefilled message → push → the commit is on GitHub with only those files changed.
4. Edit the README on github.com → Refresh shows *GitHub has changes made elsewhere* → **Pull** → the draft has the new README as a checkpoint, and Restore undoes it.
5. Change the app in Oxide and the README on GitHub again → *Both changed* → **Push mine on top** works without losing GitHub's commit from the history.
6. Utility Apps → **Import from GitHub** with that repository installs the app (after the preview), linked to it.
7. **Unlink** leaves the repository on GitHub; **Sign out** removes the token (Windows Credential Manager no longer has `github:<login>`).

---

### Phase 30 — Messages while the AI is working
Requested by the user on 2026-12-06, after comparing with the Claude desktop app: while a reply is running (the model writing, a tool running, Chrome browsing), the user can send another message, for example something important they forgot to say, and the AI reads it as soon as it can, then carries on with it in mind. Clean-room: only the idea and the visible behaviour are taken; wording and look are Oxide's own.

**Today:** while a reply runs, the composer's Send button is **Stop** and Enter does nothing (`Composer.tsx` returns early when `streaming`). A reply is one assistant message whose text, tool calls and tool results are blocks inside it; `ChatService`'s loop (`chat.rs`, the `loop` after `fit_context`) runs a model step, then the tools (`run_calls`), then the next step. The loop already adds text for the model between steps (`ctx.nudge`, appended to the user turn that holds the tool results).

**Decided with the user (2026-12-06):**
- **When it is read: after the current step.** A tool that is running finishes; then, before the next model request, the note goes in. Nothing is cut off mid-sentence or mid-tool.
- **When there is no next step** (the model is writing its final answer, or the reply ends some other way): the reply finishes normally, then the note is **sent as the next message automatically**, starting a new reply.
- **In the transcript:** the note shows at once as a **waiting** bubble with **Edit** and **Remove** until the AI reads it; then it becomes a normal user message at the point where it was read (between the steps), marked “sent while Oxide was working”.
- **Where:** ordinary chats, chats in Projects, the **app builder's chat**, and **scheduled task runs** (open the run's chat and add a note). Not quick entry or Utility Apps' `ai.agent` runs (no chat to type in).
- **One note at a time:** sending again while a note waits adds the new text to it (a blank line between); the waiting bubble shows the combined note.

**Tasks:**
- **Core** (`oxide-core`): `ContentBlock::UserNote { text, attachments, sent_at }` (serde-tagged like the other blocks; older replies have none) for a note read inside a reply. `PendingNote { conversation_id, text, attachments, queued_at, revision }` for the waiting one. `ChatStreamEvent` gets `noteQueued` / `noteUpdated` / `noteRemoved` / `noteRead { block_index }` / `noteSentAfter { message_id }`.
- **Agent** (`chat.rs`, `context.rs`):
  - `ChatService` keeps the waiting note per running chat (`pending_notes`, behind a lock, never held across `.await`): `queue_note(cid, text, attachments)` (refused when the chat has no running reply: the frontend then just sends), `edit_note`, `remove_note`, `pending_note(cid)`.
  - In the loop, **after `run_calls` and before the next request**, a waiting note is taken: a `UserNote` block is pushed into the reply (so it is saved with the reply and shown where it was read), and the next request sees it as text in the user turn that holds the tool results (`split_turns` maps `UserNote` to the user role; `push_turn` already keeps tool results first). The text the model sees: “[The user added this while you were working:] …”. The system prompt gets one sentence: the user may add notes while you work; take a note into account from the moment you read it, and say briefly how it changes what you're doing.
  - Also taken after a provider's own `PauseTurn` step, and before the step after a tool approval answered with Deny (the approval card's wait counts as a step boundary once it is answered).
  - **No next step:** when the reply ends (`EndTurn`, `MaxTokens`, `StepLimit`, `Refusal`, a repeat cut-off), a waiting note is sent with `send()` as the reply's child right after the reply is saved, with the reply's model and options; `noteSentAfter` tells the window. **Stop** or an error: the note is not sent; it goes back to the composer (`noteRemoved { returned: true }` with its text and attachments), so nothing typed is lost.
  - Older saved replies and branches are unaffected; editing or regenerating a reply that holds a `UserNote` keeps the note as part of that reply's history (regenerate starts from the user message before the reply, without the note, like Claude desktop).
  - Compaction and context clearing (Phase 13b) keep `UserNote` blocks (they are the user's words); `messages_tokens` counts them.
  - Builder chats: the checkpoint after the reply keeps the label from the request that started it; the builder prompt's tool rules are unchanged. Scheduled runs: a note works the same in the run's chat; the run's result and notification are unchanged.
- **OpenAI-compatible and Anthropic requests** (`oxide-llm`): a user turn with tool results and text becomes `tool` messages followed by a `user` message (OpenAI-compatible), or one user message with the `tool_result` blocks first and the text after (Anthropic). Tests for both, including attachments (images) in a note.
- **Commands** (`src-tauri/src/commands/chats.rs`): `queue_chat_note(conversationId, text, attachments)`, `edit_chat_note(conversationId, text)`, `remove_chat_note(conversationId)`, `pending_chat_note(conversationId)`; `allow-*` in `capabilities/default.json`; bindings regenerated.
- **UI:**
  - **Composer** while a reply runs: the box stays usable, with the placeholder “Add something while Oxide works…”. **Enter** queues the note; the Stop button stays, and a small **Send** (arrow) appears beside it when there is text. Attachments work as usual. With a note already waiting, Enter adds to it.
  - **Waiting bubble** at the end of the transcript: the note with “Waiting — Oxide reads it after the current step”, **Edit** (inline, saves with Enter) and **Remove** (puts the text back in the composer).
  - **Read:** the bubble moves into the reply at the point the model read it, shown like a user bubble (inside the reply, between its tool lines) with a small “sent while working” label; the Phase 24 tool history groups stay around it.
  - **Sent after:** when the reply ended first, the bubble becomes the next ordinary message and the new reply starts streaming under it.
  - **Stop:** the waiting note returns to the composer, with a toast: “Your note wasn't sent — it's back in the message box.”
  - Builder chat and Projects use the same composer, so they get it too; a scheduled run's chat as well.
- **Data:** `UserNote` blocks are part of messages, so Export all, HTML export (Phase 18) and search include them (search indexes their text).
- **Tests:**
  - Rust (`chat.rs` tests with the fake provider): a note queued during a tool call reaches the next request after the tool results and is saved as a `UserNote` in the reply; a note during the final answer is sent afterwards as the next message with its own reply; Stop returns it; edit and remove before it is read; two sends make one note; a note during an approval wait; the step limit; a builder chat and an unattended (scheduled) chat; context building (`split_turns`, compaction keeps it); every new future `Send`. `oxide-llm`: the request shapes for Anthropic and OpenAI-compatible.
  - Vitest (`src/features/chat/Notes.test.tsx`, fake backend gets a reply that waits at a step boundary): typing while streaming shows the waiting bubble, Edit and Remove, the bubble moving into the reply when read, the “sent after” path, Stop returning the text to the composer, the builder chat.

**Exit:** on Windows:
1. Ask a model something that takes several tool steps (e.g. “research the best budget 4K monitors with web search”); while it works, send “only consider monitors under 300 euros” → the note shows as waiting with Edit/Remove → after the current step it appears inside the reply, and the model's next step and the answer respect it.
2. Edit a waiting note before it's read → the model reads the edited text. Remove another → nothing is sent and the text is back in the composer.
3. Send a note while the model is writing its final answer (no more tools) → the answer finishes, then the note goes out as the next message and gets its own reply.
4. Press Stop with a note waiting → the note is back in the composer, not sent.
5. In the app builder, while it edits files, send “use blue for the chart” → it reads it after the current step and the app follows it.
6. Open a running scheduled task's chat and add a note → it is read the same way.
7. Works with a local model (LM Studio/Strata, OpenAI-compatible) and with Claude (Anthropic).

*Done 2026-12-07* (see PROGRESS.md; `5794e66`, every manual check passed). Deviations: `noteRead` carries the block (the window appends it), `noteRemoved` says why (removed / stopped / failed) and every removal gives the text back, `noteSentAfter` carries the message, `queue_chat_note` answers `None` when no reply runs (the window then sends normally); replies without tools have no step boundary, so their notes always go out as the next message; a full context or an error gives the note back instead of sending it on.

---

### Phase 31 — Bug reports and feature requests (to GitHub Issues)
Requested by the user on 2026-12-07: anyone who installs Oxide can report a bug or ask for a feature from inside the app, and it lands as an issue on the public repository `sitefactorydk-collab/oxide`. AI helps write the report, a chat can file one, and duplicates are found before a new issue is made. Clean-room: the idea is common to many desktop apps; wording and look are Oxide's own.

**Today:** nothing in Oxide sends feedback. The pieces exist: GitHub accounts and a REST client from Phase 29 (`oxide-agent/src/apps/github.rs`, `GitHub`, device flow, `github:<login>` tokens in the keychain, `X-GitHub-Api-Version` header, errors in plain words), the redacted log (`oxide_core::redact`, `<logs>/oxide.log`), the app version and OS (Settings → About / the updater), approval cards for tools (Phase 6) and Auto's routing (Phase 23), the profile menu's **Help** entry (Phase 1).

**Decided with the user (2026-12-07):**
- **Where reports go: GitHub Issues** on `sitefactorydk-collab/oxide` (compiled in like `GITHUB_CLIENT_ID`; a build-time override `OXIDE_ISSUES_REPO` for forks).
- **Who sends them: anyone who installs Oxide**, so the wording must be plain, it must say clearly that the issue is **public**, and it must work for people who have never used GitHub from Oxide.
- **Attached automatically, each shown and untickable before sending:** **version and system info** (Oxide version, OS and version, architecture, the provider kind and model of the chat if any; never keys, URLs with tokens or the user's name) and **recent log lines** (the tail of `oxide.log`, already redacted). No screenshots and no chat content are attached automatically.
- **AI help:** (1) **draft the report** from a rough description into a title and body (for bugs: what happened, steps to reproduce, expected vs actual; for requests: the problem, the wished-for behaviour, why), editable before sending; (2) **report from a chat**: a built-in tool so “report this as a bug” works in any chat, which **always asks** (an approval card showing the whole issue, no Allow always, in Manual and Auto alike); (3) **find duplicates**: search the repository's existing issues and suggest commenting on / 👍-ing one instead of filing a new one.
- **A GitHub account is required** (confirmed by the user, 2026-12-07): GitHub only lets an account create issues, and Oxide has no server of its own, so there is no anonymous sending. **Signed in** (an account from Settings → GitHub, Phase 29) → Oxide creates the issue through the API as that user. **Not signed in** → the dialog says a GitHub account is needed and offers **Sign in to GitHub** (the existing device flow, right in the dialog; the draft is kept) or, as a fallback, **Open on GitHub**: the browser opens `github.com/<repo>/issues/new` with title, body and label pre-filled (query parameters; the body is cut to fit a safe URL length, with a note that the log lines didn't fit and can be copied with **Copy details**).

**Tasks:**
- **Check the API first** (record the version in PROGRESS.md): issues (`POST /repos/{o}/{r}/issues` with `title`, `body`, `labels`; labels a non-collaborator can't set are dropped by GitHub, so the body also states the kind), search (`GET /search/issues?q=repo:{o}/{r} is:issue …`, its rate limits signed in and anonymous), reactions (`POST /repos/{o}/{r}/issues/{n}/reactions` `+1`), comments (`POST …/issues/{n}/comments`), the `issues/new?title=&body=&labels=` URL, and which token scope creating issues on a public repo needs (Phase 29 asks for `repo read:org`; `public_repo` would be enough for an account signed in only to report: decide whether the sign-in from the report dialog asks for less).
- **Core** (`oxide-core` `report.rs`): `ReportKind` (bug, feature), `ReportDraft { kind, title, body, include_system, include_logs }`, `ReportContext { version, os, arch, provider_kind, model, log_tail }` (built by the backend, shown to the user as is), `ReportDuplicate { number, title, url, state, comments, reactions, similarity_note }`, `SentReport { number, url, kind, title, created_at, account }`, `ReportStatus { state, comments, updated_at }`; `issue_body(draft, ctx)` (Markdown: the text, then collapsible `<details>` sections “System” and “Recent log” in code fences, a footer “Sent from Oxide vX”), `issue_url(repo, draft, ctx, max_len)` (the browser fallback, cut safely at a character boundary), `scrub(text)` (on top of `redact`: the user's home folder and Windows user name become `~`, e-mail addresses masked).
- **Backend** (`oxide-agent` `reports.rs`, reusing Phase 29's `GitHub` client):
  - `context()`: version, OS, arch, the current chat's provider kind and model (optional), the last ~200 lines / 20 KB of `oxide.log`, scrubbed.
  - `draft(kind, description, chat_id?)`: one request to a chat model (the chat's own when filed from a chat, else the default model) with Oxide's own short instructions; returns title + body as structured output (`ai.json`'s approach: structured output, one retry, plain text fallback). It never invents details the user didn't give and marks unknowns (“Steps to reproduce: not given”).
  - `duplicates(kind, title, body)`: GitHub search for open and recently closed issues with key words from the title (anonymous when no account is signed in; rate limits in plain words), then the model ranks the top ~10 and says which ones look like the same thing (or none). At most three suggestions.
  - `send(draft, account?)`: creates the issue (labels `bug` / `enhancement` plus `from-oxide`); saves it to `sent_reports` (store migration `0017_reports.sql`: number, url, kind, title, account, created_at). `upvote(number)` adds 👍; `comment(number, text)` adds the user's text to an existing issue instead of a new one.
  - `sent()` and `status(number)` (state, comment count, last update) for **My reports**.
  - Errors in plain words (signed out, rate limited, network, issues turned off on the repo).
- **Chat tool `report_issue`** (built-in, offered in every chat unless switched off in the composer's + menu or Plugins): input `{ kind, title, body, include_system, include_logs }`; the model fills in title and body from the conversation and the user's words. **Always asks**: the approval card shows the full issue as it will appear (rendered Markdown, the attached sections), the repository, that it's public, the account, with **Send** / **Edit…** (opens the report dialog pre-filled) / **Don't send**; no Allow always; Auto routes it to *always ask*. Before the card, the tool runs `duplicates` and the card lists them (“Looks like #123 …: add a 👍 / comment there instead”). Result to the model: the issue's number and link, or that the user didn't send it. System prompt line: offer to file a report only when the user asks or clearly hit a bug in Oxide; never file on its own.
- **Commands** (`src-tauri/src/commands/reports.rs`): `report_context`, `report_draft`, `report_duplicates`, `report_send`, `report_upvote`, `report_comment`, `report_list`, `report_status`, `report_open_url` (the browser fallback through the opener plugin); `allow-*` in `capabilities/default.json`; bindings regenerated.
- **UI** (`src/features/reports/`):
  - **Entry points:** profile menu → **Help** → **Report a bug…** / **Request a feature…**; Settings → About: the same two buttons and **My reports**; the command palette; an error toast's “Report this” link (pre-fills the error text) where an unexpected error is shown.
  - **Report dialog** (one dialog, kind switch at the top): “What happened?” / “What would you like?” text box → **Write it up with AI** (shows the drafted title and body in editable fields; **Undo** back to the user's text) → duplicates (“These look similar”: title, state, comments, 👍 count, **Add my 👍**, **Add a comment instead**, **None of these**) → **What's included**: “Version and system info” and “Recent log lines” checkboxes, each with **View** (shows exactly what will be sent) → the public notice (“This creates a public issue on github.com/sitefactorydk-collab/oxide under your GitHub account. Don't include private information.”) → **Send as @login** (account picker when several) or, not signed in, **Sign in to GitHub** / **Open on GitHub** / **Copy details**. Sent: the issue's number with **Open on GitHub**.
  - **My reports**: the issues sent from this Oxide, with kind, title, state (open / closed), comments and last update, **Refresh** and **Open**.
  - i18n `report.*` (en, da).
- **Repository side** (in the repo, for people who report on github.com directly): `.github/ISSUE_TEMPLATE/bug_report.yml`, `feature_request.yml` and `config.yml` (Oxide's own wording), labels `bug`, `enhancement`, `from-oxide` documented in `docs/RELEASING.md` (created once by the maintainer). README: a “Report a bug or request a feature” section.
- **Privacy:** nothing is sent without the user clicking Send (dialog) or approving the card (tool); the exact text is always visible first; logs pass `redact` and `scrub`; no chat content, files or screenshots are attached; drafting with AI sends the description (and, from a chat, the conversation) only to the user's own chosen model, like any chat message. `docs/SECURITY.md` gets a paragraph.
- **Tests:** Rust (`issue_body` and the `<details>` sections, `issue_url` length cut, `scrub` (home folder, user name, e-mails, keys), `context` without keys, `send` / duplicates / upvote / comment / status against a fake GitHub (signed in and anonymous search, rate limit, issues disabled, 401), the store table, `report_issue` always asking in Manual and Auto and the card's content, a denied report sending nothing, the draft's structured output and its fallback, every command future `Send`); Vitest (`src/features/reports/Reports.test.tsx`: both entry points, AI draft and Undo, duplicates with 👍 and comment, unticking each attachment changes the preview, View shows the exact text, signed in → sent with the link, not signed in → Open on GitHub builds the URL, My reports with Refresh, the chat tool's card and Edit…, Danish keys).

**Exit:** on Windows:
1. Help → **Report a bug…**: type a rough description → **Write it up with AI** gives a clear title and steps → the attachments can be viewed and unticked → **Send as @you** creates a public issue on `sitefactorydk-collab/oxide` with the `bug` label, the System and Recent log sections, and no secrets or user name in it.
2. **Request a feature…** whose idea already has an issue → Oxide shows it as similar → **Add my 👍** reacts to it instead of filing a new one.
3. Signed out of GitHub → **Open on GitHub** opens the browser on a pre-filled new-issue page.
4. In a chat, after a tool error: “report this as a bug” → the approval card shows the full issue and any duplicates → **Send** files it and the chat gets the link; **Don't send** files nothing; the same in Auto.
5. Settings → About → **My reports** lists both issues with their state; closing one on github.com → **Refresh** shows it closed.
6. Works with Claude and with a local model (LM Studio/Strata) for the AI parts.

*Done 2026-12-07* (see PROGRESS.md; `2a72c08`, `3372c76`, every manual check passed). Deviations: the user name becomes `[user]` (common names like `info` only lose their home folder); extra commands `report_preview`, `report_target`, `report_sign_in_start`, `report_card_options`, `report_card_outcome`; the dialog's write-up sends only the description; `report_issue` is switched per chat and per scheduled task, not on the Plugins page; Edit… on a card answers it with Don't send and opens the dialog.

### Phase 32 — Settings, reorganised: fewer entries, groups and search
Requested by the user on 2026-12-07, after comparing Oxide's Settings with the Claude desktop app's (screenshots of both): Oxide's left list has 24 flat entries, three of which (Connectors, Extensions, Skills) only say "moved to Plugins", and nothing is grouped or searchable. Claude's list is short because related settings share a page and the list is split into a few groups. Clean-room: only the idea (few entries, groups, search) is taken; layout, wording and icons are Oxide's own. **Decided with the user (2026-12-07):** the grouping below; Voice goes under Models (dictation picks a speech-to-text endpoint and model, like the other model settings); the look of the pages (rows) is a separate phase, 32b.

**Today:** `src/features/settings/sections.ts` (`SETTINGS_SECTIONS`: id, label, icon, blurb), `SettingsDialog.tsx` (`SectionBody` switch, one component per section, `Field`), `useOpenSettings.ts` (`/settings/<id>`, `MOVED_TO_PLUGINS`), i18n labels (`settings.*`). `openSettings("<id>")` is called from about a dozen places, and 21 test files open `/settings/<id>` directly.

**The new list (13 entries, four groups, separated by thin dividers; group names not shown, like a menu):**

| Group | Entry (id) | Holds (existing section components, in this order) |
|---|---|---|
| You | **General** (`general`) | Your name; **Language** (moved from Appearance) |
| | **Appearance** (`appearance`) | Theme, chat font, show tool steps |
| | **Accounts** (`accounts`) | GitHub (`GitHubSection`) |
| AI | **Models** (`models`) | Providers, Models, Media generation, Voice |
| | **Capabilities** (`capabilities`) | Web search, Browser, Chrome, Computer use, Sandbox |
| | **Permissions** (`permissions`) | As today |
| | **Memory** (`memory`) | As today |
| | **Plugins ↗** | Opens `/plugins` (closes Settings); replaces Connectors, Extensions, Skills |
| App | **Desktop app** (`desktop`) | Tray, quick entry and its shortcut, start at login, notifications |
| | **Usage** (`usage`) | As today |
| | **Data & privacy** (`data`) | Data (where things live, export, delete all) plus a short **What leaves this computer** note: chats go to the providers you chose; Auto's safety check and AI write-ups go to your chosen model; reports and GitHub pushes go to GitHub only when you send them; nothing else |
| Bottom | **Developer** (`developer`) | Developer (MCP config, server logs) and Advanced (managed Python: repair, reset) |
| | **About** (`about`) | Version, updates, report buttons, My reports |

**Tasks:**
- **Sections with parts:** `sections.ts` becomes pages with **parts**: `{ id, label, icon, blurb, group, parts: [{ id, label, keywords }] }` (a part = one of today's section components, e.g. `models/voice`, `capabilities/chrome`). A page shows its parts one after the other, each under its own heading (`<h3 id="part-…">`); a page with more than two parts gets a small **jump row** under the title (the parts' names as links that scroll to them). Every part keeps its component as it is (no behaviour changes in this phase).
- **Old ids keep working:** a map of the 24 old ids → page + part (`providers` → `models#providers`, `generation` → `models#generation`, `voice` → `models#voice`, `web-search`/`browser`/`chrome`/`computer`/`sandbox` → `capabilities#…`, `github` → `accounts#github`, `advanced` → `developer#python`, `connectors`/`extensions`/`skills` → `/plugins?kind=…` as today). `openSettings(id)` and the route `/settings/<id>` accept old ids and part ids (`/settings/capabilities/chrome`), open the page and scroll the part into view (and briefly highlight its heading). So every existing caller and the 21 test files keep working without changes; new code uses the new ids.
- **The left list:** the 13 entries in four groups with thin dividers; **Plugins** shows a small ↗ and navigates to `/plugins`. The language picker moves from Appearance to General.
- **Search** at the top of the list (Ctrl/Cmd+F while Settings is open focuses it): matches page labels, part labels, each part's `keywords` (e.g. Chrome: "extension, pairing, tabs, overlays"; Desktop app: "tray, shortcut, hotkey, quick entry, start at login, autostart, notifications"; Models: "API key, endpoint, LM Studio, Strata, OpenAI, Anthropic, thinking, compaction, dictation, speech"), in English and the interface language. Results replace the list while typing (page › part, Enter or click opens it scrolled to the part; Esc clears); "No settings match" otherwise.
- **Data & privacy:** the **What leaves this computer** note (plain words, links to Permissions, Models and About).
- **Developer:** Advanced's managed Python part moves here, under its own heading.
- **i18n:** new labels and keywords in `en.ts` and `da.ts` (`settings.group.*` aren't shown; `settings.page.*`, `settings.part.*`, `settings.keywords.*`), Danish search words too ("genvej", "bakke", "nøgle", …).
- **README / docs:** mentions of "Settings → X" in the README, `docs/*.md` and in-app texts (e.g. "Settings → Chrome", "Settings → Media generation", "Settings → Skills") updated to the new places ("Settings → Capabilities → Chrome").
- **Tests (Vitest):** the list has 13 entries in four groups; every old id opens the right page and part (one table-driven test over the 24 old ids); `/settings/capabilities/chrome` scrolls to Chrome; search finds a part by label, by keyword and in Danish, Enter opens it, Esc clears, no match; Plugins ↗ goes to `/plugins`; language is under General; Developer holds the Python part; existing settings tests pass unchanged (they use old ids).

**Exit:** on Windows, Settings shows 13 entries in four groups; every setting from before is still there (check each old page's contents on its new page); searching "chrome", "shortcut", "dictation" and "genvej" (Danish) finds the right part and opens it scrolled into view; links elsewhere in the app (e.g. a chat's "Open Chrome settings", the composer's voice button, Plugins' built-in rows) land on the right part; Plugins ↗ opens the Plugins page.

### Phase 32b — Settings pages as rows
**Goal:** the pages look calm and consistent, with Oxide's own styling: each setting is a **row** — its name and one line of explanation on the left, the control (switch, select, segmented buttons, short input) on the right — separated by thin lines, grouped under small section headings. Longer things (lists of providers, models, servers, memory items, the usage chart, logs) stay as blocks under their heading, in the same width and spacing.

**Tasks:**
- **Shared pieces** (`src/features/settings/ui.tsx`): `SettingsPage` (title + blurb + jump row), `SettingsGroup` (heading + rows with dividers), `SettingRow` (label, description, control, optional "more" below for an expanding detail), `SettingBlock` (a full-width block in a group), and the controls they use (Switch, Select, Segmented, small input) built on the existing tokens and Radix; no hard-coded colours.
- **Convert every part** of the 13 pages to these pieces, page by page, without changing what any setting does (each part's behaviour tests keep passing; only labels/roles that tests rely on are kept stable or updated with them).
- **Consistency pass:** one width for the content column, one heading size, one spacing scale, the same wording pattern for descriptions (one short sentence), danger actions (Delete all, Reset Python) in a separate **Danger zone** group at the bottom of their page.
- **Theme** in Appearance as three icon buttons (system, light, dark) in a row; chat font and tool steps as selects.
- **Screenshots** of every page in light and dark go into `docs/ui-parity/settings/` for the record.
- **Tests (Vitest):** the row pieces (label/description/control wiring, accessible names), a smoke test that renders every page in both themes without errors, and the existing settings tests.

**Exit:** on Windows, every Settings page uses the row layout in light and dark, nothing that worked before is lost, the danger actions sit at the bottom of their pages, and the user is happy with how it looks next to the Claude desktop app.

*Done 2026-12-07* (see PROGRESS.md; `ef1d4c7`, screenshots `7ba9c38`, every manual check passed by the user). Deviations: General and Appearance show their parts as rows of one group (no part headings; the rows keep the parts' anchors); Language stays segmented buttons; long descriptions keep the rest of their text behind **More**; the screenshots come from `scripts\win\settings-shots.cmd` (deep links + a window capture), since computer use gives blank screenshots on this PC.

### Phase 33 — Linked folders in Projects
**Goal:** like the Claude desktop app's **Link local folder** in a project's context, a project can have folders on this computer. Every chat in the project, old and new, works in them with the file tools (and the shell, when it's on) without sharing them chat by chat. Linking or unlinking applies to all of the project's chats at once. Nothing is copied or indexed: models read the live files (the user's choices, 2026-12-08: live in every chat; file tools only, not knowledge).

**Tasks:**
- **Store:** migration `0018_project_folders.sql` (`project_folders`: `project_id` → `projects` ON DELETE CASCADE, `path`, `name`, `added_at`, primary key `(project_id, path)`); `Store::project_folders`, `add_project_folder` (the project must exist; at most `MAX_PROJECT_FOLDERS` = 20; linking again changes nothing), `remove_project_folder`.
- **One merge point:** `Store::chat_workspace` returns the chat's project's folders first (`ChatFolder.from_project = true`), then the chat's own (a path in both is listed once, as the project's). So the file tools, the shell, permissions, the system prompt's folder list, `open_chat_folder` and scheduled tasks in a project all get them with no other change. A chat moved into or out of a project gains or loses them at once; deleting the project drops them; the chat's own folders still count against `MAX_CHAT_FOLDERS` on their own.
- **Core:** `ChatFolder.from_project: bool` (`#[serde(default)]`), `MAX_PROJECT_FOLDERS`.
- **Commands:** `project_folders`, `add_project_folder` (resolved and confirmed like a chat's folder; the native confirm says "give the chats in a project access to this folder"), `remove_project_folder`, `open_project_folder`; registered, `allow-…` in `default.json`, bindings regenerated.
- **Project page:** a **Folders** card under Knowledge: **Link a folder** (the system picker), each folder with its path, Open and Unlink, and one line saying every chat in the project can use them and Oxide asks before changing anything (in Manual mode). The new-chat composer on the project page shows the project's folders as chips.
- **In a chat:** the composer's chips and the session panel's Folders list show project folders with a link icon and "From the project", and no remove button (unlink them on the project page, which the tooltip says). Project folder changes and moving a chat between projects refresh the chats' folder lists.
- **Tests:** store (linking, limit, a chat sees them first and only once, moving a chat in and out, deleting the project), Vitest (link and unlink on the project page, the new-chat chips, a project chat's chips and session panel with no remove button, the cache refreshed after unlinking).

**Exit:** on Windows, link a folder to a project; a new chat and an older chat in the project both list it (chips and session panel, marked as from the project) and a model can list and read its files; unlink it on the project page and both chats lose it; move a chat out of the project and it loses the folder; a chat's own folders keep working beside the project's.

### Phase 34 — Agent robustness from the Joomla test
**Goal:** fix what the user's first real agentic test showed (2026-12-08: setting up a Joomla 6 Docker environment in a project folder with Strata `swift-iq2_xs`). The model did the work well, but (1) its first reply ended with "Let me check the entrypoint, then write the files." and 5 of its 6 task-list steps open, (2) it acknowledged the user's note "you don't need to log in" and went on checking "one quick step" more, until a second note, (3) Windows PowerShell 5.1 reported successful `docker` commands as failed (exit 1, `NativeCommandError` records) because Docker writes progress to stderr, and (4) the log couldn't say why a request ended (its last thinking stopped mid-word with a normal end of turn).

**Tasks:**
- **Notes outrank the plan:** `NOTE_PREFIX` says the note is from the user and overrides the plan; the system prompt's notes paragraph says a note is the user's direct instruction, takes precedence over the model's own plan, and "stop / skip / don't" means stop that line of work at once (no "one last check", no other route to the same thing).
- **Real exit codes in PowerShell:** the script ends with a status line (`$?` after the command and `$LASTEXITCODE`), removed from the output. `$?` false with only native stderr records and a native exit code of 0 is a success, and those records become the program's plain lines again (`docker : text` + `At line…` + `+ …` → `text`; `System.Management.Automation.RemoteException` lines dropped). A failing program keeps its own exit code; cmdlet errors still count as before; a command that calls `exit` (no status line) is judged by PowerShell's code as before.
- **One nudge to go on:** when a step ends the turn while the chat's task list still has steps that aren't done, the reply's last words aren't a question, no note is waiting and steps are left, Oxide adds one note from Oxide (the open steps, up to 8, with their states) and lets the model go on; once per reply.
- **Why each request ended:** `dev.log` gets one info line per model request in a chat (`model request ended`: how it ended, seconds, output tokens, max tokens, text/thinking characters, tool calls, `ends_mid_sentence`), counts only; the OpenAI-compatible client logs an unknown `finish_reason` at info (others at debug).
- **Tests:** notes in the system prompt; the status line, the outcome rules with Windows PowerShell 5.1's real output, `RemoteException` lines; a Windows test with a native program's redirected stderr (exit 0 and exit 3) and a failed cmdlet before a native success; the nudge (once, open steps named, not after a question, a finished list or no list); the step summary and labels.

**Exit:** on Windows, in a chat with a shared folder and shell commands on: `docker compose version 2>&1 | Select-Object -Last 3` shows as succeeded with plain output; `cmd /c exit 3` fails with exit code 3; a local model that ends a reply with open task-list steps carries on once by itself; a note "stop doing X" stops X at once; `dev.log` has a `model request ended` line for each step.

### Phase 35 — Tool Checks: allow tools per chat, per project, everywhere
**Goal:** a **Tool Checks** section in the chat details panel lists the tools the chat has used. A gear on each tool, and on each connector, decides whether it may run without asking: in this chat, in this project, or everywhere. The same gear turns it off again. Requested on 2026-12-09 after the Joomla/SP Page Builder test: in Auto, every connector call that changed something went through the safety check. "Allow always for this chat" was only on approval cards, one tool at a time, and Auto showed no cards for checked calls. The checks also ran on the chat's own Strata model, which threw away its prompt cache and made about 40 steps re-read the whole chat (5–6 minutes each).

**Rules:**
- **What a grant does:** an allowed tool runs without an approval card in Manual and without the safety check in Auto. This is the same as today's chat grant, which becomes the "this chat · this tool" case.
- **Units:** a single tool (`server/tool` or `builtin/<name>`, today's `ToolEntry::grant_key`), or a whole connector (`server/*`). Built-in tools have no connector unit. Browser and Chrome tools count as built-ins.
- **Levels:** this chat, this project (only when the chat is in a project), everywhere.
- **States per unit and level:** Allowed, Ask (an explicit "no" that overrides broader grants), or not set.
- **Which wins:** the narrowest level that is set wins: chat, then project, then everywhere. Within one level, a tool's own setting beats its connector's setting. Nothing set anywhere means today's behaviour: the Auto route or the Manual card.
- **Hard stops are unchanged and can't be granted:** `run_python`, `run_command` (still checked; today's per-command chat grant for the shell stays as it is), permanent deletes, computer use (keeps its own consent), saving a skill, filing a report, and file changes outside the shared folders. The **Always ask** list in Settings → Permissions still beats every grant.
- **Timing:** a change applies from the next tool call, including in a reply that is still running, because the grants are read per call and not once per reply.

**Tasks:**
- **`oxide-core`:**
  - A `ToolGrant` type: unit (tool or connector), level, state.
  - The resolver `grant_for(tool_key, server, chat, project, global) -> Option<GrantState>`, following the rules above. No I/O.
- **`oxide-store`:**
  - Store states, not just grants. Migrate `chat_tool_grants` to hold a state (Allowed or Ask), so existing rows become Allowed.
  - Add `project_tool_grants`, which cascades when its project is deleted.
  - The "everywhere" level lives in a table too (`tool_grants`), not in the settings JSON.
  - Set, clear and list functions per level.
- **`oxide-agent`:**
  - `auto_route` and `needs_approval` use the resolver. A tool that resolves to Ask on a narrower level is checked or asked as if nothing were set; it is not forced to ask.
  - Grants are read per call from the store, behind a small cache that is dropped on every change.
  - The existing "Allow always" buttons on approval cards write the chat level, as they do today.
- **Commands:**
  - `tool_grant_state(conversation_id, tool_key)` returns, for the tool and for its connector, each level's state, the resolved result, and why a hard stop can't be granted.
  - `set_tool_grant(unit, level, state | null)`.
  - `list_tool_grants(level, project_id?)`.
  - Each one is registered, added to the ACL in `default.json`, and the bindings are regenerated.
- **Frontend, the Tool Checks section** (chat details panel, `SessionPanel.tsx`):
  - **It replaces the "Allowed in this chat" section.** "Used in this session" stays as it is.
  - **Every tool the chat has used is listed, grouped by connector.** Connectors come first in order of first use, then a "Built-in tools" group. Each tool row shows the tool's name, how many times it ran, and its current state in a few words: "Allowed · this project", "Allowed · all SP Page Builder tools, everywhere", "Checked", "Asks", "Always checked" or "Runs freely" (read-only tools).
  - **Gears:** a connector's header has a gear for "all tools of this connector", and each tool row has its own gear. Built-in tools have only the tool gear.
  - **Size:** the section shows the first 8 tool rows, with "View all (N)" to show the rest. A tool opened from the transcript shortcut is always shown.
  - **The gear menu:** one three-way control per level (Allowed, Ask, not set) for this chat, this project and everywhere. "This project" is hidden for chats outside a project. The menu ends with one line saying what applies now and why.
  - **Hard stops:** the gear opens only an explanation of why the tool always asks or is always checked, with no controls.
  - **Live:** the section updates while a reply runs, as new tools are used and states change.
- **Frontend, the shortcut from the transcript:**
  - Clicking a tool call's existing Auto mark ("Auto checked", "Allowed", "Asked", …) opens the chat details panel and scrolls to that tool's row in Tool Checks, with its gear menu open.
  - No new button on tool rows.
- **Lists elsewhere:**
  - Settings → Permissions gets "Allowed everywhere": tools and connectors with their state, each with a remove button.
  - Project settings get the same for the project.
  - The chat's own grants are managed in Tool Checks only.
- **Tests:**
  - **Resolver (one table test):** level order, tool vs connector, Ask overriding, nothing set.
  - **Store:** migration of existing chat grants, project cascade.
  - **`auto_route`:** project and global grants skip the check; a chat Ask restores the check; hard stops and Always ask are unaffected.
  - **A grant made mid-reply:** the next call of that tool skips the check.
  - **Vitest:**
    - Tool Checks lists used tools grouped by connector, with run counts and states, and "View all" past 8.
    - The gear menu for a connector tool, for the connector header, for a built-in tool (no connector gear) and for a hard stop (explanation only).
    - "This project" is hidden outside projects.
    - The section updates during a held reply.
    - Clicking an Auto mark opens the panel on that tool with its menu open.
    - The Settings list removes a grant.

**Exit:** on Windows, in Auto, in a project chat with SP Page Builder and the Joomla MCP:
1. Tool Checks lists the tools used so far, grouped under SP Page Builder, the Joomla MCP and built-in tools.
2. With the SP Page Builder header's gear, set "this project: Allowed". The next SP Page Builder calls show no "checking" state, and the rows say "Allowed · this project".
3. Joomla MCP calls are still checked.
4. With `sppb_delete`'s gear, set "this chat: Ask". The next `sppb_delete` is checked again.
5. In a new chat in the same project, SP Page Builder runs unchecked. In a chat outside the project it is checked.
6. Click the "Auto checked" mark on a Joomla MCP call in the transcript. The panel opens on that tool with its menu open.
7. Set `web_fetch` to "everywhere". It shows in Settings → Permissions, and removing it there takes effect at once.
8. `run_python`'s gear only explains that Python is always checked.
9. `oxide.log` shows no safety-check requests for granted calls.

*Done 2026-12-10* (see PROGRESS.md; `5ef2cb8`, every manual check passed). Added after the checks at the user's request: an **All tools** gear in the Tool Checks header (`*`, chat and project levels only; not media generation; a tool's or connector's own setting beats it). Deviations: `set_tool_grant(unit, level, toolState, conversationId?, projectId?)` (Tauri reserves `state`); an extra `tool_checks` command for the whole section; hard stops keep the chat's own card grants (Python in Manual, shell commands, apps on screen), listed with Ask again in the hard stop's explanation; the Always ask list shows as a hard stop.

### Phase 36 — Pinned sidebar, expandable projects and the Recents page
**Goal:** the sidebar, the Projects page and the chats page work like the Claude desktop app's. Pinned projects and pinned chats sit in a **Pinned** section. A pinned project expands in place to show its latest chats, with **View all**. The **Recents** section has a filter menu, and its **View all** opens a full **Recents** page with tabs, search and multi-select. Requested on 2026-12-10, after a screen recording and a walk-through of the Claude desktop app (claude.ai in the built-in browser shows the same UI). The user's answer to every design question was "exactly like Claude Desktop".

**Clean-room:** the behaviour, layout and spacing are matched from what's visible. Icons are Oxide's own (lucide), and the wording is Oxide's own where it isn't a generic word ("Pinned", "Recents", "View all", "Archive" and the like are fine).

**What was observed (2026-12-10):**
- **Sidebar order:** New, Search, Projects, Artifacts, Scheduled, Plugins, then **Pinned ⌄**, then **Recents ⌄**, then the profile.
- **Section headers:**
  - Both headers collapse with a chevron, and the collapsed state survives a reload.
  - Hovering the Pinned header shows a **⋯** with "New section" and "Collapse others".
  - Hovering the Recents header shows a **filter** icon.
- **Pinned project row:** the project icon, then the name, truncated.
  - On hover the icon becomes a **chevron** ("Toggle sessions for …"). It only expands and collapses the row and doesn't navigate. Clicking the name opens the project page **and** expands the row.
  - When expanded, the row is highlighted and its **10 most recent chats** are indented below it, each with a ⋯ on hover. A chat that is running shows a small grey dot. Then comes **View all**, which opens the project page.
  - The ⋯ menu has Unpin, Reorder, Edit details, then Archive and Delete (in red).
  - **Reorder** puts the row in a keyboard move mode: ↑/↓ move it within Pinned and the order is saved. There's no visible handle.
- **Recents in the sidebar:**
  - It shows the 3 latest chats that are **not** in a pinned project. Chats from unpinned projects still show here.
  - A file icon marks chats that have an artifact. Then comes **View all**, which opens `/chats`.
  - A chat's ⋯ menu has Mark as unread (U); then Pin (P), Rename (R), Change project ›, Remove from project (only for chats in a project), Move to section ›; then Archive (A) and Delete (Backspace, in red). The letters are keyboard shortcuts.
- **The Recents filter menu:**
  - Status › Active / Archived / All
  - Last activity › 1d / 3d / 7d / 30d / All
  - Owner › All / Yours
  - Scheduled › Shown / Grouped / Hidden
  - Group by › Date / Unread / State / None
  - Sort by › Name / Date created / Last activity
  - New section
- **Projects page:**
  - The header has the title, then a search icon (it opens an inline "Search projects…" field with ×), a sort menu (Last updated ✓ / Date created / Alphabetical / Group by type) and **New project**.
  - Cards are in two columns, each with a project icon, the name, and the last update time.
  - **Pinned cards show a filled pin button all the time. Other cards show an outline pin on hover.** The pin toggles pinning.
  - Hovering a card also shows a ⋯ menu: Open in new tab, Copy link; Pin or Unpin, Edit details; Archive, Delete.
- **Project page:**
  - The title bar has the breadcrumb "Projects / Name", then a ⋯ menu (Rename, Edit details, Archive, Delete).
  - At the right there's search and a **pin toggle**: filled when pinned, labelled "Unpin project" or "Pin project".
- **Edit details:** a modal titled "Edit details" with Name (an input) and Description (a textarea), Cancel, and **Save**. It closes with ×, Esc or Cancel.
- **The Recents page (`/chats`):**
  - The title is "Recents", with tabs **Active · Shared · Archived** (an empty tab shows a centred empty line).
  - On the right: a search icon (an inline "Search recents…" field), **Select**, and **New session**.
  - Rows are full width with a divider: the title, a running dot, the relative time on the right, and on hover ⋯ in place of the time. The row menu is the sidebar's plus **Select**. All chats are listed here, project chats included.
  - **Select mode:** each row gets a checkbox, and clicking a row ticks it. The header becomes "N selected", Select all (Deselect all), icon buttons (Pin, Mark as unread, Change project, Move to section, Delete) and **×** (Exit selection).

**Scope.** Oxide has no sharing, owners, unread state or custom sections, and no web links.
- **Left out:** the Shared tab, Owner, Mark as unread, Group by Unread, Group by State, the Scheduled filter, custom sections ("New section", "Move to section"), Open in new tab, Copy link, and Group by type.
- **Everything else in the list above is in.**

**Tasks:**
- **Pinning model (`oxide-core`, `oxide-store`, migration `0020_pins.sql`):**
  - `projects.pinned_at` (nullable) and `conversations.pinned_at` (nullable), plus one `pin_order` column on each. **Pinned** lists projects and chats together in `pin_order` (new pins go to the end).
  - Existing `starred` chats become pinned, in their current order. Then `starred` is dropped from the types: the star UI is replaced by Pin everywhere.
  - `conversations.archived` (0/1, default 0).
  - Commands: `set_project_pinned`, `set_chat_pinned`, `move_pin(kind, id, to_index)`, `set_chat_archived`, and bulk versions for Select mode (`bulk_chats(ids, action)` with pin, unpin, archive, unarchive, delete and move to a project).
  - Archived chats are left out of the sidebar and the Active tab. They keep working when opened.
  - Bindings and the ACL are updated as usual.
- **Sidebar (`src/app/shell/Sidebar.tsx`, split into `features/sidebar/`):**
  - **Pinned section:** pinned projects and chats in `pin_order`.
  - **Expandable project rows:** a chevron on hover, the name opens the project page and expands, the 10 latest chats with a running dot, then View all.
  - **⋯ menus:** for a project (Unpin, Reorder, Edit details, Archive, Delete) and for a chat (Pin or Unpin, Rename, Change project ›, Remove from project, Archive, Delete), with the single-key shortcuts while the menu is open.
  - **Reorder:** keyboard mode (↑/↓, saved per step; Enter or Esc leaves it), and mouse drag inside Pinned.
  - **Pinned header ⋯:** "Collapse others" collapses every expanded project except the current one.
  - **Recents section:** the latest 3 chats not in a pinned project and not archived, then View all. Its filter menu has Status, Last activity, Group by (Date / None) and Sort by. The choices and the collapsed and expanded states are kept in the UI store, which persists.
  - Delete keeps Oxide's existing confirmation dialog. Archive and Unpin are immediate, with an Undo toast.
- **Projects page:**
  - Cards with the pin button (filled when pinned, outline on hover) and a ⋯ menu (Pin or Unpin, Edit details, Archive, Delete).
  - The search icon becomes an inline field.
  - The sort menu has Last updated, Date created and Alphabetical, and the choice persists.
  - The Archived projects toggle stays as it is.
- **Project page:**
  - The title bar has the breadcrumb ⋯ (Rename, Edit details, Archive, Delete) and the pin toggle.
  - Rows in the project's Recents list get the chat ⋯ menu.
- **Edit details dialog:** shared by the sidebar, the Projects page and the project page. Name and Description, Cancel and Save.
- **Recents page (replaces `ChatsPage.tsx`, route `/chats`, with `?surface=archived`):**
  - Tabs Active and Archived.
  - Inline search over full text (the existing `useSearch`).
  - **Select** mode, with Select all, the bulk icons (Pin, Change project, Archive or Unarchive, Delete, which asks first) and ×.
  - Row ⋯ menus (plus Select), the running dot, relative times, and **New session**.
  - The sidebar's Recents **View all** opens it.
- **Tests:**
  - **Store:** the migration (starred chats become pinned in order), pin order, archive.
  - **Vitest:**
    - Pinned shows projects and chats in order.
    - Expanding a project shows 10 chats and View all, which opens the project.
    - The chevron doesn't navigate, but the name does.
    - Chats of pinned projects leave sidebar Recents; chats of unpinned projects stay.
    - Reorder with the arrow keys.
    - Pinning and unpinning from the card, the title bar and the menus.
    - The Recents filter (Status, Last activity, Sort).
    - The Recents page's tabs, search, Select mode with bulk archive and pin, and Exit.
    - Edit details saves.
    - Collapsed states persist.

**Exit (manual, on Windows):**
1. Pin two projects and a chat. They show under Pinned in that order. After a restart they're still pinned, and the collapsed or expanded state is kept.
2. Hover a pinned project's icon and click the chevron: it expands in place without navigating, showing 10 chats and View all. Click the name: the project page opens and the row expands.
3. A pinned project's chats aren't in sidebar Recents. Unpin the project and they come back.
4. Use Reorder and ↑/↓ to move a project. The order stays after a restart.
5. On the Projects page, the pin button shows on pinned cards and on hover. Pinning from a card updates the sidebar at once. The project page's pin toggle does the same.
6. Edit details from the sidebar changes the name everywhere.
7. In the Recents filter, Last activity 1d and Status Archived change the sidebar list.
8. Recents **View all** opens the Recents page. Select two chats, Archive: they move to the Archived tab. Exit selection.
9. Starred chats from before the update show as pinned.

*Done 2026-12-10* (see PROGRESS.md; `b7f6d3c`). Deviations: the Scheduled filter is left out too; the chat menu keeps Copy link and Export; sidebar Recents lists up to 30 chats.

### Phase 37 — Benchmarks: run and score models inside Oxide
**Goal:** the model benchmark from `benchmark\` (built and tested on 2026-12-11; smoke test with strata `qwen4-35b-a3b-ud-iq3_xxs`: 93.3% accuracy, 100% reliability) becomes a native feature.
- A **Benchmarks** item in the sidebar, **just below Artifacts**, opens a page where the user picks a model and presses **Start**.
- Oxide then does everything itself: it resets the workspace, starts the run's chat, sends "Begin", and follows the reply to its end. It scores the run, stores the result, and shows it on a leaderboard. It also gathers the possible harness problems.
- No PowerShell and no Python.

**The user's decisions (2026-12-11):**
1. The scorer is **rewritten in Rust**.
2. **One run at a time**, started by the user. No queue yet.
3. The **built-in task suite only** (kit v1). Custom tasks come later.
4. An **approval stop counts as a failure, and the run moves on after a timeout**. Oxide answers the card with Deny once the timeout passes (default 2 minutes; settable from 1 to 10). The model gets the denial as the tool's result and carries on. The run records an approval timeout, which fails a new `no_approval_timeouts` reliability check.

**Clean-room:** this is Oxide's own feature with nothing to match. Icons are lucide (`Gauge` for the sidebar item).

**Tasks:**
- **The kit (one source):**
  - `benchmark\fixtures\`, `benchmark\knowledge\Kestrel-Handbook.md` and `benchmark\PROJECT-INSTRUCTIONS.md` stay where they are.
  - `crates/oxide-agent/build.rs` lists the fixture files, and `oxide-agent/src/benchmark/kit.rs` embeds them with `include_str!`, like the Utility Apps.
  - `KIT_VERSION` = `v1` lives in Rust. `bench.py` reads the same files and stays as a command-line twin until the parity test below has passed on Windows. A later phase removes it.
- **Core (`oxide-core/src/benchmark.rs`):**
  - `BenchmarkRun`: id, conversation id, model, label, kit, status (Running, Scoring, Done, Failed, Stopped), started, finished, approval timeout in seconds, and `score: Option<RunScore>`.
  - `RunScore` mirrors `score.json`: accuracy, tasks fully correct, reliability, checks, speed, tokens, tool calls and errors, approval stops and timeouts, per-task scores with notes, calls, errors and seconds, harness findings, the model's reported problems, and warnings.
  - `LeaderboardRow`: label, model, runs, mean accuracy, its standard deviation, reliability, median wall time, output tokens per second, and per-task means.
- **Store (migration `0021_benchmarks.sql`):**
  - `benchmark_runs`, with the score kept as JSON plus a few columns for sorting.
  - `projects.kind`: `user` by default, or `benchmark`. The benchmark project and its chats are hidden from the sidebar, the Projects page, Recents and search. Its chats open normally from the Benchmarks page.
  - Store functions: add, update, list, delete a run, and the leaderboard query.
- **Runner (`oxide-agent/src/benchmark/runner.rs`, built like the Scheduler):**
  1. **Make sure the benchmark project exists.** Created once with `kind = benchmark`, the kit's instructions, the handbook as knowledge, and the folder `<app data>\benchmark\workspace` linked (Phase 33). It is updated when the kit version changes.
  2. **Reset the workspace.** Empty the folder (keeping the folder itself) and write the embedded fixtures, all on `spawn_blocking`.
  3. **Start the chat.** Use the chosen model and thinking/effort and the **Auto** mode. Allow only the kit's tools: files, task list, artifact, project search, web fetch and web search, with no connectors. Raise the step limit for this reply to 300 (a per-reply override; Settings stay unchanged). Send "Begin" and mark it unattended with `set_unattended`, as scheduled runs are.
  4. **Follow it** through `ChatService::subscribe()` until the reply ends. When `ToolApproval` arrives, start that card's timer. When the timer runs out, answer the card with `answer_approval(…, Deny)`, record the timeout, and emit an event.
  5. **Score it** (below), save the run, and emit `benchmarkChanged`.
  6. **Stop.** Stopping the reply marks the run Stopped and doesn't score it. Only one run at a time: Start is refused while a run is going.
  7. **Oxide closing mid-run:** at the next start, the run is marked Failed with a note.
- **Scorer (`oxide-agent/src/benchmark/score.rs`, ported from `bench.py`):**
  - The same 15 checks and weights: partial credit, half credit for JSON in fences, "nothing done earns 0", and T09's tests.
  - **T09** runs the model's `stats.py` against the tests with the **managed Python venv** (Phase 12) when it's set up. Without it, T09 is "not checked": it's left out of accuracy and shown with a warning. Everything else needs no Python.
  - **Reliability checks:** the nine from `bench.py` plus `no_approval_timeouts`.
  - **Speed** comes from the messages and `tool_usage`, with per-task time from the tool-log timestamps.
  - **Harness findings** use the same rules, with the duration rule kept at info level. **One more:** a card answered by the timeout is listed with its tool and arguments, because each one is either a risky step by the model or an over-cautious safety check.
  - It reads the chat, the tool log, the artifacts, the task list and the compactions straight from the store, with no SQL from outside.
- **Commands** (registered, `allow-…` in `default.json`, bindings regenerated):
  - `benchmark_start(model, label?, thinking, approval_timeout_secs)`, `benchmark_stop()`, `benchmark_runs()`, `benchmark_run(id)`, `benchmark_delete_run(id)`, `benchmark_leaderboard()`, `benchmark_findings()`
  - `benchmark_import(folder)`: reads the `results\*\*\score.json` files from the command-line kit, so earlier runs, such as the smoke test, come along.
  - `benchmark_export()`: leaderboard Markdown and CSV, through the save dialog.
  - Event: `benchmarkChanged`.
- **Frontend (`src/features/benchmarks/`):**
  - **Sidebar:** `NavItem to="/benchmarks" icon={Gauge}` between Artifacts and Scheduled, labelled "Benchmarks" (`nav.benchmarks`). A small running dot shows while a run is going.
  - **Benchmarks page (`/benchmarks`):**
    - **Header:** the title "Benchmarks", **Import results…**, **Export…**, and a primary **New run**.
    - **New run dialog:** the composer's model picker (thinking and effort included), Label (it defaults to the model's name; the same label groups runs), the approval timeout, and a line saying the run takes over a fresh workspace and runs on its own. Start.
    - **Current run card** (while running):
      - model and label, elapsed time, and one chip per task T01…T99 from the run's task list (pending, running, done)
      - the latest tool call, and any approval card with its countdown
      - **Open chat** and **Stop**
      - When the run finishes, the card shows the summary and a **View details** link.
    - **Tabs:**
      - **Leaderboard:** the table from `LEADERBOARD.md`, with sortable columns and the per-task cells colour-coded. A row opens that label's runs.
      - **Runs:** every run with its date, label, model, accuracy, reliability, wall time and status. The ⋯ menu has Open chat, View details and Delete.
      - **Harness findings:** grouped by title and severity, sorted by how many labels hit each one, with examples. Each finding has **Report issue…**, which opens Oxide's existing issue reporter (`reports.rs`) filled in with the finding, and asks before sending as now.
  - **Run details (`/benchmarks/runs/:id`):** the `score.md` content as a page:
    - summary tiles, the reliability checks, and the per-task table with notes
    - tool errors, harness findings, and what the model reported
    - **Open chat**
  - **States:** an empty state (no runs yet) with **New run**, and a note when T09 couldn't be checked (Python not set up).
- **Tests:**
  - **Rust, scorer:**
    - **Parity (golden):** the smoke-test run from 2026-12-11 (its chat, tool log and workspace, saved as test data) scores exactly as `bench.py` did: 93.3% and the same per-task scores.
    - The perfect and broken runs from `selftest.py`.
    - Each check's edge cases: fences, "nothing done", decoys, injection followed, the T04 line-ending finding, T13's artifact taken from the store.
  - **Rust, runner** (with the fake provider):
    - The workspace is reset, the chat is hidden and in Auto, and the tools are limited.
    - An approval card is denied after the (shortened) timeout and the run carries on.
    - A second Start is refused, Stop works, and a run left over from a closed app is marked Failed at start.
  - **Store:** the migration, the hidden benchmark project, and the leaderboard query.
  - **Vitest:**
    - The sidebar item sits below Artifacts and shows the running dot.
    - The New run dialog starts a run, the current-run card updates from events, and Stop works.
    - The tabs, sorting, the run details page, and Report issue opening the reporter filled in.
    - Import and the empty state.

**Exit (manual, on Windows):**
1. **Benchmarks** shows just below Artifacts. The page opens with the empty state.
2. Import `benchmark\results`. The smoke test shows on the leaderboard as before (93.3%).
3. Start a run with the same strata model. The task chips fill in. The chat isn't in Recents, but **Open chat** opens it. It finishes with a score near the smoke test's, and the Runs tab and the details page show it.
4. Start a run with a model and ask it in the chat to use `run_python`. The approval card is denied after the timeout, the run goes on, and the details show the approval timeout.
5. Stop a run halfway. It shows Stopped and isn't scored. Start a new run: the workspace is fresh.
6. Harness findings → **Report issue…** opens the reporter filled in. Cancel it.
7. Export writes the leaderboard as Markdown and CSV.
8. Close Oxide during a run and start it again. The run shows Failed with a note.

*Built 2026-12-11* (see PROGRESS.md). Deviations: **Import results…** picks the folder in Rust (no `folder` argument; `benchmark_current` added for the page); exit step 4 asks the model (with a note while it runs) to write a file outside the workspace, since `run_python` isn't offered in runs; deleting a run deletes its chat too; Auto's "calls without an Auto mark" finding leaves out `task_list` and `artifact` (Auto never marks them); runs get no system-prompt note about scheduled tasks and learn no memory.

### Phase 38 — Local previews: models open local web pages over http
Requested by the user on 2026-12-12, after the chat "Improving Storm Runner platformer gameplay" (Strata `qwen4-35b-a3b-ud-iq3_xxs`): the model rebuilt a PlayCanvas game in `C:\AI Apps\ThreeJS` and wanted to test it, but `chrome__navigate` and `chrome__tabs_create` refused `file:///C:/AI%20Apps/ThreeJS/index.html` ("Oxide only opens http and https addresses"), and its fallbacks — `python -m http.server` and a hand-written PowerShell `HttpListener` loop through `run_command` — never end, so they block the shell tool until its timeout; the user refused them. The model then told the user to open the file by hand, untested. **Decided with the user:** a built-in preview server, not `file://` in Chrome (that needs the user's "Allow access to file URLs" switch, and ES modules and `fetch()` fail on `file://` anyway).

**Clean-room:** Oxide's own feature and wording.

**Tasks:**
- **Preview server (`oxide-agent/src/preview.rs`):** one small static HTTP/1.1 server inside Oxide, started on first use, bound to `127.0.0.1` on a free port, for the whole app.
  - It serves **mounts**: a mount is one folder shared with a chat (its granted folders or its project's linked folders, Phases 11 and 33), under an unguessable token: `http://127.0.0.1:<port>/p/<token>/<path>`. The same chat and folder keep their token while Oxide runs; deleting the chat removes its mounts.
  - **GET and HEAD only**; a folder serves its `index.html` (else a plain listing); `Content-Type` by extension (html, js/mjs, css, json, svg, png, jpg, gif, webp, ico, wasm, glb/gltf, mp3, ogg, wav, mp4, webm, woff/woff2, ttf, txt, md, …); `Cache-Control: no-store`; `X-Content-Type-Options: nosniff`; `Connection: close`; `Range` requests for audio and video.
  - **Safety:** paths are percent-decoded, `..` and absolute parts refused, the result is canonicalized and must stay inside the mount (symlinks out are refused); an unknown token, a wrong `Host` header (anything but `127.0.0.1:<port>` / `localhost:<port>`, against DNS rebinding) or a bad request gets 404/400; request heads are capped (16 KB) and slow clients time out; nothing is ever written; Oxide's own data, config and log folders can't be mounted.
- **The `open_preview` tool** (a built-in, `Builtin::Preview`): `path` — a file or folder in the chat's shared folders (default: the first folder's `index.html`, else the folder). It mounts the containing shared folder and returns the page's address, the folder's address, and how to use them: open it with `chrome__navigate` / `browser__navigate` (or `chrome__tabs_create`), take a screenshot, read the console (`chrome__get_console`); the address works only while Oxide runs. Read-only: runs without a check in Auto and without a card in Manual. Offered whenever the chat's file tools are (it's part of the Files switch); not in benchmark runs.
- **System prompt and errors:** when file tools and a browser (Chrome or the browser agent) are on, the prompt says to use `open_preview` to view a local page and never to start a web server with `run_command` or `run_python` (it never ends). A `file://` address refused by Chrome or the browser agent comes back with a hint to call `open_preview` instead (added on Oxide's side, so the extension needn't change).
- **UI:** the tool line reads "Previewed `index.html`" with the address as a link (opens in the system browser while Oxide runs); the compact summary counts previews (`toolsum.preview`, en/da); **Used in this session** lists previews with their folder.
- **Tests:**
  - **Rust (server):** a file and a folder's `index.html` are served with the right types; HEAD; Range; 404 for an unknown token and a missing file; `..`, `%2e%2e`, backslashes and absolute paths refused; a symlink out of the folder refused; a wrong `Host` refused; POST refused; mounts reused per chat and folder and removed with the chat.
  - **Rust (tool and chat):** `open_preview` returns working addresses for a file and a folder, refuses paths outside the shared folders and Oxide's own folders, is offered with shared folders and not without, runs without a check in Auto; the prompt line; the `file://` hint on a refused Chrome call.
  - **Vitest:** the tool line's label and link, the summary wording (en/da).

**Exit (manual, on Windows):**
1. In a chat with `C:\AI Apps\ThreeJS` shared and Chrome connected, "open the game in Chrome and check that it runs": the model calls `open_preview`, opens the address in Chrome, takes a screenshot of the running game, and reads the console — no `file://` attempts, no `run_command` server.
2. The tool line's link opens the same page in your browser.
3. The same with the browser agent instead of Chrome.
4. A `file://` address given by hand to `chrome__navigate` comes back with the `open_preview` hint.
5. An address with a wrong token, or with `../`, gives 404/400; after deleting the chat, its preview address gives 404.

**Built (2026-12-12):** as planned; see PROGRESS.md's Phase 38 section.

### Phase 39 — Playtesting: real input and timed frames in Chrome
Requested by the user on 2026-12-12, after the chat "Improving Storm Runner platformer gameplay" (v2, Strata `qwen4-35b-a3b-ud-iq3_xxs`). With Phase 38 the model opened the PlayCanvas game in Chrome over `open_preview`, saw no console errors and took screenshots, but couldn't play it. **Three causes, found in `extension/src/content.ts`:**
1. `chrome__press_key` dispatches a script-made `KeyboardEvent` inside the page. It is untrusted and has no `keyCode`, and `" "` (Space) even had an empty `code`. PlayCanvas reads `keyCode`, so the game ignored every key.
2. A press is keydown and keyup at once, so nothing can be held. A platformer needs "hold D for 400 ms and tap Space halfway".
3. Each step is one tool call plus a screenshot (about 1.6 s per round trip, and `captureVisibleTab` allows 2 a second), so a jump of under a second is never seen.

**Decided with the user:** real input through Chrome's debugger interface in the user's own Chrome (the extension). The browser agent gets the same tools in a later phase.

**Clean-room:** Oxide's own feature and wording. The Chrome DevTools Protocol is a public spec.

**Tasks:**
- **Extension (`extension/`):**
  - Manifest: the `debugger` permission; version 0.1.2 → 0.1.3. The bridge protocol stays 1.
  - New tool **`play`** in `background.ts` (in a new `play.ts`). It attaches `chrome.debugger` to this chat's tab for the call and detaches afterwards (Chrome shows its own "started debugging this browser" bar meanwhile). Only on local pages: `http://127.0.0.1`, `http://localhost`, `http://[::1]` (an `open_preview` address or the user's dev server). Other sites get an error that says so. The site block list still applies.
  - Input: `steps`, a list run in order, at most 300 steps and 20 s in all:
    - `{"down": key}` / `{"up": key}`: hold and release, with `key` as a code or a name (`KeyW`, `w`, `Space`, `ArrowUp`, `Up`, `Shift`, `Enter`, `Digit1`, `F1` …). Trusted CDP `Input.dispatchKeyEvent` with `key`, `code`, `windowsVirtualKeyCode` and the held modifiers, and `text` for printable keys.
    - `{"press": key, "ms": 80}`: hold for `ms`, then release.
    - `{"wait": ms}`.
    - Mouse: `{"move": [x, y]}`, `{"mouse_down": [x, y], "button": "left|right|middle"}`, `{"mouse_up": [x, y]}`, `{"click": [x, y], "count": 1|2}`, `{"drag": [x1, y1, x2, y2], "ms": 300}` (moves in steps), `{"wheel": [x, y], "dy": 300, "dx": 0}`. Coordinates are pixels of `chrome__screenshot` and frames at full size, i.e. CSS pixels times the device pixel ratio.
    - `{"type": "text"}`: real key events per character.
    - `{"frame": true}`: take a frame now, as well as the timed ones.
    - Keys still held at the end are released.
  - Frames: `frames.every_ms` (default 200, 50–2000) and `frames.max` (default 8, 1–16), taken with CDP `Page.captureScreenshot`, which isn't capped like `captureVisibleTab`. Returned as **one contact sheet** (JPEG): up to 4 columns, each frame labelled with its time, plus the last frame at up to 1024 px wide. Oxide's tab banner is hidden during the run.
  - `watch`: up to 8 JavaScript expressions read at every frame (`Runtime.evaluate`, by value, short timeout), e.g. `player.getPosition().y`. They come back as a table: time and values. An expression that throws is reported once.
  - Text result: the page and its viewport size, a timeline of what was done and when, the watch table, and console errors and uncaught exceptions during the run (CDP `Runtime`).
  - `Emulation.setFocusEmulationEnabled` while attached, so games that pause on blur keep running. If the user cancels the debugger bar, the call ends with an error that says so.
- **Oxide (Rust):**
  - `oxide-core/src/chrome.rs`: `CHROME_PLAY = "play"`, `CHROME_TOOLS` 14 → 15. `play` acts on the page, so it is not read-only (asks like `click` when Chrome asking is on).
  - `oxide-agent/src/tools/chrome.rs`: the `play` description, schema and label (step count and duration).
  - An old extension's "Unknown tool play." gets a hint: update and reload the extension in `chrome://extensions`.
  - System prompt (with Chrome on): to test a game or an interactive page on a local preview, use `chrome__play` with held keys and frames, not `chrome__press_key` plus screenshots, and use `watch` for numbers. It also gives a short playtest method: load, check the console, try each control, try to reach the goal, then report what works, what's broken and how it feels, with frames as evidence.
- **Frontend:** the tool line "Playtesting in Chrome" / "Playtested in Chrome" with the step count. The contact sheet shows like other tool images.
- **Docs:** README (Chrome section: `chrome__play`, the debugger bar, local pages only), `extension/README.md`, and a sample skill `docs/samples/skills/playtest/SKILL.md` users can add.
- **Tests:**
  - **Rust:** 15 Chrome tools with `play` not read-only; the schema; the label; the old-extension hint; the prompt paragraph.
  - **Real Chrome (ignored test in `crates/oxide-bridge/tests/real_chrome.rs`, run in the cloud container with Chrome for Testing):** a local test game page reads `keyCode`, `isTrusted` and held time. `play` holds a key for 300 ms (the page sees trusted keydown with the right `keyCode`, then keyup 300 ms ± later); a watch expression changes over the frames; the contact sheet is a JPEG of the expected size; a click and a drag reach a canvas at the right place; a non-local site is refused; the debugger is detached afterwards.
  - **Vitest:** the tool line's wording.

**Exit (manual, on Windows):**
1. Reload the Oxide extension in `chrome://extensions` (version 0.1.3). Settings → Capabilities → Chrome shows it connected.
2. In the Storm Runner chat with `C:\AI Apps\ThreeJS` shared, "playtest the game in Chrome": the model calls `open_preview`, then `chrome__play`. The frames show the player moving and jumping, and a watch value such as the player's height changes.
3. While `play` runs, Chrome shows its debugger bar; it goes away afterwards.
4. `chrome__play` on a normal website (e.g. example.com) is refused with the local-pages message.
5. The model reports how the game plays, with frames as evidence, and no `keytest.html`-style workarounds.

**Built (2026-12-12):** as planned, except that the playtest method lives in the system prompt and `chrome__play`'s description, plus a sample skill (`docs/samples/skills/playtest`), because Oxide has no built-in skills. See PROGRESS.md's Phase 39 section.

### Phase 40 — Playtesting, round two: setup code, wait-until, finer watch, evidence rules
Requested by the user on 2026-12-12, after the first real playtest with `chrome__play` (chat "Improving Storm Runner platformer gameplay" v3, Strata `qwen4-35b-a3b-ud-iq3_xxs`). It worked: movement, jumps, double jump, gems, the win screen, restart and the crumble platform were checked through `watch` on the game's own variables. **What went wrong:**
1. **A false bug.** To test the moving platform the model put `player.setPosition(5, 7.05, -10)` in `watch`, which runs at every reading. So it pinned the player, read x = 5.000 every time, and reported that platforms don't carry the player, with a cause that contradicts its own numbers.
2. **Unproven claims.** The bounce platform, variable jump height and "feel" were reported as verified without a watched number or frame showing them.
3. **No way to run setup code.** It typed `player.setPosition(...)` with the `type` step six times, which pressed W/A/S/D/R in the game, and then misused `watch` (above).
4. **Blind play.** About 15 runs of fixed key timings that kept running off the start platform; nothing in a run could react to where the player was.
5. **Coarse numbers.** `watch` was read only when a frame was taken (every 300–700 ms), missing jump peaks.
6. **Token cost.** Two images per call, about 35 calls: 5.5 M input tokens in the turn, for runs that mostly needed numbers.
7. **Small mistakes.** `steps` was passed as a JSON string 4 times (2 malformed) and the error didn't say why.

**Clean-room:** Oxide's own feature and wording; CDP is a public spec.

**Tasks:**
- **Extension 0.1.4 (`extension/src/play.ts`):**
  - `{"eval": "js"}`: runs JavaScript once on the page (`Runtime.evaluate`, by value, awaits promises, 2 s limit). For setup, teleports, cheats and resets. Its result or error goes in the timeline, and the run goes on.
  - `{"until": "expr", "timeout": 2000, "stop": false}`: waits until a read-only expression is true (checked about every 30 ms, timeout default 2000 ms, at most 10 000). The timeline says when it was met, or that it timed out with the last value. With `"stop": true` a timeout ends the run (keys released, a frame taken, the result says so). Held keys stay held while waiting, so `down` → `until` → `up` moves until a position is reached.
  - **Watch sampled on its own clock:** `watch_every_ms` (default 100, 30–2000), not only at frames, at most 400 readings.
    - The result gives one line per expression. For numbers (also numeric strings from `toFixed`): start, end, min and max with their times, and up to 16 evenly spaced readings. For other values: each change with its time (up to 16).
    - The old table goes.
  - **Watch and until are read-only:** expressions that look like changes are refused before the run, with a pointer to `eval`. That means assignments (not `==`, `=>`), `++` / `--`, `delete`, and calls to `set…(`, `push`, `pop`, `shift`, `unshift`, `splice`, `dispatchEvent` and `click(`, checked outside string literals.
  - `frames.max: 0`: no frames, numbers only.
  - `steps`, `watch` and `frames` passed as JSON strings are parsed. A string that isn't valid JSON gets an error that says so, with the parser's message.
  - The planned length counts `until` timeouts; the 20 s limit stays.
- **Oxide:**
  - `chrome__play`'s description and schema: `eval`, `until`, `watch_every_ms`, `frames.max` 0, and that watch is read-only.
  - The label and the tool line's detail count `until` timeouts.
  - The system prompt's playtest paragraph:
    - set up with `eval`;
    - move with `down` → `until` → `up` instead of guessing times;
    - run with `frames.max` 0 while tuning, and ask for frames to look;
    - reset between experiments (`eval` or `chrome__navigate` reload);
    - **evidence rules:** only call something verified when a watched number or frame in this chat shows it, else list it under Not tested; before reporting a bug, rule out your own setup (teleports, cheats, earlier state) and confirm it with a clean run.
  - The sample skill `docs/samples/skills/playtest` gets the same.
- **Tests:**
  - **Rust:** schema (`eval`, `until`, `watch_every_ms`, `frames.max` minimum 0), label with `until`, prompt paragraph.
  - **Real Chrome (the box game):**
    - `eval` moves the box and its result shows;
    - `down` → `until x > 300` → `up` stops near 300, with the until met in the timeline;
    - an `until` that times out with `stop` ends the run and skips the rest;
    - a watch that assigns is refused;
    - `steps` as a JSON string runs, a malformed one gets the parse error;
    - `frames.max` 0 returns no images;
    - watch at 100 ms gives at least 8 readings in a 1 s run, with min/max.
  - **Vitest:** the tool line's detail with `until`.
- **Docs:** `extension/README.md`, PROGRESS.

**Exit (manual, on Windows):**
1. Reload the extension in `chrome://extensions` (0.1.4).
2. In the Storm Runner chat, "playtest the game in Chrome again": the model sets up with `eval` (not `type`, not `watch`), moves with `until`, and uses numbers-only runs while tuning.
3. Its report marks only what a number or frame shows as verified, and lists the rest as not tested.
4. Ask it to recheck the moving-platform carry with a clean run: it watches without teleporting in `watch`, and says whether the player is carried.

**Built (2026-12-12):** as planned; see PROGRESS.md's Phase 40 section.

### Phase 41 — Playtesting, round three: sudden changes, fewer frames, test-the-test rules
Requested by the user on 2026-12-13, after the v4 Storm Runner chat (the second playtest, with Phase 40). Phase 40 helped: the model moved a teleport out of `watch` into `eval` after the refusal, and used 6 playtest calls and 1.5 M input tokens (was 35 and 5.5 M). **What still went wrong:**
1. **It "confirmed" a bug that isn't there.** It wrote "I expect it to show up again" before testing, then teleported the player to x = 5 while the moving platform was at 3.6 and moving away, so the player was never on it. It reported "platforms don't carry the player" with the same wrong cause as before.
   - I checked the real game in Chrome in the cloud copy: on both moving platforms the player is carried and stays grounded for 12 s. Its distance from the platform's centre sways by at most about half a unit, from the carry being one frame late, and never builds up.
2. **It read a respawn as a jump.** "Player reached y = 1.48 with air control": the player had fallen to −10.7 and was put back at the start.
3. **Claims from the earlier playtest** were reported as checked in this one (the gem HUD).
4. **No `until`, and frames on every call.**
5. **No "Not tested".**

**Tasks:**
- **Extension 0.1.5:**
  - The watch summary code moves to `extension/src/watch.ts`, free of `chrome`, so Vitest can test it.
  - **Sudden changes:** for numbers, a step between two readings that is at least 5× the typical (median) step and at least a fifth of the whole range is listed, at most 3 per expression: "sudden change at 3.41s (−6.68 → 1.48): a teleport, respawn or reset?". The model then can't use a min or max that comes from one.
  - **Fewer frames with watch:** `frames.max` defaults to 4 when `watch` is given (8 without).
- **Oxide (system prompt and `chrome__play`'s description):**
  - **Test the test:** before checking a suspected bug, say what result would show it is not a bug, and don't assume the outcome.
  - Watch the test's precondition too (e.g. the player's position relative to the platform). Put things where they are now (read the platform's position in the same `eval` that moves the player).
  - Check the readings around a min or max before using it; a sudden change is a respawn, teleport or reset, not gameplay.
  - Report only what this playtest showed; mark earlier results "(earlier playtest)".
  - Always end with Not tested.
  - The sample skill gets the same.
- **Tests:**
  - **Vitest** (`src/features/tools/watchSummary.test.ts`, on `extension/src/watch.ts`):
    - the v4 readings flag the respawn jump and not the fall;
    - a smooth ramp flags nothing;
    - flat readings flag nothing;
    - at most 3 flags;
    - numeric strings and change lists still work.
  - **Real Chrome:**
    - an `eval` teleport of the box in the middle of a run shows up as a sudden change;
    - `watch` without `frames` gives 4 frames.
  - **Rust:** the prompt paragraph and the description.

**Exit (manual, on Windows):**
1. Reload the extension in `chrome://extensions` (0.1.5).
2. In the Storm Runner chat, "the moving platform carry: is it really broken? Test it properly." The model puts the player on the platform where it is, watches the player's position relative to the platform, and says the player is carried.
3. In a playtest where the player falls and respawns, the summary shows a sudden change, and the report doesn't use it as a jump height.
4. The report ends with Not tested and doesn't repeat earlier results as new.

**Built (2026-12-13):** as planned; see PROGRESS.md's Phase 41 section.

### Phase 42 — Playtesting, round four: setup before readings, retried watches, local eval names, stale previews
Requested by the user on 2026-12-13, after the v5 Storm Runner chat. Asked to "test it properly", the model put the player on the moving platform where it was, watched the gap between them, and concluded that the carry works. Its 0.28-unit sway matches the cloud check, and it withdrew its earlier wrong fix. **What went wrong in the tool and the report:**
1. **A watch expression that failed once was switched off for the rest of the run.** The first reading goes out at the same moment as the first step, so it reached the page before the setup `eval` had created `window.__t3`. That happened in 3 runs (`window.__t3.length` failed while the next expression, read a moment later, worked). The model spent a long thinking pass on it and redid two runs.
2. **`eval` steps shared their variable names.** The second test's `const m = …` failed with "Identifier 'm' has already been declared", because an earlier step had already declared `m`. Reusing one of the game's own names would fail the same way.
3. **Old preview address.** Oxide had restarted, so the first `chrome__navigate` went to the old port and got "Frame with ID 0 is showing error page". The model found its own way to call `open_preview` again.
4. **Unproven claims, again.** The final scorecard says "Everything verified working: … coyote/buffer, … bounce platform", none of which any playtest checked, and it has no Not tested section.

**Tasks:**
- **Extension 0.1.6:**
  - **Setup first:** the `eval` steps at the start of `steps` run before the clock starts, before any frame or reading. They show in the timeline as "setup".
  - **Failed readings are retried:** a watch expression that throws is still read at every reading. Its summary says when it failed ("failed in 1 of 30 readings (0.00s–0.00s): TypeError …"), then summarizes the readings that worked. Only an expression that never worked shows just "failed: …".
  - **Each `eval` step has its own scope:** the code runs inside a block, so `const` / `let` / `class` names are local to the step (and can't clash with the page's or an earlier step's). The value of the last statement still comes back. Use `window.name = …` to keep a value for later steps.
  - **A reminder at the end of every result:** "Only what this run's numbers or frames show counts as verified; list everything else under Not tested."
- **Oxide:**
  - **Old preview addresses:** when a Chrome or browser-agent call fails and its arguments or result mention an Oxide preview address (`http://127.0.0.1:<port>/p/<token>/`, also `localhost`) that isn't live, the result gets a hint. Not live means another port, Oxide's server not started, or an unknown token. The hint: "That is an old preview address: preview addresses change when Oxide restarts and stop when it closes. Call open_preview again for the current address." This works like the `file://` hint and is added in `finish_call`.
  - `chrome__play`'s description: setup evals, local names in eval, `window.name`.
- **Tests:**
  - **Vitest:** watch summaries with failed readings.
  - **Real Chrome:**
    - a watch on a value made by a setup `eval` reads from the first reading;
    - `const m` in two `eval` steps (and in two runs) both work;
    - `const x` in `eval` leaves the page's own `x` alone;
    - an expression that fails until a later `eval` creates its value shows "failed in … then" with the numbers;
    - every result ends with the reminder.
  - **Rust:** the stale-address hint for another port, an unknown token, a live address (no hint), a success (no hint), and not for other tools.

**Exit (manual, on Windows):**
1. Reload the extension in `chrome://extensions` (0.1.6).
2. In the Storm Runner chat, after restarting Oxide, ask for a playtest: if the model opens the old address, the error says to call `open_preview` again.
3. A test that sets up with `eval` and watches what it created reads from the first reading.
4. Two `eval` steps can both use `const p = …`.
5. The report has a Not tested section.

**Built (2026-12-13):** as planned; see PROGRESS.md's Phase 42 section.

### Phase 43 — Chrome joins or leaves during a reply
Requested by the user on 2026-12-13, after the v6 Storm Runner chat. The user sent "please playtest again" at 12:42:52, 23 s after Oxide started. The Chrome extension reconnected at 12:42:53, one second later. Oxide builds a reply's tools and system prompt once, when the reply starts, so the whole 7-minute reply had no Chrome tools. When the model called `chrome__navigate` 3 minutes later, it got "There's no tool called “chrome__navigate”. Use one of the tools you were given.", gave up and told the user the browser tools weren't available.

**Tasks:**
- **Chrome during a reply (`oxide-agent/src/chat.rs`):**
  - The reply's setup records whether Chrome may be offered in this reply at all. That means tools on for the model, Chrome on in Settings, the chat's Chrome switch on, a bridge present, and no benchmark run.
  - The setup also keeps the system prompt for the other Chrome state, built from the same prompt context with only `chrome` flipped. The Utility App builder's suffix is applied to both.
  - Before each model request, Oxide compares the bridge's `connected()` with the reply's Chrome state. When they differ, it adds or removes the 15 Chrome tool entries and swaps in the other prompt from the next step on, and logs it at info.
- **Clear errors for Chrome tools that aren't there:** a call to `chrome__…` that isn't in the reply's tools gets a reason and a next step, instead of "There's no tool called …":
  - Chrome is off in Settings or for this chat: "Chrome isn't turned on for this chat. The user can turn it on in Settings → Chrome or with the chat's tool switches."
  - Chrome is on but not connected: "Chrome isn't connected to Oxide right now. Ask the user to open Chrome with the Oxide extension turned on; it reconnects within a few seconds, and Chrome's tools come back at your next step."
  - Chrome has just connected: "Chrome has just connected: its tools are available from your next step. Call it again."
  - Other unknown tools keep today's message.
- **Tests (fake provider, fake bridge state):**
  - A reply that starts with Chrome disconnected and sees it connect after the first step offers Chrome's tools and the Chrome prompt paragraph on the second request.
  - The reverse: tools removed after a disconnect.
  - A `chrome__navigate` call that isn't offered gets the matching reason for each of the three cases.
  - No change when Chrome is off in Settings.

**Exit (manual, on Windows):**
1. Start Oxide and send "please playtest again" in the Storm Runner chat within a few seconds, before Chrome reconnects (or with Chrome closed, then open Chrome while the model works). The model gets Chrome's tools at the next step and playtests.
2. With Chrome closed, ask for a playtest: the model says Chrome isn't connected and asks you to open it, instead of "no tool called".

**Built (2026-12-13):** as planned; see PROGRESS.md's Phase 43 section.

### Phase 44 — Tool-result hints on every call; sudden changes that ignore speeding falls
Requested by the user on 2026-12-13, after the v7 Storm Runner chat. With Phase 43, Chrome was there and the model ran 5 playtest runs; Phase 42's setup-first and retried readings worked. **Two problems:**
1. **The hints never ran on calls that actually run.** `finish_call` adds three hints: the `file://` hint (Phase 38), the old-extension hint (Phase 39) and the old-preview-address hint (Phase 42). But `finish_call` is only used for calls that fail before running (unknown tool, bad arguments, denied). Calls that run store their result in the ready-calls path (`run_ready`), which skipped the hints. So in v7 the model's `chrome__navigate` to the old preview address got only "Frame with ID 0 is showing error page". The hints' tests called the hint functions directly, so they passed.
2. **A speeding fall was flagged as a "sudden change".** The player's height, standing still and then falling with the crumble platform, went 7.24 → 6.56 → 5.30. The 1.26 step is 5× the typical (mostly zero) step and a fifth of the range, but it is gravity, not a teleport.

**Tasks:**
- **Hints in one place:** `with_result_hints(entry, input, out)` applies the three hints, and both `finish_call` and the ready-calls path use it. In the ready-calls path the hints go before the result is fitted to its size cap, and before it is reported and stored.
- **Sudden changes** (`extension/src/watch.ts`, extension 0.1.7): a step must also be at least 2.5× the steps on either side of it that go the same way. A respawn reverses direction and a teleport stands out from its neighbours, so both are still flagged; a fall that speeds up isn't.
- **Tests:**
  - **Rust**, through a reply with the fake extension: a `chrome__navigate` to `file:///…` that the extension refuses gets the `file://` hint; one to an old preview address gets the stale hint; a call to `play` answered "Unknown tool play." gets the reload hint.
  - **Vitest:** the v7 crumble-fall readings flag nothing. The v4 respawn, the v7 respawn (−11.54 → 1.43) and a teleport in flat readings are still flagged, and so is a teleport ahead of a steady movement.

**Exit (manual, on Windows):**
1. Reload the extension in `chrome://extensions` (0.1.7).
2. Restart Oxide, then ask for a playtest in the Storm Runner chat. If the model opens the old preview address, the result says to call `open_preview` again.
3. A crumble-platform test doesn't name the fall as a sudden change.

**Built (2026-12-13):** as planned; see PROGRESS.md's Phase 44 section.

### Phase 45 — Sudden changes: per second, and bounces count as gameplay
Requested by the user on 2026-12-13, after the v8 Storm Runner chat. The model's best playtest so far: it tested the bounce platform (vertical speed −10.4 → +10.6 on contact, then bouncing again with no keys pressed), the carry, the crumble, the win screen and the restart. The sudden-change notes gave four false alarms:
1. **The bounces themselves**, three times: "−10.400 → 10.600: a teleport, respawn or reset? Not gameplay". A bounce, hit or jump pad is an instant change that is gameplay. The model ignored the note, but its wording claims more than the check can know.
2. **The crumble fall again**, because two readings came 0.26 s apart instead of 0.1 s (a screenshot held up the reading in between). The step 5.83 → 2.26 looked big only because more time had passed.

**Tasks (extension 0.1.8, `extension/src/watch.ts`):**
- Compare **change per second**: each step is divided by its own time between readings, for the "5× the typical step" and "2.5× the steps beside it" tests. The "at least a fifth of the whole range" test stays on the raw step.
- New wording: "sudden change at 0.50s (-10.400 → 10.600): a teleport, respawn or reset, or an instant game event such as a bounce or a hit. Check which before you use a min or max that comes from it."
- The same idea in the system prompt, `chrome__play`'s description and the sample skill (a sudden change may be either).

**Tests:**
- **Vitest:**
  - the v8 crumble readings with their real times flag nothing;
  - uneven gaps alone don't flag a steady movement;
  - the v4 and v7 respawns and a teleport are still flagged;
  - the new wording.
- **Rust:** the prompt and description wording.

**Exit (manual, on Windows):**
1. Reload the extension in `chrome://extensions` (0.1.8).
2. In a playtest, a bounce shows as a sudden change with the new wording, and the crumble fall isn't flagged.

**Built (2026-12-13):** as planned; see PROGRESS.md's Phase 45 section.

### Phase 46 — Playtest eval results in full; digits keep their leading zeros
Requested by the user on 2026-12-13, after the chat "Fix prop colliders and add planks" (Strata `qwen4-35b-a3b-ud-iq3_xxs`, the game-assets sample skill always included). The model needed to know what a PlayCanvas container asset holds, but every `eval` step's result in `chrome__play`'s timeline is cut to 60 characters (`fmtValue` in `extension/src/watch.ts`): it saw `"data,_model,_assetName,_assets,_defaultMateri…"` again and again. It ran about 25 near-identical playtests to get past the cut, storing results on `window` and reading them back one array item per step (`window.__q[1]`, `window.__q[2]`, …). That turn used 4.8 M input tokens. The 60-character cut is right for `watch` readings (up to 16 per expression, every run) but wrong for an `eval` step, whose result is read once and is often the whole point of the step.

Also fixed here, found in the v9 chat (Phase 45) and noted in PROGRESS.md: watched text made of digits loses its leading zeros (`"00110"` reads as `110`), because `asNumber` turns any numeric-looking string into a number.

**Clean-room:** Oxide's own feature and wording.

**Tasks (extension 0.1.9):**
- **Eval results (`extension/src/play.ts`, `extension/src/watch.ts`):**
  - A new `fmtResult(v)` for the results of `eval` steps (setup and timed): JSON as now, up to **1,500 characters**; past that, cut with `… (N more characters; return only what you need)`.
  - The whole run keeps a budget for eval results of **6,000 characters**; once spent, later results use the short form (60 characters) with `(eval output budget used up)` once.
  - `fmtValue` (60 characters) stays for `watch` readings, `until`'s last value and the sudden-change notes.
  - Strings print without JSON escaping when they hold no line breaks, so the model reads `data,_model,…` and not `\"data,_model…\"`.
- **Digits in watched text (`extension/src/watch.ts`):** `asNumber` treats a string as a number only when `String(Number(s)) === s.trim()` (so `"00110"`, `"1e3"` and `" 5"` stay text and are listed as changes); numbers themselves are unchanged.
- **Wording:** `chrome__play`'s description, the system prompt's playtest paragraph and the sample playtest skill say: an `eval` step's result comes back in full up to 1,500 characters; return the values you need from the step itself (`JSON.stringify({…})`) instead of storing them on `window` and reading them back in pieces.
- **Docs:** `extension/README.md` (the limits), PROGRESS.

**Tests:**
- **Vitest** (`src/features/tools/watchSummary.test.ts` on `extension/src/watch.ts`, and the play formatting):
  - a 900-character eval result comes back whole;
  - a 3,000-character result is cut at 1,500 with the "more characters" note;
  - five 1,500-character results: the first four fill the 6,000 budget, the fifth is short with the budget note (once);
  - `watch` readings are still cut at 60;
  - a plain string result has no JSON quotes; an object is JSON;
  - `"00110"` watched over a run is listed as text changes with its zeros; `"110"` and `110` still count as numbers.
- **Real Chrome** (ignored test in `crates/oxide-bridge/tests/real_chrome.rs`): an `eval` step returning `Object.keys` of a 40-key object shows all 40 keys in the timeline.
- **Rust:** the description and prompt wording.

**Exit (manual, on Windows):**
1. Reload the extension in `chrome://extensions` (0.1.9).
2. In a new chat with `C:\AI Apps\ThreeJS` shared, ask: "In Storm Runner, list the keys of the container asset that loads barrel.glb and the size of each of its mesh instances." The model gets the answer in one or two `chrome__play` calls, not dozens, and doesn't read `window.__…` in pieces.
3. A watch on a zero-padded text value (e.g. a timer shown as `"007"`) shows its zeros.

### Phase 46b — Playtest fixes from the Emberfall chats
Requested by the user on 2026-12-13, after the first two Emberfall milestones (M1, M2; Strata `qwen4-35b-a3b-ud-iq3_xxs`) and the barrel check of Phase 46. M2 took 2.2 M input tokens and about 25 playtests, mostly because of the first two items.

**Tasks (extension 0.1.10):**
- **Real clicks:** a `click` step holds the button 80 ms (`ms` changes it, up to 2 s), with 60 ms between the clicks of a double or triple click. A 10 ms click was missed by games that read the button once a frame. The tool line's duration counts it.
- **Stale pages:** the preview server notes the files each page loaded and their modification times (an HTML page starts a new load). A Chrome or browser-agent result (not `navigate`) naming a live preview page whose loaded files changed since gets "These files changed after this page loaded them: … reload it before you test again." The system prompt and the playtest skill say the same.
- **No unasked frames:** a run of only `eval` steps takes no frames unless `frames.max` asks.
- **Clearer errors:** `watch` / `watch_every_ms` / `frames` put inside `steps` are named as arguments with an example; an eval's "Identifier 'x' has already been declared" says the page already declares x; a failed `run_command` whose first word is one of the model's tools (`open_preview …`, `server__tool`) says to call the tool.
- **One-line labels:** eval and until code shows on one line in the timeline.

**Exit (manual, on Windows):** reload the extension (0.1.10); run Emberfall M3 or a playtest that clicks: a `click` step moves the hero; after the model edits a game file and plays without reloading, the result carries the reload hint.

### Phase 46c — Clicking things in a moving scene; a brake on playtest loops
Requested by the user on 2026-12-14, after Emberfall M6 (combat): the model spent about 350 playtests and 126 M input tokens trying to click an enemy. It mixed screenshot pixels with page pixels (×1.5 on the user's screen), projected the enemy's body instead of the floor, and the scene moved between working out a point and clicking it. The user had to stop the reply.

**Tasks (extension 0.1.11):**
- **Mouse steps at an expression's point:** `move`, `click`, `mouse_down`, `mouse_up` and `wheel` take, instead of `[x, y]`, a read-only JavaScript expression returning the point in page (CSS) pixels (`[x, y]` or `{x, y}`), read just before the step and converted to screenshot pixels. A point off the page or a failed expression skips the step with why. The timeline shows the expression and the point used.
- **Both scales in the result:** "Viewport: 1920×794 screenshot pixels = 1280×529 page pixels × 1.5".
- **A brake on loops:** every 25th `chrome__play` result in one reply adds a reminder to stop trying variations, write down the cause and fix it or report it.
- **Wording:** `chrome__play`'s description, the system prompt and the playtest skill (click with an expression, e.g. a game's `game.debug.screen(x, z)`).

**Exit (manual, on Windows):** reload the extension (0.1.11); Emberfall M6b: a real click on an enemy through `{"click": "game.debug.screen(...)"}` makes the hero attack it, in a few playtests.

### Phase 46d — Nudge a turn that ended with only thinking
Requested by the user on 2026-12-14, after Emberfall M8: the first reply stopped mid-task and the user had to write "continue". Oxide's log: the model's turn ended with about 5,000 characters of thinking and no text or tool call; the Phase 34 task-list nudge fired once (`done=0 all=9`), and the next turn ended the same way, which ended the reply. The same stall was seen with Swift 1.5 on 2026-12-10.

**Tasks:** a model turn that ends (`EndTurn`) with no text and no tool call (only thinking, or nothing) is nudged to go on, up to twice per reply, independently of the task-list nudge (which still comes once after). Not when a note from the user is waiting, or at the step limit.

**Exit (manual, on Windows):** a long agentic chat (an Emberfall milestone on Strata) no longer stops on a thinking-only turn; `dev.log` shows "the model's turn ended with only thinking; nudged to go on" where it happens.

### Phase 46e — Mouse steps at CSS selectors; no read-only rule for them
Requested by the user on 2026-12-14, after Emberfall M9 (loot and inventory): to click an inventory cell the model tried a CSS selector (`{"click": "#inv-grid .inv-item[data-index=\"2\"]"}`) and a small function with a local `const`; Oxide refused both with watch's read-only message, so it stored points on `window` first. (Its other trouble, a `click` event that never came, was the game rebuilding the grid every frame.)

**Tasks (extension 0.1.12):** a mouse step's text is tried first as a CSS selector (the middle of the element it matches, named in the timeline), then as JavaScript; it runs once before the step, so watch's read-only rule doesn't apply. A selector matching an element with no size, or nothing (and not JavaScript either), skips the step with why. Wording in `chrome__play`'s description, the system prompt, the playtest skill and the extension README.

**Exit (manual, on Windows):** reload the extension (0.1.12); in Emberfall M10, an inventory cell is clicked with `{"click": "#inv-grid .inv-item[data-index='0']"}` and equips the item.

### Phase 46f — Close-up playtest frames; a nudge that fits checks; where a reply's time went
Requested by the user on 2026-12-16, after the Emberfall chat "Verify skeleton and boss attack swing direction" (Strata `qwen4-35b-a3b-ud-iq3_xxs`). This was the first chat with the image limit, the unchanged-playtest nudge and model timing (see PROGRESS.md, "Long visual chats", 2026-12-16).

The result was good: both attacks were verified, no code changed, and it took 18 minutes instead of over an hour. Model steps took ~9 s each, down from 25–70 s. **Three problems:**
1. **It couldn't get a close look.** Playtest frames are always the whole viewport, scaled into the contact sheet, so a skeleton is a few dozen pixels tall.
   - Emberfall's camera.js sets the camera's position again every frame, so `eval` changes to `camera.position` lasted one frame.
   - After ~22 playtests the model rendered the canvas itself and triggered browser downloads, which left 8 PNGs in the user's Downloads folder. It then cropped them with Python and opened the crops with `read_file`. Once it had close-ups, two looks settled it.
2. **The unchanged-playtest nudge spoke of a fix that wasn't needed.** It fired at 8, 16 and 24 ("make the likely fix now"), but the task was to verify, and nothing needed fixing. The model rightly carried on.
3. **~8.5 minutes of the 18 are unaccounted for.** Model time was 8.7 min (78 % of it before the first words), tools took 50 s and thinking 24 s. The rest is neither model time nor tool time, and Oxide doesn't measure it: approval waits, request building (compaction, image pruning, token counting) and storing results are all candidates.

**Clean-room:** Oxide's own feature and wording.

**Tasks:**
- **Close-up frames (extension 0.1.13; `extension/src/play.ts`, `crates/oxide-agent/src/tools/chrome.rs`):**
  - `frames` takes two new options:
    - `around`: a read-only JavaScript expression or a CSS selector, resolved like a mouse step's target (Phase 46c/46e), that returns a point in page (CSS) pixels;
    - `size`: the side of the square around it, in page pixels (default 320, 80–1200).
  - The point is read just before each frame, so a moving character stays in frame.
  - The frame is taken with `Page.captureScreenshot`'s `clip` around the point at device scale. It is clamped to the viewport, so it comes back sharp rather than as a crop of a scaled-down full frame.
  - When the point is off the page, or the expression or selector fails, that frame is the full viewport, and the timeline says why (once per reason).
  - The contact sheet and the larger last frame work as before. The result line says "close-up frames around `<expr>` (320×320 page pixels)".
  - The schema, `chrome__play`'s description, the system prompt's playtest paragraph, the sample playtest skill and `extension/README.md` all say the same thing: to see a character or object up close, use `frames.around` with the game's own screen-point helper (e.g. `game.debug.screen(x, z)`). Don't move the game's camera, and don't download or crop pictures.
- **The nudge fits checks too (`crates/oxide-agent/src/chat.rs`, `unchanged_playtests_nudge`):**
  - New wording: "8 playtests in a row without changing a file. If what you've seen already settles it, either make the change now and test it once, or, if nothing needs changing, say what the runs showed and stop."
  - The count, the 8-call rhythm and the 25th-reminder precedence stay as they are.
- **Where a reply's time went (`Usage` in `crates/oxide-core/src/chat.rs`, `ReplyBuilder` in `crates/oxide-agent/src/chat.rs`):**
  - New fields, with serde default (stored in the usage JSON, no migration):
    - `reply_ms`: the reply's wall time, from start to the end of its last step;
    - `tool_ms`: the sum of tool `duration_ms`;
    - `approval_ms`: time spent waiting for the user's approval of a call, measured where the agent loop waits;
    - `prepare_ms`: time spent building each step's request (compaction, `clear_results`, `drop_old_result_images`, token counting) before `stream_step`.
  - What isn't model, tool, approval or preparation time is "other". The tooltip shows it only when it's over 10 % of the reply.
  - `add_usage` sums the new fields. `total_usage` and the export carry them.
  - Log at debug level any gap over 5 s between two steps that falls outside all four, with what ran in it, so the next long gap can be traced in `dev.log`.
  - The usage tooltip (`usageText` in `src/features/chat/Messages.tsx`) adds: "18 min in all: 8 min 42 s model, 50 s tools, 2 min waiting for approval, 1 min preparing requests, 5 min other".
  - Update the bindings `Usage` type, `fakeBackend.ts` usage, and every `Usage` literal that needs `..Default::default()`.

**Tests:**
- **Rust:**
  - The play schema has `frames.around` and `frames.size` with their limits.
  - The description and prompt wording.
  - The new nudge text (update `playtests_without_a_file_change_get_a_reminder_to_try_the_fix`).
  - `each_model_step_is_timed` also checks `reply_ms ≥ model_ms + tool_ms`, `prepare_ms` and `tool_ms`.
  - A reply with an approved call records `approval_ms` for the wait.
  - Old usage JSON without the new fields still reads.
- **Vitest:**
  - The close-up clip is worked out from a page point, the device scale and `size`, and clamped at the viewport's edges.
  - A failed `around` falls back to the full frame, with the reason once.
  - A selector `around` uses the element's middle.
  - The usage tooltip text shows "other" only when it's over 10 %.
- **Real Chrome** (ignored test in `crates/oxide-bridge/tests/real_chrome.rs`): a run with `frames.around` on a 40×40 element returns frames of the clip's size, centred on it.

**Exit (manual, on Windows):**
1. Reload the extension in `chrome://extensions` (0.1.13) and restart Oxide.
2. In a new Emberfall chat, ask: "Check up close that the skeleton's sword swings forward when it attacks." The model uses `frames.around` with `game.debug.screen(...)` and judges from the close-ups within a few playtests. It doesn't download files, move the camera or crop with Python.
3. A verification that finds nothing wrong, with 8 playtests or more, gets the new nudge wording and ends with a report.
4. The reply's usage tooltip shows the full time split, and the parts add up to the reply's length.

### Phase 46g — Record first, look later: playtest recordings with timed frames and game state
Requested by the user on 2026-12-16, after the skeleton check (Phase 46f) and a talk about recording playtests.

Today a playtest takes at most 16 frames, at least 50 ms apart. The model must guess in advance when the interesting moment comes. A sword swing lasts ~300 ms, so frames 200 ms apart can miss its key pose. The skeleton check ran ~22 playtests mostly to re-time and re-frame the same few seconds. Each run meant reloading, setting up and triggering again, and paying for new pictures.

**The idea:**
- One playtest records densely to disk.
- Every frame gets its time and the game's watched values at that same moment.
- The model gets numbers first.
- It then asks the recording for just the frames it needs, close up if it wants, as often as it likes, without playing again.

**Clean-room:** Oxide's own feature and wording. This is not a screen recorder: frames come from the Chrome tab itself, not the desktop, so nothing else on the user's screen is captured and the browser needn't be on top. (The user's own Tallycast, a desktop recorder, was considered; it fits computer use and exporting videos better, in a later phase.)

**Tasks:**
- **Recording in `chrome__play` (extension 0.1.14; `extension/src/play.ts`, `extension/src/record.ts` new; `crates/oxide-agent/src/tools/chrome.rs`):**
  - A new `record` argument: `{ "fps": 1–60 (default 20), "clock": "live" | "stepped" (default "stepped"), "max_side": 480–1920 (default 1280) }`. The recording covers the timed part of the run (after the setup steps, until the last step, `until` or `duration_ms`), capped at **20 s** and **600 frames**.
  - **Watch values per frame:** in a recording, `watch` expressions are read on every recorded frame, in the same task as the picture is taken, so a frame and its values belong to the same moment. `watch_every_ms` is ignored, and the result says so once.
  - **`clock: "stepped"`** (exact times, for games driven by `requestAnimationFrame`):
    - The extension installs a small clock in the page. It replaces `performance.now`, `Date.now`, `requestAnimationFrame` and `cancelAnimationFrame`, and works without a reload: a game loop picks it up at its next frame.
    - The clock then advances exactly `1000/fps` ms per frame. Each frame: run the queued animation callbacks with the new time, wait for the page to present (two real animation frames), read the watches and take the picture.
    - Step times (`at`), key holds, `until` and `duration_ms` count in game time.
    - Timers (`setTimeout`/`setInterval`) and audio stay on real time; the description says so.
    - When the run ends, the real clock comes back, continuing from the game time reached so the game doesn't jump.
    - If no animation callback arrives within 500 ms (a game not driven by `requestAnimationFrame`), the run falls back to `"live"` and says why.
  - **`clock: "live"`** (any page): frames come from Chrome's screencast (`Page.startScreencast`, JPEG, frames acknowledged as they arrive). Each frame's time comes from the screencast's own timestamp, relative to the run's start. The watches are read as each frame arrives. Chrome sends a frame only when the page repaints, so the result notes the real frame rate and the longest gap.
  - **Frames go to Oxide as they are taken**, in `record_frame` messages over the bridge (a few frames per message), not in one large result. Oxide writes them to disk as they arrive. If the bridge or the tab goes away mid-run, the frames received so far are kept, and the result says the recording is partial.
- **Storing recordings (`crates/oxide-agent/src/recordings.rs` new):**
  - Each recording is stored in the app's data folder under `recordings/<chat id>/<recording id>/`. It holds the JPEG frames and `index.json`, with one entry per frame: number, time in ms, size, the watched values, and a motion score.
  - The motion score is the mean difference from the previous frame on a 64-pixel-wide grey copy, worked out in Rust while saving.
  - Recordings are deleted with their chat. If all recordings together go over **1 GB**, the oldest are deleted, and later calls that name them say so.
- **What the `chrome__play` result holds for a recording:** no pictures by default (`frames.max` still works beside a recording). Instead:
  - the recording's id, frame count, real frame rate, clock, length, and the viewport in page and recording pixels;
  - per watched value: first, last, min and max with their times, plus the sudden-change notes (the Phase 44/45 rules on the recorded series);
  - the **busiest moments**: up to 5 time spans where the motion score or a watched value changed most, each with its frame numbers;
  - one line on what to do next: "Ask `chrome__frames` for the frames you need (by time or frame number, optionally close up)."
- **A new tool, `chrome__frames`** (served by Oxide from disk; it works with Chrome closed and after the tab is gone):
  - **Arguments:** `recording` (id; default the reply's latest); then `from_ms`/`to_ms` with `every` (each Nth frame) or `count` (spread evenly), or `frames` (a list of frame numbers); `max` (default 6, at most 12); `around` (a point in page pixels `[x, y]`, or the name of a watched value that returns a point, read per frame); `size` (page pixels, default 320); `sheet` (true: one contact sheet; false: separate pictures; default true over 4 frames).
  - **Cropping** uses Phase 46f's clip rules (clamped to the frame) and is done in Rust with the `image` crate at the recording's resolution.
  - **Each picture's label:** frame number, time, and the watched values the model names in `show` (default: all, up to 3 values, cut to 40 characters).
  - **Errors** name what's wrong: unknown recording, an empty time span, or a watched value that wasn't a point. Results go through the usual image limit (Phase "Long visual chats", 2026-12-16).
- **Watching a recording yourself (`src/features/tools/`):**
  - The tool line of a recorded `chrome__play` shows a small player over the frames: play/pause, a scrubber, frame number, time and the watched values of the current frame.
  - The frames are read through a new command `recording_frame(chat, recording, n)`, with an `allow-recording-frame` entry in `capabilities/default.json`.
  - No video file and no FFmpeg; a later phase can add exporting a recording as MP4.
- **Wording:**
  - `chrome__play`'s description, the system prompt's playtest paragraph and the sample playtest skill: for anything fast (a swing, a hit, a jump), record once (`record`). Read the numbers and the busiest moments, then use `chrome__frames` for the frames that settle it, close up with `around`. Don't replay the same scene just to re-time frames.
  - The same goes in `extension/README.md`.
- **Docs:** PROGRESS.md and ARCHITECTURE notes in `crates/oxide-agent/src/recordings.rs`.

**Tests:**
- **Vitest (extension):**
  - The stepped clock advances exactly `1000/fps` per frame, runs queued callbacks with that time, restores the real clock continuing from game time, and falls back to live when no callback comes.
  - `at`, key holds and `until` count in game time when stepped.
  - The watches are read once per frame, with the frame's time.
  - The 600-frame and 20 s caps.
  - Frames are sent in batches; a partial recording is reported.
- **Rust:**
  - Saving frames and `index.json`; the motion score on known images.
  - The busiest-moments summary picks the spans of a planted change.
  - `chrome__frames` selection by time span with `every` and `count`, by frame list, and `max`.
  - `around` as a fixed point and as a watched point; clamping at the edges.
  - Labels; errors for an unknown recording or empty span.
  - Recordings deleted with their chat, and the 1 GB cap.
  - The `chrome__play` result text for a recording.
  - The description, prompt and skill wording.
- **Frontend (Vitest):** the player steps through frames with the right time and values (fake backend), and the capability entry exists (`acl.rs` tests).
- **Real Chrome** (ignored test in `crates/oxide-bridge/tests/real_chrome.rs`):
  - A page whose box moves 10 px per animation frame, recorded at 30 fps for 1 s with `clock: "stepped"`, gives 30 frames 33 ms apart, and each frame's watched x matches the box's position in its picture.
  - The same page with `clock: "live"` gives frames with increasing times.

**Exit (manual, on Windows):**
1. Reload the extension in `chrome://extensions` (0.1.14) and restart Oxide.
2. In a new Emberfall chat, ask: "Record the skeleton's attack and check that its sword swings forward." The model records once (`record`, stepped clock). From the numbers it finds when the attack happens and asks `chrome__frames` for a few close-ups of that span. It decides in about 3 playtests or fewer, with no downloads or camera changes.
3. Open the recorded `chrome__play` call in the transcript and scrub through the recording: frames, times and values match what the model reported.
4. While the game runs with the stepped clock, a 2 s key hold moves the hero as far as 2 s of normal play does, and the game runs normally after the playtest.

### Phase 46h — Sharp recorded close-ups; motion near the point; nudges toward recording
Requested by the user on 2026-12-16, after the two Phase 46g exit-check chats in Emberfall (Strata `qwen4-35b-a3b-ud-q4_k_xl`, exports in `C:\AI Apps\Emberfall\oxide.logs`): "Skeleton Attack Animation Debugging" (unprompted) and "Filming skeleton attack close-ups" (told to use `record` and `chrome__frames`).

**What happened:**
1. **Unprompted, the model never used `record` (8 playtests, 810K input tokens).**
   - It built its own recorder: an eval step installed a `requestAnimationFrame` loop that pushed the arm angle and blade position into `window.__samples`. That run caught a real attack: the arm reached +2.0 rad, and the blade moved 0.21 m toward the hero. But it took no pictures.
   - Then it posed the arm by hand (`arm.rotation.x = …`). In one run all the poses were setup evals, which run before frames start, so every frame showed only the last pose.
   - Its report misread its own numbers ("dz +0.26, the hero is in +x"; the hero is in −x) and described frames that its thinking said it couldn't make out.
2. **Prompted, the mechanics worked, but the close-ups were useless.**
   - What worked: five recordings on the stepped clock, each frame exactly 33.3 ms of game time and about 3 s real time per recording. `chrome__frames` by span, by number and with `around`. The error for an unwatched `around` expression led the model to add `game.debug.screen(...)` to `watch` and record again.
   - Why the close-ups were useless: the skeleton is about 40 page pixels tall. The model recorded with `max_side: 960`, so frames held 0.75 recording pixels per page pixel on a 1.5× screen. A 120-page-pixel crop was therefore about 90 stored pixels, blown up to a 320-pixel cell.
   - The verdict contradicted itself: the table says the arm swings "down/forward toward the hero", and observation 1 says it "seems to swing backwards".
   - Phase 46f's live close-ups use the screen's full resolution. Recorded ones are cut from frames that were already shrunk.
3. **"Busiest moments" didn't help.** The motion score covers the whole frame, and torch flicker filled every span ("the picture changes most"); the small swing didn't stand out.
4. **5 recordings instead of about 3:** two lost to setup mistakes (the hero took damage, `god` came late), and one because `around` needs a watched point.

**Clean-room:** Oxide's own feature and wording.

**Tasks:**
- **Recorded close-ups (extension 0.1.15; `extension/src/record.ts`, `play.ts`, `watch.ts`):**
  - `record.around`: a CSS selector or a page-point expression, resolved by the shared `locate()` like `frames.around` (Phase 46f). It is read at every recorded frame, in the same task as the watches. `record.size`: 80–1200 page pixels, default 320.
  - With `record.around`, each recorded frame is a close-up taken with `Page.captureScreenshot`'s `clip` at the device's scale (46f's `closeupClip`). It is not shrunk by `max_side`, which only caps a side larger than itself.
  - A point that can't be found gives that frame as the full viewport (scaled by `max_side`), with a timeline note once per reason, as in 46f.
  - Each recorded frame carries its point (`at`, page pixels) and its clip (`clip`, a page-pixel rectangle; none for a full frame).
  - Each `record_frame` batch carries the viewport (page size, dpr), so Oxide can map page pixels to recording pixels while it saves.
  - `frames.around` given together with `record` is taken as `record.around` (with `frames.size`), since models reach for it from 46f.
  - The live clock gets the same close-ups. Screencast frames are full frames, so with `record.around` the live clock takes `captureScreenshot` clips instead, at most at `fps`, timed by real time.
- **Storing and `chrome__frames` (`crates/oxide-agent/src/recordings.rs`):**
  - `FrameEntry` gets optional `point` and `clip`; `Index` gets `around` and `size` (serde default, so old recordings still read).
  - A close-up recording's frames come back as recorded when `around` isn't given.
  - `around` on a close-up recording crops inside the clip (page → clip pixels). A point outside the clip gives the frame uncropped, with a note.
  - `around` may also name the recording's own `record.around` expression (its stored point is used), or `"point"`.
  - **Low-resolution note:** when a picture's side holds fewer than 200 stored pixels, the text says so ("only N recording pixels across: record again with record.around for sharp close-ups at screen resolution, or a larger max_side"). No upscaling.
- **Motion near the point (busiest moments):**
  - When frames have a point (`record.around`, or a watched value that is a page point inside the viewport), the motion score is worked out on the square of `record.size` (default 320) page pixels around that frame's point. A close-up's own picture already is that square.
  - The summary then says "motion near “<expr>”".
  - When whole-frame motion is spread evenly (the top span's score is under twice the median frame's), the summary says so ("the whole picture changes about evenly: lights or particles? Watch a point, or record with record.around") instead of listing flicker spans.
- **Nudges toward recording (`chat.rs`, `with_result_hints`, the extension's result):**
  - **A hand-made recorder:** a `chrome__play` without `record` whose eval code calls `requestAnimationFrame` and pushes into an array or a `window.__…` list. Its result gets: "This run sets up its own per-frame sampler. chrome__play's record does that for you, with a picture per frame: {"record": {"fps": 30, "duration_ms": 2000}, "watch": [ … ]}, then chrome__frames." The watch list is filled in from the expressions the sampler reads when they can be found; otherwise it's left as a placeholder.
  - **Frames after setup only:** when frames are asked for and every step is a setup eval, the extension's result says that all frames show the end state (setup evals run before frames start). It suggests putting a `{"wait": 200}` between the changes, or recording.
  - **The 8-playtest reminder** (`unchanged_playtests_nudge`) adds, when no `chrome__play` in the reply used `record`: "For something fast, record it once (record) and look with chrome__frames instead of playing it again." The 25th-reminder precedence stays.
- **Wording:** `chrome__play`'s description and schema (`record.around`, `record.size`), `chrome__frames`' description, the system prompt's playtest paragraph, the playtest skill and `extension/README.md`: to look closely at something small or fast, record with `record.around` set to the game's screen-point helper; recorded close-ups are sharp, and crops of full frames aren't.

**Tests:**
- **Vitest (extension):**
  - The `record.around` clip is worked out per frame at device scale and not shrunk by `max_side`.
  - A failed point gives a full frame with the reason once.
  - `frames.around` with `record` becomes `record.around`.
  - The setup-only frames note.
  - Batches carry the viewport.
- **Rust:**
  - A close-up recording's index keeps point, clip, around and size; old index JSON still reads.
  - `chrome__frames` on a close-up recording: no crop by default; `around` crops inside the clip; a point outside the clip gives the frame uncropped with a note.
  - The low-resolution note at its threshold.
  - Local motion finds a small planted change near the point while a big flicker elsewhere is ignored.
  - The "about evenly" note.
  - The hand-made-recorder hint: given for an rAF sampler, not for a run with `record`, and not for a plain eval.
  - The 8-playtest reminder mentions `record` only when no recording was made in the reply.
  - The description, prompt and skill wording.
- **Real Chrome** (ignored test in `crates/oxide-bridge/tests/real_chrome.rs`): a page with a 20×20 box moving 1 px per animation frame and a big flickering area elsewhere, recorded at 30 fps for 0.5 s with `record.around` on the box. Expect:
  - frames that are squares of `size × dpr` device pixels with the box in the middle;
  - each frame's stored point matching the box;
  - busiest moments saying "motion near" and not naming the flicker.

**Exit (manual, on Windows):**
1. Reload the extension in `chrome://extensions` (0.1.15) and restart Oxide.
2. In a new Emberfall chat, ask: "Record the skeleton's attack and check that its sword swings forward." Expect:
   - The model records, by itself or after the hint, with `record.around` set to `game.debug.screen(...)` on the skeleton.
   - In its close-ups the sword is clearly visible.
   - Its verdict agrees with the numbers.
   - About 3 playtests or fewer.
3. Scrub the recording in the transcript: the player shows the sharp close-ups.
4. Phase 46g's check 4, if not done yet: under the stepped clock, a 2 s key hold (or 2 s of walking to a click) moves the hero as far as 2 s of normal play, and the game runs normally afterwards.

### Phase 47 — Playtests that stay honest: a held clock between calls, clicks that say where they land, a claim check
Requested by the user on 2026-12-17, after six Emberfall milestone chats (M11b–M11f, Strata `qwen4-35b-a3b-ud-q4_k_xl`, exports in `C:\AI Apps\emberfall\oxide.logs`) were reviewed one by one. The game work mostly landed; the playtests and the write-ups around them didn't. Every fix below is game-agnostic.

**What happened:**
1. **The world kept running between `chrome__play` calls.** In M11c, M11e and M11f the hero walked into a skeleton's aggro range in one call, and the model then thought for 4–40 s before the next call. The skeleton hit or killed him in that gap, every time. No fight from a fresh load was ever measured. The model blamed "balance" ("~1 s engaged") twice before the cause was found.
2. **Clicks landed on the HUD without anyone noticing.** In M11b about 30 click steps on floor points landed on the bottom bar's orbs once the camera had followed the hero (the timeline said only "click at 1386,565"). In M11c a click meant for a skeleton landed on the potion slot and drank a potion. The prompts asked the model to check `document.elementFromPoint` by hand before each click; it did that for one click out of many.
3. **`until` steps that waited for nothing passed as proof.** M11d's "5 of 5 clicks set attackTarget" used `until: target set || … || !attackTarget`, met after 1 ms in every run, so no fight was watched. M11d's pause test read a value while still paused. Each run's timeline said "met after 1 ms", and nothing pointed out what that meant.
4. **Claims went into MILESTONES.md that no tool result showed:**
   - an "unfrozen" click test that was frozen, with `attackTarget` set by an eval (M11b);
   - a "stuck at a wall" bug that didn't exist: the clicks were inside a wall, because tile numbers were mistaken for metres (M11b), and the "fix" slid the hero at up to 40 m/s (M11b follow-up);
   - "3 misses, re-picked until the canvas" that never happened in that chat (M11e), then moved to another chat where nothing was re-picked either (M11f);
   - "one call that clicked the body and watched the fight", whose calls held no body click (M11f).
5. **The user's exact steps were rewritten.** M11f was told: one call with click floor → until visible → click body → until the fight ends; both of its calls stopped after "until visible". M11e reordered a proof (press, pause, release) into pause-first, which the old buggy code would also have passed, and threw away the first run, which had actually proved the fix.
6. **The 20 s per-call cap split walks and fights over several calls**, which made point 1 worse.
7. **The window was 1280×529 page pixels** (the user's Chrome window). A short window put east-bound floor points under the HUD and enemies off screen until they were nearly in range. Oxide can't resize the user's window, but it can emulate a viewport for the playtest tab.

(Not a problem: previews already send `Cache-Control: no-store`. M11d's "the `?fresh=2` page ran cached modules" was a wrong guess and needs no task.)

**Clean-room:** Oxide's own features and wording.

**Tasks:**
- **A held clock between calls (extension 0.1.16; `extension/src/record.ts` `installClock`, `extension/src/play.ts`, `extension/src/background.ts`; `crates/oxide-agent/src/tools/chrome.rs`):**
  - A new `chrome__play` argument `hold`: `"auto"` (default), `true` or `false`. With `true`, or with `"auto"` on a page whose stepped clock gets animation callbacks (the same test as Phase 46g's fallback), the call **ends with the page's clock held**: the stepped clock from 46g stays installed and stops advancing, so `requestAnimationFrame` loops, `performance.now` and `Date.now` stand still.
  - The next `chrome__play` on that tab **releases the hold at its start**, before its first timed step, continuing from the held game time, so nothing jumps. Setup evals run while still held.
  - The hold is also released when the reply ends, on `chrome__navigate` (including `reload`), when the tab closes or the bridge disconnects, and after **10 minutes** as a safety net. A released hold puts the real clock back as 46g's end-of-run does.
  - `setTimeout`/`setInterval` and audio keep real time while held (as in 46g); the description says so.
  - The result's first lines say: "The page's clock is held at game time X s until your next chrome__play (hold: false to let it run)." The next result says how long the hold lasted in real time.
  - A recording (46g) and a hold work together: a recorded call ends held.
  - Chrome tools that only read (`chrome__get_console`, `chrome__frames`, page text) don't release the hold.
  - **A hint when time passed unheld:** if a `chrome__play` ran with `hold: false` (or on a page where `"auto"` found no callbacks) and a watched value from the end of the previous call differs from the same expression's first reading in this call, the result says: "<expr> changed between your calls (A → B in N s of real time): the page kept running while you were thinking. Use hold, or do the whole sequence in one call."
- **Clicks that say where they land (`extension/src/play.ts`, a new `extension/src/hit.ts`):**
  - Before every mouse step (`click`, `mouse_down`, `mouse_up`, `move`, `wheel`), the extension finds the element at the point (`document.elementFromPoint` in the page, honouring `pointer-events`) and the timeline names it: "click at “expr” → at 1386,565 on #orb-frame (inside #life-orb)". An element without an id is named by tag and its nearest ancestor with an id or class, e.g. "div.orb-frame in #bottom-bar".
  - A new optional per-step key `on` (CSS selector), and a call-level default `"click_on"`: when the element at the point is not that element or inside it, the step is **skipped** with "skipped: the point is on #orb-frame, not #game-canvas". The model can then pick another point. A skipped click counts as a timeline note, not an error.
  - Without `on`: if an expression-based mouse step lands on an element other than the one under the call's first expression-based click (usually the canvas), the result adds once: "N clicks landed on something other than <first element> (#orb-frame ×3): set click_on to skip those."
  - `move` steps used for hovering are named but never skipped by `click_on` (only `on` on that step skips them).
- **`until` that waited for nothing (`extension/src/play.ts`):**
  - When an `until` is true at its **first** check, the timeline says "already true when the step began (it waited for nothing)" instead of "met after 1 ms". When every `until` of a call was true at its first check, the result's summary adds one line: "No until in this run waited: check that their conditions can be false at the start."
- **Longer calls (`extension/src/play.ts` `MAX_MS`, `chrome.rs`):** a call may take up to **60 s** when it has no recording (a recording stays capped at 20 s and 600 frames). The bridge's request timeout grows to match. The error for a call that's too long names both caps.
- **A playtest viewport (`chrome__play` argument `viewport`, Settings → Browser):**
  - `viewport: {"width": 1280, "height": 800}` emulates that page size for the tab (`Emulation.setDeviceMetricsOverride`, keeping the device's scale), from the start of the call until the reply ends or the tab navigates. The first line's viewport text reports it.
  - A setting "Playtest viewport" (off by default; width and height) applies it to every `chrome__play` that doesn't pass its own. When the user's real viewport is shorter than 640 page pixels and the setting is off, the first result of a reply adds once: "The page is only N px tall: fixed UI covers more of it, and things near the bottom edge go off screen. viewport: {width, height} gives a taller page for the playtest."
- **A claim check before a box is ticked (`crates/oxide-agent/src/chat.rs`, a new `crates/oxide-agent/src/claims.rs`):**
  - **Trigger:** an `edit_file`/`write_file` on a Markdown file that adds a ticked box (`- [x]`) or a line with "proven", "proof", "verified" or "passes" (case-insensitive), in a reply that ran at least one `chrome__play`.
  - **A hint in that tool's result** (since 2026-12-22 only when a claim reviewer is chosen, so off by default): "You just wrote a result. Before you finish, list each claim with the playtest line that shows it (call number and timeline line or watched value). Mark any claim without one as Not tested, and fix the file."
  - **A review by another model (optional; Settings → Models → "Claim reviewer", default off, any model the user has, e.g. a cloud model while the chat runs a local one):**
    - When the reply ends and the trigger fired, the reviewer gets the user's message, the text the reply added to those files, and the reply's `chrome__play` calls (their steps and their timelines, compacted the way Phase 13b compacts tool results, at most ~30K tokens).
    - It is asked for a short JSON list: each claim it can't find support for, with why. It also checks the user's own steps: when the user's message holds numbered steps or a fenced JSON block with `"steps"`, it lists any step no call carried out, or carried out in another order.
    - The findings are shown under the reply as a collapsible "Claim check: N claims to look at" (or "Claim check: nothing to look at"). When there is at least one finding, they also go back to the chat model as a queued note (Phase 30's mechanism), so it fixes the file or says why the claim holds, in one more turn. At most one review per reply.
    - The reviewer's cost and time show in the reply's usage line (Phase 46f) as their own entry.
- **The user's exact call:** when the user's message contains a fenced JSON block with a `"steps"` array, the first `chrome__play` in the reply whose steps don't contain those steps in that order (step kinds and expressions, whitespace ignored) gets a hint: "The user gave an exact chrome__play call; this one differs (missing: click “…”, until “…”). Run theirs as written unless it fails." The hint is given once per reply.
- **Wording (`chrome__play`'s description and schema, the system prompt's playtest paragraph, the sample playtest skill, `extension/README.md`):**
  - End a call with the clock held (the default for games) and do a fight, a chase or anything else timed **inside one call**: click, wait until, click again, wait until it's over.
  - Set `click_on` to the game's canvas when clicking floor points or enemies.
  - An `until` that is already true at the start proves nothing.
  - When the user asks for a run from a fresh load, do it **before** changing any file, so the playtest budget isn't spent first.
  - Write a result only with the playtest line that shows it; anything else goes under Not tested.
- **Docs:** PROGRESS.md; notes in `extension/src/hit.ts` and `crates/oxide-agent/src/claims.rs`.

**Tests:**
- **Vitest (extension):**
  - The hold: a call ends with the clock stopped; time doesn't move while held; the next call releases it at its start and continues from the held time; release on navigate, on disconnect and after the safety timeout; `hold: false` leaves the real clock; `"auto"` holds only when callbacks came.
  - Hit names: id, class with an ancestor, and plain tags; `pointer-events: none` layers are passed through.
  - `on` and `click_on` skip a mismatched click with the reason and let a matching one through; hover `move` steps aren't skipped by `click_on`; the "landed on something other than" summary.
  - `until` true at its first check gives the "waited for nothing" note, and the summary line when all were.
  - The 60 s cap without a recording; the 20 s cap with one.
  - `viewport` emulation is applied and reported.
- **Rust:**
  - The hold text in the result and the "changed between your calls" hint (given when a watched value differs across calls without a hold; not given with a hold or for a different expression).
  - The claim-check trigger (a ticked box or "proven" in Markdown after a `chrome__play`; not for code files, and not in a reply without playtests) and its hint text.
  - The reviewer: the request it builds (user message, added text, compacted calls, the 30K cap); parsing its JSON; findings shown and queued as one note; no review when the setting is off; at most one per reply.
  - The exact-call hint: given for a call missing or reordering the user's steps; not given for a call that contains them (extra steps allowed); once per reply.
  - The short-viewport note, once per reply, only when the setting is off.
  - The description, prompt and skill wording.
- **Frontend (Vitest):** the "Claim check" block under a reply (with and without findings), the two new settings (fake backend), and any new command's capability entry (`acl.rs` tests).
- **Real Chrome** (ignored test in `crates/oxide-bridge/tests/real_chrome.rs`):
  - A page whose box moves 10 px per animation frame: a call ends held; 3 s later the box's x is unchanged; the next call's first watch reads the same x, and the box moves again after its start.
  - A page with a fixed overlay over part of a canvas: a click step with `click_on: "canvas"` on the overlay is skipped with the overlay's name; one on open canvas goes through.

**Exit (manual, on Windows):**
1. Reload the extension in `chrome://extensions` (0.1.16) and restart Oxide.
2. **Hold:** in an Emberfall chat, ask the model to walk the hero to about (44, 8), stop, and wait 30 s before its next call. The next call's first readings show the hero, the skeletons and their life exactly as the previous call left them, and the result says how long the hold lasted.
3. **Clicks:** ask for a click at the life orb's centre with `click_on: "#game-canvas"`: the timeline says it was skipped and names the orb. Without `click_on`, the timeline names the element it landed on.
4. **The fight:** paste the M11g prompt (written in the review of M11f; it holds an exact `chrome__play` call for the fight with the skeleton near (54, 12)). The model runs the call as written, the fight ends inside it, and the result reports the skeleton's life falling and the hero's life at the end. Whether the hero wins doesn't matter; the measurement does.
5. **Claim check:** with the "Claim reviewer" set to a cloud model, let the model tick the milestone. A "Claim check" block appears under the reply. Any finding it lists is either fixed in MILESTONES.md or answered in the next turn.
6. **Viewport:** set "Playtest viewport" to 1280×800; a playtest's first line reports 1280×800 page pixels, and the game draws to that size during the reply and goes back to the window's size afterwards.

**Built (2026-12-17):** as planned, with the deviations in PROGRESS.md's Phase 47 section (the hold and between-calls texts come from the extension; the hold comes before the call's last frame and reading; the findings are a content block of their own; the viewport setting is under Settings → Chrome).

### Phase 48 — File tools that make commands unnecessary
Requested by the user on 2026-12-18, after an approval card for `(Get-Content src\entities\cloak.js).Count` (the safety check didn't answer within 60 s). A review of all 122 `run_command`/`run_python` calls in the user's Oxide database showed what the file tools couldn't do: read `.glb` models (~34 scripts), list sizes and dates (~30), search with regular expressions or read the end of a file (~17), crop and zoom into images (~16), copy files (~8) and count lines (4).

**Tasks (`crates/oxide-agent/src/tools/files.rs`, a new `tools/gltf.rs`):**
1. `read_file` on `.glb`/`.gltf`: a summary (scene tree with transforms, meshes with vertex counts and POSITION bounds, skins with joints, animations with their length, materials); `raw: true` gives the JSON, paged.
2. `read_file` on images gives the size in pixels; `region: [x0, y0, x1, y1]` and `scale` (1–4) give a PNG close-up.
3. `search_files` `regex: true`; `read_file` `tail: N`.
4. `read_file`'s first line always gives the line count; a name-only `search_files` lists line counts of text files.
5. `list_dir` shows when files changed.
6. `copy_file` (files and folders, inside the shared folders, never overwriting; runs like `move_file` in Auto).
7. Wording: `run_command`, `run_python` and the shared-folders prompt name the new abilities; a path outside the shared folders says the user can add the folder.

**Tests:** Rust unit tests for each (a GLB built in the test, a PNG close-up, regex, tail, line counts, list dates, copies and the Auto route); Vitest for the `copy_file` headline.

**Exit (manual, on Windows):** in a chat with `emberfall` shared: the line count of `src\entities\cloak.js`, the bones and height of `hero.glb`, a close-up of part of a screenshot and a backup copy of a file are all done with file tools, without a command or a card.

**48b (2026-12-18, from the exit check):** the glTF summary gives the scene's bounds in world units (whole scene and each root, following node transforms; height along y), so a model's height is read, not worked out.

### Phase 49 — Simpler permissions: what the AI may use, and how much it asks
Requested by the user on 2026-12-20: the AI shouldn't run Python or PowerShell unless he turns them on for a chat, a project or a Utility App (all kinds, or limited as now), and the permission settings — the Manual/Auto mode, Tool Checks per chat and project, and many switches in Settings — should be simpler. His decisions: keep Manual but make **Auto the default**; grants at chat, project and Utility App level only (no "everywhere" for single tools); **PowerShell and Python Off everywhere** by default. Full plan in the project doc `claude/PHASE49-PLAN.md`.

**The model:** each chat answers two questions: **what the AI may use** (seven capabilities: web, browser, Chrome, computer, sandbox, shell, Python; levels set for new chats in Settings, for a project on its page, for a chat in the composer's permissions menu; the narrowest wins) and **how much it asks** (Auto or Manual). Off means the model doesn't get the tools. Shell and Python are Off, Limited (each command or script is checked or asks, as before) or Full (runs inside the shared folders without asking; deleting, downloading or installing, Python starting programs, and paths outside still stop). Full only for a project or a chat.

**Tasks:** capabilities in `oxide-core` (`capability.rs`) with the resolver and a one-time settings migration; `project_capabilities` (migration 0022) and the chat's own levels in its `ChatTools`; Off removes tools and the system prompt says what is off; `request_capability` asks the user on a card (for this chat / this project / no); Full and Limited in `auto_route` and Manual; the composer's permissions menu; the project page's Permissions; Tool Checks becomes "Allowed in this chat"; Settings → Permissions becomes the defaults with an Advanced fold; Capabilities pages keep setup only; Plugins gets "Runs without asking" per connector; `GrantLevel::Everywhere` goes (connectors allowed everywhere become trusted connectors).

**Exit (manual, on Windows):** see `claude/PHASE49-PLAN.md`: after the update Auto and Shell/Python Off; a new chat answers from file tools with no `run_command` offered; a request card turns the shell on for a chat; Full on the Emberfall project runs `node --check` and `Get-ChildItem` without a card while `Remove-Item` and `Invoke-WebRequest` still stop; another project still has it Off; Manual with Full; a trusted connector; a Utility App's own capabilities.

### Phases 50–52 — Creative Studio, Game Creator and the Oxide Game Runtime (overview)
Requested by the user on 2026-12-21: a **Creative Studio** menu that holds the Utility Apps and a new **Game Creator**, which works with the Blender MCP server. His first idea was an engine on `wgpu` inside Oxide's core. After a review of the Emberfall chats he chose this order: the menu, then a Game Creator on three.js, then a runtime the AI can control and inspect. A native engine comes after that, only if a game hits a real limit.

**Why this order (from the Emberfall chats):** drawing was never the problem. M6 took about 350 playtests and 126 M input tokens, mostly to click a moving enemy. M7 spent about 50 playtests on a hero created before its model had loaded. M11b–M11f lost fights in the gap between two calls. What was missing was control over time and a way to ask the game questions.

| Phase | Result | Needs |
|---|---|---|
| 50 | Creative Studio in the sidebar; a shelf of games that play inside Oxide | – |
| 51 | Game Creator: templates, a chat beside the running game, code, checkpoints | 50 |
| 51b | Scene tree, scenes as data, a Blender asset library | 51 |
| 52 | The Oxide Game Runtime, and a measured trial on Emberfall | 50 (51b's scenes are optional) |
| 52b | Runtime tools for models (not built, see there) | 52, **and its trial passed** |

**Decisions for all of them:**
- **A game is an ordinary folder** of the user's: plain ES modules, no build step, playable in any browser without Oxide. Oxide never needs its own file format to open one.
- **A game belongs to a project** (`games.project_id`). Its chats are project chats, so linked folders (Phase 33), project permissions (Phase 49), instructions and memory work without a second system.
- **three.js** draws and **Rapier** (`@dimforge/rapier3d-compat`, Apache-2.0) does physics where a game wants it. Both are copied into the game's `lib/`, with their licences. Emberfall keeps its own tile collision.
- **Games never get Oxide's IPC.** They run in a frame on an origin of their own and talk to Oxide only through checked messages.
- **Not planned here:** a native player (Bevy or `wgpu`), 2D engines, multiplayer, audio generation in the workspace, store builds.

**Clean-room:** Oxide's own features, wording and templates. Template games use original names and simple shapes.

### Phase 50 — Creative Studio, and a shelf of games
**Goal:** one place for everything the user makes with Oxide, and Emberfall playable from it. It also answers the technical question the later phases rest on: can a game run inside Oxide's window safely?

**Tasks:**
1. **The menu:** the sidebar's **Utility Apps** entry becomes **Creative Studio** (`nav.studio`; Danish "Kreativt studie"), in the same place, to `/studio`. The page has two tabs: **Utility Apps** (the gallery as it is now) and **Games**. The last tab used is remembered.
   - Routes: `/studio/apps`, `/studio/games`. `/apps` redirects to `/studio/apps`; `/apps/:id` and `/apps/:id/build` stay as they are, so links and tests keep working. The entry is active on all of them. Title bar breadcrumbs say Creative Studio → Utility Apps → app.
   - Nothing about Utility Apps themselves changes.
2. **Games in the store:** migration `0023_games.sql`: `games(id, project_id, folder, entry, title, created_at, last_played_at)`, removed with its project; one row per folder. `Game` in `oxide-core` (`game.rs`); logic in a new `crates/oxide-agent/src/games/`.
3. **Add a game:** **Add existing game…** picks a folder. Oxide looks for `index.html` (else asks which page), reads the title from it, and suggests the project that already links that folder (Emberfall has one). If there is none, it makes a project and links the folder. **Remove from the shelf** says plainly that no files are deleted.
4. **The Games tab:** cards with the title, folder, project and last played, **Play**, and a menu (Open project, Open folder, Rename, Remove). A game whose folder is gone says so on its card. The picture on a card is the last frame Oxide captured, or an icon.
5. **Play inside Oxide** (`/studio/games/:id`, `GameFrame.tsx`): the game runs in a frame, with **Reload**, **Full screen**, **Open in browser** and a console drawer (errors first).
   - It uses the preview server (Phase 38). A game's mount lives as long as the game is open, not as long as a chat.
   - **An origin of its own:** `http://g-<game id>.localhost:<port>/…`, with the server's `Host` check extended to exactly the live game hosts. The server tries the last used port first. Otherwise every game would share one `localStorage`, and saves would vanish whenever Oxide restarts, since the port changes. Where a web view can't resolve `*.localhost`, use `127.0.0.1` and note the limit in the UI.
   - `tauri.conf.json`: `frame-src` gets the preview addresses, nothing else is widened.
   - The frame: `sandbox="allow-scripts allow-same-origin allow-pointer-lock"`. No capability is granted to remote origins.
6. **The game bridge** (`src/gameframe/bridge.ts`, built to one classic script): the preview server adds it at the top of `<head>` for game mounts only; the file on disk isn't touched. In this phase it sends the console, uncaught errors, failed loads and "first frame drawn" to the window, and captures the largest canvas when asked. Messages carry a per-load nonce and the origin is checked on both sides.
7. **A game that hangs:** try `while (true) {}` in a game early in this phase. If it freezes Oxide's window, Play moves to a webview window of its own, with the same bridge. Write the answer in PROGRESS.md, because Phase 51 depends on it.

**Tests:** the redirects, tabs and active states; adding, renaming and removing games, with files untouched; the project suggestion; the `Host` check with a game host, an unknown host and an old one; bridge injection only in HTML of game mounts, before the import map; nonce and origin checks; a frame that calls `window.__TAURI__` or `ipc:` gets nothing (as in Phase 8); `acl.rs`.

**Exit (manual, on Windows):**
1. Creative Studio replaces Utility Apps in the sidebar; an app opens, runs and can be edited as before.
2. Add `C:\AI Apps\emberfall`: Oxide suggests the Emberfall project. Play it with mouse and keyboard; compare its frame rate (F3) with Chrome.
3. Change an option in the game, restart Oxide, play again: the option is still set.
4. A syntax error in `src/main.js` shows in the console drawer with file and line.
5. The hanging game: Oxide stays usable and the game can be closed.

*Done 2026-12-22* (see PROGRESS.md; `ceaee66`, `6598a33`, every manual check passed, also in the installed v1.0.25). Deviations: the preview server uses the first free port of 47861–47868 instead of remembering the last one, so `frame-src` can name exact ports; WebView2's Local Network Access check is off for Oxide's windows, or the packaged app couldn't frame a game; a hanging game stays in its frame on Windows (it has a process of its own there), while macOS and Linux would need a window of its own.

### Phase 51 — Game Creator: a chat beside the running game
**Goal:** from "New game" to a playable first version in one place, with every step undoable.

**Tasks:**
1. **The workspace** (`/studio/games/:id`): the project's chat on the left; **Play | Code** on the right, resizable. A chat menu lists the game's chats and starts a new one (one milestone per chat works best). Reuse the App Builder's parts (`BuilderPage`, `CodePane`, `CodeEditor`), with the file source behind an interface so both use one implementation.
2. **New game:** name, folder and template. The folder must be empty or new.
   - **Empty scene:** renderer, lights, camera, a loop.
   - **Top-down action:** a character moved by mouse or keys, enemies that chase, a small map.
   - **Platformer:** run and jump on Rapier's character controller, platforms, goal and respawn.
   - Each is small and original, and follows the structure that worked in Emberfall: `src/config.js` for every number, `src/state.js` for one state object, systems with `init(game)` and `update(game, dt)`, all models loaded before any `init`, `window.game` with a few debug helpers. Each has `ARCHITECTURE.md` and `MILESTONES.md`.
   - Templates live in `game-templates/` and are compiled into `oxide-agent`; three.js and Rapier are shared by all of them and stored compressed. Record the installer's growth in PROGRESS.md.
3. **Plan first:** the first message in a new game's chat ("a tower defence in a swamp") makes the model write `DESIGN.md` and `MILESTONES.md` before code, and stop for the user's yes.
4. **What the model gets in a game's chat:** the project's file tools, as now, and one short system-prompt paragraph (which game, its page, where the rules are). The `game-assets` and `playtest` skills are offered from copies compiled into Oxide, unless the user has a skill of that name; his wins.
5. **`game_preview`** (a new tool, only in game chats): reloads the game in the frame and returns load errors, the console and a picture of the canvas. It covers "does it start, and what does it look like" without Chrome. It says that HTML over the canvas (a HUD) isn't in the picture. Real input still goes through `chrome__play`.
6. **The game follows the files:** after a reply that changed files, Play reloads. During a reply it shows "Files changed: Reload", so the user isn't thrown out of a game.
7. **Fix with AI** on console errors, as in the App Builder.
8. **Checkpoints:** one after each reply that changed files, and one before a restore, so a restore can be undone too. The builder's whole-copy checkpoints don't suit models and textures, so files are stored once by content hash under `<app data>\games\<id>\`. Left out: `node_modules`, `.git`, `_to_delete`, and files over 50 MB (listed in the UI). **Restore shows what will change first**, and only touches files the checkpoint knows; files made since are kept unless the user ticks them. A size limit (2 GB per game) drops the oldest.

**Tests:** each template starts without console errors and responds to input (real Chrome, ignored test); New game refuses a folder with files; `game_preview` with a good page, a broken one and no window; built-in skills yield to the user's; checkpoints (deduplication, exclusions, restore and undo, a changed binary file, files made since); the App Builder's own tests still pass on the shared parts.

**Exit (manual, on Windows, with the local Strata model):**
1. New game → Top-down action: it plays at once.
2. Ask for a small game idea: design and milestones come first; after a yes, milestone 1 is built and shows in Play.
3. Break it on purpose, use **Fix with AI**, then restore the checkpoint before the break.
4. Emberfall opens in the workspace with its existing chats.

*Done 2026-12-22* (`d230636`, every check green on Windows; the user passed every manual check; see PROGRESS.md). Deviations: the game is paused while Code is showing, because Chromium gives an invisible frame no animation frames, and is drawn under the code while `game_preview` looks; the folder is also kept before a reply's first change, so the user's own edits are in a checkpoint; Oxide itself refuses code before the plan, not only the prompt.

### Phase 51b — Scene tree, scenes as data and a Blender asset library
**Goal:** the user can see and point at what's in the game, and assets have a home.

**Tasks:**
1. **Scene tree, for any three.js game:** three.js announces every `Scene` and renderer to `window.__THREE_DEVTOOLS__` when that object exists (checked in Emberfall's r187: `three.core.js`, `three.module.js`). The bridge puts its own listener there before the game loads, so Emberfall needs no change. It sends a compact tree on request (id, name, type, visible, position, triangles, model file when known), at most 2,000 nodes; many equal children are grouped. If nothing is announced, the tab says why.
2. **The Scene tab:** the tree with search. Selecting an object draws a box around it in the game and shows its position, rotation, size and materials; clicking in the game selects, while a **Pick** button is on. **Ask about this** adds a small reference to the message (name, path, position, file), so "make this one taller" is clear.
3. **Scenes as data** (the templates; optional for other games): `scenes/<name>.json` with a version and a list of entities: `id`, `model` or `shape`, `position`, `rotation`, `scale`, `collider`, `tags`, `props`. The templates build their levels from it. Oxide checks it: unique ids, existing models, sensible numbers.
   - **`scene_edit`** for models: add, change, remove, duplicate, by id, all or nothing, with a clear error. The file stays readable JSON that `edit_file` can change too.
   - In the Scene tab, position, rotation and scale of such an entity can be typed in; the change is saved to the file and counts as a checkpoint. Objects created by code are read-only there. Drag handles in the game come later.
4. **The Assets tab:** every `.glb`/`.gltf` with a turning preview, size, triangles, height, animations (from `tools/gltf.rs`), and warnings: used by the code but missing, not used anywhere, very heavy, origin not at the bottom, not near real-world size.
5. **Blender:**
   - The tab says whether the Blender connector is there and running, and links to Plugins if not. The server's name isn't assumed: it is recognised by its tools (as the `game-assets` skill describes).
   - **Make an asset…** and **Change this one…** put a prepared message in the composer (name, purpose, rough size, style from `DESIGN.md`). The work itself follows the `game-assets` skill, in the same chat.
   - When a `.glb` in the folder changes, its preview and warnings refresh, and the old version stays in the checkpoint. **Compare** shows old and new side by side.
   - **Place in scene** adds it through `scene_edit`; offered only for games with a scene file.

**Tests:** the tree from a scene made in a test page (grouping, the cap, a scene swapped at run time, no three.js); picking; scene file checks and each `scene_edit` operation; numbers typed in the tab reach the file; asset warnings on GLBs built in tests; the connector recognised under another name, and absent.

**Exit (manual, on Windows):**
1. Emberfall's Scene tab lists its hero, enemies and map; selecting a skeleton boxes it in the game; **Ask about this** with "how tall is it?" is answered from the reference and the GLB.
2. In a template game: **Make an asset…** a barrel in Blender, see it in Assets, place it, move it by typing a position, and find it there after a reload.
3. Change the barrel in Blender: Compare shows both versions, and the checkpoint brings the old one back.
4. With Blender closed, the tab says so.

*Done 2026-12-23* (see PROGRESS.md, also for six follow-ups from the user's tests). Deviations: the list of models has still pictures, and the selected one turns; the box around an object is drawn over the page, not into the scene, so nothing in the game changes; a model's file is found by the vertex counts and bounds of its meshes, because three.js doesn't keep it; an entity without a model or a shape marks a place (starts, spawn points); colours of shapes are in `props`; a model exported by hand while the game runs shows at once in Assets, but in the game only after Reload.

### Phase 52 — The Oxide Game Runtime, and a trial on Emberfall
**Goal:** a small library that gives a game exact time, repeatable runs and answers to questions, then a measurement of whether it helps a local model. **Phase 52b starts only if the trial passes.**

**The library** (`game-runtime/`, TypeScript, built to one ES module `oxide-game.js` with types and no dependencies; MIT, since it ships inside the user's games). It works without Oxide and doesn't draw anything. A game keeps its own loop content and hands it over:

```js
import { createRuntime } from 'oxide-game';
const rt = createRuntime({
  state: game,                       // plain data is read; 3D objects, DOM and functions are skipped
  update: (dt) => runSystems(dt),    // called with a fixed step
  render: () => renderer.render(scene, camera),
  commands: { attack: (id) => …, walkTo: (x, z) => … },
  questions: { canReach: (a, b) => … },
  entities: () => [game.player, ...game.enemies],
});
rt.start();
```

**Tasks:**
1. **Exact stepping:** fixed steps of 1/60 s in live play (with a cap on catching up) and on demand: `rt.step(n)`, `rt.runUntil(test, maxMs)`, without drawing, faster than real time, and also in a hidden frame, where `requestAnimationFrame` stops. While held, nothing moves. `rt.after(ms, fn)` replaces `setTimeout` for game events.
2. **Repeatable runs:** a seed per run. During updates and input, `Math.random`, `Date.now` and `performance.now` come from the runtime, so a game full of `Math.random` (Emberfall uses it for loot, blocks and spawns) needs no rewrite. Input events and commands are logged with their step number, along with the page size and the `localStorage` the run started from.
3. **Moments:** `rt.moment(name)` stores the seed, the start and the log. Going back reloads the game and replays the log without drawing. No copy of the state is needed, which matters because Emberfall keeps state in many modules besides `game` (cooldowns, projectiles, animations, the cape).
   - A game may add `save`/`load` hooks for faster jumps. Rapier offers world snapshots for the physics part; test that a restored world continues exactly like the original before relying on it.
   - **Replays and tests never touch the user's saves:** they run on a test origin of the game (`g-<game id>-test.localhost`), with their own `localStorage`, filled from the moment. In Chrome, where a test page may share storage with normal play, the runtime keeps storage in memory during a replay.
   - After a code change a moment still replays, which is the best use of it: same inputs, new code. The result says whether the state at that point differs from before, and where first.
4. **Real input and commands are separate.** Commands call the game's own functions, for testing rules. Mouse and keyboard tests prove that clicking works. Every result says which kind was used, so one can't be reported as the other.
5. **Answers:** `rt.look(path)`, `rt.entities()`, `rt.near(id, distance)`, the game's own `questions`, and a **trace**: the game notes decisions with a reason, `rt.note('attack', { by, target, result: 'missed', because: 'out of range', distance, range })`. "Why didn't this hit?" is then a lookup. The last 2,000 notes are kept.
6. **Checks:** `rt.check()` returns findings with numbers: the same seed and inputs giving different states (the first differing path is named); failed or placeholder models; positions that aren't numbers or are off the map; entities inside walls, and spawn points, items or exits that can't be reached (when the game gives `walkable(x, z)`).
7. **`window.oxideGame`** exposes all this in development, so `chrome__play`'s `eval` steps can use it at once, with no new tool. `rt.start({ dev: false })` leaves it out of a finished game.
8. **Docs for models:** one page, `GAME-RUNTIME.md` (under about 1,000 words, tested examples), copied beside the library. The templates use the runtime from now on.

**The trial (before Phase 52b):**
- Work on **two copies** of Emberfall, never the original: A as it is, B with the runtime. Expected changes in B: `main.js` (its `systems` list already has the right shape), `debug.js` (commands), one `setTimeout` in `combat.js`, and notes in `combat.js`. Keep a list of what had to change; more than about 150 lines is a finding in itself.
- **Two tasks, three runs each per copy**, in new chats with the same local model, the same prompt and the same settings:
  1. *Measure:* from a fresh start, fight the skeleton near (54, 12) without healing. Who wins, how long does it take, and how much life is left? The right range comes from 20 scripted runs with different seeds.
  2. *Find:* the same planted bug in both copies (an attack that misses at some angles). Find it, fix it, show the fix.
- Counted per run from the chat's own usage: playtest calls, input tokens, minutes, and whether the answer is right.
- **It passes when** B's median playtest calls **and** input tokens are at most half of A's in both tasks, and B has at least as many right answers. The table goes in PROGRESS.md either way. If it doesn't pass, stop and decide with the user; 50 to 51b stand on their own.

**Tests:** stepping (exact counts, held, hidden, `runUntil` timing out); the same seed and log give the same state 100 times, another seed doesn't; replay with mouse, keys, wheel and commands; timers across a moment; a replay leaves the user's saved game unchanged; a moment after a code change names the first difference; state reading with loops, 3D objects and `NaN`; each check finds its planted fault and is quiet on a good level; the game plays without Oxide and without `window.oxideGame`; every example in `GAME-RUNTIME.md` runs.

**Exit (manual, on Windows):**
1. A template game and Emberfall's copy B feel the same to play as before (mouse, keys, speed).
2. In copy B: save a moment before the skeleton fight, go back to it three times: the fight ends the same way each time, to the same life points.
3. Change the skeleton's damage in `config.js` and replay: the result says where the runs part.
4. The trial's table, and the user's decision on Phase 52b.

*Built 2026-12-23* (see PROGRESS.md; the manual checks passed on 2026-12-23; the trial on 2026-12-24 did not: the runtime copy was better on every median, but not at half on all of them, so the user decided on 2026-12-24 to fix two traps it showed instead of building Phase 52b). Deviations: no test address: tests keep the page's storage in memory everywhere and run in a hidden copy of the page (`run()`), so the game on the screen goes on; no `save`/`load` hooks, since repeating takes about 0.3 ms a step in Emberfall; `smooth` draws three.js objects between two steps.

### Phase 52b — Runtime tools for models
*Not built: Phase 52's trial didn't pass, and the user chose a small fix instead (2026-12-24). The plan stays here in case it is taken up again.*

**Goal:** the trial's gains without hand-written `eval` code, and without Chrome. **Only after Phase 52's trial passed**; adjust this plan to what it showed first.

**Tasks:**
1. **Four tools, in game chats whose game has the runtime** (few, so a small model picks the right one):
   - **`game_look`**: state by path, entities, what is near something, the game's questions, the trace, and a picture of the canvas.
   - **`game_run`**: optional moment to start from, commands or input, then run for a time or until a condition, with watched values. Returns the values with times, the trace of that stretch, and the state it ended in. The game is always held between calls.
   - **`game_moment`**: save, list, go back, compare two.
   - **`game_check`**: Phase 52's checks.
2. **Where they run:** in Oxide's game frame through the bridge (request and answer with a time limit, as the builder's `preview_request`). If the workspace isn't open, in a hidden frame. The model's run is separate from the user's: it never takes over a game he is playing. It uses the test origin from Phase 52, so his saves stay as they are.
3. **After file changes** the next call reloads the game first and says so. A result always names the run it belongs to.
4. **Honest results:** the claim check (Phase 47; off unless a claim reviewer is chosen) accepts `game_run` and `game_check` results as evidence, and knows the difference between a command and real input. Its texts cover "until was already true" and "commands were used, so clicking isn't tested". The playtest reminder counts these calls too.
5. **Permissions:** they run without a card, since they only reach the user's own game inside its frame. They can't open addresses or read files.
6. **The transcript:** a run shows its values as small charts with the pictures; **Open this moment** takes the user to it in Play.
7. **Wording:** the system prompt, the `playtest` skill and the templates' `ARCHITECTURE.md`: rules and numbers with `game_run`; clicks, HUD and feel with `chrome__play`. The runtime is offered for existing games as an ordinary request ("add the runtime to this game"), with a checkpoint first.

**Tests:** the tools are offered only where they work; each against a small fake game (a good call, a bad path, a timeout, a crash in the game, a hidden frame, a reload after changes); the user's running game isn't disturbed; claim check cases; the transcript view; real Chrome isn't needed for any of it.

**Exit (manual, on Windows, Chrome closed):**
1. Emberfall with the runtime (after a checkpoint and the user's yes): the trial's *Measure* task, now with these tools, needs no more calls than copy B did.
2. "Why did my last attack miss?" is answered from the trace, with the distance and the range.
3. `game_check` on a level with a walled-in item finds it.
4. While the user plays, the model runs its own test; his game isn't touched.

### Phase 57 — Project templates, and Phase 58 — GitHub for a project
Planned in `docs/PHASE57-58-PLAN.md` (2026-12-29).

---

## 4. Phase hand-off template (append to PROGRESS.md)
```
## Phase N — <title> — <date>
Status: done | partial
Done:
- …
Deviations from PLAN.md (and why):
- …
Known issues / TODO carried forward:
- …
Notes for Phase N+1:
- …
Verified: clippy ✅ tests ✅ typecheck ✅ lint ✅ tauri dev on Windows ✅
```
