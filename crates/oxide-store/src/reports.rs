//! Reports sent from this Oxide (Phase 31): the issues My reports lists.

use oxide_core::{ReportKind, SentReport};
use sqlx::Row;

use crate::{Result, Store};

impl Store {
    /// Remembers a report sent to `repo`.
    pub async fn save_sent_report(&self, repo: &str, r: &SentReport) -> Result<()> {
        sqlx::query(
            "INSERT INTO sent_reports (number, repo, url, kind, title, account, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT (repo, number) DO UPDATE SET url = excluded.url,
                 kind = excluded.kind, title = excluded.title, account = excluded.account",
        )
        .bind(i64::from(r.number))
        .bind(repo)
        .bind(&r.url)
        .bind(r.kind.as_str())
        .bind(&r.title)
        .bind(&r.account)
        .bind(r.created_at)
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    /// The reports sent to `repo`, newest first.
    pub async fn sent_reports(&self, repo: &str) -> Result<Vec<SentReport>> {
        let rows = sqlx::query(
            "SELECT number, url, kind, title, account, created_at FROM sent_reports
             WHERE repo = ? ORDER BY created_at DESC, number DESC",
        )
        .bind(repo)
        .fetch_all(&self.pool)
        .await?;
        Ok(rows
            .into_iter()
            .map(|r| SentReport {
                number: u32::try_from(r.get::<i64, _>("number")).unwrap_or(0),
                url: r.get("url"),
                kind: ReportKind::parse(r.get::<String, _>("kind").as_str())
                    .unwrap_or(ReportKind::Bug),
                title: r.get("title"),
                account: r.get("account"),
                created_at: r.get("created_at"),
            })
            .collect())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn report(number: u32, at: i64, kind: ReportKind) -> SentReport {
        SentReport {
            number,
            url: format!("https://github.com/o/r/issues/{number}"),
            kind,
            title: format!("Report {number}"),
            account: "octo".into(),
            created_at: at,
        }
    }

    #[tokio::test]
    async fn sent_reports_are_kept_per_repository_newest_first() {
        let store = Store::open_in_memory().await.expect("store");
        store
            .save_sent_report("o/r", &report(3, 10, ReportKind::Bug))
            .await
            .expect("save");
        store
            .save_sent_report("o/r", &report(7, 20, ReportKind::Feature))
            .await
            .expect("save");
        store
            .save_sent_report("fork/r", &report(1, 30, ReportKind::Bug))
            .await
            .expect("save");
        // Saving the same issue again updates it.
        let mut again = report(3, 10, ReportKind::Bug);
        again.title = "Renamed".into();
        store.save_sent_report("o/r", &again).await.expect("save");
        let list = store.sent_reports("o/r").await.expect("list");
        assert_eq!(list.len(), 2);
        assert_eq!(list[0].number, 7);
        assert_eq!(list[0].kind, ReportKind::Feature);
        assert_eq!(list[1].title, "Renamed");
        assert_eq!(store.sent_reports("fork/r").await.expect("list").len(), 1);
    }
}
