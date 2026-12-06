//! Utility Apps on GitHub (Phase 29): the signed-in accounts and each app's link to its
//! repository. Tokens are in the keychain.

use oxide_core::{GitHubAccount, GitHubAuthKind, GitHubFiles, GitHubLink};
use sqlx::Row;

use crate::{Result, Store, StoreError, now_ms};

impl Store {
    /// The signed-in GitHub accounts, oldest first.
    pub async fn github_accounts(&self) -> Result<Vec<GitHubAccount>> {
        let rows = sqlx::query(
            "SELECT login, name, avatar_url, kind, added_at FROM github_accounts
             ORDER BY added_at, login",
        )
        .fetch_all(&self.pool)
        .await?;
        Ok(rows
            .into_iter()
            .map(|r| GitHubAccount {
                login: r.get("login"),
                name: r.get("name"),
                avatar_url: r.get("avatar_url"),
                kind: GitHubAuthKind::parse(r.get::<String, _>("kind").as_str()),
                added_at: r.get("added_at"),
            })
            .collect())
    }

    /// Adds or updates an account (signing in again keeps when it was first added).
    pub async fn save_github_account(
        &self,
        login: &str,
        name: Option<&str>,
        avatar_url: Option<&str>,
        kind: GitHubAuthKind,
    ) -> Result<GitHubAccount> {
        sqlx::query(
            "INSERT INTO github_accounts (login, name, avatar_url, kind, added_at)
             VALUES (?, ?, ?, ?, ?)
             ON CONFLICT (login) DO UPDATE SET name = excluded.name,
                 avatar_url = excluded.avatar_url, kind = excluded.kind",
        )
        .bind(login)
        .bind(name)
        .bind(avatar_url)
        .bind(kind.as_str())
        .bind(now_ms())
        .execute(&self.pool)
        .await?;
        self.github_accounts()
            .await?
            .into_iter()
            .find(|a| a.login == login)
            .ok_or(StoreError::NotFound {
                what: "GitHub account",
            })
    }

    /// Forgets an account. Links that use it stay (they ask for a sign-in).
    pub async fn delete_github_account(&self, login: &str) -> Result<()> {
        sqlx::query("DELETE FROM github_accounts WHERE login = ?")
            .bind(login)
            .execute(&self.pool)
            .await?;
        Ok(())
    }

    /// An app's link, with each file's blob hash at the last sync.
    pub async fn app_github(&self, app_id: &str) -> Result<Option<(GitHubLink, GitHubFiles)>> {
        let row = sqlx::query(
            "SELECT app_id, account, owner, repo, branch, head_sha, files_json, synced_at
             FROM app_github WHERE app_id = ?",
        )
        .bind(app_id)
        .fetch_optional(&self.pool)
        .await?;
        let Some(r) = row else {
            return Ok(None);
        };
        let files: GitHubFiles = serde_json::from_str(r.get::<String, _>("files_json").as_str())
            .map_err(|e| StoreError::Corrupt(format!("GitHub files of {app_id}: {e}")))?;
        Ok(Some((
            GitHubLink {
                app_id: r.get("app_id"),
                account: r.get("account"),
                owner: r.get("owner"),
                repo: r.get("repo"),
                branch: r.get("branch"),
                head_sha: r.get("head_sha"),
                synced_at: r.get("synced_at"),
            },
            files,
        )))
    }

    /// Saves an app's link (replacing an older one).
    pub async fn save_app_github(&self, link: &GitHubLink, files: &GitHubFiles) -> Result<()> {
        let json = serde_json::to_string(files)
            .map_err(|e| StoreError::Corrupt(format!("GitHub files: {e}")))?;
        sqlx::query(
            "INSERT INTO app_github
                 (app_id, account, owner, repo, branch, head_sha, files_json, synced_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT (app_id) DO UPDATE SET account = excluded.account,
                 owner = excluded.owner, repo = excluded.repo, branch = excluded.branch,
                 head_sha = excluded.head_sha, files_json = excluded.files_json,
                 synced_at = excluded.synced_at",
        )
        .bind(&link.app_id)
        .bind(&link.account)
        .bind(&link.owner)
        .bind(&link.repo)
        .bind(&link.branch)
        .bind(&link.head_sha)
        .bind(json)
        .bind(link.synced_at)
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    /// Forgets an app's link (the repository stays on GitHub).
    pub async fn delete_app_github(&self, app_id: &str) -> Result<()> {
        sqlx::query("DELETE FROM app_github WHERE app_id = ?")
            .bind(app_id)
            .execute(&self.pool)
            .await?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use oxide_core::{GitHubAuthKind, GitHubFiles, GitHubLink};

    use crate::test_util::store;

    #[tokio::test]
    async fn accounts_and_links_round_trip() {
        let s = store().await;
        assert!(s.github_accounts().await.expect("ok").is_empty());
        let a = s
            .save_github_account("octo", Some("Octo Cat"), None, GitHubAuthKind::Device)
            .await
            .expect("saves");
        assert_eq!(a.login, "octo");
        s.save_github_account("octo", None, Some("https://x/a.png"), GitHubAuthKind::Token)
            .await
            .expect("updates");
        let all = s.github_accounts().await.expect("ok");
        assert_eq!(all.len(), 1);
        assert_eq!(all[0].kind, GitHubAuthKind::Token);
        assert_eq!(all[0].added_at, a.added_at);

        assert!(s.app_github("csv").await.expect("ok").is_none());
        let link = GitHubLink {
            app_id: "csv".into(),
            account: "octo".into(),
            owner: "octo".into(),
            repo: "csv".into(),
            branch: "main".into(),
            head_sha: Some("abc".into()),
            synced_at: Some(5),
        };
        let mut files = GitHubFiles::new();
        files.insert("App.tsx".into(), "123".into());
        s.save_app_github(&link, &files).await.expect("saves");
        assert_eq!(
            s.app_github("csv").await.expect("ok"),
            Some((link.clone(), files))
        );
        s.delete_github_account("octo").await.expect("deletes");
        assert!(s.github_accounts().await.expect("ok").is_empty());
        assert!(s.app_github("csv").await.expect("ok").is_some());
        s.delete_app_github("csv").await.expect("deletes");
        assert!(s.app_github("csv").await.expect("ok").is_none());
    }
}
