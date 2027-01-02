//! OpenAI-compatible Chat Completions: OpenAI itself, LM Studio and Strata.
//!
//! Streaming with tool calls (including several in parallel), images as data URLs, and the
//! `reasoning_content` deltas some local servers send for reasoning models.

use std::collections::BTreeMap;
use std::time::Duration;

use futures_util::FutureExt;
use futures_util::future::BoxFuture;
use oxide_core::{
    ContentBlock, Effort, ModelCapabilities, ModelInfo, ProviderKind, Role, StopReason,
    ThinkingStyle, Usage, model::model_id,
};

/// The effort levels Strata takes (`reasoning_effort`), lowest first.
const STRATA_EFFORTS: [Effort; 3] = [Effort::Low, Effort::Medium, Effort::Xhigh];
use serde_json::{Map, Value, json};

use crate::capabilities::{
    OpenAiModel, known_reasoning_levels, lmstudio_from_native, openai_curated,
};
use crate::http::{describe, send_with_retry, status_error, streaming_client};
use crate::media::{
    IMAGE_OMITTED, VideoPart, base64_of, is_text, path_of, pdf_as_text, text_of, video_frames_of,
    video_parts,
};
use crate::sse::SseEvent;
use crate::stream::{Decoder, Out, sse_stream};
use crate::{
    ChatEvent, ChatRequest, ChatStream, Endpoint, LlmError, ModelListing, Provider, Thinking,
};

const LIST_TIMEOUT: Duration = Duration::from_secs(20);
/// A probe may have to wait for a local server to load the model.
const PROBE_TIMEOUT: Duration = Duration::from_secs(120);

/// Whether a model id from an OpenAI-compatible service is likely a chat model (not an
/// embedding, speech, image or moderation model).
fn looks_like_chat(id: &str) -> bool {
    let id = id.to_ascii_lowercase();
    ![
        "embed",
        "whisper",
        "tts",
        "transcribe",
        "dall-e",
        "image",
        "moderation",
        "guard",
        "rerank",
    ]
    .iter()
    .any(|w| id.contains(w))
}

pub struct OpenAiCompatProvider {
    endpoint: Endpoint,
    client: reqwest::Client,
}

impl OpenAiCompatProvider {
    pub fn new(endpoint: Endpoint) -> Result<Self, LlmError> {
        Ok(Self {
            endpoint,
            client: streaming_client()?,
        })
    }

    fn auth(&self, req: reqwest::RequestBuilder) -> Result<reqwest::RequestBuilder, LlmError> {
        match (self.endpoint.api_key(), self.endpoint.kind) {
            (Some(k), _) => Ok(req.bearer_auth(k)),
            (None, ProviderKind::OpenAi) => Err(LlmError::MissingKey),
            (None, _) => Ok(req),
        }
    }

    async fn get_json(&self, url: &str) -> Result<Value, LlmError> {
        let req = self.auth(self.client.get(url))?.timeout(LIST_TIMEOUT);
        let res = send_with_retry(req, &self.endpoint.base_url).await?;
        res.json()
            .await
            .map_err(|e| LlmError::Decode(format!("model list: {}", describe(&e))))
    }

    /// Ids from an OpenAI-style `GET /models`, with the context window when the entry
    /// names one.
    /// The entries of `GET /models`, as the server sent them.
    async fn model_data(&self) -> Result<Vec<Value>, LlmError> {
        let mut v = self
            .get_json(&format!("{}/models", self.endpoint.base_url))
            .await?;
        match v.get_mut("data").map(Value::take) {
            Some(Value::Array(data)) => Ok(data),
            _ => Err(LlmError::Decode("no model list in the response".into())),
        }
    }

    async fn model_entries(&self) -> Result<Vec<(String, Option<u32>)>, LlmError> {
        Ok(self
            .model_data()
            .await?
            .iter()
            .filter_map(|m| {
                let id = m.get("id").and_then(Value::as_str)?;
                Some((id.to_owned(), context_of(m)))
            })
            .collect())
    }

    fn info(
        &self,
        model: &str,
        capabilities: ModelCapabilities,
        context: Option<u32>,
    ) -> ModelInfo {
        ModelInfo {
            id: model_id(&self.endpoint.id, model),
            provider_id: self.endpoint.id.clone(),
            model: model.to_owned(),
            label: model.to_owned(),
            capabilities,
            context_window: context,
            max_output_tokens: None,
        }
    }

    async fn models(&self) -> Result<ModelListing, LlmError> {
        match self.endpoint.kind {
            ProviderKind::OpenAi => {
                let mut ids = self.model_entries().await?;
                ids.sort();
                let models: Vec<ModelInfo> = ids
                    .iter()
                    .filter_map(|(id, context)| match openai_curated(id) {
                        OpenAiModel::Chat(caps) => Some(self.info(id, caps, *context)),
                        OpenAiModel::NotChat => None,
                    })
                    .collect();
                if !models.is_empty() || ids.is_empty() {
                    return Ok(ModelListing {
                        models,
                        unverified: Vec::new(),
                    });
                }
                // No OpenAI model ids at all: another OpenAI-compatible service (Groq,
                // OpenRouter, Together, …). Its models are listed and their tool support is
                // probed once each, like Strata's.
                let entries: Vec<&(String, Option<u32>)> =
                    ids.iter().filter(|(id, _)| looks_like_chat(id)).collect();
                Ok(ModelListing {
                    models: entries
                        .iter()
                        .map(|(id, context)| {
                            // Known reasoning families take `reasoning_effort` (gpt-oss, Gemini…).
                            let (effort, default_effort) =
                                known_reasoning_levels(id).unwrap_or_default();
                            let caps = ModelCapabilities {
                                effort,
                                default_effort,
                                ..ModelCapabilities::default()
                            };
                            self.info(id, caps, *context)
                        })
                        .collect(),
                    unverified: entries.into_iter().map(|(id, _)| id.clone()).collect(),
                })
            }
            ProviderKind::LmStudio => match self.lmstudio_native().await {
                Ok(listing) => Ok(listing),
                Err(e) => {
                    // Older LM Studio without the native API: list models, tool support unknown.
                    tracing::info!(
                        "LM Studio native model list unavailable ({e}); using /v1/models"
                    );
                    let models = self
                        .model_entries()
                        .await?
                        .iter()
                        .filter(|(id, _)| !id.contains("embed"))
                        .map(|(id, context)| self.info(id, ModelCapabilities::default(), *context))
                        .collect();
                    Ok(ModelListing {
                        models,
                        unverified: Vec::new(),
                    })
                }
            },
            ProviderKind::Strata | ProviderKind::Anthropic => {
                let data = self.model_data().await?;
                let entries: Vec<(String, Option<u32>)> = data
                    .iter()
                    .filter_map(|m| {
                        let id = m.get("id").and_then(Value::as_str)?;
                        Some((id.to_owned(), context_of(m)))
                    })
                    .filter(|(id, _)| !id.contains("embed"))
                    .collect();
                let entry_of = |id: &str| {
                    data.iter()
                        .find(|m| m.get("id").and_then(Value::as_str) == Some(id))
                };
                // Strata honors `chat_template_kwargs.enable_thinking` (tested in Phase 4);
                // models without a thinking mode ignore it.
                let mut caps = ModelCapabilities {
                    thinking: ThinkingStyle::Switch,
                    thinking_off: true,
                    ..ModelCapabilities::default()
                };
                if self.endpoint.kind == ProviderKind::Strata {
                    // Strata takes `reasoning_effort` low / medium / xhigh (Qwen3.8-Flash-Next,
                    // xhigh by default) and appends it at the end of the prompt itself.
                    caps.effort = STRATA_EFFORTS.to_vec();
                    caps.default_effort = Some(Effort::Xhigh);
                }
                let models = entries
                    .iter()
                    .map(|(id, context)| {
                        let mut caps = caps.clone();
                        // A known family's own levels (gpt-oss: up to high), else Strata's.
                        if let Some((effort, default_effort)) = known_reasoning_levels(id)
                            .filter(|_| self.endpoint.kind == ProviderKind::Strata)
                        {
                            caps.effort = effort;
                            caps.default_effort = default_effort;
                        }
                        let entry = entry_of(id);
                        // Strata says which models take pictures (requests still leave
                        // images to the server, as before).
                        if entry.and_then(strata_takes_images) == Some(true) {
                            caps.images = true;
                        }
                        let mut info = self.info(id, caps, *context);
                        if let Some(label) = entry.and_then(strata_label) {
                            info.label = label;
                        }
                        info
                    })
                    .collect();
                Ok(ModelListing {
                    models,
                    unverified: entries.into_iter().map(|(id, _)| id).collect(),
                })
            }
        }
    }

    /// LM Studio's own model list (`/api/v0/models`), which reports tool support.
    async fn lmstudio_native(&self) -> Result<ModelListing, LlmError> {
        let base = &self.endpoint.base_url;
        let root = base.strip_suffix("/v1").unwrap_or(base);
        let v = self.get_json(&format!("{root}/api/v0/models")).await?;
        let data = v
            .get("data")
            .and_then(Value::as_array)
            .ok_or_else(|| LlmError::Decode("no model list in the response".into()))?;
        let models = data
            .iter()
            .filter_map(|entry| {
                let id = entry.get("id").and_then(Value::as_str)?;
                let caps = lmstudio_from_native(entry)?;
                // The loaded length (when the model is loaded) is what requests can use.
                Some(self.info(id, caps, context_of(entry)))
            })
            .collect();
        Ok(ModelListing {
            models,
            unverified: Vec::new(),
        })
    }

    async fn start(&self, request: ChatRequest) -> Result<ChatStream, LlmError> {
        let body = request_body(self.endpoint.kind, &request).await?;
        let url = format!("{}/chat/completions", self.endpoint.base_url);
        let req = self
            .auth(self.client.post(&url))?
            .header("accept", "text/event-stream")
            .json(&body);
        let res = send_with_retry(req, &self.endpoint.base_url).await?;
        Ok(sse_stream(res, OpenAiDecoder::default()))
    }

    async fn probe(&self, model: &str) -> Result<bool, LlmError> {
        let body = json!({
            "model": model,
            "messages": [{"role": "user", "content": "Call the ping tool now."}],
            "tools": [{
                "type": "function",
                "function": {
                    "name": "ping",
                    "description": "Replies with pong. Call it when asked to ping.",
                    "parameters": {"type": "object", "properties": {}},
                },
            }],
            "max_tokens": 256,
            "stream": false,
        });
        let url = format!("{}/chat/completions", self.endpoint.base_url);
        let req = self
            .auth(self.client.post(&url))?
            .timeout(PROBE_TIMEOUT)
            .json(&body);
        let res = req.send().await.map_err(|e| LlmError::Unreachable {
            url: self.endpoint.base_url.clone(),
            reason: describe(&e),
        })?;
        let status = res.status().as_u16();
        let text = res.text().await.unwrap_or_default();
        if status == 400 || status == 422 {
            // The server rejected the tools parameter for this model.
            return Ok(false);
        }
        if !(200..300).contains(&status) {
            return Err(status_error(status, &text));
        }
        let v: Value = serde_json::from_str(&text)
            .map_err(|e| LlmError::Decode(format!("probe reply: {e}")))?;
        Ok(v.pointer("/choices/0/message/tool_calls")
            .and_then(Value::as_array)
            .is_some_and(|calls| !calls.is_empty()))
    }
}

impl Provider for OpenAiCompatProvider {
    fn endpoint(&self) -> &Endpoint {
        &self.endpoint
    }

    fn list_models(&self) -> BoxFuture<'_, Result<ModelListing, LlmError>> {
        self.models().boxed()
    }

    fn stream(&self, request: ChatRequest) -> BoxFuture<'_, Result<ChatStream, LlmError>> {
        self.start(request).boxed()
    }

    fn probe_tools<'a>(&'a self, model: &'a str) -> BoxFuture<'a, Result<bool, LlmError>> {
        self.probe(model).boxed()
    }
}

/// Builds the Chat Completions request body.
/// The context window a model-list entry reports, under the names servers use: LM Studio
/// (`loaded_context_length`, then `max_context_length`), vLLM (`max_model_len`), llama.cpp
/// (`meta.n_ctx`), and the generic `context_length` / `context_window`.
/// Strata's readable name for a model (`meta.label`, e.g. "Swift 1.5 IQ2_XS").
fn strata_label(entry: &Value) -> Option<String> {
    entry
        .pointer("/meta/label")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|l| !l.is_empty() && l.chars().count() <= 120)
        .map(str::to_owned)
}

/// Whether Strata lists images among a model's inputs (`architecture.input_modalities`).
fn strata_takes_images(entry: &Value) -> Option<bool> {
    let list = entry
        .pointer("/architecture/input_modalities")?
        .as_array()?;
    Some(list.iter().any(|m| m.as_str() == Some("image")))
}

fn context_of(entry: &Value) -> Option<u32> {
    const KEYS: [&str; 7] = [
        "/loaded_context_length",
        "/context_length",
        "/context_window",
        "/max_context_length",
        "/max_model_len",
        "/n_ctx",
        "/meta/n_ctx",
    ];
    KEYS.iter()
        .filter_map(|k| entry.pointer(k).and_then(Value::as_u64))
        .find(|n| *n >= 256)
        .and_then(|n| u32::try_from(n).ok())
}

pub(crate) async fn request_body(kind: ProviderKind, req: &ChatRequest) -> Result<Value, LlmError> {
    let mut messages: Vec<Value> = Vec::new();
    let system: Vec<&str> = [req.system_context.as_deref(), req.system.as_deref()]
        .into_iter()
        .flatten()
        .filter(|s| !s.trim().is_empty())
        .collect();
    if !system.is_empty() {
        messages.push(json!({ "role": "system", "content": system.join("\n\n") }));
    }
    for m in &req.messages {
        match m.role {
            Role::User => user_messages(&m.content, req, &mut messages).await?,
            Role::Assistant => {
                if let Some(msg) = assistant_message(&m.content) {
                    messages.push(msg);
                }
            }
        }
    }

    let mut body = Map::new();
    body.insert("model".into(), json!(req.model));
    body.insert("messages".into(), json!(messages));
    body.insert("stream".into(), json!(true));
    if matches!(kind, ProviderKind::OpenAi | ProviderKind::LmStudio) {
        body.insert("stream_options".into(), json!({ "include_usage": true }));
    }
    if let Some(max) = req.max_tokens {
        let key = if kind == ProviderKind::OpenAi {
            "max_completion_tokens"
        } else {
            "max_tokens"
        };
        body.insert(key.into(), json!(max));
    }
    // How much to think: the level is already one the model lists (`effective_effort`), so it
    // goes as it is. Not while thinking is switched off (that sends "none" or the template
    // switch below).
    if let Some(effort) = req.effort
        && req.thinking != Thinking::Off
    {
        body.insert("reasoning_effort".into(), json!(effort.as_str()));
    }
    if req.thinking == Thinking::Off && kind != ProviderKind::OpenAi {
        body.insert(
            "chat_template_kwargs".into(),
            json!({ "enable_thinking": false }),
        );
        // LM Studio (0.4.8+) also reads `reasoning_effort` on this endpoint, and some of its
        // models (Gemma 4) ignore the chat template switch.
        if kind == ProviderKind::LmStudio {
            body.insert("reasoning_effort".into(), json!("none"));
        }
    }
    if let Some(schema) = &req.json_schema {
        // OpenAI's structured outputs shape, which LM Studio and llama.cpp servers take too.
        body.insert(
            "response_format".into(),
            json!({
                "type": "json_schema",
                "json_schema": { "name": "answer", "schema": schema },
            }),
        );
    }
    if !req.tools.is_empty() {
        let tools: Vec<Value> = req
            .tools
            .iter()
            .map(|t| {
                json!({
                    "type": "function",
                    "function": {
                        "name": t.name,
                        "description": t.description,
                        "parameters": t.input_schema,
                    },
                })
            })
            .collect();
        body.insert("tools".into(), json!(tools));
    }
    Ok(Value::Object(body))
}

/// A user turn: tool results become `tool` messages first, then the rest as one user message.
async fn user_messages(
    content: &[ContentBlock],
    req: &ChatRequest,
    out: &mut Vec<Value>,
) -> Result<(), LlmError> {
    let mut parts: Vec<Value> = Vec::new();
    let mut has_media = false;
    // Notes the user added while the model worked are text (and files) like any other.
    let content = oxide_core::message::expand_notes(content);
    for block in &content {
        match block {
            ContentBlock::ToolResult {
                tool_use_id,
                content,
                is_error,
                ..
            } => {
                let mut text = oxide_core::message::plain_text(content);
                if *is_error {
                    text = format!("Error: {text}");
                }
                // `tool` messages carry text only: images from the tool follow in the user
                // message after them.
                let images: Vec<&ContentBlock> = content
                    .iter()
                    .filter(|b| matches!(b, ContentBlock::Image { .. }))
                    .collect();
                if !images.is_empty() {
                    if text.trim().is_empty() {
                        text = format!("[{} image(s), shown below]", images.len());
                    }
                    for img in images {
                        if let ContentBlock::Image { media_type, source } = img {
                            if req.images {
                                has_media = true;
                                parts.push(json!({ "type": "text", "text": format!("Image from tool call {tool_use_id}:") }));
                                let url = format!(
                                    "data:{media_type};base64,{}",
                                    base64_of(source).await?
                                );
                                parts.push(
                                    json!({ "type": "image_url", "image_url": { "url": url } }),
                                );
                            } else {
                                parts.push(json!({ "type": "text", "text": IMAGE_OMITTED }));
                            }
                        }
                    }
                }
                out.push(json!({ "role": "tool", "tool_call_id": tool_use_id, "content": text }));
            }
            ContentBlock::Text { text } if !text.trim().is_empty() => {
                parts.push(json!({ "type": "text", "text": text }));
            }
            ContentBlock::Image { media_type, source } => {
                if req.images {
                    has_media = true;
                    let url = format!("data:{media_type};base64,{}", base64_of(source).await?);
                    parts.push(json!({ "type": "image_url", "image_url": { "url": url } }));
                } else {
                    parts.push(json!({ "type": "text", "text": IMAGE_OMITTED }));
                }
            }
            ContentBlock::Document {
                media_type,
                name,
                source,
            } => {
                // A video goes as the stills the window took from it.
                if media_type.starts_with("video/")
                    && let Some(video) = video_frames_of(source).await
                {
                    for part in video_parts(name, path_of(source), &video, req.images) {
                        match part {
                            VideoPart::Text(text) => {
                                parts.push(json!({ "type": "text", "text": text }));
                            }
                            VideoPart::Image { media_type, data } => {
                                has_media = true;
                                let url = format!("data:{media_type};base64,{data}");
                                parts.push(
                                    json!({ "type": "image_url", "image_url": { "url": url } }),
                                );
                            }
                        }
                    }
                    continue;
                }
                let text = if is_text(media_type) {
                    format!(
                        "<file name=\"{name}\">\n{}\n</file>",
                        text_of(source).await?
                    )
                } else if media_type == "application/pdf" {
                    pdf_as_text(name, source).await
                } else {
                    format!("[Attached file {name} ({media_type}) can't be read by this model.]")
                };
                parts.push(json!({ "type": "text", "text": text }));
            }
            _ => {}
        }
    }
    if parts.is_empty() {
        return Ok(());
    }
    let content = if has_media {
        json!(parts)
    } else {
        let texts: Vec<&str> = parts.iter().filter_map(|p| p["text"].as_str()).collect();
        json!(texts.join("\n\n"))
    };
    out.push(json!({ "role": "user", "content": content }));
    Ok(())
}

fn assistant_message(content: &[ContentBlock]) -> Option<Value> {
    let text: Vec<&str> = content
        .iter()
        .filter_map(|b| match b {
            ContentBlock::Text { text } if !text.trim().is_empty() => Some(text.as_str()),
            _ => None,
        })
        .collect();
    let calls: Vec<Value> = content
        .iter()
        .filter_map(|b| match b {
            ContentBlock::ToolUse {
                id,
                name,
                input_json,
                ..
            } => Some(json!({
                "id": id,
                "type": "function",
                "function": { "name": name, "arguments": input_json },
            })),
            _ => None,
        })
        .collect();
    if text.is_empty() && calls.is_empty() {
        return None;
    }
    let mut msg = json!({
        "role": "assistant",
        "content": if text.is_empty() { Value::Null } else { json!(text.join("\n\n")) },
    });
    if !calls.is_empty() {
        msg["tool_calls"] = json!(calls);
    }
    Some(msg)
}

fn finish_reason(s: &str) -> StopReason {
    match s {
        "stop" => StopReason::EndTurn,
        "length" => StopReason::MaxTokens,
        "tool_calls" | "function_call" => StopReason::ToolUse,
        "content_filter" => StopReason::Refusal,
        _ => StopReason::Other,
    }
}

/// Decodes Chat Completions stream chunks.
#[derive(Default)]
pub(crate) struct OpenAiDecoder {
    /// Tool call index → (id, ended).
    tools: BTreeMap<u64, String>,
    stop: Option<StopReason>,
    finished: bool,
}

impl OpenAiDecoder {
    fn finish(&mut self, out: &mut Out) {
        for (_, id) in std::mem::take(&mut self.tools) {
            out.push_back(Ok(ChatEvent::ToolUseEnd { id }));
        }
        self.finished = true;
        out.push_back(Ok(ChatEvent::Stop(
            self.stop.unwrap_or(StopReason::EndTurn),
        )));
    }
}

impl Decoder for OpenAiDecoder {
    fn event(&mut self, event: SseEvent, out: &mut Out) -> bool {
        let data = event.data.trim();
        if data == "[DONE]" {
            self.finish(out);
            return true;
        }
        let Ok(v) = serde_json::from_str::<Value>(data) else {
            return false;
        };
        if let Some(err) = v.get("error").filter(|e| !e.is_null()) {
            let message = err
                .get("message")
                .and_then(Value::as_str)
                .or(err.as_str())
                .unwrap_or("unknown error");
            self.finished = true;
            out.push_back(Err(LlmError::Stream(format!(
                "the server reported an error: {message}"
            ))));
            return true;
        }
        if let Some(u) = v.get("usage").filter(|u| u.is_object()) {
            let count = |v: &Value, p: &str| {
                v.pointer(p)
                    .and_then(Value::as_u64)
                    .map(|x| u32::try_from(x).unwrap_or(u32::MAX))
            };
            let n = |p: &str| count(u, p).unwrap_or(0);
            // `prompt_tokens` includes the cached ones. When a server doesn't say how many those
            // were, how much the model read is unknown (llama.cpp's `timings` tell it too).
            let prefill_tokens = count(u, "/prompt_tokens_details/cached_tokens")
                .map(|cached| n("/prompt_tokens").saturating_sub(cached))
                .or_else(|| count(&v, "/timings/prompt_n"))
                .unwrap_or(0);
            out.push_back(Ok(ChatEvent::Usage(Usage {
                input_tokens: n("/prompt_tokens"),
                output_tokens: n("/completion_tokens"),
                cache_read_tokens: n("/prompt_tokens_details/cached_tokens"),
                cache_write_tokens: 0,
                prefill_tokens,
                ..Default::default()
            })));
        }
        let Some(choice) = v
            .get("choices")
            .and_then(Value::as_array)
            .and_then(|c| c.first())
        else {
            return false;
        };
        let delta = &choice["delta"];
        for key in ["reasoning_content", "reasoning"] {
            if let Some(t) = delta[key].as_str().filter(|t| !t.is_empty()) {
                out.push_back(Ok(ChatEvent::ThinkingDelta(t.to_owned())));
                break;
            }
        }
        if let Some(t) = delta["content"].as_str().filter(|t| !t.is_empty()) {
            out.push_back(Ok(ChatEvent::TextDelta(t.to_owned())));
        }
        if let Some(calls) = delta["tool_calls"].as_array() {
            for (pos, call) in calls.iter().enumerate() {
                let index = call["index"].as_u64().unwrap_or(pos as u64);
                let id = match self.tools.get(&index) {
                    Some(id) => id.clone(),
                    None => {
                        let id = call["id"]
                            .as_str()
                            .filter(|s| !s.is_empty())
                            .map_or_else(|| format!("call_{index}"), str::to_owned);
                        let name = call
                            .pointer("/function/name")
                            .and_then(Value::as_str)
                            .unwrap_or_default()
                            .to_owned();
                        self.tools.insert(index, id.clone());
                        out.push_back(Ok(ChatEvent::ToolUseStart {
                            id: id.clone(),
                            name,
                        }));
                        id
                    }
                };
                if let Some(args) = call
                    .pointer("/function/arguments")
                    .and_then(Value::as_str)
                    .filter(|a| !a.is_empty())
                {
                    out.push_back(Ok(ChatEvent::ToolUseDelta {
                        id,
                        partial_json: args.to_owned(),
                    }));
                }
            }
        }
        if let Some(r) = choice["finish_reason"].as_str() {
            let reason = finish_reason(r);
            if reason == StopReason::Other {
                tracing::info!(
                    finish_reason = r,
                    "the server ended with an unknown finish reason"
                );
            } else {
                tracing::debug!(finish_reason = r, "the server's finish reason");
            }
            self.stop = Some(reason);
        }
        false
    }

    fn eof(&mut self, out: &mut Out) {
        if self.finished {
            return;
        }
        if self.stop.is_some() {
            // Some servers end after the finish reason without sending [DONE].
            self.finish(out);
        } else {
            self.finished = true;
            out.push_back(Err(LlmError::Stream(
                "the connection closed before the reply finished".into(),
            )));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_server::{Reply, serve};
    use crate::{ChatMessage, ToolSpec, connect};
    use futures_util::StreamExt;
    use oxide_core::MediaSource;

    fn endpoint(kind: ProviderKind, base: &str, key: Option<&str>) -> Endpoint {
        Endpoint::new(kind.as_str(), kind, base, key.map(str::to_owned))
    }

    fn chunk(v: Value) -> String {
        format!("data: {v}\n\n")
    }

    #[test]
    fn the_prefill_is_known_only_when_the_server_tells_it() {
        let prefill = |data: Value| {
            let mut out = Out::new();
            OpenAiDecoder::default().event(
                SseEvent {
                    event: None,
                    data: data.to_string(),
                },
                &mut out,
            );
            match out.pop_front() {
                Some(Ok(ChatEvent::Usage(u))) => u.prefill_tokens,
                other => panic!("usage: {other:?}"),
            }
        };
        let usage = json!({"prompt_tokens": 900, "completion_tokens": 7});
        assert_eq!(prefill(json!({"usage": usage})), 0);
        assert_eq!(
            prefill(json!({"usage": usage, "timings": {"prompt_n": 120}})),
            120
        );
        assert_eq!(
            prefill(json!({"usage": {"prompt_tokens": 900,
                "prompt_tokens_details": {"cached_tokens": 0}}})),
            900
        );
    }

    #[tokio::test]
    async fn streams_text_reasoning_parallel_tool_calls_and_usage() {
        let body = [
            chunk(json!({"choices":[{"index":0,"delta":{"role":"assistant","reasoning_content":"hmm"}}]})),
            chunk(json!({"choices":[{"index":0,"delta":{"content":"Checking "}}]})),
            chunk(json!({"choices":[{"index":0,"delta":{"tool_calls":[
                {"index":0,"id":"call_a","type":"function","function":{"name":"weather","arguments":""}},
                {"index":1,"id":"call_b","type":"function","function":{"name":"time","arguments":"{}"}}
            ]}}]})),
            chunk(json!({"choices":[{"index":0,"delta":{"tool_calls":[
                {"index":0,"function":{"arguments":"{\"city\":\"Oslo\"}"}}
            ]}}]})),
            chunk(json!({"choices":[{"index":0,"delta":{},"finish_reason":"tool_calls"}]})),
            chunk(json!({"choices":[],"usage":{"prompt_tokens":11,"completion_tokens":7,
                "prompt_tokens_details":{"cached_tokens":2}}})),
            "data: [DONE]\n\n".to_owned(),
        ]
        .concat();
        let server = serve(vec![Reply::sse(&body)]).await;
        let provider =
            connect(endpoint(ProviderKind::OpenAi, &server.base, Some("sk-o"))).expect("connects");
        let mut req = ChatRequest::new("gpt-x", vec![ChatMessage::user("hi")]);
        req.max_tokens = Some(100);
        req.system = Some("sys".into());
        req.tools = vec![ToolSpec {
            name: "weather".into(),
            description: "Weather".into(),
            input_schema: json!({"type":"object"}),
        }];
        let events: Vec<ChatEvent> = provider
            .stream(req)
            .await
            .expect("starts")
            .map(|e| e.expect("ok"))
            .collect()
            .await;
        assert_eq!(
            events,
            vec![
                ChatEvent::ThinkingDelta("hmm".into()),
                ChatEvent::TextDelta("Checking ".into()),
                ChatEvent::ToolUseStart {
                    id: "call_a".into(),
                    name: "weather".into()
                },
                ChatEvent::ToolUseStart {
                    id: "call_b".into(),
                    name: "time".into()
                },
                ChatEvent::ToolUseDelta {
                    id: "call_b".into(),
                    partial_json: "{}".into()
                },
                ChatEvent::ToolUseDelta {
                    id: "call_a".into(),
                    partial_json: "{\"city\":\"Oslo\"}".into()
                },
                ChatEvent::Usage(Usage {
                    input_tokens: 11,
                    output_tokens: 7,
                    cache_read_tokens: 2,
                    cache_write_tokens: 0,
                    prefill_tokens: 9,
                    ..Default::default()
                }),
                ChatEvent::ToolUseEnd {
                    id: "call_a".into()
                },
                ChatEvent::ToolUseEnd {
                    id: "call_b".into()
                },
                ChatEvent::Stop(StopReason::ToolUse),
            ]
        );
        let req = server.requests().await.remove(0);
        assert!(
            req.head.starts_with("POST /v1/chat/completions "),
            "{}",
            req.head
        );
        assert!(
            req.head
                .to_lowercase()
                .contains("authorization: bearer sk-o")
        );
        let body: Value = serde_json::from_str(&req.body).expect("json");
        assert_eq!(body["max_completion_tokens"], 100);
        assert_eq!(body["stream_options"]["include_usage"], true);
        assert_eq!(
            body["messages"][0],
            json!({"role":"system","content":"sys"})
        );
        assert_eq!(body["tools"][0]["function"]["name"], "weather");
    }

    #[tokio::test]
    async fn local_servers_need_no_key_and_end_without_done() {
        let body = [
            chunk(json!({"choices":[{"index":0,"delta":{"content":"Hi"}}]})),
            chunk(json!({"choices":[{"index":0,"delta":{},"finish_reason":"length"}]})),
        ]
        .concat();
        let server = serve(vec![
            Reply::sse(&body),
            Reply::sse(&chunk(
                json!({"choices":[{"index":0,"delta":{"content":"x"}}]}),
            )),
        ])
        .await;
        let provider =
            connect(endpoint(ProviderKind::Strata, &server.base, None)).expect("connects");
        let mut req = ChatRequest::new("local", vec![ChatMessage::user("hi")]);
        req.max_tokens = Some(50);
        let events: Vec<_> = provider
            .stream(req.clone())
            .await
            .expect("starts")
            .collect()
            .await;
        assert!(matches!(
            events.last(),
            Some(Ok(ChatEvent::Stop(StopReason::MaxTokens)))
        ));
        let r = server.requests().await.remove(0);
        assert!(!r.head.to_lowercase().contains("authorization"));
        let body: Value = serde_json::from_str(&r.body).expect("json");
        assert_eq!(body["max_tokens"], 50);
        assert!(body.get("stream_options").is_none());

        // No finish reason and no [DONE]: the reply was cut off.
        let events: Vec<_> = provider.stream(req).await.expect("starts").collect().await;
        assert!(matches!(events.last(), Some(Err(LlmError::Stream(_)))));
    }

    #[tokio::test]
    async fn openai_without_a_key_fails_fast() {
        let provider = connect(endpoint(
            ProviderKind::OpenAi,
            "http://127.0.0.1:9/v1",
            None,
        ))
        .expect("connects");
        let err = provider
            .stream(ChatRequest::new("m", vec![]))
            .await
            .err()
            .expect("fails");
        assert!(matches!(err, LlmError::MissingKey));
    }

    #[tokio::test]
    async fn stream_errors_end_the_stream() {
        let body = chunk(json!({"error":{"message":"model crashed"}}));
        let server = serve(vec![Reply::sse(&body)]).await;
        let provider =
            connect(endpoint(ProviderKind::LmStudio, &server.base, None)).expect("connects");
        let events: Vec<_> = provider
            .stream(ChatRequest::new("m", vec![ChatMessage::user("x")]))
            .await
            .expect("starts")
            .collect()
            .await;
        assert_eq!(events.len(), 1);
        let err = events[0].as_ref().expect_err("fails").to_string();
        assert!(err.contains("model crashed"), "{err}");
    }

    #[tokio::test]
    async fn project_knowledge_goes_before_the_system_prompt() {
        let mut req = ChatRequest::new("m", vec![ChatMessage::user("hi")]);
        req.system = Some("sys".into());
        req.system_context = Some("<project_knowledge>k</project_knowledge>".into());
        let body = request_body(ProviderKind::Strata, &req)
            .await
            .expect("builds");
        assert_eq!(
            body["messages"][0],
            json!({"role": "system", "content": "<project_knowledge>k</project_knowledge>\n\nsys"})
        );
    }

    #[tokio::test]
    async fn a_json_schema_becomes_response_format() {
        let mut req = ChatRequest::new("m", vec![ChatMessage::user("hi")]);
        let body = request_body(ProviderKind::LmStudio, &req)
            .await
            .expect("builds");
        assert!(body.get("response_format").is_none());
        let schema = json!({"type": "object", "properties": {"a": {"type": "string"}}});
        req.json_schema = Some(schema.clone());
        let body = request_body(ProviderKind::LmStudio, &req)
            .await
            .expect("builds");
        assert_eq!(
            body["response_format"],
            json!({"type": "json_schema", "json_schema": {"name": "answer", "schema": schema}})
        );
    }

    #[tokio::test]
    async fn request_body_maps_images_documents_and_tool_turns() {
        let req = ChatRequest::new(
            "m",
            vec![
                ChatMessage {
                    role: Role::User,
                    content: vec![
                        ContentBlock::text("see"),
                        ContentBlock::Image {
                            media_type: "image/png".into(),
                            source: MediaSource::Base64 { data: "AAA".into() },
                        },
                    ],
                },
                ChatMessage {
                    role: Role::Assistant,
                    content: vec![
                        ContentBlock::Thinking {
                            text: "t".into(),
                            signature: None,
                            duration_ms: None,
                        },
                        ContentBlock::ToolUse {
                            id: "c1".into(),
                            name: "f".into(),
                            input_json: "{\"a\":1}".into(),
                            server: None,
                            tool: None,
                        },
                    ],
                },
                ChatMessage {
                    role: Role::User,
                    content: vec![
                        ContentBlock::ToolResult {
                            tool_use_id: "c1".into(),
                            content: vec![ContentBlock::text("42")],
                            is_error: false,
                            duration_ms: None,
                        },
                        ContentBlock::Document {
                            media_type: "text/plain".into(),
                            name: "n.txt".into(),
                            source: MediaSource::Base64 {
                                data: "aGk=".into(),
                            },
                        },
                    ],
                },
            ],
        );
        let body = request_body(ProviderKind::LmStudio, &req)
            .await
            .expect("builds");
        let m = body["messages"].as_array().expect("messages");
        assert_eq!(m.len(), 4);
        assert_eq!(
            m[0]["content"][1]["image_url"]["url"],
            "data:image/png;base64,AAA"
        );
        assert_eq!(m[1]["content"], Value::Null);
        assert_eq!(m[1]["tool_calls"][0]["function"]["arguments"], "{\"a\":1}");
        assert_eq!(
            m[2],
            json!({"role":"tool","tool_call_id":"c1","content":"42"})
        );
        assert_eq!(m[3]["content"], "<file name=\"n.txt\">\nhi\n</file>");
        assert!(body.get("max_tokens").is_none());
        assert!(body.get("tools").is_none());
        assert!(body.get("chat_template_kwargs").is_none());
        assert!(body.get("reasoning_effort").is_none());
    }

    #[tokio::test]
    async fn notes_after_tool_results_become_tool_then_user_messages() {
        let req = ChatRequest::new(
            "m",
            vec![
                ChatMessage::user("find monitors"),
                ChatMessage {
                    role: Role::Assistant,
                    content: vec![ContentBlock::ToolUse {
                        id: "c1".into(),
                        name: "web_search".into(),
                        input_json: "{}".into(),
                        server: None,
                        tool: None,
                    }],
                },
                ChatMessage {
                    role: Role::User,
                    content: vec![
                        ContentBlock::ToolResult {
                            tool_use_id: "c1".into(),
                            content: vec![ContentBlock::text("results")],
                            is_error: false,
                            duration_ms: None,
                        },
                        ContentBlock::UserNote {
                            text: "only under 300 euros".into(),
                            attachments: vec![ContentBlock::Image {
                                media_type: "image/png".into(),
                                source: MediaSource::Base64 { data: "AAA".into() },
                            }],
                            sent_at: 1,
                        },
                    ],
                },
            ],
        );
        let body = request_body(ProviderKind::LmStudio, &req)
            .await
            .expect("builds");
        let m = body["messages"].as_array().expect("messages");
        assert_eq!(m.len(), 4);
        assert_eq!(
            m[2],
            json!({"role":"tool","tool_call_id":"c1","content":"results"})
        );
        assert_eq!(m[3]["role"], "user");
        assert_eq!(
            m[3]["content"][0]["text"],
            format!("{} only under 300 euros", oxide_core::message::NOTE_PREFIX)
        );
        assert_eq!(
            m[3]["content"][1]["image_url"]["url"],
            "data:image/png;base64,AAA"
        );
    }

    #[tokio::test]
    async fn videos_go_as_stills_and_others_say_what_they_are() {
        use crate::media::{StoredFrame, VideoFrames, video_frames_sidecar};
        let dir = std::env::temp_dir().join(format!("oxide-openai-video-{}", std::process::id()));
        tokio::fs::create_dir_all(&dir).await.expect("dir");
        let path = dir.join("v.mp4").to_string_lossy().into_owned();
        let frames = VideoFrames {
            duration_ms: 2_000,
            frames: vec![StoredFrame {
                time_ms: 1_000,
                media_type: "image/jpeg".into(),
                data: "/9j/".into(),
            }],
        };
        tokio::fs::write(
            video_frames_sidecar(&path),
            serde_json::to_string(&frames).expect("serializes"),
        )
        .await
        .expect("writes");
        let video = |path: &str| ContentBlock::Document {
            media_type: "video/mp4".into(),
            name: "cape.mp4".into(),
            source: MediaSource::Path { path: path.into() },
        };
        let missing = dir.join("none.mp4").to_string_lossy().into_owned();
        let mut req = ChatRequest::new(
            "m",
            vec![ChatMessage {
                role: Role::User,
                content: vec![video(&path), video(&missing), ContentBlock::text("why?")],
            }],
        );
        req.images = true;
        let body = request_body(ProviderKind::OpenAi, &req)
            .await
            .expect("builds");
        let parts = body["messages"][0]["content"].as_array().expect("parts");
        assert!(
            parts[0]["text"]
                .as_str()
                .expect("header")
                .contains("1 still taken from it follows")
        );
        assert_eq!(parts[1]["text"], "[cape.mp4 at 0:01.0]");
        assert_eq!(parts[2]["image_url"]["url"], "data:image/jpeg;base64,/9j/");
        // A video without stills (or a generated one) is named as before.
        assert!(
            parts[3]["text"]
                .as_str()
                .expect("text")
                .contains("can't be read by this model")
        );
        req.images = false;
        let body = request_body(ProviderKind::OpenAi, &req)
            .await
            .expect("builds");
        let content = body["messages"][0]["content"].as_str().expect("text only");
        assert!(content.contains("cape.mp4 (0:02 long)"), "{content}");
        assert!(!content.contains("/9j/"), "{content}");
        tokio::fs::remove_dir_all(&dir).await.ok();
    }

    #[tokio::test]
    async fn thinking_switch_effort_and_media_fallbacks() {
        let mut req = ChatRequest::new(
            "m",
            vec![ChatMessage {
                role: Role::User,
                content: vec![
                    ContentBlock::Image {
                        media_type: "image/png".into(),
                        source: MediaSource::Base64 { data: "AAA".into() },
                    },
                    ContentBlock::Document {
                        media_type: "application/pdf".into(),
                        name: "scan.pdf".into(),
                        source: MediaSource::Base64 {
                            data: "JVBERi0=".into(),
                        },
                    },
                    ContentBlock::text("what's this?"),
                ],
            }],
        );
        req.thinking = Thinking::Off;
        req.effort = Some(oxide_core::Effort::Xhigh);
        req.images = false;
        // Local servers: thinking off through the chat template; no reasoning_effort.
        let body = request_body(ProviderKind::Strata, &req)
            .await
            .expect("builds");
        assert_eq!(
            body["chat_template_kwargs"],
            json!({"enable_thinking": false})
        );
        assert!(body.get("reasoning_effort").is_none());
        // Strata with thinking on: the chosen level (high and above → xhigh).
        let mut on = req.clone();
        on.thinking = Thinking::Default;
        let strata = request_body(ProviderKind::Strata, &on)
            .await
            .expect("builds");
        assert_eq!(strata["reasoning_effort"], "xhigh");
        assert!(strata.get("chat_template_kwargs").is_none());
        on.effort = Some(oxide_core::Effort::Low);
        let strata = request_body(ProviderKind::Strata, &on)
            .await
            .expect("builds");
        assert_eq!(strata["reasoning_effort"], "low");
        // No level chosen: nothing sent, the server's default applies.
        on.effort = None;
        let strata = request_body(ProviderKind::Strata, &on)
            .await
            .expect("builds");
        assert!(strata.get("reasoning_effort").is_none());
        // LM Studio gets reasoning_effort "none" as well (Gemma 4 ignores the template switch).
        let lm = request_body(ProviderKind::LmStudio, &req)
            .await
            .expect("builds");
        assert_eq!(
            lm["chat_template_kwargs"],
            json!({"enable_thinking": false})
        );
        assert_eq!(lm["reasoning_effort"], "none");
        let content = body["messages"][0]["content"].as_str().expect("text only");
        assert!(content.contains("can't see images"), "{content}");
        assert!(content.contains("scan.pdf"), "{content}");
        assert!(content.ends_with("what's this?"));
        // OpenAI: the level as it is (it's one the model lists), no template switch.
        let mut high = req.clone();
        high.effort = Some(oxide_core::Effort::High);
        high.thinking = Thinking::Default;
        let body = request_body(ProviderKind::OpenAi, &high)
            .await
            .expect("builds");
        assert_eq!(body["reasoning_effort"], "high");
        assert!(body.get("chat_template_kwargs").is_none());
    }

    #[tokio::test]
    async fn lists_openai_models_through_the_curated_table() {
        let server = serve(vec![Reply::json(
            r#"{"object":"list","data":[{"id":"text-embedding-3-small"},{"id":"gpt-4.1"},{"id":"chatgpt-4o-latest"}]}"#,
        )])
        .await;
        let provider =
            connect(endpoint(ProviderKind::OpenAi, &server.base, Some("k"))).expect("connects");
        let listing = provider.list_models().await.expect("lists");
        let ids: Vec<_> = listing
            .models
            .iter()
            .map(|m| (m.model.as_str(), m.capabilities.tools))
            .collect();
        assert_eq!(ids, vec![("chatgpt-4o-latest", false), ("gpt-4.1", true)]);
        assert_eq!(listing.models[1].id, "openai/gpt-4.1");
    }

    #[tokio::test]
    async fn lmstudio_uses_its_native_model_list() {
        let server = serve(vec![Reply::json(
            r#"{"object":"list","data":[
                {"id":"qwen/qwen3-14b","type":"llm","capabilities":["tool_use"],"max_context_length":32768},
                {"id":"gemma-3","type":"vlm","max_context_length":131072,"loaded_context_length":8192},
                {"id":"nomic-embed","type":"embeddings"}
            ]}"#,
        )])
        .await;
        let provider =
            connect(endpoint(ProviderKind::LmStudio, &server.base, None)).expect("connects");
        let listing = provider.list_models().await.expect("lists");
        assert_eq!(listing.models.len(), 2);
        assert!(listing.models[0].capabilities.tools);
        assert_eq!(listing.models[0].context_window, Some(32768));
        assert!(!listing.models[1].capabilities.tools && listing.models[1].capabilities.images);
        // A loaded model's own length wins over its maximum.
        assert_eq!(listing.models[1].context_window, Some(8192));
        let req = server.requests().await.remove(0);
        assert!(req.head.starts_with("GET /api/v0/models "), "{}", req.head);
    }

    #[tokio::test]
    async fn strata_models_are_unverified_until_probed() {
        let server = serve(vec![
            Reply::json(
                r#"{"data":[{"id":"strata-a","context_length":131072,
                "architecture":{"input_modalities":["text","image"]},
                "meta":{"label":"Swift 1.5 IQ2_XS","n_ctx":524288}},{"id":"strata-embed"}]}"#,
            ),
            Reply::json(r#"{"choices":[{"message":{"role":"assistant","content":null,
                "tool_calls":[{"id":"c","type":"function","function":{"name":"ping","arguments":"{}"}}]}}]}"#),
            Reply::json(r#"{"choices":[{"message":{"role":"assistant","content":"pong"}}]}"#),
            Reply::status("400 Bad Request", r#"{"error":"tools not supported"}"#),
            Reply::status("500 Internal Server Error", r#"{"error":"boom"}"#),
        ])
        .await;
        let provider =
            connect(endpoint(ProviderKind::Strata, &server.base, None)).expect("connects");
        let listing = provider.list_models().await.expect("lists");
        assert_eq!(listing.unverified, vec!["strata-a"]);
        assert!(!listing.models[0].capabilities.tools);
        // Effort levels for Strata, xhigh by default.
        assert_eq!(
            listing.models[0].capabilities.effort,
            vec![Effort::Low, Effort::Medium, Effort::Xhigh]
        );
        assert_eq!(
            listing.models[0].capabilities.default_effort,
            Some(Effort::Xhigh)
        );
        assert_eq!(listing.models[0].context_window, Some(131_072));
        // Strata's readable name and picture support.
        assert_eq!(listing.models[0].label, "Swift 1.5 IQ2_XS");
        assert_eq!(listing.models[0].model, "strata-a");
        assert!(listing.models[0].capabilities.images);
        assert!(provider.probe_tools("strata-a").await.expect("probes"));
        assert!(!provider.probe_tools("strata-a").await.expect("probes"));
        assert!(!provider.probe_tools("strata-a").await.expect("probes"));
        assert!(provider.probe_tools("strata-a").await.is_err());
        let probe: Value = serde_json::from_str(&server.requests().await[1].body).expect("json");
        assert_eq!(probe["tools"][0]["function"]["name"], "ping");
        assert_eq!(probe["stream"], false);
    }

    #[tokio::test]
    async fn other_openai_compatible_services_are_listed_and_probed() {
        // Groq's ids: none in OpenAI's curated table.
        let server = serve(vec![Reply::json(
            r#"{"object":"list","data":[{"id":"openai/gpt-oss-20b","context_window":131072},
                {"id":"llama-3.3-70b-versatile"},{"id":"meta-llama/llama-prompt-guard-2-22m"},
                {"id":"whisper-large-v3"}]}"#,
        )])
        .await;
        let provider =
            connect(endpoint(ProviderKind::OpenAi, &server.base, Some("gsk"))).expect("connects");
        let listing = provider.list_models().await.expect("lists");
        let ids: Vec<_> = listing.models.iter().map(|m| m.model.as_str()).collect();
        assert_eq!(ids, vec!["llama-3.3-70b-versatile", "openai/gpt-oss-20b"]);
        assert_eq!(listing.unverified, ids);
        assert!(
            listing.models.iter().all(|m| !m.capabilities.tools),
            "until probed"
        );
        assert_eq!(listing.models[1].context_window, Some(131_072));
    }
}
