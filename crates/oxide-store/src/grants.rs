//! Tool grants per chat, per project and everywhere (Phase 35).
//!
//! A chat's grants live in `chat_tool_grants` (the "Allow always for this chat" table, which
//! now has a state), a project's in `project_tool_grants`, everyone's in `tool_grants`. Every
//! change bumps [`Store::grants_version`], so the agent can drop grants it cached.

use std::collections::HashMap;
use std::sync::atomic::Ordering;

use oxide_core::{GrantLevel, GrantSet, GrantState, ToolGrant, valid_unit};

use crate::{Result, Store, StoreError, now_ms};

/// Where a grant is saved.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum GrantScope<'a> {
    /// One chat (its id).
    Chat(&'a str),
    /// Every chat of a project (its id).
    Project(&'a str),
    Everywhere,
}

impl GrantScope<'_> {
    pub fn level(&self) -> GrantLevel {
        match self {
            GrantScope::Chat(_) => GrantLevel::Chat,
            GrantScope::Project(_) => GrantLevel::Project,
            GrantScope::Everywhere => GrantLevel::Everywhere,
        }
    }
}

type Row = (String, String, i64);

fn to_grants(rows: Vec<Row>, level: GrantLevel) -> Vec<ToolGrant> {
    rows.into_iter()
        .filter_map(|(unit, state, created_at)| {
            Some(ToolGrant {
                unit,
                level,
                state: GrantState::parse(&state)?,
                created_at,
            })
        })
        .collect()
}

fn to_map(grants: Vec<ToolGrant>) -> HashMap<String, GrantState> {
    grants.into_iter().map(|g| (g.unit, g.state)).collect()
}

impl Store {
    /// Changes whenever any tool grant changes.
    pub fn grants_version(&self) -> u64 {
        self.grants_version.load(Ordering::SeqCst)
    }

    pub(crate) fn grants_changed(&self) {
        self.grants_version.fetch_add(1, Ordering::SeqCst);
    }

    /// The grants on one level, oldest first.
    pub async fn tool_grants(&self, scope: GrantScope<'_>) -> Result<Vec<ToolGrant>> {
        let rows: Vec<Row> =
            match scope {
                GrantScope::Chat(id) => {
                    sqlx::query_as(
                        "SELECT tool_key, state, created_at FROM chat_tool_grants
                     WHERE conversation_id = ? ORDER BY created_at, rowid",
                    )
                    .bind(id)
                    .fetch_all(&self.pool)
                    .await?
                }
                GrantScope::Project(id) => {
                    sqlx::query_as(
                        "SELECT unit, state, created_at FROM project_tool_grants
                     WHERE project_id = ? ORDER BY created_at, rowid",
                    )
                    .bind(id)
                    .fetch_all(&self.pool)
                    .await?
                }
                GrantScope::Everywhere => sqlx::query_as(
                    "SELECT unit, state, created_at FROM tool_grants ORDER BY created_at, rowid",
                )
                .fetch_all(&self.pool)
                .await?,
            };
        Ok(to_grants(rows, scope.level()))
    }

    /// Everything a chat's tool calls are decided by: its own grants, its project's (when it
    /// is in one) and everyone's.
    pub async fn grant_set(
        &self,
        conversation_id: &str,
        project_id: Option<&str>,
    ) -> Result<GrantSet> {
        Ok(GrantSet {
            chat: to_map(self.tool_grants(GrantScope::Chat(conversation_id)).await?),
            project: match project_id {
                Some(p) => to_map(self.tool_grants(GrantScope::Project(p)).await?),
                None => HashMap::new(),
            },
            everywhere: to_map(self.tool_grants(GrantScope::Everywhere).await?),
        })
    }

    /// Sets a unit's state on one level, or clears it (`None`).
    pub async fn set_tool_grant(
        &self,
        scope: GrantScope<'_>,
        unit: &str,
        state: Option<GrantState>,
    ) -> Result<()> {
        let unit = unit.trim();
        if !valid_unit(unit) {
            return Err(StoreError::Invalid(format!(
                "“{unit}” isn't a tool (server/tool) or a connector (server/*)"
            )));
        }
        if unit == oxide_core::ALL_TOOLS_UNIT && scope == GrantScope::Everywhere {
            return Err(StoreError::Invalid(
                "all tools can be allowed for a chat or a project, not everywhere".into(),
            ));
        }
        match scope {
            GrantScope::Chat(id) => {
                self.get_conversation(id).await?;
            }
            GrantScope::Project(id) => {
                self.get_project(id).await?;
            }
            GrantScope::Everywhere => {}
        }
        let now = now_ms();
        match (scope, state) {
            (GrantScope::Chat(id), Some(s)) => {
                sqlx::query(
                    "INSERT INTO chat_tool_grants (conversation_id, tool_key, created_at, state)
                     VALUES (?, ?, ?, ?)
                     ON CONFLICT DO UPDATE SET state = excluded.state",
                )
                .bind(id)
                .bind(unit)
                .bind(now)
                .bind(s.as_str())
                .execute(&self.pool)
                .await?;
            }
            (GrantScope::Chat(id), None) => {
                sqlx::query(
                    "DELETE FROM chat_tool_grants WHERE conversation_id = ? AND tool_key = ?",
                )
                .bind(id)
                .bind(unit)
                .execute(&self.pool)
                .await?;
            }
            (GrantScope::Project(id), Some(s)) => {
                sqlx::query(
                    "INSERT INTO project_tool_grants (project_id, unit, state, created_at)
                     VALUES (?, ?, ?, ?)
                     ON CONFLICT DO UPDATE SET state = excluded.state",
                )
                .bind(id)
                .bind(unit)
                .bind(s.as_str())
                .bind(now)
                .execute(&self.pool)
                .await?;
            }
            (GrantScope::Project(id), None) => {
                sqlx::query("DELETE FROM project_tool_grants WHERE project_id = ? AND unit = ?")
                    .bind(id)
                    .bind(unit)
                    .execute(&self.pool)
                    .await?;
            }
            (GrantScope::Everywhere, Some(s)) => {
                sqlx::query(
                    "INSERT INTO tool_grants (unit, state, created_at) VALUES (?, ?, ?)
                     ON CONFLICT DO UPDATE SET state = excluded.state",
                )
                .bind(unit)
                .bind(s.as_str())
                .bind(now)
                .execute(&self.pool)
                .await?;
            }
            (GrantScope::Everywhere, None) => {
                sqlx::query("DELETE FROM tool_grants WHERE unit = ?")
                    .bind(unit)
                    .execute(&self.pool)
                    .await?;
            }
        }
        self.grants_changed();
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use oxide_core::{GrantLevel, GrantState, NewProject, StartConversation};

    use super::GrantScope;
    use crate::test_util::store;

    async fn chat(store: &crate::Store, project: Option<&str>) -> String {
        let (c, _) = store
            .start_conversation(StartConversation {
                text: "hi".into(),
                model: "p/m".into(),
                project_id: project.map(str::to_owned),
                attachments: vec![],
                folders: vec![],
                tools: None,
            })
            .await
            .expect("chat");
        c.id
    }

    #[tokio::test]
    async fn grants_on_every_level_round_trip_and_bump_the_version() {
        let s = store().await;
        let p = s
            .create_project(NewProject {
                name: "Site".into(),
                description: String::new(),
            })
            .await
            .expect("project");
        let c = chat(&s, Some(&p.id)).await;
        let v0 = s.grants_version();
        s.set_tool_grant(
            GrantScope::Project(&p.id),
            "sppb/*",
            Some(GrantState::Allowed),
        )
        .await
        .expect("project");
        s.set_tool_grant(
            GrantScope::Chat(&c),
            "sppb/sppb_delete",
            Some(GrantState::Ask),
        )
        .await
        .expect("chat");
        s.set_tool_grant(
            GrantScope::Everywhere,
            "builtin/web_fetch",
            Some(GrantState::Allowed),
        )
        .await
        .expect("everywhere");
        assert!(s.grants_version() >= v0 + 3);

        let set = s.grant_set(&c, Some(&p.id)).await.expect("set");
        assert_eq!(set.project.get("sppb/*"), Some(&GrantState::Allowed));
        assert_eq!(set.chat.get("sppb/sppb_delete"), Some(&GrantState::Ask));
        assert_eq!(
            set.everywhere.get("builtin/web_fetch"),
            Some(&GrantState::Allowed)
        );
        // An Ask isn't an "Allow always" key.
        assert!(s.chat_tool_grants(&c).await.expect("keys").is_empty());

        // Changing a state replaces it; clearing removes it.
        s.set_tool_grant(
            GrantScope::Chat(&c),
            "sppb/sppb_delete",
            Some(GrantState::Allowed),
        )
        .await
        .expect("chat");
        assert_eq!(
            s.chat_tool_grants(&c).await.expect("keys"),
            vec!["sppb/sppb_delete".to_owned()]
        );
        s.set_tool_grant(GrantScope::Everywhere, "builtin/web_fetch", None)
            .await
            .expect("clear");
        let all = s.tool_grants(GrantScope::Everywhere).await.expect("list");
        assert!(all.is_empty());
        let proj = s
            .tool_grants(GrantScope::Project(&p.id))
            .await
            .expect("list");
        assert_eq!(proj.len(), 1);
        assert_eq!(proj[0].level, GrantLevel::Project);

        // All tools: for a chat or a project, never everywhere.
        s.set_tool_grant(GrantScope::Chat(&c), "*", Some(GrantState::Allowed))
            .await
            .expect("all tools");
        assert_eq!(
            s.grant_set(&c, None).await.expect("set").chat.get("*"),
            Some(&GrantState::Allowed)
        );
        assert!(
            s.set_tool_grant(GrantScope::Everywhere, "*", Some(GrantState::Allowed))
                .await
                .is_err()
        );

        // Bad units and unknown places are refused.
        assert!(
            s.set_tool_grant(
                GrantScope::Everywhere,
                "builtin/*",
                Some(GrantState::Allowed)
            )
            .await
            .is_err()
        );
        assert!(
            s.set_tool_grant(
                GrantScope::Project("nope"),
                "a/b",
                Some(GrantState::Allowed)
            )
            .await
            .is_err()
        );
    }

    #[tokio::test]
    async fn project_grants_go_with_their_project() {
        let s = store().await;
        let p = s
            .create_project(NewProject {
                name: "Site".into(),
                description: String::new(),
            })
            .await
            .expect("project");
        s.set_tool_grant(
            GrantScope::Project(&p.id),
            "sppb/*",
            Some(GrantState::Allowed),
        )
        .await
        .expect("grant");
        s.delete_project(&p.id).await.expect("delete");
        assert!(
            s.tool_grants(GrantScope::Project(&p.id))
                .await
                .expect("list")
                .is_empty()
        );
    }

    #[tokio::test]
    async fn old_chat_grants_become_allowed() {
        let s = store().await;
        let c = chat(&s, None).await;
        // A row written the way builds before Phase 35 wrote it.
        sqlx::query(
            "INSERT INTO chat_tool_grants (conversation_id, tool_key, created_at) VALUES (?, ?, 1)",
        )
        .bind(&c)
        .bind("github/create_issue")
        .execute(&s.pool)
        .await
        .expect("insert");
        let set = s.grant_set(&c, None).await.expect("set");
        assert_eq!(
            set.chat.get("github/create_issue"),
            Some(&GrantState::Allowed)
        );
        assert_eq!(
            s.chat_tool_grants(&c).await.expect("keys"),
            vec!["github/create_issue".to_owned()]
        );
    }
}
