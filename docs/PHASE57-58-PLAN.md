# Phases 57 and 58: project templates, and GitHub for a project

**Status (2026-12-29):** Phase 57 is committed (`5bf0086`, every check green on Windows); the manual checks in 2.3 are open. Phase 58 is committed (`5f00b52`); 3.7 was gone through in Oxide on Windows the same day, except two folders in one project. The user said yes to all three recommendations in 3.6.

The user, Mikkel, asked for both on 2026-12-29: a **Save as project template** button, because the instructions of one project can often be used again (PDF to Joomla with SP Page Builder), and a **GitHub** row on the project's page under Context. He said yes to a Templates view on the Projects page and to this order.

## 1. Decided
| | |
|---|---|
| Order | Templates first, GitHub as a phase of its own. |
| Where templates are managed | On the Projects page, as a view beside Archived. No new entry in the sidebar. |
| What a new project gets | A **copy**. A later change to the template doesn't reach projects that exist. |
| GitHub's place | A row of its own under Context, not in Context's Add menu: Context is what the AI reads, GitHub is where the work goes. |
| Not the same as | Phase 54b, part 4 (reading files from a repository into Context). That stays on hold. |

## 2. Phase 57: project templates
### 2.1 What the user sees
- **Save as template…** in a project's ⋯ menu (its page, its card, the sidebar). Name, what it is for, and what to keep: instructions, permissions, files from Context in a tree. Notes under “From chats” start unticked.
- **Never in a template:** chats, memory, scheduled tasks, linked folders, a GitHub link.
- **Save to → an existing template** updates it. The window shows the changed lines of the instructions and marks files New or Changed. Only changed files are ticked at first; permissions aren't. Files that only the template has stay.
- **Projects → Templates:** cards with what each one holds; **Use**, and Edit details, Duplicate and Delete in the ⋯ menu.
- **A template's page:** Instructions, Context and Permissions, the same rows and windows as on a project's page.
- **New project** has **Start from** when there are templates.

### 2.2 How it is built
- A template is a row in `projects` with `kind = 'template'`. The column is there since Phase 37, and every list asks for the kind `user`. So there is **no migration**, an older Oxide opens the same database, and every window that edits a project edits a template.
- `oxide-store/src/templates.rs`; commands `list_templates`, `save_template`, `template_changes`, `create_project_from`, `duplicate_template`. Editing and deleting use the project commands.

### 2.3 Done when (manual, on Windows)
1. A project with instructions, files and a permission → **Save as template…** → the template holds what was ticked.
2. **New project** → Start from the template: instructions, files and permissions are there, and a chat follows them.
3. Change the project's instructions → **Save as template…** → Save to that template: the changed lines show, and the template has them afterwards. The project from step 2 is as before.
4. Templates view: search, Use, Duplicate, Edit details, Delete.
5. Restart Oxide: the templates are there, and none of them shows among the projects or in the sidebar.

### 2.4 Later, if wanted
- Export and import a template as a file.
- Blanks to fill in (“name of the client”).
- Scheduled tasks in a template.

## 3. Phase 58: GitHub for a project
### 3.1 What the user sees
- A row **GitHub** under Context: “Not connected” or `owner/repository`, with a dot when there is something to push.
- Its window is the panel games and Utility Apps have: sign in, create or link a repository, changed files with their differences, a message, **Push**, **Pull**.
- A repository belongs to **one linked folder**. With one folder it is that one; with several, the user picks; with none, the window offers to link one first.
- Pushing and pulling are only ever the user's click, and never by force. The model gets no GitHub tool.

### 3.2 What there is
- `oxide-agent/src/apps/github.rs`: sign-in, repositories, branches, push and pull through GitHub's API, without git on the computer. `apps/github/games.rs` does it for a **folder of the user's**: hidden files, `.gitignore`, `node_modules`, `_to_delete` and files over 25 MB stay out.
- A game is `game:<id>` where an app's id is expected (`app_github`). A project's folder can be a third kind in the same way.
- `src/features/github/GitHubPanel.tsx` knows the kinds `app` and `game`.

### 3.3 What is new
1. **The third kind**, and its rules for paths and sizes. Look first whether `Rules` and the reading of a folder in `games.rs` can be shared; every test of apps and games must still pass.
2. **Which folder** is remembered with the link. Unlinking the folder, moving it or deleting the project unlinks the repository in Oxide; on GitHub nothing changes.
3. **Before a pull:** a game's folder becomes a checkpoint first. An ordinary folder has none. The files a pull changes are copied first, so the pull can be undone.
4. **A folder of a game** has its link already: show that one, don't make a second.

### 3.4 A folder that already uses git
Oxide's push goes through the API, so a local `.git` wouldn't know the new commits, and the next `git push` would be refused. When the folder (or one above it) has a `.git`:
- read the repository and branch from `.git/config` and `.git/HEAD`, and show them with **Open on GitHub**;
- say that this folder is pushed with git, and offer no Push or Pull.

### 3.5 Passwords and private files
- A new repository is **private** unless the user changes it.
- Left out, with a line that says so: `configuration.php` (Joomla), `wp-config.php` (WordPress), `.env` and other hidden files, database dumps (`*.sql`).
- `key_hits` still warns about files that look like keys.

### 3.6 To decide before it starts
1. **Folders with `.git`:** only show the repository, as in 3.4? *Recommended: yes.* The alternative is to run the user's own git, which is a much larger phase.
2. **One repository for each project?** *Recommended: yes*, to begin with.
3. **Offer “Create a repository” in New project?** *Recommended: no.* The row is one click away, and a new project has no folder yet.

**Decided (2026-12-29):** yes to all three. Small changes while building:
- The row says “2 to push” in words, not a dot, before the name of the repository without its owner (long names hid it in the first test on Windows).
- `*.sql` is told by its content: a dump stays out, an extension's `install.sql` goes along.
- Only the last pull can be undone, until the next push or pull. The copies are in `<data>/github-undo`. No migration.

### 3.7 Done when (manual, on Windows)
1. A project with one linked folder: create a private repository, push, look at it on github.com.
2. Let the AI change a file: the dot shows; the difference is right; push.
3. Change a file on github.com: pull; the folder has it; undo the pull.
4. A folder with a Joomla `configuration.php`: it isn't pushed, and the window says so.
5. `C:\AI Apps\Oxide` as the linked folder: its repository shows, without Push and Pull.
6. A project with two folders, and one with none.
7. Games and Utility Apps push and pull as before.
