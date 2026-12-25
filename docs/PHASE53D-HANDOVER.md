# Phase 53d: handover for a new chat

Written 2026-12-25, after 53c (`5549f2c`) was checked. The user, Mikkel, starts 53d in a new chat. He has already said yes to the plan and its four decisions, so 53d can start without asking for approval again.

## 1. Read first
1. This file.
2. `docs\PHASE53-PLAN.md`: section 2 (the shared design), **3.7** (what 53d is), 7 (done when).
3. `PROGRESS.md`: the Phase 53 section, from 53.0 to 53c. The copy on the PC has uncommitted lines on 53c's result; 53d's commit takes them along.
4. `CLAUDE.md`: the rules.

## 2. What to build
### A. Five fixes from 53c's check
1. **Foreign scripts:** Qwen wrote “Faciliteter包括 servicebygninger”. When an answer has Chinese, Japanese or Korean characters that neither the source nor the target language has, ask again; then mark it. In the Translator: `check` in `doc.ts` (its problem already triggers one retry in `engine.ts`), which needs to know the target language. In llms.txt: the descriptions, title, summary and section names in `sort.ts`.
2. **The same words through a long text:** “de voksne” became “adults” in one portion and “grown-ups” in the next. Give each request the end of the previous portion (source and translation) as context that isn't to be translated (`translate` in `engine.ts`). Keep it short.
3. **llms.txt page titles** repeat the site's name (“Swimmingpool - Hjarbæk Fjord Camping”). Take the name off the end (after `|`, `-` or `–`) when it is the site's title; not from the home page, and never to an empty title.
4. **llms.txt status line:** “Reading hjarbaek.dk · 14 read, …” is cut off in the 330 px column. Shorten it or let it wrap.
5. **Side by side** in the Translator: a space where a line break mark was (`readableText` turns `<3/>` into nothing), and “content attribute” should read “Description” or the like.

### B. The shared workbench (plan 3.7)
Read the plan's list; all **Must** points belong to 53d. In short:
- One source in `utility-apps/_shared/workbench/`, in sensible files, instead of two identical `Workbench.tsx` of 2,789 lines. `builtin.rs` puts them into each app (its `app!` macro takes files from the app's own folder only, so it needs a second form). A clone must still be complete, and the frame's loader and `mountApp` must find the files.
- `WorkbenchShell` in the kit (plan 2.3), with both apps on the kit: tokens, `useRun`, `Dialog`, `CodeView`, `Notice`. `CodeEditor`, `Dialog`, `ErrorBar`, `Progress` and `ModalView` in `Workbench.tsx` are home-made.
- Checkpoints instead of the one Undo, surviving a restart, in a history folder beside the plugins, never in a plugin or its ZIP. Safe replace and delete, with restore.
- A comparison per file, with “Put this file back”. Folding and resizable panels, coloured code, Ctrl+F, a keyboard way out of the editor.
- **Fix with AI** on the things to check. Only the changed plugin is read again after a save.
- **Should:** one version number everywhere before the ZIP; accept or reject the plan (off by default); sort and filter; small wording.
- New names: **SP Page Builder Addons** and **Elementor Widgets** (`oxide-app.json`; ids stay). Take both out of `NOT_YET` in `src/features/apps/appLook.test.ts`, which must also look at `_shared`.

**Keep what 53.0 and 53.0b made** (19 tests in `CreatorApps.test.tsx`; they are about behaviour the user has checked himself): undoing takes back only the AI's lines and keeps his edits (`withoutChange`), asks about unsaved edits, Import → Replace never leaves half a plugin (`.oxide-old-`), a swap that was cut short is repaired, the right model name is shown. Checkpoints must be at least as careful. When a test changes, say why in `PROGRESS.md`.

The Plugin Creator moves onto the workbench in **53e**, so make the workbench ready for more kinds (`Platform`).

If 53d is too large for one sound commit, split it: 53d-1 (fixes, shared source, shell, look) and 53d-2 (checkpoints, comparison, the rest), with the user's check between them.

## 3. How to work
**The mirror.** The new chat has an empty cloud container.
- On the PC (device shell, `$HOME/mnt/Oxide`): `tar` the repo into `logs/p53d-mirror.tgz` without `node_modules`, `target`, `.git`, `logs`, `dist`, `src-tauri/binaries`, `docs/ui-parity`, `extension/dist`, `Claude outputs`. Don't leave out `docs/*.json`. Stage it and unpack it to `~/oxm`; then `git init` and commit “base” there, so `git diff` shows the changes.
- `npm ci --ignore-scripts`. Rust: `CARGO_TARGET_DIR=$HOME/oxt`; for the app crate, the packages and stubs listed in the project's `claude/PROGRESS.md` (“Cloud container with network”). `cargo test --workspace` takes about 10 minutes, so run it in the background.
- `logs\harness53.tgz` (on the PC, not in git) has the browser harness: `harness.html` shows an app in the real frame with made-up answers (`?app=<id>&theme=dark`, also a made-up folder for the creators); `tl.py`, `meta.py` and `paste.py` take screenshots with Playwright and `/usr/bin/google-chrome`. Unpack it into the mirror after the “base” commit and never put it into the repo. Vite: `npx vite --port 1420`; load the page twice the first time.

**Checks:** as in `CLAUDE.md`, plus `npx tsc --noEmit -p utility-apps/tsconfig.json`, Prettier, and screenshots in light and dark at 940 and 1264 px. After changes to the SDK: `npm run sdk-types`.

**Kit tests:** `src/test/mountApp.tsx` (`fakeHost`, `mountApp`). Menus open with `fireEvent.keyDown(button, { key: "Enter" })`; files arrive with `fireEvent.drop(window, …)`; AI answers come from `text.generate` (`json` for `ai.json`) and `text.edit`.

**Delivering:**
1. Write `PROGRESS.md`, the plan's status line, `README.md`, `scripts\win\phase53d.cmd` (CRLF) and `.ps1` (copy 53c's; name, first line and `$paths`), and `logs\commit-msg-phase53d.txt`.
2. Make `logs/old.md5` (the files as they were) and `logs/new.md5`; pack everything changed into one archive; copy it to `C:\AI Apps\Oxide\logs\`.
3. In the device shell: check `old.md5` first, so nothing the user changed is overwritten; `tar xzf … --overwrite`; check `new.md5`.
4. Ask the user to double-click `scripts\win\phase53d.cmd` once. It checks, commits and starts Oxide. Never run git on his repo from the Linux side, and delete nothing there without his permission.
5. Update `claude/PROGRESS.md` in the project.

## 4. The manual check
Ask before using the computer; he usually says yes when Windows is green. What is worth knowing:
- Oxide's dev build is `c:\ai apps\oxide\target\debug\oxide.exe`. Work in the background (`computer_app_*`); the user may be using the PC.
- The apps are under **Creative Studio → Utility Apps**. After a click, wait a second or two before the next screenshot: the page may still be loading.
- Oxide's window for opening files belongs to `msedgewebview2.exe`. Ask for access to both at the start; without it full-screen control minimises that window. Its file name field and **Åbn** work in the background. The window for saving is Oxide's own.
- Menus, **Options**, dropdowns and the clipboard need full-screen control (it asks the user each time, so gather those steps). Full-screen screenshots are blank here. Oxide fills the monitor “DELL U2725QE”: full-screen point = app screenshot point × 0.963. Call `computer_app_release` before full-screen steps, and `computer_release_lock` at the end.
- **Never touch the user's real addon `plg_sppagebuilder_c10faq`.** Test with new addons in a folder of their own.
- Model: Strata `qwen4-35b-a3b-ud-q4_k_xl`. It sees pictures; its JSON answers don't stream.

## 5. The user
Plain English, step by step, short. One script to double-click. He looks closely and reports exactly. He approved the look on 2026-12-25; keep to it.

## 6. Noted, not part of 53d
- The creators' code window saves Windows line ends as LF.
- The ZIP's name is cut off in the Plugin Creator's upload box (53e).
- Not tried by hand in 53c: PDF, the Summary style with Continue, several websites at once.
