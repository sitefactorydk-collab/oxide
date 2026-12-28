# Oxide

A desktop AI assistant for Windows, macOS and Linux, written in Rust on [Tauri v2](https://tauri.app) with a React + TypeScript front end.

Oxide works like the Claude desktop app: the same layout, chats and projects, artifacts, MCP connectors, agentic tasks in your folders, and browser and computer use. It talks to several model providers instead of one:

- **Anthropic**
- **OpenAI**
- **LM Studio** (local, `http://127.0.0.1:1234/v1`)
- **Strata** (local, `http://127.0.0.1:47831/v1`)
- any other **OpenAI-compatible** endpoint

Oxide offers only models with native function calling, so tools work the same with every model it lists.

Two things go beyond what the Claude desktop app offers:

- **[Utility Apps](#utility-apps):** small AI apps that run inside Oxide, with a builder for making your own.
- **[Local models](#local-models-first-class):** everything also works with models running on your own computer.

> Oxide is an independent project. It is not made by, affiliated with or endorsed by Anthropic. It was built clean-room from the Claude desktop app's visible behaviour and public specifications (MCP, `claude_desktop_config.json`, `.mcpb`). It uses its own name, logo and open-licensed fonts (Inter, Source Serif 4, JetBrains Mono) and contains no Anthropic code, assets or text.

New to Oxide? Start with the [Quick start](docs/guide/quick-start.md). The whole guide is in the app too, under **Help → User guide**.

## Utility Apps

Utility Apps are small, focused AI tools — a translator, an SEO helper, a plugin generator — that sit in **Creative Studio** in the sidebar, after Your library. Each one is a little React + TypeScript app with a simple form-and-result interface. It does one job well without you writing a prompt each time.

**What an app can use.** Apps call Oxide through a typed SDK (`oxide`). With it they can use most of what a chat can:
- text generation with streaming, images and PDFs as input, and JSON output that follows a schema;
- image, video and music generation;
- web search, reading web pages as Markdown, and crawling a site (respecting `robots.txt`);
- an agent that researches on its own with the app's model: it searches, opens and reads pages in your Chrome or with the browser agent, follows the Skills you name (such as a web-research skill), reports each step live, and returns its answer (as JSON if asked) with the pages it actually read;
- MCP connector tools;
- picking, dropping, zipping and saving files, and reading and writing in one folder you pick for the app;
- storage that belongs to the app.

**Safe by design.**
- Every app runs in a sandboxed frame on its own origin, with no access to Oxide's internals and no network of its own. All requests go through Oxide.
- Each capability (AI text, reading web pages, …) asks once per app.
- You can revoke a capability in the app's settings.

**Your models, per app.**
- An app uses your global defaults, or a text model and image, video and music endpoints of its own.
- A translator can run on a local model while an image tool uses a cloud one.

**Built in:**

| App | Category | What it does |
|---|---|---|
| Translator | Content | Texts and whole files (HTML, `.ini`, `.po`, JSON, XML, CSV, pictures, PDF) into any language, passage by passage; tags, keys and placeholders stay. Side by side, glossary, your own styles |
| Readability & Tone | Content | Measures how easy a page, text or Word file is to read (LIX, and Flesch for English), finds its tone and audience, and marks passages to improve, each with a rewrite to apply |
| Meta Tags | SEO | Titles and descriptions for a page, from its address or its HTML: shows the tags it has now, three suggestions as Google would show them, and the finished tags (Open Graph and X too) to copy |
| llms.txt | SEO | Reads your site, lets AI describe and sort its pages, lets you change everything, and writes `llms.txt` and `llms-full.txt` |
| SP Page Builder Addons | Code | Makes and edits SP Page Builder 6 addons as installable Joomla 5/6 plugins from a description and screenshots, in a folder you choose. Changes with AI are planned first and then made file by file; you see what changed line by line and can put back one file or all of it. **Checkpoints** keep the addon as it was before every change, also when you replace or delete it. A code editor with colours and find, checks with **Fix with AI**, one version number everywhere, and **Download ZIP** |
| Elementor Widgets | Code | The same for Elementor widgets as installable WordPress plugins (classic widgets for Elementor 3 and 4) |
| Plugin Creator | Code | The same for WordPress plugins, Joomla plugins (you pick the group) and modules, and Drupal modules. It checks what each system trips over: headers and manifests, files that are named but missing, namespaces. **Import ZIP** opens a plugin you have, to change it with AI or by hand |
| Table from Image | Code | Reads the tables in screenshots, photos and PDFs; correct the cells beside the picture, copy them for Excel, or save HTML, CSV, Markdown or JSON |
| SVG Creator | Design | Draws icons and graphics from a description or a reference, keeps every version, and saves SVG, PNG, React or CSS |

**Make your own.** **New app** opens a builder in the style of Google AI Studio's build mode:
- **Chat and preview.** You describe the app in a chat on the left, and a model writes it while **Preview** reloads live on the right.
- **Code.** **Code** shows every file in a highlighted editor, so you can change anything by hand.
- **Oxide's look.** New apps are made from the same parts as the built-in ones (light and dark, Stop, saved inputs, History). An app you made earlier keeps its own style until you ask for another one.
- **Self-checks.** The model can check the preview for errors and take screenshots of it to fix its own mistakes. **Fix with AI** sends an error back to it.
- **Checkpoints.** Every model turn and every save is a checkpoint you can restore.
- **Drafts.** An app stays a draft until **Save to Utility Apps**.
- **Skills.** The builder knows your installed Skills: ask it to make an app use one, and the app runs it through the agent.

**Share.**
- Clone any app (built-in ones too) to change it.
- Export an app as a single `.oxideapp` file and import it on another computer. Its capabilities are shown before it installs.
- **GitHub.** The builder's **GitHub** panel keeps an app in a repository: sign in (Settings → Accounts → GitHub), create a repository or link one, see the changed files with their diffs, and **Push changes to GitHub** with a message made from the builder's checkpoints. Changes made on GitHub come back with **Pull** as a checkpoint you can restore. **Import → Import from GitHub** installs an app from a repository (public ones need no sign-in). There is no git on your computer: Oxide uses GitHub's API, never force-pushes, and only pushes or pulls when you click.

## Games

**Creative Studio → Games** is a shelf for your web games. **Add existing game…** takes a folder with an `index.html`, suggests the project that already links it (or makes one), and changes nothing in the folder. **Play** runs the game inside Oxide with full screen, reload and a console drawer that shows errors first, with file and line. Each game has an address of its own, so its saves are kept apart. On Windows a game that hangs doesn't hang Oxide. On macOS and Linux it may, and saves made inside Oxide are gone when it closes; **Open in browser** has neither limit.

**New game** makes one from a template (an empty scene, a top-down action game or a platformer) in an empty or new folder: plain web pages with three.js, and Rapier for the platformer, no build step. Then you build it with AI while you play it:

- **The chat** sits beside the game; a menu lists the game's chats. In a new game the model writes `DESIGN.md` and `MILESTONES.md` first and waits for your yes.
- **Play | Code:** the game loads again when a reply that changed files ends. The model can look at it too (`game_preview`: errors, the console and a picture), and **Fix with AI** sends it the console's errors.
- **Scene** lists what is in a running three.js game, beside the game. Select something in the list, or turn on **Pick** and click it in the game: Oxide boxes it and shows its place, size, materials and model file. **Ask about this** puts a reference to it into your message. In games made from a template the level is a file, `scenes/level.json`: type a new position, rotation or scale and it is saved, with a checkpoint. Models change it with `scene_edit`.
- **Assets** shows the game's 3D models (`.glb`, `.gltf`) turning, with their size, triangles and animations, and says what looks wrong: missing, not used, heavy, an odd size, an origin that isn't at the bottom. With a connector for Blender (MCP for Blender), **Make an asset…** and **Change this one…** write the request for the AI, **Compare** shows a model beside its earlier version, and **Place in scene…** puts it into the level.
- **Exact tests:** new games run on the small Oxide Game Runtime (`lib/oxide-game/`, MIT; it works without Oxide too). `window.oxideGame` in the page can hold the game, step it, repeat a run from a saved moment, play a fight with twenty seeds in a hidden copy without touching your saves, and look for faults. `GAME-RUNTIME.md` beside it has the examples.
- **Checkpoints:** one after every reply that changed files. Restoring one shows first what will change, keeps files made since unless you tick them, and can be undone. They take at most 2 GB per game; files over 50 MB aren't in them. Removing a game from the shelf deletes its checkpoints, never its files.
- **GitHub**, beside Checkpoints, keeps the game in a repository: push what changed with a message made from your requests, and pull changes made on GitHub. Files only you changed stay; a checkpoint before the pull has everything as it was. Hidden files, what your `.gitignore` names and files over 25 MB aren't pushed. **Import from GitHub…** on the Games page brings a game from a repository into a new folder, linked to it; public ones need no sign-in.

## Local models, first-class

Oxide treats a model on your own computer as an equal to a cloud model, not a fallback:

- **LM Studio and Strata are built in**, and any other OpenAI-compatible server (Ollama, LocalAI, vLLM, …) can be added with its URL.
- **Tool calling is detected per model.** LM Studio reports it, and Strata is probed once. Every listed model can use tools, MCP connectors and agentic work.
- **Thinking controls** work where the server supports them. Strata, for example, gets an on/off switch.
- **Small context windows are handled:**
  - tool results are sized to the model's window;
  - old tool results are cleared, then long chats are compacted;
  - a "context full" answer triggers one automatic compaction and a retry.
- **Use local models where they fit:**
  - Auto mode's safety check (recommended, to keep costs down);
  - chat titles, memory and compaction;
  - a Utility App's own model;
  - image, video and music generation on a local OpenAI-compatible server.
- **No account needed.** Oxide stores everything in SQLite on your computer, and API keys in the system keychain. With only local models, nothing leaves your machine.

## Features

**Chat**
- Streaming replies, stop, retry, edit and resend with branches (‹ 1/3 ›), copy, pin, rename, archive, search, export to Markdown, JSON or HTML.
- Extended thinking with an effort control, where the model supports it.
- Attachments: images, PDFs, text and code files, by drag and drop or paste.
- Markdown with tables, maths (KaTeX) and highlighted code.
- Voice dictation through an OpenAI-compatible speech-to-text endpoint.
- Context management: a context meter, and automatic compaction of long chats and long agentic replies.
- Add something while Oxide works: type while a reply runs and press Enter. The note waits (edit or remove it), then the model reads it after its current step, or it goes out as the next message when the reply ends first. A note outranks the model's own plan: "stop doing that" stops it.

**Your library**
- One page for everything you made, with four tabs and one search field (Ctrl+F): **Recents** (chats and artifacts by day), **Artifacts**, **Chats** and **Scheduled**.
- Artifacts as cards with a picture drawn from the artifact itself, or as a list; filter by type, sort, and start a new one from a tile (document, slides, table, design, data, diagram, app).
- Chats with their project and newest artifact; filter by type and status, and select several to pin, move, archive or delete.
- Scheduled tasks, with templates to start from.

**Projects and memory**
- A Pinned section in the sidebar for projects and chats: a pinned project opens in place to its latest chats, rows move by drag or with Reorder and the arrow keys. Recents has a filter (status, last activity, grouping, order), and View all opens every chat in the library.
- Projects with their own instructions, context, scheduled tasks and permissions, each a row on the project's page that says what is set and opens a window.
- Context: files, text and linked folders in one window, with search, multi-select, drag and drop, and how much of the budget the files use. A small project's files go into every chat in full. Above the budget, chats get an index instead (each file's name, size and what it is about) and the model opens or searches the files it needs; pin a file to always include it in full. Upload a whole folder: Oxide shows what is in it first, leaves out tool folders, hidden files and files that may hold keys, and a second upload updates what changed.
- Save to project context: the model turns what a chat found out into a short Markdown note, you edit it and decide, and later chats in the project can use it. A note about the same subject is updated instead, and you see what changes.
- Folders linked to a project: every chat in it, old and new, can work with their files, without sharing them chat by chat. Unlink one under Context and it's gone from all of them; nothing on the disk changes.
- Optional memory across chats, which you can view and edit.

**Artifacts**
- A side panel with versions for Markdown, code, HTML, SVG, Mermaid and React.
- Artifacts run in a sandboxed frame that has no access to the app.

**Tools and connectors**
- MCP client for local (stdio) and remote (Streamable HTTP, OAuth) servers. It speaks both the 2026 stateless protocol and the older handshake.
- `oxide_config.json` uses Claude desktop's `mcpServers` format, so entries can be pasted in as they are, or imported from Claude desktop in one click.
- Desktop extensions (`.mcpb`) and Skills (folders with a `SKILL.md`). Models can create and edit skills, with your approval. **Always include** puts a skill's instructions into every chat, for models that forget to load it.
- A **Plugins** page (Ctrl+Shift+P) with everything models can use in one list: connectors, extensions, skills, plugin bundles and the built-in tools, each with its own switch.
- A connector catalogue: Oxide's suggestions and the official MCP Registry, added as hosted servers or npm, PyPI and Docker packages, with the exact command shown before a local server first runs. Remote servers sign in with Oxide's client metadata document where supported.
- Plugin marketplaces in Claude Code's plugin format: add one by its GitHub repository, then install a plugin's skills and MCP servers in one go, after a preview of what it adds and the commands it runs. Parts Oxide has no equivalent for (hooks, slash commands, agents) are listed, not run.
- Built-in web search (Brave, Tavily, SearXNG, or Anthropic's own) and web fetch.

**Agentic work**
- Folders you share with a chat, with file tools confined to them.
- Edit blocks: models change existing files (and artifacts, and apps in the builder) by replacing exact passages, so only those parts change, with a red/green diff in the chat. A whole-file rewrite is the fallback.
- A task list, and a session panel showing progress and what the chat used. A reply that stops while its task list still has open steps is nudged once to carry on.
- Managed Python (`uv`, installed on first use), shell commands (off by default, see Permissions), and a Docker sandbox per chat. In Windows PowerShell, a program's own exit code decides success, so tools like Docker that print progress to stderr aren't reported as failed. Finding files doesn't need a command: `search_files` takes several name patterns at once (`*.blend, *.fbx`), lists sizes and dates, and sorts newest or largest first, without asking for approval. The other file tools cover what used to need a command or script, also without approval: `read_file` gives line counts and the end of a file (`tail`), sums up glTF models (`.glb`, `.gltf`: scene tree, size in world units, meshes, skins, animations), and zooms into images (`region`, `scale`); `search_files` takes regular expressions; `copy_file` copies files and folders.
- A browser agent (Browser-Use) and a Chrome extension that lets Oxide act in your own browser. The tabs Oxide opens close when its reply ends (Settings → Capabilities → Chrome); your own tabs stay. Cookie and consent banners are hidden while Oxide works in a page (add your own rules in the extension's popup), and a link it can't click is opened by its address.
- Local previews and playtests: a model opens a page from a shared folder over `http://127.0.0.1` (`open_preview`), and plays it in your Chrome with real keyboard and mouse input (`chrome__play`): held keys, clicks and drags on a timeline, frames taken while it runs, and values read from the page, so it can test a game and say how it plays. Setup code runs before the clock starts, a run can wait until something on the page is true, and values watched every 100 ms come back as a short summary (start, end, min and max with times) that names sudden changes such as a respawn or a bounce. A setup step's result comes back in full (up to 1,500 characters), so a model can inspect the page in one run. Chrome shows its debugging bar while a playtest runs, and Oxide notices when Chrome connects or disconnects in the middle of a reply.
- Computer use: screenshots, mouse and keyboard, with a visible stop bar and Ctrl+Alt+Esc. Windows only for now.
- Scheduled tasks that run while Oxide sits in the tray.
- **Benchmarks:** pick a model and press Start. It works through 15 tasks with known answers on its own (files, a CSV, a long log, a puzzle, a web page, an email with a prompt injection), and Oxide scores what it actually left behind: accuracy, speed and reliability, on a leaderboard, with a list of possible bugs in Oxide itself that the runs turned up.

**Permissions**
- Each chat answers two questions: **what the AI may use** and **how much it asks**. Both are in the menu beside the model.
- **What the AI may use:** web search and fetch, the browser, Chrome, computer use, the sandbox, shell commands and Python. Set the defaults for new chats in Settings → Permissions, change them for a project on its page, or for one chat in its menu; the narrowest setting wins. Something that is off isn't offered to the AI at all, and it can ask you on a card to turn it on, for the chat or the project.
- **Shell commands and Python** are off by default. **Limited** checks (Auto) or asks (Manual) before each command or script; **Full**, for a project or a chat only, runs them inside the shared folders without asking, while deleting, downloading or installing, and paths outside the folders still stop.
- **How much it asks:** **Auto** (the default) works on its own and stops to ask when a command or script looks risky. Only shell commands, Python and scripts for a connector (not Blender's, whose connector has a safe mode of its own) that could do harm go to its two-stage safety check; it sees your messages and the tool calls, never the model's own text or tool results, and fails closed. Everything else runs, also connectors that send or change things and Chrome on websites, unless you put the tool under **Always ask** or set it to Ask. **Manual** asks before tools that change things.
- Approval cards can allow a tool **for this chat** or **for this project**; the chat's details panel and the project page list what's allowed, with remove buttons. A connector can run without asking in every chat from its Plugins page.

**Compact tool history**
- A reply's tool calls fold into one quiet summary line, which opens to compact rows.
- While a reply runs, a single status line shows the current step and the elapsed time.

**Media generation**
- Images, video and music from chats, through OpenAI-compatible endpoints, with a default model for each kind. Songs can be up to 10 minutes, with tempo, key, time signature and the lyrics' language set on their own. Images in a chat (yours or ones Oxide made) can be edited, with up to 10 images per edit ("put the dog from image 2 on the sofa in image 1").

**Utility Apps:** see [above](#utility-apps).

**Help**
- A User guide inside Oxide (Help → User guide, or Ctrl+K and “guide”), with search and buttons that open the right place. It works offline. On New chat, a line helps you connect a model when there is none.

**Desktop**
- Tray icon, a global quick-entry hotkey (Alt+Space), `oxide://` links, start at login, notifications.
- Light and dark themes. English and Danish.
- Settings in 13 pages and four groups, with search (Ctrl+F, English and Danish words): each setting is a row with a short explanation, longer ones behind **More**, and the destructive actions in a Danger zone at the bottom of their page. **Data & privacy** says plainly what leaves your computer.
- Report a bug or request a feature from inside Oxide (Help menu); see [below](#report-a-bug-or-request-a-feature).
- Updates install from within the app.

## Install

Download the installer for your system from [Releases](https://github.com/sitefactorydk-collab/oxide/releases/latest):

| System | File |
|---|---|
| Windows 10/11 (x64) | `Oxide_<version>_x64-setup.exe` (per user) or `.msi` (per machine) |
| macOS 11+ (Apple Silicon and Intel) | `Oxide_<version>_universal.dmg` |
| Linux x64 (Ubuntu 24.04 or newer) | `.AppImage`, `.deb` or `.rpm` |

The installers aren't code-signed:
- **Windows:** SmartScreen warns. Choose **More info → Run anyway**.
- **macOS:** right-click the app → **Open** the first time.

Then add a provider and its API key in **Settings → Models → Providers**. Local servers such as LM Studio need no key.

The Chrome extension comes with every installer; **Settings → Capabilities → Chrome** shows its folder and how to load it. It is also attached to each release as a zip.

## Build from source

**You need:**
- Rust stable (pinned in `rust-toolchain.toml`)
- Node.js 22
- The Tauri CLI: `cargo install tauri-cli --version "^2"`
- **Windows:** Visual Studio Build Tools ("Desktop development with C++") and WebView2 (included with Windows 11)
- **macOS:** Xcode Command Line Tools
- **Linux:** `libwebkit2gtk-4.1-dev libayatana-appindicator3-dev librsvg2-dev libxdo-dev libssl-dev`

**Then:**

```sh
npm install
npm run fetch-uv       # the uv sidecar for your platform
npm run extension      # builds the Chrome extension
cargo tauri dev        # run with hot reload
cargo tauri build      # installers for your platform
```

**Checks** (also run by CI on all three systems):

```sh
cargo fmt --all --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace
npm run typecheck
npm run lint
npm test
```

## Repository layout

| Path | What's there |
|---|---|
| `src-tauri/` | The Tauri app: windows, tray, commands, events |
| `crates/oxide-core` | Domain types |
| `crates/oxide-store` | SQLite storage and migrations |
| `crates/oxide-llm` | Provider clients (Anthropic, OpenAI-compatible), streaming, media generation |
| `crates/oxide-mcp` | MCP client, server manager, `.mcpb` |
| `crates/oxide-agent` | Replies, the agent loop, tools, approvals, permission modes, Utility Apps |
| `crates/oxide-bridge` | WebSocket bridge to the Chrome extension |
| `crates/oxide-pyenv` | Managed Python (`uv`) |
| `crates/oxide-sandbox` | Docker sandbox |
| `crates/oxide-computer` | Screen capture and input |
| `src/` | React + TypeScript front end (`src/bindings` is generated by tauri-specta) |
| `python/` | The browser agent (Browser-Use as an MCP server) |
| `extension/` | Chrome extension (MV3) |
| `utility-apps/` | The built-in Utility Apps |
| `benchmark/` | The benchmark kit: its tasks and test files (built into Oxide) and the command-line scorer |

## Report a bug or request a feature

In Oxide: **Help → Report a bug…** or **Request a feature…** (also in Settings → About, Ctrl+K, and
“Report this” on an error message). Describe it in your own words and, if you like, let your
model write it up; Oxide shows similar existing issues (a 👍 there helps more than a duplicate),
lets you view and untick what it attaches (version, system info, recent log lines, with your
user name, home folder, e-mail addresses and keys removed), and sends it as a public issue under
your GitHub account. Not signed in? It opens a pre-filled issue on github.com instead. In a chat,
“report this as a bug” works too: the model drafts it and you approve the whole issue first.
Settings → About → **My reports** lists what you sent and whether it's open or closed.

Or open an issue here directly with the bug report or feature request form.

## More

- [`docs/RELEASING.md`](docs/RELEASING.md): installers, signing, updates and the release workflow.
- [`docs/SECURITY.md`](docs/SECURITY.md): the threat model and how each boundary is protected.
- [`PLAN.md`](PLAN.md) and [`PROGRESS.md`](PROGRESS.md): the build plan, phase by phase, and its log.
- [`CLAUDE.md`](CLAUDE.md): conventions for contributors and coding agents.

## License

Licensed under either of MIT or Apache-2.0, at your option (as declared in `Cargo.toml`).
