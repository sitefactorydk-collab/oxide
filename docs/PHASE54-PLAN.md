# Phase 54: the project page, closer to Claude desktop

**Status (2026-12-26):** 54a is committed (`6958f47`, fixes `6aa34c0`; details in PROGRESS.md); the user checked it and said yes. **54b, part 1 (the index)** is committed (`fbb4b76`) and compared with Qwen (results in PROGRESS.md); its fixes are committed (`c41e22c`) and tried again. The user said yes to a default budget of 10,000. **Part 2 (whole folders)** is committed with it (`a086fcd`) and checked; folders open in place since the user's picture of 2026-12-26. **Part 3 (Save to project context,** the user's idea of 2026-12-26) is done (`f81df36`, fixes `eb53f1a`; tried with Qwen). Part 4 (GitHub) is **on hold** (the user, 2026-12-27): don't start it until he asks.

Written 2026-12-26 for a new chat. The user, Mikkel, asked for it with three pictures of Claude desktop's project page, and made the three choices in section 2 the same day. **54a can start without asking for approval again.** After 54a he looks at it in Oxide; 54b starts when he is happy with it.

## 1. Read first
1. This file.
2. The pictures, on his PC in `C:\AI Apps\Oxide\logs\ref-phase54\` (stage them and look at them):
   - `1-project-page.png`: the whole page.
   - `2-context-add-menu.png`: the Add menu of the Context row, and what a row looks like under the mouse.
   - `3-context-window.png`: the window that opens from the Context row.
   They show his chat titles, so they stay in `logs` (not in git) and never go into `docs`.
3. `CLAUDE.md`: the rules. Above all the **clean-room rule**: rebuild what is visible with Oxide's own parts. Lucide icons, Oxide's fonts, colours by token, sentences in Oxide's own words. One-word labels such as “Context” and “Add” are fine.
4. `PROGRESS.md`: the sections on Phase 7 (knowledge), 33 (linked folders), 36 (sidebar, project page), 49 (permissions).

## 2. What the user decided (2026-12-26)
1. **Permissions** (Claude's page has none): a fourth row, below Scheduled, in the same style. It says briefly what is set; a click opens a window with everything the card has today.
2. **GitHub** in the Add menu: yes, as a second part of its own (54b).
3. **The model and the permission mode stand below the text box**, on the project page **and** on New chat, so both start pages stay alike.

## 3. What the page is like now, and what changes
The page is `src/features/projects/ProjectPage.tsx` (581 lines), the windows are in `ProjectDialogs.tsx`, the data in `queries.ts`. The title bar (breadcrumb, ⋯ menu, pin) already matches since Phase 36: leave it. The chat rows only need Claude's height.

| | Oxide now | Wanted |
|---|---|---|
| Right side | Four bordered cards: Instructions, Knowledge, Folders, Permissions | Flat rows with a thin line between them: Instructions, Context, Scheduled, Permissions |
| Knowledge and folders | Two cards with long lists on the page | One row, **Context**, with a count; the lists are in a window |
| Scheduled tasks | Not on the page | A row; tasks of this project |
| Text box | Model and mode inside | Below the box, on the right |
| Width | 960 px in all, chats about 560 px | Main column 720 px, gap 64 px, right column 320 px |
| Top of the right side | Level with the title | Level with the text box |

**Sizes**, measured in the pictures (his screen is at 225 %; these are CSS pixels):
- A row on the right: 53 px high, icon, name, a grey note behind it, the action at the right edge as plain text. A line between rows, none above the first and none below the last. Under the mouse: a soft grey background that reaches 12 px further out on both sides, with round corners; the action is a button of 44 × 28 px with its own, darker background when it is pressed or its menu is open.
- Menu: about 200 px wide, items 28 px apart, icons on the left, two thin separators.
- The window: 640 px wide, up to 730 px high, title left; search, select, add and close right. A table with **Name, Size, Details**; rows 45 px with a thin line between. At the bottom, always visible: a thin bar and one line with the numbers.
- Text box: 96 px high when empty. The line below it starts 12 px further in.
- Chat rows: 53 px (Oxide's are about 46).

## 4. Part 54a: the new page (frontend only, one commit)
No new command and no migration is needed.

### A. The rows
A small `SideRow` (icon, name, note, action), used four times. The row itself opens; the action at the right is a button **beside** it, not inside it (a button in a button isn't allowed and can't be reached with the keyboard). Both have clear names for screen readers, and each row stays a `region` with its name.

| Row | Nothing set | Something set | Click on the row | Action |
|---|---|---|---|---|
| Instructions | – | the first line, cut off | the dialog there is | Add / Edit |
| Context | – | “12 files · 1 linked folder” | the Context window | Add: menu |
| Scheduled | – | “2 tasks”, or the next run when there is one task | the Scheduled window; with nothing set, a new task | Add |
| Permissions | “Default” | what differs, e.g. “Python: Full · 3 tools allowed” | the Permissions window | Edit |

- **The Add menu of Context:** Upload files, Add text content, Link local folder. (54b adds GitHub and whole folders.)
- An error while loading is said in the row, not swallowed. While loading, the note stays empty; nothing jumps.

### B. The Context window
- **Table:** linked folders first (name, “On this computer”, the path as tooltip), then the files. Size from `chars` (kB); Details: kind, pages, and about how many tokens. A click on a file opens the text (`KnowledgeFileDialog`); a click on a folder opens it in Explorer (`openProjectFolder`).
- **Search:** the icon becomes a field; Esc closes the field first, then the window.
- **Select:** boxes in front of the rows, “Select all”, and one button that removes files and unlinks folders. It asks first and says that unlinking deletes nothing on the disk. One failure doesn't stop the rest.
- **Each row** keeps its own remove or unlink button under the mouse and on focus.
- **Add:** the same menu as in the row (one component).
- **Bottom:** the bar and `knowledgeSummary`. It must still say when chats **search** the files instead of reading them all, and the fallback text for an empty project. Folders don't count towards the bar: say so in the info tooltip.
- Files can be dropped on the window.

### C. Scheduled
- `useScheduledTasks()` filtered by `projectId`. The window lists name, when, next run and the switch; a click goes to `/scheduled/<id>`.
- `TaskDialog` gets an optional `projectId` to start with (today only an existing task sets it). The task can still be moved to another project in the dialog.

### D. Permissions
`ProjectCapabilities` and `LevelGrantList` move into a window, unchanged. The note in the row comes from `useCapabilityRows` (rows with a `projectLevel`) and the project's grants.

### E. The text box
- `Composer.tsx`, `variant="home"`: `PermissionModeMenu` and `ModelPicker` move to a line below the box, on the right. In the box stay “+” on the left, and the microphone and Send on the right. Home and project page are the only two places with this variant.
- Claude shows on the left of that line which project and folder a chat works in. Oxide shows a project's linked folders as chips in the box (`FolderChips`). Move those chips to the left of the line **on the start pages only**, or leave them: decide by looking at it, and say which in PROGRESS.md. The label “From the project” must stay for screen readers.
- The menus open upwards today (`side="top"`); check that they still fit in a low window, on both pages.
- Claude's button for talking aloud is not part of this: Oxide has the microphone.

### F. Layout
- The page gets a width of its own (about 1104 px plus padding); `max-w-page` stays 60rem for the other pages.
- Two columns by the width of the **page**, not of the window (a container query): the sidebar can be wide or hidden. In one column the rows come between the text box and Recents, not at the very bottom.
- Archived banner, “Project not found” and the error under the text box stay.

### G. One small thing in the sidebar
A pinned project that is open has a thin vertical line to the left of its chats, from the first to “View all”. Oxide has none (`src/features/sidebar/PinnedSection.tsx`).

### Left out, and why
“Private” and “Only you” (sharing; Oxide is for one person on one PC), Claude's own icons and wording.

## 5. Part 54b: the index, whole folders and GitHub (after the user's yes to 54a)
### Part 1: an index instead of everything (2026-12-26, the user's idea)
He asked for “a more clever way to include files in context”: an index that tells the AI which files it can open if needed. It comes first, because whole folders and repositories only make sense with it.
- **The index:** one line per file: name, size in tokens, what it is about. The line is taken from the file itself (title and first sentence, a comment at the top, names it defines, a table's columns): no AI call, nothing to wait for. With hundreds of files, folders come first.
- **`project_read`** opens a file, whole or from a line on. `project_search` stays, and its hits say where to go on reading. Neither asks.
- **A small project stays in full.** The border is the knowledge budget in Settings → Memory.
- **Always include** (a pin on the file's row): that file goes into every chat in full, whatever the size of the project.
- A model without tools gets as many files in full as fit.
- **The default budget stays 40,000 tokens until the comparison is done.** The guess is 10,000.

**The comparison:** a new project with ten of Oxide's own documents (about 28,000 tokens), Qwen 4, the same eight questions, each in a new chat: first with the budget at 40,000 (everything in full), then at 10,000 (index). Compared: right or wrong, time, tokens read. The files are in `target\test-54b\`, the questions with their answers in `logs\p54b-qwen-questions.md`. The index becomes the default for middle-sized projects only if the answers are as good.

### Part 2: whole folders
**Folders in Context.** In picture 3 “claude” is a folder with 34 files. Oxide's files have a plain name.
- A file may be called `docs/PLAN.md`; the window groups by the part before “/”; a folder opens in place, its files indented under it, an arrow at the right. No migration.
- `read_knowledge_file` takes the last part of a path as the name, so adding needs a name to go with it. Clean it: no `..`, no drive, no leading slash, at most 200 characters.
- **Adding the same file again** makes a second one today. A file with the same full name from a folder or from GitHub replaces the old one, in one transaction, and its search index with it.
- Removing a folder removes its files, after asking with the number.

**Upload a folder** (the arrow behind Claude's “Upload from device” opens more; what exactly isn't in the pictures): pick a folder, take text, code and PDF files, leave out `.git`, `node_modules`, `target`, hidden folders and binary files, and show **before** adding how many files and how much, with what is left out. Limits there are: 500 files in a project, 2,000,000 characters a file (`oxide-store/src/knowledge.rs`).

### Part 3: Save to project context (2026-12-26, the user's idea)
What a chat found out becomes a Markdown note in the project's Context, for later chats. His idea: the AI judges what is worth keeping, or a button asks it to. He chose the button before GitHub.
1. **Save to project context** in a project chat (its menu and a button in the title bar). Asking in the chat works too (“save this to the project”). The AI never saves on its own.
2. The chat's own model reads the thread on screen and drafts a short note: decisions, facts, what worked, what didn't. No small talk, general knowledge or keys.
3. He sees the draft first and can rename it, edit it, save it or cancel.
4. It is saved in the folder “From chats”, with the chat's name and the date at the end.
5. A note about the same subject is **updated** instead, and he sees what changes. Files he added himself are never changed.
6. The model may answer that nothing is worth saving, and says why.
7. Later, only if Qwen's drafts are good: a small suggestion at the end of long chats.

### Part 4: GitHub
**GitHub.** The sign-in, the list of repositories and the branches are there since the Utility Apps (`crates/oxide-agent/src/apps/github.rs`, `src/features/github/`).
- The client is tied to apps (`GitHub` holds an `AppBuilder`; `remote_tree` lets only app files through and says so in its errors). Take the general part out, so both use it; every test in `apps/` must still pass.
- Choose account, repository and branch, then folders and files in a tree with the size; add. The files are named `<repo>/<path>`.
- Keep where they came from (repository, branch, commit), so **Update from GitHub** can fetch what is new. This needs a table: a migration, the next free number.
- Private repositories work with the account's rights; keys and tokens never go into a log. Warn about files that look like keys (`key_hits`).
- New commands: `#[specta::specta]`, `collect_commands!`, `npm run bindings`, `capabilities/default.json` (`allow-…`), the fake backend.

## 6. What must keep working
- Every chat gets the project's instructions, files and folders as before. 54a changes nothing in Rust.
- Tests that use the old cards: `Projects.test.tsx`, `ProjectFolders.test.tsx` (regions “Knowledge” and “Folders”, buttons “Edit instructions”, “Add knowledge”, “Link a folder”, the meter), `ToolChecks.test.tsx` (list “Allowed in this project”), `Games.test.tsx` and `Sidebar.test.tsx` (they open a project page). Change how they get there, keep what they check, and say so in PROGRESS.md. The region “Folders” in a **chat's** side panel is another one and stays.
- The knowledge budget changed in Settings → Memory shows on the page at once (tested).
- Words: “Knowledge” in Settings and “Context” on the page mean the same files. Say in Settings that they are the files under Context.
- README, “Projects and memory”: bring it up to date.

## 7. How to work
**The mirror.** The new chat has an empty cloud container.
- On the PC (device shell, `$HOME/mnt/Oxide`): `tar` the repo into `logs/p54-mirror.tgz` without `node_modules`, `target`, `.git`, `logs`, `dist`, `src-tauri/binaries`, `docs/ui-parity`, `extension/dist`, `Claude outputs`. Don't leave out `docs/*.json`. Stage it, unpack to `~/oxm`, `git init` and commit “base” there, so `git diff` shows the changes.
- `npm ci --ignore-scripts`. Rust isn't needed for 54a here (his PC runs all checks). For 54b: `CARGO_TARGET_DIR=$HOME/oxt` and the packages in the project's `claude/PROGRESS.md` (“Cloud container with network”).
- **See it before he does:** start Vite in the container with the test's fake backend (`src/test/fakeBackend.ts`, seeds in `src/test/fixtures.ts`) and take pictures with Playwright and `/usr/bin/google-chrome`, at 1707 × 960 (his window) and at 1100 and 800 px width, light and dark: nothing set, everything set, long names, 60 files, the menu, the windows, a search without a hit, selecting. Put them beside his pictures and compare. The entry page for this stays out of the repo.

**Checks:** as in `CLAUDE.md`. Tests that load a whole app need more time on his PC: `vi.setConfig({ testTimeout: 15_000 })` in such new files. Buttons that are locked for a moment: wait until they are ready (`clickReady()` in `src/test/creatorApps.ts` shows how).

**Delivering:**
1. Write PROGRESS.md, this file's status, README.md, `scripts\win\phase54a.cmd` (CRLF) and `.ps1` (copy `phase53e-classes`; name, first lines and `$paths`), and `logs\commit-msg-phase54a.txt`.
2. md5 lists of the files as they were and as they are now; pack everything changed; copy it to `C:\AI Apps\Oxide\logs\`.
3. In the device shell: check the old list first, so nothing he changed is overwritten; `tar xzf … --overwrite`; check the new list.
4. Ask him to double-click `scripts\win\phase54a.cmd` once. It checks, commits and starts Oxide. **Never run git on his repo from the Linux side, and delete nothing there without his permission.** A file that has to go is removed by the script with `git rm`.
5. Update `claude/PROGRESS.md` in the project.

Release v1.0.28 (2026-12-26) committed this file and the notes on Phase 53. Look in `.git/logs/HEAD` whether it did; if not, 54a's commit takes along this file, PROGRESS.md and `docs\PHASE53-PLAN.md`.

**Looking at Oxide on his PC:** ask first. Work in the background (`computer_app_*`), app `c:\ai apps\oxide\target\debug\oxide.exe`; menus and dropdowns need full-screen control, which asks him each time, so gather those steps. Hand back at the end (`computer_release_full_control`, `computer_app_release`, `computer_release_lock`). Test in a new project, never by changing his: “Emberfall” is a real one.

## 8. Done when
**54a** (he checks in Oxide, side by side with Claude desktop):
1. A project with nothing set: four quiet rows; each Add works, and the row says what is set afterwards.
2. A project with files, a folder, instructions and a task: the numbers are right, and right again after each change.
3. The Context window: search, view a file, open a folder, select several and remove them, Esc.
4. A new task from the project belongs to the project and shows in the row.
5. Permissions: a level changed in the window counts in a new chat of the project.
6. The sidebar's line, and New chat and the project page: model and mode below the box; both menus open fully.
7. Light and dark; window wide, narrow, sidebar hidden. Everything can be reached with Tab.

**54b, part 1:** a project over the budget: Qwen opens the right file from the index and answers from it; a pinned file is there without opening; a small project works as before; the footer says which of the two it is.

**54b, part 2:** a folder uploaded after a look at what is in it; gone into and out of, searched, removed; uploaded again after a change: updated, no doubles; a chat answers from a file in it.

**54b, part 3:** the button gives a draft that says only what the chat says; edited and renamed, it shows under Context → From chats; a second chat on the same subject updates it and shows what changes; a chat without anything to keep says so; Stop stops; “save this to the project” in a chat shows the note before saving; a new chat answers from it.

**54b, part 4:** a folder and a repository added, grouped, updated and removed; a chat in the project answers from them; adding twice makes no doubles.

## 9. Not in the pictures
Ask him for a picture when it matters, and otherwise choose something plain and tell him: what opens behind the arrow of “Upload from device”; the Instructions and Scheduled rows when they are filled; the inside of a folder in the Context window; what Select shows; dark.

## 10. The user
Plain English, step by step, short. One script to double-click. He looks closely and reports exactly. He double-clicks the scripts himself.
