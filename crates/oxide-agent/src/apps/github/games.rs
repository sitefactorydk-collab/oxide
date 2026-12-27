//! Creative Studio's games on GitHub: their files are a folder of the user's.
//!
//! - **What goes there:** the folder's files without hidden ones (`.env`, `.git`), those the
//!   game's `.gitignore` names, `node_modules`, `_to_delete` and files over 25 MB. Contents are
//!   read when they are sent; hashes are remembered by size and time.
//! - **A pull** works per file, like git: what only GitHub changed is taken, what only the user
//!   changed stays, and where both did, GitHub's is taken. The folder becomes a checkpoint
//!   before and after, so every version can be had back.

use std::collections::{BTreeSet, HashSet};
use std::path::Path;

use oxide_core::{MAX_GITHUB_GAME_FILE, github_game_path, github_game_readme, github_id_of_game};

use super::*;
use crate::games::files::{LEFT_OUT_FOLDERS, MAX_FILES, scan};

pub(super) const RULES: Rules = Rules {
    path: github_game_path,
    what: "a game",
    max_file: MAX_GITHUB_GAME_FILE,
    max_files: MAX_FILES,
    max_total: 2 * 1024 * 1024 * 1024,
};

/// A file changed this recently is read again: its time couldn't tell another change.
const RECENT_MS: i64 = 2_000;

/// Path → size, time and hash.
pub(super) type Hashes = HashMap<String, (u64, i64, String)>;

async fn blocking<T: Send + 'static>(f: impl FnOnce() -> Result<T> + Send + 'static) -> Result<T> {
    tokio::task::spawn_blocking(f)
        .await
        .map_err(|e| invalid(format!("reading the game's folder failed: {e}")))?
}

fn is_readme(path: &str) -> bool {
    path.eq_ignore_ascii_case(GITHUB_README)
}

/// The folder's files as a push sends them, and the hashes for the next time.
fn read_folder(
    root: &Path,
    synced: &GitHubFiles,
    known: &Hashes,
    title: String,
) -> Result<(LocalTree, Hashes)> {
    let ignored = {
        let mut b = ignore::gitignore::GitignoreBuilder::new(root);
        // A line that can't be read is passed over, as git does.
        let _ = b.add(root.join(".gitignore"));
        b.build().map_err(|e| invalid(format!(".gitignore: {e}")))?
    };
    let now = now_ms();
    let mut hashes = Hashes::new();
    let mut tree = LocalTree {
        files: LocalFiles::new(),
        kept: BTreeSet::new(),
        left_out: Vec::new(),
        from_draft: true,
        readme: github_game_readme(&title),
        name: title,
    };
    for f in scan(root).map_err(invalid)? {
        let hidden = f
            .path
            .split('/')
            .any(|p| p.starts_with('.') || LEFT_OUT_FOLDERS.contains(&p));
        // As in git, a file that is on GitHub already isn't ignored.
        let skipped = hidden
            || (!synced.contains_key(&f.path)
                && ignored
                    .matched_path_or_any_parents(&f.path, false)
                    .is_ignore());
        if skipped {
            tree.kept.insert(f.path);
            continue;
        }
        let why: Option<String> = if !github_game_path(&f.path) {
            Some("its name can't be used everywhere".to_owned())
        } else if f.size > MAX_GITHUB_GAME_FILE {
            Some(format!("larger than {} MB", MAX_GITHUB_GAME_FILE >> 20))
        } else {
            None
        };
        let mut leave_out = |why: &str| {
            tree.left_out.push(format!("{} ({why})", f.path));
            tree.kept.insert(f.path.clone());
        };
        if let Some(why) = why {
            leave_out(&why);
            continue;
        }
        let file = root.join(&f.path);
        let sha = match known.get(&f.path) {
            Some((size, at, sha)) if (*size, *at) == (f.size, f.modified_at) => sha.clone(),
            _ => match std::fs::read(&file) {
                Ok(b) => git_blob_sha(&b),
                // Gone since the folder was listed.
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => continue,
                Err(_) => {
                    leave_out("in use by another program");
                    continue;
                }
            },
        };
        if f.modified_at < now - RECENT_MS {
            hashes.insert(f.path.clone(), (f.size, f.modified_at, sha.clone()));
        }
        let content = Content::File(file);
        tree.files.insert(f.path, LocalFile { sha, content });
    }
    if !tree.files.keys().chain(&tree.kept).any(|p| is_readme(p)) {
        let bytes = tree.readme.clone().into_bytes();
        tree.files
            .insert(GITHUB_README.to_owned(), LocalFile::new(bytes));
    }
    Ok((tree, hashes))
}

/// Files that are about to be pushed and look like they hold keys.
pub(super) async fn key_hits_in(
    tree: &LocalTree,
    synced: &GitHubFiles,
) -> Result<Vec<GitHubKeyHit>> {
    let files: Vec<(String, std::path::PathBuf)> = tree
        .files
        .iter()
        .filter(|(p, f)| synced.get(*p) != Some(&f.sha))
        .filter_map(|(p, f)| match &f.content {
            Content::File(at) => Some((p.clone(), at.clone())),
            Content::Bytes(_) => None,
        })
        .collect();
    blocking(move || {
        let mut out = Vec::new();
        for (path, at) in files {
            // One that can't be read now stops the push when it is sent.
            if let Ok(b) = std::fs::read(at) {
                key_hits(&path, &b, &mut out);
            }
        }
        Ok(out)
    })
    .await
}

impl GitHub {
    pub(super) fn games(&self) -> Result<&Games> {
        self.games
            .as_ref()
            .ok_or_else(|| AgentError::NotFound("game").into())
    }

    pub(super) async fn game_tree(&self, id: &str, synced: &GitHubFiles) -> Result<LocalTree> {
        let games = self.games()?;
        let title = games.get(id).await?.title;
        let root = std::path::PathBuf::from(games.folder(id).await?);
        let known = lock(&self.inner.hashes)
            .get(id)
            .cloned()
            .unwrap_or_default();
        let synced = synced.clone();
        let (tree, hashes) = blocking(move || read_folder(&root, &synced, &known, title)).await?;
        lock(&self.inner.hashes).insert(id.to_owned(), hashes);
        Ok(tree)
    }

    /// The names of the checkpoints since the last sync, oldest first.
    pub(super) async fn game_labels(&self, id: &str, since: Option<i64>) -> Vec<String> {
        let Ok(games) = self.games() else {
            return Vec::new();
        };
        let list = games.checkpoints(id).await.map(|c| c.list);
        list.unwrap_or_default()
            .into_iter()
            .rev()
            .filter(|c| since.is_none_or(|s| c.created_at > s))
            .map(|c| c.label)
            .collect()
    }

    /// Brings a commit into the game's folder.
    pub(super) async fn pull_game(
        &self,
        id: &str,
        mut link: GitHubLink,
        synced: GitHubFiles,
        token: Option<&Secret>,
        head: String,
        mut remote: RemoteTree,
    ) -> Result<GitHubPulled> {
        let games = self.games()?;
        let entry = games.get(id).await?.entry;
        if !remote.files.iter().any(|f| f.path == entry) {
            return Err(invalid(format!(
                "The branch doesn't hold this game: its page {entry} isn't there."
            )));
        }
        let tree = self.game_tree(id, &synced).await?;
        // Windows can't have two names that differ only in case.
        let mut names = HashSet::new();
        let skipped = &mut remote.skipped;
        remote.files.retain(|f| {
            let new = names.insert(f.path.to_lowercase());
            if !new {
                skipped.push(format!("{} (another file has its name)", f.path));
            }
            new
        });
        // Until the first push or pull there is nothing in common to compare with.
        let first = link.synced_at.is_none();
        let own_readme = git_blob_sha(tree.readme.as_bytes());
        let has_readme = tree
            .files
            .iter()
            .any(|(p, f)| is_readme(p) && matches!(f.content, Content::File(_)));
        let take: Vec<&TreeFile> = remote
            .files
            .iter()
            .filter(|f| {
                let same = tree.files.get(&f.path).is_some_and(|l| l.sha == f.sha);
                let mine = !first && synced.get(&f.path) == Some(&f.sha);
                // Oxide's README isn't one of the game's files.
                let oxides = f.path == GITHUB_README && !has_readme && f.sha == own_readme;
                !same && !mine && !oxides
            })
            .collect();
        let still: HashSet<&str> = remote.files.iter().map(|f| f.path.as_str()).collect();
        // Deleted on GitHub; one the user changed since stays.
        let remove: Vec<String> = synced
            .iter()
            .filter(|(p, sha)| {
                !first
                    && !still.contains(p.as_str())
                    && !remote
                        .skipped
                        .iter()
                        .any(|s| s.starts_with(&format!("{p} (")))
                    && tree.files.get(*p).is_some_and(|f| f.sha == **sha)
            })
            .map(|(p, _)| p.clone())
            .collect();

        let incoming = games.incoming(id)?;
        let outcome = async {
            tokio::fs::create_dir_all(&incoming).await?;
            let mut files = Vec::new();
            for f in &take {
                let bytes = self.blob(token, &link.owner, &link.repo, &f.sha).await?;
                if git_blob_sha(&bytes) != f.sha {
                    return Err(invalid(format!(
                        "{} arrived damaged. Nothing was changed; pull again.",
                        f.path
                    )));
                }
                let at = incoming.join(git_blob_sha(f.path.as_bytes()));
                tokio::fs::write(&at, bytes).await?;
                files.push((f.path.clone(), at));
            }
            if files.is_empty() && remove.is_empty() {
                return Ok((None, Vec::new()));
            }
            let after = format!("Pulled from GitHub ({})", short_sha(&head));
            Ok(games
                .bring_in(id, ("Before pulling from GitHub", &after), files, remove)
                .await?)
        }
        .await;
        let _ = tokio::fs::remove_dir_all(&incoming).await;
        let (checkpoint, failed) = outcome?;
        if !failed.is_empty() {
            // The link stays where it was, so the rest can be pulled again.
            return Err(invalid(format!(
                "Not everything was pulled: {}. Close programs that use these files and pull \
                 again; Checkpoints has the game as it was before.",
                failed.join("; ")
            )));
        }
        tracing::info!(
            "pulled {}/{}@{} into a game",
            link.owner,
            link.repo,
            short_sha(&head)
        );
        let count = take.len();
        let now: GitHubFiles = remote
            .files
            .iter()
            .map(|f| (f.path.clone(), f.sha.clone()))
            .collect();
        link.head_sha = Some(head.clone());
        link.synced_at = Some(now_ms());
        self.store().save_app_github(&link, &now).await?;
        let mut status = self.status(&github_id_of_game(id), false).await?;
        status.remote_sha = Some(head.clone());
        status.state = sync_state(&link, Some(&head), !status.changes.is_empty());
        Ok(GitHubPulled {
            sha: head,
            files: u32::try_from(count).unwrap_or(u32::MAX),
            skipped: remote.skipped,
            checkpoint,
            status,
        })
    }
}
