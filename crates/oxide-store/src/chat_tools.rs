//! Per-chat tool switches (which MCP servers and tools a chat may use).

use oxide_core::ChatTools;

use crate::{Result, Store, StoreError};

impl Store {
    /// The chat's switches; everything on if none were saved. Switches saved before Phase 49
    /// for capabilities (`web_search`, `browser`, …) come back as Off capabilities.
    pub async fn chat_tools(&self, conversation_id: &str) -> Result<ChatTools> {
        let row: Option<(String,)> =
            sqlx::query_as("SELECT settings FROM chat_tools WHERE conversation_id = ?")
                .bind(conversation_id)
                .fetch_optional(&self.pool)
                .await?;
        let mut tools: ChatTools = row
            .and_then(|(json,)| serde_json::from_str(&json).ok())
            .unwrap_or_default();
        oxide_core::normalize_chat_tools(&mut tools);
        Ok(tools)
    }

    /// Saves the chat's switches (and its own capability levels; bumps
    /// [`Store::capabilities_version`]).
    pub async fn set_chat_tools(&self, conversation_id: &str, tools: &ChatTools) -> Result<()> {
        // Fails with NotFound for unknown chats rather than a foreign key error.
        self.get_conversation(conversation_id).await?;
        let mut tools = tools.clone();
        oxide_core::normalize_chat_tools(&mut tools);
        let json = serde_json::to_string(&tools).map_err(|e| StoreError::Corrupt(e.to_string()))?;
        sqlx::query(
            "INSERT INTO chat_tools (conversation_id, settings) VALUES (?, ?)
             ON CONFLICT(conversation_id) DO UPDATE SET settings = excluded.settings",
        )
        .bind(conversation_id)
        .bind(json)
        .execute(&self.pool)
        .await?;
        self.capabilities_changed();
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use oxide_core::{ChatTools, StartConversation};

    use crate::Store;

    #[tokio::test]
    async fn chat_tools_round_trip_and_cascade() {
        let store = Store::open_in_memory().await.expect("store");
        let (chat, _) = store
            .start_conversation(StartConversation {
                text: "hi".into(),
                model: "p/m".into(),
                project_id: None,
                attachments: vec![],
                folders: vec![],
                tools: None,
                game_id: None,
            })
            .await
            .expect("chat");
        assert_eq!(
            store.chat_tools(&chat.id).await.expect("tools"),
            ChatTools::default()
        );
        let t = ChatTools {
            disabled_servers: vec!["fs".into()],
            disabled_tools: vec!["web/fetch".into()],
            disabled_builtins: vec!["artifact".into()],
            capabilities: vec![oxide_core::CapabilitySetting {
                capability: oxide_core::Capability::Shell,
                level: oxide_core::CapabilityLevel::Full,
            }],
        };
        let v0 = store.capabilities_version();
        store.set_chat_tools(&chat.id, &t).await.expect("saves");
        store
            .set_chat_tools(&chat.id, &t)
            .await
            .expect("saves again");
        assert!(store.capabilities_version() > v0);
        assert_eq!(store.chat_tools(&chat.id).await.expect("tools"), t);
        assert!(store.set_chat_tools("nope", &t).await.is_err());
        store.delete_conversation(&chat.id).await.expect("deletes");
        assert_eq!(
            store.chat_tools(&chat.id).await.expect("tools"),
            ChatTools::default()
        );
    }

    #[tokio::test]
    async fn switches_chosen_before_the_chat_existed_are_saved_with_it() {
        let store = Store::open_in_memory().await.expect("store");
        let t = ChatTools {
            disabled_builtins: vec!["browser".into()],
            ..ChatTools::default()
        };
        let (chat, _) = store
            .start_conversation(StartConversation {
                text: "hi".into(),
                model: "p/m".into(),
                project_id: None,
                attachments: vec![],
                folders: vec![],
                tools: Some(t.clone()),
                game_id: None,
            })
            .await
            .expect("chat");
        // The browser switch of before Phase 49 is an Off capability now.
        let mut want = t.clone();
        want.set_capability(
            oxide_core::Capability::Browser,
            Some(oxide_core::CapabilityLevel::Off),
        );
        assert!(want.disabled_builtins.is_empty());
        assert_eq!(store.chat_tools(&chat.id).await.expect("tools"), want);
    }
}
