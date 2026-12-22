//! The shelf of games (Phase 50): where each game is and which project it belongs to. Whether
//! its folder still exists is checked by `oxide-agent`.

use oxide_core::{Game, GameProject, MAX_GAME_TITLE_CHARS};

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
            problem: None,
        }
    }
}

const SELECT: &str = "SELECT g.id, g.project_id, p.name AS project_name, g.folder, g.entry,
     g.title, g.created_at, g.last_played_at, g.picture_at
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
            "INSERT INTO games (id, project_id, folder, entry, title, created_at)
             VALUES (?, ?, ?, ?, ?, ?)",
        )
        .bind(&id)
        .bind(project_id)
        .bind(folder)
        .bind(entry)
        .bind(title)
        .bind(now_ms())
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
            .add_game(&p, "/games/ember", "index.html", "  Ember \n fall ")
            .await
            .expect("adds");
        assert_eq!(g.title, "Ember fall");
        assert_eq!(g.project_name, "Emberfall");
        assert_eq!((g.last_played_at, g.picture_at), (None, None));
        // One row per folder.
        let again = s.add_game(&p, "/games/ember", "index.html", "Other").await;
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
            s.add_game("nope", "/x", "index.html", "X").await,
            Err(StoreError::NotFound { what: "project" })
        ));
    }

    #[tokio::test]
    async fn games_go_with_their_project() {
        let s = store().await;
        let a = project(&s, "A").await;
        let b = project(&s, "B").await;
        s.add_game(&a, "/a", "index.html", "A").await.expect("adds");
        s.add_game(&b, "/b", "index.html", "B").await.expect("adds");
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
}
