//! Projects and their knowledge files.

use std::path::Path;

use oxide_agent::AgentError;
use oxide_agent::knowledge::read_knowledge_file;
use oxide_agent::knowledge_folder::{read_folder_file, scan_folder, sort_paths};
use oxide_core::project::knowledge_mode;
use oxide_core::{
    AttachmentSource, FolderScan, KnowledgeFile, KnowledgeKind, KnowledgeText, NewProject, PinRef,
    Project, ProjectKnowledge, ProjectPatch, ProjectTemplate, SaveTemplate, SortedPaths,
    StoredKnowledge, TemplateChanges,
};
use oxide_store::NewKnowledgeFile;
use tauri::{AppHandle, State};

use crate::error::{CmdResult, CommandError};
use crate::state::AppState;

const FOLDER_PURPOSE: &str = "copy the text of this folder's files into a project";

#[tauri::command]
#[specta::specta]
pub async fn list_projects(state: State<'_, AppState>) -> CmdResult<Vec<Project>> {
    Ok(state.store.list_projects().await?)
}

#[tauri::command]
#[specta::specta]
pub async fn get_project(state: State<'_, AppState>, id: String) -> CmdResult<Project> {
    Ok(state.store.get_project(&id).await?)
}

#[tauri::command]
#[specta::specta]
pub async fn create_project(state: State<'_, AppState>, input: NewProject) -> CmdResult<Project> {
    Ok(state.store.create_project(input).await?)
}

/// Renames, edits the description or instructions, or archives / unarchives a project.
#[tauri::command]
#[specta::specta]
pub async fn update_project(
    state: State<'_, AppState>,
    id: String,
    patch: ProjectPatch,
) -> CmdResult<Project> {
    Ok(state.store.update_project(&id, patch).await?)
}

/// Pins a project at the end of the sidebar's Pinned section, or unpins it.
#[tauri::command]
#[specta::specta]
pub async fn set_project_pinned(
    state: State<'_, AppState>,
    id: String,
    pinned: bool,
) -> CmdResult<Project> {
    Ok(state.store.set_project_pinned(&id, pinned).await?)
}

/// Saves a new order for the Pinned section (pinned projects and chats, top to bottom).
#[tauri::command]
#[specta::specta]
pub async fn reorder_pins(state: State<'_, AppState>, order: Vec<PinRef>) -> CmdResult<()> {
    Ok(state.store.reorder_pins(&order).await?)
}

/// Deletes a project and its knowledge; its chats stay, outside any project, and its games
/// leave the shelf (their files stay).
#[tauri::command]
#[specta::specta]
pub async fn delete_project(state: State<'_, AppState>, id: String) -> CmdResult<()> {
    state.github.forget_project(&id).await?;
    Ok(state.games.delete_project(&id).await?)
}

/// The project templates, by name. What a template holds is edited with the commands for
/// projects, and it is deleted like one.
#[tauri::command]
#[specta::specta]
pub async fn list_templates(state: State<'_, AppState>) -> CmdResult<Vec<ProjectTemplate>> {
    Ok(state.store.list_templates().await?)
}

/// Makes a template of a project, or updates one with what was chosen.
#[tauri::command]
#[specta::specta]
pub async fn save_template(state: State<'_, AppState>, input: SaveTemplate) -> CmdResult<Project> {
    Ok(state.store.save_template(input).await?)
}

/// How a project differs from a template, before the template is updated from it.
#[tauri::command]
#[specta::specta]
pub async fn template_changes(
    state: State<'_, AppState>,
    project_id: String,
    template_id: String,
) -> CmdResult<TemplateChanges> {
    Ok(state
        .store
        .template_changes(&project_id, &template_id)
        .await?)
}

/// A new project with a copy of what a template holds.
#[tauri::command]
#[specta::specta]
pub async fn create_project_from(
    state: State<'_, AppState>,
    template_id: String,
    input: NewProject,
) -> CmdResult<Project> {
    Ok(state.store.create_project_from(&template_id, input).await?)
}

#[tauri::command]
#[specta::specta]
pub async fn duplicate_template(state: State<'_, AppState>, id: String) -> CmdResult<Project> {
    Ok(state.store.duplicate_template(&id).await?)
}

/// A project's knowledge files (without their text), their size and how chats use them.
#[tauri::command]
#[specta::specta]
pub async fn project_knowledge(
    state: State<'_, AppState>,
    project_id: String,
) -> CmdResult<ProjectKnowledge> {
    let files = state.store.knowledge_files(&project_id).await?;
    let settings = state.store.app_settings().await?;
    let total_tokens = files.iter().map(|f| f.tokens).fold(0, u32::saturating_add);
    let budget_tokens = settings.projects.knowledge_budget;
    Ok(ProjectKnowledge {
        mode: knowledge_mode(total_tokens, files.len(), budget_tokens),
        files,
        total_tokens,
        budget_tokens,
    })
}

/// Adds a file (a path from the picker or drop, or pasted bytes) to a project's knowledge.
/// Text and code files and PDFs are accepted; their text is stored and indexed.
#[tauri::command]
#[specta::specta]
pub async fn add_project_file(
    state: State<'_, AppState>,
    project_id: String,
    source: AttachmentSource,
) -> CmdResult<KnowledgeFile> {
    let file = read_knowledge_file(&state.attachments, source).await?;
    Ok(state.store.add_knowledge_file(&project_id, file).await?)
}

/// Tells the folders among dropped paths from the files.
#[tauri::command]
#[specta::specta]
pub async fn sort_dropped_paths(paths: Vec<String>) -> CmdResult<SortedPaths> {
    blocking(move || Ok(sort_paths(paths))).await
}

/// What a folder holds that can be added to a project, and what is left out. Adds nothing.
#[tauri::command]
#[specta::specta]
pub async fn scan_knowledge_folder(
    app: AppHandle,
    state: State<'_, AppState>,
    path: String,
) -> CmdResult<FolderScan> {
    crate::chosen::ensure_chosen(&app, Path::new(&path), FOLDER_PURPOSE).await?;
    let limits = state.attachments.limits();
    blocking(move || scan_folder(&path, &limits)).await
}

/// Adds one file of a folder as "<folder>/<path>". A file with that name is replaced.
#[tauri::command]
#[specta::specta]
pub async fn add_folder_file(
    app: AppHandle,
    state: State<'_, AppState>,
    project_id: String,
    folder: String,
    path: String,
) -> CmdResult<StoredKnowledge> {
    crate::chosen::ensure_chosen(&app, Path::new(&folder), FOLDER_PURPOSE).await?;
    let file = read_folder_file(&state.attachments, &folder, &path).await?;
    Ok(state.store.put_knowledge_file(&project_id, file).await?)
}

/// Runs disk work off the async runtime.
async fn blocking<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, AgentError> + Send + 'static,
) -> CmdResult<T> {
    Ok(tokio::task::spawn_blocking(work)
        .await
        .map_err(|e| CommandError::Internal(e.to_string()))??)
}

/// Adds typed or pasted text to a project's knowledge ("Add text content").
#[tauri::command]
#[specta::specta]
pub async fn add_project_text(
    state: State<'_, AppState>,
    project_id: String,
    name: String,
    text: String,
) -> CmdResult<KnowledgeFile> {
    let file = NewKnowledgeFile {
        name,
        kind: KnowledgeKind::Note,
        media_type: "text/plain".into(),
        pages: None,
        note: None,
        text,
    };
    Ok(state.store.add_knowledge_file(&project_id, file).await?)
}

/// One knowledge file with its text (the viewer).
#[tauri::command]
#[specta::specta]
pub async fn get_knowledge_file(
    state: State<'_, AppState>,
    id: String,
) -> CmdResult<KnowledgeText> {
    Ok(state.store.knowledge_file(&id).await?)
}

/// Marks a file to go into every chat of the project in full, or takes the mark off.
#[tauri::command]
#[specta::specta]
pub async fn set_knowledge_always(
    state: State<'_, AppState>,
    id: String,
    always: bool,
) -> CmdResult<KnowledgeFile> {
    Ok(state.store.set_knowledge_always(&id, always).await?)
}

#[tauri::command]
#[specta::specta]
pub async fn delete_knowledge_file(state: State<'_, AppState>, id: String) -> CmdResult<()> {
    Ok(state.store.delete_knowledge_file(&id).await?)
}
