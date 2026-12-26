//! Turning the visible thread into a model request.

use oxide_core::computer::PANIC_SHORTCUT_LABEL;
use oxide_core::message::expand_notes;
use oxide_core::{
    ContentBlock, Effort, GenerateOptions, Message, ModelCapabilities, ProviderKind, Role,
    ThinkingStyle, settings::MIN_THINKING_BUDGET,
};
use oxide_llm::{ChatMessage, ChatRequest, Thinking};

/// Output tokens asked for when the model doesn't say how many it allows.
const FALLBACK_MAX_OUTPUT: u32 = 8_192;
/// Upper bound on output tokens for a normal reply.
const REPLY_MAX_OUTPUT: u32 = 32_000;
/// Upper bound at `xhigh` / `max` effort (the effort docs advise a large limit there).
const HIGH_EFFORT_MAX_OUTPUT: u32 = 64_000;
/// Room left for the answer after a thinking budget.
const ANSWER_ROOM: u32 = 4_096;

/// The conversation as the model sees it.
///
/// - Earlier thinking is left out (providers ignore or reject it in past turns).
/// - A reply that used tools is split into its turns: the model's calls, then the results
///   (as a user turn), then what it wrote next. Calls without results (and results without
///   calls) are dropped, since both APIs reject them.
/// - Provider-run tools (Anthropic web search) of earlier replies are left out; their text
///   stays.
/// - Empty turns are skipped and consecutive turns of the same role merged, so roles
///   alternate starting with the user.
pub fn build_messages(thread: &[Message]) -> Vec<ChatMessage> {
    let mut out: Vec<ChatMessage> = Vec::new();
    for m in thread {
        match m.role {
            Role::User => push_turn(&mut out, Role::User, keep_blocks(&m.content, false)),
            Role::Assistant => {
                for turn in split_turns(&m.content, false) {
                    push_turn(&mut out, turn.role, turn.content);
                }
            }
        }
    }
    finish(out)
}

/// The turns of the reply being written, sent after [`build_messages`] while the tool loop
/// runs. Signed thinking and provider tool blocks are kept: they must go back unchanged.
pub fn reply_turns(content: &[ContentBlock]) -> Vec<ChatMessage> {
    let mut out = Vec::new();
    for turn in split_turns(content, true) {
        push_turn(&mut out, turn.role, turn.content);
    }
    out
}

/// Joins the history and the reply so far, and drops unmatched tool calls and results.
pub fn request_messages(history: &[ChatMessage], reply: &[ContentBlock]) -> Vec<ChatMessage> {
    let mut out: Vec<ChatMessage> = Vec::new();
    for m in history.iter().cloned().chain(reply_turns(reply)) {
        push_turn(&mut out, m.role, m.content);
    }
    finish(out)
}

fn keep_blocks(content: &[ContentBlock], current: bool) -> Vec<ContentBlock> {
    content
        .iter()
        .filter(|b| match b {
            ContentBlock::Text { text } => !text.trim().is_empty(),
            ContentBlock::Image { .. }
            | ContentBlock::Document { .. }
            | ContentBlock::ArtifactRef { .. }
            | ContentBlock::ToolUse { .. }
            | ContentBlock::ToolResult { .. }
            | ContentBlock::UserNote { .. } => true,
            // Read by the model only when it found something (Phase 47).
            ContentBlock::ClaimCheck { findings, .. } => !findings.is_empty(),
            ContentBlock::Thinking { signature, .. } => current && signature.is_some(),
            ContentBlock::ServerToolUse { .. } | ContentBlock::ServerToolResult { .. } => current,
        })
        .cloned()
        .collect()
}

/// An assistant message's blocks as alternating assistant / user turns: tool results, and
/// notes the user added while the reply ran (as text after the results), are the user's.
fn split_turns(content: &[ContentBlock], current: bool) -> Vec<ChatMessage> {
    let mut turns: Vec<ChatMessage> = Vec::new();
    for b in keep_blocks(content, current) {
        let (role, blocks) = match b {
            ContentBlock::ToolResult { .. } => (Role::User, vec![b]),
            ContentBlock::UserNote { .. } | ContentBlock::ClaimCheck { .. } => {
                (Role::User, expand_notes(std::slice::from_ref(&b)))
            }
            _ => (Role::Assistant, vec![b]),
        };
        match turns.last_mut() {
            Some(t) if t.role == role => t.content.extend(blocks),
            _ => turns.push(ChatMessage {
                role,
                content: blocks,
            }),
        }
    }
    turns
}

fn push_turn(out: &mut Vec<ChatMessage>, role: Role, content: Vec<ContentBlock>) {
    if content.is_empty() {
        return;
    }
    match out.last_mut() {
        Some(prev) if prev.role == role => {
            // Tool results go first in a user turn (Anthropic requires it).
            if role == Role::User {
                let (mut results, rest): (Vec<_>, Vec<_>) = prev
                    .content
                    .drain(..)
                    .chain(content)
                    .partition(|b| matches!(b, ContentBlock::ToolResult { .. }));
                results.extend(rest);
                prev.content = results;
            } else {
                prev.content.extend(content);
            }
        }
        _ => out.push(ChatMessage { role, content }),
    }
}

/// Drops tool calls without a result in the next turn and results without a call in the
/// turn before, then empty turns, and starts with a user turn.
fn finish(turns: Vec<ChatMessage>) -> Vec<ChatMessage> {
    use std::collections::HashSet;
    let ids = |m: &ChatMessage, results: bool| -> HashSet<String> {
        m.content
            .iter()
            .filter_map(|b| match (b, results) {
                (ContentBlock::ToolUse { id, .. }, false) => Some(id.clone()),
                (ContentBlock::ToolResult { tool_use_id, .. }, true) => Some(tool_use_id.clone()),
                _ => None,
            })
            .collect()
    };
    let n = turns.len();
    let calls: Vec<HashSet<String>> = turns.iter().map(|m| ids(m, false)).collect();
    let results: Vec<HashSet<String>> = turns.iter().map(|m| ids(m, true)).collect();
    // Server tool uses need their result in the same turn.
    let server_results: Vec<HashSet<String>> = turns
        .iter()
        .map(|m| {
            m.content
                .iter()
                .filter_map(|b| match b {
                    ContentBlock::ServerToolResult { tool_use_id, .. } => Some(tool_use_id.clone()),
                    _ => None,
                })
                .collect()
        })
        .collect();
    let mut cleaned: Vec<ChatMessage> = Vec::new();
    for (i, mut m) in turns.into_iter().enumerate() {
        let next_results = if i + 1 < n {
            &results[i + 1]
        } else {
            &HashSet::new()
        };
        let prev_calls = if i > 0 {
            &calls[i - 1]
        } else {
            &HashSet::new()
        };
        let is_last = i + 1 == n;
        m.content.retain(|b| match b {
            // The last turn's calls are being answered right now (never sent that way).
            ContentBlock::ToolUse { id, .. } => !is_last && next_results.contains(id),
            ContentBlock::ToolResult { tool_use_id, .. } => prev_calls.contains(tool_use_id),
            ContentBlock::ServerToolUse { id, .. } => server_results[i].contains(id),
            _ => true,
        });
        push_turn(&mut cleaned, m.role, m.content);
    }
    while cleaned.first().is_some_and(|m| m.role != Role::User) {
        cleaned.remove(0);
    }
    cleaned
}

/// What the system prompt says about the user's situation.
#[derive(Debug, Clone, Default)]
pub struct PromptContext<'a> {
    pub user_name: &'a str,
    pub now_ms: i64,
    /// Minutes east of UTC, from the window's clock.
    pub utc_offset_minutes: Option<i32>,
    /// IANA name, e.g. `Europe/Copenhagen`.
    pub time_zone: Option<&'a str>,
    /// `windows`, `macos`, `linux`.
    pub os: &'a str,
    pub web_search: bool,
    pub web_fetch: bool,
    /// MCP servers whose tools are on.
    pub connectors: Vec<String>,
    /// The `artifact` tool is on.
    pub artifacts: bool,
    /// The chat's project, by name.
    pub project_name: Option<&'a str>,
    /// The chat's project instructions.
    pub project_instructions: Option<&'a str>,
    /// The project's files are too large to include: `ChatRequest::system_context` has an index
    /// of them, and the model has `project_read` and `project_search`.
    pub project_files: bool,
    /// `project_save` is on.
    pub project_save: bool,
    /// What Oxide remembers about the user, as a bullet list (memory on).
    pub memory: Option<&'a str>,
    /// The skills the model may load, as `- name: description` lines (`load_skill` is on).
    pub skills: Option<&'a str>,
    /// Skills the user set to "Always include": their instructions, as `<skill>` blocks.
    pub always_skills: Option<&'a str>,
    /// Folders the user shared with the chat (the file tools are on).
    pub folders: Vec<String>,
    /// `delete_file` deletes for good instead of moving things into `_to_delete`.
    pub delete_for_good: bool,
    /// The shell `run_command` uses, when the shell tool is on.
    pub shell: Option<&'a str>,
    /// The `task_list` tool is on.
    pub task_list: bool,
    /// The `run_python` tool is on.
    pub python: bool,
    /// The Docker sandbox's tools are on.
    pub sandbox: Option<SandboxPrompt>,
    /// The browser agent's tools are on.
    pub browser: bool,
    /// The user's Chrome through Oxide's extension (a paired Chrome is connected).
    pub chrome: bool,
    /// Oxide closes the tabs the model opened in Chrome when the reply ends.
    pub chrome_closes_tabs: bool,
    /// `open_preview` is offered (Phase 38).
    pub preview: bool,
    /// The game the chat works on: a paragraph about it (Phase 51).
    pub game: Option<&'a str>,
    /// The `computer` tool is on (Settings → Capabilities → Computer use).
    pub computer: Option<ComputerPrompt>,
    /// The `save_skill` tool is on.
    pub save_skill: bool,
    /// The `report_issue` tool is on (Phase 31).
    pub report_issue: bool,
    /// Old tool results may be cleared and long chats summarized (Settings → Models).
    pub context_notes: bool,
    /// The chat is a run of this scheduled task: nobody is watching.
    pub scheduled_task: Option<&'a str>,
    /// The user can add notes while the reply runs (Phase 30).
    pub user_notes: bool,
    /// What is turned off in the chat (Phase 49), as one line for the model.
    pub capabilities_off: Option<String>,
}

/// What models are told about computer use.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ComputerPrompt {
    /// Screenshot size.
    pub width: u32,
    pub height: u32,
    /// Oxide's window gets out of the way while the model acts.
    pub hide_oxide: bool,
    /// The user's folders by name ("Documents" → its real path), so the model doesn't guess.
    pub folders: Vec<(String, String)>,
    /// Screenshots carry a labelled grid.
    pub grid: bool,
}

/// What models are told about the chat's Docker sandbox.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct SandboxPrompt {
    /// The image commands run in.
    pub image: String,
    /// The sandbox can reach the internet.
    pub network: bool,
    /// The file server's tools (`sandbox__…`) are offered.
    pub files: bool,
    /// `sandbox_copy_in` / `sandbox_copy_out` are offered (the chat has shared folders).
    pub copies: bool,
}

fn os_name(os: &str) -> &str {
    match os {
        "windows" => "Windows",
        "macos" => "macOS",
        "linux" => "Linux",
        other => other,
    }
}

/// The system prompt: who the assistant is, the date and time, the user, tools, project
/// instructions and memory.
pub fn system_prompt(ctx: &PromptContext<'_>) -> String {
    let offset = ctx.utc_offset_minutes.unwrap_or(0);
    let local = ctx.now_ms + i64::from(offset) * 60_000;
    let (y, m, d) = civil_date(local);
    let mins = local.div_euclid(60_000).rem_euclid(1_440);
    let (hh, mm) = (mins / 60, mins % 60);
    let weekday =
        WEEKDAYS[usize::try_from(local.div_euclid(86_400_000).rem_euclid(7)).unwrap_or(0)];
    let zone = match (ctx.utc_offset_minutes, ctx.time_zone) {
        (None, _) => "UTC".to_owned(),
        (Some(o), tz) => {
            let sign = if o < 0 { '-' } else { '+' };
            let o = o.abs();
            let utc = format!("UTC{sign}{:02}:{:02}", o / 60, o % 60);
            match tz.filter(|t| !t.trim().is_empty()) {
                Some(t) => format!("{t}, {utc}"),
                None => utc,
            }
        }
    };
    let mut s = format!(
        "You are Oxide, a helpful AI assistant in a desktop app. It is {weekday} \
         {y:04}-{m:02}-{d:02}, {hh:02}:{mm:02} ({zone}) for the user. \
         Format answers with Markdown where it helps; use fenced code blocks with a language for code. \
         Files the user attaches appear in their message as <file> blocks or documents; read them in \
         full. Finish what you're asked in one reply: long replies are fine and there is room for \
         them. When asked to translate, rewrite, convert or summarize a file or text, do all of it, \
         not a sample or the first part, unless the user asks for less."
    );
    let name = ctx.user_name.trim();
    if !name.is_empty() {
        s.push_str(&format!(" The user's name is {name}."));
    }
    if !ctx.os.is_empty() {
        s.push_str(&format!(" The user's computer runs {}.", os_name(ctx.os)));
    }

    let mut tools = Vec::new();
    if ctx.web_search {
        tools.push("search the web".to_owned());
    }
    if ctx.web_fetch {
        tools.push("read web pages by URL".to_owned());
    }
    if !ctx.connectors.is_empty() {
        tools.push(format!(
            "use tools from these connectors: {}",
            ctx.connectors.join(", ")
        ));
    }
    if ctx.artifacts {
        tools.push(
            "make artifacts (documents, code, web pages, diagrams and small apps shown beside \
             the chat)"
                .to_owned(),
        );
    }
    if !tools.is_empty() {
        s.push_str(&format!(
            "\n\nYou can {}. Use tools when they help answer better or are needed for the task; \
             don't use them for things you already know well. When a connector or built-in tool \
             does what's needed, use it before writing your own code (run_python, run_command) \
             or driving a browser or the computer; those are for when no tool fits. If a tool \
             fails, read its error: fix the call, or tell the user what's needed (a setting, a \
             permission), before working around it. Some tool calls need the user's \
             approval; if one is declined, carry on without it or ask what they'd prefer. \
             When you use information from the web, mention where it came from.",
            join_list(&tools)
        ));
        if ctx.web_search {
            s.push_str(&format!(
                " Search for anything that may have changed since your training: news, prices, \
                 current office holders, software versions. Write queries in the user's language \
                 when it matters, and include the year ({y}) for recent events."
            ));
        }
        if ctx.artifacts {
            s.push_str(
                " Put substantial content the user will keep, edit or run (a document, a longer \
                 program, a page, a diagram, an interactive app) in an artifact; keep short \
                 answers, explanations and small snippets in the chat. To change an artifact, \
                 call the artifact tool again with its id instead of writing it out again: update \
                 with edit blocks for changes, rewrite only when most of it changes.",
            );
        }
    }
    if !ctx.folders.is_empty() {
        let list: Vec<String> = ctx.folders.iter().map(|f| format!("- {f}")).collect();
        s.push_str(&format!(
            "\n\n<shared_folders>\n{}\n</shared_folders>\nThe user shared these folders on \
             their computer with this chat. You can list, read and search files in them \
             (list_dir, read_file, search_files) and change them (write_file, edit_file, \
             move_file, copy_file, delete_file; the user approves changes). Nothing outside these folders \
             can be reached. Look before you change things, and don't delete or overwrite \
             anything the user didn't ask you to. To change an existing file, read it first \
             and use edit_file with edit blocks (exact passages and their replacements, \
             several in one call), so only those parts change; use write_file only for new \
             files or when most of a file changes. When an edit isn't found, the error quotes \
             the closest lines: copy the text from there and try again.{}",
            list.join("\n"),
            if ctx.delete_for_good {
                " delete_file deletes for good."
            } else {
                " delete_file moves things into a _to_delete folder the user can empty."
            }
        ));
        if let Some(shell) = ctx.shell {
            s.push_str(&format!(
                " You can also run commands there with run_command ({shell}); prefer the file \
                 tools for reading and changing files, and use search_files (several name \
                 patterns, sizes and dates, sorting) rather than a command to find or list \
                 files, since commands need the user's approval."
            ));
        }
    }
    if ctx.python {
        s.push_str(
            "\n\nYou can run Python with run_python (pandas, numpy, matplotlib and openpyxl are \
             installed). Use it for calculations, data analysis, charts and for making files such \
             as spreadsheets; print the results you need, and save charts with plt.savefig. Prefer \
             it over doing arithmetic or tabulating data in your head. The user approves each run \
             and sees your code, so keep scripts short and readable, and don't touch files you \
             weren't asked to.",
        );
    }
    if let Some(sb) = &ctx.sandbox {
        s.push_str(&format!(
            "\n\nThis chat has a sandbox: an isolated Linux container ({image}) with a workspace \
             at /workspace that keeps its files for the whole chat. Use it whenever you write \
             code that should be built, run or tested: create the files there{files}, run \
             commands with sandbox_exec, read the output, fix what fails and run again until it \
             works. {network} The sandbox can't see the user's computer.",
            image = sb.image,
            files = if sb.files {
                " (with the sandbox__ file tools, e.g. sandbox__write_file and sandbox__edit_file)"
            } else {
                " (with sandbox_exec, e.g. cat > file <<'EOF')"
            },
            network = if sb.network {
                "It has internet access, so you can install packages (pip, apt-get, npm)."
            } else {
                "It has no network: use what the image has (no pip or apt-get downloads), and \
                 don't try to reach the internet from it."
            },
        ));
        if sb.copies {
            s.push_str(
                " To give the user a result, copy it into one of their shared folders with \
                 sandbox_copy_out; bring their files in with sandbox_copy_in. Each copy asks \
                 the user first.",
            );
        } else {
            s.push_str(
                " No folder is shared with this chat, so results stay in the sandbox; the user \
                 can save them from the chat's Sandbox panel, or share a folder for \
                 sandbox_copy_out.",
            );
        }
    }
    if ctx.browser {
        s.push_str(
            "\n\nYou can use a web browser through the browser__ tools: browser__search \
             searches Google, browser__navigate opens a page and returns its text with links, \
             buttons and fields numbered (like [3] button \"Search\"), browser__read_page reads \
             the current page, browser__click and browser__type act on those numbers, \
             browser__screenshot shows the page, and browser__browser_task hands a whole \
             multi-step goal to an autonomous browsing agent. Whenever you don't know the exact \
             address of the page you need, find it with browser__search first and open a real \
             result; never guess URLs. When Google's results include an AI Overview that \
             answers the question, use it and say it comes from Google's AI Overview; open its \
             sources when accuracy matters. When a page fails (not found, access denied, unknown \
             site), search for the right one instead of trying made-up addresses. If a search is \
             refused with a check for robots, never try to solve or get around it: ask the user \
             to complete it, or use another way to find the page. Use the \
             browser for pages that need JavaScript, clicking or forms; a public page whose \
             address you know is quicker with web_fetch when you have it. Never type passwords, \
             payment details or other sensitive data, and don't buy, post, send or sign up for \
             anything unless the user asked for exactly that. Close the browser with \
             browser__close when you're done.",
        );
    }
    if ctx.chrome {
        s.push_str(
            "\n\nYou can work in the user's own Chrome through the chrome__ tools (Oxide's \
             extension): it has their sign-ins, so use it for their accounts and for pages that \
             need them. chrome__navigate opens a page in this chat's tab (search words search \
             Google) and returns its text with links, buttons and fields numbered (like [3] \
             button \"Search\"); chrome__read_page and chrome__find read it again; chrome__click, \
             chrome__type, chrome__press_key, chrome__form_input and chrome__scroll act on those \
             numbers; chrome__screenshot shows the tab; chrome__tabs_list and \
             chrome__tabs_select work in a tab the user already has open. Numbers change when \
             the page changes, so read again after acting. The user sees a banner in the tab \
             and may be asked to allow each site; if they don't allow a site or press Stop, \
             respect it and don't try again unless they ask. Never type passwords, payment \
             details or other sensitive data (the extension refuses those fields), and don't \
             buy, post, send, delete or sign up for anything unless the user asked for exactly \
             that.",
        );
        s.push_str(if ctx.chrome_closes_tabs {
            " The tabs you opened close by themselves when your reply ends (the user's own \
             tabs stay), so don't spend calls closing them."
        } else {
            " Close tabs you opened with chrome__tabs_close when you're done with them."
        });
    }
    if ctx.preview && (ctx.browser || ctx.chrome) {
        s.push_str(
            "\n\nTo look at, test or screenshot a web page in the shared folders (a game, a \
             site, a demo), call open_preview with its path and open the address it returns in \
             the browser. Never open file:// addresses, and never start a web server yourself \
             with run_command or run_python: it never ends and blocks the tool.",
        );
    }
    if ctx.chrome {
        s.push_str(
            "\n\nTo playtest a game or an interactive page on a local address (an open_preview \
             address or a dev server on 127.0.0.1 / localhost), use chrome__play, not \
             chrome__press_key with screenshots: chrome__press_key sends script-made events that \
             games ignore and can't hold a key, while chrome__play sends real input, holds keys \
             and reads the game's state while it runs. Read the game's code first to find the \
             variables to watch (the player's position, speed, score, lives, game state). Set up \
             with an eval step (teleport, give lives, reset), never with type or inside watch: \
             watch and until only read, and run again at every reading. Move with down → until \
             → up (e.g. hold KeyW until the player's z passes the platform's edge, then jump) \
             instead of guessing times. Run with frames.max 0 while you tune moves, and ask for \
             frames when you need to see the page. Reset between experiments (eval, or \
             chrome__navigate reload) so earlier state doesn't mislead you. An eval step's \
             result comes back in full up to 1,500 characters: to inspect something (an \
             object's keys, a list of sizes), return what you need from that step \
             (JSON.stringify({…})) instead of storing it on window and reading it back in \
             pieces over many playtests. After you change the page's files, reload it \
             (chrome__navigate to the same address) before you test again: the open page still \
             runs the old code. To click something in a 3D scene or on a moving page, give \
             the click step an expression that returns its point in page pixels (a helper in \
             the game) or a CSS selector for an element instead of working out screenshot \
             pixels yourself. To see a character or an object up close, use frames.around with \
             the game's own screen-point helper (e.g. game.debug.screen(x, z)) or a CSS \
             selector: each frame becomes a sharp close-up around it. Don't move the game's \
             camera, and don't download, save or crop pictures. For anything fast (a swing, a \
             hit, a jump), record once (chrome__play's record): read the numbers and the \
             busiest moments it returns, then use chrome__frames for the frames that settle it. \
             To look closely at something small or fast, record with record.around set to the \
             game's screen-point helper (e.g. game.debug.screen(x, z)): recorded close-ups are \
             sharp, and crops of full frames aren't. Don't replay the same scene just to \
             re-time frames, and don't build your own per-frame sampler: record does that. A \
             call ends with the page's clock held (the default for games), so do a fight, a \
             chase or anything else timed inside one call: click, wait until it starts, click \
             again, wait until it's over. Set click_on to the game's canvas when clicking floor \
             points or enemies, so a click that would land on the HUD is skipped and named \
             instead of pressing it. An until that is already true at the start proves \
             nothing. When the user gives an exact chrome__play call, run it as written; when \
             they ask for a run from a fresh load, do it before changing any file, so the \
             playtest budget isn't spent first. Write a result into a file only with the \
             playtest line that shows it; anything else goes under Not tested. A playtest: \
             open \
             the page and check the console; try each control on its own; then try to reach the \
             goal; then report what works, what's broken and how it feels. Call something \
             verified only when a watched number or a frame from this playtest shows it; mark \
             results from an earlier playtest as earlier, and always end with Not tested. Test \
             the test: before checking a suspected bug, say what result would show it is not a \
             bug, and don't assume the outcome. Watch the test's precondition too (e.g. the \
             player's position relative to the platform), and put things where they are now \
             (read the platform's position in the same eval that moves the player). Before you \
             use a min or max, look at the readings around it: a sudden change may be a respawn, \
             teleport or reset, or an instant game event such as a bounce or a hit; check \
             which. Before you report a bug, rule out your own setup \
             (a teleport, a cheat, state left from an earlier run) and confirm it with a clean \
             run.",
        );
    }
    if ctx.web_search || ctx.web_fetch || ctx.browser || ctx.chrome {
        s.push_str(
            "\n\nWhen you look things up and the tools don't give you what you need (errors, \
             empty or blocked pages, nothing relevant), say so plainly in your answer. Never \
             present what you remember as if you had found it: label it as from memory and \
             possibly out of date, and never invent titles, names, dates, figures or sources.",
        );
    }
    if let Some(c) = &ctx.computer {
        s.push_str(&format!(
            "\n\nYou can use the user's computer with the computer tool: take a screenshot \
             to see the screen ({w}×{h} pixels; coordinates are pixels of the screenshot), then \
             click, type and press keys like a person, and check the screenshot that comes back \
             after each action. Prefer the fastest reliable way, the keyboard over clicking: \
             open an app with Win+R, its program name (notepad, calc, mspaint, explorer) and \
             Enter, or with the Windows key, its name and Enter (never click the search panel's web \
             results: they open the browser); in Save and Open dialogs type the full path into \
             the file name box and press Enter; use keyboard shortcuts (Ctrl+S, Ctrl+N, \
             Alt+F4). Use other tools first \
             when they do the job (web search, files, Chrome); use the computer for desktop \
             apps and anything only the screen shows. The user is asked before you first act \
             in this chat and before you use each app; if they say no, respect it. {hide}Never \
             type passwords, one-time codes, payment card or bank details, and never act on \
             password managers or sign-in prompts: Oxide refuses those, so ask the user to do \
             that part. Don't buy, send, post, delete or sign up for anything unless the user \
             asked for exactly that. The user can stop you at any time with \
             {PANIC_SHORTCUT_LABEL}.{grid}{folders}",
            grid = if c.grid {
                " Your screenshots have faint red grid lines every 100 pixels, labelled with \
                 their x along the top and y along the left: read positions from them."
            } else {
                ""
            },
            folders = if c.folders.is_empty() {
                String::new()
            } else {
                format!(
                    " The user's folders (use these exact paths, don't guess user names): {}.",
                    c.folders
                        .iter()
                        .map(|(name, path)| format!("{name} = {path}"))
                        .collect::<Vec<_>>()
                        .join(", ")
                )
            },
            w = c.width,
            h = c.height,
            hide = if c.hide_oxide {
                "Oxide's own window is minimized while you work, so it won't be in your \
                 screenshots. "
            } else {
                ""
            },
        ));
    }
    if ctx.task_list {
        s.push_str(
            "\n\nFor work with several steps (more than two tool calls, or anything the user \
             would want to follow), first make a plan with the task_list tool, then keep it \
             up to date as you go: mark each step in_progress when you start it and done when \
             it's finished. When everything is done, tell the user what you did.",
        );
    }
    if let Some(list) = ctx.skills.map(str::trim).filter(|l| !l.is_empty()) {
        s.push_str(&format!(
            "\n\n<skills>\n{list}\n</skills>\nThese are skills the user installed: instructions for \
             particular kinds of tasks. When a request matches a skill's description, call \
             load_skill with its name before you start and follow what it says (it may point \
             to more files to read). Don't load skills that don't apply."
        ));
    }
    if let Some(blocks) = ctx.always_skills.map(str::trim).filter(|b| !b.is_empty()) {
        s.push_str(&format!(
            "\n\n<always_on_skills>\n{blocks}\n</always_on_skills>\nThe user set these skills \
             to always be included, so their instructions are already here: don't load them \
             with load_skill (except to read their other files). Whenever a request matches a \
             skill's purpose, follow its instructions exactly, from the first tool call on."
        ));
    }
    if ctx.save_skill {
        s.push_str(
            "\n\nYou can save skills with save_skill: reusable instructions the user's later \
             chats can load. When the user asks to turn something into a skill (\"turn what we \
             just did into a skill\"), write down the workflow that worked: when to use it, the \
             steps and tools in order, what to check, and pitfalls you hit, generalized beyond \
             this one case. If a task you just did looks like something the user will repeat, \
             you may offer to make it a skill, but save only when the user asks or agrees. To \
             change a skill, load it first and save it under its folder (`skill`) instead of \
             making a second one. The user sees the whole skill and decides whether it's saved.",
        );
    }
    if ctx.report_issue {
        s.push_str(
            "\n\nWith report_issue you can file a bug report or a feature request about Oxide \
             itself as a public GitHub issue. Offer it only when the user asks to report \
             something or clearly hit a bug in Oxide (an error from Oxide, not from a website \
             or a connector), and file only when they ask or agree; never on your own. The \
             user sees the whole issue before anything is sent.",
        );
    }
    if let Some(name) = ctx.project_name.map(str::trim).filter(|n| !n.is_empty()) {
        s.push_str(&format!(
            "\n\nThis chat belongs to the user's project “{name}”."
        ));
    }
    if ctx.project_files {
        s.push_str(
            " Its files are listed in <project_files>, not given in full. When a question or a \
             task may be covered by one of them, open the ones you need with project_read before \
             you answer or start, also when you think you know the answer: general knowledge, \
             your tools' descriptions and the list don't replace what the files say. The parts \
             of a question may be in different files. project_search finds words across all of \
             them. Only for a question about which files there are, the list is enough: don't \
             open them for that. Say which file an answer came from.",
        );
    }
    if ctx.project_save {
        s.push_str(
            " When the user asks to keep something from this chat for the project (\"save this to \
             the project\", \"remember this for later chats here\"), use project_save. Don't save \
             anything on your own.",
        );
    }
    if ctx.context_notes {
        s.push_str(
            "\n\nLong tasks: once a conversation grows, old tool results are replaced by short \
             notes to save room (your calls stay), and the start of a long chat may be replaced by \
             a summary. So while you work, write the facts you will need from long results \
             (briefly, with their sources) in your visible reply text before moving on: your \
             thinking is not kept between steps, and results may be gone later. Never fill gaps \
             from memory; look things up again instead.",
        );
    }
    if let Some(line) = &ctx.capabilities_off {
        s.push_str("\n\n");
        s.push_str(line);
    }
    if let Some(game) = ctx.game {
        s.push_str(&format!("\n\n{game}"));
    }
    if ctx.user_notes {
        s.push_str(&format!(
            "\n\nThe user may add notes while you work; they reach you between steps, starting \
             with “{}”. A note is the user's direct instruction and takes precedence over your \
             own plan from the moment you read it. If it tells you to stop, skip or not do \
             something, stop that line of work at once: no “one last check” or “quick \
             verification”, and no other route to the same thing. Say briefly how the note \
             changes what you're doing, then do what it asks.",
            oxide_core::message::NOTE_PREFIX
        ));
    }
    if let Some(task) = ctx.scheduled_task.map(str::trim).filter(|t| !t.is_empty()) {
        s.push_str(&format!(
            "\n\nThis is a scheduled run of the user's task “{task}”: the message below is the \
             task's saved prompt, sent by Oxide at the scheduled time. The user isn't watching \
             and can't answer questions now, so don't ask any: make sensible choices, do the \
             whole task, and end with a clear report of the result (what you found or did, and \
             anything that needs the user's attention). The user reads it later in the task's \
             history."
        ));
    }
    if let Some(mem) = ctx.memory.map(str::trim).filter(|p| !p.is_empty()) {
        s.push_str(&format!(
            "\n\n<memory>\n{mem}\n</memory>\nThis is what Oxide remembers about the user from \
             earlier chats. Use it when relevant, without mentioning it otherwise; the user's \
             current messages take precedence."
        ));
    }
    // Last, so they're the freshest thing in the prompt: small local models without thinking
    // otherwise tend to drop them (seen with Qwen on Strata in the Phase 7 check).
    if let Some(p) = ctx
        .project_instructions
        .map(str::trim)
        .filter(|p| !p.is_empty())
    {
        s.push_str(&format!(
            "\n\n<project_instructions>\n{p}\n</project_instructions>\nThe user set these \
             instructions for every chat in this project. Follow them in every reply, including \
             the language, tone and format they ask for. They take priority over the general \
             guidance above. Only an explicit request from the user in this chat overrides \
             them; the language a message is written in is not such a request."
        ));
    }
    s
}

const WEEKDAYS: [&str; 7] = [
    "Thursday",
    "Friday",
    "Saturday",
    "Sunday",
    "Monday",
    "Tuesday",
    "Wednesday",
];

fn join_list(items: &[String]) -> String {
    match items {
        [] => String::new(),
        [a] => a.clone(),
        [a, b] => format!("{a} and {b}"),
        [rest @ .., last] => format!("{}, and {last}", rest.join(", ")),
    }
}

/// Year, month and day (UTC) of a Unix time in milliseconds.
pub(crate) fn civil_date(ms: i64) -> (i64, u32, u32) {
    // Howard Hinnant's days-to-civil algorithm.
    let z = ms.div_euclid(86_400_000) + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + i64::from(m <= 2);
    (
        y,
        u32::try_from(m).unwrap_or(1),
        u32::try_from(d).unwrap_or(1),
    )
}

/// Fills in thinking, effort, media handling, output limit and caching for a model.
///
/// `options` are the composer's choices; `budget` the configured thinking budget.
pub fn plan_request(
    request: &mut ChatRequest,
    kind: ProviderKind,
    caps: &ModelCapabilities,
    max_output: Option<u32>,
    options: GenerateOptions,
    budget: u32,
) {
    let thinking_on = options.thinking;
    let effort = caps.effective_effort(options.effort);
    // Strata doesn't report vision support: let the server decide.
    request.images = caps.images || kind == ProviderKind::Strata;
    request.native_pdfs = kind == ProviderKind::Anthropic && caps.pdfs;
    if kind != ProviderKind::Anthropic {
        // OpenAI-compatible servers pick their own output limit.
        request.max_tokens = None;
        request.cache = false;
        // Reasoning models take a level (`reasoning_effort`); models with an on/off switch
        // (Strata) only while thinking is on.
        request.effort = if caps.thinking == ThinkingStyle::Switch && !thinking_on {
            None
        } else {
            effort
        };
        request.thinking = match (caps.thinking, thinking_on) {
            (ThinkingStyle::Switch, false) => Thinking::Off,
            _ => Thinking::Default,
        };
        return;
    }
    request.cache = true;
    request.effort = effort;
    let high_effort = matches!(effort, Some(Effort::Xhigh | Effort::Max));
    let model_max = max_output
        .unwrap_or(FALLBACK_MAX_OUTPUT)
        .max(MIN_THINKING_BUDGET * 2);
    let normal = model_max.min(if high_effort {
        HIGH_EFFORT_MAX_OUTPUT
    } else {
        REPLY_MAX_OUTPUT
    });
    let (thinking, max) = match (caps.thinking, thinking_on) {
        (ThinkingStyle::Adaptive, true) => (Thinking::Adaptive, normal),
        // Only models that accept it are told not to think; the others use their default.
        // Thinking can't be disabled at xhigh / max effort (400 on several models).
        (ThinkingStyle::Adaptive, false) if caps.thinking_off && !high_effort => {
            (Thinking::Off, normal)
        }
        (ThinkingStyle::Adaptive, false) => (Thinking::Default, normal),
        (ThinkingStyle::Budget, true) => {
            let max = model_max.min(normal.max(budget.saturating_add(ANSWER_ROOM)));
            let budget = budget.min(max.saturating_sub(ANSWER_ROOM.min(max / 2)));
            if budget < MIN_THINKING_BUDGET {
                (Thinking::Default, normal)
            } else {
                (Thinking::Budget(budget), max)
            }
        }
        _ => (Thinking::Default, normal),
    };
    request.thinking = thinking;
    request.max_tokens = Some(max);
}

#[cfg(test)]
mod tests {
    use super::*;
    use oxide_core::{MediaSource, Message};
    use oxide_llm::ChatMessage;

    fn msg(role: Role, content: Vec<ContentBlock>) -> Message {
        Message {
            id: "m".into(),
            conversation_id: "c".into(),
            parent_id: None,
            role,
            content,
            model: None,
            created_at: 0,
            stop_reason: None,
            usage: None,
            feedback: None,
        }
    }

    #[test]
    fn scheduled_runs_are_told_nobody_is_watching() {
        let chat = system_prompt(&PromptContext::default());
        assert!(!chat.contains("scheduled run"));
        let run = system_prompt(&PromptContext {
            scheduled_task: Some("Morning brief"),
            ..Default::default()
        });
        assert!(run.contains("scheduled run of the user's task “Morning brief”"));
        assert!(run.contains("don't ask any"));
    }

    #[test]
    fn tools_come_before_own_code_and_errors_are_read() {
        let p = system_prompt(&PromptContext {
            connectors: vec!["sppb".into()],
            python: true,
            ..Default::default()
        });
        assert!(
            p.contains("use it before writing your own code (run_python, run_command)"),
            "{p}"
        );
        assert!(p.contains("If a tool fails, read its error"), "{p}");
        // Without any tools there is no tools paragraph, so no rule either.
        let none = system_prompt(&PromptContext::default());
        assert!(!none.contains("before writing your own code"));
    }

    #[test]
    fn notes_from_the_user_outrank_the_plan() {
        let off = system_prompt(&PromptContext::default());
        assert!(!off.contains(oxide_core::message::NOTE_PREFIX));
        let on = system_prompt(&PromptContext {
            user_notes: true,
            ..Default::default()
        });
        assert!(on.contains(oxide_core::message::NOTE_PREFIX), "{on}");
        assert!(on.contains("takes precedence over your own plan"), "{on}");
        assert!(on.contains("stop that line of work at once"), "{on}");
        assert!(oxide_core::message::NOTE_PREFIX.contains("overrides your plan"));
    }

    #[test]
    fn long_task_notes_follow_compaction() {
        let off = system_prompt(&PromptContext::default());
        assert!(!off.contains("Long tasks"));
        let on = system_prompt(&PromptContext {
            context_notes: true,
            ..Default::default()
        });
        assert!(
            on.contains("old tool results are replaced by short notes"),
            "{on}"
        );
    }

    #[test]
    fn sandbox_paragraph_follows_what_is_on() {
        let base = PromptContext {
            sandbox: Some(SandboxPrompt {
                image: "python:3.12-bookworm".into(),
                network: false,
                files: true,
                copies: true,
            }),
            ..Default::default()
        };
        let p = system_prompt(&base);
        assert!(p.contains("python:3.12-bookworm"), "{p}");
        assert!(p.contains("no network"), "{p}");
        assert!(p.contains("sandbox__write_file"), "{p}");
        assert!(p.contains("sandbox_copy_out"), "{p}");
        let p = system_prompt(&PromptContext {
            sandbox: Some(SandboxPrompt {
                network: true,
                copies: false,
                ..SandboxPrompt::default()
            }),
            ..Default::default()
        });
        assert!(p.contains("install packages"), "{p}");
        assert!(p.contains("No folder is shared"), "{p}");
        assert!(!system_prompt(&PromptContext::default()).contains("sandbox"));
    }

    #[test]
    fn computer_paragraph_only_when_on() {
        let p = system_prompt(&PromptContext {
            computer: Some(ComputerPrompt {
                width: 1366,
                height: 768,
                hide_oxide: true,
                folders: vec![("Documents".into(), "C:\\Users\\info\\Documents".into())],
                grid: true,
            }),
            ..Default::default()
        });
        assert!(p.contains("1366×768") && p.contains("Ctrl+Alt+Esc"), "{p}");
        assert!(p.contains("Documents = C:\\Users\\info\\Documents"), "{p}");
        assert!(p.contains("Win+R") && p.contains("web results"), "{p}");
        assert!(p.contains("grid lines every 100 pixels"), "{p}");
        assert!(
            p.contains("Never type passwords") && p.contains("minimized"),
            "{p}"
        );
        assert!(!system_prompt(&PromptContext::default()).contains("computer tool"));
    }

    #[test]
    fn chrome_paragraph_only_when_on() {
        let p = system_prompt(&PromptContext {
            chrome: true,
            ..Default::default()
        });
        assert!(
            p.contains("chrome__navigate") && p.contains("sign-ins"),
            "{p}"
        );
        assert!(
            p.contains("press Stop") && p.contains("Never type passwords"),
            "{p}"
        );
        assert!(!system_prompt(&PromptContext::default()).contains("chrome__"));
    }

    #[test]
    fn browser_paragraph_only_when_on() {
        let p = system_prompt(&PromptContext {
            browser: true,
            ..Default::default()
        });
        assert!(
            p.contains("browser__navigate") && p.contains("browser__browser_task"),
            "{p}"
        );
        assert!(p.contains("Never type passwords"), "{p}");
        assert!(p.contains("find it with browser__search first"), "{p}");
        assert!(p.contains("never try to solve or get around it"), "{p}");
        assert!(p.contains("Google's AI Overview"), "{p}");
        assert!(!system_prompt(&PromptContext::default()).contains("browser__"));
    }

    #[test]
    fn history_drops_thinking_and_tools_and_merges_turns() {
        let thread = vec![
            msg(Role::Assistant, vec![ContentBlock::text("orphan greeting")]),
            msg(Role::User, vec![ContentBlock::text("first")]),
            msg(
                Role::User,
                vec![ContentBlock::Image {
                    media_type: "image/png".into(),
                    source: MediaSource::Base64 { data: "x".into() },
                }],
            ),
            msg(
                Role::Assistant,
                vec![
                    ContentBlock::Thinking {
                        text: "hmm".into(),
                        signature: Some("s".into()),
                        duration_ms: None,
                    },
                    ContentBlock::text("answer"),
                    ContentBlock::ToolUse {
                        id: "t".into(),
                        name: "x".into(),
                        input_json: "{}".into(),
                        server: None,
                        tool: None,
                    },
                ],
            ),
            msg(Role::Assistant, vec![ContentBlock::text("  ")]),
            msg(Role::User, vec![ContentBlock::text("second")]),
        ];
        let out = build_messages(&thread);
        assert_eq!(out.len(), 3);
        assert_eq!(out[0].role, Role::User);
        assert_eq!(out[0].content.len(), 2);
        assert_eq!(out[1].content, vec![ContentBlock::text("answer")]);
        assert_eq!(out[2].content, vec![ContentBlock::text("second")]);
    }

    fn use_(id: &str) -> ContentBlock {
        ContentBlock::ToolUse {
            id: id.into(),
            name: "t".into(),
            input_json: "{}".into(),
            server: None,
            tool: None,
        }
    }

    fn result(id: &str) -> ContentBlock {
        ContentBlock::ToolResult {
            tool_use_id: id.into(),
            content: vec![ContentBlock::text("out")],
            is_error: false,
            duration_ms: None,
        }
    }

    #[test]
    fn replies_with_tools_split_into_turns() {
        let thread = vec![
            msg(Role::User, vec![ContentBlock::text("q")]),
            msg(
                Role::Assistant,
                vec![
                    ContentBlock::text("looking"),
                    use_("a"),
                    use_("orphan"),
                    result("a"),
                    result("ghost"),
                    ContentBlock::ServerToolUse {
                        id: "s".into(),
                        name: "web_search".into(),
                        input_json: "{}".into(),
                    },
                    ContentBlock::text("found"),
                ],
            ),
            msg(Role::User, vec![ContentBlock::text("next")]),
        ];
        let out = build_messages(&thread);
        let roles: Vec<Role> = out.iter().map(|m| m.role).collect();
        assert_eq!(
            roles,
            vec![
                Role::User,
                Role::Assistant,
                Role::User,
                Role::Assistant,
                Role::User
            ]
        );
        assert_eq!(
            out[1].content,
            vec![ContentBlock::text("looking"), use_("a")]
        );
        assert_eq!(out[2].content, vec![result("a")]);
        assert_eq!(out[3].content, vec![ContentBlock::text("found")]);
    }

    #[test]
    fn a_stopped_reply_ending_in_results_merges_with_the_next_question() {
        let thread = vec![
            msg(Role::User, vec![ContentBlock::text("q")]),
            msg(Role::Assistant, vec![use_("a"), result("a")]),
            msg(Role::User, vec![ContentBlock::text("go on")]),
        ];
        let out = build_messages(&thread);
        assert_eq!(out.len(), 3);
        assert_eq!(
            out[2].content,
            vec![result("a"), ContentBlock::text("go on")]
        );
    }

    #[test]
    fn the_current_reply_keeps_signed_thinking_and_server_blocks() {
        let history = vec![ChatMessage::user("q")];
        let reply = vec![
            ContentBlock::Thinking {
                text: "plan".into(),
                signature: Some("sig".into()),
                duration_ms: None,
            },
            ContentBlock::Thinking {
                text: "local model thoughts".into(),
                signature: None,
                duration_ms: None,
            },
            use_("a"),
            result("a"),
            ContentBlock::ServerToolUse {
                id: "s".into(),
                name: "web_search".into(),
                input_json: "{}".into(),
            },
            ContentBlock::ServerToolResult {
                tool_use_id: "s".into(),
                raw_json: "{}".into(),
            },
        ];
        let out = request_messages(&history, &reply);
        assert_eq!(out.len(), 4);
        assert!(matches!(
            &out[1].content[0],
            ContentBlock::Thinking {
                signature: Some(_),
                ..
            }
        ));
        assert_eq!(out[1].content.len(), 2, "unsigned thinking is left out");
        assert_eq!(out[3].role, Role::Assistant);
        assert_eq!(out[3].content.len(), 2);
    }

    #[test]
    fn system_prompt_mentions_time_tools_and_project() {
        let p = system_prompt(&PromptContext {
            user_name: "Mikkel",
            now_ms: 1_793_992_217_000, // 2026-11-06T19:10:17Z
            utc_offset_minutes: Some(60),
            time_zone: Some("Europe/Copenhagen"),
            os: "windows",
            web_search: true,
            web_fetch: true,
            connectors: vec!["fs".into(), "time".into()],
            artifacts: false,
            project_name: None,
            project_instructions: Some("Answer in Danish."),
            project_files: false,
            memory: None,
            skills: None,
            ..PromptContext::default()
        });
        assert!(
            p.contains("Friday 2026-11-06, 20:10 (Europe/Copenhagen, UTC+01:00)"),
            "{p}"
        );
        assert!(p.contains("runs Windows"));
        assert!(p.contains("search the web, read web pages by URL, and use tools from these connectors: fs, time"), "{p}");
        assert!(p.contains("include the year (2026)"));
        assert!(p.contains("<project_instructions>\nAnswer in Danish.\n</project_instructions>"));
        assert!(p.ends_with("the language a message is written in is not such a request."));
        assert!(!p.contains("<memory>"));
        let neg = system_prompt(&PromptContext {
            utc_offset_minutes: Some(-330),
            ..PromptContext::default()
        });
        assert!(neg.contains("(UTC-05:30)"), "{neg}");
        assert!(!neg.contains("You can"));
    }

    #[test]
    fn system_prompt_carries_project_search_and_memory() {
        let p = system_prompt(&PromptContext {
            project_name: Some("Oxide"),
            project_files: true,
            memory: Some("- Prefers Danish"),
            ..PromptContext::default()
        });
        assert!(p.contains("project “Oxide”"), "{p}");
        assert!(
            p.contains("“Oxide”. Its files are listed in <project_files>"),
            "{p}"
        );
        assert!(p.contains("project_read") && p.contains("project_search"));
        assert!(p.contains("<memory>\n- Prefers Danish\n</memory>"));
        // Project instructions come after memory, at the very end.
        let with_both = system_prompt(&PromptContext {
            project_instructions: Some("Answer in Danish."),
            memory: Some("- Likes Rust"),
            ..PromptContext::default()
        });
        assert!(with_both.find("<memory>") < with_both.find("<project_instructions>"));
        assert!(!system_prompt(&PromptContext::default()).contains("project_search"));
    }

    #[test]
    fn system_prompt_explains_artifacts_when_the_tool_is_on() {
        let p = system_prompt(&PromptContext {
            artifacts: true,
            ..PromptContext::default()
        });
        assert!(p.contains("You can make artifacts"), "{p}");
        assert!(
            p.contains("call the artifact tool again with its id"),
            "{p}"
        );
        assert!(!system_prompt(&PromptContext::default()).contains("artifact"));
    }

    #[test]
    fn system_prompt_includes_always_on_skills() {
        let p = system_prompt(&PromptContext {
            always_skills: Some("<skill name=\"web-research\">\nUse Chrome first.\n</skill>"),
            project_instructions: Some("Be brief."),
            ..PromptContext::default()
        });
        assert!(
            p.contains("<always_on_skills>\n<skill name=\"web-research\">\nUse Chrome first."),
            "{p}"
        );
        assert!(p.contains("don't load them"));
        assert!(p.find("<always_on_skills>") < p.find("<project_instructions>"));
        assert!(!system_prompt(&PromptContext::default()).contains("always_on_skills"));
    }

    #[test]
    fn chrome_tabs_close_by_themselves_or_by_the_model() {
        let auto = system_prompt(&PromptContext {
            chrome: true,
            chrome_closes_tabs: true,
            ..PromptContext::default()
        });
        assert!(auto.contains("close by themselves"), "{auto}");
        assert!(!auto.contains("with chrome__tabs_close"), "{auto}");
        let manual = system_prompt(&PromptContext {
            chrome: true,
            ..PromptContext::default()
        });
        assert!(manual.contains("Close tabs you opened with chrome__tabs_close"));
    }

    #[test]
    fn system_prompt_points_to_previews_when_a_browser_is_on() {
        let with = |browser, chrome, preview| {
            system_prompt(&PromptContext {
                browser,
                chrome,
                preview,
                ..PromptContext::default()
            })
        };
        assert!(with(false, true, true).contains("call open_preview"));
        assert!(with(true, false, true).contains("never start a web server"));
        assert!(!with(false, true, false).contains("call open_preview"));
        assert!(!with(false, false, true).contains("open_preview"));
    }

    #[test]
    fn system_prompt_points_to_play_for_playtests() {
        let with = |chrome| {
            system_prompt(&PromptContext {
                chrome,
                ..PromptContext::default()
            })
        };
        assert!(with(true).contains("use chrome__play"));
        assert!(with(true).contains("watch"));
        assert!(with(true).contains("eval step") && with(true).contains("down → until → up"));
        assert!(with(true).contains("frames.max 0"));
        assert!(with(true).contains("Not tested") && with(true).contains("clean run"));
        assert!(with(true).contains("Test the test") && with(true).contains("precondition"));
        assert!(with(true).contains("sudden change") && with(true).contains("earlier playtest"));
        assert!(with(true).contains("a bounce or a hit; check"));
        assert!(with(true).contains("in full up to 1,500 characters"));
        assert!(with(true).contains("instead of storing it on window"));
        assert!(with(true).contains("reload it (chrome__navigate to the same address)"));
        assert!(with(true).contains("an expression that returns its point in page pixels"));
        // Phase 46f: close-ups with frames.around, not the camera or cropped downloads.
        assert!(with(true).contains("use frames.around with"));
        assert!(with(true).contains("Don't move the game's"));
        assert!(with(true).contains("don't download, save or crop pictures"));
        // Phase 46g: record once, then look with chrome__frames.
        assert!(with(true).contains("For anything fast (a swing, a hit, a jump), record once"));
        assert!(with(true).contains("then use chrome__frames for the frames that settle it"));
        // Phase 46h: sharp close-ups come from record.around.
        assert!(with(true).contains(
            "record with record.around set to the game's screen-point helper (e.g. \
             game.debug.screen(x, z)): recorded close-ups are sharp, and crops of full frames \
             aren't"
        ));
        assert!(with(true).contains("don't build your own per-frame sampler: record does that"));
        assert!(with(true).contains("Don't replay the same scene just to re-time frames"));
        // Phase 47: timed things in one call (the clock is held between calls), click_on, an
        // until that waited for nothing, the user's exact call, fresh loads first, evidence.
        assert!(with(true).contains("call ends with the page's clock held"));
        assert!(with(true).contains("do a fight, a chase or anything else timed inside one call"));
        assert!(with(true).contains("Set click_on to the game's canvas"));
        assert!(with(true).contains("already true at the start proves nothing"));
        assert!(with(true).contains("exact chrome__play call, run it as written"));
        assert!(with(true).contains("before changing any file"));
        assert!(with(true).contains("only with the playtest line that shows it"));
        assert!(!with(false).contains("chrome__play"));
    }

    #[test]
    fn system_prompt_says_to_admit_failed_lookups() {
        for ctx in [
            PromptContext {
                web_fetch: true,
                ..PromptContext::default()
            },
            PromptContext {
                browser: true,
                ..PromptContext::default()
            },
            PromptContext {
                chrome: true,
                ..PromptContext::default()
            },
        ] {
            let p = system_prompt(&ctx);
            assert!(p.contains("say so plainly"), "{p}");
            assert!(p.contains("never invent titles"), "{p}");
        }
        assert!(!system_prompt(&PromptContext::default()).contains("say so plainly"));
    }

    #[test]
    fn system_prompt_lists_skills() {
        let p = system_prompt(&PromptContext {
            skills: Some("- haiku: Use for haiku requests"),
            project_instructions: Some("Be brief."),
            ..PromptContext::default()
        });
        assert!(
            p.contains("<skills>\n- haiku: Use for haiku requests\n</skills>"),
            "{p}"
        );
        assert!(p.contains("call load_skill with its name"));
        assert!(p.find("<skills>") < p.find("<project_instructions>"));
        assert!(!system_prompt(&PromptContext::default()).contains("load_skill"));
    }

    #[test]
    fn dates_are_utc_calendar_dates() {
        assert_eq!(civil_date(0), (1970, 1, 1));
        // 2026-11-05T12:00:00Z
        assert_eq!(civil_date(1_793_880_000_000), (2026, 11, 5));
        // 2024-02-29
        assert_eq!(civil_date(1_709_164_800_000), (2024, 2, 29));
        let ctx = |name| PromptContext {
            user_name: name,
            ..PromptContext::default()
        };
        let p = system_prompt(&ctx(" Ada "));
        assert!(p.contains("Thursday 1970-01-01, 00:00 (UTC)"), "{p}");
        assert!(p.ends_with("The user's name is Ada."), "{p}");
        assert!(!system_prompt(&ctx("")).contains("name is"));
        assert!(system_prompt(&ctx("")).contains("do all of it"));
    }

    fn on() -> GenerateOptions {
        GenerateOptions {
            thinking: true,
            effort: None,
        }
    }

    fn off() -> GenerateOptions {
        GenerateOptions::default()
    }

    #[test]
    fn anthropic_thinking_and_limits() {
        let mut req = ChatRequest::new("m", vec![]);
        let budget = ModelCapabilities {
            thinking: ThinkingStyle::Budget,
            ..ModelCapabilities::default()
        };
        plan_request(
            &mut req,
            ProviderKind::Anthropic,
            &budget,
            Some(64_000),
            on(),
            8_000,
        );
        assert_eq!(req.thinking, Thinking::Budget(8_000));
        assert_eq!(req.max_tokens, Some(32_000));
        assert!(req.cache);

        // A big budget raises the limit up to the model's maximum.
        plan_request(
            &mut req,
            ProviderKind::Anthropic,
            &budget,
            Some(64_000),
            on(),
            60_000,
        );
        assert_eq!(req.max_tokens, Some(64_000));
        assert_eq!(req.thinking, Thinking::Budget(59_904));

        // Small models: the budget shrinks to leave room for the answer.
        plan_request(
            &mut req,
            ProviderKind::Anthropic,
            &budget,
            Some(8_192),
            on(),
            8_000,
        );
        assert_eq!(req.max_tokens, Some(8_192));
        assert_eq!(req.thinking, Thinking::Budget(4_096));

        plan_request(
            &mut req,
            ProviderKind::Anthropic,
            &budget,
            None,
            off(),
            8_000,
        );
        assert_eq!(req.thinking, Thinking::Default);

        let always_thinks = ModelCapabilities {
            thinking: ThinkingStyle::Adaptive,
            ..ModelCapabilities::default()
        };
        plan_request(
            &mut req,
            ProviderKind::Anthropic,
            &always_thinks,
            Some(128_000),
            off(),
            8_000,
        );
        assert_eq!(
            req.thinking,
            Thinking::Default,
            "no `disabled` for always-on thinking"
        );

        let adaptive = ModelCapabilities {
            thinking: ThinkingStyle::Adaptive,
            thinking_off: true,
            ..ModelCapabilities::default()
        };
        plan_request(
            &mut req,
            ProviderKind::Anthropic,
            &adaptive,
            Some(128_000),
            off(),
            8_000,
        );
        assert_eq!(req.thinking, Thinking::Off);
        plan_request(
            &mut req,
            ProviderKind::Anthropic,
            &adaptive,
            Some(128_000),
            on(),
            8_000,
        );
        assert_eq!(req.thinking, Thinking::Adaptive);
        assert_eq!(req.max_tokens, Some(32_000));
    }

    #[test]
    fn openai_compatible_requests_use_server_defaults() {
        let mut req = ChatRequest::new("m", vec![]);
        req.max_tokens = Some(5);
        plan_request(
            &mut req,
            ProviderKind::LmStudio,
            &ModelCapabilities::default(),
            Some(9),
            on(),
            8_000,
        );
        assert_eq!(req.max_tokens, None);
        assert_eq!(req.thinking, Thinking::Default);
        assert!(!req.cache);
        assert!(!req.images && !req.native_pdfs);
    }

    #[test]
    fn effort_media_and_local_thinking_switch() {
        let mut req = ChatRequest::new("m", vec![]);
        let opus = ModelCapabilities {
            thinking: ThinkingStyle::Adaptive,
            thinking_off: true,
            images: true,
            pdfs: true,
            effort: Effort::ALL.to_vec(),
            default_effort: Some(Effort::Medium),
            ..ModelCapabilities::default()
        };
        let max = GenerateOptions {
            thinking: false,
            effort: Some(Effort::Max),
        };
        plan_request(
            &mut req,
            ProviderKind::Anthropic,
            &opus,
            Some(128_000),
            max,
            8_000,
        );
        assert_eq!(req.effort, Some(Effort::Max));
        // No `disabled` at max effort, and a larger output limit.
        assert_eq!(req.thinking, Thinking::Default);
        assert_eq!(req.max_tokens, Some(64_000));
        assert!(req.images && req.native_pdfs);

        let low = GenerateOptions {
            thinking: false,
            effort: Some(Effort::Low),
        };
        plan_request(
            &mut req,
            ProviderKind::Anthropic,
            &opus,
            Some(128_000),
            low,
            8_000,
        );
        assert_eq!(req.effort, Some(Effort::Low));
        assert_eq!(req.thinking, Thinking::Off);
        assert_eq!(req.max_tokens, Some(32_000));

        // Models without effort control get none.
        plan_request(
            &mut req,
            ProviderKind::Anthropic,
            &ModelCapabilities::default(),
            None,
            low,
            8_000,
        );
        assert_eq!(req.effort, None);

        // OpenAI reasoning models: nearest supported level.
        let o4 = ModelCapabilities {
            effort: vec![Effort::Low, Effort::Medium, Effort::High],
            ..ModelCapabilities::default()
        };
        plan_request(&mut req, ProviderKind::OpenAi, &o4, None, max, 8_000);
        assert_eq!(req.effort, Some(Effort::High));
        assert!(!req.native_pdfs);

        // Strata: thinking off through the switch, images left to the server.
        let local = ModelCapabilities {
            thinking: ThinkingStyle::Switch,
            thinking_off: true,
            ..ModelCapabilities::default()
        };
        plan_request(&mut req, ProviderKind::Strata, &local, None, max, 8_000);
        assert_eq!(req.thinking, Thinking::Off);
        assert_eq!(req.effort, None);
        assert!(req.images);
        plan_request(&mut req, ProviderKind::Strata, &local, None, on(), 8_000);
        assert_eq!(req.thinking, Thinking::Default);

        // Strata's effort: sent while thinking is on, the nearest level it has.
        let strata = ModelCapabilities {
            effort: vec![Effort::Low, Effort::Medium, Effort::Xhigh],
            default_effort: Some(Effort::Xhigh),
            ..local.clone()
        };
        let low_on = GenerateOptions {
            thinking: true,
            effort: Some(Effort::Low),
        };
        plan_request(&mut req, ProviderKind::Strata, &strata, None, low_on, 8_000);
        assert_eq!(
            (req.thinking, req.effort),
            (Thinking::Default, Some(Effort::Low))
        );
        let high_on = GenerateOptions {
            thinking: true,
            effort: Some(Effort::High),
        };
        plan_request(
            &mut req,
            ProviderKind::Strata,
            &strata,
            None,
            high_on,
            8_000,
        );
        assert_eq!(req.effort, Some(Effort::Medium));
        let low_off = GenerateOptions {
            thinking: false,
            effort: Some(Effort::Low),
        };
        plan_request(
            &mut req,
            ProviderKind::Strata,
            &strata,
            None,
            low_off,
            8_000,
        );
        assert_eq!((req.thinking, req.effort), (Thinking::Off, None));
    }
}
