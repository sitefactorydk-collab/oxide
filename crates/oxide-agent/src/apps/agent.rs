//! `oxide.ai.agent` (SDK method `agent.run`, Phase 27): a small agent loop for Utility Apps.
//!
//! `ai.text` is one model call without tools, so an app couldn't use a skill: skills are
//! instructions for a model that calls tools, reads what they return and goes on. `agent.run`
//! runs that loop in the backend with the app's chat model. The named skills' instructions go
//! into the system prompt (as `load_skill` returns them, so a skill's other files can still be
//! read with `load_skill`), and the model gets the tools the app may use, with the same names
//! as in a chat (`web_search`, `web_fetch`, `browser__*`, `chrome__*`), so a skill written for
//! chats works unchanged.
//!
//! The call needs `text`, and each tool needs its own capability: an undeclared one fails, one
//! not yet allowed comes back as `needsPermission` (the host asks and calls again).

use std::time::{Instant, SystemTime, UNIX_EPOCH};

use futures_util::StreamExt;
use oxide_core::model::split_model_id;
use oxide_core::{
    AppCallError, AppCapability, AppErrorCode, AppManifest, AppPrefs, AppSettings, ContentBlock,
    McpContent, McpToolResult, MediaSource, ProviderKind, Role, StopReason, ThinkingStyle,
};
use oxide_llm::{ChatEvent, ChatMessage, ChatRequest, Thinking, ToolSpec};
use serde_json::{Value, json};

use super::runtime::{AppRuntime, CallEvents, RequestStats, media_inputs, parse_json_answer};
use crate::tools::{Builtin, ToolEntry, ToolKind, ToolOutput};

/// Model turns when the app doesn't say.
const DEFAULT_STEPS: u64 = 20;
/// Most model turns one run may take.
const MAX_STEPS: u64 = 50;
/// Output tokens per turn when the app doesn't say.
const DEFAULT_MAX_TOKENS: u64 = 8_192;
/// Most characters of one tool result the model gets.
const MAX_RESULT_CHARS: usize = 60_000;
/// Sent once when the model wants to answer before anything was looked up (Gemma 4 opened a
/// tab and then answered from memory, with made-up sources).
const NUDGE: &str = "You haven't looked anything up yet: no page has been opened or read. \
Use your tools now to check this on real pages (search, then open and read the results), then \
answer. If the tools fail, say plainly that you couldn't check it. Don't answer from memory.";
/// Sent once when the model wants to answer after seeing only search results: a result list
/// is where to look, not evidence (Gemma 4 cited three titles from Google's list unread).
const NUDGE_READ: &str = "So far you've only seen search results, not the pages themselves. \
Before answering, open and read at least two of the most relevant results (click them or go \
to their addresses), then answer from what those pages say. If they can't be opened, say so.";

/// The Chrome session of an app's agent runs: its own, so the tabs a run opened can be closed
/// when it ends without touching tabs the app opened with `chrome.call`.
pub(super) fn chrome_session(app_id: &str) -> String {
    format!("app-{app_id}-agent")
}

fn failed(msg: impl Into<String>) -> AppCallError {
    AppCallError::failed(msg)
}

/// A kind of tool an app's agent can get.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum AgentTool {
    WebSearch,
    WebFetch,
    Browser,
    Chrome,
}

impl AgentTool {
    const ALL: [AgentTool; 4] = [
        AgentTool::WebSearch,
        AgentTool::WebFetch,
        AgentTool::Browser,
        AgentTool::Chrome,
    ];

    fn parse(s: &str) -> Option<Self> {
        match s {
            "webSearch" => Some(Self::WebSearch),
            "webFetch" => Some(Self::WebFetch),
            "browser" => Some(Self::Browser),
            "chrome" => Some(Self::Chrome),
            _ => None,
        }
    }

    fn capability(self) -> AppCapability {
        match self {
            Self::WebSearch => AppCapability::WebSearch,
            Self::WebFetch => AppCapability::WebFetch,
            Self::Browser => AppCapability::Browser,
            Self::Chrome => AppCapability::Chrome,
        }
    }
}

/// The capability must be declared and allowed, as for a direct call.
fn require(
    manifest: &AppManifest,
    prefs: &AppPrefs,
    cap: AppCapability,
) -> Result<(), AppCallError> {
    if !manifest.declares(cap) {
        return Err(AppCallError {
            code: AppErrorCode::Undeclared,
            message: format!(
                "The app's manifest doesn't declare the “{}” capability, which ai.agent needs \
                 for that tool.",
                cap.as_str()
            ),
            capability: Some(cap),
        });
    }
    if !prefs.allows(cap) {
        return Err(AppCallError {
            code: AppErrorCode::NeedsPermission,
            message: format!("{} wants to {}.", manifest.name, cap.describe()),
            capability: Some(cap),
        });
    }
    Ok(())
}

/// A list of strings in the call's parameters.
fn string_list(p: &Value, key: &str) -> Result<Option<Vec<String>>, AppCallError> {
    match p.get(key) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::Array(list)) => list
            .iter()
            .map(|v| {
                v.as_str()
                    .map(|s| s.trim().to_owned())
                    .filter(|s| !s.is_empty())
                    .ok_or_else(|| failed(format!("“{key}” must be a list of names")))
            })
            .collect::<Result<Vec<_>, _>>()
            .map(Some),
        Some(_) => Err(failed(format!("“{key}” must be a list of names"))),
    }
}

/// A tool result from the browser or Chrome, with images kept inline (apps have no
/// attachment store) and long text cut.
fn mcp_inline(r: McpToolResult) -> ToolOutput {
    let mut content = Vec::new();
    for c in r.content {
        match c {
            McpContent::Text { text } => content.push(ContentBlock::text(text)),
            McpContent::Image { data, mime_type } => content.push(ContentBlock::Image {
                media_type: mime_type,
                source: MediaSource::Base64 { data },
            }),
            McpContent::Resource { text: Some(t), .. } => content.push(ContentBlock::text(t)),
            McpContent::ResourceLink { uri, .. } => content.push(ContentBlock::text(uri)),
            _ => {}
        }
    }
    if content.is_empty() {
        content.push(ContentBlock::text("(no output)"));
    }
    let mut out = ToolOutput {
        content,
        is_error: r.is_error,
        duration_ms: 0,
    };
    cut(&mut out);
    out
}

/// Cuts a tool result's text to [`MAX_RESULT_CHARS`] in all.
fn cut(out: &mut ToolOutput) {
    let mut left = MAX_RESULT_CHARS;
    for b in &mut out.content {
        if let ContentBlock::Text { text } = b {
            let n = text.chars().count();
            if n > left {
                let mut t: String = text.chars().take(left).collect();
                t.push_str("\n[… cut: the result was too long]");
                *text = t;
                left = 0;
            } else {
                left -= n;
            }
        }
    }
}

/// A page as a source: an `http(s)` URL that isn't a search engine's own page (Google, Bing,
/// DuckDuckGo: results, home, consent or robot checks). Those are where the agent looked, not
/// evidence, so they aren't listed.
fn source_url(url: &str) -> Option<&str> {
    let url = url.trim();
    if !url.starts_with("http://") && !url.starts_with("https://") {
        return None;
    }
    if crate::tools::web::is_search_results_page(url) {
        return None;
    }
    let lower = url.to_ascii_lowercase();
    let host = lower
        .split("://")
        .nth(1)
        .and_then(|rest| rest.split(['/', '?', '#', ':']).next())
        .unwrap_or("");
    let host = host.strip_prefix("www.").unwrap_or(host);
    let search_engine = host.starts_with("google.")
        || host.contains(".google.")
        || host == "bing.com"
        || host.ends_with(".bing.com")
        || host == "duckduckgo.com"
        || host.ends_with(".duckduckgo.com");
    (!search_engine).then_some(url)
}

/// The page a browser or Chrome result shows: its first `URL: …` line (Chrome's page text,
/// also after a click, and the browser agent's page info both carry one).
fn page_url_in(out: &ToolOutput) -> Option<String> {
    out.content
        .iter()
        .find_map(|b| match b {
            ContentBlock::Text { text } => text
                .lines()
                .find_map(|l| l.trim().strip_prefix("URL: ").map(|u| u.trim().to_owned())),
            _ => None,
        })
        .filter(|u| !u.is_empty())
}

/// A call's short label for the app (the query, URL, goal, …).
fn label_of(entry: Option<&ToolEntry>, input: &Value) -> Option<String> {
    let entry = entry?;
    match &entry.kind {
        ToolKind::Browser { tool } => crate::tools::browser::browser_label(tool, input),
        ToolKind::Chrome { tool } => crate::tools::chrome::chrome_label(tool, input),
        _ => crate::tools::usage_label(entry.tool(), input),
    }
    .map(|l| l.chars().take(200).collect())
}

/// What decides a nudge when the model wants to answer.
struct Nudge {
    /// A lookup worked (a search, a page).
    looked_up: bool,
    /// A page (not a search engine's) was opened or read, or the browser agent browsed.
    read_any: bool,
    /// Tools other than `load_skill` are there, and steps are left.
    can_look: bool,
    nudged: bool,
    nudged_read: bool,
}

/// The message that sends the model back to its tools, once each: nothing looked up yet, or
/// only search results seen.
fn nudge_for(n: &Nudge) -> Option<&'static str> {
    if !n.can_look {
        return None;
    }
    if !n.looked_up && !n.nudged {
        return Some(NUDGE);
    }
    if n.looked_up && !n.read_any && !n.nudged_read {
        return Some(NUDGE_READ);
    }
    None
}

/// One streamed model turn.
struct Turn {
    blocks: Vec<ContentBlock>,
    text: String,
    stop: Option<StopReason>,
}

/// What one run works with.
struct Run<'a> {
    app_id: String,
    settings: &'a AppSettings,
    entries: Vec<ToolEntry>,
    llm: Option<oxide_pyenv::BrowserLlm>,
    /// The skills the app named: (name, folder).
    skills: Vec<(String, String)>,
}

impl AppRuntime {
    /// `agent.run`: see the module's documentation.
    pub(super) async fn agent(
        &self,
        app_id: &str,
        manifest: &AppManifest,
        prefs: &AppPrefs,
        settings: &AppSettings,
        p: &Value,
        events: CallEvents,
    ) -> Result<Value, AppCallError> {
        let prompt = p
            .get("prompt")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .ok_or_else(|| failed("ai.agent needs a prompt"))?
            .to_owned();

        // The tools: the ones asked for, else every one the manifest declares.
        let wanted: Vec<AgentTool> = match string_list(p, "tools")? {
            None => AgentTool::ALL
                .into_iter()
                .filter(|t| manifest.declares(t.capability()))
                .collect(),
            Some(names) => names
                .iter()
                .map(|n| {
                    AgentTool::parse(n).ok_or_else(|| {
                        failed(format!(
                            "“{n}” isn't a tool ai.agent can use. Use: webSearch, webFetch, \
                             browser, chrome."
                        ))
                    })
                })
                .collect::<Result<_, _>>()?,
        };
        for t in &wanted {
            require(manifest, prefs, t.capability())?;
        }

        let model_id = self.text_model(manifest, prefs).await.ok_or_else(|| {
            failed("No chat model is available. Add an endpoint in Settings → Models → Providers.")
        })?;
        let (provider_id, model) = split_model_id(&model_id)
            .ok_or_else(|| failed(format!("“{model_id}” isn't a model id")))?;
        let (config, provider) = self
            .registry()
            .provider(provider_id)
            .await
            .map_err(|e| failed(format!("The model {model_id} isn't available: {e}")))?;
        let caps = self
            .registry()
            .find(&model_id)
            .await
            .map(|m| m.capabilities)
            .unwrap_or_default();

        // The skills' instructions.
        let skill_names = string_list(p, "skills")?.unwrap_or_default();
        let mut skill_blocks = Vec::new();
        let mut skills = Vec::new();
        if !skill_names.is_empty() {
            let dir = self
                .tools()
                .skills()
                .cloned()
                .ok_or_else(|| failed("Skills aren't available in this build."))?;
            let names = skill_names.clone();
            let loaded = tokio::task::spawn_blocking(move || {
                let usable = dir.usable();
                let mut out = Vec::new();
                for n in &names {
                    let same = |s: &oxide_core::extension::Skill| {
                        s.name.eq_ignore_ascii_case(n) || s.folder.eq_ignore_ascii_case(n)
                    };
                    let Some(s) = usable.iter().find(|s| same(s)) else {
                        let all = dir.list();
                        return Err(if all.iter().any(same) {
                            format!(
                                "The skill “{n}” is turned off or can't be used. Check it in \
                                 Plugins → Skills."
                            )
                        } else if usable.is_empty() {
                            format!(
                                "There's no skill called “{n}”: no skills are installed. Add \
                                 one in Plugins → Skills."
                            )
                        } else {
                            format!(
                                "There's no skill called “{n}”. Installed: {}.",
                                usable
                                    .iter()
                                    .map(|s| s.name.as_str())
                                    .collect::<Vec<_>>()
                                    .join(", ")
                            )
                        });
                    };
                    let text = dir.load(&s.folder, None)?;
                    out.push((s.name.clone(), s.folder.clone(), text));
                }
                Ok(out)
            })
            .await
            .map_err(|e| failed(e.to_string()))?
            .map_err(failed)?;
            for (name, folder, text) in loaded {
                skills.push((name, folder));
                skill_blocks.push(text);
            }
        }

        // The model's tools.
        let mut entries: Vec<ToolEntry> = Vec::new();
        let mut unavailable: Vec<&str> = Vec::new();
        let mut llm = None;
        for t in &wanted {
            match t {
                AgentTool::WebSearch => {
                    if self.tools().web.search_ready(&settings.web_search).await {
                        entries.push(crate::tools::builtin_entry(Builtin::WebSearch));
                    } else {
                        unavailable
                            .push("web search (no search service is set up in Settings → Capabilities → Web search)");
                    }
                }
                AgentTool::WebFetch => entries.push(crate::tools::builtin_entry(Builtin::WebFetch)),
                AgentTool::Browser => match self.tools().browser() {
                    Some(b) if settings.browser.enabled => {
                        b.configure(&settings.browser);
                        entries.extend(crate::tools::browser::browser_entries());
                        let m = settings
                            .browser
                            .agent_model
                            .clone()
                            .unwrap_or_else(|| model_id.clone());
                        llm = self.browser_llm(&m).await;
                    }
                    _ => unavailable.push(
                        "the browser agent (switched off in Settings → Capabilities → Browser)",
                    ),
                },
                AgentTool::Chrome => {
                    if settings.chrome.enabled
                        && self
                            .tools()
                            .chrome()
                            .is_some_and(oxide_bridge::Bridge::connected)
                    {
                        entries.extend(crate::tools::chrome::chrome_entries());
                    } else {
                        unavailable.push(
                            "Chrome (off in Settings → Capabilities → Chrome, or no paired Chrome is connected)",
                        );
                    }
                }
            }
        }
        if !skills.is_empty() {
            entries.push(crate::tools::builtin_entry(Builtin::LoadSkill));
        }
        let specs: Vec<ToolSpec> = entries
            .iter()
            .map(|e| ToolSpec {
                name: e.api_name.clone(),
                description: e.description.clone(),
                input_schema: e.schema.clone(),
            })
            .collect();

        // The system prompt.
        let now_ms = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| i64::try_from(d.as_millis()).unwrap_or(0))
            .unwrap_or(0);
        let (y, m, d) = crate::context::civil_date(now_ms);
        let mut system = format!(
            "You work for the Utility App “{}” in Oxide. Today is {y}-{m:02}-{d:02}. Do the \
             task in the user's message with your tools, then give your final answer as your \
             last message, without calling more tools. Look things up instead of answering \
             from memory. If your lookups find nothing, say so: never present memory as \
             findings, and never invent titles, names, dates, figures or sources.",
            manifest.name
        );
        if !unavailable.is_empty() {
            system.push_str(&format!(
                "\n\nThese tools aren't available right now: {}. Work with the others.",
                unavailable.join("; ")
            ));
        }
        if let Some(s) = p.get("system").and_then(Value::as_str).map(str::trim)
            && !s.is_empty()
        {
            system.push_str("\n\n");
            system.push_str(s);
        }
        if !skill_blocks.is_empty() {
            system.push_str(
                "\n\n<skills>\nFollow these skills' instructions for this task. Their other \
                 files can be read with load_skill.\n",
            );
            system.push_str(&skill_blocks.join("\n\n"));
            system.push_str("\n</skills>");
        }

        // The user's message, files first.
        let mut first: Vec<ContentBlock> = Vec::new();
        for (media_type, data, _) in media_inputs(p, "images")? {
            first.push(ContentBlock::Image {
                media_type,
                source: MediaSource::Base64 { data },
            });
        }
        first.push(ContentBlock::text(prompt.clone()));
        let mut messages = vec![ChatMessage {
            role: Role::User,
            content: first,
        }];

        let max_steps = p
            .get("maxSteps")
            .and_then(Value::as_u64)
            .unwrap_or(DEFAULT_STEPS)
            .clamp(1, MAX_STEPS);
        let max_tokens = p
            .get("maxTokens")
            .and_then(Value::as_u64)
            .unwrap_or(DEFAULT_MAX_TOKENS)
            .clamp(256, 200_000) as u32;
        let thinking = p.get("thinking").and_then(Value::as_bool);
        // `thinking: false` asked for: switched off on local OpenAI-compatible servers too,
        // whose models' switch isn't known (LM Studio's Gemma 4 thinks for minutes per turn).
        // A server that refuses the switch is asked again with the model's default.
        let force_off = thinking == Some(false)
            && !matches!(config.kind, ProviderKind::OpenAi | ProviderKind::Anthropic);
        let switchable = (config.kind == ProviderKind::Anthropic
            && caps.thinking == ThinkingStyle::Adaptive
            && caps.thinking_off)
            || caps.thinking == ThinkingStyle::Switch;
        let mut off = force_off || (thinking != Some(true) && switchable);
        let request = |messages: Vec<ChatMessage>, tools: bool, off: bool| {
            let mut r = ChatRequest::new(model, messages);
            r.system = Some(system.clone());
            if tools {
                r.tools = specs.clone();
            }
            r.images = caps.images || config.kind == ProviderKind::Anthropic;
            r.native_pdfs = config.kind == ProviderKind::Anthropic;
            r.max_tokens = Some(max_tokens);
            if off {
                r.thinking = Thinking::Off;
            }
            r
        };

        let run = Run {
            app_id: app_id.to_owned(),
            settings,
            entries,
            llm,
            skills,
        };
        let mut calls: Vec<Value> = Vec::new();
        let mut sources: Vec<String> = Vec::new();
        let mut steps: u64 = 0;
        let mut answer = String::new();
        let mut truncated = false;
        let mut stopped_at_limit = false;
        // A call other than reading the skill or managing tabs worked: the answer can rest on
        // lookups, not only on the model's memory.
        let mut looked_up = false;
        let mut nudged = false;
        let mut nudged_read = false;
        // The browser agent's `browser_task` browsed on its own: pages were read even when no
        // address came back.
        let mut delegated = false;
        let can_look = run
            .entries
            .iter()
            .any(|e| e.kind != ToolKind::Builtin(Builtin::LoadSkill));
        loop {
            if steps >= max_steps {
                stopped_at_limit = true;
                break;
            }
            steps += 1;
            events(json!({ "type": "turn", "step": steps }));
            let first = self
                .agent_turn(
                    &provider,
                    &model_id,
                    request(messages.clone(), true, off),
                    &events,
                )
                .await;
            let turn = match first {
                Err(e) if force_off && off => {
                    tracing::info!(model = %model_id, error = %e.message, "thinking switch refused");
                    off = false;
                    self.agent_turn(
                        &provider,
                        &model_id,
                        request(messages.clone(), true, off),
                        &events,
                    )
                    .await?
                }
                t => t?,
            };
            let uses: Vec<(String, String, String)> = turn
                .blocks
                .iter()
                .filter_map(|b| match b {
                    ContentBlock::ToolUse {
                        id,
                        name,
                        input_json,
                        ..
                    } => Some((id.clone(), name.clone(), input_json.clone())),
                    _ => None,
                })
                .collect();
            let mut blocks = turn.blocks;
            if blocks.is_empty() {
                blocks.push(ContentBlock::text(""));
            }
            messages.push(ChatMessage {
                role: Role::Assistant,
                content: blocks,
            });
            if uses.is_empty() {
                if let Some(nudge) = nudge_for(&Nudge {
                    looked_up,
                    read_any: !sources.is_empty() || delegated,
                    can_look: can_look && steps < max_steps,
                    nudged,
                    nudged_read,
                }) {
                    if nudge == NUDGE {
                        nudged = true;
                    } else {
                        nudged_read = true;
                    }
                    tracing::info!(
                        app = %run.app_id, step = steps, read = nudge == NUDGE_READ,
                        "app agent nudged"
                    );
                    messages.push(ChatMessage::user(nudge));
                    continue;
                }
                answer = turn.text;
                truncated = turn.stop == Some(StopReason::MaxTokens);
                break;
            }
            let mut results = Vec::new();
            for (id, name, input_json) in uses {
                let entry = run.entries.iter().find(|e| e.api_name == name);
                let parsed = serde_json::from_str::<Value>(&input_json);
                let input = parsed.as_ref().cloned().unwrap_or_else(|_| json!({}));
                let label = label_of(entry, &input);
                events(json!({ "type": "step", "kind": "tool", "tool": name, "label": label }));
                let started = Instant::now();
                let out = match (entry, parsed) {
                    (None, _) => ToolOutput::error(format!(
                        "There's no tool called “{name}”. Use one of the tools you were given."
                    )),
                    (Some(_), Err(e)) => ToolOutput::error(format!(
                        "The call's arguments weren't valid JSON ({e}). Call the tool again \
                         with a JSON object."
                    )),
                    (Some(entry), Ok(input)) => self.run_agent_tool(&run, entry, &input, &id).await,
                };
                let ms = u64::try_from(started.elapsed().as_millis()).unwrap_or(u64::MAX);
                if !out.is_error && name != "load_skill" && !name.contains("tabs_") {
                    looked_up = true;
                }
                if !out.is_error && name.ends_with("browser_task") {
                    delegated = true;
                }
                // The page the call ended on: what Chrome or the browser shows (a clicked
                // result, a redirect), else the address it was given.
                let shown = match entry.map(|e| &e.kind) {
                    Some(ToolKind::Browser { .. } | ToolKind::Chrome { .. }) => page_url_in(&out),
                    _ => None,
                };
                let page = shown
                    .as_deref()
                    .or_else(|| input.get("url").and_then(Value::as_str));
                if !out.is_error
                    && let Some(url) = page.and_then(source_url)
                    && !sources.iter().any(|s| s == url)
                {
                    sources.push(url.to_owned());
                }
                events(json!({
                    "type": "step", "kind": "result", "tool": name, "label": label,
                    "isError": out.is_error, "durationMs": ms,
                }));
                tracing::info!(
                    app = %run.app_id, step = steps, tool = %name, ms, is_error = out.is_error,
                    "app agent tool call"
                );
                calls.push(json!({
                    "tool": name, "label": label, "isError": out.is_error, "durationMs": ms,
                }));
                results.push(ContentBlock::ToolResult {
                    tool_use_id: id,
                    content: out.content,
                    is_error: out.is_error,
                    duration_ms: u32::try_from(ms).ok(),
                });
            }
            messages.push(ChatMessage {
                role: Role::User,
                content: results,
            });
        }

        if stopped_at_limit {
            // Out of steps: one more turn for the answer from what was found.
            let mut last = messages.clone();
            last.push(ChatMessage::user(
                "You've used all your steps. Don't call any more tools: give your final answer \
                 now, from what you found so far, and say what you couldn't check.",
            ));
            events(json!({ "type": "turn", "step": steps + 1 }));
            let turn = self
                .agent_turn(&provider, &model_id, request(last, true, off), &events)
                .await?;
            answer = turn.text;
            truncated = turn.stop == Some(StopReason::MaxTokens);
        }

        let mut result = json!({
            "text": answer,
            "model": model_id,
            "steps": steps,
            "calls": calls,
            "sources": sources,
            "truncated": truncated,
            "stoppedAtLimit": stopped_at_limit,
            "lookedUp": looked_up,
        });

        // The answer as JSON: one request without tools that turns the final answer into it.
        let json_mode = match p.get("json") {
            None | Some(Value::Null) | Some(Value::Bool(false)) => None,
            Some(Value::Bool(true)) => Some(None),
            Some(schema) => Some(Some(schema.clone())),
        };
        if let Some(schema) = json_mode {
            let mut ask = format!(
                "The task was:\n<task>\n{prompt}\n</task>\n\nYour research ended with this \
                 answer:\n<answer>\n{answer}\n</answer>\n"
            );
            if !sources.is_empty() {
                ask.push_str(&format!(
                    "\nPages you read:\n{}\n",
                    sources
                        .iter()
                        .map(|s| format!("- {s}"))
                        .collect::<Vec<_>>()
                        .join("\n")
                ));
            }
            ask.push_str(
                "\nGive that answer as exactly one JSON value and nothing else: no Markdown code \
                 fences, no explanations. Use only what the answer and the pages say.",
            );
            if !looked_up {
                ask.push_str(
                    " Nothing was looked up in this research (no page was opened or read), so \
                     list no sources or URLs, and say that the answer wasn't checked.",
                );
            }
            if let Some(s) = &schema {
                ask.push_str(&format!(" It must match this JSON Schema:\n{s}"));
            }
            // Only reformatting: asked without thinking first, then with the model's default,
            // then without structured output (servers that refuse either).
            let make = |structured: bool, think_off: bool| {
                let mut r = request(vec![ChatMessage::user(ask.clone())], false, think_off);
                if structured {
                    r.json_schema = schema.clone();
                }
                r
            };
            let mut tries = vec![(schema.is_some(), true), (schema.is_some(), false)];
            if schema.is_some() {
                tries.push((false, false));
            }
            let quiet: CallEvents = std::sync::Arc::new(|_| {});
            let mut got = None;
            let mut last_error = None;
            for (structured, think_off) in tries {
                match self
                    .agent_turn(&provider, &model_id, make(structured, think_off), &quiet)
                    .await
                {
                    Ok(t) => {
                        got = Some(t);
                        break;
                    }
                    Err(e) => {
                        tracing::info!(
                            model = %model_id, error = %e.message, structured, think_off,
                            "agent JSON request refused"
                        );
                        last_error = Some(e);
                    }
                }
            }
            let turn = match (got, last_error) {
                (Some(t), _) => t,
                (None, Some(e)) => return Err(e),
                (None, None) => return Err(failed("The answer couldn't be turned into JSON.")),
            };
            let value = parse_json_answer(&turn.text).map_err(|e| {
                failed(format!(
                    "The agent's answer couldn't be turned into JSON: {e}. Its answer was: {}",
                    answer.chars().take(500).collect::<String>()
                ))
            })?;
            result["json"] = value;
        }
        tracing::info!(
            app = %app_id, model = %model_id, steps, calls = calls.len(), "app agent run done"
        );
        Ok(result)
    }

    /// Streams one model turn into content blocks. Text goes to the app as `delta` events.
    async fn agent_turn(
        &self,
        provider: &std::sync::Arc<dyn oxide_llm::Provider>,
        model_id: &str,
        request: ChatRequest,
        events: &CallEvents,
    ) -> Result<Turn, AppCallError> {
        let structured = request.json_schema.is_some();
        let thinking_off = request.thinking == Thinking::Off;
        let mut stats = RequestStats::new();
        let mut s = provider
            .stream(request)
            .await
            .map_err(|e| failed(format!("The model couldn't answer: {e}")))?;
        let mut blocks: Vec<ContentBlock> = Vec::new();
        let mut text = String::new();
        let mut stop = None;
        while let Some(ev) = s.next().await {
            match ev.map_err(|e| failed(format!("The model couldn't answer: {e}")))? {
                ChatEvent::TextDelta(t) => {
                    stats.text(&t);
                    events(json!({ "type": "delta", "text": &t }));
                    text.push_str(&t);
                    match blocks.last_mut() {
                        Some(ContentBlock::Text { text: b }) => b.push_str(&t),
                        _ => blocks.push(ContentBlock::text(t)),
                    }
                }
                ChatEvent::ThinkingDelta(t) => {
                    stats.thinking(&t);
                    match blocks.last_mut() {
                        Some(ContentBlock::Thinking { text: b, .. }) => b.push_str(&t),
                        _ => blocks.push(ContentBlock::Thinking {
                            text: t,
                            signature: None,
                            duration_ms: None,
                        }),
                    }
                }
                ChatEvent::Usage(u) => stats.usage.merge(u),
                ChatEvent::ThinkingSignature(sig) => {
                    if let Some(ContentBlock::Thinking { signature, .. }) = blocks
                        .iter_mut()
                        .rev()
                        .find(|b| matches!(b, ContentBlock::Thinking { .. }))
                    {
                        *signature = Some(sig);
                    }
                }
                ChatEvent::ToolUseStart { id, name } => blocks.push(ContentBlock::ToolUse {
                    id,
                    name,
                    input_json: String::new(),
                    server: None,
                    tool: None,
                }),
                ChatEvent::ToolUseDelta { id, partial_json } => {
                    if let Some(ContentBlock::ToolUse { input_json, .. }) = blocks.iter_mut().find(
                        |b| matches!(&**b, ContentBlock::ToolUse { id: bid, .. } if *bid == id),
                    ) {
                        input_json.push_str(&partial_json);
                    }
                }
                ChatEvent::Stop(reason) => {
                    stop = Some(reason);
                    break;
                }
                _ => {}
            }
        }
        for b in &mut blocks {
            if let ContentBlock::ToolUse { input_json, .. } = b
                && input_json.trim().is_empty()
            {
                *input_json = "{}".into();
            }
        }
        stats.log(model_id, structured, thinking_off, stop);
        Ok(Turn { blocks, text, stop })
    }

    /// Runs one of the agent's tool calls.
    async fn run_agent_tool(
        &self,
        run: &Run<'_>,
        entry: &ToolEntry,
        input: &Value,
        id: &str,
    ) -> ToolOutput {
        match &entry.kind {
            ToolKind::Browser { tool } => match self.tools().browser() {
                None => ToolOutput::error("The browser isn't available in this build."),
                Some(b) => match b
                    .call(
                        &format!("app-{}", run.app_id),
                        tool,
                        input.clone(),
                        id,
                        run.llm.clone(),
                    )
                    .await
                {
                    Ok(r) => mcp_inline(r),
                    Err(e) => ToolOutput::error(e.to_string()),
                },
            },
            ToolKind::Chrome { tool } => match self.tools().chrome() {
                None => ToolOutput::error("Chrome isn't available in this build."),
                Some(c) => match c
                    .call(&chrome_session(&run.app_id), tool, input.clone())
                    .await
                {
                    Ok(r) => mcp_inline(r),
                    Err(e) => ToolOutput::error(e.to_string()),
                },
            },
            ToolKind::Builtin(Builtin::LoadSkill) => {
                let name = input
                    .get("name")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .trim();
                let ok = run
                    .skills
                    .iter()
                    .any(|(n, f)| n.eq_ignore_ascii_case(name) || f.eq_ignore_ascii_case(name));
                if !ok {
                    return ToolOutput::error(format!(
                        "This app may only read the skills it named: {}.",
                        run.skills
                            .iter()
                            .map(|(n, _)| n.as_str())
                            .collect::<Vec<_>>()
                            .join(", ")
                    ));
                }
                self.tools().run(entry, input, id, run.settings).await
            }
            _ => self.tools().run(entry, input, id, run.settings).await,
        }
    }
}

/// The installed skills an app can name (`skills.list`, no capability).
pub(super) async fn list_skills(runtime: &AppRuntime) -> Result<Value, AppCallError> {
    let Some(dir) = runtime.tools().skills().cloned() else {
        return Ok(json!([]));
    };
    let usable = tokio::task::spawn_blocking(move || dir.usable())
        .await
        .map_err(|e| failed(e.to_string()))?;
    Ok(json!(
        usable
            .into_iter()
            .map(|s| json!({ "name": s.name, "description": s.description, "always": s.always }))
            .collect::<Vec<_>>()
    ))
}

#[cfg(test)]
mod tests {
    use oxide_core::ContentBlock;

    use super::{NUDGE, NUDGE_READ, Nudge, nudge_for, page_url_in, source_url};
    use crate::tools::ToolOutput;

    #[test]
    fn search_engines_pages_are_not_sources() {
        for page in [
            "https://www.google.com/search?q=is+the+great+wall+visible&hl=en",
            "https://www.google.dk/search?q=x",
            "https://www.google.com/",
            "https://consent.google.com/ml?continue=https://www.google.com/search",
            "https://www.bing.com/search?q=x",
            "https://html.duckduckgo.com/html/?q=great+wall",
            "https://duckduckgo.com/?q=great+wall&ia=web",
            "about:blank",
            "chrome://newtab/",
        ] {
            assert_eq!(source_url(page), None, "{page}");
        }
        for page in [
            "https://www.scientificamerican.com/article/is-china-s-great-wall-visible-from-space/",
            "https://en.wikipedia.org/wiki/Great_Wall_of_China",
            "https://www.nasa.gov/image-article/great-wall/",
            "https://www.livescience.com/goldfish-memory",
        ] {
            assert_eq!(source_url(page), Some(page), "{page}");
        }
    }

    #[test]
    fn the_page_a_click_ended_on_is_read_from_the_result() {
        let out = ToolOutput {
            content: vec![ContentBlock::text(
                "Clicked [3].\n\nThe page now:\n# Goldfish memory\nURL: https://www.bbc.co.uk/news/x\n\nBody",
            )],
            is_error: false,
            duration_ms: 0,
        };
        assert_eq!(
            page_url_in(&out).as_deref(),
            Some("https://www.bbc.co.uk/news/x")
        );
        let none = ToolOutput {
            content: vec![ContentBlock::text("Typed “x”.")],
            is_error: false,
            duration_ms: 0,
        };
        assert_eq!(page_url_in(&none), None);
    }

    #[test]
    fn nudges_come_once_each_and_only_with_tools_and_steps_left() {
        let n = |looked_up, read_any, can_look, nudged, nudged_read| {
            nudge_for(&Nudge {
                looked_up,
                read_any,
                can_look,
                nudged,
                nudged_read,
            })
        };
        // Nothing looked up: use the tools.
        assert_eq!(n(false, false, true, false, false), Some(NUDGE));
        assert_eq!(n(false, false, true, true, false), None);
        // Only search results seen: read some of them.
        assert_eq!(n(true, false, true, true, false), Some(NUDGE_READ));
        assert_eq!(n(true, false, true, false, false), Some(NUDGE_READ));
        assert_eq!(n(true, false, true, true, true), None);
        // Pages read (or the browser agent browsed): no nudge.
        assert_eq!(n(true, true, true, false, false), None);
        // No tools or no steps left.
        assert_eq!(n(false, false, false, false, false), None);
        assert_eq!(n(true, false, false, false, false), None);
    }
}
