//! The sidebar's Pinned section: projects and chats share one order (`pin_order`, lowest first).

use oxide_core::{Conversation, PinKind, PinRef, Project};

use crate::{Result, Store, StoreError};

impl Store {
    /// The next free place at the end of the Pinned section.
    async fn next_pin_order(&self) -> Result<i64> {
        let max: Option<i64> = sqlx::query_scalar(
            "SELECT MAX(o) FROM (
                 SELECT MAX(pin_order) AS o FROM projects
                 UNION ALL
                 SELECT MAX(pin_order) AS o FROM conversations
             )",
        )
        .fetch_one(&self.pool)
        .await?;
        Ok(max.map_or(0, |m| m + 1))
    }

    /// Pins a project at the end of the Pinned section, or unpins it. Pinning a pinned project
    /// keeps its place. Doesn't bump `updated_at`.
    pub async fn set_project_pinned(&self, id: &str, pinned: bool) -> Result<Project> {
        let current = self.get_project(id).await?;
        if pinned == current.pin_order.is_some() {
            return Ok(current);
        }
        let order = if pinned {
            Some(self.next_pin_order().await?)
        } else {
            None
        };
        sqlx::query("UPDATE projects SET pin_order = ? WHERE id = ?")
            .bind(order)
            .bind(id)
            .execute(&self.pool)
            .await?;
        self.get_project(id).await
    }

    /// Pins a chat at the end of the Pinned section, or unpins it. Pinning a pinned chat keeps
    /// its place. Doesn't bump `updated_at`, so the chat keeps its place in Recents.
    pub async fn set_conversation_pinned(&self, id: &str, pinned: bool) -> Result<Conversation> {
        let current = self.get_conversation(id).await?;
        if pinned == current.pin_order.is_some() {
            return Ok(current);
        }
        let order = if pinned {
            Some(self.next_pin_order().await?)
        } else {
            None
        };
        sqlx::query("UPDATE conversations SET pin_order = ? WHERE id = ?")
            .bind(order)
            .bind(id)
            .execute(&self.pool)
            .await?;
        self.get_conversation(id).await
    }

    /// Saves a new order for the Pinned section: `order` lists pinned rows top to bottom. Rows
    /// that aren't pinned are refused; pinned rows left out (an archived project, say) keep
    /// their relative place after the listed ones.
    pub async fn reorder_pins(&self, order: &[PinRef]) -> Result<()> {
        let mut tx = self.pool.begin().await?;
        let rows: Vec<(String, String, i64)> = sqlx::query_as(
            "SELECT 'project', id, pin_order FROM projects WHERE pin_order IS NOT NULL
             UNION ALL
             SELECT 'chat', id, pin_order FROM conversations WHERE pin_order IS NOT NULL
             ORDER BY 3",
        )
        .fetch_all(&mut *tx)
        .await?;
        let key = |kind: PinKind, id: &str| {
            let k = match kind {
                PinKind::Project => "project",
                PinKind::Chat => "chat",
            };
            format!("{k}:{id}")
        };
        let pinned: Vec<String> = rows.iter().map(|(k, id, _)| format!("{k}:{id}")).collect();
        let mut listed: Vec<String> = Vec::with_capacity(order.len());
        for p in order {
            let k = key(p.kind, &p.id);
            if !pinned.contains(&k) {
                return Err(StoreError::Invalid(format!("{k} isn't pinned")));
            }
            if !listed.contains(&k) {
                listed.push(k);
            }
        }
        let rest: Vec<String> = pinned.into_iter().filter(|k| !listed.contains(k)).collect();
        listed.extend(rest);
        for (i, k) in listed.iter().enumerate() {
            let (kind, id) = k.split_once(':').unwrap_or(("chat", k.as_str()));
            let table = if kind == "project" {
                "projects"
            } else {
                "conversations"
            };
            sqlx::query(&format!("UPDATE {table} SET pin_order = ? WHERE id = ?"))
                .bind(i64::try_from(i).unwrap_or(i64::MAX))
                .bind(id)
                .execute(&mut *tx)
                .await?;
        }
        tx.commit().await?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use oxide_core::{NewProject, PinKind, PinRef, StartConversation};

    use crate::test_util::store;

    fn chat(text: &str) -> StartConversation {
        StartConversation {
            text: text.into(),
            model: "anthropic/sonnet".into(),
            project_id: None,
            attachments: Vec::new(),
            folders: vec![],
            tools: None,
            game_id: None,
        }
    }

    #[tokio::test]
    async fn projects_and_chats_share_one_order() {
        let s = store().await;
        let a = s
            .create_project(NewProject {
                name: "A".into(),
                description: String::new(),
            })
            .await
            .expect("creates");
        let (c, _) = s.start_conversation(chat("hello")).await.expect("starts");
        let b = s
            .create_project(NewProject {
                name: "B".into(),
                description: String::new(),
            })
            .await
            .expect("creates");

        let a = s.set_project_pinned(&a.id, true).await.expect("pins");
        let c = s.set_conversation_pinned(&c.id, true).await.expect("pins");
        let b = s.set_project_pinned(&b.id, true).await.expect("pins");
        assert_eq!(
            (a.pin_order, c.pin_order, b.pin_order),
            (Some(0), Some(1), Some(2))
        );
        // Pinning again keeps the place; pinning doesn't touch updated_at.
        let again = s.set_project_pinned(&a.id, true).await.expect("pins");
        assert_eq!(again.pin_order, Some(0));
        assert_eq!(again.updated_at, a.updated_at);

        // B to the top; the chat, left out, keeps its place after the listed rows.
        s.reorder_pins(&[
            PinRef {
                kind: PinKind::Project,
                id: b.id.clone(),
            },
            PinRef {
                kind: PinKind::Project,
                id: a.id.clone(),
            },
        ])
        .await
        .expect("reorders");
        let b = s.get_project(&b.id).await.expect("loads");
        let a = s.get_project(&a.id).await.expect("loads");
        let c = s.get_conversation(&c.id).await.expect("loads");
        assert_eq!(
            (b.pin_order, a.pin_order, c.pin_order),
            (Some(0), Some(1), Some(2))
        );

        // Unpinning clears it; a row that isn't pinned can't be ordered.
        let a = s.set_project_pinned(&a.id, false).await.expect("unpins");
        assert_eq!(a.pin_order, None);
        let err = s
            .reorder_pins(&[PinRef {
                kind: PinKind::Project,
                id: a.id.clone(),
            }])
            .await;
        assert!(err.is_err());
        // A new pin goes to the end.
        let a = s.set_project_pinned(&a.id, true).await.expect("pins");
        assert_eq!(a.pin_order, Some(3));
    }

    #[tokio::test]
    async fn archiving_keeps_the_pin_and_the_place() {
        let s = store().await;
        let (c, _) = s.start_conversation(chat("hello")).await.expect("starts");
        let c = s.set_conversation_pinned(&c.id, true).await.expect("pins");
        let archived = s
            .set_conversation_archived(&c.id, true)
            .await
            .expect("archives");
        assert!(archived.archived);
        assert_eq!(archived.pin_order, c.pin_order);
        assert_eq!(archived.updated_at, c.updated_at);
        let back = s
            .set_conversation_archived(&c.id, false)
            .await
            .expect("unarchives");
        assert!(!back.archived);
    }

    #[tokio::test]
    async fn starred_chats_become_pinned_in_sidebar_order() {
        let s = store().await;
        let mut ids = Vec::new();
        for (i, text) in ["one", "two", "three"].into_iter().enumerate() {
            let (c, _) = s.start_conversation(chat(text)).await.expect("starts");
            sqlx::query("UPDATE conversations SET updated_at = ?, starred = ? WHERE id = ?")
                .bind(1000 + i64::try_from(i).expect("small"))
                .bind(text != "two")
                .bind(&c.id)
                .execute(&s.pool)
                .await
                .expect("updates");
            ids.push(c.id);
        }
        // The migration's own UPDATE, run again on rows starred the old way.
        let sql = include_str!("../migrations/0020_pins.sql");
        let update = &sql[sql.find("UPDATE conversations").expect("has the update")..];
        sqlx::query(update).execute(&s.pool).await.expect("runs");
        let order = |id: &str| {
            let s = &s;
            let id = id.to_owned();
            async move { s.get_conversation(&id).await.expect("loads").pin_order }
        };
        // "three" was updated last, so it was first under Starred.
        assert_eq!(order(&ids[2]).await, Some(0));
        assert_eq!(order(&ids[0]).await, Some(1));
        assert_eq!(order(&ids[1]).await, None);
    }
}
