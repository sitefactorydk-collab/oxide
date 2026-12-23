//! Whether models can be made in Blender now (Phase 51b). The user's connector may have any
//! name, so it is recognised by its tools; one that doesn't run has none, so its command line
//! is looked at. Whether Blender itself is open is asked with the connector's own
//! `get_scene_info`, which only reads.

use std::time::Duration;

use oxide_core::{
    BlenderState, BlenderStatus, McpContent, McpServerState, McpStatus, McpToolResult,
};
use serde_json::{Value, json};

use crate::tools::McpTools;

/// The tool that runs a script in Blender: no other connector has it.
pub(crate) const RUN_CODE: &str = "execute_blender_code";
const LOOK: &str = "get_scene_info";
/// How long Blender may take to answer.
const PATIENCE: Duration = Duration::from_secs(6);

/// Whether a tool result says that Blender couldn't be reached. The connector often reports
/// that as an ordinary text ("Error getting scene info: Could not connect to Blender…").
fn unreachable(r: &McpToolResult) -> bool {
    if r.is_error {
        return true;
    }
    let text: String = r
        .content
        .iter()
        .filter_map(|c| match c {
            McpContent::Text { text } => Some(text.as_str()),
            _ => None,
        })
        .collect::<Vec<_>>()
        .join("\n");
    // The scene itself comes as JSON; an object may be called "Error".
    if serde_json::from_str::<Value>(&text).is_ok_and(|v| v.is_object() && v.get("error").is_none())
    {
        return false;
    }
    let text = text.trim().to_lowercase();
    text.starts_with("error")
        || text.starts_with("{\"error")
        || [
            "could not connect",
            "couldn't connect",
            "not connected",
            "connection refused",
        ]
        .iter()
        .any(|p| text.contains(p))
}

/// Looks for the connector and asks Blender. `busy`: a reply is running that may be using
/// Blender, so it isn't disturbed. `patience`: shorter in tests.
pub async fn status(
    states: &[McpServerState],
    mcp: &dyn McpTools,
    busy: bool,
    patience: Option<Duration>,
) -> BlenderStatus {
    let tools = mcp.tools();
    let found = tools.iter().find(|t| t.name == RUN_CODE);
    let Some(run) = found else {
        // Not running: its tools aren't known.
        let stopped = states.iter().find(|s| {
            s.status != McpStatus::Running
                && (s.summary.to_lowercase().contains("blender")
                    || s.name.to_lowercase().contains("blender"))
        });
        return BlenderStatus {
            state: match stopped.map(|s| s.status) {
                None => BlenderState::Missing,
                Some(McpStatus::Starting) => BlenderState::Starting,
                Some(_) => BlenderState::Stopped,
            },
            server: stopped.map(|s| s.name.clone()),
            problem: stopped.and_then(|s| s.error.clone()),
        };
    };
    let server = run.server.clone();
    let ready = |state| BlenderStatus {
        state,
        server: Some(server.clone()),
        problem: None,
    };
    if busy || !tools.iter().any(|t| t.server == server && t.name == LOOK) {
        return ready(BlenderState::Ready);
    }
    let asked = mcp.call(&server, LOOK, json!({}), None);
    match tokio::time::timeout(patience.unwrap_or(PATIENCE), asked).await {
        Err(_) => ready(BlenderState::Busy),
        Ok(Err(_)) => ready(BlenderState::Closed),
        Ok(Ok(r)) if unreachable(&r) => ready(BlenderState::Closed),
        Ok(Ok(_)) => ready(BlenderState::Ready),
    }
}

#[cfg(test)]
mod tests;
