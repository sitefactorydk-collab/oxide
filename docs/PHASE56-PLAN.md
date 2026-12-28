# Phase 56: the User guide

**Status (2026-12-28):** 56a is done (`90eba39`, every check green on Windows; Mikkel said to go on). 56b is built and checked in the cloud container; `scripts\win\phase56b.cmd` commits it when every check is green on Windows. Left: his look at it, and following Quick start word for word in a fresh Oxide after the next release.

A guide inside Oxide, opened from Help, with a Quick start first. It comes in two parts: **56a** is the page itself and the six most important topics; he looks at it, and **56b** adds the rest.

## 1. Read first
1. This file, then `CLAUDE.md` (above all the **clean-room rule**: no text from Anthropic's help pages) and the Phase 55 section of `PROGRESS.md`.
2. `README.md`, "Features": the source for most topics, but written as a list of features. The guide says how to *do* things.
3. How to work and deliver: `docs/PHASE54-PLAN.md`, section 7.

## 2. Decided
| | |
|---|---|
| Language | English only. Menu and button labels go through i18n, in English and Danish, as elsewhere. |
| Where the text is | `docs/guide/*.md` in the repository, compiled into the app. The same files can be read on GitHub. |
| Where it opens | Its own page, `/guide/:page`, from the profile menu → Help → **User guide**, and from Ctrl+K. No new sidebar entry. |
| Offline | Yes. The guide always belongs to the installed version. |
| Pictures | None in 56a. They age fastest, and `Markdown.tsx` shows pictures as links today. |

## 3. What there is now
- **Help** (`ProfileMenu.tsx`): Keyboard shortcuts, Report a bug, Request a feature, About. No guide.
- **No first-start help.** With no model, the only hint found is "No models available yet." inside the model menu (`ModelPicker.tsx`).
- **Links to Settings exist:** `useOpenSettings("capabilities/chrome")` opens the page and scrolls to the part, over the page that was open. Closing Settings returns to the guide.
- **`resolveSettings` never fails:** an unknown id opens General. A test must therefore check ids strictly, not just call it.

## 4. Part 56a: the page and the first six topics
Frontend only: no Rust, command, permission or migration.

### A. The page (`src/features/guide/`)
- Left: the topics in groups, with a search field on top (Ctrl+F, as in Your library). Right: the text, at reading width. In a narrow page the list becomes a menu above the text.
- Below the text: Previous and Next. For longer topics, a short "On this page" list under the title.
- `/guide` opens Quick start; an unknown topic does too.
- **Search** covers titles, headings and text. A hit shows topic › heading and one line, and opens at that heading. Titles come before text.
- Order and groups are in one list, `pages.ts`; the title is the file's first heading.

### B. Links in the text
- **To another topic:** an ordinary relative link, `[Permissions](permissions.md#auto-and-manual)`. It works on GitHub too.
- **To a place in Oxide:** `[Settings → Models](app:/settings/models/providers)`, shown as a small button. GitHub shows it as plain text, which still reads well.
- **To the web:** opens in the browser, as today.
- react-markdown removes unknown addresses such as `app:`, so the guide needs its own `urlTransform`. **Only the guide gets it.** Links in chat replies must not be able to move around in Oxide.
- Headings need ids, made the way GitHub makes them, so the same link works in both places.

### C. The first six topics
1. **Quick start** (about five minutes): install, including the Windows and macOS warnings; connect a model, **cloud** (provider and key) or **local** (LM Studio or Strata, no key); first chat; attach a file; share a folder and give a small task; where to go next.
2. **Chats:** stop, edit and branches, attachments, adding a note while Oxide works, the context meter, search, export.
3. **Projects:** instructions, context, linked folders, Save to project context.
4. **Your library:** the four tabs, artifacts, scheduled tasks.
5. **Models:** providers, choosing a model, thinking, local models and small context windows.
6. **Permissions:** what the AI may use, Auto and Manual, approval cards, Limited and Full.

### D. When no model is connected
On New chat, under the text box: one quiet line, "Connect a model to start", with **Open Settings** and **Quick start**. Only once the model list has loaded and is empty, and it goes away by itself. If the list can't be loaded, say that instead.

### E. Keeping it up to date
- **`CLAUDE.md`, new rule:** a phase that changes what the user sees updates its topic in `docs/guide/`, in the same commit.
- **`guide.test.ts`:** every file is in `pages.ts` and the other way round; every topic link and heading exists; every `app:` link leads to a real page, and a real page and part in Settings. To check pages, move the route paths out of `PageRoutes.tsx` into a list both use (without `*`, which matches everything).
- Tests can't see that a *sentence* is out of date. The rule has to cover that.

### F. Done when
1. Help → User guide opens Quick start; Ctrl+K finds it with "guide" or "help".
2. Every button in the six topics opens the right place, and closing Settings returns to the same topic.
3. Search finds "API key", "folder" and "Auto"; no hit is said plainly.
4. Light and dark, wide and narrow; everything can be reached with Tab.
5. With no model, New chat shows the line; after connecting one, it is gone.
6. **The real test:** follow Quick start word for word in a fresh Oxide, for example in Windows Sandbox (`scripts\win\test-windows-sandbox.wsb`). Anything that needs a guess is a fault in the text.

## 5. Part 56b: the rest (after his yes to 56a)
- **Working in folders:** file tools, diffs, Python, shell commands, the sandbox.
- **Web, Chrome and computer use**, with pairing the extension.
- **Utility Apps** and making your own. **Games.**
- **Plugins:** connectors, extensions, skills, marketplaces.
- **Pictures, video, music and dictation.**
- **Desktop:** tray, quick entry, updates. **Benchmarks and usage.**
- **Privacy:** what leaves the computer, where the data is, export and delete. It must agree with Settings → Data & privacy and `docs/SECURITY.md`.
- **Troubleshooting:** no models, a server that doesn't answer, context full, Chrome not connected, a tool that is off. Collect the real cases from `PROGRESS.md`.
- **Keyboard shortcuts:** made from `shortcuts.ts`, or checked against it by the test.
- **"?" links** from Settings pages to their topic; the same test checks them.
- **README:** shorter. "Features" becomes a brief overview that links to the guide. Take out only what the guide really covers.

## 6. How the text is written
- Plain English, short sentences, "you". Many readers don't have English as their first language.
- Each section answers one question: "Share a folder with a chat", not "Folder subsystem". Steps are numbered, and names of buttons are **bold** and exactly as in Oxide.
- **Check every step in the code or the running app**, not in the README or from memory.
- Say limits honestly: computer use is Windows only for now; the installers aren't signed.
- One topic is about two to four minutes' reading. No phase numbers and no history.

## 7. Not included
- Danish, a separate website, PDF, videos, a guided tour with pop-ups.
- **Oxide answering "How do I…?" from the guide.** A good next step once the text is complete, as a phase of its own.
