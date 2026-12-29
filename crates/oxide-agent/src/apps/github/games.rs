//! Creative Studio's games on GitHub: their files are a folder of the user's.
//!
//! - **What goes there:** the folder's files without hidden ones (`.env`, `.git`), those the
//!   game's `.gitignore` names, `node_modules`, `_to_delete` and files over 25 MB. Contents are
//!   read when they are sent; hashes are remembered by size and time.
//! - **A pull** works per file, like git: what only GitHub changed is taken, what only the user
//!   changed stays, and where both did, GitHub's is taken. The folder becomes a checkpoint
//!   before and after, so every version can be had back.
//! - **An import** makes a new folder of a repository's files. They come as one zip, since
//!   GitHub allows few requests without an account; each is checked against the commit.

use std::collections::{BTreeSet, HashSet};
use std::path::Path;

use oxide_core::{
    Game, GitHubGame, ImportGitHubGame, MAX_GITHUB_GAME_FILE, github_game_path, github_game_readme,
    github_game_readme_title, github_id_of_game,
};

use super::*;
use crate::games::files::{LEFT_OUT_FOLDERS, MAX_FILES, scan};
use crate::games::templates::Source;
use crate::games::{clear_page, pages_among, title_in};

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

/// How long a repository's zip may take to arrive.
const DOWNLOAD_TIME: Duration = Duration::from_secs(30 * 60);
/// A game's own list of files that don't belong in the repository. It is hidden, but the game
/// needs it here to go on leaving them out.
const GITIGNORE: &str = ".gitignore";

/// A repository that was read and waits for a title and a folder.
#[derive(Clone)]
pub(super) struct PendingGame {
    account: String,
    owner: String,
    repo: String,
    branch: String,
    sha: String,
    files: Vec<TreeFile>,
    /// `README.md` is Oxide's, not the game's.
    oxides_readme: bool,
    at: Instant,
}

/// Unpacks the files of `wanted` (path → hash) and the `.gitignore` from GitHub's zip into
/// `dir`. Returns where each is; one that isn't as in the commit is left out.
fn unpack(
    zip: &Path,
    dir: &Path,
    wanted: &HashMap<String, String>,
) -> Result<HashMap<String, std::path::PathBuf>> {
    use oxide_mcp::archive::{read_entries, read_entry};
    let unreadable = |e: String| invalid(format!("GitHub's zip can't be read: {e}"));
    let mut zip = std::fs::File::open(zip)?;
    let entries = read_entries(&mut zip).map_err(|e| unreadable(e.to_string()))?;
    let mut out = HashMap::new();
    for e in entries.iter().filter(|e| !e.is_dir()) {
        // GitHub's zip holds everything in `<owner>-<repo>-<sha>/`.
        let Some((_, path)) = e.name.split_once('/') else {
            continue;
        };
        let sha = wanted.get(path);
        if sha.is_none() && path != GITIGNORE {
            continue;
        }
        let Ok(bytes) = read_entry(&mut zip, e, MAX_GITHUB_GAME_FILE) else {
            continue;
        };
        if sha.is_some_and(|s| *s != git_blob_sha(&bytes)) {
            continue;
        }
        let at = dir.join(git_blob_sha(path.as_bytes()));
        std::fs::write(&at, bytes)?;
        out.insert(path.to_owned(), at);
    }
    Ok(out)
}

pub(super) async fn blocking<T: Send + 'static>(
    f: impl FnOnce() -> Result<T> + Send + 'static,
) -> Result<T> {
    tokio::task::spawn_blocking(f)
        .await
        .map_err(|e| invalid(format!("reading the folder failed: {e}")))?
}

fn is_readme(path: &str) -> bool {
    path.eq_ignore_ascii_case(GITHUB_README)
}

/// Why a file that could go to GitHub doesn't (the path, and where it is).
pub(super) type Private = fn(&str, &Path) -> Option<&'static str>;

/// The folder's files as a push sends them, and the hashes for the next time. `private`: a
/// project's folder, with what stays out of its repository; a game's has none.
pub(super) fn read_folder(
    root: &Path,
    synced: &GitHubFiles,
    known: &Hashes,
    title: String,
    readme: String,
    private: Option<Private>,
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
        readme,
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
        if let Some(why) = private.and_then(|p| p(&f.path, &file)) {
            leave_out(why);
            continue;
        }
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
        if private.is_some() {
            // The repository may have one that the folder doesn't: it is left alone.
            tree.kept.insert(GITHUB_README.to_owned());
        } else {
            let bytes = tree.readme.clone().into_bytes();
            tree.files
                .insert(GITHUB_README.to_owned(), LocalFile::new(bytes));
        }
    }
    Ok((tree, hashes))
}

/// Windows can't have two names that differ only in case: the first stays.
pub(super) fn one_of_each_name(remote: &mut RemoteTree) {
    let mut names = HashSet::new();
    let skipped = &mut remote.skipped;
    remote.files.retain(|f| {
        let new = names.insert(f.path.to_lowercase());
        if !new {
            skipped.push(format!("{} (another file has its name)", f.path));
        }
        new
    });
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

/// Files that were deleted on GitHub; one the user changed since stays.
pub(super) fn gone_from_github(
    tree: &LocalTree,
    synced: &GitHubFiles,
    remote: &RemoteTree,
    first: bool,
) -> Vec<String> {
    let still: HashSet<&str> = remote.files.iter().map(|f| f.path.as_str()).collect();
    synced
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
        .collect()
}

impl GitHub {
    /// Downloads files of a commit into `dir`: each one's path, and where it is there.
    pub(super) async fn fetch_into(
        &self,
        dir: &Path,
        token: Option<&Secret>,
        link: &GitHubLink,
        files: &[&TreeFile],
    ) -> Result<Vec<(String, std::path::PathBuf)>> {
        let mut out = Vec::new();
        for f in files {
            let bytes = self.blob(token, &link.owner, &link.repo, &f.sha).await?;
            if git_blob_sha(&bytes) != f.sha {
                return Err(invalid(format!(
                    "{} arrived damaged. Nothing was changed; pull again.",
                    f.path
                )));
            }
            let at = dir.join(git_blob_sha(f.path.as_bytes()));
            tokio::fs::write(&at, bytes).await?;
            out.push((f.path.clone(), at));
        }
        Ok(out)
    }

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
        let (tree, hashes) = blocking(move || {
            let readme = github_game_readme(&title);
            read_folder(&root, &synced, &known, title, readme, None)
        })
        .await?;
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
        one_of_each_name(&mut remote);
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
        let remove = gone_from_github(&tree, &synced, &remote, first);

        let incoming = games.incoming(id)?;
        let outcome: Result<_> = async {
            tokio::fs::create_dir_all(&incoming).await?;
            let files = self.fetch_into(&incoming, token, &link, &take).await?;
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

    /// Reads a repository (`owner/repo`, `@branch`, or an address) for the import dialog.
    pub async fn read_game(&self, spec: &str) -> Result<GitHubGame> {
        let (owner, repo, branch) = parse_github_repo(spec).ok_or_else(|| {
            invalid("Type the repository as owner/name, owner/name@branch or its GitHub address.")
        })?;
        let (account, token, info) = self.find_repo(&owner, &repo).await?;
        let token = token.as_ref();
        let branch = branch.unwrap_or_else(|| {
            info.get("default_branch")
                .and_then(Value::as_str)
                .unwrap_or("main")
                .to_owned()
        });
        let sha = self
            .branch_head(token, &owner, &repo, &branch)
            .await?
            .ok_or_else(|| invalid(format!("{owner}/{repo} has no branch “{branch}”.")))?;
        let mut tree = self
            .remote_tree(&github_id_of_game(""), token, &owner, &repo, &sha)
            .await?;
        one_of_each_name(&mut tree);
        // It does come along.
        tree.skipped
            .retain(|s| !s.starts_with(&format!("{GITIGNORE} (")));
        let pages = pages_among(tree.files.iter().map(|f| f.path.as_str()));
        if pages.is_empty() {
            return Err(invalid(format!(
                "There is no web page (.html) in {owner}/{repo}, so Oxide can't play it. A game \
                 needs one at the top of its repository or one folder down."
            )));
        }
        let entry = clear_page(&pages);
        let text_of = async |path: &str| -> Result<Option<Vec<u8>>> {
            match tree.files.iter().find(|f| f.path == path) {
                Some(f) if f.size < 1024 * 1024 => {
                    Ok(Some(self.blob(token, &owner, &repo, &f.sha).await?))
                }
                _ => Ok(None),
            }
        };
        let readme = text_of(GITHUB_README).await?.unwrap_or_default();
        let readme = String::from_utf8_lossy(&readme);
        let named = github_game_readme_title(&readme).filter(|t| !t.is_empty());
        let title = match named {
            Some(t) => t.to_owned(),
            None => text_of(entry.as_ref().unwrap_or(&pages[0]))
                .await?
                .and_then(|b| title_in(&b))
                .unwrap_or_else(|| repo.clone()),
        };
        let oxides_readme = named.is_some();
        let id = uuid::Uuid::now_v7().to_string();
        let found = GitHubGame {
            token: id.clone(),
            repo: format!("{owner}/{repo}"),
            branch: branch.clone(),
            title,
            entry,
            pages,
            files: u32::try_from(tree.files.len()).unwrap_or(u32::MAX),
            bytes: tree.files.iter().map(|f| f.size).sum(),
            skipped: tree.skipped,
        };
        let mut waiting = lock(&self.inner.game_imports);
        waiting.retain(|_, p| p.at.elapsed() < IMPORT_TTL);
        waiting.insert(
            id,
            PendingGame {
                account,
                owner,
                repo,
                branch,
                sha,
                files: tree.files,
                oxides_readme,
                at: Instant::now(),
            },
        );
        Ok(found)
    }

    /// Makes a game on the shelf of a repository that was read, linked to it.
    pub async fn import_game(&self, input: ImportGitHubGame) -> Result<Game> {
        let games = self.games()?;
        let p = lock(&self.inner.game_imports)
            .get(&input.token)
            .cloned()
            .ok_or_else(|| invalid("That was a while ago. Read the repository again."))?;
        if !p.files.iter().any(|f| f.path == input.entry) {
            return Err(invalid("Pick the page that starts the game."));
        }
        // Said before the download, not after it.
        let place = games.new_folder(&input.place, &input.title).await?;
        if let Some(problem) = place.problem {
            return Err(invalid(problem));
        }
        let dir = games.importing();
        let made = self.import_into(&dir, p.clone(), &input).await;
        let _ = tokio::fs::remove_dir_all(&dir).await;
        let game = made?;
        lock(&self.inner.game_imports).remove(&input.token);
        tracing::info!("imported a game from {}/{}", p.owner, p.repo);
        let link = GitHubLink {
            app_id: github_id_of_game(&game.id),
            account: p.account,
            owner: p.owner,
            repo: p.repo,
            branch: p.branch,
            head_sha: Some(p.sha),
            synced_at: Some(now_ms()),
        };
        let files = p.files.into_iter().map(|f| (f.path, f.sha)).collect();
        // The game is on the shelf already: without its link it is still whole.
        if let Err(e) = self.store().save_app_github(&link, &files).await {
            tracing::warn!("couldn't link an imported game to GitHub: {e}");
        }
        Ok(game)
    }

    async fn import_into(
        &self,
        dir: &Path,
        p: PendingGame,
        input: &ImportGitHubGame,
    ) -> Result<Game> {
        tokio::fs::create_dir_all(dir).await?;
        let token = self.token(&p.account).await?;
        let token = token.as_ref();
        let zip = dir.join("repo.zip");
        let path = format!(
            "/repos/{}/{}/zipball/{}",
            enc(&p.owner),
            enc(&p.repo),
            p.sha
        );
        self.download(token, &path, &zip).await?;
        let wanted: HashMap<String, String> = p
            .files
            .iter()
            .filter(|f| !(p.oxides_readme && f.path == GITHUB_README))
            .map(|f| (f.path.clone(), f.sha.clone()))
            .collect();
        let (from, to, list) = (zip, dir.to_owned(), wanted.clone());
        let mut here = blocking(move || unpack(&from, &to, &list)).await?;
        // A zip can leave files out or change their line endings (`.gitattributes`).
        for (path, sha) in &wanted {
            if here.contains_key(path) {
                continue;
            }
            let bytes = self.blob(token, &p.owner, &p.repo, sha).await?;
            if git_blob_sha(&bytes) != *sha {
                return Err(invalid(format!("{path} arrived damaged. Try again.")));
            }
            let at = dir.join(git_blob_sha(path.as_bytes()));
            tokio::fs::write(&at, bytes).await?;
            here.insert(path.clone(), at);
        }
        let files: Vec<(String, Source)> = here
            .into_iter()
            .map(|(p, at)| (p, Source::File(at)))
            .collect();
        let label = format!("Imported from GitHub ({})", short_sha(&p.sha));
        let place = input.place.clone();
        Ok(self
            .games()?
            .make(
                &input.title,
                place,
                (&input.entry, None),
                &label,
                move |_| Ok(files),
            )
            .await?)
    }

    /// Saves an answer of GitHub's as a file, without holding it in memory.
    async fn download(&self, token: Option<&Secret>, path: &str, to: &Path) -> Result<()> {
        use tokio::io::AsyncWriteExt;
        let mut req = self
            .inner
            .http
            .get(format!("{}{path}", self.inner.api))
            .header("X-GitHub-Api-Version", GITHUB_API_VERSION)
            .timeout(DOWNLOAD_TIME);
        if let Some(t) = token {
            req = req.bearer_auth(t.expose());
        }
        let offline = |e: reqwest::Error| GitHubError::Offline(plain_net_error(&e));
        let mut resp = req.send().await.map_err(offline)?;
        let status = resp.status();
        if !status.is_success() {
            let headers = resp.headers().clone();
            let body = resp.bytes().await.map_err(offline)?;
            return Err(http_error(status, &headers, &body));
        }
        let mut file = tokio::fs::File::create(to).await?;
        let mut size = 0u64;
        while let Some(chunk) = resp.chunk().await.map_err(offline)? {
            size += chunk.len() as u64;
            if size > RULES.max_total {
                return Err(invalid("The repository is too large to be a game."));
            }
            file.write_all(&chunk).await?;
        }
        file.flush().await?;
        Ok(())
    }
}
