//! The Chrome extension's tools (Phase 14), as models get them: `chrome__tabs_list`,
//! `chrome__navigate`, `chrome__read_page`, `chrome__click`, … They run in the user's own
//! Chrome through `oxide-bridge`; the descriptions here match `extension/src/background.ts`.

use oxide_core::chrome::{
    CHROME_CLICK, CHROME_FIND, CHROME_FORM_INPUT, CHROME_FRAMES, CHROME_GET_CONSOLE,
    CHROME_NAVIGATE, CHROME_PLAY, CHROME_PRESS_KEY, CHROME_READ_PAGE, CHROME_SCREENSHOT,
    CHROME_SCROLL, CHROME_SERVER, CHROME_TABS_CLOSE, CHROME_TABS_CREATE, CHROME_TABS_LIST,
    CHROME_TABS_SELECT, CHROME_TOOLS, CHROME_TYPE, chrome_tool_reads_only,
};
use serde_json::{Value, json};

use super::{ToolEntry, ToolKind, api_name};

/// `read_page`'s own default length (`READ_DEFAULT` in the extension).
pub const READ_DEFAULT_CHARS: usize = 20_000;

fn describe(tool: &str) -> (&'static str, &'static str, Value) {
    let empty = json!({ "type": "object", "properties": {} });
    match tool {
        CHROME_TABS_LIST => (
            "List tabs",
            "List the tabs open in the user's Chrome: id, title and address, and which one this \
             chat works in.",
            empty,
        ),
        CHROME_TABS_CREATE => (
            "Open a tab",
            "Open a new tab in the user's Chrome (optionally at an address) and work in it from \
             now on. Returns the page like chrome__navigate.",
            json!({
                "type": "object",
                "properties": {
                    "url": { "type": "string", "description": "Address to open, or search words. Leave out for an empty tab." }
                }
            }),
        ),
        CHROME_TABS_SELECT => (
            "Use a tab",
            "Work in one of the user's existing tabs (by its id from chrome__tabs_list), e.g. a \
             page they have open and are signed in to.",
            json!({
                "type": "object",
                "properties": { "tab_id": { "type": "integer", "description": "The tab's id." } },
                "required": ["tab_id"]
            }),
        ),
        CHROME_TABS_CLOSE => (
            "Close a tab",
            "Close a tab Oxide opened for this chat (default: the one it works in now). The \
             user's own tabs can't be closed.",
            json!({
                "type": "object",
                "properties": { "tab_id": { "type": "integer", "description": "The tab's id." } }
            }),
        ),
        CHROME_NAVIGATE => (
            "Open a page in Chrome",
            "Open an address in this chat's tab in the user's Chrome (a new tab when there is \
             none) and return the page's text with links, buttons and fields numbered for \
             chrome__click and chrome__type. Search words instead of an address search Google. \
             \"back\", \"forward\" and \"reload\" move in the tab's history.",
            json!({
                "type": "object",
                "properties": {
                    "url": { "type": "string", "description": "The address, search words, or back / forward / reload." }
                },
                "required": ["url"]
            }),
        ),
        CHROME_READ_PAGE => (
            "Read the page",
            "Read this chat's tab as text: headings, text, and numbered links, buttons and fields \
             ([3] button \"Search\"). Numbers change when the page changes, so read again after \
             acting. Long pages are cut; pass start to read on, or filter \"interactive\" for the \
             numbered elements only.",
            json!({
                "type": "object",
                "properties": {
                    "start": { "type": "integer", "minimum": 0, "description": "Character to start at." },
                    "max_chars": { "type": "integer", "minimum": 1000, "maximum": 100000,
                                   "description": "Most characters to return (default 20000)." },
                    "filter": { "type": "string", "enum": ["all", "interactive"],
                                "description": "interactive: only the numbered elements." }
                }
            }),
        ),
        CHROME_FIND => (
            "Find on the page",
            "Find links, buttons and fields on the page matching words (\"search box\", \"add to \
             cart\"), numbered for chrome__click and chrome__type, plus lines of text that \
             mention them.",
            json!({
                "type": "object",
                "properties": {
                    "query": { "type": "string", "description": "What to look for." },
                    "limit": { "type": "integer", "minimum": 1, "maximum": 50 }
                },
                "required": ["query"]
            }),
        ),
        CHROME_CLICK => (
            "Click",
            "Click an element by its number (ref), by its visible text, or at x/y pixels of the \
             last chrome__screenshot. Returns the page after the click (links that open a new \
             tab are followed).",
            json!({
                "type": "object",
                "properties": {
                    "ref": { "type": "integer", "description": "The element's number from read_page or find." },
                    "text": { "type": "string", "description": "Visible text of the element, when there is no number." },
                    "x": { "type": "number", "description": "Pixels from the left of the screenshot." },
                    "y": { "type": "number", "description": "Pixels from the top of the screenshot." }
                }
            }),
        ),
        CHROME_TYPE => (
            "Type",
            "Type into a text field (by number, or by its label or placeholder). Replaces what is \
             there unless clear is false; submit presses Enter afterwards and returns the page. \
             Password and payment-card fields are refused: ask the user to fill those in.",
            json!({
                "type": "object",
                "properties": {
                    "text": { "type": "string", "description": "What to type." },
                    "ref": { "type": "integer", "description": "The field's number." },
                    "field": { "type": "string", "description": "The field's label or placeholder, when there is no number." },
                    "submit": { "type": "boolean", "description": "Press Enter afterwards." },
                    "clear": { "type": "boolean", "description": "Replace the field's text (default) instead of adding to it." }
                },
                "required": ["text"]
            }),
        ),
        CHROME_PRESS_KEY => (
            "Press a key",
            "Press a key or combination on the focused element or a numbered one: Enter, Escape, \
             Tab, ArrowDown, PageDown, ctrl+a, …",
            json!({
                "type": "object",
                "properties": {
                    "key": { "type": "string", "description": "The key, e.g. Enter or ctrl+a." },
                    "ref": { "type": "integer", "description": "The element to press it on." }
                },
                "required": ["key"]
            }),
        ),
        CHROME_SCROLL => (
            "Scroll",
            "Scroll the page (up, down, left, right, top, bottom; amount in screens) or a \
             numbered element into view.",
            json!({
                "type": "object",
                "properties": {
                    "direction": { "type": "string", "enum": ["up", "down", "left", "right", "top", "bottom"] },
                    "amount": { "type": "number", "description": "Screens to scroll (default 1)." },
                    "ref": { "type": "integer", "description": "Scroll this element into view instead." }
                }
            }),
        ),
        CHROME_FORM_INPUT => (
            "Set a form field",
            "Set a numbered form field: a select's option (by its text or value), a checkbox or \
             radio button (true or false), or any other field's value.",
            json!({
                "type": "object",
                "properties": {
                    "ref": { "type": "integer", "description": "The field's number." },
                    "value": { "description": "The option, true/false, or the value." }
                },
                "required": ["ref", "value"]
            }),
        ),
        CHROME_SCREENSHOT => (
            "Screenshot",
            "Take a screenshot of the visible part of this chat's tab.",
            empty,
        ),
        CHROME_GET_CONSOLE => (
            "Console messages",
            "Read the page's console messages and uncaught errors (recorded while Oxide works on \
             the site, from each page's start). pattern filters them (a regular expression).",
            json!({
                "type": "object",
                "properties": {
                    "pattern": { "type": "string" },
                    "only_errors": { "type": "boolean" },
                    "limit": { "type": "integer", "minimum": 1, "maximum": 500 },
                    "clear": { "type": "boolean", "description": "Forget the messages after reading them." }
                }
            }),
        ),
        CHROME_PLAY => (
            "Playtest",
            "Playtest a game or an interactive page in this chat's tab with real keyboard and \
             mouse input (keys can be held). Local pages only: an open_preview address or a dev \
             server on 127.0.0.1 / localhost. steps run in order (at most 300; 60 s in all, 20 s \
             with a recording). Do a fight, a chase or anything else timed inside one call \
             (click, until it starts, click again, until it's over): the call ends with the \
             page's clock held (hold, default \"auto\" for pages that draw with \
             requestAnimationFrame), so nothing moves while you think, and the next call \
             releases it at its start, after its setup evals; hold: false lets the page run \
             between calls. Steps: \
             {\"down\": key} / {\"up\": key} hold and release a key; {\"press\": key, \"ms\": 80} \
             taps it; {\"wait\": ms}; {\"until\": expr, \"timeout\": 2000} waits until a \
             JavaScript expression is true (held keys stay held, so down → until → up moves \
             until a position; add \"stop\": true to end the run if it times out); \
             {\"eval\": js} runs JavaScript once on the page, for setup, teleports, cheats and \
             resets (eval steps at the start run before the clock, frames and watch start; \
             const/let names are local to each eval step, so keep values for later with \
             window.name = …). An eval step's result comes back in full up to 1,500 characters \
             (6,000 per run): return the values you need from the step itself \
             (JSON.stringify({…})) instead of storing them on window and reading them back in \
             pieces. {\"move\": [x, y]}, {\"click\": [x, y]} (held 80 ms like a real click; \
             \"ms\" to change it), {\"mouse_down\": [x, y]}, \
             {\"mouse_up\": [x, y]}, {\"drag\": [x1, y1, x2, y2], \"ms\": 300}, \
             {\"wheel\": [x, y], \"dy\": 300}; {\"type\": \"text\"} types real keys (never code: \
             use eval); {\"frame\": true} takes an extra frame. Keys: KeyW, w, Space, ArrowUp, \
             Shift, Enter, Escape, Digit1, F1, … x and y are pixels of chrome__screenshot. \
             Instead of [x, y], move, click, mouse_down, mouse_up and wheel take a CSS \
             selector (the middle of the element it matches: {\"click\": \"#inventory .slot\"}) \
             or a JavaScript expression that returns the point in page pixels ([x, y] or \
             {x, y}, as getBoundingClientRect or a 3D projection gives: \
             {\"click\": \"game.debug.screen(5, 3)\"}), read just before the step. Use them to \
             click things in a moving scene or a page; Oxide converts the pixels. The timeline \
             names the element each mouse step lands on (\"on #orb-frame (inside #life-orb)\"); \
             set click_on to the game's canvas (\"click_on\": \"#game-canvas\") when clicking \
             floor points or enemies, so a click that would land on the HUD is skipped (and \
             named) instead of pressing it; a step's own \"on\" does the same for one step, \
             hover moves included. An until that is already true when its step begins waited \
             for nothing and proves nothing: the timeline says so. viewport: {\"width\": 1280, \
             \"height\": 800} emulates a taller page for the tab until the reply ends, when the \
             window is short. watch \
             takes read-only JavaScript expressions (e.g. \"player.getPosition().y\", \"score\") \
             read every watch_every_ms (default 100); the result gives start, end, min and max \
             with times for numbers and each change for other values, and names sudden changes \
             (a teleport, respawn or reset, or an instant event such as a bounce: check which). watch and until must only \
             read: anything that changes the page belongs in an eval step. Frames (default 4 \
             with watch, 8 without, spread over the run) come back as a contact sheet plus the \
             last frame larger; frames.max 0 returns numbers only, which is much cheaper while \
             you tune. To see a character or an object up close, give frames.around the game's \
             own screen-point helper or a CSS selector (\"frames\": {\"around\": \
             \"game.debug.screen(x, z)\", \"size\": 320}): each frame is then a sharp square of \
             that many page pixels around the point, read again before each frame so a moving \
             thing stays in it. Don't move the game's camera, and don't download or crop \
             pictures. For anything fast (a swing, a hit, a jump), record once instead of \
             re-timing frames: \"record\": {\"fps\": 20} records the timed part densely (up \
             to 600 frames and 20 s; record.duration_ms keeps recording after the last step) \
             with the watch values read at every frame; the stepped clock (the default) moves \
             the game's time exactly 1000/fps ms per frame, so step times, key holds and until \
             count in game time (timers and audio stay on real time), and the live clock (for \
             pages not driven by requestAnimationFrame) takes frames when the page repaints. \
             To look closely at something small or fast, record with record.around set to the \
             game's screen-point helper or a CSS selector (\"record\": {\"fps\": 30, \
             \"around\": \"game.debug.screen(x, z)\", \"size\": 320}): each recorded frame \
             is then a sharp close-up at screen resolution, read at that frame so a moving \
             thing stays in the middle; crops of full recorded frames aren't sharp. A \
             recording returns numbers and its busiest moments (near the point when there is \
             one), no pictures (frames.max still works beside it); then ask chrome__frames for \
             the frames that settle it. Don't replay the same scene just to re-time frames, and \
             don't build your own per-frame sampler in an eval step: record does that. Console \
             errors during the run are listed. Example: [{\"eval\":\"player.setPosition(0,1,0)\"},\
             {\"down\":\"KeyW\"},{\"until\":\"player.getPosition().z < -5\",\"timeout\":3000},\
             {\"press\":\"Space\",\"ms\":150},{\"wait\":700},{\"up\":\"KeyW\"}]. Chrome shows a \
             debugging bar while it runs. When the user gives an exact call, run it as written. \
             When they ask for a run from a fresh load, do it before changing any file. Write a \
             result only with the playtest line that shows it; anything else goes under Not \
             tested.",
            json!({
                "type": "object",
                "properties": {
                    "steps": {
                        "type": "array",
                        "minItems": 1,
                        "maxItems": 300,
                        "description": "What to do, in order: down, up, press (+ms), wait, until (+timeout, stop), eval, move, click (+button, count, ms), mouse_down, mouse_up, drag (+ms), wheel (+dx, dy), type, frame. Mouse steps take \"on\" (a CSS selector the point must be on, else the step is skipped).",
                        "items": { "type": "object" }
                    },
                    "frames": {
                        "type": "object",
                        "properties": {
                            "max": { "type": "integer", "minimum": 0, "maximum": 16, "description": "Most frames (default 4 with watch, 8 without); 0 for numbers only." },
                            "every_ms": { "type": "integer", "minimum": 50, "maximum": 2000, "description": "Shortest gap between frames (default 200)." },
                            "around": { "type": "string", "description": "Close-up frames: a CSS selector or a read-only JavaScript expression returning a point in page pixels (e.g. \"game.debug.screen(x, z)\"), read before each frame; each frame is a square around it. Falls back to the full viewport, saying why, when the point can't be found." },
                            "size": { "type": "integer", "minimum": 80, "maximum": 1200, "description": "Side of the close-up square in page pixels (default 320)." }
                        }
                    },
                    "hold": {
                        "description": "End the call with the page's clock held until the next chrome__play (or the reply's end): \"auto\" (default: when the page draws with requestAnimationFrame), true or false."
                    },
                    "click_on": {
                        "type": "string",
                        "description": "A CSS selector (e.g. the game's canvas, \"#game-canvas\"): click, mouse_down, mouse_up and wheel steps whose point isn't on it are skipped and named. A step's own \"on\" overrides it, and applies to move too."
                    },
                    "viewport": {
                        "type": "object",
                        "description": "Emulate this page size (page pixels) for the tab until the reply ends or the tab navigates.",
                        "properties": {
                            "width": { "type": "integer", "minimum": 320, "maximum": 3840 },
                            "height": { "type": "integer", "minimum": 240, "maximum": 2160 }
                        },
                        "required": ["width", "height"]
                    },
                    "watch": {
                        "type": "array",
                        "maxItems": 8,
                        "items": { "type": "string" },
                        "description": "Read-only JavaScript expressions to read during the run."
                    },
                    "watch_every_ms": {
                        "type": "integer",
                        "minimum": 30,
                        "maximum": 2000,
                        "description": "How often to read watch (default 100; a recording reads watch at every frame instead)."
                    },
                    "record": {
                        "type": "object",
                        "description": "Record the timed part densely to disk (up to 600 frames, 20 s), each frame with its time and the watch values at that moment; then look with chrome__frames.",
                        "properties": {
                            "fps": { "type": "integer", "minimum": 1, "maximum": 60, "description": "Frames per second (default 20)." },
                            "clock": { "type": "string", "enum": ["stepped", "live"], "description": "stepped (default): game time moves exactly 1000/fps ms per frame (games driven by requestAnimationFrame; falls back to live otherwise). live: Chrome's screencast, real time, any page." },
                            "max_side": { "type": "integer", "minimum": 480, "maximum": 1920, "description": "Longest side of a recorded frame in pixels (default 1280)." },
                            "duration_ms": { "type": "integer", "minimum": 0, "maximum": 20000, "description": "Keep recording at least this long, also after the last step." },
                            "around": { "type": "string", "description": "Close-up recording: a CSS selector or a read-only JavaScript expression returning a point in page pixels (e.g. the game's \"game.debug.screen(x, z)\"), read at every frame with watch; each frame is a sharp square around it at screen resolution (max_side only caps a larger side). A frame whose point can't be found is the full viewport, saying why." },
                            "size": { "type": "integer", "minimum": 80, "maximum": 1200, "description": "Side of the close-up square in page pixels (default 320)." }
                        }
                    }
                },
                "required": ["steps"]
            }),
        ),
        CHROME_FRAMES => (
            "Recording frames",
            "Look at frames of a chrome__play recording (served from disk, so it works with \
             Chrome closed and after the tab is gone), as often as you like, without playing \
             again. Pick frames by time (from_ms / to_ms, with every for each Nth frame or count \
             to spread them evenly) or by number (frames: [12, 14, 16]); at most 12 per call \
             (max, default 6). around makes close-ups: [x, y] in page pixels, or the name or \
             number of a watched value that returns a point (e.g. the watch expression \
             \"game.debug.screen(x, z)\"), read at each frame so a moving thing stays in the \
             middle; size is the square's side in page pixels (default 320). A close-up \
             recording (record.around) comes back as recorded, sharp; around then crops inside \
             each close-up (\"point\" or the record.around expression uses each frame's own \
             point). Crops of full frames are only as sharp as the recording's max_side: to look \
             closely at something small, record again with record.around. More than 4 frames \
             come as one contact sheet (sheet: false for separate pictures). Each picture is \
             labelled with its frame number and time, and the text lists the watched values at \
             each (show picks which, up to 3).",
            json!({
                "type": "object",
                "properties": {
                    "recording": { "type": "string", "description": "The recording's id from chrome__play (default: this chat's latest)." },
                    "from_ms": { "type": "number", "minimum": 0, "description": "Start of the time span (ms of the recording)." },
                    "to_ms": { "type": "number", "minimum": 0, "description": "End of the time span." },
                    "every": { "type": "integer", "minimum": 1, "description": "Each Nth frame of the span." },
                    "count": { "type": "integer", "minimum": 1, "maximum": 12, "description": "That many frames spread evenly over the span." },
                    "frames": { "type": "array", "items": { "type": "integer", "minimum": 1 }, "maxItems": 50, "description": "Frame numbers instead of a span." },
                    "max": { "type": "integer", "minimum": 1, "maximum": 12, "description": "Most pictures (default 6)." },
                    "around": { "description": "Close-ups around [x, y] in page pixels, the name or number of a watched value that returns a point, or \"point\" (each close-up's own point from record.around)." },
                    "size": { "type": "integer", "minimum": 80, "maximum": 1200, "description": "Side of the close-up square in page pixels (default 320)." },
                    "sheet": { "type": "boolean", "description": "One contact sheet (default when more than 4 frames) or separate pictures." },
                    "show": { "type": "array", "items": {}, "description": "Watched values to list per frame (names or numbers; default all, up to 3)." }
                }
            }),
        ),
        _ => ("Chrome", "A Chrome tool.", empty),
    }
}

/// One Chrome tool as models get it.
pub fn chrome_entry(tool: &str) -> ToolEntry {
    let (title, description, schema) = describe(tool);
    ToolEntry {
        api_name: api_name(CHROME_SERVER, tool),
        kind: ToolKind::Chrome {
            tool: tool.to_owned(),
        },
        title: Some(title.into()),
        description: format!("[chrome] {description}"),
        schema,
        read_only: chrome_tool_reads_only(tool),
        destructive: tool == CHROME_TABS_CLOSE,
    }
}

/// `chrome__frames` (Phase 46g): Oxide's own, offered beside the extension's tools and, once a
/// chat has a recording, also without Chrome.
pub fn frames_entry() -> ToolEntry {
    chrome_entry(CHROME_FRAMES)
}

/// All the extension's tools, in the order models get them.
pub fn chrome_entries() -> Vec<ToolEntry> {
    CHROME_TOOLS.iter().map(|t| chrome_entry(t)).collect()
}

/// A short label for the usage log: the address, what was clicked or typed.
pub fn chrome_label(tool: &str, input: &Value) -> Option<String> {
    let s = |k: &str| {
        input
            .get(k)
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|v| !v.is_empty())
            .map(|v| v.chars().take(200).collect::<String>())
    };
    let r = |k: &str| {
        input
            .get(k)
            .and_then(Value::as_u64)
            .map(|r| format!("[{r}]"))
    };
    match tool {
        CHROME_NAVIGATE | CHROME_TABS_CREATE => s("url"),
        CHROME_FIND => s("query"),
        CHROME_CLICK => r("ref").or_else(|| s("text")),
        CHROME_TYPE => s("text").map(|t| format!("“{t}”")),
        CHROME_PRESS_KEY => s("key"),
        CHROME_FORM_INPUT => r("ref"),
        CHROME_TABS_SELECT | CHROME_TABS_CLOSE => r("tab_id"),
        CHROME_PLAY => play_label(input).map(|l| {
            if input.get("record").is_some_and(|r| !r.is_null()) {
                format!("{l}, recorded")
            } else {
                l
            }
        }),
        CHROME_FRAMES => crate::recordings::frames_label(input),
        _ => None,
    }
}

/// `play`'s label: how many steps and how long they take ("12 steps, 2.4 s").
fn play_label(input: &Value) -> Option<String> {
    let steps = input.get("steps")?.as_array()?;
    let ms: u64 = steps
        .iter()
        .map(|s| {
            let n = |k: &str| s.get(k).and_then(Value::as_u64).unwrap_or(0);
            if s.get("wait").is_some() {
                n("wait")
            } else if s.get("until").is_some() {
                s.get("timeout").and_then(Value::as_u64).unwrap_or(2_000)
            } else if s.get("press").is_some() {
                s.get("ms").and_then(Value::as_u64).unwrap_or(80)
            } else if s.get("drag").is_some() {
                s.get("ms").and_then(Value::as_u64).unwrap_or(300)
            } else if s.get("click").is_some() {
                // Held like a real click (Phase 46b), with a pause between repeated clicks.
                let count = s
                    .get("count")
                    .and_then(Value::as_u64)
                    .unwrap_or(1)
                    .clamp(1, 3);
                let hold = s.get("ms").and_then(Value::as_u64).unwrap_or(80);
                count * hold + (count - 1) * 60
            } else {
                0
            }
        })
        .sum();
    let n = steps.len();
    Some(format!(
        "{n} step{}, {:.1} s",
        if n == 1 { "" } else { "s" },
        ms as f64 / 1000.0
    ))
}

/// What an extension older than 0.1.3 answers for `play`, and what to tell the model then.
const OLD_EXTENSION: &str = "Unknown tool play";
pub const UPDATE_EXTENSION_HINT: &str = "The Oxide extension in Chrome is older than this \
     version of Oxide and has no play tool. Tell the user to open chrome://extensions and press \
     the reload button on the Oxide extension (version 0.1.3 or later), then try again.";

/// An old extension's refusal of `play` gets [`UPDATE_EXTENSION_HINT`].
pub(crate) fn with_old_extension_hint(
    entry: Option<&ToolEntry>,
    mut out: super::ToolOutput,
) -> super::ToolOutput {
    let play =
        entry.is_some_and(|e| matches!(&e.kind, ToolKind::Chrome { tool } if tool == CHROME_PLAY));
    let old = out.content.iter().any(|b| {
        matches!(b, oxide_core::ContentBlock::Text { text, .. } if text.contains(OLD_EXTENSION))
    });
    if play && out.is_error && old {
        out.content
            .push(oxide_core::ContentBlock::text(UPDATE_EXTENSION_HINT));
    }
    out
}

/// The text between the bracket at `open` and its partner (strings and nesting respected).
fn balanced(code: &str, open: usize) -> Option<&str> {
    let bytes = code.as_bytes();
    let (o, c) = match bytes.get(open)? {
        b'(' => (b'(', b')'),
        b'[' => (b'[', b']'),
        b'{' => (b'{', b'}'),
        _ => return None,
    };
    let mut depth = 0usize;
    let mut quote: Option<u8> = None;
    let mut i = open;
    while i < bytes.len() {
        let b = bytes[i];
        if let Some(q) = quote {
            if b == b'\\' {
                i += 1;
            } else if b == q {
                quote = None;
            }
        } else if b == b'"' || b == b'\'' || b == b'`' {
            quote = Some(b);
        } else if b == o {
            depth += 1;
        } else if b == c {
            depth -= 1;
            if depth == 0 {
                return code.get(open + 1..i);
            }
        }
        i += 1;
    }
    None
}

/// Splits at the commas not inside brackets or strings.
fn top_level_parts(s: &str) -> Vec<&str> {
    let mut out = Vec::new();
    let (mut depth, mut start) = (0i32, 0usize);
    let mut quote: Option<char> = None;
    let mut escaped = false;
    for (i, ch) in s.char_indices() {
        if let Some(q) = quote {
            if escaped {
                escaped = false;
            } else if ch == '\\' {
                escaped = true;
            } else if ch == q {
                quote = None;
            }
            continue;
        }
        match ch {
            '"' | '\'' | '`' => quote = Some(ch),
            '(' | '[' | '{' => depth += 1,
            ')' | ']' | '}' => depth -= 1,
            ',' if depth == 0 => {
                out.push(&s[start..i]);
                start = i + 1;
            }
            _ => {}
        }
    }
    out.push(&s[start..]);
    out.into_iter()
        .map(str::trim)
        .filter(|p| !p.is_empty())
        .collect()
}

/// The expressions a hand-made sampler pushes each frame, as watch candidates: the values of an
/// object literal or the items of an array, keeping the ones that read the page (a dotted path
/// or a call), not the callback's own time.
fn sampled_expressions(code: &str) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    let mut from = 0;
    while let Some(k) = code[from..].find(".push(") {
        let open = from + k + ".push".len();
        from = open + 1;
        let Some(arg) = balanced(code, open) else {
            continue;
        };
        let arg = arg.trim();
        let parts: Vec<&str> = if arg.starts_with('{') || arg.starts_with('[') {
            balanced(arg, 0).map(top_level_parts).unwrap_or_default()
        } else {
            top_level_parts(arg)
        };
        for p in parts {
            let expr = if arg.starts_with('{') {
                match p.split_once(':') {
                    Some((_, v)) => v.trim(),
                    None => p,
                }
            } else {
                p
            };
            let reads_page = expr.contains('.') || expr.contains('(');
            let own_time = ["performance.now", "Date.now", "__oxClock"]
                .iter()
                .any(|t| expr.contains(t));
            if reads_page
                && !own_time
                && expr.parse::<f64>().is_err()
                && expr.len() <= 200
                && !out.iter().any(|o| o == expr)
            {
                out.push(expr.to_owned());
            }
        }
    }
    out.truncate(6);
    out
}

/// A play run's eval codes (steps may come as JSON text).
fn eval_codes(input: &serde_json::Value) -> Vec<String> {
    let steps = match input.get("steps") {
        Some(serde_json::Value::String(t)) => serde_json::from_str(t).unwrap_or_default(),
        Some(v) => v.clone(),
        None => serde_json::Value::Null,
    };
    steps
        .as_array()
        .map(|a| {
            a.iter()
                .filter_map(|s| s.get("eval").and_then(serde_json::Value::as_str))
                .map(str::to_owned)
                .collect()
        })
        .unwrap_or_default()
}

/// The hint for a playtest that builds its own per-frame sampler (Phase 46h), or none: a
/// `chrome__play` without `record` whose eval code runs `requestAnimationFrame` and pushes into
/// a list. The watch list is filled in from what the sampler reads, when that can be found.
pub(crate) fn sampler_hint(input: &serde_json::Value) -> Option<String> {
    let records = input
        .get("record")
        .is_some_and(|r| !matches!(r, serde_json::Value::Null | serde_json::Value::Bool(false)));
    if records {
        return None;
    }
    let codes: Vec<String> = eval_codes(input)
        .into_iter()
        .filter(|c| c.contains("requestAnimationFrame") && c.contains(".push("))
        .collect();
    if codes.is_empty() {
        return None;
    }
    let exprs: Vec<String> = codes.iter().flat_map(|c| sampled_expressions(c)).collect();
    let watch = if exprs.is_empty() {
        "\"<what your sampler reads>\"".to_owned()
    } else {
        exprs
            .iter()
            .take(6)
            .map(|e| serde_json::Value::String(e.clone()).to_string())
            .collect::<Vec<_>>()
            .join(", ")
    };
    Some(format!(
        "This run sets up its own per-frame sampler. chrome__play's record does that for you, \
         with a picture per frame: {{\"record\": {{\"fps\": 30, \"duration_ms\": 2000}}, \
         \"watch\": [{watch}]}}, then chrome__frames. To see something small up close, add \
         record.around (the game's screen-point helper or a CSS selector)."
    ))
}

/// Adds [`sampler_hint`] to a `chrome__play` result.
pub(crate) fn with_sampler_hint(
    entry: Option<&ToolEntry>,
    input: &serde_json::Value,
    mut out: super::ToolOutput,
) -> super::ToolOutput {
    let play =
        entry.is_some_and(|e| matches!(&e.kind, ToolKind::Chrome { tool } if tool == CHROME_PLAY));
    if play && let Some(hint) = sampler_hint(input) {
        out.content.push(oxide_core::ContentBlock::text(hint));
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_hand_made_sampler_is_pointed_to_record() {
        let sampler = r#"window.__samples = []; const loop = () => { window.__samples.push({ t: performance.now(), arm: skel.arm.rotation.x, blade: game.blade.position.z }); requestAnimationFrame(loop); }; requestAnimationFrame(loop);"#;
        let input = serde_json::json!({"steps": [{"eval": sampler}, {"wait": 1000}]});
        let hint = sampler_hint(&input).expect("a hint");
        assert!(
            hint.starts_with("This run sets up its own per-frame sampler. chrome__play's record does that for you, with a picture per frame: {\"record\": {\"fps\": 30, \"duration_ms\": 2000}, \"watch\": [\"skel.arm.rotation.x\", \"game.blade.position.z\"]}, then chrome__frames."),
            "{hint}"
        );
        // Steps as JSON text, and an array pushed: still found.
        let text = serde_json::json!({"steps": serde_json::json!([{"eval": "requestAnimationFrame(function f(){ s.push([hero.x, hero.hp]); requestAnimationFrame(f); })"}]).to_string()});
        assert!(
            sampler_hint(&text)
                .expect("hint")
                .contains("[\"hero.x\", \"hero.hp\"]")
        );
        // Nothing to name: a placeholder.
        let bare =
            serde_json::json!({"steps": [{"eval": "requestAnimationFrame(t => out.push(t))"}]});
        assert!(
            sampler_hint(&bare)
                .expect("hint")
                .contains("\"<what your sampler reads>\"")
        );
        // Not with record, and not for a plain eval.
        let recorded = serde_json::json!({"record": {"fps": 30}, "steps": [{"eval": sampler}]});
        assert!(sampler_hint(&recorded).is_none());
        let plain = serde_json::json!({"steps": [{"eval": "game.hero.hp = 10; list.push(1)"}]});
        assert!(sampler_hint(&plain).is_none());
        // Only chrome__play results get it.
        let play = chrome_entries()
            .into_iter()
            .find(|e| e.tool() == CHROME_PLAY)
            .expect("play");
        let out = with_sampler_hint(Some(&play), &input, super::super::ToolOutput::error("ran"));
        assert_eq!(out.content.len(), 2);
        let other = chrome_entries()
            .into_iter()
            .find(|e| e.tool() != CHROME_PLAY)
            .expect("another");
        let out = with_sampler_hint(Some(&other), &input, super::super::ToolOutput::error("ran"));
        assert_eq!(out.content.len(), 1);
    }

    #[test]
    fn entries_are_namespaced_and_only_looking_is_read_only() {
        let e = chrome_entries();
        assert_eq!(e.len(), 15);
        assert!(e.iter().all(|x| x.api_name.starts_with("chrome__")));
        let ro: Vec<&str> = e.iter().filter(|x| x.read_only).map(|x| x.tool()).collect();
        assert_eq!(
            ro,
            vec![
                "tabs_list",
                "tabs_select",
                "read_page",
                "find",
                "scroll",
                "screenshot",
                "get_console"
            ]
        );
        let nav = e.iter().find(|x| x.tool() == "navigate").expect("navigate");
        assert_eq!(nav.server(), Some("chrome"));
        assert_eq!(nav.grant_key(), "builtin/chrome__navigate");
        assert_eq!(nav.schema["required"], json!(["url"]));
        assert!(e.iter().any(|x| x.destructive && x.tool() == "tabs_close"));
        let play = e.iter().find(|x| x.tool() == "play").expect("play");
        assert!(!play.read_only && !play.destructive);
        assert_eq!(play.schema["required"], json!(["steps"]));
        assert_eq!(play.schema["properties"]["watch"]["maxItems"], json!(8));
        assert!(play.description.contains("Local pages only"));
        assert!(play.description.contains("eval") && play.description.contains("until"));
        assert_eq!(
            play.schema["properties"]["frames"]["properties"]["max"]["minimum"],
            json!(0)
        );
        assert_eq!(
            play.schema["properties"]["watch_every_ms"]["minimum"],
            json!(30)
        );
        assert!(play.description.contains("sudden changes"));
        assert!(play.description.contains("such as a bounce: check which"));
        assert!(play.description.contains("default 4 with watch"));
        assert!(play.description.contains("local to each eval step"));
        // Phase 46: eval results come back in full; return what you need from the step.
        assert!(play.description.contains("in full up to 1,500 characters"));
        assert!(
            play.description
                .contains("instead of storing them on window")
        );
        // Phase 46b: clicks are held like real ones.
        assert!(play.description.contains("held 80 ms like a real click"));
        // Phase 46c: mouse steps take an expression in page pixels.
        assert!(
            play.description
                .contains("returns the point in page pixels")
        );
        // Phase 46e: and CSS selectors.
        assert!(
            play.description
                .contains("the middle of the element it matches")
        );
        // Phase 46f: close-up frames around a point, and their limits.
        let frames = &play.schema["properties"]["frames"]["properties"];
        assert_eq!(frames["around"]["type"], json!("string"));
        assert_eq!(frames["size"]["minimum"], json!(80));
        assert_eq!(frames["size"]["maximum"], json!(1200));
        assert!(
            frames["size"]["description"]
                .as_str()
                .unwrap()
                .contains("default 320")
        );
        assert!(play.description.contains("frames.around"));
        assert!(play.description.contains("Don't move the game's camera"));
        assert!(play.description.contains("don't download or crop"));
        // Phase 46g: record once, then look with chrome__frames.
        let record = &play.schema["properties"]["record"]["properties"];
        assert_eq!(record["fps"]["minimum"], json!(1));
        assert_eq!(record["fps"]["maximum"], json!(60));
        assert_eq!(record["clock"]["enum"], json!(["stepped", "live"]));
        assert_eq!(record["max_side"]["minimum"], json!(480));
        assert_eq!(record["max_side"]["maximum"], json!(1920));
        assert!(
            play.description
                .contains("For anything fast (a swing, a hit, a jump), record once")
        );
        assert!(
            play.description
                .contains("ask chrome__frames for the frames that settle it")
        );
        assert!(
            play.description
                .contains("Don't replay the same scene just to re-time frames")
        );
        assert!(play.description.contains("count in game time"));
        // Phase 46h: close-up recordings.
        assert_eq!(record["size"]["minimum"], json!(80));
        assert_eq!(record["size"]["maximum"], json!(1200));
        assert!(
            record["around"]["description"]
                .as_str()
                .is_some_and(|d| d.contains("sharp square around it at screen resolution"))
        );
        assert!(play.description.contains(
            "To look closely at something small or fast, record with record.around set to the \
             game's screen-point helper"
        ));
        assert!(
            play.description
                .contains("crops of full recorded frames aren't sharp")
        );
        assert!(
            play.description
                .contains("don't build your own per-frame sampler")
        );
    }

    #[test]
    fn frames_is_offered_apart_and_only_reads() {
        let f = frames_entry();
        assert_eq!(f.api_name, "chrome__frames");
        assert!(f.read_only && !f.destructive);
        assert!(!chrome_entries().iter().any(|e| e.tool() == "frames"));
        let p = &f.schema["properties"];
        assert_eq!(p["max"]["maximum"], json!(12));
        assert_eq!(p["size"]["minimum"], json!(80));
        assert!(f.description.contains("works with Chrome closed"));
        assert!(f.description.contains("without playing again"));
        assert!(
            f.description
                .contains("A close-up recording (record.around) comes back as recorded, sharp")
        );
        assert!(f.description.contains("record again with record.around"));
        assert_eq!(
            chrome_label(CHROME_FRAMES, &json!({"from_ms": 1000, "to_ms": 1500})).as_deref(),
            Some("1.00 s–1.50 s")
        );
        assert_eq!(
            chrome_label(
                CHROME_PLAY,
                &json!({"steps": [{"wait": 500}], "record": {}})
            )
            .as_deref(),
            Some("1 step, 0.5 s, recorded")
        );
    }

    #[test]
    fn play_label_and_old_extension_hint() {
        let input = json!({"steps": [
            {"down": "KeyD"}, {"wait": 300}, {"press": "Space", "ms": 150}, {"press": "w"},
            {"drag": [0, 0, 5, 5]}, {"up": "KeyD"}
        ]});
        assert_eq!(
            chrome_label(CHROME_PLAY, &input).as_deref(),
            Some("6 steps, 0.8 s")
        );
        // until counts its timeout (default 2 s).
        let until =
            json!({"steps": [{"until": "x > 1"}, {"until": "y", "timeout": 500}, {"eval": "x=0"}]});
        assert_eq!(
            chrome_label(CHROME_PLAY, &until).as_deref(),
            Some("3 steps, 2.5 s")
        );
        // A click is held 80 ms, a double click twice with a 60 ms pause (Phase 46b).
        let clicks =
            json!({"steps": [{"click": [1, 2]}, {"click": [1, 2], "count": 2, "ms": 100}]});
        assert_eq!(
            chrome_label(CHROME_PLAY, &clicks).as_deref(),
            Some("2 steps, 0.3 s")
        );
        assert_eq!(chrome_label(CHROME_PLAY, &json!({})), None);

        let play = chrome_entry(CHROME_PLAY);
        let old = super::super::ToolOutput {
            content: vec![oxide_core::ContentBlock::text("Unknown tool play.")],
            is_error: true,
            duration_ms: 0,
        };
        let out = with_old_extension_hint(Some(&play), old.clone());
        assert_eq!(out.content.len(), 2);
        // Only for play's own refusal.
        let click = chrome_entry(CHROME_CLICK);
        assert_eq!(
            with_old_extension_hint(Some(&click), old.clone())
                .content
                .len(),
            1
        );
        let fine = super::super::ToolOutput {
            is_error: false,
            ..old
        };
        assert_eq!(with_old_extension_hint(Some(&play), fine).content.len(), 1);
    }

    #[test]
    fn labels_say_what_the_call_was_about() {
        assert_eq!(
            chrome_label(CHROME_NAVIGATE, &json!({"url": "https://a.b"})).as_deref(),
            Some("https://a.b")
        );
        assert_eq!(
            chrome_label(CHROME_CLICK, &json!({"ref": 3})).as_deref(),
            Some("[3]")
        );
        assert_eq!(
            chrome_label(CHROME_TYPE, &json!({"text": "rye"})).as_deref(),
            Some("“rye”")
        );
        assert_eq!(chrome_label(CHROME_SCREENSHOT, &json!({})), None);
    }
}
