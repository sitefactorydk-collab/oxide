//! Utility Apps on GitHub (Phase 29): sign-in (device flow or a token), linking an app to a
//! repository, the sync status, diffs, push, pull and import. Only the main window calls
//! these; apps and the builder's Preview never reach GitHub. Where an `app_id` is asked for,
//! `game:<id>` is a game of Creative Studio, and `project:<id>/<key>` a linked folder of a
//! project ([`project_github`] gives them).

use oxide_core::{
    AppImportPreview, Game, GitHubAccount, GitHubBranch, GitHubBranchInfo, GitHubDeviceCode,
    GitHubFileDiff, GitHubGame, GitHubNewRepo, GitHubOwner, GitHubPulled, GitHubPushOutcome,
    GitHubPushRequest, GitHubRepo, GitHubSignInPoll, GitHubStatus, GitHubUndone, ImportGitHubGame,
    ProjectGitHubFolder,
};
use tauri::{AppHandle, State};

use crate::error::CmdResult;
use crate::state::AppState;

/// A project's linked folders, and how each one goes to GitHub.
#[tauri::command]
#[specta::specta]
pub async fn project_github(
    state: State<'_, AppState>,
    project_id: String,
) -> CmdResult<Vec<ProjectGitHubFolder>> {
    Ok(state.github.project_folders(&project_id).await?)
}

/// Takes the last pull into a project's folder back.
#[tauri::command]
#[specta::specta]
pub async fn github_undo_pull(
    state: State<'_, AppState>,
    app_id: String,
) -> CmdResult<GitHubUndone> {
    Ok(state.github.undo_pull(&app_id).await?)
}

/// The signed-in GitHub accounts (never their tokens).
#[tauri::command]
#[specta::specta]
pub async fn github_accounts(state: State<'_, AppState>) -> CmdResult<Vec<GitHubAccount>> {
    Ok(state.github.accounts().await?)
}

/// Starts a device sign-in: the code to type at github.com/login/device.
#[tauri::command]
#[specta::specta]
pub async fn github_sign_in_start(state: State<'_, AppState>) -> CmdResult<GitHubDeviceCode> {
    Ok(state.github.sign_in_start().await?)
}

/// Asks GitHub once whether the user approved; call again after `interval` seconds.
#[tauri::command]
#[specta::specta]
pub async fn github_sign_in_poll(
    state: State<'_, AppState>,
    flow: String,
) -> CmdResult<GitHubSignInPoll> {
    Ok(state.github.sign_in_poll(&flow).await?)
}

/// Forgets a device sign-in the user closed.
#[tauri::command]
#[specta::specta]
pub fn github_sign_in_cancel(state: State<'_, AppState>, flow: String) {
    state.github.sign_in_cancel(&flow);
}

/// Signs in with a personal access token.
#[tauri::command]
#[specta::specta]
pub async fn github_sign_in_token(
    state: State<'_, AppState>,
    token: String,
) -> CmdResult<GitHubAccount> {
    Ok(state.github.sign_in_token(&token).await?)
}

/// Removes an account's token from the keychain. Linked apps keep their links.
#[tauri::command]
#[specta::specta]
pub async fn github_sign_out(state: State<'_, AppState>, login: String) -> CmdResult<()> {
    Ok(state.github.sign_out(&login).await?)
}

/// Where the account can make repositories: itself and its organizations.
#[tauri::command]
#[specta::specta]
pub async fn github_owners(
    state: State<'_, AppState>,
    account: String,
) -> CmdResult<Vec<GitHubOwner>> {
    Ok(state.github.owners(&account).await?)
}

/// The account's repositories, filtered by `query`.
#[tauri::command]
#[specta::specta]
pub async fn github_repos(
    state: State<'_, AppState>,
    account: String,
    query: String,
) -> CmdResult<Vec<GitHubRepo>> {
    Ok(state.github.repos(&account, &query).await?)
}

/// A repository's branches.
#[tauri::command]
#[specta::specta]
pub async fn github_branches(
    state: State<'_, AppState>,
    account: String,
    owner: String,
    repo: String,
) -> CmdResult<Vec<GitHubBranch>> {
    Ok(state.github.branches(&account, &owner, &repo).await?)
}

/// Why a new repository can't have this name, or `None` when it can.
#[tauri::command]
#[specta::specta]
pub async fn github_check_name(
    state: State<'_, AppState>,
    account: String,
    owner: String,
    name: String,
) -> CmdResult<Option<String>> {
    Ok(state.github.check_name(&account, &owner, &name).await?)
}

/// What a branch holds, before an app is linked to it.
#[tauri::command]
#[specta::specta]
pub async fn github_inspect(
    state: State<'_, AppState>,
    app_id: String,
    account: String,
    owner: String,
    repo: String,
    branch: String,
) -> CmdResult<GitHubBranchInfo> {
    Ok(state
        .github
        .inspect(&app_id, &account, &owner, &repo, &branch)
        .await?)
}

/// Makes a repository for the app and links it.
#[tauri::command]
#[specta::specta]
pub async fn github_link_new(
    state: State<'_, AppState>,
    app_id: String,
    repo: GitHubNewRepo,
) -> CmdResult<GitHubStatus> {
    Ok(state.github.link_new(&app_id, &repo).await?)
}

/// Links the app to a branch of an existing repository.
#[tauri::command]
#[specta::specta]
pub async fn github_link_existing(
    state: State<'_, AppState>,
    app_id: String,
    account: String,
    owner: String,
    repo: String,
    branch: String,
) -> CmdResult<GitHubStatus> {
    Ok(state
        .github
        .link_existing(&app_id, &account, &owner, &repo, &branch)
        .await?)
}

/// Changes the account an app's link uses.
#[tauri::command]
#[specta::specta]
pub async fn github_set_account(
    state: State<'_, AppState>,
    app_id: String,
    account: String,
) -> CmdResult<GitHubStatus> {
    Ok(state.github.set_account(&app_id, &account).await?)
}

/// Forgets the app's link (the repository stays on GitHub).
#[tauri::command]
#[specta::specta]
pub async fn github_unlink(state: State<'_, AppState>, app_id: String) -> CmdResult<()> {
    Ok(state.github.unlink(&app_id).await?)
}

/// The app's sync status; `refresh` asks GitHub for the branch's latest commit.
#[tauri::command]
#[specta::specta]
pub async fn github_status(
    state: State<'_, AppState>,
    app_id: String,
    refresh: bool,
) -> CmdResult<GitHubStatus> {
    Ok(state.github.status(&app_id, refresh).await?)
}

/// One changed file: the last pushed version against the app's.
#[tauri::command]
#[specta::specta]
pub async fn github_file_diff(
    state: State<'_, AppState>,
    app_id: String,
    path: String,
) -> CmdResult<GitHubFileDiff> {
    Ok(state.github.file_diff(&app_id, &path).await?)
}

/// Pushes the app (never forced).
#[tauri::command]
#[specta::specta]
pub async fn github_push(
    state: State<'_, AppState>,
    app_id: String,
    request: GitHubPushRequest,
) -> CmdResult<GitHubPushOutcome> {
    Ok(state.github.push(&app_id, &request).await?)
}

/// Pulls GitHub's latest commit into the app (the builder's draft as a checkpoint).
#[tauri::command]
#[specta::specta]
pub async fn github_pull(state: State<'_, AppState>, app_id: String) -> CmdResult<GitHubPulled> {
    Ok(state.github.pull(&app_id).await?)
}

/// Reads an app from GitHub for the import preview; `install_app_import` installs it and
/// links it to the repository.
#[tauri::command]
#[specta::specta]
pub async fn github_import(
    state: State<'_, AppState>,
    repo: String,
) -> CmdResult<AppImportPreview> {
    Ok(state.github.import(&repo).await?)
}

/// Reads a repository with a game in it, before `github_import_game`. Changes nothing.
#[tauri::command]
#[specta::specta]
pub async fn github_read_game(state: State<'_, AppState>, repo: String) -> CmdResult<GitHubGame> {
    Ok(state.github.read_game(&repo).await?)
}

/// Makes a game on the shelf of a repository `github_read_game` read, linked to it.
#[tauri::command]
#[specta::specta]
pub async fn github_import_game(
    app: AppHandle,
    state: State<'_, AppState>,
    input: ImportGitHubGame,
) -> CmdResult<Game> {
    let place = std::path::Path::new(&input.place);
    crate::chosen::ensure_chosen(&app, place, super::games::NEW_PURPOSE).await?;
    Ok(state.github.import_game(input).await?)
}
