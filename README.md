# Oxide

A desktop AI assistant for Windows, macOS and Linux, written in Rust on [Tauri v2](https://tauri.app) with a React + TypeScript front end.

**[Website](https://oxide.sitefactory.dk/)** · **[Download](https://github.com/sitefactorydk-collab/oxide/releases/latest)** · **[User guide](docs/guide/quick-start.md)**

![Oxide summing up a folder of order lists in a chat](docs/images/oxide-chat.webp)

Oxide works like the Claude desktop app: the same layout, chats and projects, artifacts, MCP connectors, agentic tasks in your folders, and browser and computer use. It talks to several model providers instead of one:

- **Anthropic**
- **OpenAI**
- **LM Studio** (local, `http://127.0.0.1:1234/v1`)
- **Strata** (local, `http://127.0.0.1:47831/v1`)
- any other **OpenAI-compatible** endpoint

Oxide offers only models with native function calling, so tools work the same with every model it lists.

Two things go beyond what the Claude desktop app offers:

- **[Utility Apps](docs/guide/apps.md):** small AI apps that run inside Oxide, with a builder for making your own.
- **[Local models](docs/guide/models.md):** everything also works with models running on your own computer.

> Oxide is an independent project. It is not made by, affiliated with or endorsed by Anthropic. It was built clean-room from the Claude desktop app's visible behaviour and public specifications (MCP, `claude_desktop_config.json`, `.mcpb`). It uses its own name, logo and open-licensed fonts (Inter, Source Serif 4, JetBrains Mono) and contains no Anthropic code, assets or text.

New to Oxide? Start with the [Quick start](docs/guide/quick-start.md). The whole guide is in the app too, under **Help → User guide**.

## What it can do

- **[Chats](docs/guide/chats.md)** with branches, attachments, voice, search and export. Long chats are summed up on the way, so they don't stop.
- **[Projects](docs/guide/projects.md)** with their own instructions, files, linked folders and permissions, and notes saved from chats.
- **[Your library](docs/guide/library.md):** everything you made in one place, and tasks that run on a schedule.
- **[Work in your folders](docs/guide/folders.md):** Oxide reads, writes and sorts files, and shows every change. Python, shell commands and a Docker sandbox when you turn them on.
- **[Web, Chrome and computer use](docs/guide/web.md):** search, a browser of its own, your own Chrome through an extension, and your screen (Windows).
- **[Plugins](docs/guide/plugins.md):** MCP connectors, `.mcpb` extensions, skills, and marketplaces in Claude Code's format.
- **[Pictures, video, music and speech](docs/guide/media.md)** through OpenAI-compatible services.
- **[Utility Apps](docs/guide/apps.md):** nine small AI apps, and a builder for your own.
- **[Games](docs/guide/games.md):** make web games with AI and play them beside the chat.
- **[Permissions](docs/guide/permissions.md)** that say what the AI may use and when it asks.
- **[Local models](docs/guide/models.md)** as equals to cloud models, with care for small context windows, and [benchmarks](docs/guide/models.md#compare-models) to compare them.
- **[Private](docs/guide/privacy.md):** everything is stored on your computer, keys in the system keychain. No Oxide account, no telemetry.

Light and dark, English and Danish. The full list with all the details is in [`docs/FEATURES.md`](docs/FEATURES.md).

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

- [User guide](docs/guide/quick-start.md): how to use Oxide, also in the app.
- [`docs/FEATURES.md`](docs/FEATURES.md): every feature in detail.
- [`docs/RELEASING.md`](docs/RELEASING.md): installers, signing, updates and the release workflow.
- [`docs/SECURITY.md`](docs/SECURITY.md): the threat model and how each boundary is protected.
- [`PLAN.md`](PLAN.md) and [`PROGRESS.md`](PROGRESS.md): the build plan, phase by phase, and its log.
- [`CLAUDE.md`](CLAUDE.md): conventions for contributors and coding agents.

## License

Licensed under either of [MIT](LICENSE-MIT) or [Apache-2.0](LICENSE-APACHE), at your option.
