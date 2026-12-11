# Windows dev scripts

Double-click these in File Explorer. Each writes logs to `logs\` (git-ignored), which the agent reads back.

| Script | What it does | Logs |
|---|---|---|
| `dev.cmd` | Runs the app with hot reload (`cargo tauri dev`) | `dev.log` |
| `check.cmd` | All checks: fmt, prettier, clippy, cargo test, typecheck, lint, vitest | `check.log`, `check-summary.log` |
| `check-toolchain.cmd` | Records tool versions | `toolchain.log` |
| `commit.cmd` | Double-click wrapper for `commit.ps1` | `commit*` |
| `commit.ps1` | Commits everything with the message in `logs\commit-msg.txt` (used by phase scripts) | `commit.log` |
| `phase0.cmd` | First-time setup for Phase 0 (already run) | `phase0*.log` |
| `phase1.cmd` | Phase 1: stops a running dev app, `npm install`, regenerates icons, vite build, checks, then starts the app | `phase1*`, `check*`, `dev.log` |
| `phase1-finish.cmd` | Runs checks and commits Phase 1 with `logs\commit-msg.txt` | `check*`, `commit*` |
| `phase2-fetch.cmd` | Phase 2: `npm install`, bundles Rust crate sources for the agent's Linux-side builds (`logs\linux-vendor.tgz`), then runs the checks (no commit) | `phase2-fetch*`, `check*` |
| `phase2.cmd` | Phase 2: checks, commit when green, then starts the app | `check*`, `commit*`, `dev.log` |
| `phase3.cmd` | Phase 3: checks, commit when green, then starts the app | `check*`, `commit*`, `dev.log` |
| `phase4-prep.cmd` | Phase 4: `npm install`, refreshed Rust source bundle (`logs\linux-vendor.tgz`), and the local-server thinking test | `phase4-prep*`, `local-thinking.log` |
| `local-thinking.ps1` | Sends a tiny prompt to Strata and LM Studio with each thinking switch and logs which ones work (run by `phase4-prep.cmd`; can be run alone) | `local-thinking.log` |
| `phase4.cmd` | Phase 4: checks, commit when green, then starts the app | `check*`, `commit*`, `dev.log` |
| `phase5.cmd` | Phase 5: `npm install`, checks, commit when green, then starts the app | `phase5*`, `check*`, `commit*`, `dev.log` |
| `phase6.cmd` | Phase 6: checks, commit when green, then starts the app | `check*`, `commit*`, `dev.log` |
| `phase10.cmd` | Phase 10: checks, vite build, commit when green, then starts the app | `check*`, `phase10-build*`, `commit*`, `dev.log` |
| `phase12.cmd` | Phase 12: fetches the pinned uv, writes `python\uv.lock`, regenerates the bindings, checks, vite build, the real-uv exit check (downloads Python and the packages), commit when green, then starts the app | `phase12*`, `check*`, `commit*`, `dev.log` |
| `phase12b.cmd` | Phase 12b: regenerates the bindings, checks, vite build, the real-Docker exit check (needs Docker Desktop running; downloads `python:3.12-bookworm` and `mcp/filesystem` the first time), commit when green, then starts the app | `phase12b*`, `check*`, `commit*`, `dev.log` |
| `phase13.cmd` | Phase 13: `uv lock` (new `browser` group), bindings, checks, vite build, the real-browser exit check (installs Python and the browser packages into `target\browser-test-python`; uses Edge/Chrome; runs Browser-Use too when Strata or LM Studio is running), the agent's Python tests, commit when green, then starts the app | `phase13*`, `check*`, `commit*`, `dev.log` |
| `phase13-fix.cmd` | Phase 13 fix: a new chat's “+” menu switches are saved with the chat; bindings, checks, commit when green, then starts the app | `phase13-fix*`, `check*`, `commit*`, `dev.log` |
| `phase13-search.cmd` | Phase 13 follow-up: Google search in the browser; checks, vite build, the real-browser test with a real Google search, the agent's Python tests, commit when green, then starts the app | `phase13s-*`, `check*`, `commit*`, `dev.log` |
| `phase13b.cmd` | Phase 13b: context management & compaction; bindings, checks, vite build, saves Strata's and LM Studio's model listings to `logs\phase13b-models.json`, commit when green, then starts the app | `phase13b-*`, `check*`, `commit*`, `dev.log` |
| `phase13b-fix.cmd` | Phase 13b fix: repetition guard, gentler clearing shown in the transcript; bindings, checks, vite build, commit when green, then starts the app | `phase13bf-*`, `check*`, `commit*`, `dev.log` |
| `phase12-fix.cmd` | Phase 12 fix (Python status after setup): checks, commit when green, then starts the app | `check*`, `commit*`, `dev.log` |
| `phase17.cmd` | Phase 17: makes the update signing key (once, `%USERPROFILE%\.tauri\oxide-updater.key`) and writes its public key into `tauri.conf.json`, pins uv for every target, bindings, the extension, checks, the Windows installers (`npx tauri build` → `target\release\bundle\nsis` and `msi`), commit when green, then opens the installers' folder | `phase17*`, `check*`, `commit*` |
| `phase18.cmd` | Phase 18: stops a running dev app, `npm install`, bindings (diff in `phase18-bindings.diff`), `npm audit` report, checks, vite build, then starts the app for the manual checks (no commit) | `phase18*`, `npm-audit.*`, `check*`, `dev.log` |
| `phase18-close.cmd` | Phase 18 close-out: npm audit fixes (KaTeX override, `npm audit fix`), checks, vite build, commit with `logs\commit-msg-phase18.txt` when green, push | `phase18-close*`, `npm-audit-after.txt`, `check*`, `commit*` |
| `vitest5.cmd` | Maintenance: Vitest 5 (Node 22.12+ check, npm install, audit report, checks, vite build), commit with `logs\commit-msg-vitest5.txt` when green, push | `vitest5*`, `npm-audit-vitest5.txt`, `check*`, `commit*` |
| `phase28.cmd` | Phase 28 (Plugins page): stops a running dev app, bindings (diff in `phase28-bindings.diff`), SDK types, checks, commit by file name with `logs\commit-msg-phase28.txt` when green, then starts the app | `phase28-prep*`, `check*`, `commit*`, `dev.log` |
| `phase28b.cmd` | Phase 28b (connector catalogue from the MCP Registry, CIMD sign-in): stops a running dev app, bindings (diff in `phase28b-bindings.diff`), checks, commit by file name with `logs\commit-msg-phase28b.txt` when green, then starts the app | `phase28b-prep*`, `check*`, `commit*`, `dev.log` |
| `phase28c.cmd` | Phase 28c (plugin bundles and marketplaces, Claude Code format): stops a running dev app, bindings (diff in `phase28c-bindings.diff`), checks, commit by file name with `logs\commit-msg-phase28c.txt` when green, then starts the app | `phase28c-prep*`, `check*`, `commit*`, `dev.log` |
| `phase29.cmd` | Phase 29 (Utility Apps on GitHub): stops a running dev app, bindings (diff in `phase29-bindings.diff`), checks, commit by file name with `logs\commit-msg-phase29.txt` when green, then starts the app | `phase29-prep*`, `check*`, `commit*`, `dev.log` |
| `phase30.cmd` | Phase 30 (messages while the AI is working): stops a running dev app, bindings (diff in `phase30-bindings.diff`), checks, commit by file name with `logs\commit-msg-phase30.txt` when green, then starts the app | `phase30-prep*`, `check*`, `commit*`, `dev.log` |
| `phase31.cmd` | Phase 31 (bug reports and feature requests): stops a running dev app, bindings (diff in `phase31-bindings.diff`), checks, commit by file name with `logs\commit-msg-phase31.txt` when green, then starts the app | `phase31-prep*`, `check*`, `commit*`, `dev.log` |
| `phase32.cmd` | Phase 32 (settings reorganised): stops a running dev app, bindings (diff in `phase32-bindings.diff`), checks, commit by file name with `logs\commit-msg-phase32.txt` when green, then starts the app | `phase32-prep*`, `check*`, `commit*`, `dev.log` |
| `push.cmd` | `git push` in a console, so Git Credential Manager can sign in | (console) |
| `phase0-finish.cmd` | Re-resolves deps, runs checks, commits Phase 0 when green, starts the app | `deps*`, `check*`, `commit*`, `dev.log` |
| `search-fix.cmd` | search_files fixes (a file as "path", the "stopped early" note) and the model benchmark kit: removes the agent's `_to_delete` folder, benchmark self-test, checks, commit by file name with `logs\commit-msg-search-fix.txt` when green, then starts the app | `benchmark-selftest*`, `check*`, `commit*`, `dev.log` |
| `benchmark.cmd` | Model benchmark menu (`benchmark\README.md`): 1 new run (reset), 2 score the run (asks for a name), 3 leaderboard, 4 open the results folder | `benchmark\results\` |

Later phases add a `phaseN.cmd` that does the phase's setup, runs `check.ps1`, commits when green and starts the app.
