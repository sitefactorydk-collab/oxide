//! Tool grants as a reply sees them (Phase 35): the chat's and its project's, resolved by
//! [`oxide_core::grant_for`], connectors trusted on the Plugins page (Phase 49), and the
//! tools no grant can change.
//!
//! A reply keeps its grants with the store's [`oxide_store::Store::grants_version`] and
//! reloads them before a call when the version moved, so a change made in Tool Checks (or
//! Settings) applies from the next call, also in a reply that is still running.

use oxide_core::{
    AppSettings, AutoMark, GrantSet, GrantState, PermissionMode, ProviderKind, ToolCheckRow,
    ToolCheckStatus, ToolChecks, ToolGrantInfo, ToolUsage, ToolUsageKind, always_ask_matches,
    connector_unit, grant_for, key_connector, unit_connector,
};
use oxide_store::{GrantScope, Store};

use crate::error::AgentError;

use crate::tools::{Builtin, ToolEntry, ToolKind};

/// The grants one reply decides its calls by.
#[derive(Debug, Clone, Default)]
pub(crate) struct Grants {
    pub set: GrantSet,
    /// [`Store::grants_version`] when `set` was read.
    pub version: u64,
}

impl Grants {
    /// Reads a chat's grants (the version first, so a change during the read reloads later).
    pub async fn load(
        store: &Store,
        conversation_id: &str,
        project_id: Option<&str>,
    ) -> oxide_store::Result<Self> {
        let version = store.grants_version();
        let set = store.grant_set(conversation_id, project_id).await?;
        Ok(Self { set, version })
    }

    /// Whether the store changed since these were read.
    pub fn stale(&self, store: &Store) -> bool {
        self.version != store.grants_version()
    }

    /// The chat's own "Allow always" for exactly this key (computer use, a shell command, an
    /// app on the screen, and the tools no other grant can change).
    pub fn contains(&self, key: &str) -> bool {
        self.set.chat.get(key) == Some(&GrantState::Allowed)
    }

    /// "Allow always for this chat" from an approval card.
    pub fn insert(&mut self, key: String) {
        self.set.chat.insert(key, GrantState::Allowed);
    }

    /// Whether a call (with its Allow-always `key`) may run without a card or the check.
    /// Tools no grant can change only count the chat's own Allow always from their card.
    pub fn allows(
        &self,
        entry: &ToolEntry,
        key: &str,
        settings: &AppSettings,
        allows_delete: bool,
    ) -> bool {
        let tool_key = entry.grant_key();
        if key != tool_key || hard_stop(&tool_key, settings, allows_delete).is_some() {
            return self.contains(key);
        }
        granted_or_trusted(&tool_key, connector_of(entry), &self.set, settings)
    }
}

/// A grant allows the tool, or nothing says Ask and its connector is trusted everywhere
/// (Plugins → Runs without asking).
pub(crate) fn granted_or_trusted(
    tool_key: &str,
    server: Option<&str>,
    set: &GrantSet,
    settings: &AppSettings,
) -> bool {
    match grant_for(tool_key, server, set) {
        Some(r) => r.state == GrantState::Allowed,
        None => server.is_some_and(|s| trusted(s, settings)),
    }
}

/// Whether a connector runs without asking in every chat (Plugins).
pub(crate) fn trusted(server: &str, settings: &AppSettings) -> bool {
    settings
        .tools
        .trusted_connectors
        .iter()
        .any(|t| t == server)
}

/// The connector a tool belongs to for grants: connector (MCP) tools only. The browser,
/// Chrome, the sandbox and computer use count as built-ins.
pub(crate) fn connector_of(entry: &ToolEntry) -> Option<&str> {
    match &entry.kind {
        ToolKind::Mcp { server, .. } => Some(server),
        _ => None,
    }
}

pub(crate) const HARD_PYTHON: &str = "Python runs as you on this computer, without a sandbox. \
     How much it asks is its level in the chat's permissions: Limited checks risky \
     scripts (Auto) or asks before each one (Manual); Full runs scripts inside the shared folders without asking.";
pub(crate) const HARD_SHELL: &str = "Shell commands run as you on this computer. How much they \
     ask is their level in the chat's permissions: Limited checks risky ones (Auto) or \
     asks before each one (Manual), except the allowlist and commands allowed for the chat; Full runs commands inside \
     the shared folders without asking.";
pub(crate) const HARD_DELETE: &str = "Delete for good is on in this chat's folders, so deleting \
     always asks: those files don't go to the _to_delete folder.";
pub(crate) const HARD_COMPUTER: &str =
    "Computer use keeps its own consent: once for the chat, then for each app it reaches.";
pub(crate) const HARD_SKILL: &str = "A skill shapes later chats, so Oxide always asks before \
     saving one.";
pub(crate) const HARD_REFERENCE: &str = "Later chats rely on a project's notes, so Oxide always \
     asks before saving one.";
pub(crate) const HARD_REPORT: &str = "A report is public under your name, so Oxide always asks \
     before filing one.";
pub(crate) const HARD_LISTED: &str =
    "You set this tool to always ask (Settings → Permissions → Always ask).";

/// Why no grant can change a tool (`server/tool` or `builtin/<name>`), if so.
pub(crate) fn hard_stop(
    tool_key: &str,
    settings: &AppSettings,
    allows_delete: bool,
) -> Option<&'static str> {
    let (server, tool) = match tool_key.split_once('/') {
        Some((s, t)) => (key_connector(tool_key).map(|_| s), t),
        None => (None, tool_key),
    };
    if server.is_none() {
        let hard = match tool {
            oxide_core::RUN_PYTHON => Some(HARD_PYTHON),
            oxide_core::workspace::RUN_COMMAND => Some(HARD_SHELL),
            oxide_core::computer::COMPUTER_TOOL => Some(HARD_COMPUTER),
            oxide_core::extension::SAVE_SKILL => Some(HARD_SKILL),
            oxide_core::REPORT_ISSUE => Some(HARD_REPORT),
            oxide_core::reference::PROJECT_SAVE => Some(HARD_REFERENCE),
            oxide_core::workspace::DELETE_FILE if allows_delete => Some(HARD_DELETE),
            _ => None,
        };
        if hard.is_some() {
            return hard;
        }
    }
    always_ask_matches(&settings.tools.always_ask, server, tool).then_some(HARD_LISTED)
}

/// Whether a hard stop is a safety-check one (Auto checks it) rather than a card.
fn checked_in_auto(tool_key: &str) -> bool {
    tool_key == format!("builtin/{}", oxide_core::RUN_PYTHON)
        || tool_key == format!("builtin/{}", oxide_core::workspace::RUN_COMMAND)
}

/// How a tool is handled now, in a few words (Tool Checks). `entry`: the tool as the chat
/// offers it, when it still does; `last_mark`: how Auto handled its newest call.
pub(crate) fn check_status(
    tool_key: &str,
    entry: Option<&ToolEntry>,
    grants: &Grants,
    mode: PermissionMode,
    settings: &AppSettings,
    allows_delete: bool,
    last_mark: Option<oxide_core::AutoMark>,
) -> ToolCheckStatus {
    use oxide_core::AutoMark;
    let hard = hard_stop(tool_key, settings, allows_delete);
    if hard.is_some() {
        if mode == PermissionMode::Manual && hard != Some(HARD_LISTED) && grants.contains(tool_key)
        {
            return ToolCheckStatus::Allowed;
        }
        return if mode == PermissionMode::Auto && checked_in_auto(tool_key) {
            ToolCheckStatus::AlwaysChecked
        } else {
            ToolCheckStatus::AlwaysAsks
        };
    }
    let server = entry.and_then(connector_of).or(key_connector(tool_key));
    if granted_or_trusted(tool_key, server, &grants.set, settings) {
        return ToolCheckStatus::Allowed;
    }
    let reads = entry.is_some_and(|e| match &e.kind {
        ToolKind::Builtin(Builtin::File(op)) => op.read_only(),
        ToolKind::Builtin(
            Builtin::ProjectSearch
            | Builtin::ProjectRead
            | Builtin::LoadSkill
            | Builtin::Artifact
            | Builtin::TaskList
            | Builtin::AppBuild(_),
        ) => true,
        ToolKind::Builtin(Builtin::WebSearch | Builtin::WebFetch) => true,
        ToolKind::Browser { tool } => oxide_core::browser::browser_tool_reads_only(tool),
        ToolKind::Chrome { tool } => oxide_core::chrome::chrome_tool_reads_only(tool),
        ToolKind::Mcp { .. } => {
            e.read_only && (mode == PermissionMode::Auto || settings.tools.auto_allow_read_only)
        }
        ToolKind::SandboxFile { .. } => e.read_only,
        _ => false,
    });
    if reads {
        return ToolCheckStatus::RunsFreely;
    }
    let to_ask = grant_for(tool_key, server, &grants.set)
        .is_some_and(|g| g.state == oxide_core::GrantState::Ask);
    let generates =
        entry.is_some_and(|e| matches!(e.kind, ToolKind::Builtin(Builtin::Generate(_))));
    match (mode, last_mark) {
        (PermissionMode::Manual, _) => ToolCheckStatus::Asks,
        _ if generates || to_ask => ToolCheckStatus::Asks,
        // A connector's script that could do harm (Blender's, for one).
        (_, Some(AutoMark::Checked | AutoMark::Stopped)) => ToolCheckStatus::Checked,
        _ => ToolCheckStatus::RunsFreely,
    }
}

/// The grant key and connector of a logged call (`None`: a tool the provider ran itself).
pub(crate) fn usage_key(u: &ToolUsage) -> Option<(String, Option<String>)> {
    use oxide_core::{browser::BROWSER_SERVER, chrome::CHROME_SERVER, sandbox::SANDBOX_SERVER};
    let key = match (u.kind, u.server.as_deref()) {
        (ToolUsageKind::ProviderTool, _) => return None,
        (ToolUsageKind::Computer, _) => oxide_core::computer::COMPUTER_SESSION_GRANT.to_owned(),
        (ToolUsageKind::Browser, Some(BROWSER_SERVER)) => format!("builtin/browser__{}", u.tool),
        (ToolUsageKind::Chrome, Some(CHROME_SERVER)) => format!("builtin/chrome__{}", u.tool),
        (ToolUsageKind::Sandbox, Some(SANDBOX_SERVER)) => format!("builtin/sandbox__{}", u.tool),
        (ToolUsageKind::Connector, Some(s)) => {
            return Some((format!("{s}/{}", u.tool), Some(s.to_owned())));
        }
        (_, _) => format!("builtin/{}", u.tool),
    };
    Some((key, None))
}

/// What the gear menu of one tool shows.
pub(crate) fn grant_info(
    tool_key: &str,
    server: Option<&str>,
    grants: &Grants,
    settings: &AppSettings,
    allows_delete: bool,
    project_id: Option<&str>,
) -> ToolGrantInfo {
    let hard = hard_stop(tool_key, settings, allows_delete);
    ToolGrantInfo {
        tool_key: tool_key.to_owned(),
        server: server.map(str::to_owned),
        tool: grants.set.states(tool_key),
        connector: server.map(|s| grants.set.states(&connector_unit(s))),
        resolved: if hard.is_some() {
            None
        } else {
            grant_for(tool_key, server, &grants.set)
        },
        hard_stop: hard.map(str::to_owned),
        project_id: project_id.map(str::to_owned),
    }
}

/// What Tool Checks needs to know about a chat.
pub(crate) struct ChatGrantContext {
    pub project_id: Option<String>,
    pub project_name: Option<String>,
    pub mode: PermissionMode,
    pub settings: AppSettings,
    pub allows_delete: bool,
    pub grants: Grants,
}

impl ChatGrantContext {
    pub async fn load(
        store: &Store,
        conversation_id: &str,
        mode: PermissionMode,
    ) -> Result<Self, AgentError> {
        let conv = store.get_conversation(conversation_id).await?;
        let project = match &conv.project_id {
            Some(p) => store.get_project(p).await.ok(),
            None => None,
        };
        let project_id = project.as_ref().map(|p| p.id.clone());
        Ok(Self {
            grants: Grants::load(store, conversation_id, project_id.as_deref()).await?,
            project_name: project.map(|p| p.name),
            project_id,
            mode,
            settings: store.app_settings().await?,
            allows_delete: store.chat_workspace(conversation_id).await?.allow_delete,
        })
    }

    pub fn info(&self, tool_key: &str) -> ToolGrantInfo {
        grant_info(
            tool_key,
            key_connector(tool_key),
            &self.grants,
            &self.settings,
            self.allows_delete,
            self.project_id.as_deref(),
        )
    }
}

/// The Tool Checks section: every tool the chat used, grouped by connector in order of first
/// use, then the built-in tools. `entries`: the tools the chat offers now (for read-only hints).
pub(crate) fn tool_checks(
    ctx: &ChatGrantContext,
    usage: &[ToolUsage],
    entries: &[ToolEntry],
) -> ToolChecks {
    struct Acc {
        key: String,
        server: Option<String>,
        tool: String,
        runs: u32,
        first: i64,
        ids: Vec<String>,
        last_mark: Option<AutoMark>,
    }
    let mut accs: Vec<Acc> = Vec::new();
    for u in usage {
        let Some((key, server)) = usage_key(u) else {
            continue;
        };
        match accs.iter_mut().find(|a| a.key == key) {
            Some(a) => {
                a.runs += 1;
                a.ids.push(u.tool_use_id.clone());
                if u.auto.is_some() {
                    a.last_mark = u.auto;
                }
            }
            None => accs.push(Acc {
                key,
                server,
                tool: u.tool.clone(),
                runs: 1,
                first: u.created_at,
                ids: vec![u.tool_use_id.clone()],
                last_mark: u.auto,
            }),
        }
    }
    // Connectors in order of their first use, each with its tools; then the built-ins.
    let mut servers: Vec<String> = Vec::new();
    for a in &accs {
        if let Some(s) = &a.server
            && !servers.contains(s)
        {
            servers.push(s.clone());
        }
    }
    let rank = |a: &Acc| match &a.server {
        Some(s) => servers.iter().position(|x| x == s).unwrap_or(usize::MAX),
        None => usize::MAX,
    };
    accs.sort_by_key(|a| (rank(a), a.first));
    let rows = accs
        .into_iter()
        .map(|a| {
            let entry = entries.iter().find(|e| e.grant_key() == a.key);
            ToolCheckRow {
                status: check_status(
                    &a.key,
                    entry,
                    &ctx.grants,
                    ctx.mode,
                    &ctx.settings,
                    ctx.allows_delete,
                    a.last_mark,
                ),
                grant: ctx.info(&a.key),
                tool_key: a.key,
                server: a.server,
                tool: a.tool,
                runs: a.runs,
                first_used_at: a.first,
                tool_use_ids: a.ids,
            }
        })
        .collect();
    let all = |m: &std::collections::HashMap<String, GrantState>| {
        m.get(oxide_core::ALL_TOOLS_UNIT).copied()
    };
    ToolChecks {
        mode: ctx.mode,
        all_tools: oxide_core::LevelStates {
            chat: all(&ctx.grants.set.chat),
            project: all(&ctx.grants.set.project),
        },
        project_id: ctx.project_id.clone(),
        project_name: ctx.project_name.clone(),
        rows,
    }
}

/// The provider kind tool lists are built for when only the names matter.
pub(crate) const LISTING_KIND: ProviderKind = ProviderKind::OpenAi;

/// Saves a grant from Tool Checks or Settings. Tools no grant can change can't be allowed;
/// an empty `state` clears the level.
pub(crate) async fn set_grant(
    store: &Store,
    scope: GrantScope<'_>,
    unit: &str,
    state: Option<GrantState>,
) -> Result<(), AgentError> {
    let unit = unit.trim();
    if unit != oxide_core::ALL_TOOLS_UNIT
        && unit_connector(unit).is_none()
        && state == Some(GrantState::Allowed)
    {
        let settings = store.app_settings().await?;
        if let Some(why) = hard_stop(unit, &settings, false) {
            return Err(AgentError::Invalid(format!(
                "This tool can't be allowed: {why}"
            )));
        }
    }
    store.set_tool_grant(scope, unit, state).await?;
    tracing::info!(
        level = ?scope.level(),
        unit,
        state = state.map_or("cleared", GrantState::as_str),
        "tool grant changed"
    );
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tools::builtin_entry as builtin;
    use oxide_core::{GrantLevel, ToolCheckStatus as S};

    fn mcp(server: &str, tool: &str, read_only: bool) -> ToolEntry {
        ToolEntry {
            api_name: format!("{server}__{tool}"),
            kind: ToolKind::Mcp {
                server: server.into(),
                tool: tool.into(),
            },
            title: None,
            description: String::new(),
            schema: serde_json::json!({}),
            read_only,
            destructive: false,
        }
    }

    fn grants(entries: &[(GrantLevel, &str, GrantState)]) -> Grants {
        let mut g = Grants::default();
        for (level, unit, state) in entries {
            let map = match level {
                GrantLevel::Chat => &mut g.set.chat,
                GrantLevel::Project => &mut g.set.project,
            };
            map.insert((*unit).to_owned(), *state);
        }
        g
    }

    #[test]
    fn grants_allow_connector_tools_but_not_hard_stops() {
        let s = AppSettings::default();
        let save = mcp("sppb", "sppb_save", false);
        let g = grants(&[
            (GrantLevel::Project, "sppb/*", GrantState::Allowed),
            (GrantLevel::Chat, "sppb/sppb_delete", GrantState::Ask),
            (
                GrantLevel::Project,
                "builtin/run_python",
                GrantState::Allowed,
            ),
        ]);
        assert!(g.allows(&save, &save.grant_key(), &s, false));
        let del = mcp("sppb", "sppb_delete", false);
        assert!(!g.allows(&del, &del.grant_key(), &s, false));
        let py = builtin(Builtin::RunPython);
        assert!(!g.allows(&py, &py.grant_key(), &s, false));
        // The chat's own Allow always from Python's card still counts.
        let mut g2 = g.clone();
        g2.insert(py.grant_key());
        assert!(g2.allows(&py, &py.grant_key(), &s, false));
        // A shell command is allowed one command at a time, by the chat only.
        let sh = builtin(Builtin::RunCommand);
        let key = format!("{}:ls", sh.grant_key());
        let g3 = grants(&[(GrantLevel::Project, &key, GrantState::Allowed)]);
        assert!(!g3.allows(&sh, &key, &s, false));
        // The Always ask list beats every grant.
        let mut listed = s.clone();
        listed.tools.always_ask = vec!["sppb".into()];
        assert!(!g.allows(&save, &save.grant_key(), &listed, false));
        // Deleting is a hard stop only when it deletes for good.
        let delf = builtin(Builtin::File(crate::tools::files::FileOp::Delete));
        let g4 = grants(&[(
            GrantLevel::Project,
            "builtin/delete_file",
            GrantState::Allowed,
        )]);
        assert!(g4.allows(&delf, &delf.grant_key(), &s, false));
        assert!(!g4.allows(&delf, &delf.grant_key(), &s, true));
    }

    #[test]
    fn trusted_connectors_run_unless_a_grant_says_ask() {
        let mut s = AppSettings::default();
        s.tools.trusted_connectors = vec!["sppb".into()];
        let save = mcp("sppb", "sppb_save", false);
        let other = mcp("joomla", "save_article", false);
        let none = Grants::default();
        assert!(none.allows(&save, &save.grant_key(), &s, false));
        assert!(!none.allows(&other, &other.grant_key(), &s, false));
        let ask = grants(&[(GrantLevel::Chat, "sppb/sppb_save", GrantState::Ask)]);
        assert!(!ask.allows(&save, &save.grant_key(), &s, false));
        assert_eq!(
            check_status(
                "sppb/sppb_save",
                Some(&save),
                &none,
                PermissionMode::Auto,
                &s,
                false,
                None
            ),
            S::Allowed
        );
        // The Always ask list still wins.
        s.tools.always_ask = vec!["sppb".into()];
        assert!(!none.allows(&save, &save.grant_key(), &s, false));
    }

    #[test]
    fn statuses_say_how_a_tool_is_handled() {
        let s = AppSettings::default();
        let save = mcp("sppb", "sppb_save", false);
        let read = mcp("joomla", "get_article", true);
        let none = Grants::default();
        let auto = PermissionMode::Auto;
        let st = |key: &str, e: Option<&ToolEntry>, g: &Grants, m| {
            check_status(key, e, g, m, &s, false, None)
        };
        assert_eq!(
            st("sppb/sppb_save", Some(&save), &none, auto),
            S::RunsFreely
        );
        let ask = grants(&[(GrantLevel::Chat, "sppb/sppb_save", GrantState::Ask)]);
        assert_eq!(st("sppb/sppb_save", Some(&save), &ask, auto), S::Asks);
        // Its last call carried a script that could do harm.
        assert_eq!(
            check_status(
                "sppb/sppb_save",
                Some(&save),
                &none,
                auto,
                &s,
                false,
                Some(AutoMark::Checked)
            ),
            S::Checked
        );
        assert_eq!(
            st("sppb/sppb_save", Some(&save), &none, PermissionMode::Manual),
            S::Asks
        );
        let g = grants(&[(GrantLevel::Project, "sppb/*", GrantState::Allowed)]);
        assert_eq!(st("sppb/sppb_save", Some(&save), &g, auto), S::Allowed);
        // A tool no longer offered still shows its grant.
        assert_eq!(st("sppb/sppb_save", None, &g, auto), S::Allowed);
        assert_eq!(
            st("joomla/get_article", Some(&read), &none, auto),
            S::RunsFreely
        );
        assert_eq!(st("builtin/run_python", None, &g, auto), S::AlwaysChecked);
        assert_eq!(
            st("builtin/run_command", None, &g, PermissionMode::Manual),
            S::AlwaysAsks
        );
        assert_eq!(st("builtin/save_skill", None, &g, auto), S::AlwaysAsks);
        assert_eq!(
            hard_stop("builtin/computer", &s, false),
            Some(HARD_COMPUTER)
        );
        assert_eq!(hard_stop("sppb/sppb_save", &s, false), None);
    }
}
