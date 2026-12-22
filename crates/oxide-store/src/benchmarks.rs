//! Benchmark runs (Phase 37) and Oxide's hidden benchmark project.

use oxide_core::benchmark::{BenchmarkRun, BenchmarkStatus, LeaderboardRow, RunScore, leaderboard};
use oxide_core::{Effort, Project};

use crate::{Result, Store, StoreError, new_id, now_ms};

/// `projects.kind` of the user's own projects.
pub const PROJECT_KIND_USER: &str = "user";
/// `projects.kind` of Oxide's benchmark project.
pub const PROJECT_KIND_BENCHMARK: &str = "benchmark";

/// SQL that is true for chats Oxide hides from the chat lists and search (benchmark chats).
pub(crate) const NOT_HIDDEN_PROJECT: &str = "(project_id IS NULL OR project_id NOT IN \
     (SELECT id FROM projects WHERE kind <> 'user'))";

#[derive(sqlx::FromRow)]
struct RunRow {
    id: String,
    conversation_id: Option<String>,
    model: String,
    label: String,
    kit: String,
    status: String,
    started_at: i64,
    finished_at: Option<i64>,
    approval_timeout_secs: i64,
    thinking: bool,
    effort: Option<String>,
    note: Option<String>,
    imported: bool,
    score: Option<String>,
}

const COLUMNS: &str = "id, conversation_id, model, label, kit, status, started_at, finished_at, \
     approval_timeout_secs, thinking, effort, note, imported, score";

fn effort_str(e: Option<Effort>) -> Option<String> {
    e.and_then(|e| serde_json::to_value(e).ok())
        .and_then(|v| v.as_str().map(str::to_owned))
}

fn effort_of(s: Option<&str>) -> Option<Effort> {
    s.and_then(|s| serde_json::from_value(serde_json::Value::String(s.to_owned())).ok())
}

impl TryFrom<RunRow> for BenchmarkRun {
    type Error = StoreError;

    fn try_from(r: RunRow) -> Result<Self> {
        let status = BenchmarkStatus::parse(&r.status)
            .ok_or_else(|| StoreError::Corrupt(format!("benchmark status {:?}", r.status)))?;
        let score = match r.score.as_deref() {
            Some(s) => Some(
                serde_json::from_str::<RunScore>(s)
                    .map_err(|e| StoreError::Corrupt(format!("benchmark score: {e}")))?,
            ),
            None => None,
        };
        Ok(BenchmarkRun {
            id: r.id,
            conversation_id: r.conversation_id,
            model: r.model,
            label: r.label,
            kit: r.kit,
            status,
            started_at: r.started_at,
            finished_at: r.finished_at,
            approval_timeout_secs: u32::try_from(r.approval_timeout_secs).unwrap_or(0),
            thinking: r.thinking,
            effort: effort_of(r.effort.as_deref()),
            note: r.note,
            imported: r.imported,
            score,
        })
    }
}

fn score_json(run: &BenchmarkRun) -> Result<Option<String>> {
    run.score
        .as_ref()
        .map(|s| serde_json::to_string(s).map_err(|e| StoreError::Invalid(e.to_string())))
        .transpose()
}

impl Store {
    /// Saves a new run. Returns `false` (and saves nothing) when `import_key` was imported
    /// before.
    pub async fn add_benchmark_run(
        &self,
        run: &BenchmarkRun,
        import_key: Option<&str>,
    ) -> Result<bool> {
        let score = score_json(run)?;
        let done = sqlx::query(
            "INSERT INTO benchmark_runs (id, conversation_id, model, label, kit, status,
             started_at, finished_at, approval_timeout_secs, thinking, effort, note, imported,
             import_key, accuracy, reliability, wall_secs, score)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(import_key) DO NOTHING",
        )
        .bind(&run.id)
        .bind(&run.conversation_id)
        .bind(&run.model)
        .bind(&run.label)
        .bind(&run.kit)
        .bind(run.status.as_str())
        .bind(run.started_at)
        .bind(run.finished_at)
        .bind(i64::from(run.approval_timeout_secs))
        .bind(run.thinking)
        .bind(effort_str(run.effort))
        .bind(&run.note)
        .bind(run.imported)
        .bind(import_key)
        .bind(run.score.as_ref().map(|s| s.accuracy))
        .bind(run.score.as_ref().map(|s| s.reliability))
        .bind(run.score.as_ref().map(|s| s.speed.wall_secs))
        .bind(score)
        .execute(&self.pool)
        .await?;
        Ok(done.rows_affected() > 0)
    }

    /// Saves a run's status, times, note, label and score.
    pub async fn update_benchmark_run(&self, run: &BenchmarkRun) -> Result<BenchmarkRun> {
        let score = score_json(run)?;
        let done = sqlx::query(
            "UPDATE benchmark_runs SET conversation_id = ?, label = ?, status = ?,
             finished_at = ?, note = ?, accuracy = ?, reliability = ?, wall_secs = ?, score = ?
             WHERE id = ?",
        )
        .bind(&run.conversation_id)
        .bind(&run.label)
        .bind(run.status.as_str())
        .bind(run.finished_at)
        .bind(&run.note)
        .bind(run.score.as_ref().map(|s| s.accuracy))
        .bind(run.score.as_ref().map(|s| s.reliability))
        .bind(run.score.as_ref().map(|s| s.speed.wall_secs))
        .bind(score)
        .bind(&run.id)
        .execute(&self.pool)
        .await?;
        if done.rows_affected() == 0 {
            return Err(StoreError::NotFound {
                what: "benchmark run",
            });
        }
        self.benchmark_run(&run.id).await
    }

    pub async fn benchmark_run(&self, id: &str) -> Result<BenchmarkRun> {
        let row: Option<RunRow> = sqlx::query_as(&format!(
            "SELECT {COLUMNS} FROM benchmark_runs WHERE id = ?"
        ))
        .bind(id)
        .fetch_optional(&self.pool)
        .await?;
        row.ok_or(StoreError::NotFound {
            what: "benchmark run",
        })?
        .try_into()
    }

    /// Every run, newest first.
    pub async fn benchmark_runs(&self) -> Result<Vec<BenchmarkRun>> {
        let rows: Vec<RunRow> = sqlx::query_as(&format!(
            "SELECT {COLUMNS} FROM benchmark_runs ORDER BY started_at DESC, rowid DESC"
        ))
        .fetch_all(&self.pool)
        .await?;
        rows.into_iter().map(TryInto::try_into).collect()
    }

    /// Runs still marked running or scoring.
    pub async fn active_benchmark_runs(&self) -> Result<Vec<BenchmarkRun>> {
        let rows: Vec<RunRow> = sqlx::query_as(&format!(
            "SELECT {COLUMNS} FROM benchmark_runs WHERE status IN ('running', 'scoring')
             ORDER BY started_at"
        ))
        .fetch_all(&self.pool)
        .await?;
        rows.into_iter().map(TryInto::try_into).collect()
    }

    pub async fn delete_benchmark_run(&self, id: &str) -> Result<()> {
        let done = sqlx::query("DELETE FROM benchmark_runs WHERE id = ?")
            .bind(id)
            .execute(&self.pool)
            .await?;
        if done.rows_affected() == 0 {
            return Err(StoreError::NotFound {
                what: "benchmark run",
            });
        }
        Ok(())
    }

    /// The scores of the finished runs of kit `kit`, oldest first.
    pub async fn benchmark_scores(&self, kit: &str) -> Result<Vec<RunScore>> {
        let rows: Vec<(String,)> = sqlx::query_as(
            "SELECT score FROM benchmark_runs
             WHERE status = 'done' AND kit = ? AND score IS NOT NULL
             ORDER BY started_at, rowid",
        )
        .bind(kit)
        .fetch_all(&self.pool)
        .await?;
        rows.into_iter()
            .map(|(s,)| {
                serde_json::from_str(&s)
                    .map_err(|e| StoreError::Corrupt(format!("benchmark score: {e}")))
            })
            .collect()
    }

    /// The leaderboard of kit `kit`'s finished runs.
    pub async fn benchmark_leaderboard(&self, kit: &str) -> Result<Vec<LeaderboardRow>> {
        Ok(leaderboard(&self.benchmark_scores(kit).await?))
    }

    /// Oxide's benchmark project, when it was made.
    pub async fn benchmark_project(&self) -> Result<Option<Project>> {
        let id: Option<String> = sqlx::query_scalar(
            "SELECT id FROM projects WHERE kind = ? ORDER BY created_at LIMIT 1",
        )
        .bind(PROJECT_KIND_BENCHMARK)
        .fetch_optional(&self.pool)
        .await?;
        match id {
            Some(id) => Ok(Some(self.get_project(&id).await?)),
            None => Ok(None),
        }
    }

    /// Makes Oxide's (hidden) benchmark project.
    pub async fn create_benchmark_project(
        &self,
        name: &str,
        description: &str,
        instructions: &str,
    ) -> Result<Project> {
        let now = now_ms();
        let id = new_id();
        sqlx::query(
            "INSERT INTO projects (id, name, description, instructions, created_at, updated_at,
             kind) VALUES (?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(&id)
        .bind(name)
        .bind(description)
        .bind(instructions)
        .bind(now)
        .bind(now)
        .bind(PROJECT_KIND_BENCHMARK)
        .execute(&self.pool)
        .await?;
        self.get_project(&id).await
    }

    /// Whether a project is one of Oxide's own (hidden) projects.
    pub async fn is_hidden_project(&self, id: &str) -> Result<bool> {
        let kind: Option<String> = sqlx::query_scalar("SELECT kind FROM projects WHERE id = ?")
            .bind(id)
            .fetch_optional(&self.pool)
            .await?;
        Ok(kind.is_some_and(|k| k != PROJECT_KIND_USER))
    }
}

#[cfg(test)]
mod tests {
    use oxide_core::benchmark::{KIT_VERSION, RunSpeed};
    use oxide_core::{NewProject, StartConversation};

    use super::*;
    use crate::test_util::store;

    fn run(label: &str, status: BenchmarkStatus, acc: Option<f64>) -> BenchmarkRun {
        BenchmarkRun {
            id: new_id(),
            conversation_id: None,
            model: "lmstudio/q".into(),
            label: label.into(),
            kit: KIT_VERSION.into(),
            status,
            started_at: now_ms(),
            finished_at: None,
            approval_timeout_secs: 120,
            thinking: true,
            effort: Some(Effort::High),
            note: None,
            imported: false,
            score: acc.map(|a| RunScore {
                label: label.into(),
                model: "lmstudio/q".into(),
                accuracy: a,
                reliability: 1.0,
                speed: RunSpeed {
                    wall_secs: 100.0,
                    ..RunSpeed::default()
                },
                ..RunScore::default()
            }),
        }
    }

    #[tokio::test]
    async fn runs_are_saved_updated_listed_and_deleted() {
        let s = store().await;
        let mut r = run("a", BenchmarkStatus::Running, None);
        assert!(s.add_benchmark_run(&r, None).await.expect("adds"));
        assert_eq!(s.active_benchmark_runs().await.expect("active").len(), 1);
        r.status = BenchmarkStatus::Done;
        r.finished_at = Some(now_ms());
        r.score = run("a", BenchmarkStatus::Done, Some(0.9)).score;
        let saved = s.update_benchmark_run(&r).await.expect("updates");
        assert_eq!(saved, r);
        assert!(s.active_benchmark_runs().await.expect("active").is_empty());
        let other = run("b", BenchmarkStatus::Done, Some(1.0));
        s.add_benchmark_run(&other, Some("k1")).await.expect("adds");
        // The same import twice is skipped.
        let again = run("b", BenchmarkStatus::Done, Some(1.0));
        assert!(!s.add_benchmark_run(&again, Some("k1")).await.expect("runs"));
        // A failed run isn't on the leaderboard.
        s.add_benchmark_run(&run("c", BenchmarkStatus::Failed, None), None)
            .await
            .expect("adds");
        assert_eq!(s.benchmark_runs().await.expect("lists").len(), 3);
        let board = s.benchmark_leaderboard(KIT_VERSION).await.expect("board");
        assert_eq!(
            board.iter().map(|r| r.label.as_str()).collect::<Vec<_>>(),
            vec!["b", "a"]
        );
        assert!(
            s.benchmark_leaderboard("v0")
                .await
                .expect("board")
                .is_empty()
        );
        s.delete_benchmark_run(&r.id).await.expect("deletes");
        assert!(s.benchmark_run(&r.id).await.is_err());
    }

    #[tokio::test]
    async fn the_benchmark_project_and_its_chats_are_hidden() {
        let s = store().await;
        s.create_project(NewProject {
            name: "Mine".into(),
            description: String::new(),
        })
        .await
        .expect("project");
        assert!(s.benchmark_project().await.expect("reads").is_none());
        let p = s
            .create_benchmark_project("Oxide Benchmark", "kit v1", "Begin")
            .await
            .expect("bench project");
        assert_eq!(
            s.benchmark_project().await.expect("reads").map(|p| p.id),
            Some(p.id.clone())
        );
        assert!(s.is_hidden_project(&p.id).await.expect("reads"));
        let names: Vec<String> = s
            .list_projects()
            .await
            .expect("lists")
            .into_iter()
            .map(|p| p.name)
            .collect();
        assert_eq!(names, vec!["Mine".to_owned()]);
        let (bench_chat, _) = s
            .start_conversation(StartConversation {
                text: "Begin unique-word-zebra".into(),
                model: "lmstudio/q".into(),
                project_id: Some(p.id.clone()),
                attachments: vec![],
                folders: vec![],
                tools: None,
                game_id: None,
            })
            .await
            .expect("chat");
        let (mine, _) = s
            .start_conversation(StartConversation {
                text: "hello unique-word-zebra".into(),
                model: "lmstudio/q".into(),
                project_id: None,
                attachments: vec![],
                folders: vec![],
                tools: None,
                game_id: None,
            })
            .await
            .expect("chat");
        let ids: Vec<String> = s
            .list_conversations()
            .await
            .expect("lists")
            .into_iter()
            .map(|c| c.id)
            .collect();
        assert_eq!(ids, vec![mine.id.clone()]);
        // It still opens.
        assert_eq!(
            s.get_conversation(&bench_chat.id).await.expect("opens").id,
            bench_chat.id
        );
        let hits: Vec<String> = s
            .search("zebra", 20)
            .await
            .expect("searches")
            .into_iter()
            .map(|h| h.conversation.id)
            .collect();
        assert_eq!(hits, vec![mine.id]);
        // A run keeps its row when its chat is deleted.
        let mut r = run("a", BenchmarkStatus::Done, Some(0.5));
        r.conversation_id = Some(bench_chat.id.clone());
        s.add_benchmark_run(&r, None).await.expect("adds");
        s.delete_conversation(&bench_chat.id)
            .await
            .expect("deletes");
        assert_eq!(
            s.benchmark_run(&r.id).await.expect("kept").conversation_id,
            None
        );
    }
}
