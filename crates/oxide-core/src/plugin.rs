//! The Plugins page (Phase 28): everything models can use, in one list. Connectors (MCP
//! servers from `oxide_config.json`), desktop extensions (`.mcpb`), skills and Oxide's
//! built-in tools each keep their own storage; these types only describe them side by side.

use serde::{Deserialize, Serialize};
use specta::Type;

use crate::RegistryRef;

/// What an entry is.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub enum PluginKind {
    /// An MCP server from the config file, local or remote.
    Connector,
    /// A desktop extension (`.mcpb`) and the server it runs.
    Extension,
    Skill,
    /// One of Oxide's own tools (Chrome, the browser agent, computer use, web search).
    BuiltIn,
    /// A plugin bundle (Claude Code's format): its skills and servers are listed under it.
    Bundle,
}

/// The small tag on a row: where an entry comes from.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub enum PluginSource {
    /// A command run on this computer.
    Local,
    /// A server reached over HTTP.
    Remote,
    Extension,
    Skill,
    /// Comes with Oxide.
    Included,
    /// A plugin bundle from a marketplace or a file.
    Bundle,
}

/// How an entry is doing, in the page's words.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub enum PluginStatus {
    /// On and usable (a server is connected, a skill can be loaded).
    Ready,
    /// A server is starting or connecting.
    Starting,
    /// On, but waiting for something outside Oxide (Chrome isn't connected right now).
    Waiting,
    /// It can't be used; `problem` says why.
    Failed,
    /// A remote server wants the user to sign in.
    NeedsSignIn,
    /// A local command waits until the user trusts it.
    NeedsTrust,
    /// Something must be set up first (a required setting, pairing Chrome).
    NeedsSetup,
    /// Turned off.
    Off,
}

impl PluginStatus {
    /// Shown under "Needs attention": the user has to do something.
    pub fn needs_attention(self) -> bool {
        matches!(
            self,
            Self::Failed | Self::NeedsSignIn | Self::NeedsTrust | Self::NeedsSetup
        )
    }
}

/// One row of the Plugins page.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct PluginEntry {
    /// `connector:<name>`, `extension:<name>`, `skill:<folder>` or `builtIn:<which>`; pass it
    /// to `set_plugin_enabled` and `remove_plugin`.
    pub id: String,
    pub kind: PluginKind,
    pub source: PluginSource,
    pub name: String,
    /// One line about it (an extension's or skill's description, a server's command or URL).
    pub description: String,
    pub enabled: bool,
    pub status: PluginStatus,
    /// A short note beside the status ("Connected: Chrome 142 on Windows").
    pub note: Option<String>,
    /// Why it can't be used, written for users.
    pub problem: Option<String>,
    /// Tools it gives models (0 when unknown, e.g. a server that isn't running).
    pub tools: u32,
    /// Their names, for search.
    pub tool_names: Vec<String>,
    /// An extension's own icon (a `data:` URL).
    pub icon: Option<String>,
    /// The Settings section that holds its settings (built-in tools).
    pub settings: Option<String>,
    /// The MCP server behind it (connectors and extensions).
    pub server: Option<String>,
    /// A skill's folder.
    pub folder: Option<String>,
    /// It has an on/off switch here (web search is set up in Settings instead).
    pub can_toggle: bool,
    /// It can be removed here (built-in tools can't).
    pub removable: bool,
    /// A connector added from the MCP Registry: which server and version (Phase 28b).
    pub registry: Option<RegistryRef>,
    /// Part of a plugin bundle: the bundle's entry id (`bundle:<plugin>@<marketplace>`).
    pub bundle: Option<String>,
}

impl PluginEntry {
    /// Listed under "Needs attention" (only while it's on).
    pub fn needs_attention(&self) -> bool {
        self.enabled && self.status.needs_attention()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn attention_is_for_problems_the_user_can_fix() {
        assert!(PluginStatus::Failed.needs_attention());
        assert!(PluginStatus::NeedsSignIn.needs_attention());
        assert!(PluginStatus::NeedsTrust.needs_attention());
        assert!(PluginStatus::NeedsSetup.needs_attention());
        assert!(!PluginStatus::Ready.needs_attention());
        assert!(!PluginStatus::Starting.needs_attention());
        assert!(!PluginStatus::Waiting.needs_attention());
        assert!(!PluginStatus::Off.needs_attention());
    }

    #[test]
    fn serializes_for_the_frontend() {
        let json = serde_json::to_value(PluginStatus::NeedsSignIn).expect("serializes");
        assert_eq!(json, "needsSignIn");
        let json = serde_json::to_value(PluginKind::BuiltIn).expect("serializes");
        assert_eq!(json, "builtIn");
    }
}
