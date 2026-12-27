//! Bug reports and feature requests (Phase 31): written up with the user's model, checked for
//! similar issues, and sent as GitHub issues to Oxide's public repository through the
//! signed-in GitHub account (Phase 29's client).
//!
//! Nothing is sent without the user's click (the report dialog) or approval (the
//! `report_issue` tool's card, which always asks). What is attached — version and system
//! info, the tail of `oxide.log` — is built here, cleaned ([`oxide_core::report::scrub`]) and
//! shown to the user before sending; chat content, files and screenshots are never attached.

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex, OnceLock};

use oxide_core::model::split_model_id;
use oxide_core::report::{
    self, ISSUE_URL_MAX, MAX_BODY_CHARS, MAX_DUPLICATES, MAX_LOG_BYTES, MAX_LOG_LINES, cut_chars,
    issue_body, issue_labels, issue_title, parse_github_time, scrub, search_query, similarity,
};
use oxide_core::{
    GitHubDeviceCode, ProviderKind, REPORT_ISSUE, REPORT_SCOPES, ReportCard, ReportCardOutcome,
    ReportContext, ReportDraft, ReportDuplicate, ReportDuplicates, ReportKind, ReportStatus,
    ReportWriteUp, Role, SentReport, ThinkingStyle,
};
use oxide_llm::{ChatMessage, ChatRequest, Thinking, complete_text};
use oxide_store::{Store, now_ms};
use reqwest::Method;
use serde_json::{Value, json};

use crate::apps::github::{GitHub, GitHubError};
use crate::apps::runtime::parse_json_answer;
use crate::registry::ModelRegistry;
use crate::tools::{Builtin, ToolEntry, ToolKind};

type Result<T, E = GitHubError> = std::result::Result<T, E>;

fn invalid(msg: impl Into<String>) -> GitHubError {
    GitHubError::Invalid(msg.into())
}

fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

/// How long a closed issue still counts as a possible duplicate.
const RECENTLY_CLOSED_MS: i64 = 365 * 24 * 60 * 60 * 1000;
/// Similar issues the model is asked to look at.
const RANK_CANDIDATES: usize = 10;
/// Without a model: titles at least this alike count as similar.
const MIN_SIMILARITY: f32 = 0.34;
/// The longest description sent for a write-up.
const MAX_DESCRIPTION_CHARS: usize = 12_000;

/// Oxide's own instructions for writing up a report.
const WRITE_UP_SYSTEM: &str = "You turn a user's rough description of a problem with Oxide (a \
     desktop AI assistant app) or of something they wish it did into a clear GitHub issue. \
     Keep the user's language. Never invent details the user didn't give: no made-up steps, \
     versions, error messages, settings or causes. Where something a good report needs is \
     missing, write \"Not given.\" Keep it short and plain, and leave out personal information \
     (names, e-mail addresses, file paths with user names, keys). The title is specific and at \
     most about 80 characters. Reply with exactly one JSON object and nothing else: \
     {\"title\": \"…\", \"body\": \"…\"}, where body is Markdown.";

const BUG_SECTIONS: &str = "This is a bug report. The body has these sections, in this order: \
     \"### What happened\", \"### Steps to reproduce\" (a numbered list), \"### Expected\" and \
     \"### Actual\".";

const FEATURE_SECTIONS: &str = "This is a feature request. The body has these sections, in this \
     order: \"### The problem\", \"### What I'd like\" and \"### Why it helps\".";

const RANK_SYSTEM: &str = "You compare a new report about the app Oxide with existing GitHub \
     issues and say which existing issues are about the same problem or the same wish (not \
     merely the same area). Reply with exactly one JSON object and nothing else: \
     {\"matches\": [{\"number\": 12, \"why\": \"a few words\"}]}, best match first, at most \
     three; an empty list when none is the same.";

/// What the user did on a `report_issue` card, and its ticks.
#[derive(Debug, Clone, Default)]
pub struct CardState {
    pub outcome: Option<ReportCardOutcome>,
    /// `(include_system, include_logs)` as ticked on the card.
    pub include: Option<(bool, bool)>,
}

/// Reports: context, write-up, similar issues, sending, My reports.
#[derive(Clone)]
pub struct Reports {
    inner: Arc<Inner>,
}

struct Inner {
    github: GitHub,
    store: Store,
    registry: Arc<ModelRegistry>,
    /// Oxide's log folder (`oxide.log`).
    logs: Option<PathBuf>,
    /// `owner/repo`.
    repo: String,
    cards: Mutex<HashMap<String, CardState>>,
}

impl Reports {
    pub fn new(
        github: GitHub,
        store: Store,
        registry: Arc<ModelRegistry>,
        logs: Option<PathBuf>,
    ) -> Self {
        Self::with_repo(github, store, registry, logs, oxide_core::ISSUES_REPO)
    }

    /// Reports to another repository (tests).
    pub fn with_repo(
        github: GitHub,
        store: Store,
        registry: Arc<ModelRegistry>,
        logs: Option<PathBuf>,
        repo: &str,
    ) -> Self {
        Self {
            inner: Arc::new(Inner {
                github,
                store,
                registry,
                logs,
                repo: repo.to_owned(),
                cards: Mutex::new(HashMap::new()),
            }),
        }
    }

    /// `owner/repo` reports go to.
    pub fn repo(&self) -> &str {
        &self.inner.repo
    }

    // ---- what is attached ----

    /// Version and system info, the chat's provider and model (when given), and the tail of
    /// `oxide.log`, cleaned.
    pub async fn context(&self, chat_id: Option<&str>) -> ReportContext {
        let mut ctx = ReportContext {
            version: oxide_core::version().to_owned(),
            os: os_description().await,
            arch: std::env::consts::ARCH.to_owned(),
            ..ReportContext::default()
        };
        if let Some(id) = chat_id.filter(|c| !c.is_empty())
            && let Ok(conv) = self.inner.store.get_conversation(id).await
            && let Some((provider_id, model)) = split_model_id(&conv.model)
        {
            ctx.model = Some(model.to_owned());
            ctx.provider_kind = match self.inner.store.get_provider(provider_id).await {
                Ok(p) => Some(provider_kind_name(p.kind).to_owned()),
                Err(_) => None,
            };
        }
        if let Some(dir) = &self.inner.logs {
            let path = dir.join("oxide.log");
            let text = tokio::task::spawn_blocking(move || read_tail(&path))
                .await
                .unwrap_or_default();
            let (tail, n) = report::log_tail(&text, MAX_LOG_LINES, MAX_LOG_BYTES);
            ctx.log_tail = scrub(&tail);
            ctx.log_lines = n;
        }
        ctx
    }

    /// The draft as it will be sent: title and text cleaned the same way as the log.
    pub fn clean(draft: &ReportDraft) -> ReportDraft {
        ReportDraft {
            kind: draft.kind,
            title: issue_title(&scrub(&draft.title)),
            body: cut_chars(scrub(&draft.body).trim(), MAX_BODY_CHARS),
            include_system: draft.include_system,
            include_logs: draft.include_logs,
        }
    }

    /// The context as attached: cleaned again (it may have come back from the window).
    fn clean_context(ctx: &ReportContext) -> ReportContext {
        ReportContext {
            version: scrub(&ctx.version),
            os: scrub(&ctx.os),
            arch: scrub(&ctx.arch),
            provider_kind: ctx.provider_kind.as_deref().map(scrub),
            model: ctx.model.as_deref().map(scrub),
            log_tail: scrub(&ctx.log_tail),
            log_lines: ctx.log_lines,
        }
    }

    /// The issue's text exactly as it would be sent.
    pub fn preview(&self, draft: &ReportDraft, ctx: &ReportContext) -> String {
        issue_body(&Self::clean(draft), &Self::clean_context(ctx))
    }

    /// A pre-filled new-issue page on github.com (for people not signed in).
    pub fn browser_url(&self, draft: &ReportDraft, ctx: &ReportContext) -> String {
        report::issue_url(
            &self.inner.repo,
            &Self::clean(draft),
            &Self::clean_context(ctx),
            ISSUE_URL_MAX,
        )
    }

    // ---- AI help ----

    /// Writes a rough description up as a title and body with `model_id` (structured output,
    /// one retry, then the answer as plain text).
    pub async fn write_up(
        &self,
        kind: ReportKind,
        description: &str,
        model_id: &str,
    ) -> Result<ReportWriteUp> {
        let description = description.trim();
        if description.is_empty() {
            return Err(invalid(
                "Describe what happened (or what you'd like) first.",
            ));
        }
        let description = cut_chars(description, MAX_DESCRIPTION_CHARS);
        let system = format!(
            "{WRITE_UP_SYSTEM}\n\n{}",
            match kind {
                ReportKind::Bug => BUG_SECTIONS,
                ReportKind::Feature => FEATURE_SECTIONS,
            }
        );
        let schema = json!({
            "type": "object",
            "properties": {
                "title": { "type": "string" },
                "body": { "type": "string" }
            },
            "required": ["title", "body"],
            "additionalProperties": false
        });
        let prompt =
            format!("The user's description:\n\n<description>\n{description}\n</description>");
        let (answer, parsed) = self.ask_json(model_id, &system, &prompt, &schema).await?;
        let s = |v: &Value, k: &str| {
            v.get(k)
                .and_then(Value::as_str)
                .map(str::trim)
                .unwrap_or("")
                .to_owned()
        };
        if let Some(v) = parsed
            && !s(&v, "title").is_empty()
        {
            return Ok(ReportWriteUp {
                title: issue_title(&s(&v, "title")),
                body: s(&v, "body"),
                model: model_id.to_owned(),
                structured: true,
            });
        }
        // Plain text: the first line is the title, the rest the body.
        let (title, body) = plain_write_up(&answer);
        if title.is_empty() {
            return Err(invalid(
                "The model didn't write anything usable. Try again or pick another model.",
            ));
        }
        Ok(ReportWriteUp {
            title,
            body,
            model: model_id.to_owned(),
            structured: false,
        })
    }

    /// One request for JSON: the answer's text, and its JSON when it could be read.
    async fn ask_json(
        &self,
        model_id: &str,
        system: &str,
        prompt: &str,
        schema: &Value,
    ) -> Result<(String, Option<Value>)> {
        let (provider_id, model) = split_model_id(model_id)
            .ok_or_else(|| invalid("Pick a model for the write-up first."))?;
        let (config, provider) = self.inner.registry.provider(provider_id).await?;
        let caps = self
            .inner
            .registry
            .find(model_id)
            .await
            .map(|m| m.capabilities)
            .unwrap_or_default();
        let request = |messages: Vec<ChatMessage>, structured: bool| {
            let mut r = ChatRequest::new(model, messages);
            r.system = Some(system.to_owned());
            if structured {
                r.json_schema = Some(schema.clone());
            }
            r.max_tokens = Some(4_096);
            if (config.kind == ProviderKind::Anthropic
                && caps.thinking == ThinkingStyle::Adaptive
                && caps.thinking_off)
                || caps.thinking == ThinkingStyle::Switch
            {
                r.thinking = Thinking::Off;
            }
            r
        };
        let messages = vec![ChatMessage::user(prompt)];
        let answer = match complete_text(provider.as_ref(), request(messages.clone(), true)).await {
            Ok(a) => a,
            Err(e) => {
                // A server that refuses structured output: once more without it.
                tracing::info!(model = %model_id, error = %e, "structured output refused");
                complete_text(provider.as_ref(), request(messages.clone(), false))
                    .await
                    .map_err(|e| invalid(format!("The model couldn't answer: {e}")))?
            }
        };
        match parse_json_answer(&answer) {
            Ok(v) => Ok((answer, Some(v))),
            Err(why) => {
                let mut retry = messages;
                retry.push(ChatMessage {
                    role: Role::Assistant,
                    content: vec![oxide_core::ContentBlock::text(
                        if answer.trim().is_empty() {
                            "(empty)".to_owned()
                        } else {
                            answer.clone()
                        },
                    )],
                });
                retry.push(ChatMessage::user(format!(
                    "That wasn't usable: {why}. Reply again with only the JSON object."
                )));
                match complete_text(provider.as_ref(), request(retry, true)).await {
                    Ok(again) => match parse_json_answer(&again) {
                        Ok(v) => Ok((again, Some(v))),
                        // Neither was JSON: the first answer is the real attempt.
                        Err(_) => Ok((
                            if answer.trim().is_empty() {
                                again
                            } else {
                                answer
                            },
                            None,
                        )),
                    },
                    Err(_) => Ok((answer, None)),
                }
            }
        }
    }

    // ---- similar issues ----

    /// Issues on the repository that look like the same thing: GitHub's search with the
    /// title's key words (signed in when an account is, else anonymous), open or closed in
    /// the last year, then ranked by `model_id` when given (else by shared words). At most
    /// three. A failed search is a `problem`, never an error.
    pub async fn duplicates(
        &self,
        kind: ReportKind,
        title: &str,
        body: &str,
        model_id: Option<&str>,
    ) -> ReportDuplicates {
        let Some(q) = search_query(&self.inner.repo, title) else {
            return ReportDuplicates::default();
        };
        let account = self.first_account().await;
        let path = format!(
            "/search/issues?q={}&per_page=30",
            url::form_urlencoded::byte_serialize(q.as_bytes()).collect::<String>()
        );
        let v = match self
            .inner
            .github
            .api(account.as_deref(), Method::GET, &path, None)
            .await
        {
            Ok(v) => v,
            Err(GitHubError::SignIn(_)) => {
                // The account's token is gone: search without it.
                match self.inner.github.api(None, Method::GET, &path, None).await {
                    Ok(v) => v,
                    Err(e) => return problem(&e),
                }
            }
            Err(e) => return problem(&e),
        };
        let now = now_ms();
        let mut found: Vec<(ReportDuplicate, f32)> = v
            .get("items")
            .and_then(Value::as_array)
            .map(Vec::as_slice)
            .unwrap_or_default()
            .iter()
            .filter(|i| i.get("pull_request").is_none())
            .filter_map(|i| {
                let d = duplicate_of(i)?;
                let recent = d.state == "open"
                    || i.get("closed_at")
                        .and_then(Value::as_str)
                        .and_then(parse_github_time)
                        .is_some_and(|t| now - t <= RECENTLY_CLOSED_MS);
                let score = similarity(title, &d.title);
                recent.then_some((d, score))
            })
            .collect();
        if found.is_empty() {
            return ReportDuplicates::default();
        }
        // GitHub's best matches first, then the closest titles.
        found.truncate(RANK_CANDIDATES * 2);
        found.sort_by(|a, b| b.1.total_cmp(&a.1));
        found.truncate(RANK_CANDIDATES);
        if let Some(model) = model_id.filter(|m| !m.is_empty())
            && let Some(ranked) = self.rank(kind, title, body, &found, model).await
        {
            return ReportDuplicates {
                items: ranked,
                problem: None,
            };
        }
        ReportDuplicates {
            items: found
                .into_iter()
                .filter(|(_, s)| *s >= MIN_SIMILARITY)
                .map(|(d, _)| d)
                .take(MAX_DUPLICATES)
                .collect(),
            problem: None,
        }
    }

    /// The model's pick among `found` (`None` when it couldn't answer).
    async fn rank(
        &self,
        kind: ReportKind,
        title: &str,
        body: &str,
        found: &[(ReportDuplicate, f32)],
        model: &str,
    ) -> Option<Vec<ReportDuplicate>> {
        let list: String = found
            .iter()
            .map(|(d, _)| format!("#{} [{}] {}\n", d.number, d.state, d.title))
            .collect();
        let prompt = format!(
            "New {}:\nTitle: {title}\n{}\n\nExisting issues:\n{list}",
            kind.words().to_lowercase(),
            cut_chars(body.trim(), 2_000)
        );
        let schema = json!({
            "type": "object",
            "properties": {
                "matches": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "properties": {
                            "number": { "type": "integer" },
                            "why": { "type": "string" }
                        },
                        "required": ["number", "why"],
                        "additionalProperties": false
                    }
                }
            },
            "required": ["matches"],
            "additionalProperties": false
        });
        let (_, parsed) = self
            .ask_json(model, RANK_SYSTEM, &prompt, &schema)
            .await
            .inspect_err(|e| tracing::info!("ranking similar issues failed: {e}"))
            .ok()?;
        let matches = parsed?.get("matches")?.as_array()?.clone();
        let mut out = Vec::new();
        for m in matches {
            let n = m.get("number").and_then(Value::as_u64)?;
            if let Some((d, _)) = found.iter().find(|(d, _)| u64::from(d.number) == n)
                && !out.iter().any(|o: &ReportDuplicate| o.number == d.number)
            {
                let mut d = d.clone();
                d.similarity_note = m
                    .get("why")
                    .and_then(Value::as_str)
                    .map(|w| cut_chars(w.trim(), 140))
                    .filter(|w| !w.is_empty());
                out.push(d);
            }
            if out.len() >= MAX_DUPLICATES {
                break;
            }
        }
        Some(out)
    }

    // ---- GitHub ----

    /// The account reports go out as: `login` if given, else the first signed-in one.
    async fn account(&self, login: Option<&str>) -> Result<String> {
        if let Some(l) = login.map(str::trim).filter(|l| !l.is_empty()) {
            return Ok(l.to_owned());
        }
        self.first_account().await.ok_or_else(|| {
            GitHubError::SignIn(
                "A GitHub account is needed to send a report. Sign in to GitHub, or open the \
                 report on github.com instead."
                    .into(),
            )
        })
    }

    async fn first_account(&self) -> Option<String> {
        self.inner
            .github
            .accounts()
            .await
            .ok()
            .and_then(|a| a.into_iter().next())
            .map(|a| a.login)
    }

    /// Starts a sign-in from the report dialog: asks only for public repositories.
    pub async fn sign_in_start(&self) -> Result<GitHubDeviceCode> {
        self.inner.github.sign_in_start_scoped(REPORT_SCOPES).await
    }

    /// Creates the issue as `account` (`None`: the first signed-in account) and remembers it.
    pub async fn send(
        &self,
        draft: &ReportDraft,
        ctx: &ReportContext,
        account: Option<&str>,
    ) -> Result<SentReport> {
        let draft = Self::clean(draft);
        if draft.title.trim().is_empty() {
            return Err(invalid("Give the report a title."));
        }
        if draft.body.trim().is_empty() {
            return Err(invalid("Describe the problem or the wish first."));
        }
        let login = self.account(account).await?;
        let body = issue_body(&draft, &Self::clean_context(ctx));
        let v = self
            .inner
            .github
            .api(
                Some(&login),
                Method::POST,
                &format!("/repos/{}/issues", self.inner.repo),
                Some(json!({
                    "title": draft.title,
                    "body": body,
                    "labels": issue_labels(draft.kind),
                })),
            )
            .await
            .map_err(|e| self.plain(e))?;
        let number = v
            .get("number")
            .and_then(Value::as_u64)
            .and_then(|n| u32::try_from(n).ok())
            .ok_or_else(|| invalid("GitHub didn't say which issue it made."))?;
        let url = v
            .get("html_url")
            .and_then(Value::as_str)
            .map(str::to_owned)
            .unwrap_or_else(|| format!("https://github.com/{}/issues/{number}", self.inner.repo));
        let sent = SentReport {
            number,
            url,
            kind: draft.kind,
            title: draft.title.clone(),
            account: login,
            created_at: now_ms(),
        };
        if let Err(e) = self
            .inner
            .store
            .save_sent_report(&self.inner.repo, &sent)
            .await
        {
            tracing::warn!("couldn't remember the sent report: {e}");
        }
        tracing::info!(number, kind = draft.kind.as_str(), "report sent");
        Ok(sent)
    }

    /// Adds the account's 👍 to an existing issue.
    pub async fn upvote(&self, number: u32, account: Option<&str>) -> Result<()> {
        let login = self.account(account).await?;
        self.inner
            .github
            .api(
                Some(&login),
                Method::POST,
                &format!("/repos/{}/issues/{number}/reactions", self.inner.repo),
                Some(json!({ "content": "+1" })),
            )
            .await
            .map_err(|e| self.plain(e))?;
        Ok(())
    }

    /// Adds the user's text to an existing issue instead of making a new one.
    pub async fn comment(&self, number: u32, text: &str, account: Option<&str>) -> Result<String> {
        let text = cut_chars(scrub(text).trim(), MAX_BODY_CHARS);
        if text.is_empty() {
            return Err(invalid("Write the comment first."));
        }
        let login = self.account(account).await?;
        let v = self
            .inner
            .github
            .api(
                Some(&login),
                Method::POST,
                &format!("/repos/{}/issues/{number}/comments", self.inner.repo),
                Some(json!({
                    "body": format!("{text}\n\n---\nsent from Oxide v{}", oxide_core::version())
                })),
            )
            .await
            .map_err(|e| self.plain(e))?;
        Ok(v.get("html_url")
            .and_then(Value::as_str)
            .map(str::to_owned)
            .unwrap_or_else(|| format!("https://github.com/{}/issues/{number}", self.inner.repo)))
    }

    /// The reports sent from this Oxide, newest first.
    pub async fn sent(&self) -> Result<Vec<SentReport>> {
        Ok(self.inner.store.sent_reports(&self.inner.repo).await?)
    }

    /// How a report is doing on GitHub (signed in when possible, else anonymous).
    pub async fn status(&self, number: u32) -> Result<ReportStatus> {
        let path = format!("/repos/{}/issues/{number}", self.inner.repo);
        let account = self.first_account().await;
        let v = match self
            .inner
            .github
            .api(account.as_deref(), Method::GET, &path, None)
            .await
        {
            Err(GitHubError::SignIn(_)) => {
                self.inner.github.api(None, Method::GET, &path, None).await
            }
            r => r,
        }
        .map_err(|e| self.plain(e))?;
        Ok(ReportStatus {
            number,
            state: v
                .get("state")
                .and_then(Value::as_str)
                .unwrap_or("open")
                .to_owned(),
            comments: v
                .get("comments")
                .and_then(Value::as_u64)
                .and_then(|n| u32::try_from(n).ok())
                .unwrap_or(0),
            updated_at: v
                .get("updated_at")
                .and_then(Value::as_str)
                .and_then(parse_github_time),
        })
    }

    /// GitHub's errors for reports, in plain words.
    fn plain(&self, e: GitHubError) -> GitHubError {
        let repo = &self.inner.repo;
        match e {
            GitHubError::Http { status: 410, .. } => invalid(format!(
                "Issues are turned off on {repo}, so reports can't be sent there."
            )),
            GitHubError::Http { status: 404, .. } => invalid(format!(
                "GitHub can't find {repo} (or the issue). Check that the repository is public."
            )),
            GitHubError::Http {
                status: 422,
                message,
                ..
            } => invalid(format!("GitHub didn't accept the report: {message}")),
            GitHubError::Http {
                status: 403,
                message,
                ..
            } if !message.contains("limit") => invalid(format!(
                "{message} If you signed in with a token, it needs permission to create \
                     issues (the public_repo scope, or Issues: write)."
            )),
            other => other,
        }
    }

    // ---- the chat tool's card ----

    /// The approval card for a `report_issue` call: the issue as it will be sent, the account
    /// and similar issues. `model_id` ranks the similar issues (the chat's model).
    pub async fn card(
        &self,
        input: &Value,
        chat_id: &str,
        model_id: Option<&str>,
    ) -> std::result::Result<ReportCard, String> {
        let draft = draft_from_input(input)?;
        let ctx = self.context(Some(chat_id)).await;
        let draft = Self::clean(&draft);
        let duplicates = self
            .duplicates(draft.kind, &draft.title, &draft.body, model_id)
            .await;
        Ok(ReportCard {
            body: issue_body(&draft, &ctx),
            repo: self.inner.repo.clone(),
            account: self.first_account().await,
            draft,
            context: ctx,
            duplicates,
        })
    }

    /// Remembers what the user did on a card instead of sending (told to the model).
    pub fn set_card_outcome(&self, tool_use_id: &str, outcome: ReportCardOutcome) {
        lock(&self.inner.cards)
            .entry(tool_use_id.to_owned())
            .or_default()
            .outcome = Some(outcome);
    }

    /// The attachments ticked on a card.
    pub fn set_card_options(&self, tool_use_id: &str, include_system: bool, include_logs: bool) {
        lock(&self.inner.cards)
            .entry(tool_use_id.to_owned())
            .or_default()
            .include = Some((include_system, include_logs));
    }

    /// What happened on a card (forgotten afterwards).
    pub fn take_card(&self, tool_use_id: &str) -> CardState {
        lock(&self.inner.cards)
            .remove(tool_use_id)
            .unwrap_or_default()
    }

    /// Sends the card's report once the user allowed it: the model's result.
    pub async fn send_card(
        &self,
        tool_use_id: &str,
        card: &ReportCard,
    ) -> crate::tools::ToolOutput {
        let state = self.take_card(tool_use_id);
        let mut draft = card.draft.clone();
        if let Some((sys, logs)) = state.include {
            draft.include_system = sys;
            draft.include_logs = logs;
        }
        match self.send(&draft, &card.context, None).await {
            Ok(sent) => crate::tools::ToolOutput {
                content: vec![oxide_core::ContentBlock::text(format!(
                    "Filed {} #{} on {}: {} (as @{}). Give the user the link.",
                    draft.kind.words().to_lowercase(),
                    sent.number,
                    self.inner.repo,
                    sent.url,
                    sent.account
                ))],
                is_error: false,
                duration_ms: 0,
            },
            Err(e) => crate::tools::ToolOutput::error(format!("The report wasn't sent: {e}")),
        }
    }
}

/// The search's error as a problem to show (the dialog can still send).
fn problem(e: &GitHubError) -> ReportDuplicates {
    ReportDuplicates {
        items: Vec::new(),
        problem: Some(format!("Similar issues couldn't be looked up: {e}")),
    }
}

/// A search result as a possible duplicate.
fn duplicate_of(i: &Value) -> Option<ReportDuplicate> {
    let n = |k: &str| {
        i.get(k)
            .and_then(Value::as_u64)
            .and_then(|n| u32::try_from(n).ok())
    };
    Some(ReportDuplicate {
        number: n("number")?,
        title: i.get("title")?.as_str()?.to_owned(),
        url: i.get("html_url")?.as_str()?.to_owned(),
        state: i
            .get("state")
            .and_then(Value::as_str)
            .unwrap_or("open")
            .to_owned(),
        comments: n("comments").unwrap_or(0),
        thumbs_up: i
            .get("reactions")
            .and_then(|r| r.get("+1"))
            .and_then(Value::as_u64)
            .and_then(|n| u32::try_from(n).ok())
            .unwrap_or(0),
        similarity_note: None,
    })
}

/// A plain-text answer as title and body.
fn plain_write_up(answer: &str) -> (String, String) {
    let text = answer.trim();
    let mut lines = text.lines();
    let first = lines
        .by_ref()
        .map(str::trim)
        .find(|l| !l.is_empty())
        .unwrap_or("");
    let title = first.trim_start_matches('#').trim();
    let title = title
        .strip_prefix("Title:")
        .or_else(|| title.strip_prefix("title:"))
        .unwrap_or(title)
        .trim()
        .trim_matches(|c| matches!(c, '"' | '*' | '`'))
        .trim();
    let body: String = lines.collect::<Vec<_>>().join("\n");
    (issue_title(title), body.trim().to_owned())
}

/// A `report_issue` call's arguments as a draft.
pub fn draft_from_input(input: &Value) -> std::result::Result<ReportDraft, String> {
    let s = |k: &str| input.get(k).and_then(Value::as_str).unwrap_or("").trim();
    let kind = ReportKind::parse(s("kind"))
        .ok_or_else(|| "report_issue needs \"kind\": \"bug\" or \"feature\".".to_owned())?;
    let title = s("title");
    let body = s("body");
    if title.is_empty() || body.is_empty() {
        return Err(
            "report_issue needs a \"title\" and a \"body\". Write them from what the user said."
                .into(),
        );
    }
    let flag = |k: &str| input.get(k).and_then(Value::as_bool).unwrap_or(true);
    Ok(ReportDraft {
        kind,
        title: title.to_owned(),
        body: body.to_owned(),
        include_system: flag("include_system"),
        include_logs: flag("include_logs"),
    })
}

/// The `report_issue` tool as offered to models.
pub fn report_entry(repo: &str) -> ToolEntry {
    ToolEntry {
        api_name: REPORT_ISSUE.into(),
        kind: ToolKind::Builtin(Builtin::ReportIssue),
        title: Some("Report a bug or request a feature".into()),
        description: format!(
            "Files a bug report or a feature request about Oxide itself (this app) as a public \
             GitHub issue on {repo}. Use it only when the user asks to report something (\"report \
             this as a bug\", \"suggest this as a feature\"), never on your own. Write the title \
             and body from the conversation and the user's words, in Markdown: for a bug what \
             happened, steps to reproduce, expected and actual (quote the exact error message if \
             there was one); for a feature the problem, the wished-for behaviour and why. Don't \
             invent details; write \"Not given.\" where something is unknown. Never put private \
             information, file contents, keys or the user's name in it. Oxide attaches its \
             version, system info and recent log lines (include_system, include_logs; the user \
             can untick them). The user sees the whole issue and similar existing issues and \
             decides whether it's sent; you get the issue's link, or what they did instead."
        ),
        schema: json!({
            "type": "object",
            "properties": {
                "kind": { "type": "string", "enum": ["bug", "feature"] },
                "title": { "type": "string", "description": "A short, specific title." },
                "body": { "type": "string", "description": "The report in Markdown." },
                "include_system": {
                    "type": "boolean",
                    "description": "Attach Oxide's version and system info (default true)."
                },
                "include_logs": {
                    "type": "boolean",
                    "description": "Attach recent lines of Oxide's log (default true)."
                }
            },
            "required": ["kind", "title", "body"]
        }),
        read_only: false,
        destructive: false,
    }
}

/// The provider kind's name as shown in reports.
fn provider_kind_name(kind: ProviderKind) -> &'static str {
    match kind {
        ProviderKind::Anthropic => "anthropic",
        ProviderKind::OpenAi => "openai",
        ProviderKind::LmStudio => "lmstudio",
        ProviderKind::Strata => "strata",
    }
}

/// The end of a log file (at most 64 KB read).
fn read_tail(path: &std::path::Path) -> String {
    use std::io::{Read, Seek, SeekFrom};
    let Ok(mut f) = std::fs::File::open(path) else {
        return String::new();
    };
    let len = f.metadata().map(|m| m.len()).unwrap_or(0);
    let start = len.saturating_sub(64 * 1024);
    if f.seek(SeekFrom::Start(start)).is_err() {
        return String::new();
    }
    let mut bytes = Vec::new();
    if f.read_to_end(&mut bytes).is_err() {
        return String::new();
    }
    let text = String::from_utf8_lossy(&bytes).into_owned();
    if start > 0 {
        // The first line is probably cut.
        text.split_once('\n')
            .map(|(_, r)| r.to_owned())
            .unwrap_or_default()
    } else {
        text
    }
}

/// The operating system and its version, worked out once.
pub async fn os_description() -> String {
    static OS: OnceLock<String> = OnceLock::new();
    if let Some(s) = OS.get() {
        return s.clone();
    }
    let s = tokio::task::spawn_blocking(detect_os)
        .await
        .unwrap_or_else(|_| std::env::consts::OS.to_owned());
    OS.get_or_init(|| s).clone()
}

fn detect_os() -> String {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        // CREATE_NO_WINDOW: no console window flashes up.
        let out = std::process::Command::new("cmd")
            .args(["/C", "ver"])
            .creation_flags(0x0800_0000)
            .output();
        if let Ok(o) = out {
            let text = String::from_utf8_lossy(&o.stdout);
            if let Some(v) = windows_version(&text) {
                return v;
            }
        }
        "Windows".to_owned()
    }
    #[cfg(target_os = "macos")]
    {
        let v = std::process::Command::new("sw_vers")
            .arg("-productVersion")
            .output()
            .ok()
            .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_owned())
            .filter(|v| !v.is_empty());
        match v {
            Some(v) => format!("macOS {v}"),
            None => "macOS".to_owned(),
        }
    }
    #[cfg(not(any(windows, target_os = "macos")))]
    {
        let pretty = std::fs::read_to_string("/etc/os-release")
            .ok()
            .and_then(|t| {
                t.lines().find_map(|l| {
                    l.strip_prefix("PRETTY_NAME=")
                        .map(|v| v.trim_matches('"').to_owned())
                })
            })
            .filter(|v| !v.is_empty());
        match pretty {
            Some(p) => format!("{} ({p})", capitalize(std::env::consts::OS)),
            None => capitalize(std::env::consts::OS),
        }
    }
}

#[cfg(not(any(windows, target_os = "macos")))]
fn capitalize(s: &str) -> String {
    let mut c = s.chars();
    match c.next() {
        Some(f) => f.to_uppercase().chain(c).collect(),
        None => String::new(),
    }
}

/// "Windows 11 (10.0.26100.2314)" from `ver`'s "Microsoft Windows [Version 10.0.26100.2314]".
pub fn windows_version(ver: &str) -> Option<String> {
    let start = ver.find("Version ")? + "Version ".len();
    let v: String = ver[start..]
        .chars()
        .take_while(|c| c.is_ascii_digit() || *c == '.')
        .collect();
    let build: u32 = v.split('.').nth(2)?.parse().ok()?;
    let name = if v.starts_with("10.") && build >= 22_000 {
        "Windows 11"
    } else if v.starts_with("10.") {
        "Windows 10"
    } else {
        "Windows"
    };
    Some(format!("{name} ({v})"))
}

#[cfg(test)]
#[path = "reports_tests.rs"]
pub(crate) mod tests;
