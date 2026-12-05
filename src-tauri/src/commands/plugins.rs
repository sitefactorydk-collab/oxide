//! The Plugins page (Phase 28): one list of connectors, extensions, skills and the built-in
//! tools, a switch for each and Remove. Each call goes to what that kind already has.

use std::collections::BTreeMap;

use oxide_agent::plugins::{self, PluginSources, PluginTarget};
use oxide_core::{McpStatus, PluginEntry};
use tauri::{AppHandle, State};

use super::extensions::{invalid, skills_blocking};
use crate::error::{CmdResult, CommandError};
use crate::state::AppState;

/// Everything models can use: connectors (config order), extensions, skills, built-in tools.
#[tauri::command]
#[specta::specta]
pub async fn list_plugins(state: State<'_, AppState>) -> CmdResult<Vec<PluginEntry>> {
    let servers = state.mcp.states();
    let mut tool_names = BTreeMap::new();
    for s in servers.iter().filter(|s| s.status == McpStatus::Running) {
        if let Some(lists) = state.mcp.lists(&s.name) {
            tool_names.insert(
                s.name.clone(),
                lists.tools.into_iter().map(|t| t.name).collect::<Vec<_>>(),
            );
        }
    }
    let extensions = state.extensions.list().await;
    let skills = skills_blocking(&state, |s| Ok(s.list())).await?;
    let settings = state.store.app_settings().await?;
    let chrome = state.chrome.status();
    let registry: BTreeMap<_, _> = state
        .mcp
        .config_snapshot()
        .registry_refs()
        .into_iter()
        .collect();
    Ok(plugins::build(&PluginSources {
        servers: &servers,
        tool_names: &tool_names,
        extensions: &extensions,
        skills: &skills,
        settings: &settings,
        chrome: &chrome,
        computer_supported: state.computer.is_some(),
        registry: &registry,
    }))
}

/// Turns an entry on or off: a server's or extension's switch, a skill's, or a built-in
/// tool's setting (saved and applied like Settings does).
#[tauri::command]
#[specta::specta]
pub async fn set_plugin_enabled(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
    enabled: bool,
) -> CmdResult<()> {
    match PluginTarget::parse(&id).map_err(invalid)? {
        PluginTarget::Server(name) => Ok(state.mcp.set_enabled(&name, enabled).await?),
        PluginTarget::Extension(name) => Ok(state.extensions.set_enabled(&name, enabled).await?),
        PluginTarget::Skill(folder) => {
            skills_blocking(&state, move |s| s.set_enabled(&folder, enabled)).await
        }
        PluginTarget::BuiltIn(which) => {
            let mut settings = state.store.app_settings().await?;
            plugins::set_built_in(&mut settings, which, enabled).map_err(invalid)?;
            super::settings::store_and_apply(&app, &state, settings).await?;
            Ok(())
        }
    }
}

/// Removes a connector from the config, uninstalls an extension or deletes a skill. Built-in
/// tools can only be turned off.
#[tauri::command]
#[specta::specta]
pub async fn remove_plugin(state: State<'_, AppState>, id: String) -> CmdResult<()> {
    match PluginTarget::parse(&id).map_err(invalid)? {
        PluginTarget::Server(name) => Ok(state.mcp.remove_server(&name).await?),
        PluginTarget::Extension(name) => Ok(state.extensions.uninstall(&name).await?),
        PluginTarget::Skill(folder) => skills_blocking(&state, move |s| s.remove(&folder)).await,
        PluginTarget::BuiltIn(_) => Err(CommandError::Invalid(
            "Built-in tools come with Oxide and can’t be removed. Turn them off instead.".into(),
        )),
    }
}
