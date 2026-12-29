//! Capabilities per project (Phase 49), and the one-time move of the permission settings of
//! before Phase 49 ([`Store::migrate_permissions`]).
//!
//! A chat's own levels live in its `chat_tools` (they are the "+" menu's switches too), the
//! defaults in the app settings. Every change bumps [`Store::capabilities_version`], so a
//! running reply can offer or take away tools from its next step.

use std::collections::HashMap;
use std::sync::atomic::Ordering;

use oxide_core::{
    Capability, CapabilityLevel, CapabilityScope, CapabilitySet, check_level, unit_connector,
};

use crate::{Result, Store, StoreError, now_ms};

/// Key of the app settings document (see `settings.rs`).
const APP_SETTINGS_KEY: &str = "app";

/// What [`Store::migrate_permissions`] did, for the log.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct PermissionsMigration {
    /// The settings that moved (`None`: the settings needed nothing).
    pub settings: Option<Vec<String>>,
    /// Connectors that were allowed everywhere and are trusted now.
    pub trusted: Vec<String>,
    /// Single tools that were allowed (or set to ask) everywhere and were dropped.
    pub dropped: Vec<String>,
}

impl Store {
    /// Changes whenever a chat's or a project's capabilities change.
    pub fn capabilities_version(&self) -> u64 {
        self.capabilities_version.load(Ordering::SeqCst)
    }

    pub(crate) fn capabilities_changed(&self) {
        self.capabilities_version.fetch_add(1, Ordering::SeqCst);
    }

    /// A project's own capability levels.
    pub async fn project_capabilities(
        &self,
        project_id: &str,
    ) -> Result<HashMap<Capability, CapabilityLevel>> {
        let rows: Vec<(String, String)> = sqlx::query_as(
            "SELECT capability, level FROM project_capabilities WHERE project_id = ?",
        )
        .bind(project_id)
        .fetch_all(&self.pool)
        .await?;
        Ok(rows
            .into_iter()
            .filter_map(|(c, l)| Some((Capability::parse(&c)?, CapabilityLevel::parse(&l)?)))
            .collect())
    }

    /// Sets (`Some`) or clears a project's own level of a capability.
    pub async fn set_project_capability(
        &self,
        project_id: &str,
        capability: Capability,
        level: Option<CapabilityLevel>,
    ) -> Result<()> {
        self.get_project(project_id).await?;
        match level {
            Some(level) => {
                check_level(capability, level, CapabilityScope::Project)
                    .map_err(StoreError::Invalid)?;
                sqlx::query(
                    "INSERT INTO project_capabilities (project_id, capability, level, updated_at)
                     VALUES (?, ?, ?, ?)
                     ON CONFLICT DO UPDATE SET level = excluded.level,
                                               updated_at = excluded.updated_at",
                )
                .bind(project_id)
                .bind(capability.as_str())
                .bind(level.as_str())
                .bind(now_ms())
                .execute(&self.pool)
                .await?;
            }
            None => {
                sqlx::query(
                    "DELETE FROM project_capabilities WHERE project_id = ? AND capability = ?",
                )
                .bind(project_id)
                .bind(capability.as_str())
                .execute(&self.pool)
                .await?;
            }
        }
        self.touch_template(project_id).await?;
        self.capabilities_changed();
        Ok(())
    }

    /// Everything a chat's capabilities are decided by: the defaults, its project's and its
    /// own. `conversation_id: None` gives a project's view (no chat level).
    pub async fn capability_set(
        &self,
        conversation_id: Option<&str>,
        project_id: Option<&str>,
    ) -> Result<CapabilitySet> {
        Ok(CapabilitySet {
            defaults: self.app_settings().await?.capabilities,
            project: match project_id {
                Some(p) => self.project_capabilities(p).await?,
                None => HashMap::new(),
            },
            chat: match conversation_id {
                Some(c) => self.chat_tools(c).await?.capability_map(),
                None => HashMap::new(),
            },
        })
    }

    /// Phase 49, once: settings saved before it get capability defaults (see
    /// [`oxide_core::capability::migrate_legacy_settings`]), and the "everywhere" grants go:
    /// a whole connector allowed everywhere becomes a trusted connector, single tools are
    /// dropped. Runs at every start and does nothing once done.
    pub async fn migrate_permissions(&self) -> Result<PermissionsMigration> {
        let mut out = PermissionsMigration::default();
        let raw: Option<String> = sqlx::query_scalar("SELECT value FROM settings WHERE key = ?")
            .bind(APP_SETTINGS_KEY)
            .fetch_optional(&self.pool)
            .await?;
        if let Some(raw) = &raw
            && let Ok(mut doc) = serde_json::from_str::<serde_json::Value>(raw)
            && let Some(log) = oxide_core::capability::migrate_legacy_settings(&mut doc)
        {
            sqlx::query("UPDATE settings SET value = ?, updated_at = ? WHERE key = ?")
                .bind(doc.to_string())
                .bind(now_ms())
                .bind(APP_SETTINGS_KEY)
                .execute(&self.pool)
                .await?;
            out.settings = Some(log);
        }
        let old: Vec<(String, String)> =
            sqlx::query_as("SELECT unit, state FROM tool_grants ORDER BY created_at, rowid")
                .fetch_all(&self.pool)
                .await?;
        if !old.is_empty() {
            for (unit, state) in &old {
                match unit_connector(unit) {
                    Some(server) if state == "allowed" => out.trusted.push(server.to_owned()),
                    _ => out.dropped.push(format!("{unit} ({state})")),
                }
            }
            if !out.trusted.is_empty() {
                let mut settings = self.app_settings().await?;
                for s in &out.trusted {
                    if !settings.tools.trusted_connectors.contains(s) {
                        settings.tools.trusted_connectors.push(s.clone());
                    }
                }
                self.save_app_settings(settings).await?;
            }
            sqlx::query("DELETE FROM tool_grants")
                .execute(&self.pool)
                .await?;
            self.grants_changed();
        }
        if let Some(log) = &out.settings {
            tracing::info!("Phase 49 moved the permission settings: {}", log.join("; "));
        }
        if !out.trusted.is_empty() {
            tracing::info!(
                "connectors allowed everywhere are trusted now: {}",
                out.trusted.join(", ")
            );
        }
        for d in &out.dropped {
            tracing::info!("dropped a tool grant for every chat (Phase 49): {d}");
        }
        Ok(out)
    }
}

#[cfg(test)]
mod tests {
    use oxide_core::{
        Capability, CapabilityLevel, CapabilitySource, ChatTools, NewProject, StartConversation,
    };

    use crate::Store;
    use crate::test_util::store;

    #[tokio::test]
    async fn project_levels_resolve_under_the_chat_and_go_with_the_project() {
        let s = store().await;
        let p = s
            .create_project(NewProject {
                name: "Emberfall".into(),
                description: String::new(),
            })
            .await
            .expect("project");
        let (c, _) = s
            .start_conversation(StartConversation {
                text: "hi".into(),
                model: "p/m".into(),
                project_id: Some(p.id.clone()),
                attachments: vec![],
                folders: vec![],
                tools: None,
                game_id: None,
            })
            .await
            .expect("chat");
        let v0 = s.capabilities_version();
        s.set_project_capability(&p.id, Capability::Shell, Some(CapabilityLevel::Full))
            .await
            .expect("full");
        assert!(s.capabilities_version() > v0);
        // On isn't a shell level; unknown projects are refused.
        assert!(
            s.set_project_capability(&p.id, Capability::Shell, Some(CapabilityLevel::On))
                .await
                .is_err()
        );
        assert!(
            s.set_project_capability("nope", Capability::Web, None)
                .await
                .is_err()
        );
        let set = s
            .capability_set(Some(&c.id), Some(&p.id))
            .await
            .expect("set");
        let r = set.resolve(Capability::Shell);
        assert_eq!(
            (r.level, r.source),
            (CapabilityLevel::Full, CapabilitySource::Project)
        );
        assert_eq!(set.level(Capability::Python), CapabilityLevel::Off);
        // The chat's own Off wins.
        let mut t = ChatTools::default();
        t.set_capability(Capability::Shell, Some(CapabilityLevel::Off));
        s.set_chat_tools(&c.id, &t).await.expect("chat");
        let set = s
            .capability_set(Some(&c.id), Some(&p.id))
            .await
            .expect("set");
        assert_eq!(
            set.resolve(Capability::Shell).source,
            CapabilitySource::Chat
        );
        // Clearing, and the project going away.
        s.set_project_capability(&p.id, Capability::Shell, None)
            .await
            .expect("clear");
        assert!(s.project_capabilities(&p.id).await.expect("map").is_empty());
        s.set_project_capability(&p.id, Capability::Python, Some(CapabilityLevel::Limited))
            .await
            .expect("limited");
        s.delete_project(&p.id).await.expect("deleted");
        assert!(s.project_capabilities(&p.id).await.expect("map").is_empty());
    }

    #[tokio::test]
    async fn old_settings_and_everywhere_grants_move_once() {
        let s = Store::open_in_memory().await.expect("store");
        sqlx::query("INSERT INTO settings (key, value, updated_at) VALUES ('app', ?, 0)")
            .bind(
                r#"{"shell":{"enabled":true},"chrome":{"enabled":true,"ask":true},
                   "tools":{"askBeforeWeb":true,"defaultMode":"manual"}}"#,
            )
            .execute(&s.pool)
            .await
            .expect("old settings");
        for (unit, state) in [
            ("sppb/*", "allowed"),
            ("joomla/*", "ask"),
            ("builtin/open_preview", "allowed"),
        ] {
            sqlx::query("INSERT INTO tool_grants (unit, state, created_at) VALUES (?, ?, 0)")
                .bind(unit)
                .bind(state)
                .execute(&s.pool)
                .await
                .expect("grant");
        }
        let out = s.migrate_permissions().await.expect("moved");
        assert!(out.settings.is_some());
        assert_eq!(out.trusted, vec!["sppb".to_owned()]);
        assert_eq!(
            out.dropped,
            vec![
                "joomla/* (ask)".to_owned(),
                "builtin/open_preview (allowed)".to_owned()
            ]
        );
        let settings = s.app_settings().await.expect("settings");
        assert_eq!(settings.capabilities.chrome, CapabilityLevel::On);
        assert_eq!(settings.capabilities.shell, CapabilityLevel::Off);
        assert_eq!(
            settings.tools.default_mode,
            oxide_core::PermissionMode::Auto
        );
        assert_eq!(settings.tools.always_ask, vec!["web_search", "web_fetch"]);
        assert_eq!(settings.tools.trusted_connectors, vec!["sppb"]);
        let left: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM tool_grants")
            .fetch_one(&s.pool)
            .await
            .expect("count");
        assert_eq!(left, 0);
        // Once only: a second run changes nothing.
        let again = s.migrate_permissions().await.expect("again");
        assert_eq!(again, super::PermissionsMigration::default());
        // A new install has nothing to move.
        let fresh = Store::open_in_memory().await.expect("store");
        assert_eq!(
            fresh.migrate_permissions().await.expect("fresh"),
            super::PermissionsMigration::default()
        );
    }
}
