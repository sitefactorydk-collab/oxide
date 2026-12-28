# Security in Oxide

What Oxide protects, how, and where the tests are. Written for the Phase 18 security review;
update it when a boundary changes.

## Threat model in one paragraph

Oxide runs models that call tools, and it runs programs (MCP servers, Python, a browser) with
the user's rights. The main risks are: a model (or a prompt injection in a page, file or tool
result) making Oxide do something the user didn't want; content in the web view (model output,
artifacts) reaching Oxide's IPC; another program on the computer changing Oxide's config to run
its own command; and secrets ending up in logs, exports or the web view. Oxide does **not**
defend against malware already running as the same user. That malware can read the keychain
and the data folder anyway.

## Boundaries

### 1. The web view and IPC
- **Per-window capabilities** (`src-tauri/capabilities/*.json`, checked by `src-tauri/src/acl.rs`
  tests). `build.rs` declares every command to Tauri, so each window may call only what its
  capability lists:
  - the main window: every Oxide command, plus the few core APIs the shell uses;
  - quick entry: five commands;
  - the computer-use bar: two commands.
- No window gets `core:default` or a plugin permission, and no remote origin gets IPC.
- **CSP** (`tauri.conf.json`, test `the_content_security_policy_stays_tight`): `script-src 'self'`,
  `object-src 'none'`, `worker-src 'none'`, `base-uri 'self'`, `form-action 'none'`.
- **Artifacts** run in an `<iframe>` sandboxed without `allow-same-origin`, from the
  `oxide-artifact` scheme with their own CSP (`connect-src 'none'`). Their opaque origin gets no
  IPC (Phase 8, 17).
- **Paths from the window** (`src-tauri/src/chosen.rs`): commands that grant a folder to models
  or install from disk (`resolve_folder`, `preview_extension`, `add_skill`) accept a path only
  if it came from Oxide's own picker or a drop on the window. Any other path gets a native
  confirmation dialog that page script can't click. Test: `chosen_folders_cover_their_contents_only`.
- Other commands still trust their arguments. Paths are checked inside the commands (see 2).

### 2. Files models can touch
- File tools (`crates/oxide-agent/src/tools/files.rs`) resolve every path through
  `Sandbox::resolve`: the existing part is resolved by the OS (`..`, symlinks, junctions,
  letter case), and the result must lie inside a folder the user granted that chat.
- Tests:
  - `escapes_are_refused` and `links_out_of_the_grant_are_refused`;
  - the fuzz test `generated_paths_never_leave_the_grant`. It builds thousands of paths from
    `..`, separators, absolute paths, a sibling folder's name, links and odd names (`con`,
    `%2e%2e`, `æ ø`). It checks that whatever resolves lies inside the grant, and that no
    write, move or delete through those paths touches anything outside.
- **Docker sandbox**: a container per chat, with no network by default and only `/workspace`
  mounted (Phase 12b).
- **Managed Python** (`run_python`) and shell commands are **not sandboxed**. Both are off by default
  (Phase 49). On Limited each script or command asks (Manual) or goes to the safety check (Auto);
  on Full they run without asking, except for what `full_access.rs` stops (deleting, downloading,
  paths outside the shared folders). Those stops are checks of the text, not a sandbox.

### 3. Tools and approvals
- Tools that change things ask first. The approval card offers Allow once, Allow for this
  chat or Deny.
- Computer use asks twice: once for the chat (never skipped, even in scheduled runs), then per
  app at action time.
  - It refuses Oxide itself, password managers, and Windows' credential and UAC screens.
  - It never types into password, PIN or card fields, and never types card numbers or IBANs.
  - Ctrl+Alt+Esc and the bar's Stop end it at once (Phase 16).

### 4. MCP servers
- **Trust prompts for local commands** (`crates/oxide-mcp/src/trust.rs`):
  - A stdio server whose command line Oxide hasn't run before waits in `needsTrust`, and
    the Plugins page shows **Trust and start**. This covers servers added by editing
    `oxide_config.json` by hand or by another program, and servers changed since they were
    last trusted.
  - Oxide remembers a SHA-256 fingerprint of command, arguments and environment per server
    name, in `<data>/mcp-trust.json`. That file is outside the config, so a program that edits
    the config can't also mark its server trusted.
  - Saves in Settings, the Claude desktop import (after its confirmation) and desktop
    extensions (which have their own install dialog) are trusted as they are saved.
  - The first start without the file trusts the servers already configured, so upgrading
    doesn't stop existing servers.
  - Tests: `new_or_changed_local_commands_wait_until_trusted`,
    `fingerprints_cover_command_args_and_env`, and `a_damaged_file_trusts_nothing_and_no_file_trusts_all`.
  - Vitest: "holds a command added outside Oxide until it is trusted".
- Remote servers use OAuth. Their tokens are kept in the keychain.

### 5. The Chrome bridge
- It listens on localhost only and speaks WebSocket (its own RFC 6455 code) with **token
  pairing** (Phase 14):
  - A connection's first message must be `pair`, with the six-word code Oxide shows, or
    `hello`, with the 256-bit token a pairing gave. Anything else, or silence for 10 seconds,
    closes it.
  - A code is valid for 5 minutes and is withdrawn after 5 wrong tries.
- Fuzz tests (`crates/oxide-bridge`):
  - `random_and_mutated_frames_never_panic`;
  - `unmasked_oversized_and_broken_frames_are_refused`;
  - `garbage_from_many_clients_never_breaks_the_bridge`, where 130 clients send garbage, and
    afterwards pairing and calls still work.

### 6. Secrets
- API keys, MCP sign-ins and extension secrets live in the **OS keychain** (`keyring`), never
  in the database, the config or the web view's storage.
  - Windows: Credential Manager.
  - macOS: Keychain.
  - Linux: the **Secret Service** (D-Bus; GNOME Keyring or KWallet). It falls back to the
    kernel keyutils store when no Secret Service is running, and keyutils forgets keys at
    reboot. Keys saved by Oxide ≤ 0.1.1 in keyutils move to the Secret Service the next time
    they are read (Phase 18).
- **Redaction in logs** (`crates/oxide-core/src/redact.rs`, `src-tauri/src/logging.rs`):
  - Every log line, MCP server stderr lines included, goes through `redact_secrets` before it
    is written to stderr or `<logs>/oxide.log`.
  - It hides: known key prefixes (`sk-`, `sk-ant-`, `gsk_`, `AIza`, `ghp_`, …), `Bearer`/`Basic`
    credentials, JWTs, and values of secret-named keys (`api_key=`, `"token":`,
    `Authorization:`, `?access_token=`, `PASSWORD=`).
  - It errs on the side of hiding too much.
  - Tests are in both files.
- **Export all** replaces every `env` and `headers` value in the exported config and leaves
  out keychain contents and tokens (Phase 17). **Delete all** removes the keychain entries
  too.

### 7. Updates
- Update bundles are minisign-signed. The public key is in `tauri.conf.json`; the private key
  is only in the user profile and the GitHub secret. Local builds don't look for updates
  (Phase 17).
- Installers are **not code-signed** yet, so Windows SmartScreen warns and macOS needs
  right-click → Open.

### 8. Utility Apps (Phase 20)
- An app (built-in, cloned or imported from an `.oxideapp` file) runs in an `<iframe>` sandboxed
  without `allow-same-origin`, loaded from the `oxide-app` scheme (`src-tauri/src/app_frame.rs`).
  Its CSP allows no network at all: scripts, styles, images and fonts only from the frame itself,
  `data:` and `blob:`; `connect-src 'none'`. It has no IPC; it talks only to the main window by
  `postMessage`, and the main window accepts messages only from that frame's window.
- Every SDK method that reaches models, the web, connectors, Python, the sandbox, the browser
  agent or Chrome needs a capability the app's manifest declares **and** the user allowed for that
  app (asked once, revocable in the app's settings). The backend checks both
  (`oxide-agent/src/apps/runtime.rs`), not the frontend. Files are picked and saved through
  native dialogs; storage is per app in the database.
- Grants, keys and storage are never part of an app's folder or export; importing an app with the
  id of an own app replaces it and forgets its grants and keys. Imports are checked for unsafe
  paths and size before anything is written.
- `run_python`-style code from an app is not sandboxed, as in chats; the approval card says so.

### 9. Bug reports and feature requests (Phase 31)
- Reports become **public** GitHub issues on `sitefactorydk-collab/oxide` (a fork's build sets
  `OXIDE_ISSUES_REPO`). Nothing is sent without the user's click on **Send** in the report
  dialog, or their approval of the `report_issue` card in a chat, which always asks (Manual and
  Auto, scheduled runs included; no Allow always). The exact text is shown before sending.
- Attached, each part viewable and untickable: Oxide's version, the OS and architecture, the
  chat's provider kind and model (never endpoints, keys or names), and the last lines of
  `oxide.log` (at most 200 lines / 20 KB). Everything attached, and the title and text, pass
  `redact` (keys, tokens) and `report::scrub`: the home folder becomes `~`, the user name
  `[user]` (common names like `info` are left alone, their home folder is still replaced),
  e-mail addresses `[email]`. No chat content, files or screenshots are attached automatically;
  a chat's model writes the report from the conversation only when the user asks it to.
- Writing up with AI and ranking similar issues send the description (and the similar issues'
  public titles) to the user's own chosen model, like any chat message.
- Issues are created through the signed-in GitHub account's token (Phase 29's keychain entry);
  signed out, Oxide opens a pre-filled `issues/new` page in the browser instead. Signing in from
  the report dialog asks only for `public_repo`. The similar-issue search runs anonymously when
  no account is signed in.

### 10. Games in Creative Studio (Phase 50)
- A game is a folder the user picked. It is the user's (or a model's) own code and runs in an
  `<iframe>` with `allow-scripts allow-same-origin allow-pointer-lock`: it needs its own origin
  for its saves, and that origin (`http://g-<id>.localhost:<port>`) is never Oxide's. No
  capability names a remote origin, so the frame gets no command; it can't navigate the window
  or open others. Unlike Utility Apps, a game **has** network access, like any web page.
- The preview server serves a game's folder only while the game is open (after **Open in
  browser**: until Oxide closes), to exactly that `Host`, read-only, confined like other
  previews. `frame-src` names the server's eight ports; a wildcard port would also let a game's
  frame load Oxide's own window.
- The bridge added to a game's pages (`src/gameframe/bridge.ts`) shares the page with the game,
  so whatever it sends is untrusted: the window checks frame, origin, nonce and shape, shows it
  as text only, and pictures are decoded and written anew.
- WebView2's `LocalNetworkAccessChecks` is off for Oxide's windows
  (`src-tauri/src/webview.rs`): with it, the packaged app can't frame a page from this
  computer. Oxide's own policies still decide what its window and the sandboxed frames reach;
  a game could reach local servers either way, since it comes from this computer itself.
- **The Game Creator (Phase 51)** writes in a game's folder only for a new game (never over a file
  that is there), a save in the Code view, and a restore. Paths go through the same checks as the
  file tools, so links can't lead out of the folder. A restore writes only paths a checkpoint
  recorded, and deletes only files the user ticked that the checkpoint made just before holds.
- `game_preview` runs without a card: it reloads the user's own game in its own frame. What comes
  back (console lines, a picture) is the game's word; the picture is decoded and written anew.
- **Scene and Assets (Phase 51b).** The scene tree and the selected object come from the game's own
  page: every message is checked for its shape and size and only shown as text. What the user sends
  on with **Ask about this** is put into the message box, so he sees it before the model does.
  `scene_edit` and typed numbers write only `scenes/*.json` in the game's folder, through the file
  tools' sandbox; `scene_edit` asks like any file change.
- The asset viewer is a page of Oxide's served under `__oxide/` at an open game's address, in the
  same kind of frame as the game and with no more rights. It can read earlier contents of the game's
  models from its checkpoints, by the content's SHA-256, and nothing else of Oxide's.
- The Assets view calls one tool of the user's Blender connector by itself, `get_scene_info`, which
  only reads, to say whether Blender is open. Not while a reply runs.

## Known limitations
- `run_python` runs with the user's rights (it asks first, every time).
- A local MCP server runs with the user's rights once trusted. Trust covers its command line,
  not what the program does.
- Commands other than those in 1 trust their arguments from the main window. The main
  window's own script is trusted.
- Linux without a Secret Service (a bare window manager, a container) stores keys in keyutils,
  which forgets them at reboot.
- npm dependencies: see the triage in `PROGRESS.md` (Phase 18).

## Reporting
Open a private security advisory on GitHub (`sitefactorydk-collab/oxide` → Security →
Report a vulnerability) rather than a public issue.
