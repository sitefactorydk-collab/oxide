//! The connector catalogue (Phase 28b): Oxide's suggested servers and the MCP Registry,
//! adding a server from it (remote or a package run with npx, uvx or Docker), updates, and
//! the OAuth client a remote server signs in with when it can't register Oxide itself.

use oxide_core::{
    CatalogueItem, CataloguePage, RegistryAdd, RegistryConnector, RegistryPlan, RegistryUpdate,
};
use oxide_mcp::registry;
use tauri::State;

use crate::error::{CmdResult, CommandError};
use crate::state::AppState;

/// The suggested servers, from the registry (or the saved copy when it can't be reached).
#[tauri::command]
#[specta::specta]
pub async fn catalogue_suggested(
    state: State<'_, AppState>,
    refresh: bool,
) -> CmdResult<CataloguePage> {
    let cfg = state.mcp.config_snapshot();
    Ok(registry::suggested_page(&state.registry, &cfg, refresh).await)
}

/// Searches the MCP Registry (an empty query lists everything), a page at a time.
#[tauri::command]
#[specta::specta]
pub async fn catalogue_search(
    state: State<'_, AppState>,
    query: String,
    cursor: Option<String>,
    refresh: bool,
) -> CmdResult<CataloguePage> {
    let cfg = state.mcp.config_snapshot();
    Ok(registry::search_page(&state.registry, &cfg, &query, cursor.as_deref(), refresh).await?)
}

/// One registry server at a version (`latest` for the newest).
#[tauri::command]
#[specta::specta]
pub async fn catalogue_server(
    state: State<'_, AppState>,
    name: String,
    version: String,
) -> CmdResult<CatalogueItem> {
    let found = state.registry.server(&name, &version, false).await?;
    Ok(registry::item(
        found.value.view,
        &state.mcp.config_snapshot(),
    ))
}

/// What adding a server will do: the exact command (secrets hidden) or URL, and what's still
/// missing. Shown before anything is saved.
#[tauri::command]
#[specta::specta]
pub async fn catalogue_plan(
    state: State<'_, AppState>,
    add: RegistryAdd,
) -> CmdResult<RegistryPlan> {
    let saved = saved_secrets(&state, add.replace.as_deref()).await;
    let (built, _) = registry::prepare(&state.registry, &add, &saved).await?;
    Ok(built.plan)
}

/// Adds the server (or replaces `add.replace` with it). Local servers start only when
/// `add.start` says the user saw the command and chose to run it; otherwise they wait for
/// **Trust and start** on the Plugins page.
#[tauri::command]
#[specta::specta]
pub async fn catalogue_add(state: State<'_, AppState>, add: RegistryAdd) -> CmdResult<()> {
    let saved = saved_secrets(&state, add.replace.as_deref()).await;
    let (built, reference) = registry::prepare(&state.registry, &add, &saved).await?;
    if let Some(first) = built.plan.missing.first() {
        return Err(CommandError::Invalid(format!("Fill in “{first}” first.")));
    }
    tracing::info!(
        "adding connector {} from the MCP Registry ({} {})",
        built.config.name,
        reference.name,
        reference.version
    );
    state
        .mcp
        .save_registry_server(built, reference, add.replace.clone(), add.start)
        .await?;
    Ok(())
}

/// A connector added from the registry: where it came from and which secrets are saved, for
/// its settings and update dialog.
#[tauri::command]
#[specta::specta]
pub async fn catalogue_connector(
    state: State<'_, AppState>,
    server: String,
) -> CmdResult<RegistryConnector> {
    let reference = state
        .mcp
        .config_snapshot()
        .registry_ref(&server)
        .ok_or_else(|| {
            CommandError::NotFound(format!("“{server}” wasn’t added from the MCP Registry"))
        })?;
    let saved_secrets = state.mcp.saved_secrets(&server).await;
    Ok(RegistryConnector {
        server,
        reference,
        saved_secrets,
    })
}

/// Connectors from the registry that have a newer version there.
#[tauri::command]
#[specta::specta]
pub async fn catalogue_updates(
    state: State<'_, AppState>,
    refresh: bool,
) -> CmdResult<Vec<RegistryUpdate>> {
    let cfg = state.mcp.config_snapshot();
    Ok(registry::updates(&state.registry, &cfg, refresh).await)
}

/// The OAuth client ID set for a remote server, if any.
#[tauri::command]
#[specta::specta]
pub fn mcp_oauth_client(state: State<'_, AppState>, name: String) -> Option<String> {
    state.mcp.oauth_client_id(&name)
}

/// Sets the OAuth client a remote server signs in with (for services that don't let apps
/// register themselves); empty clears it. The secret is kept in the keychain.
#[tauri::command]
#[specta::specta]
pub async fn mcp_set_oauth_client(
    state: State<'_, AppState>,
    name: String,
    client_id: Option<String>,
    client_secret: Option<String>,
) -> CmdResult<()> {
    Ok(state
        .mcp
        .set_oauth_client(&name, client_id, client_secret)
        .await?)
}

async fn saved_secrets(state: &AppState, replace: Option<&str>) -> Vec<String> {
    match replace {
        Some(name) => state.mcp.saved_secrets(name).await,
        None => Vec::new(),
    }
}
