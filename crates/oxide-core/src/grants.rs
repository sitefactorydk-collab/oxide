//! Tool grants (Phase 35): which tools may run without asking, per chat, per project or
//! everywhere, and which setting wins.
//!
//! A grant's **unit** is one tool (`server/tool` or `builtin/<name>`, the key of "Allow always
//! for this chat") or every tool of one connector (`server/*`). Each unit has a **state** per
//! **level**: Allowed, Ask (an explicit "no" that overrides broader grants), or nothing.
//! [`grant_for`] resolves them: the narrowest level that says something wins (chat, then
//! project, then everywhere), and within a level the tool's own setting beats its connector's,
//! which beats **all tools** (`*`, chat and project only; Phase 35 follow-up).

use std::collections::HashMap;

use serde::{Deserialize, Serialize};
use specta::Type;

use crate::PermissionMode;

/// What a unit is set to on one level.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub enum GrantState {
    /// Runs without an approval card (Manual) and without the safety check (Auto).
    Allowed,
    /// An explicit "no": broader grants don't apply, the tool is asked or checked as usual.
    Ask,
}

impl GrantState {
    /// The value stored in the database.
    pub fn as_str(self) -> &'static str {
        match self {
            GrantState::Allowed => "allowed",
            GrantState::Ask => "ask",
        }
    }

    pub fn parse(s: &str) -> Option<Self> {
        match s {
            "allowed" => Some(GrantState::Allowed),
            "ask" => Some(GrantState::Ask),
            _ => None,
        }
    }
}

/// Where a grant applies, narrowest first.
#[derive(
    Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize, Type,
)]
#[serde(rename_all = "camelCase")]
pub enum GrantLevel {
    /// This chat only.
    Chat,
    /// Every chat in the chat's project.
    Project,
    /// Every chat.
    Everywhere,
}

/// One saved grant.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct ToolGrant {
    /// `server/tool`, `builtin/<name>` or a whole connector `server/*`.
    pub unit: String,
    pub level: GrantLevel,
    pub state: GrantState,
    pub created_at: i64,
}

/// Which grant decides a tool, and from where.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct ResolvedGrant {
    pub state: GrantState,
    pub level: GrantLevel,
    /// Set for the whole connector (`server/*`), not the tool itself.
    pub connector: bool,
    /// Set for all tools (`*`), not the tool or its connector.
    pub all_tools: bool,
}

/// One unit's state on each level.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct LevelStates {
    pub chat: Option<GrantState>,
    pub project: Option<GrantState>,
    pub everywhere: Option<GrantState>,
}

/// The grants a chat sees: its own, its project's (empty outside a project) and everyone's.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct GrantSet {
    pub chat: HashMap<String, GrantState>,
    pub project: HashMap<String, GrantState>,
    pub everywhere: HashMap<String, GrantState>,
}

impl GrantSet {
    fn level(&self, level: GrantLevel) -> &HashMap<String, GrantState> {
        match level {
            GrantLevel::Chat => &self.chat,
            GrantLevel::Project => &self.project,
            GrantLevel::Everywhere => &self.everywhere,
        }
    }

    /// A unit's state on each level.
    pub fn states(&self, unit: &str) -> LevelStates {
        LevelStates {
            chat: self.chat.get(unit).copied(),
            project: self.project.get(unit).copied(),
            everywhere: self.everywhere.get(unit).copied(),
        }
    }
}

/// The unit for every tool, used now or later (chat and project levels only).
pub const ALL_TOOLS_UNIT: &str = "*";

/// Whether [`ALL_TOOLS_UNIT`] covers a tool: everything but media generation, which can cost
/// money and is allowed one tool at a time. (Tools that always ask are left out elsewhere.)
pub fn all_tools_cover(tool_key: &str) -> bool {
    !tool_key.starts_with("builtin/generate_")
}

/// The unit for every tool of a connector.
pub fn connector_unit(server: &str) -> String {
    format!("{server}/*")
}

/// The connector of a `server/*` unit.
pub fn unit_connector(unit: &str) -> Option<&str> {
    unit.strip_suffix("/*").filter(|s| !s.is_empty())
}

/// The connector of a tool key (`server/tool`); `None` for built-ins (`builtin/…`) and keys
/// without a server.
pub fn key_connector(tool_key: &str) -> Option<&str> {
    match tool_key.split_once('/') {
        Some(("builtin", _)) | None => None,
        Some((s, t)) if !s.is_empty() && !t.is_empty() => Some(s),
        Some(_) => None,
    }
}

/// Whether a unit can be saved: a tool key `a/b` or a connector `a/*` (not `builtin/*`), with
/// no control characters and at most 300 characters.
pub fn valid_unit(unit: &str) -> bool {
    if unit == ALL_TOOLS_UNIT {
        return true;
    }
    if unit.len() > 300 || unit.chars().any(char::is_control) {
        return false;
    }
    match unit.split_once('/') {
        Some(("builtin", "*")) => false,
        Some((s, t)) => !s.trim().is_empty() && !t.trim().is_empty(),
        None => false,
    }
}

/// Which grant decides `tool_key` (of connector `server`, `None` for built-ins): the narrowest
/// level that sets the tool, its connector or all tools wins; within a level the tool's own
/// setting beats the connector's, which beats all tools (chat and project levels only, and not
/// for media generation). `None`: nothing set anywhere.
pub fn grant_for(tool_key: &str, server: Option<&str>, grants: &GrantSet) -> Option<ResolvedGrant> {
    let connector = server.map(connector_unit);
    [
        GrantLevel::Chat,
        GrantLevel::Project,
        GrantLevel::Everywhere,
    ]
    .into_iter()
    .find_map(|level| {
        let map = grants.level(level);
        if let Some(&state) = map.get(tool_key) {
            return Some(ResolvedGrant {
                state,
                level,
                connector: false,
                all_tools: false,
            });
        }
        if let Some(&state) = connector.as_ref().and_then(|c| map.get(c)) {
            return Some(ResolvedGrant {
                state,
                level,
                connector: true,
                all_tools: false,
            });
        }
        if level == GrantLevel::Everywhere || !all_tools_cover(tool_key) {
            return None;
        }
        map.get(ALL_TOOLS_UNIT).map(|&state| ResolvedGrant {
            state,
            level,
            connector: false,
            all_tools: true,
        })
    })
}

/// Everything the gear menu of one tool shows (`tool_grant_state`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct ToolGrantInfo {
    pub tool_key: String,
    /// The connector, for connector tools.
    pub server: Option<String>,
    /// The tool's own states.
    pub tool: LevelStates,
    /// Its connector's states (`server/*`), for connector tools.
    pub connector: Option<LevelStates>,
    /// What applies now (`None`: nothing set, the usual route).
    pub resolved: Option<ResolvedGrant>,
    /// Why no grant can change this tool (it always asks or is always checked).
    pub hard_stop: Option<String>,
    /// The chat's project (the "this project" level is offered only then).
    pub project_id: Option<String>,
}

/// How a tool is handled in a chat now, in a few words (Tool Checks).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub enum ToolCheckStatus {
    /// A grant lets it run (see the row's `grant.resolved`).
    Allowed,
    /// It only reads: it runs without asking anyway.
    RunsFreely,
    /// Auto sends it to the safety check.
    Checked,
    /// It shows an approval card.
    Asks,
    /// Auto always checks it, whatever is allowed (the shell, Python).
    AlwaysChecked,
    /// It always asks, whatever is allowed.
    AlwaysAsks,
}

/// One tool a chat used (Tool Checks).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct ToolCheckRow {
    /// `server/tool` or `builtin/<name>`.
    pub tool_key: String,
    pub server: Option<String>,
    pub tool: String,
    /// How many times the chat ran it.
    pub runs: u32,
    pub first_used_at: i64,
    /// Its calls in the transcript, oldest first (for the shortcut from an Auto mark).
    pub tool_use_ids: Vec<String>,
    pub status: ToolCheckStatus,
    pub grant: ToolGrantInfo,
}

/// The Tool Checks section of a chat.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct ToolChecks {
    pub mode: PermissionMode,
    /// "All tools" (`*`) on the chat and project levels.
    pub all_tools: LevelStates,
    pub project_id: Option<String>,
    pub project_name: Option<String>,
    /// Connector tools grouped by connector in order of first use, then built-in tools.
    pub rows: Vec<ToolCheckRow>,
}

#[cfg(test)]
mod tests {
    use super::*;
    use GrantLevel::*;
    use GrantState::*;

    fn set(entries: &[(GrantLevel, &str, GrantState)]) -> GrantSet {
        let mut g = GrantSet::default();
        for (level, unit, state) in entries {
            let map = match level {
                Chat => &mut g.chat,
                Project => &mut g.project,
                Everywhere => &mut g.everywhere,
            };
            map.insert((*unit).to_owned(), *state);
        }
        g
    }

    /// A case of the table: its name, the grants set, and what should apply.
    type Case<'a> = (
        &'a str,
        Vec<(GrantLevel, &'a str, GrantState)>,
        Option<ResolvedGrant>,
    );

    fn r(state: GrantState, level: GrantLevel, connector: bool) -> Option<ResolvedGrant> {
        Some(ResolvedGrant {
            state,
            level,
            connector,
            all_tools: false,
        })
    }

    fn all(state: GrantState, level: GrantLevel) -> Option<ResolvedGrant> {
        Some(ResolvedGrant {
            state,
            level,
            connector: false,
            all_tools: true,
        })
    }

    #[test]
    fn the_narrowest_level_wins_and_a_tool_beats_its_connector() {
        let tool = "sppb/sppb_delete";
        let srv = Some("sppb");
        let cases: Vec<Case<'_>> = vec![
            ("nothing set", vec![], None),
            (
                "everywhere tool",
                vec![(Everywhere, tool, Allowed)],
                r(Allowed, Everywhere, false),
            ),
            (
                "project connector",
                vec![(Project, "sppb/*", Allowed)],
                r(Allowed, Project, true),
            ),
            (
                "project beats everywhere",
                vec![(Everywhere, tool, Allowed), (Project, tool, Ask)],
                r(Ask, Project, false),
            ),
            (
                "chat Ask overrides a project connector grant",
                vec![(Project, "sppb/*", Allowed), (Chat, tool, Ask)],
                r(Ask, Chat, false),
            ),
            (
                "a narrower connector beats a broader tool",
                vec![(Everywhere, tool, Ask), (Project, "sppb/*", Allowed)],
                r(Allowed, Project, true),
            ),
            (
                "within a level the tool beats the connector",
                vec![(Project, "sppb/*", Allowed), (Project, tool, Ask)],
                r(Ask, Project, false),
            ),
            (
                "another connector doesn't count",
                vec![(Chat, "joomla/*", Allowed)],
                None,
            ),
            (
                "all tools, for the project",
                vec![(Project, "*", Allowed)],
                all(Allowed, Project),
            ),
            (
                "a connector beats all tools within a level",
                vec![(Chat, "*", Allowed), (Chat, "sppb/*", Ask)],
                r(Ask, Chat, true),
            ),
            (
                "chat all tools beats a project tool",
                vec![(Project, tool, Ask), (Chat, "*", Allowed)],
                all(Allowed, Chat),
            ),
            (
                "a chat Ask on all tools beats a project connector",
                vec![(Project, "sppb/*", Allowed), (Chat, "*", Ask)],
                all(Ask, Chat),
            ),
            (
                "all tools doesn't apply everywhere",
                vec![(Everywhere, "*", Allowed)],
                None,
            ),
            (
                "another tool doesn't count",
                vec![(Chat, "sppb/sppb_save", Allowed)],
                None,
            ),
        ];
        for (name, entries, want) in cases {
            assert_eq!(grant_for(tool, srv, &set(&entries)), want, "{name}");
        }
        // Built-ins have no connector unit.
        let g = set(&[
            (Everywhere, "builtin/*", Allowed),
            (Project, "builtin/web_fetch", Allowed),
        ]);
        assert_eq!(
            grant_for("builtin/web_fetch", None, &g),
            r(Allowed, Project, false)
        );
        assert_eq!(grant_for("builtin/web_search", None, &g), None);
        // All tools covers built-ins, but not media generation.
        let g = set(&[(Chat, "*", Allowed)]);
        assert_eq!(
            grant_for("builtin/web_search", None, &g),
            all(Allowed, Chat)
        );
        assert_eq!(grant_for("builtin/generate_video", None, &g), None);
    }

    #[test]
    fn units_and_keys() {
        assert_eq!(connector_unit("sppb"), "sppb/*");
        assert_eq!(unit_connector("sppb/*"), Some("sppb"));
        assert_eq!(unit_connector("sppb/x"), None);
        assert_eq!(key_connector("sppb/x"), Some("sppb"));
        assert_eq!(key_connector("builtin/run_python"), None);
        assert!(valid_unit("sppb/*"));
        assert!(valid_unit("builtin/web_fetch"));
        assert!(!valid_unit("builtin/*"));
        assert!(valid_unit("*"));
        assert!(!valid_unit("nothing"));
        assert!(!valid_unit("/x"));
        assert!(!valid_unit("a/\n"));
        for s in [Allowed, Ask] {
            assert_eq!(GrantState::parse(s.as_str()), Some(s));
        }
        let g = set(&[(Chat, "a/b", Allowed), (Everywhere, "a/b", Ask)]);
        assert_eq!(
            g.states("a/b"),
            LevelStates {
                chat: Some(Allowed),
                project: None,
                everywhere: Some(Ask)
            }
        );
    }
}
