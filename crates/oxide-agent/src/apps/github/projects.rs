//! A project's linked folder on GitHub (Phase 58), as `project:<project>/<key>`.
//!
//! - **One repository for a project,** for one of its linked folders. A folder that is a game's
//!   goes by the game's own link.
//! - **What goes there:** what goes there of a game, without the site settings and copies that
//!   hold passwords or customers' data ([`private`]). No README is written into the
//!   repository's; one that only GitHub has is left alone.
//! - **A pull** works per file, like a game's. A folder has no checkpoints, so the files a pull
//!   changes are copied first, and the last pull can be undone.
//! - **A folder under git** ([`git_folder`]) is only shown: a push through GitHub's API would
//!   leave its git behind.

use std::io::Read;
use std::path::{Path, PathBuf};

use oxide_core::{
    GitFolder, GitHubUndone, ProjectGitHubFolder, github_id_of_folder, github_id_of_game,
};
use serde::{Deserialize, Serialize};

use super::games::{blocking, gone_from_github, one_of_each_name, read_folder};
use super::*;
use crate::games::checkpoints::{inside, put};

pub(super) const RULES: Rules = Rules {
    what: "a project",
    ..games::RULES
};

/// How much of a file is looked at to tell what it is.
const HEAD_BYTES: u64 = 64 * 1024;

/// Why a file isn't put on GitHub: settings with a site's passwords, and copies of a site or
/// its database. Told by the content where the name is used for other things too: an
/// extension brings its own `install.sql`, and a component may have a `configuration.php`.
fn private(path: &str, file: &Path) -> Option<&'static str> {
    let name = path.rsplit('/').next().unwrap_or(path).to_ascii_lowercase();
    let head = || {
        let mut out = Vec::new();
        let read = std::fs::File::open(file).and_then(|f| f.take(HEAD_BYTES).read_to_end(&mut out));
        read.map(|_| String::from_utf8_lossy(&out).into_owned())
            .unwrap_or_default()
    };
    const PASSWORDS: &str = "it holds the site's passwords";
    const DATABASE: &str = "a copy of a database";
    match name.as_str() {
        "configuration.php" => head().contains("class JConfig").then_some(PASSWORDS),
        "wp-config.php" => Some(PASSWORDS),
        n if n.ends_with(".sql") => {
            let head = head();
            [
                "MySQL dump",
                "MariaDB dump",
                "phpMyAdmin SQL Dump",
                "PostgreSQL database dump",
                "Adminer ",
            ]
            .iter()
            .any(|m| head.contains(m))
            .then_some(DATABASE)
        }
        n if [".sql.gz", ".sql.zip", ".sql.bz2"]
            .iter()
            .any(|e| n.ends_with(e)) =>
        {
            Some(DATABASE)
        }
        n if [".jpa", ".jps", ".wpress"].iter().any(|e| n.ends_with(e)) => {
            Some("a backup of a site")
        }
        _ => None,
    }
}

/// `owner/repo` of a GitHub address as git writes it. What stands before the `@` (it can be
/// a token) is dropped.
fn repo_of_remote(url: &str) -> Option<String> {
    let url = url.trim();
    let rest = match url.split_once("://") {
        Some((_, rest)) => rest.split_once('@').map_or(rest, |(_, r)| r),
        // git@github.com:owner/repo.git
        None => url.split_once('@')?.1,
    };
    let path = rest
        .strip_prefix("github.com")
        .or_else(|| rest.strip_prefix("www.github.com"))?
        .trim_start_matches([':', '/']);
    // ssh://git@github.com:22/owner/repo
    let path = path.strip_prefix("22/").unwrap_or(path);
    let path = path.trim_end_matches('/');
    let path = path.strip_suffix(".git").unwrap_or(path);
    let (owner, repo) = path.split_once('/')?;
    let plain = |s: &str| {
        !s.is_empty()
            && s.chars()
                .all(|c| c.is_ascii_alphanumeric() || "-_.".contains(c))
    };
    (plain(owner) && plain(repo)).then(|| format!("{owner}/{repo}"))
}

/// The address of `origin` (else of the first remote) in a `.git/config`.
fn remote_in(config: &str) -> Option<String> {
    let mut remote: Option<&str> = None;
    let mut first = None;
    for line in config.lines().map(str::trim) {
        if line.starts_with('[') {
            remote = line
                .strip_prefix("[remote \"")
                .and_then(|r| r.strip_suffix("\"]"));
        } else if let Some(name) = remote
            && let Some((key, value)) = line.split_once('=')
            && key.trim() == "url"
        {
            if name == "origin" {
                return Some(value.trim().to_owned());
            }
            first.get_or_insert_with(|| value.trim().to_owned());
        }
    }
    first
}

/// What git says about a folder that is (in) a repository's working copy.
fn git_folder(folder: &Path) -> Option<GitFolder> {
    let at = folder
        .ancestors()
        .map(|a| a.join(".git"))
        .find(|g| g.join("HEAD").is_file() || g.is_file())?;
    // A worktree or a submodule has a file that says where the rest is.
    let dir = if at.is_file() {
        let text = std::fs::read_to_string(&at).ok()?;
        let to = text.trim().strip_prefix("gitdir:")?.trim();
        at.parent()?.join(to)
    } else {
        at
    };
    let common = std::fs::read_to_string(dir.join("commondir"))
        .map_or_else(|_| dir.clone(), |c| dir.join(c.trim()));
    let branch = std::fs::read_to_string(dir.join("HEAD"))
        .ok()
        .and_then(|h| Some(h.trim().strip_prefix("ref: refs/heads/")?.to_owned()));
    let repo = std::fs::read_to_string(common.join("config"))
        .ok()
        .and_then(|c| repo_of_remote(&remote_in(&c)?));
    Some(GitFolder {
        html_url: repo.as_ref().map(|r| format!("{GITHUB_WEB}/{r}")),
        repo,
        branch,
    })
}

/// Whether two paths are the same folder, as Windows sees them.
fn same_folder(a: &str, b: &str) -> bool {
    let plain = |p: &str| {
        let p = p.strip_prefix(r"\\?\").unwrap_or(p).replace('\\', "/");
        let p = p.trim_end_matches('/').to_owned();
        if cfg!(windows) { p.to_lowercase() } else { p }
    };
    plain(a) == plain(b)
}

/// The last pull into a folder: how to take it back.
#[derive(Serialize, Deserialize)]
struct Undo {
    at: i64,
    link: GitHubLink,
    synced: GitHubFiles,
    files: Vec<UndoFile>,
}

#[derive(Serialize, Deserialize)]
struct UndoFile {
    path: String,
    /// The name its old content is kept under (`None`: the pull made the file).
    before: Option<String>,
    /// The hash the pull gave it (`None`: the pull deleted it).
    after: Option<String>,
}

const UNDO_FILE: &str = "pull.json";

/// Copies what a pull is about to change into `dir`.
fn keep_for_undo(
    root: &Path,
    dir: &Path,
    link: GitHubLink,
    synced: GitHubFiles,
    changes: &[(String, Option<String>)],
) -> Result<()> {
    let next = dir.with_extension("new");
    let _ = std::fs::remove_dir_all(&next);
    std::fs::create_dir_all(&next)?;
    let mut files = Vec::new();
    for (path, after) in changes {
        let at = inside(root, path).map_err(invalid)?;
        let before = if at.is_file() {
            let name = git_blob_sha(path.as_bytes());
            std::fs::copy(&at, next.join(&name)).map_err(|e| {
                invalid(format!(
                    "{path} couldn't be copied first ({e}). Nothing was changed."
                ))
            })?;
            Some(name)
        } else {
            None
        };
        files.push(UndoFile {
            path: path.clone(),
            before,
            after: after.clone(),
        });
    }
    let undo = Undo {
        at: now_ms(),
        link,
        synced,
        files,
    };
    let json = serde_json::to_vec(&undo).map_err(|e| invalid(e.to_string()))?;
    std::fs::write(next.join(UNDO_FILE), json)?;
    let _ = std::fs::remove_dir_all(dir);
    std::fs::rename(&next, dir)?;
    Ok(())
}

fn hash_of(file: &Path) -> std::io::Result<Option<String>> {
    match std::fs::read(file) {
        Ok(b) => Ok(Some(git_blob_sha(&b))),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e),
    }
}

/// Puts the files of `undo` back that are still as the pull left them. Returns how many, and
/// those that stay.
fn take_back(root: &Path, dir: &Path, undo: &Undo) -> (u32, Vec<String>) {
    let mut done = 0;
    let mut kept = Vec::new();
    for f in &undo.files {
        let outcome = inside(root, &f.path).and_then(|at| {
            if hash_of(&at).map_err(|e| e.to_string())? != f.after {
                return Ok(false);
            }
            match &f.before {
                Some(name) => put(root, &dir.join(name), &f.path)?,
                None => std::fs::remove_file(&at).map_err(|e| e.to_string())?,
            }
            Ok(true)
        });
        if outcome == Ok(true) {
            done += 1;
        } else {
            kept.push(f.path.clone());
        }
    }
    (done, kept)
}

impl GitHub {
    /// A project's linked folders and how each one goes to GitHub.
    pub async fn project_folders(&self, project_id: &str) -> Result<Vec<ProjectGitHubFolder>> {
        let folders = self.store().project_folders(project_id).await?;
        let games = match &self.games {
            Some(g) => g.list().await?,
            None => Vec::new(),
        };
        let mut out = Vec::new();
        for f in folders {
            let game = games.iter().find(|g| same_folder(&g.folder, &f.path));
            let id = match game {
                Some(g) => github_id_of_game(&g.id),
                None => github_id_of_folder(project_id, &f.path),
            };
            let at = PathBuf::from(&f.path);
            let (missing, git) = blocking(move || Ok((!at.is_dir(), git_folder(&at)))).await?;
            let link = self.store().app_github(&id).await?;
            out.push(ProjectGitHubFolder {
                id,
                name: f.name,
                path: f.path,
                repo: link.map(|(l, _)| format!("{}/{}", l.owner, l.repo)),
                // A game's folder has its own way to GitHub, under git or not.
                git: if game.is_some() { None } else { git },
                game: game.map(|g| g.title.clone()),
                missing,
            });
        }
        Ok(out)
    }

    /// The folder an id stands for, among the project's.
    async fn folder_of(&self, app_id: &str) -> Result<PathBuf> {
        let project = github_project(app_id).unwrap_or_default();
        let folders = self.store().project_folders(project).await?;
        folders
            .into_iter()
            .find(|f| github_id_of_folder(project, &f.path) == app_id)
            .map(|f| PathBuf::from(f.path))
            .ok_or_else(|| invalid("The folder isn't linked to the project any more."))
    }

    /// The folder, when Oxide may push and pull it.
    async fn usable_folder(&self, app_id: &str) -> Result<PathBuf> {
        let root = self.folder_of(app_id).await?;
        let at = root.clone();
        blocking(move || {
            if !at.is_dir() {
                return Err(invalid(format!("The folder is gone: {}", at.display())));
            }
            if git_folder(&at).is_some() {
                return Err(invalid(
                    "This folder is under git. Push and pull with git, so both stay in step.",
                ));
            }
            Ok(())
        })
        .await?;
        Ok(root)
    }

    /// Whether a folder may get a repository: a project has one.
    pub(super) async fn check_folder(&self, project: &str, app_id: &str) -> Result<()> {
        self.usable_folder(app_id).await?;
        let folders = self.project_folders(project).await?;
        match folders.iter().find(|f| f.id != app_id && f.repo.is_some()) {
            Some(other) => Err(invalid(format!(
                "This project has a repository already, for the folder {}. Unlink that one first.",
                other.name
            ))),
            None => Ok(()),
        }
    }

    pub(super) async fn folder_tree(
        &self,
        app_id: &str,
        synced: &GitHubFiles,
    ) -> Result<LocalTree> {
        let root = self.usable_folder(app_id).await?;
        let project = github_project(app_id).unwrap_or_default();
        let title = self.store().get_project(project).await?.name;
        let known = lock(&self.inner.hashes)
            .get(app_id)
            .cloned()
            .unwrap_or_default();
        let synced = synced.clone();
        let (tree, hashes) = blocking(move || {
            // Only for a repository that is empty: GitHub needs a first commit.
            let readme = format!("# {}\n", title.trim());
            read_folder(&root, &synced, &known, title, readme, Some(private))
        })
        .await?;
        lock(&self.inner.hashes).insert(app_id.to_owned(), hashes);
        Ok(tree)
    }

    fn undo_dir(&self, app_id: &str) -> Option<PathBuf> {
        github_project(app_id)?;
        Some(self.undo.as_ref()?.join(git_blob_sha(app_id.as_bytes())))
    }

    fn read_undo(&self, app_id: &str) -> Option<(PathBuf, Undo)> {
        let dir = self.undo_dir(app_id)?;
        let json = std::fs::read(dir.join(UNDO_FILE)).ok()?;
        Some((dir, serde_json::from_slice(&json).ok()?))
    }

    /// When the last pull was, while it can be undone.
    pub(super) fn undo_of(&self, app_id: &str) -> Option<i64> {
        self.read_undo(app_id).map(|(_, u)| u.at)
    }

    pub(super) fn forget_undo(&self, app_id: &str) {
        if let Some(dir) = self.undo_dir(app_id)
            && dir.exists()
            && let Err(e) = std::fs::remove_dir_all(dir)
        {
            tracing::warn!("couldn't remove what a pull had kept: {e}");
        }
    }

    /// Forgets the links of a project's folders, before the project goes.
    pub async fn forget_project(&self, project_id: &str) -> Result<()> {
        for f in self.store().project_folders(project_id).await? {
            self.unlink(&github_id_of_folder(project_id, &f.path))
                .await?;
        }
        Ok(())
    }

    /// Brings a commit into the folder.
    pub(super) async fn pull_folder(
        &self,
        app_id: &str,
        mut link: GitHubLink,
        synced: GitHubFiles,
        token: Option<&Secret>,
        head: String,
        mut remote: RemoteTree,
    ) -> Result<GitHubPulled> {
        let dir = self
            .undo_dir(app_id)
            .ok_or_else(|| invalid("There is no place to keep the present files."))?;
        let root = self.usable_folder(app_id).await?;
        let tree = self.folder_tree(app_id, &synced).await?;
        one_of_each_name(&mut remote);
        // A file the user has but doesn't share is never written over.
        let skipped = &mut remote.skipped;
        remote.files.retain(|f| {
            let own = tree.kept.contains(&f.path) && root.join(&f.path).exists();
            if own {
                skipped.push(format!("{} (yours stays: it isn't shared)", f.path));
            }
            !own
        });
        // Until the first push or pull there is nothing in common to compare with.
        let first = link.synced_at.is_none();
        let take: Vec<&TreeFile> = remote
            .files
            .iter()
            .filter(|f| {
                let same = tree.files.get(&f.path).is_some_and(|l| l.sha == f.sha);
                let mine = !first && synced.get(&f.path) == Some(&f.sha);
                !same && !mine
            })
            .collect();
        let remove = gone_from_github(&tree, &synced, &remote, first);
        let count = take.len();
        if !take.is_empty() || !remove.is_empty() {
            let incoming = dir.with_extension("in");
            let outcome = async {
                let _ = tokio::fs::remove_dir_all(&incoming).await;
                tokio::fs::create_dir_all(&incoming).await?;
                let files = self.fetch_into(&incoming, token, &link, &take).await?;
                let changes: Vec<(String, Option<String>)> = remove
                    .iter()
                    .map(|p| (p.clone(), None))
                    .chain(take.iter().map(|f| (f.path.clone(), Some(f.sha.clone()))))
                    .collect();
                let (old, before) = (link.clone(), synced.clone());
                blocking(move || {
                    keep_for_undo(&root, &dir, old, before, &changes)?;
                    let mut failed = Vec::new();
                    // Removing comes first: on Windows `Hero.js` and `hero.js` are one file.
                    for path in &remove {
                        let gone = inside(&root, path).and_then(|p| {
                            std::fs::remove_file(p).map_err(|e| format!("{path}: {e}"))
                        });
                        failed.extend(gone.err());
                    }
                    for (path, from) in &files {
                        failed.extend(put(&root, from, path).err());
                    }
                    Ok(failed)
                })
                .await
            }
            .await;
            let _ = tokio::fs::remove_dir_all(&incoming).await;
            let failed = outcome?;
            if !failed.is_empty() {
                // The link stays where it was, so the rest can be pulled again.
                return Err(invalid(format!(
                    "Not everything was pulled: {}. Close programs that use these files and pull \
                     again.",
                    failed.join("; ")
                )));
            }
        }
        tracing::info!(
            "pulled {}/{}@{} into a project's folder",
            link.owner,
            link.repo,
            short_sha(&head)
        );
        let mut now: GitHubFiles = remote
            .files
            .iter()
            .map(|f| (f.path.clone(), f.sha.clone()))
            .collect();
        // Those that stayed here are on GitHub all the same.
        for (path, sha) in &synced {
            if tree.kept.contains(path) {
                now.entry(path.clone()).or_insert_with(|| sha.clone());
            }
        }
        link.head_sha = Some(head.clone());
        link.synced_at = Some(now_ms());
        self.store().save_app_github(&link, &now).await?;
        let mut status = self.status(app_id, false).await?;
        status.remote_sha = Some(head.clone());
        status.state = sync_state(&link, Some(&head), !status.changes.is_empty());
        Ok(GitHubPulled {
            sha: head,
            files: u32::try_from(count).unwrap_or(u32::MAX),
            skipped: remote.skipped,
            checkpoint: None,
            status,
        })
    }

    /// Takes the last pull into a project's folder back. Files that were changed since stay.
    pub async fn undo_pull(&self, app_id: &str) -> Result<GitHubUndone> {
        let (dir, undo) = self
            .read_undo(app_id)
            .ok_or_else(|| invalid("There is no pull to undo."))?;
        let root = self.usable_folder(app_id).await?;
        let (files, kept, undo) = blocking(move || {
            let (files, kept) = take_back(&root, &dir, &undo);
            Ok((files, kept, undo))
        })
        .await?;
        self.store()
            .save_app_github(&undo.link, &undo.synced)
            .await?;
        self.forget_undo(app_id);
        Ok(GitHubUndone {
            files,
            kept,
            status: self.status(app_id, true).await?,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_remote_is_read_without_what_it_may_hide() {
        for url in [
            "https://github.com/octo/site.git",
            "https://octo:ghp_secret@github.com/octo/site.git",
            "git@github.com:octo/site.git",
            "ssh://git@github.com/octo/site",
            "https://github.com/octo/site/",
        ] {
            assert_eq!(repo_of_remote(url).as_deref(), Some("octo/site"), "{url}");
        }
        for url in [
            "https://gitlab.com/octo/site.git",
            "https://github.com.example.org/octo/site.git",
            "/home/me/site.git",
            "https://github.com/octo",
        ] {
            assert_eq!(repo_of_remote(url), None, "{url}");
        }
        let config = "[core]\n\tbare = false\n[remote \"backup\"]\n\turl = /mnt/x\n\
                      [remote \"origin\"]\n\turl = git@github.com:octo/site.git\n";
        assert_eq!(
            remote_in(config).as_deref(),
            Some("git@github.com:octo/site.git")
        );
        assert_eq!(remote_in("[core]\n"), None);
    }

    #[test]
    fn a_folder_inside_a_working_copy_is_under_git() {
        let dir = tempfile::tempdir().expect("temp dir");
        let sub = dir.path().join("site/templates");
        std::fs::create_dir_all(&sub).expect("dirs");
        assert_eq!(git_folder(&sub), None);
        let git = dir.path().join("site/.git");
        std::fs::create_dir_all(&git).expect("dirs");
        std::fs::write(git.join("HEAD"), "ref: refs/heads/feature/x\n").expect("writes");
        // No remote yet.
        let g = git_folder(&sub).expect("git");
        assert_eq!((g.repo, g.branch.as_deref()), (None, Some("feature/x")));
        std::fs::write(
            git.join("config"),
            "[remote \"origin\"]\n url = https://github.com/octo/site.git\n",
        )
        .expect("writes");
        let g = git_folder(&sub).expect("git");
        assert_eq!(g.html_url.as_deref(), Some("https://github.com/octo/site"));
        // A worktree: `.git` is a file.
        let tree = dir.path().join("wt");
        let meta = git.join("worktrees/wt");
        std::fs::create_dir_all(&tree).expect("dirs");
        std::fs::create_dir_all(&meta).expect("dirs");
        std::fs::write(tree.join(".git"), format!("gitdir: {}\n", meta.display())).expect("w");
        std::fs::write(meta.join("HEAD"), "ref: refs/heads/wt\n").expect("writes");
        std::fs::write(meta.join("commondir"), "../..\n").expect("writes");
        let g = git_folder(&tree).expect("git");
        assert_eq!(
            (g.repo.as_deref(), g.branch.as_deref()),
            (Some("octo/site"), Some("wt"))
        );
    }

    #[test]
    fn site_settings_and_copies_are_told_from_code() {
        let dir = tempfile::tempdir().expect("temp dir");
        let is = |name: &str, text: &str| {
            let at = dir.path().join("f");
            std::fs::write(&at, text).expect("writes");
            private(name, &at).is_some()
        };
        assert!(is("configuration.php", "<?php\nclass JConfig {\n"));
        assert!(!is(
            "com_shop/configuration.php",
            "<?php class ShopConfig {}"
        ));
        assert!(is("www/wp-config.php", "<?php"));
        assert!(!is("wp-config-sample.php", "<?php"));
        assert!(is("db.sql", "-- MariaDB dump 10.19\n"));
        assert!(is("site.sql", "-- phpMyAdmin SQL Dump\n"));
        assert!(!is(
            "sql/install.mysql.utf8.sql",
            "CREATE TABLE IF NOT EXISTS"
        ));
        assert!(is("backup.sql.gz", "") && is("site-1.jpa", ""));
        assert!(!is("index.php", "<?php"));
    }
}
