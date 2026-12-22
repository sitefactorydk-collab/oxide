//! Creative Studio's shelf of games (Phase 50): adding a folder, playing it inside Oxide or
//! in the browser, and the pictures on the cards. The logic is in `oxide_agent::games`.

use oxide_core::{Game, GameFolderInfo, GameSession, NewGame};
use tauri::{AppHandle, State};
use tauri_plugin_opener::OpenerExt;

use crate::error::{CmdResult, CommandError};
use crate::state::AppState;

const PURPOSE: &str = "put this folder on the shelf of games and give its project's chats access";

/// The games on the shelf, last played first.
#[tauri::command]
#[specta::specta]
pub async fn list_games(state: State<'_, AppState>) -> CmdResult<Vec<Game>> {
    Ok(state.games.list().await?)
}

/// Looks into a picked folder: its pages, a title and the project that already links it.
#[tauri::command]
#[specta::specta]
pub async fn inspect_game_folder(
    app: AppHandle,
    state: State<'_, AppState>,
    path: String,
) -> CmdResult<GameFolderInfo> {
    crate::chosen::ensure_chosen(&app, std::path::Path::new(&path), PURPOSE).await?;
    Ok(state.games.inspect(&path).await?)
}

/// Puts a game on the shelf, in a project that links its folder. Nothing in the folder
/// changes.
#[tauri::command]
#[specta::specta]
pub async fn add_game(
    app: AppHandle,
    state: State<'_, AppState>,
    input: NewGame,
) -> CmdResult<Game> {
    crate::chosen::ensure_chosen(&app, std::path::Path::new(&input.folder), PURPOSE).await?;
    Ok(state.games.add(input).await?)
}

#[tauri::command]
#[specta::specta]
pub async fn rename_game(state: State<'_, AppState>, id: String, title: String) -> CmdResult<Game> {
    Ok(state.games.rename(&id, &title).await?)
}

/// Takes a game off the shelf. Its files and its project stay.
#[tauri::command]
#[specta::specta]
pub async fn remove_game(state: State<'_, AppState>, id: String) -> CmdResult<()> {
    Ok(state.games.remove(&id).await?)
}

/// Opens a game for the Play page: it is served until `stop_game` with the same session.
#[tauri::command]
#[specta::specta]
pub async fn play_game(state: State<'_, AppState>, id: String) -> CmdResult<GameSession> {
    Ok(state.games.play(&id).await?)
}

/// Ends a session of `play_game`.
#[tauri::command]
#[specta::specta]
pub async fn stop_game(state: State<'_, AppState>, id: String, session: String) -> CmdResult<()> {
    state.games.stop(&id, &session);
    Ok(())
}

/// Opens a game in the user's browser. Its address works while Oxide runs.
#[tauri::command]
#[specta::specta]
pub async fn open_game_in_browser(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
) -> CmdResult<()> {
    let url = state.games.browser_url(&id).await?;
    app.opener().open_url(url, None::<&str>).map_err(|e| {
        tracing::warn!("couldn't open a game in the browser: {e}");
        CommandError::Internal("The browser couldn't be opened.".into())
    })
}

/// Shows a game's folder in the file manager.
#[tauri::command]
#[specta::specta]
pub async fn open_game_folder(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
) -> CmdResult<()> {
    let folder = state.games.folder(&id).await?;
    app.opener().open_path(folder, None::<&str>).map_err(|e| {
        tracing::warn!("couldn't open a folder: {e}");
        CommandError::Internal("The folder couldn't be opened.".into())
    })
}

/// Keeps a frame of the running game (a JPEG `data:` URL) as its card's picture.
#[tauri::command]
#[specta::specta]
pub async fn save_game_picture(
    state: State<'_, AppState>,
    id: String,
    data_url: String,
) -> CmdResult<()> {
    Ok(state.games.save_picture(&id, &data_url).await?)
}

/// A card's picture as a `data:` URL (`null`: there is none).
#[tauri::command]
#[specta::specta]
pub async fn game_picture(state: State<'_, AppState>, id: String) -> CmdResult<Option<String>> {
    Ok(state.games.picture(&id).await?)
}
