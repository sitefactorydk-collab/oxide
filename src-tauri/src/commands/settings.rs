//! App settings (typed JSON in SQLite).

use oxide_core::AppSettings;
use tauri::{AppHandle, State};

use crate::error::CmdResult;
use crate::state::AppState;

#[tauri::command]
#[specta::specta]
pub async fn get_settings(state: State<'_, AppState>) -> CmdResult<AppSettings> {
    Ok(state.store.app_settings().await?)
}

/// Replaces the settings; returns them as stored (trimmed). Desktop settings (shortcut,
/// start at login, the panic shortcut) and the sandbox's take effect at once.
#[tauri::command]
#[specta::specta]
pub async fn save_settings(
    app: AppHandle,
    state: State<'_, AppState>,
    settings: AppSettings,
) -> CmdResult<AppSettings> {
    store_and_apply(&app, &state, settings).await
}

/// Saves the settings and applies what takes effect at once (also the Plugins page's
/// switches for built-in tools).
pub(crate) async fn store_and_apply(
    app: &AppHandle,
    state: &AppState,
    settings: AppSettings,
) -> CmdResult<AppSettings> {
    let saved = state.store.save_app_settings(settings).await?;
    crate::desktop::apply_settings(app, &saved.desktop);
    // The panic shortcut is there whenever computer use can run: since Phase 49 it can be
    // turned on for one chat or project.
    crate::desktop::apply_computer(app, state.computer.is_some());
    state
        .computer_bar
        .set_display(saved.computer.display.clone());
    state.sandboxes.configure(&saved.sandbox);
    state.browser.configure(&saved.browser);
    state.chrome.configure(&saved.chrome).await;
    Ok(saved)
}
