//! The tool loop: approvals, what a chat used, web search settings.

use oxide_core::{
    ApprovalDecision, Capability, CapabilityLevel, CapabilityRow, GrantLevel, GrantState,
    SearchKeyKind, ToolApprovalRequest, ToolChecks, ToolGrant, ToolGrantInfo, ToolUsage,
    WebSearchKeys, WebSearchSettings, WebSearchTest,
};
use oxide_store::GrantScope;
use tauri::State;

use crate::error::{CmdResult, CommandError};
use crate::state::AppState;

/// Answers a tool call that waits for approval. Returns whether it was still waiting.
#[tauri::command]
#[specta::specta]
pub async fn answer_tool_approval(
    state: State<'_, AppState>,
    conversation_id: String,
    tool_use_id: String,
    decision: ApprovalDecision,
) -> CmdResult<bool> {
    Ok(state
        .chat
        .answer_approval(&conversation_id, &tool_use_id, decision))
}

/// Tool calls waiting for approval in every chat (after a window reload).
#[tauri::command]
#[specta::specta]
pub async fn pending_tool_approvals(
    state: State<'_, AppState>,
) -> CmdResult<Vec<ToolApprovalRequest>> {
    Ok(state.chat.pending_approvals())
}

/// Every tool call a chat made, oldest first ("Used in this chat").
#[tauri::command]
#[specta::specta]
pub async fn tool_usage(
    state: State<'_, AppState>,
    conversation_id: String,
) -> CmdResult<Vec<ToolUsage>> {
    Ok(state.store.tool_usage(&conversation_id).await?)
}

/// Tools allowed for the rest of a chat (`server/tool`, `builtin/<name>`).
#[tauri::command]
#[specta::specta]
pub async fn chat_tool_grants(
    state: State<'_, AppState>,
    conversation_id: String,
) -> CmdResult<Vec<String>> {
    Ok(state.store.chat_tool_grants(&conversation_id).await?)
}

/// Withdraws "Allow always" for one tool, or every tool of the chat when `tool_key` is null.
#[tauri::command]
#[specta::specta]
pub async fn revoke_chat_tool_grant(
    state: State<'_, AppState>,
    conversation_id: String,
    tool_key: Option<String>,
) -> CmdResult<Vec<String>> {
    state
        .store
        .revoke_chat_tools(&conversation_id, tool_key.as_deref())
        .await?;
    Ok(state.store.chat_tool_grants(&conversation_id).await?)
}

/// Tool Checks (Phase 35): every tool the chat used, grouped by connector, with how each is
/// handled now and what is allowed on which level.
#[tauri::command]
#[specta::specta]
pub async fn tool_checks(
    state: State<'_, AppState>,
    conversation_id: String,
) -> CmdResult<ToolChecks> {
    Ok(state.chat.tool_checks(&conversation_id).await?)
}

/// One tool's states for this chat, its project and everywhere, its connector's, what applies
/// now, and why no grant can change it (if so).
#[tauri::command]
#[specta::specta]
pub async fn tool_grant_state(
    state: State<'_, AppState>,
    conversation_id: String,
    tool_key: String,
) -> CmdResult<ToolGrantInfo> {
    Ok(state
        .chat
        .tool_grant_state(&conversation_id, &tool_key)
        .await?)
}

/// Sets a tool (`server/tool`, `builtin/<name>`) or connector (`server/*`) to Allowed or Ask on
/// one level, or clears it (`toolState` null). `Chat` needs `conversationId`; `Project` takes
/// `projectId`, or the chat's project. Applies from the next tool call.
#[tauri::command]
#[specta::specta]
pub async fn set_tool_grant(
    state: State<'_, AppState>,
    unit: String,
    level: GrantLevel,
    tool_state: Option<GrantState>,
    conversation_id: Option<String>,
    project_id: Option<String>,
) -> CmdResult<()> {
    let project = match (level, project_id, conversation_id.as_deref()) {
        (GrantLevel::Project, Some(p), _) => Some(p),
        (GrantLevel::Project, None, Some(c)) => state.store.get_conversation(c).await?.project_id,
        _ => None,
    };
    let scope = match level {
        GrantLevel::Chat => GrantScope::Chat(
            conversation_id
                .as_deref()
                .ok_or_else(|| CommandError::Invalid("which chat?".into()))?,
        ),
        GrantLevel::Project => GrantScope::Project(
            project
                .as_deref()
                .ok_or_else(|| CommandError::Invalid("this chat isn't in a project".into()))?,
        ),
    };
    Ok(state.chat.set_tool_grant(scope, &unit, tool_state).await?)
}

/// What a chat may use (Phase 49), with where each level comes from; a project's with only
/// `projectId`; the defaults for new chats with neither.
#[tauri::command]
#[specta::specta]
pub async fn capabilities(
    state: State<'_, AppState>,
    conversation_id: Option<String>,
    project_id: Option<String>,
) -> CmdResult<Vec<CapabilityRow>> {
    Ok(state
        .chat
        .capabilities(conversation_id.as_deref(), project_id.as_deref())
        .await?)
}

/// Sets a capability's level (`level` null clears it) for a chat, a project, or (neither) the
/// defaults for new chats. A running reply follows it from its next step.
#[tauri::command]
#[specta::specta]
pub async fn set_capability(
    state: State<'_, AppState>,
    capability: Capability,
    level: Option<CapabilityLevel>,
    conversation_id: Option<String>,
    project_id: Option<String>,
) -> CmdResult<()> {
    Ok(state
        .chat
        .set_capability(
            capability,
            level,
            conversation_id.as_deref(),
            project_id.as_deref(),
        )
        .await?)
}

/// The grants saved on one level: a chat's or a project's (`id`).
#[tauri::command]
#[specta::specta]
pub async fn list_tool_grants(
    state: State<'_, AppState>,
    level: GrantLevel,
    id: Option<String>,
) -> CmdResult<Vec<ToolGrant>> {
    let need = || CommandError::Invalid("which chat or project?".into());
    let scope = match level {
        GrantLevel::Chat => GrantScope::Chat(id.as_deref().ok_or_else(need)?),
        GrantLevel::Project => GrantScope::Project(id.as_deref().ok_or_else(need)?),
    };
    Ok(state.store.tool_grants(scope).await?)
}

/// The window's time zone, for the date and time models are told.
#[tauri::command]
#[specta::specta]
pub async fn set_client_clock(
    state: State<'_, AppState>,
    utc_offset_minutes: i32,
    time_zone: Option<String>,
) -> CmdResult<()> {
    state.chat.set_client_clock(utc_offset_minutes, time_zone);
    Ok(())
}

/// Masked hints of the stored web search keys.
#[tauri::command]
#[specta::specta]
pub async fn web_search_keys(state: State<'_, AppState>) -> CmdResult<WebSearchKeys> {
    Ok(state.chat.tools().web.keys().await)
}

/// Stores (or with `null`, removes) a web search API key in the keychain.
#[tauri::command]
#[specta::specta]
pub async fn set_web_search_key(
    state: State<'_, AppState>,
    service: SearchKeyKind,
    key: Option<String>,
) -> CmdResult<WebSearchKeys> {
    let web = &state.chat.tools().web;
    web.set_key(service, key)
        .await
        .map_err(crate::error::CommandError::Keychain)?;
    Ok(web.keys().await)
}

/// Runs a test search with `settings` (not saved) and an optional typed key.
#[tauri::command]
#[specta::specta]
pub async fn test_web_search(
    state: State<'_, AppState>,
    settings: WebSearchSettings,
    key: Option<String>,
) -> CmdResult<WebSearchTest> {
    let web = &state.chat.tools().web;
    Ok(
        match web.search(&settings, "Oxide desktop app", 3, key).await {
            Ok(hits) => WebSearchTest {
                ok: true,
                message: format!(
                    "{} result{} for a test search.",
                    hits.len(),
                    if hits.len() == 1 { "" } else { "s" }
                ),
                sample: hits.into_iter().map(|h| h.title).collect(),
            },
            Err(e) => WebSearchTest {
                ok: false,
                message: e,
                sample: Vec::new(),
            },
        },
    )
}
