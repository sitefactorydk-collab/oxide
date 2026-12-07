//! Bug reports and feature requests (Phase 31): what is attached, the AI write-up, similar
//! issues, sending as a GitHub issue, 👍 and comments on existing ones, My reports, and the
//! `report_issue` card's answers. Only the main window calls these.

use oxide_core::{
    GitHubDeviceCode, ReportCardOutcome, ReportContext, ReportDraft, ReportDuplicates, ReportKind,
    ReportStatus, ReportWriteUp, SentReport,
};
use serde::Serialize;
use specta::Type;
use tauri::{AppHandle, State};
use tauri_plugin_opener::OpenerExt;

use crate::error::{CmdResult, CommandError};
use crate::state::AppState;

/// Where reports go and who sends them.
#[derive(Debug, Clone, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct ReportTarget {
    /// `owner/repo`.
    pub repo: String,
    /// The signed-in GitHub accounts, first = the default.
    pub accounts: Vec<String>,
}

/// What can be attached: version and system info (with the chat's provider and model when
/// `chat_id` is given) and the recent log lines, cleaned.
#[tauri::command]
#[specta::specta]
pub async fn report_context(
    state: State<'_, AppState>,
    chat_id: Option<String>,
) -> CmdResult<ReportContext> {
    Ok(state.reports.context(chat_id.as_deref()).await)
}

/// The repository and the accounts that can send.
#[tauri::command]
#[specta::specta]
pub async fn report_target(state: State<'_, AppState>) -> CmdResult<ReportTarget> {
    let accounts = state
        .github
        .accounts()
        .await?
        .into_iter()
        .map(|a| a.login)
        .collect();
    Ok(ReportTarget {
        repo: state.reports.repo().to_owned(),
        accounts,
    })
}

/// The issue's text exactly as it would be sent.
#[tauri::command]
#[specta::specta]
pub fn report_preview(
    state: State<'_, AppState>,
    draft: ReportDraft,
    context: ReportContext,
) -> String {
    state.reports.preview(&draft, &context)
}

/// Writes a rough description up as a title and body with the user's model.
#[tauri::command]
#[specta::specta]
pub async fn report_draft(
    state: State<'_, AppState>,
    kind: ReportKind,
    description: String,
    model: String,
) -> CmdResult<ReportWriteUp> {
    Ok(state.reports.write_up(kind, &description, &model).await?)
}

/// Similar issues on the repository (at most three). `model` ranks them when given.
#[tauri::command]
#[specta::specta]
pub async fn report_duplicates(
    state: State<'_, AppState>,
    kind: ReportKind,
    title: String,
    body: String,
    model: Option<String>,
) -> CmdResult<ReportDuplicates> {
    Ok(state
        .reports
        .duplicates(kind, &title, &body, model.as_deref())
        .await)
}

/// Creates the issue as `account` (the first signed-in one when `None`).
#[tauri::command]
#[specta::specta]
pub async fn report_send(
    state: State<'_, AppState>,
    draft: ReportDraft,
    context: ReportContext,
    account: Option<String>,
) -> CmdResult<SentReport> {
    Ok(state
        .reports
        .send(&draft, &context, account.as_deref())
        .await?)
}

/// Adds a 👍 to an existing issue.
#[tauri::command]
#[specta::specta]
pub async fn report_upvote(
    state: State<'_, AppState>,
    number: u32,
    account: Option<String>,
) -> CmdResult<()> {
    Ok(state.reports.upvote(number, account.as_deref()).await?)
}

/// Comments on an existing issue instead of making a new one; returns the comment's link.
#[tauri::command]
#[specta::specta]
pub async fn report_comment(
    state: State<'_, AppState>,
    number: u32,
    text: String,
    account: Option<String>,
) -> CmdResult<String> {
    Ok(state
        .reports
        .comment(number, &text, account.as_deref())
        .await?)
}

/// The reports sent from this Oxide, newest first.
#[tauri::command]
#[specta::specta]
pub async fn report_list(state: State<'_, AppState>) -> CmdResult<Vec<SentReport>> {
    Ok(state.reports.sent().await?)
}

/// How a sent report is doing on GitHub.
#[tauri::command]
#[specta::specta]
pub async fn report_status(state: State<'_, AppState>, number: u32) -> CmdResult<ReportStatus> {
    Ok(state.reports.status(number).await?)
}

/// Opens a pre-filled new-issue page on github.com (for people not signed in). Returns the
/// address it opened.
#[tauri::command]
#[specta::specta]
pub fn report_open_url(
    app: AppHandle,
    state: State<'_, AppState>,
    draft: ReportDraft,
    context: ReportContext,
) -> CmdResult<String> {
    let url = state.reports.browser_url(&draft, &context);
    app.opener().open_url(&url, None::<&str>).map_err(|e| {
        tracing::warn!("couldn't open the new-issue page: {e}");
        CommandError::Internal("The browser couldn't be opened.".into())
    })?;
    Ok(url)
}

/// Starts a GitHub sign-in from the report dialog (public repositories only); poll it with
/// `github_sign_in_poll`.
#[tauri::command]
#[specta::specta]
pub async fn report_sign_in_start(state: State<'_, AppState>) -> CmdResult<GitHubDeviceCode> {
    Ok(state.reports.sign_in_start().await?)
}

/// What the user did on a `report_issue` card instead of sending it there (told to the model
/// when the card is answered with Don't send).
#[tauri::command]
#[specta::specta]
pub fn report_card_outcome(
    state: State<'_, AppState>,
    tool_use_id: String,
    outcome: ReportCardOutcome,
) {
    state.reports.set_card_outcome(&tool_use_id, outcome);
}

/// The attachments ticked on a `report_issue` card (used when it's sent).
#[tauri::command]
#[specta::specta]
pub fn report_card_options(
    state: State<'_, AppState>,
    tool_use_id: String,
    include_system: bool,
    include_logs: bool,
) {
    state
        .reports
        .set_card_options(&tool_use_id, include_system, include_logs);
}
