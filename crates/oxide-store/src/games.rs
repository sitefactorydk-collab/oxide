//! The shelf of games (Phase 50): where each game is and which project it belongs to. Whether
//! its folder still exists is checked by `oxide-agent`.

use oxide_core::{
    Game, GameCheckpoint, GameCheckpointSummary, GameProject, GameTemplate, MAX_GAME_TITLE_CHARS,
};

use crate::{Result, Store, StoreError, new_id, now_ms};

#[derive(sqlx::FromRow)]
struct GameRow {
    id: String,
    project_id: String,
    project_name: String,
    folder: String,
    entry: String,
    title: String,
    created_at: i64,
    last_played_at: Option<i64>,
    picture_at: Option<i64>,
    template: Option<String>,
}

impl From<GameRow> for Game {
    fn from(r: GameRow) -> Self {
        Game {
            id: r.id,
            project_id: r.project_id,
            project_name: r.project_name,
            folder: r.folder,
            entry: r.entry,
            title: r.title,
            created_at: r.created_at,
            last_played_at: r.last_played_at,
            picture_at: r.picture_at,
            template: r.template.as_deref().and_then(GameTemplate::parse),
            problem: None,
        }
    }
}

const SELECT: &str = "SELECT g.id, g.project_id, p.name AS project_name, g.folder, g.entry,
     g.title, g.created_at, g.last_played_at, g.picture_at, g.template
     FROM games g JOIN projects p ON p.id = g.project_id";

fn clean_title(title: &str) -> Result<String> {
    let t = title.split_whitespace().collect::<Vec<_>>().join(" ");
    if t.is_empty() {
        return Err(StoreError::Invalid("the game needs a title".into()));
    }
    Ok(t.chars().take(MAX_GAME_TITLE_CHARS).collect())
}

impl Store {
    /// The games on the shelf, last played (else added) first.
    pub async fn list_games(&self) -> Result<Vec<Game>> {
        let rows: Vec<GameRow> = sqlx::query_as(&format!(
            "{SELECT} ORDER BY COALESCE(g.last_played_at, g.created_at) DESC, g.title"
        ))
        .fetch_all(&self.pool)
        .await?;
        Ok(rows.into_iter().map(Into::into).collect())
    }

    pub async fn get_game(&self, id: &str) -> Result<Game> {
        let row: Option<GameRow> = sqlx::query_as(&format!("{SELECT} WHERE g.id = ?"))
            .bind(id)
            .fetch_optional(&self.pool)
            .await?;
        row.map(Into::into)
            .ok_or(StoreError::NotFound { what: "game" })
    }

    /// The game that uses `folder` (resolved), if it's on the shelf.
    pub async fn game_in_folder(&self, folder: &str) -> Result<Option<Game>> {
        let row: Option<GameRow> = sqlx::query_as(&format!("{SELECT} WHERE g.folder = ?"))
            .bind(folder)
            .fetch_optional(&self.pool)
            .await?;
        Ok(row.map(Into::into))
    }

    /// Puts a game on the shelf. `folder` is already resolved, `entry` already checked.
    pub async fn add_game(
        &self,
        project_id: &str,
        folder: &str,
        entry: &str,
        title: &str,
        template: Option<GameTemplate>,
    ) -> Result<Game> {
        self.get_project(project_id).await?;
        let title = clean_title(title)?;
        if let Some(g) = self.game_in_folder(folder).await? {
            return Err(StoreError::Invalid(format!(
                "this folder is already on the shelf as “{}”",
                g.title
            )));
        }
        let id = new_id();
        sqlx::query(
            "INSERT INTO games (id, project_id, folder, entry, title, created_at, template)
             VALUES (?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(&id)
        .bind(project_id)
        .bind(folder)
        .bind(entry)
        .bind(title)
        .bind(now_ms())
        .bind(template.map(GameTemplate::as_str))
        .execute(&self.pool)
        .await?;
        self.get_game(&id).await
    }

    pub async fn rename_game(&self, id: &str, title: &str) -> Result<Game> {
        sqlx::query("UPDATE games SET title = ? WHERE id = ?")
            .bind(clean_title(title)?)
            .bind(id)
            .execute(&self.pool)
            .await?;
        self.get_game(id).await
    }

    /// Notes that a game is played now.
    pub async fn touch_game(&self, id: &str) -> Result<Game> {
        sqlx::query("UPDATE games SET last_played_at = ? WHERE id = ?")
            .bind(now_ms())
            .bind(id)
            .execute(&self.pool)
            .await?;
        self.get_game(id).await
    }

    /// Notes that the card's picture was captured now.
    pub async fn set_game_picture_time(&self, id: &str) -> Result<()> {
        sqlx::query("UPDATE games SET picture_at = ? WHERE id = ?")
            .bind(now_ms())
            .bind(id)
            .execute(&self.pool)
            .await?;
        Ok(())
    }

    /// Takes a game off the shelf. Its folder isn't touched.
    pub async fn remove_game(&self, id: &str) -> Result<()> {
        let done = sqlx::query("DELETE FROM games WHERE id = ?")
            .bind(id)
            .execute(&self.pool)
            .await?;
        if done.rows_affected() == 0 {
            return Err(StoreError::NotFound { what: "game" });
        }
        Ok(())
    }

    /// Every folder linked to one of the user's projects, with its project; projects in use
    /// come before archived ones, the most recently updated first.
    pub async fn linked_folders(&self) -> Result<Vec<(String, GameProject)>> {
        let rows: Vec<(String, String, String)> = sqlx::query_as(
            "SELECT f.path, p.id, p.name FROM project_folders f
             JOIN projects p ON p.id = f.project_id
             WHERE p.kind = 'user' ORDER BY p.archived, p.updated_at DESC, f.path",
        )
        .fetch_all(&self.pool)
        .await?;
        Ok(rows
            .into_iter()
            .map(|(path, id, name)| (path, GameProject { id, name }))
            .collect())
    }

    // ----- Chats (Phase 51) -----

    /// The game a chat works on: the one it was started for, else its project's only game.
    pub async fn game_of_chat(&self, conversation_id: &str) -> Result<Option<Game>> {
        let rows: Vec<GameRow> = sqlx::query_as(&format!(
            "{SELECT} JOIN conversations c ON c.project_id = g.project_id AND c.id = ?1
             LEFT JOIN game_chats l ON l.conversation_id = c.id
             WHERE l.game_id IS NULL OR l.game_id = g.id
                OR NOT EXISTS (SELECT 1 FROM games o
                               WHERE o.id = l.game_id AND o.project_id = c.project_id)
             LIMIT 2"
        ))
        .bind(conversation_id)
        .fetch_all(&self.pool)
        .await?;
        let mut games = rows.into_iter().map(Game::from);
        Ok(match (games.next(), games.next()) {
            (Some(g), None) => Some(g),
            _ => None,
        })
    }

    /// The ids of a game's chats: its project's, except those started for another game.
    pub async fn game_chats(&self, game_id: &str) -> Result<Vec<String>> {
        let rows: Vec<(String,)> = sqlx::query_as(
            "SELECT c.id FROM conversations c
             JOIN games g ON g.id = ?1 AND g.project_id = c.project_id
             LEFT JOIN game_chats l ON l.conversation_id = c.id
             LEFT JOIN games o ON o.id = l.game_id AND o.project_id = c.project_id
             WHERE o.id IS NULL OR o.id = ?1
             ORDER BY c.updated_at DESC",
        )
        .bind(game_id)
        .fetch_all(&self.pool)
        .await?;
        Ok(rows.into_iter().map(|(id,)| id).collect())
    }

    /// Says which game a chat of its project is for (it was opened beside that game).
    pub async fn link_game_chat(&self, game_id: &str, conversation_id: &str) -> Result<()> {
        let done = sqlx::query(
            "INSERT INTO game_chats (conversation_id, game_id)
             SELECT c.id, g.id FROM conversations c, games g
             WHERE c.id = ? AND g.id = ? AND c.project_id = g.project_id
             ON CONFLICT(conversation_id) DO UPDATE SET game_id = excluded.game_id",
        )
        .bind(conversation_id)
        .bind(game_id)
        .execute(&self.pool)
        .await?;
        if done.rows_affected() == 0 {
            return Err(StoreError::NotFound {
                what: "chat of this game",
            });
        }
        Ok(())
    }

    // ----- Checkpoints (Phase 51) -----

    pub async fn add_game_checkpoint(
        &self,
        game_id: &str,
        label: &str,
        summary: &GameCheckpointSummary,
        manifest: &str,
    ) -> Result<GameCheckpoint> {
        let c = GameCheckpoint {
            id: new_id(),
            label: label.to_owned(),
            created_at: now_ms(),
            summary: summary.clone(),
        };
        let summary = serde_json::to_string(summary)
            .map_err(|e| StoreError::Invalid(format!("the checkpoint can't be saved: {e}")))?;
        sqlx::query(
            "INSERT INTO game_checkpoints (id, game_id, label, created_at, summary, manifest)
             VALUES (?, ?, ?, ?, ?, ?)",
        )
        .bind(&c.id)
        .bind(game_id)
        .bind(&c.label)
        .bind(c.created_at)
        .bind(summary)
        .bind(manifest)
        .execute(&self.pool)
        .await?;
        Ok(c)
    }

    /// A game's checkpoints, newest first.
    pub async fn list_game_checkpoints(&self, game_id: &str) -> Result<Vec<GameCheckpoint>> {
        let rows: Vec<CheckpointRow> = sqlx::query_as(
            "SELECT id, label, created_at, summary FROM game_checkpoints
             WHERE game_id = ? ORDER BY created_at DESC, rowid DESC",
        )
        .bind(game_id)
        .fetch_all(&self.pool)
        .await?;
        Ok(rows.into_iter().map(checkpoint).collect())
    }

    /// One checkpoint with its manifest; the newest when `id` is `None`.
    pub async fn game_checkpoint(
        &self,
        game_id: &str,
        id: Option<&str>,
    ) -> Result<Option<(GameCheckpoint, String)>> {
        let row: Option<(CheckpointRow, String)> = sqlx::query_as(
            "SELECT id, label, created_at, summary, manifest FROM game_checkpoints
             WHERE game_id = ?1 AND (?2 IS NULL OR id = ?2)
             ORDER BY created_at DESC, rowid DESC LIMIT 1",
        )
        .bind(game_id)
        .bind(id)
        .fetch_optional(&self.pool)
        .await?
        .map(
            |(id, label, created_at, summary, manifest): (String, String, i64, String, String)| {
                ((id, label, created_at, summary), manifest)
            },
        );
        Ok(row.map(|(r, m)| (checkpoint(r), m)))
    }

    /// Every manifest of a game with its checkpoint's id, oldest first.
    pub async fn game_manifests(&self, game_id: &str) -> Result<Vec<(String, String)>> {
        Ok(sqlx::query_as(
            "SELECT id, manifest FROM game_checkpoints
             WHERE game_id = ? ORDER BY created_at, rowid",
        )
        .bind(game_id)
        .fetch_all(&self.pool)
        .await?)
    }

    pub async fn remove_game_checkpoints(&self, ids: &[String]) -> Result<()> {
        for id in ids {
            sqlx::query("DELETE FROM game_checkpoints WHERE id = ?")
                .bind(id)
                .execute(&self.pool)
                .await?;
        }
        Ok(())
    }
}

type CheckpointRow = (String, String, i64, String);

fn checkpoint((id, label, created_at, summary): CheckpointRow) -> GameCheckpoint {
    GameCheckpoint {
        id,
        label,
        created_at,
        summary: serde_json::from_str(&summary).unwrap_or_default(),
    }
}

#[cfg(test)]
mod tests {
    use oxide_core::NewProject;

    use super::*;
    use crate::test_util::store;

    async fn project(s: &Store, name: &str) -> String {
        s.create_project(NewProject {
            name: name.into(),
            description: String::new(),
        })
        .await
        .expect("creates")
        .id
    }

    #[tokio::test]
    async fn games_are_added_renamed_played_and_removed() {
        let s = store().await;
        let p = project(&s, "Emberfall").await;
        let g = s
            .add_game(&p, "/games/ember", "index.html", "  Ember \n fall ", None)
            .await
            .expect("adds");
        assert_eq!(g.title, "Ember fall");
        assert_eq!(g.project_name, "Emberfall");
        assert_eq!((g.last_played_at, g.picture_at), (None, None));
        // One row per folder.
        let again = s
            .add_game(&p, "/games/ember", "index.html", "Other", None)
            .await;
        assert!(matches!(again, Err(StoreError::Invalid(m)) if m.contains("Ember fall")));
        assert_eq!(
            s.rename_game(&g.id, "Emberfall")
                .await
                .expect("renames")
                .title,
            "Emberfall"
        );
        assert!(matches!(
            s.rename_game(&g.id, " ").await,
            Err(StoreError::Invalid(_))
        ));
        assert!(
            s.touch_game(&g.id)
                .await
                .expect("plays")
                .last_played_at
                .is_some()
        );
        s.set_game_picture_time(&g.id).await.expect("notes");
        assert!(s.get_game(&g.id).await.expect("loads").picture_at.is_some());
        s.remove_game(&g.id).await.expect("removes");
        assert!(s.list_games().await.expect("lists").is_empty());
        assert!(matches!(
            s.remove_game(&g.id).await,
            Err(StoreError::NotFound { what: "game" })
        ));
        assert!(matches!(
            s.add_game("nope", "/x", "index.html", "X", None).await,
            Err(StoreError::NotFound { what: "project" })
        ));
    }

    #[tokio::test]
    async fn games_go_with_their_project() {
        let s = store().await;
        let a = project(&s, "A").await;
        let b = project(&s, "B").await;
        s.add_game(&a, "/a", "index.html", "A", None)
            .await
            .expect("adds");
        s.add_game(&b, "/b", "index.html", "B", None)
            .await
            .expect("adds");
        s.delete_project(&a).await.expect("deletes");
        let left = s.list_games().await.expect("lists");
        assert_eq!(left.len(), 1);
        assert_eq!(left[0].title, "B");
    }

    #[tokio::test]
    async fn linked_folders_name_their_projects() {
        let s = store().await;
        let a = project(&s, "A").await;
        s.add_project_folder(&a, "/code").await.expect("links");
        let l = s.linked_folders().await.expect("lists");
        assert_eq!(l.len(), 1);
        assert_eq!((l[0].0.as_str(), l[0].1.name.as_str()), ("/code", "A"));
    }

    async fn chat(s: &Store, project: &str, game: Option<&str>) -> Result<String> {
        s.start_conversation(oxide_core::StartConversation {
            text: "hi".into(),
            model: "p/m".into(),
            project_id: Some(project.into()),
            attachments: Vec::new(),
            folders: Vec::new(),
            tools: None,
            game_id: game.map(str::to_owned),
        })
        .await
        .map(|(c, _)| c.id)
    }

    #[tokio::test]
    async fn a_chat_finds_its_game() {
        let s = store().await;
        let p = project(&s, "Games").await;
        let of = async |c: &str| s.game_of_chat(c).await.expect("reads").map(|g| g.title);
        let early = chat(&s, &p, None).await.expect("starts");
        assert_eq!(of(&early).await, None);
        let a = s
            .add_game(&p, "/a", "index.html", "A", Some(GameTemplate::TopDown))
            .await
            .expect("adds");
        assert_eq!(a.template, Some(GameTemplate::TopDown));
        // The only game of the project has its earlier chats.
        assert_eq!(of(&early).await.as_deref(), Some("A"));
        let b = s
            .add_game(&p, "/b", "index.html", "B", None)
            .await
            .expect("adds");
        assert_eq!(of(&early).await, None);
        let own = chat(&s, &p, Some(&b.id)).await.expect("starts");
        assert_eq!(of(&own).await.as_deref(), Some("B"));
        assert_eq!(
            s.game_chats(&a.id).await.expect("lists"),
            std::slice::from_ref(&early)
        );
        let mut both = s.game_chats(&b.id).await.expect("lists");
        both.sort();
        assert_eq!(both, [early.clone(), own.clone()]);
        s.link_game_chat(&a.id, &early).await.expect("links");
        assert_eq!(of(&early).await.as_deref(), Some("A"));
        assert_eq!(
            s.game_chats(&b.id).await.expect("lists"),
            std::slice::from_ref(&own)
        );
        // A chat of another project isn't this game's, and no game means no chat.
        let q = project(&s, "Other").await;
        let other = chat(&s, &q, None).await.expect("starts");
        assert!(s.link_game_chat(&a.id, &other).await.is_err());
        assert!(chat(&s, &p, Some("nope")).await.is_err());
        // Its game left the shelf: the project's only other game takes over.
        s.remove_game(&b.id).await.expect("removes");
        assert_eq!(of(&own).await.as_deref(), Some("A"));
    }
}
