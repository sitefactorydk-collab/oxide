# Oxide for Chrome

A Manifest V3 extension that lets the Oxide desktop app work in tabs of your everyday Chrome
(or Edge, Brave, or another Chromium browser), after you pair it with Oxide.

## Install (load unpacked)

1. Build it: `npm run extension` in the Oxide folder. The result is `extension/dist`.
2. Open `chrome://extensions`, switch on **Developer mode** (top right), click **Load unpacked**
   and pick the `extension/dist` folder.
3. Pin the Oxide icon (puzzle-piece menu → pin) so its popup is one click away.

After `git pull` or a rebuild, click the reload arrow on the extension's card in
`chrome://extensions`.

## Pair

1. In Oxide: **Settings → Chrome**, switch on **Let models use Chrome**, click **Pair**. Oxide
   shows six words (valid for 5 minutes, 5 tries).
2. In Chrome: click the Oxide icon, type the six words (and the port, if you changed it in Oxide),
   click **Pair**. The popup says **Connected to Oxide**.

Pairing gives the extension a long random token. Oxide keeps it in the system keychain, the
extension in `chrome.storage.local`. It only works from this extension (its id) on this
computer. **Unpair** in the popup, or **Forget** in Oxide's Settings → Chrome, ends it.

## What it can do

Oxide's models get these tools (as `chrome__<tool>`) while a paired Chrome is connected:

| Tool | Does |
|---|---|
| `tabs_list` | Lists the open tabs (id, title, address). |
| `tabs_create` | Opens a new tab (optionally at an address); the chat works in it. |
| `tabs_select` | Makes one of your tabs the one the chat works in. |
| `tabs_close` | Closes a tab Oxide opened for this chat (never yours). |
| `navigate` | Opens an address (or searches Google for words), or goes `back` / `forward` / `reload`. |
| `read_page` | The page as text, with links, buttons and fields numbered `[3] button "Search"`. A button's own text comes up to 600 characters (from 0.1.17), a link's up to 100. |
| `find` | Finds numbered elements matching words. |
| `click` | Clicks an element by number, by its text, or at a spot of a screenshot. A real link (`<a href>`) that can't be clicked (covered, or the page didn't go anywhere) is opened by its address instead. |
| `type` | Types into a field (optionally pressing Enter). |
| `press_key` | Presses a key or combination (`Enter`, `Escape`, `Tab`, `ctrl+a`). |
| `scroll` | Scrolls the page or an element into view. |
| `form_input` | Sets a select, checkbox, radio button or field. |
| `screenshot` | A JPEG of the visible part of the tab (`chrome.tabs.captureVisibleTab`). |
| `get_console` | Console messages and uncaught errors of the page. |
| `play` | Playtests a **local** page (`127.0.0.1`, `localhost`: an `open_preview` address or a dev server) with real keyboard and mouse input through Chrome's debugger interface: keys held and released on a timeline, clicks, drags, wheel and typing; `eval` steps that run JavaScript once (setup, teleports, resets); `until` steps that wait for an expression to become true (so a held key moves until a position); read-only `watch` expressions read every 100 ms and summarized (start, end, min, max, changes); and frames taken while it runs (one contact sheet plus the last frame, or none with `frames.max: 0`). |

Tabs Oxide opens go into an orange **Oxide** tab group.

## Safety

- **Pairing is the permission.** Once paired, Oxide may use any site without asking, except
  sites you block in the popup. Switch on **Ask before Oxide uses a new site** in the popup to get
  a prompt in the tab the first time a chat uses a site (*Don't allow*, *Allow for this chat* or
  *Always allow*); the popup lists your choices and lets you remove them.
- **A banner and Stop.** While Oxide works in a tab, the tab has an orange frame and an "Oxide is
  controlling this tab" pill with **Stop**. Stop ends Oxide's control and stops the reply in
  Oxide. The popup's **Stop Oxide** does the same for every tab.
- **No passwords or payment cards.** `type` and `form_input` refuse password, one-time-code and
  card fields; the model is told to ask you.
- **Browser pages are off limits.** `chrome://` pages and the Chrome Web Store can't be read or
  scripted by any extension.
- Oxide can also ask before each action (opening, clicking, typing, playing): Settings → Chrome →
  approvals (off by default).
- **`play` is for local pages only.** Real input and reading values from the page run only on
  `127.0.0.1` and `localhost`, never on sites you're signed in to.
- The prompt and the banner live in closed shadow roots and only react to real clicks, so a page
  can't press them for you.

## Sound

Tabs Oxide opens on websites are muted from the start (from 0.1.18), so a video that plays while
a model reads its page doesn't disturb. Only the tab is muted: the site's own volume stays as it
is. Local pages keep their sound, your own tabs are left alone, and a tab you unmute stays so.

## Overlays

Before each step Oxide puts the rules in `static/overlays.css` (cookie and consent banners from
the common consent tools, and a few hand-made ones) into the page, so they don't cover what the
model clicks. When one of them is on the page, the scroll lock it put on `<html>`/`<body>`
(`overflow: hidden`, `position: fixed`, `pointer-events: none`) is undone too. Nothing is
accepted or refused: the banner is only hidden.

Add your own rules in the popup under **Overlays** (whole rules, e.g.
`#promo-popup { display: none !important; }`), or in `static/overlays.css` and rebuild.

## Limits

- Clicks and keys (`click`, `type`, `press_key`) are synthetic DOM events: they work on nearly all
  sites, but a page can tell them from real input (no `keyCode`, `isTrusted` false), and keys
  have no default action except the ones the extension carries out (Enter submits, Tab moves
  focus, PageUp/PageDown/Home/End scroll). Games ignore them; `play` sends real input instead.
- `play` attaches Chrome's debugger (the `debugger` permission, from version 0.1.3) to the tab
  for the length of the call, so Chrome shows its "started debugging this browser" bar meanwhile.
  Closing that bar ends the call. It only runs on local pages, at most 300 steps and 60 seconds a
  call, 20 seconds with a recording (an `until` counts its timeout; 20 seconds before 0.1.16).
  If the tab's DevTools are open, Chrome may refuse it.
- A held clock between calls (from 0.1.16): with `hold` `"auto"` (the default; when the page
  draws with `requestAnimationFrame`) or `true`, a call ends with the page's clock held: the
  stepped clock of recordings stays installed and stops, so animation loops, `performance.now`
  and `Date.now` stand still while the model thinks. The next `play` on that tab releases it at
  its start, after its setup evals, continuing from the held game time, and says how long the
  hold lasted. It is also released when the reply ends, before `navigate` (and reload), when
  the link to Oxide drops, and by the page itself after 10 minutes. Timers (`setTimeout`,
  `setInterval`) and audio keep real time. `"hold": false` leaves the page running; then, when
  a watched value from the end of the last call differs from this call's first reading, the
  result says the page kept running between the calls.
- Where mouse steps land (from 0.1.16): before every `move`, `click`, `mouse_down`, `mouse_up`
  and `wheel`, the extension finds the element at the point (the topmost that takes pointer
  events, as a real click would) and the timeline names it (`on #orb-frame (inside #life-orb)`,
  or `on div.slot in #bottom-bar` for an element without an id). A step's `on` (a CSS selector)
  or the call's `click_on` skips the step when the element isn't that one or inside it
  (`click_on` doesn't apply to `move`). Without them, when expression-based clicks land on
  something other than the first one's element, the result sums that up once.
- An `until` that is true at its first check says "already true when the step began (it waited
  for nothing)", and when every `until` of a call was, the result says so (from 0.1.16).
- A playtest viewport (from 0.1.16): `"viewport": {"width": 1280, "height": 800}` emulates that
  page size for the tab (`Emulation.setDeviceMetricsOverride`, keeping the device's scale)
  until the reply ends or the tab navigates; the debugger stays attached between calls
  meanwhile. Settings → Chrome → Playtest viewport applies one to every playtest.
- An `eval` step's result comes back in full up to 1,500 characters (longer ones are cut, with
  how many characters were left out), 6,000 characters per call in all; after that, results are
  cut to 60 characters. `watch` readings and `until`'s last value are cut to 60 characters.
  Watched text made of digits keeps its leading zeros (`"007"` is text, not 7; from 0.1.9).
- A `click` step holds the button 80 ms, like a real click (`ms` changes it; from 0.1.10), so
  games that read the mouse button once a frame see it. A run of only `eval` steps takes no
  frames unless `frames.max` asks for them.
- Mouse steps (`move`, `click`, `mouse_down`, `mouse_up`, `wheel`) take `[x, y]` in screenshot
  pixels, or (from 0.1.11) an expression returning the point in page pixels, or (from 0.1.12) a
  CSS selector (the element's middle), read just before the step and converted by the
  extension; a point off the page, or a selector that matches nothing shown, skips the step.
- Close-up frames (from 0.1.13): `"frames": {"around": "game.debug.screen(x, z)", "size": 320}`
  takes each frame as a square of `size` page pixels (80–1200, default 320) around the point a
  CSS selector or an expression gives, read again just before each frame so a moving thing
  stays in it. The square is taken at the device's scale (sharp, not cut from a scaled-down
  frame) and moved to stay inside the viewport. When the point is off the page or the
  selector or expression fails, that frame is the full viewport and the timeline says why
  (once per reason). Use it instead of moving the game's camera or saving and cropping
  screenshots.
- Close-up recordings (from 0.1.15): `"record": {"fps": 30, "around": "game.debug.screen(x, z)",
  "size": 320}` takes each recorded frame as a square of `size` page pixels (80–1200, default
  320) around the point a CSS selector or an expression gives, read at that frame in the same
  task as `watch`. The square is taken with `Page.captureScreenshot`'s clip at the device's
  scale, so it is sharp; `max_side` only caps a side larger than itself. A frame whose point
  can't be found is the full viewport (scaled to `max_side`), and the timeline says why once
  per reason. Each recorded frame carries its point (`at`) and clip (`clip`, page pixels; none
  for a full frame), and each `record_frame` batch carries the viewport (`page`, `dpr`).
  `frames.around` (with `frames.size`) given beside `record` is taken as `record.around`. With
  the live clock, close-ups are clipped screenshots at most at `fps`, timed by real time
  (Chrome's screencast only gives full frames). To look closely at something small or fast,
  record this way: crops of full recorded frames are only as sharp as `max_side`.
- Frames asked of a run whose steps are all setup evals (from 0.1.15): the result says that
  every frame shows the end state (setup evals run before frames start) and suggests a
  `{"wait": 200}` between the changes, or recording.
- Recordings (from 0.1.14): `"record": {"fps": 20, "clock": "stepped", "max_side": 1280,
  "duration_ms": 0}` records the timed part of the run (after the setup evals, until the last
  step or `duration_ms`), at most 20 s and 600 frames; `watch` is read at every recorded frame,
  in the same task as the picture (so `watch_every_ms` doesn't apply). Oxide adds the
  recording's id. The frames go to Oxide as they are taken, a few per `record_frame`
  message, and a closing `record_frame` with `done` gives the clock used, the real frame rate,
  the longest gap, the viewport and the number of frames sent. The result carries no pictures
  unless `frames.max` picks some of the recorded frames; Oxide adds the recording's facts and
  busiest moments, and serves its frames with `chrome__frames` (from disk, also with Chrome
  closed).
  - `"clock": "stepped"` (default, for games driven by `requestAnimationFrame`): a small clock
    installed in the page without a reload replaces `performance.now`, `Date.now`,
    `requestAnimationFrame` and `cancelAnimationFrame`. Each frame it moves game time exactly
    `1000/fps` ms, runs the queued animation callbacks with the new time, waits for the page to
    present (two real animation frames, or 150 ms in a background tab), reads `watch` and takes
    the picture. Step times, key holds, `until` and waits count in game time; timers and audio
    stay on real time. Afterwards the real clock comes back, continuing from the game time
    reached (no jump); if nothing steps the clock for 3 s it restores itself. A game that
    keeps its own copy of `requestAnimationFrame` or `performance.now` from before isn't
    stepped: with no animation callback within 500 ms the run falls back to live and says so.
  - `"clock": "live"` (any page): Chrome's screencast (`Page.startScreencast`, JPEG), frames
    acknowledged as they come and kept at most `fps` a second; times come from the
    screencast's own timestamps. Chrome sends a frame only when the page repaints.
- `watch` and `until` expressions must only read: ones that look like changes (assignments,
  `++`, `set…(`, `push(`, …) are refused before the run, with a pointer to `eval`.
- Only the top frame of a page is read and acted on (not iframes).
- Console messages are recorded on the sites a chat works on, from the start of each page load
  while it works there (a small script in the page's own world). Messages from before that are
  not seen. While it records, DevTools shows `console-hook.js` as the source of console lines.

## How it talks to Oxide

A WebSocket to `ws://127.0.0.1:<port>/` (default 47820). Oxide accepts only
`chrome-extension://` origins with a `Host` of this computer, and only `pair` or `hello` as the
first message (within 10 seconds). Messages are JSON-RPC 2.0:

| Direction | Message |
|---|---|
| → Oxide | `pair {code, name, version, protocol: 1}` → `{browserId, token, oxideVersion}` |
| → Oxide | `hello {browserId, token, name, version, protocol: 1}` → `{browserId, oxideVersion}` |
| → Oxide | `ping` every 20 s → `"pong"` (keeps the service worker awake) |
| → Oxide | `session/stopped {session}` (notification: Stop was pressed) |
| → Oxide | `record_frame {recording, frames: [{n, t, data, values, at?, clip?}], page, dpr}` or `{recording, done: {…, around, size}}` (notifications while a recorded `play` runs; from 0.1.14; `at`, `clip`, `page`, `dpr`, `around` and `size` from 0.1.15) |
| ← Oxide | `tools/call {session, name, arguments}` → `{content: [{type: "text" \| "image", …}], isError}` |
| ← Oxide | `session/release {session, closeTabs}` (notification: the chat's reply ended; banners come down; with `closeTabs` the tabs Oxide opened for the chat close) |

Errors: `-32001` unknown pairing (the extension forgets its token), `-32002` no code waiting,
`-32003` wrong code, `-32004` protocol mismatch. Close codes: `4001` unauthorized, `4002`
replaced by a newer connection of the same browser, `4003` unpaired in Oxide.

**Keep-alive:** Chrome keeps a service worker running while WebSocket messages flow (Chrome 116+);
Oxide pings every 20 s and the extension pings back. If Chrome stops the worker anyway, a
30-second `chrome.alarms` alarm wakes it and it reconnects (with backoff up to 30 s).

## Develop and test

- `npm run extension` builds; `npm run typecheck` checks it with the rest of the frontend.
- `crates/oxide-bridge/tests/real_chrome.rs` pairs the built extension in a real Chrome through its
  popup and drives every tool against a local test site (needs Python Playwright and a Chrome that
  loads unpacked extensions from the command line, such as Chrome for Testing):
  `OXIDE_TEST_CHROME=/path/to/chrome cargo test -p oxide-bridge --test real_chrome -- --ignored`.

## Chrome Web Store (later)

Not published yet. Notes for when it is:

- `npm run extension`, then zip the **contents** of `extension/dist` (manifest at the zip's root).
- Store review will ask why it needs `<all_urls>`, `scripting`, `tabs` and `tabGroups`: Oxide
  reads and acts on whatever site the user asks for, on sites the user hasn't blocked.
- The store gives the extension a fixed id. Pairings are bound to the id, so users of an unpacked
  build pair again after switching.
- Privacy: nothing leaves the computer except to Oxide on `127.0.0.1`; what Oxide sends to its
  model provider is up to the user's settings there.
- Store listing icons (128×128) and screenshots (1280×800) need making; the icons here come from
  Oxide's own logo.
