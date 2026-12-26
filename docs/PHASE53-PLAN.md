# Phase 53 — Utility Apps: one look, better tools

Requested by the user on 2026-12-24: look closely at every built-in Utility App, improve each one's UI and functionality, and give them all the same professional structure and style.

**Status:** approved by the user on 2026-12-24 (all four decisions in section 8: yes). 53.0, 53.0b, 53a, 53b and 53c are committed and checked (look approved on 2026-12-25). 53d is committed (`4d8d259`) and checked, except for the parts its result in PROGRESS.md lists as not tried. The five fixes from that check are committed (`7fccfc5`) and checked. 53e, the last part, is committed (`05c5138`); its manual check is done; three of the five test plugins fail when they are installed for real (see PROGRESS.md), and the fixes from it are committed (`b978d6e`, `b7ec9ca`). Three new plugins also failed for real; what Oxide learned from them is committed (`16eac2f`), and after **Fix with AI** all three work when installed. **The phase is done.** Progress is in PROGRESS.md.

How this was checked: all nine apps' source, the SDK, the frame and the tests were read, and every app was run in the real app frame (Chrome, fake model answers) at 940 × 700. That is roughly what an app gets in Oxide's default 1200 × 800 window with the sidebar open. Findings are marked **[seen]** when they showed up while running, and **[code]** when they come from reading the source.

---

## 1. What is wrong today

### 1.1 In all or most of the apps

| # | Finding | Apps |
|---|---|---|
| 1 | **The title appears twice.** Oxide's header already has the icon, name and category. Seven apps then add a centred hero title of their own, which takes about 125 px of a 700 px frame. The two creator apps add a title bar. **[seen]** | all 9 |
| 2 | **The apps don't look like Oxide.** They use Tailwind's cold `neutral` greys, not Oxide's warm tokens. The frame's background (`#faf9f7` / `#1f1e1d`) differs from Oxide's (`#fdfcfa` / `#252422`), so there is a visible seam. In dark mode the cards are nearly black, darker than the page. **[seen]** | all 9 |
| 3 | **They don't look like each other.** Each app has its own copy of the button, field, tab and card styles: five corner radii, four heights for the main button, errors as a box in some apps and plain red text in others, and green download buttons in only three. **[seen]** | all 9 |
| 4 | **Side-by-side layouts never appear in the default window.** They need a 1024 px frame. At 940 px (and still at 1023) input and result are stacked, so the result starts below the fold. **[seen]** | Table, SVG, Translator, Plugin Creator |
| 5 | **Everything is lost when you leave the page.** Inputs, results and settings are not kept; only the Translator's styles and the creators' settings are. **[code]** | 7 |
| 6 | **No Stop button** while the model works, which hurts with slow local models. **[code]** | Meta, Readability, Table, SVG, Plugin Creator |
| 7 | **Cut-off answers aren't reported.** The SDK says when an answer hit the output limit (`truncated`), but the apps ignore it, so half a translation looks finished. **[seen]** in the first two, **[code]** in Table | Translator, SVG, Table |
| 8 | **Long input is cut silently** (100,000 characters in Meta, 25,000 in Readability). **[code]** | Meta, Readability |
| 9 | **"Deny" is a dead end.** The app says "You didn't allow this for the app", with no way to change it from there. **[seen]** in SVG, **[code]** in the rest | all 9 |
| 10 | **No warning when the model can't see images**, though three apps depend on it. **[code]** | Table, SVG, Translator (creators only mention it) |
| 11 | Disabled buttons in dark mode are close to unreadable. **[seen]** | Meta most of all |

### 1.2 Bugs in single apps

| App | Bug |
|---|---|
| llms.txt | When the AI step fails, the app still says **"Analysis Complete!"** and lists every page, Login included, as high value. **[seen]** |
| llms.txt | With several sites, all pages go into one file under the first site's name. **[code]** |
| Plugin Creator | If you remove the uploaded ZIP after generating, **its images are silently missing** from the saved ZIP, though the file list still shows them. **[seen]** Choosing another ZIP mixes in that one's files. **[code]** |
| Translator | Translated HTML is shown as run-together text with the tags visible, neither as code nor as a page. **[seen]** |
| Translator | Text translations can't be saved to a file, only copied. **[seen]** |
| Table | Only the first table in the answer is kept. An image with two tables loses the second, and a nested table cuts the outer one short. **[code]** |
| Readability | The score is the model's guess, so the same text can score differently each time. **[code]** Grade, tone and audience are cut off with "…". **[seen]** |
| Creators | **Undo** restores the files as they were before the AI change, so edits saved by hand afterwards are lost. It also drops unsaved edits in every file, without asking. **[code]** |
| Creators | **Import → Replace** deletes the old folder before writing the new one. If writing fails, the old one is gone. **[code]** |
| Creators | Every save re-reads all plugins in the folder. **[code]** |

---

## 2. The shared design

### 2.1 A UI kit: `oxide/ui`

A new module that the app frame provides beside `oxide`: `import { ToolShell, Button, Field } from "oxide/ui"`.

Why a module and not files copied into each app: one place to fix things, clones stay small, and **your own apps and the app builder can use it too**. Existing apps in My apps keep working as they are.

- **Source:** `src/appframe/ui/`. Types for apps and the builder's model are generated like `oxide-sdk.d.ts`, and a test fails when they are stale.
- **Colours:** the frame loads `src/styles/tokens.css`, so apps follow Oxide's light and dark themes exactly, with the same names (`bg-app`, `text-fg-muted`, `border-line`).
- **Only colours are added globally.** Oxide's own type sizes and radii differ from Tailwind's (`text-base` is 14 px, not 16), so changing those in the frame would alter every app you have made. The kit uses Oxide's sizes inside its own components. The one visible change for older apps is the page background, which becomes Oxide's.
- **Exported apps** that use the kit need this Oxide version or newer. An older one says the module can't be imported.

### 2.2 The look

- **Calm and dense**, like Settings since Phase 32b: 14 px text, thin lines instead of shadows, one radius for controls (8 px) and one for panels (12 px).
- **One filled button per screen**, the main action. Everything else is outlined or plain. The accent colour is only for focus, progress and the selected item; red only for deleting and errors.
- **No hero titles, no decorative icons beside labels, no marketing text.** Help goes into the empty state.
- **Sentence case and one wording style** ("Generate", "Stop", "Copy", "Save as…").
- Hints use `fg-muted`. `fg-subtle` is about 3.4 : 1 on the light background, below the 4.5 : 1 wanted for small text.

### 2.3 Two layouts

**`ToolShell`** for the six tools (Meta, Readability, Table, SVG, Translator, llms.txt):

```
┌ Oxide's header: icon, name, category · Reload  Settings  Clone  Export ─────┐
├────────────────────────────┬────────────────────────────────────────────────┤
│ INPUT              History │ Preview | Code          Copy   Save as ▾       │
│                            ├────────────────────────────────────────────────┤
│ [ URL | Text | File ]      │                                                │
│ …fields…                   │   the result                                   │
│                            │   (empty state · progress · notice · result)   │
│ ▸ Options                  │                                                │
│                            │                                                │
├────────────────────────────┤                                                │
│ [ Generate        Ctrl+⏎ ] │                                                │
├────────────────────────────┴────────────────────────────────────────────────┤
│ model name · sees images · 12 s                                             │
└─────────────────────────────────────────────────────────────────────────────┘
```

- Fills the frame, and each side scrolls by itself, so the main button and the result are always visible.
- Side by side from 720 px **of the app's own width**, stacked below that. The divider can be dragged and is remembered. The Translator uses two equal halves.

**`WorkbenchShell`** for the creators (SP Page Builder, Elementor, Plugin Creator): files, code and AI side by side, with a slim bar on top. The files and AI panels fold away and can be resized. Today the code column gets only about 380 of 940 px.

### 2.4 Behaviour every app gets from the kit

- **Run:** progress with elapsed time, **Stop** everywhere, streaming where the answer is text, Ctrl+Enter to start.
- **Clear outcomes:** done, stopped (what arrived is kept), cut off at the limit (with **Continue** for text), failed (with **Try again**), denied (with a button to the app's settings).
- **Drafts:** inputs and options are kept and restored.
- **History:** the last 20 results per app: open, reuse the input, delete, clear all. It stays on this computer. App storage is limited to 10 MB, so images are kept only as small thumbnails and the oldest results go first.
- **Files:** pick, drop **and paste (Ctrl+V)**, with one style, size checks and thumbnails.
- **Results:** the same Copy and Save as… menu, and Oxide's own code view with colours, line numbers and find (from `src/features/builder/CodeEditor.tsx`).
- **Accessibility:** labels, visible focus, full keyboard use, dialogs that keep focus and close with Esc.

### 2.5 Small SDK additions

| Addition | For |
|---|---|
| `ai.info()` also returns `vision` (yes / no / unknown) | the image warning |
| `ai.json` can report progress and says when the answer was cut off | progress and clear errors |
| `app.openSettings()` | "Deny" is no longer a dead end |
| `web.crawl` reports each page as it is read | real progress in llms.txt |

All are optional extras, so existing apps are unaffected.

---

## 3. App by app

**Must** is part of this phase. **Should** comes along if the phase stays on track. **Later** is written down, not promised.

### 3.1 AI Meta Tag Generator
**Goal:** from "three suggestions" to "tags I can paste into the page".
- **Must**
  - Read the page properly: pull out current title, description, headings, language, canonical, Open Graph tags and main text, and send that instead of raw HTML with its scripts.
  - Show the **current tags** beside the suggestions.
  - **Google preview** for desktop and mobile that measures width in pixels. Google documents [no fixed length](https://developers.google.com/search/docs/appearance/title-link) for titles and cuts them to fit the device, so 50–60 and 150–160 characters become targets, not rules.
  - Suggestions can be **edited**, with live length and preview.
  - Lengths are checked in code. One that misses by a lot is sent back to the model once.
  - Write in the page's language (or a chosen one).
  - Copy as an HTML snippet, optionally with Open Graph and Twitter tags.
- **Should:** target keyword with a check that it is used; "More like this" on one suggestion; a clear message for pages that need JavaScript, pointing to Paste HTML.
- **Later:** a list of URLs with CSV export.

### 3.2 Readability & Tone Analyzer
**Goal:** numbers you can trust, and advice that points at the text.
- **Must**
  - **Calculate the score in code:** LIX (suited to Danish and the other Nordic languages, and German), Flesch for English, plus words, sentence length, long words and reading time. Same text, same score. The model only judges tone, audience and improvements.
  - Show **the text itself**, with long sentences and the quoted problem spots marked; clicking a suggestion jumps to its place.
  - Suggestions quote the exact passage and give a rewrite, with **Apply** on each.
  - **Rewrite for this audience**, shown side by side with the score before and after.
  - Long texts are analysed in parts, never cut silently. Menus and link lists are left out of web pages.
- **Should:** open text, Markdown, HTML and Word files; save the report as Markdown or HTML.
- **Later:** compare two versions or two URLs.

### 3.3 AI HTML Table from Image
**Goal:** a table you can check and correct, not only copy.
- **Must**
  - **Paste a screenshot with Ctrl+V.**
  - Keep **all** tables, one tab each, and accept several images.
  - **Edit cells** in the preview; rows and columns can be added and removed.
  - Check that every row has the same number of columns (merged cells counted) and point at the rows that don't.
  - Export as HTML, CSV, Markdown and JSON, and **Copy for Excel**.
  - Zoomable picture beside the table for comparing.
- **Should:** style choices (bare, basic, own CSS class, responsive wrapper); PDF pages; "Fix with AI" with a note ("the third column is numbers").
- **Later:** a real `.xlsx` file.

### 3.4 AI SVG Creator
**Goal:** a small icon studio where refining is safe.
- **Must**
  - A **version strip**: every result is kept, click to go back. Today each change overwrites the last.
  - Quick choices: size, line / filled / duotone, stroke width, colours, animated.
  - Preview on light, dark and checkerboard, and at 16, 24, 32, 64 px and large.
  - Edit the code by hand with live preview.
  - Check that the SVG is valid, send it back once if not, and remove scripts and event handlers before saving.
  - Refine with **edit blocks** (`ai.edit`), so what you didn't mention stays the same. The reference is sent only when it matters, not on every change as now.
  - Export: SVG, minified SVG, **PNG** at chosen sizes, React component, CSS data URI. File names come from the description, not `icon-<date>`.
- **Should:** 2–4 variations at once; paste a reference image.
- **Later:** icon sets in one consistent style, saved as a ZIP or sprite.

### 3.5 Multi Purpose AI Translator
**Goal:** reliable for long texts and real website files.
- **Must**
  - **HTML stays HTML:** shown as code and as a rendered page.
  - **Long texts in parts**, split at paragraphs, with progress. Nothing cut off, and a failed part can be retried alone.
  - **Save every result**: same type as the source (txt, html, md, json …) or Rich Text.
  - Any target language, not only the 15 listed, with recent ones first. Language and style are remembered.
  - **Glossary:** words that must be translated a certain way or left alone.
  - Comments are optional for documents too (today they are always added) and shown in their own panel, so they never end up in the copied text.
  - A "Restore default styles" button.
- **Should**
  - **Website language files:** Joomla `.ini`, WordPress `.po`, JSON and XML. Only the values are translated, keys and placeholders (`%s`, `{name}`) are checked. This fits the creator apps well.
  - Source and translation side by side by paragraph, with "Translate this again".
  - Several files at once.
- **Later:** subtitles (`.srt`), Word files with formatting kept.

### 3.6 llms.txt Generator
**Goal:** a file that follows the convention, and that you decide over.
- **Must**
  - **Three visible steps:** Crawl → Review → Files. In Review you move pages between groups, rename, reorder and leave out **before** the files are made.
  - **Follow the [llms.txt convention](https://github.com/AnswerDotAI/llms-txt):** a short summary under the title, sections by topic, a description after each link, and the section name **Optional** for less important pages. Today there is no summary, there are no descriptions, and the sections are called "High Value Pages" and "Low Value Pages".
  - If the AI step fails, say so and offer **Try again** or manual sorting.
  - **One set of files per site.**
  - Crawl progress page by page, skipped pages with the reason (today only a number), and a clear note when the page limit was reached.
  - Size and approximate tokens for each file.
  - The "Why use llms.txt?" and "Scan / Triage / Generate" blocks move into the empty state in short form.
- **Should:** include and exclude paths (`/blog/*`); compare with the site's current `/llms.txt`; use the site's `sitemap.xml` (needs a change in `crawl.rs`).
- **Later:** more than 50 pages per site.

### 3.7 SP Page Builder Addon Creator and Elementor Widget Creator
Already the strongest apps, and they share one engine. The goal is safety and room to work.
- **Must**
  - **One shared source** in `utility-apps/_shared/workbench/`, split into sensible files. Today two identical 2,510-line copies are kept in step by a test. `builtin.rs` puts the files into each app, so a clone is still complete.
  - **Checkpoints instead of one Undo:** before each AI change, import, replace and delete. They survive a restart, and any one can be restored. Restoring makes its own checkpoint first and asks when there are unsaved edits. They live in a history folder beside the plugins, never inside a plugin or its ZIP.
  - **Safe replace and delete:** write the new version first, swap afterwards; deleted plugins can be restored.
  - **See what the AI changed:** a comparison per file, with "Put this file back".
  - Folding and resizable panels, coloured code, find (Ctrl+F), and a keyboard way out of the editor (Tab is trapped today).
  - **Fix with AI** on the "things to check" list.
  - Only the changed plugin is re-read after a save.
- **Should:** raise the version everywhere at once before the ZIP; accept or reject the plan before files are written (off by default); sort and filter in the browser; small wording fixes ("Not a addon plugin").
- **Later:** PHP syntax check in the Docker sandbox; a rough preview of the output.

### 3.8 AI Plugin Creator
**Goal:** the same quality as the other two creators.

Today it asks for every file of a plugin in **one** answer, which local models often can't finish. There is no editing, no checks, no follow-up changes, and nothing is kept.
- **Must (recommended, see decision 1):** move it onto the shared workbench with four kinds: WordPress plugin, Joomla plugin, Joomla module, Drupal module. It then gets file-by-file writing, edit blocks, the editor, checkpoints and ZIP import without extra work.
- Checks per kind (plugin header, XML manifest, `.info.yml`), and the right top folder in the ZIP.
- This also removes the bug with missing images.
- **If you prefer to keep it simple:** new look, Stop, file-by-file writing and the ZIP bug fixed, but no folder and no editor.

---

## 4. Order of work

Each part is a separate commit that leaves everything working, with your check in between.

| Part | Content | Size |
|---|---|---|
| **53a** | UI kit, tokens in the frame, SDK additions, `ToolShell`, and the **Meta Tag Generator** as the first app. **You approve the look here, before the other eight.** | large |
| **53b** | Readability, Table from Image, SVG Creator | large |
| **53c** | Translator, llms.txt | large |
| **53d** | Shared workbench with `WorkbenchShell`; SP Page Builder and Elementor | large |
| **53e** | Plugin Creator on the workbench; the app builder learns the kit (template, prompt), so new apps match; README and screenshots | medium |

The data-loss bugs in the creators (Undo, Import → Replace) and the Plugin Creator's missing images are small fixes and don't need the new design. They come **first**, as a small **53.0**.

Phase 52's trial can go on alongside. This phase doesn't touch the games or the game runtime.

---

## 5. Files

- **New:** `src/appframe/ui/*`, its generated types, `utility-apps/_shared/workbench/*`
- **Changed:** `src/appframe/main.ts` (module map, `data-theme`), `app-frame.html` (tokens, fonts), `src/appframe/sdk.ts`, `src/features/apps/host.ts` and `AppPage.tsx`, all nine apps, `crates/oxide-agent/src/apps/{builtin,runtime,builder,crawl}.rs`, `utility-apps/tsconfig.json`, `scripts/sdk-dts.mjs`
- **Unchanged:** app ids, granted permissions, saved settings, the creators' folders and the translator's styles. No database migration.

---

## 6. Tests

- **Kit:** each component (labels, keyboard, focus), the run states (done, stopped, cut off, failed, denied), history and its size limit, drafts, paste and drop.
- **Every app:** the current tests are kept and updated to the new wording, plus one test per bug in section 1.2, written so that it fails on today's code.
- **Pure logic apart from the UI:** reading a page's tags, LIX and Flesch against known values, table checks and exports, splitting long texts, placeholders in language files, the llms.txt format, checkpoints.
- **Consistency:** a test that fails when a built-in app uses a raw colour (`neutral-500`, `#…`), so the look can't drift apart again.
- **Old apps:** an app made before this phase looks the same before and after, apart from the page background.
- **Pictures:** all nine apps in light and dark, at 940 px and 1400 px, saved in `docs/ui-parity/apps/`.

---

## 7. Done when (manual, on Windows)

1. All nine apps open with the same structure in light and dark, with no second title and no seam against Oxide's header.
2. In the default window, input and result are side by side in every tool, and the main button is visible without scrolling.
3. Start a run in each app and press **Stop**: it stops, and what arrived is still there.
4. Leave an app and come back: the input is there, and the last result is in History.
5. **Meta:** a real page of yours shows its current tags, a preview and a snippet that can be pasted.
6. **Readability:** the same Danish text twice gives the same LIX.
7. **Table:** paste a screenshot with two tables, correct a cell, paste the result into Excel.
8. **SVG:** three changes, back to the first version, save as PNG.
9. **Translator:** an HTML page and a text of more than 10,000 words come out complete.
10. **llms.txt:** sort the pages yourself, and the file has a summary, descriptions and an Optional section.
11. **Creators:** make an AI change, edit by hand, restore: nothing is lost without being asked. Replace a plugin from a ZIP, then restore the old one.
12. An app from **My apps** made before this phase works as before and looks the same, apart from the background.

---

## 8. Decisions

The user answered **yes to all four** on 2026-12-24.

1. **Move the Plugin Creator onto the workbench?** *Recommended: yes.* It becomes a real tool, but asks for a folder the first time, like the other two.
2. **Save History automatically?** *Recommended: yes*, on this computer only, with Clear and an off switch. The alternative is saving only when you click.
3. **Shorter names?** *Recommended: yes*, since every app uses AI: Meta Tags, Readability & Tone, Table from Image, SVG Creator, Translator, llms.txt, Plugin Creator, SP Page Builder Addons, Elementor Widgets. Ids stay, so nothing breaks.
4. **Start with 53.0, the small data-loss fixes?** *Recommended: yes.*

**Not included:** the apps in Danish (their text is English today, and it is easier once the kit is in place), new Utility Apps, runs that continue after you leave the page, and changes to the gallery.
