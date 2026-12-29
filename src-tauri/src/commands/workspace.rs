//! Agentic work in a chat (Phase 11): granted folders and the task list; folders linked to
//! a project, which every chat in it gets (Phase 33).

use oxide_agent::tools::files::resolve_grant;
use oxide_core::{ChatFolder, ChatWorkspace, TaskList};
use tauri::{AppHandle, State};
use tauri_plugin_opener::OpenerExt;

use crate::error::{CmdResult, CommandError};
use crate::state::AppState;

/// Checks a folder the user picked and returns its resolved path (also before the chat
/// exists, for the new-chat composer). A folder that wasn't picked or dropped in this
/// session is confirmed in a native dialog first (`crate::chosen`).
#[tauri::command]
#[specta::specta]
pub async fn resolve_folder(app: AppHandle, path: String) -> CmdResult<String> {
    resolve_for(&app, path, "give a chat's models access to this folder").await
}

/// Resolves a folder and confirms it (when it wasn't picked or dropped) for `purpose`.
async fn resolve_for(app: &AppHandle, path: String, purpose: &str) -> CmdResult<String> {
    let resolved = tokio::task::spawn_blocking(move || resolve_grant(&path))
        .await
        .map_err(|e| CommandError::Internal(e.to_string()))?
        .map_err(CommandError::Invalid)?;
    crate::chosen::ensure_chosen(app, std::path::Path::new(&resolved), purpose).await?;
    Ok(resolved)
}

/// A chat's folders and whether it may delete for good.
#[tauri::command]
#[specta::specta]
pub async fn chat_workspace(
    state: State<'_, AppState>,
    conversation_id: String,
) -> CmdResult<ChatWorkspace> {
    Ok(state.store.chat_workspace(&conversation_id).await?)
}

/// Grants a folder to a chat. Its file tools reach only paths inside granted folders.
#[tauri::command]
#[specta::specta]
pub async fn add_chat_folder(
    app: AppHandle,
    state: State<'_, AppState>,
    conversation_id: String,
    path: String,
) -> CmdResult<ChatWorkspace> {
    let resolved = resolve_folder(app, path).await?;
    Ok(state
        .store
        .add_chat_folder(&conversation_id, &resolved)
        .await?)
}

/// Removes a folder from a chat.
#[tauri::command]
#[specta::specta]
pub async fn remove_chat_folder(
    state: State<'_, AppState>,
    conversation_id: String,
    path: String,
) -> CmdResult<ChatWorkspace> {
    Ok(state
        .store
        .remove_chat_folder(&conversation_id, &path)
        .await?)
}

/// Lets `delete_file` delete for good in a chat (off: it moves things into `_to_delete`).
#[tauri::command]
#[specta::specta]
pub async fn set_chat_allow_delete(
    state: State<'_, AppState>,
    conversation_id: String,
    allow: bool,
) -> CmdResult<ChatWorkspace> {
    Ok(state
        .store
        .set_chat_allow_delete(&conversation_id, allow)
        .await?)
}

/// The chat's task list (empty when the model never made one).
#[tauri::command]
#[specta::specta]
pub async fn chat_task_list(
    state: State<'_, AppState>,
    conversation_id: String,
) -> CmdResult<TaskList> {
    Ok(state.store.task_list(&conversation_id).await?)
}

/// Opens one of a chat's folders in the file manager.
#[tauri::command]
#[specta::specta]
pub async fn open_chat_folder(
    app: AppHandle,
    state: State<'_, AppState>,
    conversation_id: String,
    path: String,
) -> CmdResult<()> {
    let ws = state.store.chat_workspace(&conversation_id).await?;
    if !ws.folders.iter().any(|f| f.path == path) {
        return Err(CommandError::NotFound("folder not found".into()));
    }
    app.opener().open_path(path, None::<&str>).map_err(|e| {
        tracing::warn!("couldn't open a folder: {e}");
        CommandError::Internal("The folder couldn't be opened.".into())
    })
}

/// The folders linked to a project (every chat in it can use them).
#[tauri::command]
#[specta::specta]
pub async fn project_folders(
    state: State<'_, AppState>,
    project_id: String,
) -> CmdResult<Vec<ChatFolder>> {
    Ok(state.store.project_folders(&project_id).await?)
}

/// Links a folder to a project: every chat in the project, old and new, can use it.
#[tauri::command]
#[specta::specta]
pub async fn add_project_folder(
    app: AppHandle,
    state: State<'_, AppState>,
    project_id: String,
    path: String,
) -> CmdResult<Vec<ChatFolder>> {
    let resolved = resolve_for(
        &app,
        path,
        "give the chats in a project access to this folder",
    )
    .await?;
    Ok(state
        .store
        .add_project_folder(&project_id, &resolved)
        .await?)
}

/// Unlinks a folder from a project (and so from every chat in it).
#[tauri::command]
#[specta::specta]
pub async fn remove_project_folder(
    state: State<'_, AppState>,
    project_id: String,
    path: String,
) -> CmdResult<Vec<ChatFolder>> {
    // Its repository stays on GitHub.
    let id = oxide_core::github_id_of_folder(&project_id, &path);
    state.github.unlink(&id).await?;
    Ok(state
        .store
        .remove_project_folder(&project_id, &path)
        .await?)
}

/// Opens one of a project's folders in the file manager.
#[tauri::command]
#[specta::specta]
pub async fn open_project_folder(
    app: AppHandle,
    state: State<'_, AppState>,
    project_id: String,
    path: String,
) -> CmdResult<()> {
    let folders = state.store.project_folders(&project_id).await?;
    if !folders.iter().any(|f| f.path == path) {
        return Err(CommandError::NotFound("folder not found".into()));
    }
    app.opener().open_path(path, None::<&str>).map_err(|e| {
        tracing::warn!("couldn't open a folder: {e}");
        CommandError::Internal("The folder couldn't be opened.".into())
    })
}
