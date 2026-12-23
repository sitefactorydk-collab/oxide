use futures_util::future::BoxFuture;
use oxide_core::{McpTool, McpTransport};

use super::*;
use crate::tools::tests::tool;

/// A connector whose `get_scene_info` answers with this.
struct Fake {
    tools: Vec<McpTool>,
    answer: Option<Result<(&'static str, bool), String>>,
}

impl McpTools for Fake {
    fn tools(&self) -> Vec<McpTool> {
        self.tools.clone()
    }
    fn call<'a>(
        &'a self,
        _: &'a str,
        tool: &'a str,
        _: Value,
        _: Option<String>,
    ) -> BoxFuture<'a, Result<McpToolResult, String>> {
        assert_eq!(tool, LOOK, "only what reads is called");
        Box::pin(async move {
            match self.answer.clone() {
                None => std::future::pending().await,
                Some(r) => r.map(|(text, is_error)| McpToolResult {
                    content: vec![McpContent::Text { text: text.into() }],
                    structured: None,
                    is_error,
                    duration_ms: 1,
                }),
            }
        })
    }
}

fn state(name: &str, summary: &str, status: McpStatus) -> McpServerState {
    let json = json!({
        "name": name, "transport": McpTransport::Stdio, "summary": summary, "status": status,
        "error": "it crashed", "capabilities": oxide_core::McpCapabilities::default(),
        "tools": 0, "resources": 0, "prompts": 0, "restarts": 0, "signedIn": false,
        "trustChanged": false, "updatedAt": 0
    });
    serde_json::from_value(json).expect("a state")
}

async fn ask(
    names: &[&str],
    answer: Option<Result<(&'static str, bool), String>>,
    busy: bool,
) -> BlenderStatus {
    let fake = Fake {
        tools: names
            .iter()
            .map(|n| tool("my-3d-things", n, true))
            .collect(),
        answer,
    };
    let states = [state("my-3d-things", "uvx something", McpStatus::Running)];
    status(&states, &fake, busy, Some(Duration::from_millis(30))).await
}

#[tokio::test]
async fn the_connector_is_known_by_its_tools_whatever_its_name() {
    let both = ["execute_blender_code", "get_scene_info"];
    let scene = Some(Ok((r#"{"name": "Scene", "object_count": 3}"#, false)));
    let s = ask(&both, scene.clone(), false).await;
    assert_eq!(
        (s.state, s.server.as_deref()),
        (BlenderState::Ready, Some("my-3d-things"))
    );
    // Another connector that looks at some scene.
    assert_eq!(
        ask(&["get_scene_info"], scene, false).await.state,
        BlenderState::Missing
    );
}

#[tokio::test]
async fn blender_closed_or_busy_is_told_from_open() {
    let both = ["execute_blender_code", "get_scene_info"];
    let closed = "Error getting scene info: Could not connect to Blender. Make sure the Blender \
                  addon is running.";
    for (answer, expected) in [
        (Some(Ok((closed, false))), BlenderState::Closed),
        (Some(Ok(("anything", true))), BlenderState::Closed),
        (
            Some(Ok((r#"{"error": "no connection"}"#, false))),
            BlenderState::Closed,
        ),
        (
            Some(Err("the server went away".into())),
            BlenderState::Closed,
        ),
        (None, BlenderState::Busy),
        // An object of the user's may have any name.
        (
            Some(Ok((r#"{"objects": ["Error", "not connected"]}"#, false))),
            BlenderState::Ready,
        ),
        (
            Some(Ok(("Scene with 3 objects", false))),
            BlenderState::Ready,
        ),
    ] {
        assert_eq!(
            ask(&both, answer.clone(), false).await.state,
            expected,
            "{answer:?}"
        );
    }
    // A reply may be using it: not asked.
    assert_eq!(ask(&both, None, true).await.state, BlenderState::Ready);
    assert_eq!(
        ask(&both[..1], None, false).await.state,
        BlenderState::Ready
    );
}

#[tokio::test]
async fn one_that_doesnt_run_is_found_by_its_command() {
    let none = Fake {
        tools: vec![],
        answer: None,
    };
    for (summary, now, expected) in [
        ("uvx blender-mcp", McpStatus::Error, BlenderState::Stopped),
        (
            "uvx blender-mcp",
            McpStatus::Disabled,
            BlenderState::Stopped,
        ),
        (
            "uvx blender-mcp",
            McpStatus::Starting,
            BlenderState::Starting,
        ),
        (
            "npx something-else",
            McpStatus::Error,
            BlenderState::Missing,
        ),
    ] {
        let s = status(&[state("three-d", summary, now)], &none, false, None).await;
        assert_eq!(s.state, expected, "{summary} {now:?}");
        let found = expected != BlenderState::Missing;
        assert_eq!(s.server.is_some(), found);
        assert_eq!(s.problem.as_deref(), found.then_some("it crashed"));
    }
}
