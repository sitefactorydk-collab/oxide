//! Creative Studio's shelf of games (Phase 50): adding a folder, playing it inside Oxide or
//! in the browser, and the pictures on the cards; and the Game Creator (Phase 51): new games,
//! the Code view, a game's chats and checkpoints; its scenes, models and the Blender connector
//! (Phase 51b). The logic is in `oxide_agent::games`.

use oxide_core::{
    BlenderStatus, CreateGame, Game, GameAssetVersion, GameAssets, GameCheckpoints, GameFileText,
    GameFiles, GameFolderInfo, GamePreviewReport, GameRestorePlan, GameScene, GameSession, NewGame,
    NewGameFolder, SceneChange,
};
use tauri::{AppHandle, State};
use tauri_plugin_opener::OpenerExt;

use crate::error::{CmdResult, CommandError};
use crate::state::AppState;

const PURPOSE: &str = "put this folder on the shelf of games and give its project's chats access";

pub(super) const NEW_PURPOSE: &str =
    "make a new game in this folder and give its project's chats access";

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

// ----- The Game Creator -----

/// Where a new game would go when the user picked `place`.
#[tauri::command]
#[specta::specta]
pub async fn new_game_folder(
    app: AppHandle,
    state: State<'_, AppState>,
    place: String,
    title: String,
) -> CmdResult<NewGameFolder> {
    crate::chosen::ensure_chosen(&app, std::path::Path::new(&place), NEW_PURPOSE).await?;
    Ok(state.games.new_folder(&place, &title).await?)
}

/// Makes a game from a template, with a project of its own.
#[tauri::command]
#[specta::specta]
pub async fn create_game(
    app: AppHandle,
    state: State<'_, AppState>,
    input: CreateGame,
) -> CmdResult<Game> {
    crate::chosen::ensure_chosen(&app, std::path::Path::new(&input.place), NEW_PURPOSE).await?;
    Ok(state.games.create(input).await?)
}

/// The ids of a game's chats, the last used first.
#[tauri::command]
#[specta::specta]
pub async fn game_chats(state: State<'_, AppState>, id: String) -> CmdResult<Vec<String>> {
    Ok(state.store.game_chats(&id).await?)
}

/// Says which game a chat is for, in a project with several.
#[tauri::command]
#[specta::specta]
pub async fn link_game_chat(
    state: State<'_, AppState>,
    id: String,
    conversation_id: String,
) -> CmdResult<()> {
    Ok(state.store.link_game_chat(&id, &conversation_id).await?)
}

/// The files of a game, for the Code view.
#[tauri::command]
#[specta::specta]
pub async fn list_game_files(state: State<'_, AppState>, id: String) -> CmdResult<GameFiles> {
    Ok(state.games.files(&id).await?)
}

#[tauri::command]
#[specta::specta]
pub async fn read_game_file(
    state: State<'_, AppState>,
    id: String,
    path: String,
) -> CmdResult<GameFileText> {
    Ok(state.games.read_file(&id, &path).await?)
}

/// Saves a file of a game. `base`: the text it was opened with (`null`: a new file); nothing
/// is written when the file has changed since.
#[tauri::command]
#[specta::specta]
pub async fn save_game_file(
    state: State<'_, AppState>,
    id: String,
    path: String,
    text: String,
    base: Option<String>,
) -> CmdResult<()> {
    Ok(state
        .games
        .save_file(&id, &path, &text, base.as_deref())
        .await?)
}

#[tauri::command]
#[specta::specta]
pub async fn rename_game_file(
    state: State<'_, AppState>,
    id: String,
    from: String,
    to: String,
) -> CmdResult<()> {
    Ok(state.games.rename_file(&id, &from, &to).await?)
}

/// Moves a file of a game into its `_to_delete` folder.
#[tauri::command]
#[specta::specta]
pub async fn delete_game_file(
    state: State<'_, AppState>,
    id: String,
    path: String,
) -> CmdResult<()> {
    Ok(state.games.delete_file(&id, &path).await?)
}

/// A game's checkpoints, newest first.
#[tauri::command]
#[specta::specta]
pub async fn game_checkpoints(
    state: State<'_, AppState>,
    id: String,
) -> CmdResult<GameCheckpoints> {
    Ok(state.games.checkpoints(&id).await?)
}

/// What restoring a checkpoint would change. Changes nothing.
#[tauri::command]
#[specta::specta]
pub async fn game_restore_plan(
    state: State<'_, AppState>,
    id: String,
    checkpoint_id: String,
) -> CmdResult<GameRestorePlan> {
    Ok(state.games.restore_plan(&id, &checkpoint_id).await?)
}

/// Puts a checkpoint's files back; `remove`: files made since that go too. Returns what
/// couldn't be done. Not while a chat of the game is writing.
#[tauri::command]
#[specta::specta]
pub async fn restore_game_checkpoint(
    state: State<'_, AppState>,
    id: String,
    checkpoint_id: String,
    remove: Vec<String>,
) -> CmdResult<Vec<String>> {
    let chats = state.store.game_chats(&id).await?;
    if chats.iter().any(|c| state.chat.is_running(c)) {
        return Err(CommandError::Invalid(
            "A reply is still running in one of the game's chats. Stop it or wait for it first."
                .into(),
        ));
    }
    Ok(state.games.restore(&id, &checkpoint_id, remove).await?)
}

/// The Play view's answer to `events.gamePreviewRequest`. `false`: nobody waits for it.
#[tauri::command]
#[specta::specta]
pub async fn answer_game_preview(
    state: State<'_, AppState>,
    request_id: String,
    report: GamePreviewReport,
) -> CmdResult<bool> {
    Ok(state.games.answer_preview(&request_id, report))
}

// ----- Scenes and models (Phase 51b) -----

/// The game's scene files, what is in them and what is wrong with them.
#[tauri::command]
#[specta::specta]
pub async fn game_scenes(state: State<'_, AppState>, id: String) -> CmdResult<Vec<GameScene>> {
    Ok(state.games.scenes(&id).await?)
}

/// Changes an entity of a scene file, or places a model in one. Makes a checkpoint.
#[tauri::command]
#[specta::specta]
pub async fn change_game_scene(
    state: State<'_, AppState>,
    id: String,
    path: String,
    change: SceneChange,
) -> CmdResult<()> {
    Ok(state.games.change_scene(&id, &path, change).await?)
}

/// The game's 3D models with what looks wrong about them.
#[tauri::command]
#[specta::specta]
pub async fn game_assets(state: State<'_, AppState>, id: String) -> CmdResult<GameAssets> {
    Ok(state.games.assets(&id).await?)
}

/// Earlier contents of a model in the game's checkpoints, newest first.
#[tauri::command]
#[specta::specta]
pub async fn game_asset_versions(
    state: State<'_, AppState>,
    id: String,
    path: String,
) -> CmdResult<Vec<GameAssetVersion>> {
    Ok(state.games.asset_versions(&id, &path).await?)
}

/// The open game's answer to `events.gameModelRequest`: a JPEG as a `data:` URL, or nothing
/// when it couldn't be made. `false`: nobody waits for it.
#[tauri::command]
#[specta::specta]
pub async fn answer_game_model(
    state: State<'_, AppState>,
    request_id: String,
    picture: Option<String>,
) -> CmdResult<bool> {
    Ok(state.games.answer_look(&request_id, picture))
}

/// Turns a model's front to its back, in its file. Makes a checkpoint.
#[tauri::command]
#[specta::specta]
pub async fn turn_game_model(
    state: State<'_, AppState>,
    id: String,
    path: String,
) -> CmdResult<()> {
    Ok(state.games.turn_model(&id, &path).await?)
}

/// Whether models can be made in Blender now. While a reply runs, Blender itself isn't asked:
/// the reply may be using it.
#[tauri::command]
#[specta::specta]
pub async fn blender_status(state: State<'_, AppState>) -> CmdResult<BlenderStatus> {
    let busy = !state.chat.running_chats().is_empty();
    Ok(oxide_agent::games::blender::status(&state.mcp.states(), &state.mcp, busy, None).await)
}
