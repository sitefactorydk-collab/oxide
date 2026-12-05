//! Plugin bundles and marketplaces (Phase 28c): Claude Code's plugin format, of which Oxide
//! installs the skills and MCP servers. Every install shows a preview first
//! (`preview_*` → `install_bundle` or `discard_bundle`). Turning a bundle on or off and
//! removing it go through `set_plugin_enabled` and `remove_plugin` (`bundle:<id>`).

use std::path::Path;

use oxide_core::{BundleInstall, BundlePreview, InstalledBundle, Marketplace};
use tauri::{AppHandle, State};

use super::extensions::invalid;
use crate::error::CmdResult;
use crate::state::AppState;

/// The marketplaces the user added, with their plugins.
#[tauri::command]
#[specta::specta]
pub async fn list_marketplaces(state: State<'_, AppState>) -> CmdResult<Vec<Marketplace>> {
    let bundles = state.bundles.clone();
    Ok(tokio::task::spawn_blocking(move || bundles.marketplaces())
        .await
        .unwrap_or_default())
}

/// Adds a marketplace: `owner/repo` (`@ref` for a branch, tag or commit), a GitHub address,
/// or the https:// address of a `marketplace.json`.
#[tauri::command]
#[specta::specta]
pub async fn add_marketplace(state: State<'_, AppState>, source: String) -> CmdResult<Marketplace> {
    state
        .bundles
        .add_marketplace(&source)
        .await
        .map_err(invalid)
}

/// Fetches a marketplace again (its plugin list and the plugins kept inside it).
#[tauri::command]
#[specta::specta]
pub async fn refresh_marketplace(
    state: State<'_, AppState>,
    name: String,
) -> CmdResult<Marketplace> {
    state
        .bundles
        .refresh_marketplace(&name)
        .await
        .map_err(invalid)
}

/// Removes a marketplace and every plugin installed from it.
#[tauri::command]
#[specta::specta]
pub async fn remove_marketplace(state: State<'_, AppState>, name: String) -> CmdResult<()> {
    state
        .bundles
        .remove_marketplace(&name)
        .await
        .map_err(invalid)
}

/// The installed bundles.
#[tauri::command]
#[specta::specta]
pub async fn list_bundles(state: State<'_, AppState>) -> CmdResult<Vec<InstalledBundle>> {
    Ok(state.bundles.list())
}

/// Downloads a marketplace plugin and says what installing it will do.
#[tauri::command]
#[specta::specta]
pub async fn preview_marketplace_plugin(
    state: State<'_, AppState>,
    marketplace: String,
    plugin: String,
) -> CmdResult<BundlePreview> {
    state
        .bundles
        .preview_marketplace_plugin(&marketplace, &plugin)
        .await
        .map_err(invalid)
}

/// A dropped or picked `.zip` (or folder) with `.claude-plugin/plugin.json`: its preview.
/// `null` when it isn't a plugin bundle (the page then adds it as a skill).
#[tauri::command]
#[specta::specta]
pub async fn preview_bundle_file(
    app: AppHandle,
    state: State<'_, AppState>,
    path: String,
) -> CmdResult<Option<BundlePreview>> {
    let path = Path::new(&path);
    crate::chosen::ensure_chosen(&app, path, "install a plugin bundle from here").await?;
    state.bundles.preview_file(path).await.map_err(invalid)
}

/// Checks the marketplace for a newer version of an installed bundle; the preview says
/// `unchanged` when there's nothing new.
#[tauri::command]
#[specta::specta]
pub async fn preview_bundle_update(
    state: State<'_, AppState>,
    id: String,
) -> CmdResult<BundlePreview> {
    state.bundles.preview_update(&id).await.map_err(invalid)
}

/// The installed bundle as a preview, to change its settings.
#[tauri::command]
#[specta::specta]
pub async fn preview_bundle_settings(
    state: State<'_, AppState>,
    id: String,
) -> CmdResult<BundlePreview> {
    state.bundles.preview_installed(&id).await.map_err(invalid)
}

/// Installs a previewed bundle (or replaces the installed one). Local servers start only
/// when `install.start` says the user saw their commands and chose to run them.
#[tauri::command]
#[specta::specta]
pub async fn install_bundle(
    state: State<'_, AppState>,
    install: BundleInstall,
) -> CmdResult<InstalledBundle> {
    state.bundles.install(&install).await.map_err(invalid)
}

/// Drops a preview the user cancelled.
#[tauri::command]
#[specta::specta]
pub async fn discard_bundle(state: State<'_, AppState>, staging_id: String) -> CmdResult<()> {
    state.bundles.discard(&staging_id);
    Ok(())
}
