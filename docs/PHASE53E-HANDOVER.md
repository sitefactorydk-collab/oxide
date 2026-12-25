# Phase 53e: handover for a new chat

Written 2026-12-25, after 53d (`4d8d259`) and its fixes (`7fccfc5`) were checked. The user, Mikkel, starts 53e in a new chat. He said yes to the plan and its four decisions on 2026-12-24, so 53e can start without asking for approval again. It is the last part of Phase 53.

## 1. Read first
1. This file.
2. `docs\PHASE53-PLAN.md`: 2 (the shared design), **3.8** (Plugin Creator), 4 (order), 7 (done when), 8 (decisions).
3. `PROGRESS.md`: the Phase 53 section, above all 53d, its result and its fixes. The copy on the PC has uncommitted lines on the fixes' result, as has the plan; this file isn't committed either. 53e's commit takes all three along.
4. `CLAUDE.md`: the rules. `utility-apps\README.md`: how the apps, the kit and `_shared` fit together.

## 2. What to build
### A. The Plugin Creator on the shared workbench (plan 3.8)
`utility-apps/ai-plugin-creator/App.tsx` (576 lines) asks for a whole plugin in one answer, has no editor and keeps nothing. It becomes a `Platform` with **four kinds**, on `_shared/workbench/`:

| Kind | Folder and ZIP root | What the checks look at |
|---|---|---|
| WordPress plugin | `<slug>` | the plugin header in the main PHP file |
| Joomla plugin | the ZIP must install (manifest at the top, or in one folder) | the XML manifest, `services/provider.php`, every listed file is there |
| Joomla module | as above, `mod_<name>` | the XML manifest, the module's own files |
| Drupal module | `<machine_name>` | `<name>.info.yml` with `core_version_requirement` |

- Model on `sp-page-builder-addon-creator/App.tsx` (Joomla) and `elementor-widget-creator/App.tsx` (WordPress): prompts, `check`, `versions`, `slugForms`, `importFolder`. `types.ts` explains every field of `Kind` and `Platform`. A test already runs an app with two kinds (`Checkpoints.test.tsx`, “works for an app that makes several kinds of plugins”).
- Look up today's requirements of WordPress, Joomla and Drupal before writing the prompts; don't trust memory.
- **Changing an uploaded ZIP** is now Import ZIP, then Change with AI. That also ends the old bug with missing images.
- Name **Plugin Creator** (the id `ai-plugin-creator` stays), capability `folder` as well, version 2.0.0, `builtin.rs`: `app!("ai-plugin-creator" + WORKBENCH: …)`. Take it out of `NOT_YET` in `appLook.test.ts`.

**Traps found in the code:**
- Drupal's `.module`, `.install`, `.theme`, `.profile` and `.inc` files are PHP, but `TEXT_FILE` in `_shared/workbench/text.ts` doesn't know them, so they would count as binary: not editable and never shown to the model. `languageOf` in `src/features/builder/editorText.ts` doesn't colour them either.
- `phpVersions` in `versions.ts` reads `.php` files only. Drupal's version is in `.info.yml`.
- A plugin is of the **first** kind that recognizes it, and an import goes to the first kind that takes it. An Elementor widget is a WordPress plugin too, and an SP Page Builder addon a Joomla plugin: both may be opened here. A Joomla module and a Joomla plugin must not be mixed up (`type="module"`, `type="plugin"`).
- A Joomla plugin belongs to a group (`content`, `system`, …). The New dialog has no field for it. Decide: the model picks it from the request, or `Kind` gets an optional choice.
- `Settings` has `category` and `vendor`; set `categoryLabel: null`, and use `vendor` for Joomla's namespace.

**Tests:** the three Plugin Creator tests in `BuiltinApps.test.tsx` are about the old app. Keep what they protect (paths can't leave the folder, files the model didn't touch stay, images stay in the ZIP) as tests of the new one, and say in `PROGRESS.md` why they changed. Each kind: naming, checks, versions, import, ZIP.

### B. The app builder learns the kit
So that the apps Mikkel makes match the built-in ones. In `crates/oxide-agent/src/apps/builder.rs`:
- `prompt()` lists the packages without `oxide/ui`, and tells the model to use Tailwind with `dark:` variants. It should say: use the kit (`ToolShell`, `useRun`, `useDraft`, `useHistory`, `FileDrop` …), colours only by token name, sizes in pixels, no title of its own.
- **Types of the kit** for the model: made like `oxide-sdk.d.ts` (`scripts/sdk-dts.mjs`, `npm run sdk-types`), with a test that fails when they are stale. Watch the size: the prompt already carries the whole SDK, and local models have limited room. A short, hand-picked part may be better than everything.
- `utility-apps/_template/App.tsx` in the new look; then `NOT_YET` is empty.
- Apps in **My apps** made before must work and look as before (plan, 7.12). An app that is changed in the builder and uses the old style shouldn't be rewritten without being asked.

### C. One small fix from 53d
The AI panel's log is stored by the folder's name only (`logKey` in `Workbench.tsx`), so an addon shows the log of one with the same name in another folder. Keep it with the plugin (for example beside its checkpoints in `.oxide-history/<plugin>/`, where deleting for good takes it along) or make the app's folder part of the key. Don't lose the logs there are. If a file goes into `.oxide-history`, `readAll` in `checkpoints.ts` must not take it for a checkpoint.

### D. Finishing Phase 53
- README: the row for the Plugin Creator, and **Make your own** (new apps get Oxide's look).
- Pictures of all nine apps, light and dark, at 940 and 1400 px, in `docs/ui-parity/apps/` (plan 6; the folder doesn't exist yet).
- Go through the plan's **Done when** (section 7) and say in `PROGRESS.md` what was checked and what wasn't.

If this is too large for one sound commit, split it: 53e-1 (A and C) and 53e-2 (B and D), with the user's check between them.

**Keep what is there:** the workbench's behaviour was checked by the user and by hand. All tests in `CreatorApps.test.tsx` and `Checkpoints.test.tsx` must still pass; when one changes, say why.

## 3. How to work
**The mirror.** The new chat has an empty cloud container.
- On the PC (device shell, `$HOME/mnt/Oxide`): `tar` the repo into `logs/p53e-mirror.tgz` without `node_modules`, `target`, `.git`, `logs`, `dist`, `src-tauri/binaries`, `docs/ui-parity`, `extension/dist`, `Claude outputs`. Don't leave out `docs/*.json`. Stage it and unpack it to `~/oxm`; then `git init` and commit “base” there, so `git diff` shows the changes.
- `npm ci --ignore-scripts`. Rust: `CARGO_TARGET_DIR=$HOME/oxt`; for the app crate, the packages and stubs listed in the project's `claude/PROGRESS.md` (“Cloud container with network”). Run the Rust checks in the background; they take several minutes.
- `logs\harness53e.tgz` (on the PC, not in git) has the browser harness: `harness.html` shows an app in the real frame with made-up answers (`?app=<id>&theme=dark&slow=1500`, also a made-up folder for the creators; the Plugin Creator still needs files and answers there). The `.py` files take screenshots with Playwright and `/usr/bin/google-chrome`; `r1.py` and `r2.py` are the newest. Copy `harness.html` into the mirror while Vite runs (`npx vite --port 1420`), load the page twice the first time, and never put it into the repo.

**Checks:** as in `CLAUDE.md`, plus `npx tsc --noEmit -p utility-apps/tsconfig.json`, Prettier, and screenshots in light and dark at 940 and 1264 px. After changes to the SDK: `npm run sdk-types`.
- Tests that load a whole app need more time on the user's PC than here: put `vi.setConfig({ testTimeout: 15_000 });` into every such new file. One test at 5.4 s made his run red on 2026-12-25.
- Rust code only for Windows doesn't compile here with the usual tools; its tests run for the first time on his PC. Say so.

**Kit tests:** `src/test/mountApp.tsx` and `src/test/creatorApps.ts` (`memoryFolder`, `fakeSdk`, `sppbFiles`). Menus open with `fireEvent.keyDown(button, { key: "Enter" })`; files arrive with `fireEvent.drop(window, …)`; AI answers come from `text.generate` (`json` for `ai.json`) and `text.edit`.

**Delivering:**
1. Write `PROGRESS.md`, the plan's status line, `README.md`, `scripts\win\phase53e.cmd` (CRLF) and `.ps1` (copy `phase53d-fixes`; name, first lines and `$paths`, with this file in them), and `logs\commit-msg-phase53e.txt`.
2. Make md5 lists of the files as they were and as they are now; pack everything changed into one archive; copy it to `C:\AI Apps\Oxide\logs\`.
3. In the device shell: check the old list first, so nothing the user changed is overwritten; `tar xzf … --overwrite`; check the new list.
4. Ask the user to double-click `scripts\win\phase53e.cmd` once. It checks, commits and starts Oxide. **Never run git on his repo from the Linux side, and delete nothing there without his permission.** A file that has to go is removed by the script with `git rm`, as in `phase53d.ps1`.
5. Update `claude/PROGRESS.md` in the project.

## 4. The manual check
Ask before using the computer; he usually says yes when Windows is green. What is worth knowing:
- Oxide's dev build is `c:\ai apps\oxide\target\debug\oxide.exe`. Work in the background (`computer_app_*`); the user may be using the PC.
- The apps are under **Creative Studio → Utility Apps**. After a click, wait a second or two before the next screenshot.
- **A window that asks for a folder** takes no typed path, no double-click and no “Ny mappe”: use the list on the left (it has “Dokumenter” and Oxide's “logs”), **Up** and **Back**, click a folder once, then **Vælg mappe**. So make the test folder first, from the device shell, directly in `logs`.
- `logs` is watched by Vite: Windows refuses to rename folders in it. Since `7fccfc5` the apps cope with that, so it is a good place to test.
- Oxide's window for opening files (Import ZIP) belongs to `msedgewebview2.exe`, for which access couldn't be given on 2026-12-25. Leave that step to the user. The window for saving is Oxide's own.
- Long texts can't be typed into a field in one go (about 3,500 characters worked, 5,500 didn't), and only the whole text can be replaced.
- Buttons that fold something (`aria-expanded`), menus, dropdowns, shortcuts and the clipboard don't react in the background. They need full-screen control, which asks the user each time: gather those steps. Oxide fills the monitor “DELL U2725QE”; full-screen point = app screenshot point × 0.963.
- At the end: `computer_app_release` and `computer_release_lock`.
- **Never touch the user's real addon `plg_sppagebuilder_c10faq`.** Test with new plugins in a folder of their own. When an app's folder was changed for the test, set it back (SP Page Builder Addons: `C:\Users\mo\Documents\SP Page Builder addons`). Elementor Widgets has no folder yet, and that can't be set back once one is chosen.
- Model: Strata `qwen4-35b-a3b-ud-q4_k_xl`. It sees pictures; its JSON answers don't stream. A new addon of 9 files took it about 2 minutes, a change under a minute.
- Installing in WordPress, Joomla or Drupal is the user's.

**Suggested list:** one plugin of each kind made with the real model, with no “things to check” left; a change, Undo, a restored checkpoint; Version and Download ZIP; the ZIP installed (the user); a new app made in the builder looks like the built-in ones in light and dark; an older app from My apps is unchanged.

## 5. The user
Plain English, step by step, short. One script to double-click. He looks closely and reports exactly. He approved the look on 2026-12-25; keep to it.

## 6. Still open from 53d (for the user, not work for 53e)
- By hand in Oxide: replace an addon from a ZIP and restore the old one; close and open Oxide and see the checkpoints; install a ZIP in Joomla; fold and drag the panels, Ctrl+F, Esc then Tab, dark.
- Seen only in tests and screenshots: the restore window with unsaved edits, long paths in the AI's progress, the shorter llms.txt titles.
- Known: unsaved edits are lost when one leaves the app's page; the code window saves Windows line ends as LF.
