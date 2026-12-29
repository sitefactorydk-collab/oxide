//! Per-chat folder grants, workspace options and task lists (Phase 11), and folders linked
//! to a project, which every chat in it gets (Phase 33).

use oxide_core::workspace::{MAX_CHAT_FOLDERS, MAX_PROJECT_FOLDERS, MAX_TASKS};
use oxide_core::{ChatFolder, ChatWorkspace, TaskItem, TaskList};

use crate::{Result, Store, StoreError, now_ms};

/// The last part of a path, for display (`C:\a\Photos` → `Photos`).
pub fn folder_name(path: &str) -> String {
    let trimmed = path.trim_end_matches(['/', '\\']);
    let name = trimmed.rsplit(['/', '\\']).next().unwrap_or(trimmed);
    if name.is_empty() {
        path.to_owned()
    } else {
        name.to_owned()
    }
}

pub(crate) async fn insert_folder(
    conn: &mut sqlx::SqliteConnection,
    conversation_id: &str,
    path: &str,
) -> Result<()> {
    let path = path.trim();
    if path.is_empty() {
        return Err(StoreError::Invalid("the folder path is empty".into()));
    }
    let (count,): (i64,) =
        sqlx::query_as("SELECT COUNT(*) FROM chat_folders WHERE conversation_id = ? AND path <> ?")
            .bind(conversation_id)
            .bind(path)
            .fetch_one(&mut *conn)
            .await?;
    if usize::try_from(count).unwrap_or(usize::MAX) >= MAX_CHAT_FOLDERS {
        return Err(StoreError::Invalid(format!(
            "a chat can have at most {MAX_CHAT_FOLDERS} folders"
        )));
    }
    sqlx::query(
        "INSERT INTO chat_folders (conversation_id, path, name, added_at) VALUES (?, ?, ?, ?)
         ON CONFLICT(conversation_id, path) DO NOTHING",
    )
    .bind(conversation_id)
    .bind(path)
    .bind(folder_name(path))
    .bind(now_ms())
    .execute(&mut *conn)
    .await?;
    Ok(())
}

fn folders_of(rows: Vec<(String, String, i64)>, from_project: bool) -> Vec<ChatFolder> {
    rows.into_iter()
        .map(|(path, name, added_at)| ChatFolder {
            path,
            name,
            added_at,
            from_project,
        })
        .collect()
}

impl Store {
    /// The chat's folders and options: its project's folders first (`from_project`), then
    /// its own, each in the order they were added. A path in both is listed once, as the
    /// project's.
    pub async fn chat_workspace(&self, conversation_id: &str) -> Result<ChatWorkspace> {
        let linked: Vec<(String, String, i64)> = sqlx::query_as(
            "SELECT f.path, f.name, f.added_at FROM project_folders f
             JOIN conversations c ON c.project_id = f.project_id
             WHERE c.id = ? ORDER BY f.added_at, f.rowid",
        )
        .bind(conversation_id)
        .fetch_all(&self.pool)
        .await?;
        let own: Vec<(String, String, i64)> = sqlx::query_as(
            "SELECT path, name, added_at FROM chat_folders WHERE conversation_id = ?
             ORDER BY added_at, path",
        )
        .bind(conversation_id)
        .fetch_all(&self.pool)
        .await?;
        let allow: Option<(bool,)> =
            sqlx::query_as("SELECT allow_delete FROM chat_workspace WHERE conversation_id = ?")
                .bind(conversation_id)
                .fetch_optional(&self.pool)
                .await?;
        let mut folders = folders_of(linked, true);
        for f in folders_of(own, false) {
            if !folders.iter().any(|p| p.path == f.path) {
                folders.push(f);
            }
        }
        Ok(ChatWorkspace {
            folders,
            allow_delete: allow.is_some_and(|(a,)| a),
        })
    }

    /// The folders linked to a project, in the order they were linked.
    pub async fn project_folders(&self, project_id: &str) -> Result<Vec<ChatFolder>> {
        let rows: Vec<(String, String, i64)> = sqlx::query_as(
            "SELECT path, name, added_at FROM project_folders WHERE project_id = ?
             ORDER BY added_at, rowid",
        )
        .bind(project_id)
        .fetch_all(&self.pool)
        .await?;
        Ok(folders_of(rows, true))
    }

    /// Links a folder (already resolved by the caller) to a project. Linking it again
    /// changes nothing.
    pub async fn add_project_folder(
        &self,
        project_id: &str,
        path: &str,
    ) -> Result<Vec<ChatFolder>> {
        self.get_project(project_id).await?;
        let path = path.trim();
        if path.is_empty() {
            return Err(StoreError::Invalid("the folder path is empty".into()));
        }
        let (count,): (i64,) = sqlx::query_as(
            "SELECT COUNT(*) FROM project_folders WHERE project_id = ? AND path <> ?",
        )
        .bind(project_id)
        .bind(path)
        .fetch_one(&self.pool)
        .await?;
        if usize::try_from(count).unwrap_or(usize::MAX) >= MAX_PROJECT_FOLDERS {
            return Err(StoreError::Invalid(format!(
                "a project can have at most {MAX_PROJECT_FOLDERS} folders"
            )));
        }
        sqlx::query(
            "INSERT INTO project_folders (project_id, path, name, added_at) VALUES (?, ?, ?, ?)
             ON CONFLICT(project_id, path) DO NOTHING",
        )
        .bind(project_id)
        .bind(path)
        .bind(folder_name(path))
        .bind(now_ms())
        .execute(&self.pool)
        .await?;
        self.project_folders(project_id).await
    }

    /// Unlinks a folder from a project (and so from every chat in it).
    pub async fn remove_project_folder(
        &self,
        project_id: &str,
        path: &str,
    ) -> Result<Vec<ChatFolder>> {
        sqlx::query("DELETE FROM project_folders WHERE project_id = ? AND path = ?")
            .bind(project_id)
            .bind(path)
            .execute(&self.pool)
            .await?;
        // Its repository stays on GitHub.
        self.delete_app_github(&oxide_core::github_id_of_folder(project_id, path))
            .await?;
        self.project_folders(project_id).await
    }

    /// Grants a folder (already resolved by the caller). Granting it again changes nothing.
    pub async fn add_chat_folder(
        &self,
        conversation_id: &str,
        path: &str,
    ) -> Result<ChatWorkspace> {
        self.get_conversation(conversation_id).await?;
        let mut conn = self.pool.acquire().await?;
        insert_folder(&mut conn, conversation_id, path).await?;
        drop(conn);
        self.chat_workspace(conversation_id).await
    }

    pub async fn remove_chat_folder(
        &self,
        conversation_id: &str,
        path: &str,
    ) -> Result<ChatWorkspace> {
        sqlx::query("DELETE FROM chat_folders WHERE conversation_id = ? AND path = ?")
            .bind(conversation_id)
            .bind(path)
            .execute(&self.pool)
            .await?;
        self.chat_workspace(conversation_id).await
    }

    pub async fn set_chat_allow_delete(
        &self,
        conversation_id: &str,
        allow: bool,
    ) -> Result<ChatWorkspace> {
        self.get_conversation(conversation_id).await?;
        sqlx::query(
            "INSERT INTO chat_workspace (conversation_id, allow_delete) VALUES (?, ?)
             ON CONFLICT(conversation_id) DO UPDATE SET allow_delete = excluded.allow_delete",
        )
        .bind(conversation_id)
        .bind(allow)
        .execute(&self.pool)
        .await?;
        self.chat_workspace(conversation_id).await
    }

    /// The chat's task list (empty if the model never set one).
    pub async fn task_list(&self, conversation_id: &str) -> Result<TaskList> {
        let row: Option<(String, i64)> =
            sqlx::query_as("SELECT items, updated_at FROM chat_tasks WHERE conversation_id = ?")
                .bind(conversation_id)
                .fetch_optional(&self.pool)
                .await?;
        Ok(match row {
            Some((json, updated_at)) => TaskList {
                conversation_id: conversation_id.to_owned(),
                items: serde_json::from_str(&json).unwrap_or_default(),
                updated_at,
            },
            None => TaskList {
                conversation_id: conversation_id.to_owned(),
                ..TaskList::default()
            },
        })
    }

    /// Replaces the chat's task list.
    pub async fn set_task_list(
        &self,
        conversation_id: &str,
        items: &[TaskItem],
    ) -> Result<TaskList> {
        if items.len() > MAX_TASKS {
            return Err(StoreError::Invalid(format!(
                "a task list can have at most {MAX_TASKS} steps"
            )));
        }
        self.get_conversation(conversation_id).await?;
        let json = serde_json::to_string(items).map_err(|e| StoreError::Corrupt(e.to_string()))?;
        let now = now_ms();
        sqlx::query(
            "INSERT INTO chat_tasks (conversation_id, items, updated_at) VALUES (?, ?, ?)
             ON CONFLICT(conversation_id) DO UPDATE SET items = excluded.items,
             updated_at = excluded.updated_at",
        )
        .bind(conversation_id)
        .bind(json)
        .bind(now)
        .execute(&self.pool)
        .await?;
        Ok(TaskList {
            conversation_id: conversation_id.to_owned(),
            items: items.to_vec(),
            updated_at: now,
        })
    }
}

#[cfg(test)]
mod tests {
    use oxide_core::{NewProject, StartConversation, TaskItem, TaskStatus};

    use super::folder_name;
    use crate::Store;

    async fn chat(store: &Store, folders: Vec<String>) -> String {
        chat_in(store, None, folders).await
    }

    async fn chat_in(store: &Store, project_id: Option<&str>, folders: Vec<String>) -> String {
        store
            .start_conversation(StartConversation {
                text: "hi".into(),
                model: "p/m".into(),
                project_id: project_id.map(str::to_owned),
                attachments: vec![],
                folders,
                tools: None,
                game_id: None,
            })
            .await
            .expect("chat")
            .0
            .id
    }

    #[test]
    fn folder_names_are_the_last_part() {
        assert_eq!(folder_name(r"C:\AI Apps\Photos\"), "Photos");
        assert_eq!(folder_name("/home/a/docs"), "docs");
        assert_eq!(folder_name("/"), "/");
    }

    #[tokio::test]
    async fn folders_are_granted_with_the_chat_and_later() {
        let store = Store::open_in_memory().await.expect("store");
        let id = chat(&store, vec!["/data/one".into()]).await;
        let ws = store.chat_workspace(&id).await.expect("ws");
        assert_eq!(ws.folders.len(), 1);
        assert_eq!(ws.folders[0].name, "one");
        assert!(!ws.allow_delete);
        store.add_chat_folder(&id, "/data/two").await.expect("adds");
        let ws = store
            .add_chat_folder(&id, "/data/two")
            .await
            .expect("again");
        assert_eq!(ws.folders.len(), 2);
        let ws = store.set_chat_allow_delete(&id, true).await.expect("allow");
        assert!(ws.allow_delete);
        let ws = store
            .remove_chat_folder(&id, "/data/one")
            .await
            .expect("removes");
        assert_eq!(ws.folders.len(), 1);
        assert!(store.add_chat_folder("nope", "/x").await.is_err());
        assert!(store.add_chat_folder(&id, "  ").await.is_err());
        store.delete_conversation(&id).await.expect("deletes");
        assert!(
            store
                .chat_workspace(&id)
                .await
                .expect("ws")
                .folders
                .is_empty()
        );
    }

    #[tokio::test]
    async fn folder_count_is_limited() {
        let store = Store::open_in_memory().await.expect("store");
        let id = chat(&store, vec![]).await;
        for i in 0..oxide_core::workspace::MAX_CHAT_FOLDERS {
            store
                .add_chat_folder(&id, &format!("/f{i}"))
                .await
                .expect("adds");
        }
        assert!(store.add_chat_folder(&id, "/one-more").await.is_err());
        // Granting one it has again is fine.
        store.add_chat_folder(&id, "/f0").await.expect("same");
    }

    #[tokio::test]
    async fn task_lists_are_replaced_and_cascade() {
        let store = Store::open_in_memory().await.expect("store");
        let id = chat(&store, vec![]).await;
        assert!(store.task_list(&id).await.expect("list").items.is_empty());
        let items = vec![
            TaskItem {
                title: "Look".into(),
                status: TaskStatus::Done,
            },
            TaskItem {
                title: "Sort".into(),
                status: TaskStatus::InProgress,
            },
        ];
        store.set_task_list(&id, &items).await.expect("sets");
        let list = store.task_list(&id).await.expect("list");
        assert_eq!(list.items, items);
        assert_eq!(list.progress(), (1, 2));
        let many = vec![items[0].clone(); oxide_core::workspace::MAX_TASKS + 1];
        assert!(store.set_task_list(&id, &many).await.is_err());
        store.delete_conversation(&id).await.expect("deletes");
        assert!(store.task_list(&id).await.expect("list").items.is_empty());
    }

    fn paths(ws: &oxide_core::ChatWorkspace) -> Vec<(&str, bool)> {
        ws.folders
            .iter()
            .map(|f| (f.path.as_str(), f.from_project))
            .collect()
    }

    #[tokio::test]
    async fn project_folders_reach_every_chat_in_the_project() {
        let store = Store::open_in_memory().await.expect("store");
        let project = store
            .create_project(NewProject {
                name: "Site".into(),
                description: String::new(),
            })
            .await
            .expect("project")
            .id;
        let older = chat_in(
            &store,
            Some(&project),
            vec!["/own".into(), "/shared".into()],
        )
        .await;
        let outside = chat(&store, vec![]).await;

        let linked = store
            .add_project_folder(&project, "/shared")
            .await
            .expect("links");
        assert_eq!(linked.len(), 1);
        assert!(linked[0].from_project);
        assert_eq!(linked[0].name, "shared");
        store
            .add_project_folder(&project, "/code")
            .await
            .expect("links");
        // Linking again changes nothing.
        assert_eq!(
            store
                .add_project_folder(&project, "/code")
                .await
                .expect("again")
                .len(),
            2
        );

        // The project's first, then the chat's own; "/shared" only once, as the project's.
        let ws = store.chat_workspace(&older).await.expect("ws");
        assert_eq!(
            paths(&ws),
            vec![("/shared", true), ("/code", true), ("/own", false)]
        );
        let newer = chat_in(&store, Some(&project), vec![]).await;
        let ws = store.chat_workspace(&newer).await.expect("ws");
        assert_eq!(paths(&ws), vec![("/shared", true), ("/code", true)]);
        assert!(
            store
                .chat_workspace(&outside)
                .await
                .expect("ws")
                .folders
                .is_empty()
        );

        // Removing a project folder from one chat doesn't unlink it.
        let ws = store
            .remove_chat_folder(&newer, "/code")
            .await
            .expect("no-op");
        assert_eq!(ws.folders.len(), 2);

        // Unlinking: the chat's own grant of "/shared" shows again.
        store
            .remove_project_folder(&project, "/shared")
            .await
            .expect("unlinks");
        let ws = store.chat_workspace(&older).await.expect("ws");
        assert_eq!(
            paths(&ws),
            vec![("/code", true), ("/own", false), ("/shared", false)]
        );

        // Moving chats in and out.
        store
            .set_conversation_project(&newer, None)
            .await
            .expect("moves out");
        assert!(
            store
                .chat_workspace(&newer)
                .await
                .expect("ws")
                .folders
                .is_empty()
        );
        store
            .set_conversation_project(&outside, Some(&project))
            .await
            .expect("moves in");
        assert_eq!(
            paths(&store.chat_workspace(&outside).await.expect("ws")),
            vec![("/code", true)]
        );

        // Deleting the project drops its folders; the chats keep their own.
        store.delete_project(&project).await.expect("deletes");
        assert!(
            store
                .project_folders(&project)
                .await
                .expect("list")
                .is_empty()
        );
        let ws = store.chat_workspace(&older).await.expect("ws");
        assert_eq!(paths(&ws), vec![("/own", false), ("/shared", false)]);
    }

    #[tokio::test]
    async fn project_folders_are_checked_and_limited() {
        let store = Store::open_in_memory().await.expect("store");
        assert!(store.add_project_folder("nope", "/x").await.is_err());
        let project = store
            .create_project(NewProject {
                name: "P".into(),
                description: String::new(),
            })
            .await
            .expect("project")
            .id;
        assert!(store.add_project_folder(&project, "  ").await.is_err());
        for i in 0..oxide_core::workspace::MAX_PROJECT_FOLDERS {
            store
                .add_project_folder(&project, &format!("/f{i}"))
                .await
                .expect("links");
        }
        assert!(
            store
                .add_project_folder(&project, "/one-more")
                .await
                .is_err()
        );
        store
            .add_project_folder(&project, "/f0")
            .await
            .expect("same");
    }
}
