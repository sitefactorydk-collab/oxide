//! Checkpoints of a game's folder (Phase 51).
//!
//! A checkpoint is a list of files with their contents' hashes (the manifest, in the
//! database); each content is stored once under `<data>/games/<id>/files/`, however many
//! checkpoints have it. That suits games: textures and models are large and rarely change,
//! where the App Builder's checkpoints copy every file.
//!
//! A file that has the size and time the last checkpoint noted isn't read again, unless it
//! changed so close to that checkpoint that its time couldn't tell.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::io::{Read, Write};
use std::path::{Component, Path, PathBuf};
use std::sync::Arc;

use oxide_core::{
    FileChangeKind, GameAssetVersion, GameChange, GameCheckpoint, GameCheckpointSummary,
    GameCheckpoints, GameFile, GameLeftOut, GameLeftOutReason, GameRestorePlan,
};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use super::files::scan;
use super::{Games, blocking, invalid};
use crate::error::AgentError;

/// Larger files aren't kept.
pub const MAX_FILE: u64 = 50 * 1024 * 1024;
/// What one game's checkpoints may take; the oldest go first.
pub const MAX_STORE: u64 = 2 * 1024 * 1024 * 1024;
/// The most checkpoints of one game.
const MAX_CHECKPOINTS: usize = 200;
/// How many changes a checkpoint's summary names.
const NAMED_CHANGES: usize = 5;
/// The most left-out files a summary names.
const NAMED_LEFT_OUT: usize = 100;
/// A file changed this close before a checkpoint is read again for the next one.
const RECENT_MS: i64 = 2_000;

/// The sizes above, smaller in tests.
#[derive(Debug, Clone, Copy)]
pub struct Limits {
    pub max_file: u64,
    pub max_store: u64,
}

impl Default for Limits {
    fn default() -> Self {
        Self {
            max_file: MAX_FILE,
            max_store: MAX_STORE,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
struct Entry {
    /// The content's SHA-256, in hex.
    h: String,
    /// Its size.
    s: u64,
    /// The file's modification time.
    m: i64,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
struct Manifest {
    /// When the folder was read.
    at: i64,
    files: BTreeMap<String, Entry>,
    /// Files that were there but aren't kept.
    #[serde(default)]
    left_out: Vec<String>,
}

impl Manifest {
    fn parse(text: &str) -> Result<Self, AgentError> {
        serde_json::from_str(text).map_err(|e| invalid(format!("A checkpoint is damaged: {e}")))
    }

    fn same_files(&self, other: &Self) -> bool {
        self.left_out == other.left_out
            && self.files.len() == other.files.len()
            && self
                .files
                .iter()
                .zip(&other.files)
                .all(|((p, a), (q, b))| p == q && a.h == b.h)
    }

    fn changes_since(&self, old: &Self) -> Vec<GameChange> {
        let mut out: Vec<GameChange> = self
            .files
            .iter()
            .filter_map(|(path, e)| {
                let kind = match old.files.get(path) {
                    None => FileChangeKind::Added,
                    Some(o) if o.h != e.h => FileChangeKind::Changed,
                    Some(_) => return None,
                };
                Some(GameChange {
                    path: path.clone(),
                    kind,
                })
            })
            .collect();
        out.extend(
            old.files
                .keys()
                .filter(|p| !self.files.contains_key(*p) && !self.left_out.contains(*p))
                .map(|p| GameChange {
                    path: p.clone(),
                    kind: FileChangeKind::Deleted,
                }),
        );
        out
    }
}

/// Where a content is kept.
pub(crate) fn blob(store: &Path, hash: &str) -> PathBuf {
    store.join(&hash[..2]).join(hash)
}

/// A hash from a manifest is only ever used as a file name when it looks like one.
pub(crate) fn valid_hash(h: &str) -> bool {
    h.len() == 64 && h.bytes().all(|b| b.is_ascii_hexdigit())
}

/// The hash a checkpoint would give a file's content.
pub(super) fn hash_of(file: &Path) -> std::io::Result<String> {
    let mut from = std::fs::File::open(file)?;
    let mut hash = Sha256::new();
    std::io::copy(&mut from, &mut hash)?;
    Ok(hash.finalize().iter().map(|b| format!("{b:02x}")).collect())
}

/// Copies a file into the store under its content's hash. What is hashed is what is kept,
/// even when the file changes meanwhile.
fn keep(file: &Path, store: &Path) -> std::io::Result<(String, u64)> {
    let mut from = std::fs::File::open(file)?;
    std::fs::create_dir_all(store)?;
    let tmp = store.join(format!("tmp-{}", uuid::Uuid::now_v7()));
    let copied = (|| {
        let mut to = std::fs::File::create_new(&tmp)?;
        let mut hash = Sha256::new();
        let mut size = 0u64;
        let mut buf = vec![0u8; 256 * 1024];
        loop {
            let n = from.read(&mut buf)?;
            if n == 0 {
                break;
            }
            hash.update(&buf[..n]);
            to.write_all(&buf[..n])?;
            size += n as u64;
        }
        to.flush()?;
        let hash: String = hash.finalize().iter().map(|b| format!("{b:02x}")).collect();
        drop(to);
        let at = blob(store, &hash);
        if at.is_file() {
            std::fs::remove_file(&tmp)?;
        } else {
            if let Some(dir) = at.parent() {
                std::fs::create_dir_all(dir)?;
            }
            std::fs::rename(&tmp, &at)?;
        }
        Ok((hash, size))
    })();
    if copied.is_err() {
        let _ = std::fs::remove_file(&tmp);
    }
    copied
}

/// Reads the folder: every file's hash, its content kept in `store`.
fn read_folder(
    root: &Path,
    store: &Path,
    last: Option<&Manifest>,
    limits: Limits,
) -> Result<(Manifest, Vec<GameLeftOut>), String> {
    let at = oxide_store::now_ms();
    let found = scan(root)?;
    let total: u64 = found
        .iter()
        .filter(|f| f.size <= limits.max_file)
        .map(|f| f.size)
        .sum();
    if total > limits.max_store {
        return Err(format!(
            "The game's folder is larger than the {} kept for checkpoints.",
            crate::attachments::format_bytes(limits.max_store)
        ));
    }
    let mut m = Manifest {
        at,
        ..Manifest::default()
    };
    let mut left_out = Vec::new();
    for f in found {
        let mut skip = |reason, m: &mut Manifest| {
            m.left_out.push(f.path.clone());
            if left_out.len() < NAMED_LEFT_OUT {
                left_out.push(GameLeftOut {
                    path: f.path.clone(),
                    size: f.size,
                    reason,
                });
            }
        };
        if f.size > limits.max_file {
            skip(GameLeftOutReason::TooLarge, &mut m);
            continue;
        }
        let known = last.and_then(|l| {
            let e = l.files.get(&f.path)?;
            (e.s == f.size
                && e.m == f.modified_at
                && f.modified_at < l.at - RECENT_MS
                && valid_hash(&e.h)
                && blob(store, &e.h).is_file())
            .then(|| e.h.clone())
        });
        let hash = match known {
            Some(h) => h,
            None => match keep(&root.join(&f.path), store) {
                Ok((h, _)) => h,
                // Gone since the folder was listed.
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => continue,
                Err(e) => {
                    tracing::info!("a game's file isn't in the checkpoint: {e}");
                    skip(GameLeftOutReason::Unreadable, &mut m);
                    continue;
                }
            },
        };
        m.files.insert(
            f.path,
            Entry {
                h: hash,
                s: f.size,
                m: f.modified_at,
            },
        );
    }
    Ok((m, left_out))
}

/// Every kept content with its size.
fn kept(store: &Path) -> Vec<(PathBuf, u64)> {
    let list = |d: &Path| -> Vec<std::fs::DirEntry> {
        std::fs::read_dir(d)
            .map(|rd| rd.flatten().collect())
            .unwrap_or_default()
    };
    let mut out = Vec::new();
    for e in list(store) {
        let inside = if e.file_type().is_ok_and(|t| t.is_dir()) {
            list(&e.path())
        } else {
            vec![e]
        };
        for f in inside {
            let size = f.metadata().map(|m| m.len()).unwrap_or(0);
            out.push((f.path(), size));
        }
    }
    out
}

/// A manifest's path as one inside `root`; its folder must not lead out through a link.
pub(crate) fn inside(root: &Path, path: &str) -> Result<PathBuf, String> {
    let rel = Path::new(path);
    if path.is_empty() || !rel.components().all(|c| matches!(c, Component::Normal(_))) {
        return Err(format!("{path}: not a path in the folder"));
    }
    let full = root.join(rel);
    let near = full
        .ancestors()
        .skip(1)
        .find_map(|a| std::fs::canonicalize(a).ok())
        .ok_or_else(|| format!("{path}: the folder is gone"))?;
    let real = std::fs::canonicalize(root).map_err(|e| e.to_string())?;
    if !near.starts_with(&real) {
        return Err(format!("{path}: its folder leads out of this one"));
    }
    Ok(full)
}

/// Writes the content of `from` over a file, whole or not at all.
pub(crate) fn put(root: &Path, from: &Path, path: &str) -> Result<(), String> {
    let to = inside(root, path)?;
    let dir = to.parent().ok_or("no folder")?;
    let failed = |e: std::io::Error| format!("{path}: {e}");
    std::fs::create_dir_all(dir).map_err(failed)?;
    let tmp = dir.join(format!(".oxide-{}.tmp", uuid::Uuid::now_v7()));
    let done = std::fs::copy(from, &tmp).and_then(|_| {
        // A copy keeps no old time, so pages and checkpoints see that the file changed.
        std::fs::File::options()
            .write(true)
            .open(&tmp)?
            .set_modified(std::time::SystemTime::now())?;
        std::fs::rename(&tmp, &to)
    });
    if done.is_err() {
        let _ = std::fs::remove_file(&tmp);
    }
    done.map_err(failed)
}

impl Games {
    /// The contents a file had in the checkpoints, newest first; `now`: the hash of the one it
    /// has, which is left out. Only those Oxide still has.
    pub(super) async fn versions_of(
        &self,
        id: &str,
        path: &str,
        now: Option<&str>,
    ) -> Result<Vec<GameAssetVersion>, AgentError> {
        let list = self.0.store.list_game_checkpoints(id).await?;
        let mut manifests: HashMap<String, String> =
            self.0.store.game_manifests(id).await?.into_iter().collect();
        let store = self.checkpoint_store(id)?;
        let (path, now) = (path.to_owned(), now.map(str::to_owned));
        blocking(move || {
            let mut seen: HashSet<String> = now.into_iter().collect();
            let mut out = Vec::new();
            for c in list {
                let Some(e) = manifests
                    .remove(&c.id)
                    .and_then(|m| Manifest::parse(&m).ok())
                    .and_then(|mut m| m.files.remove(&path))
                else {
                    continue;
                };
                if valid_hash(&e.h) && seen.insert(e.h.clone()) && blob(&store, &e.h).is_file() {
                    out.push(GameAssetVersion {
                        hash: e.h,
                        size: e.s,
                        checkpoint: c.label,
                        created_at: c.created_at,
                    });
                }
            }
            Ok(out)
        })
        .await
    }

    /// Where the contents of a game's checkpoints are kept.
    pub(super) fn checkpoint_store(&self, id: &str) -> Result<PathBuf, AgentError> {
        Ok(self
            .dir_of(id)
            .ok_or(AgentError::NotFound("game"))?
            .join("files"))
    }

    /// One reader or writer of a game's checkpoints at a time.
    async fn checkpoint_turn(&self, id: &str) -> tokio::sync::OwnedMutexGuard<()> {
        let lock = {
            let mut all = self
                .0
                .checkpointing
                .lock()
                .unwrap_or_else(|e| e.into_inner());
            Arc::clone(all.entry(id.to_owned()).or_default())
        };
        lock.lock_owned().await
    }

    pub async fn checkpoints(&self, id: &str) -> Result<GameCheckpoints, AgentError> {
        let list = self.0.store.list_game_checkpoints(id).await?;
        let problem = self.problems().get(id).cloned();
        Ok(GameCheckpoints { list, problem })
    }

    fn problems(&self) -> std::sync::MutexGuard<'_, HashMap<String, String>> {
        self.0
            .checkpoint_problems
            .lock()
            .unwrap_or_else(|e| e.into_inner())
    }

    /// Keeps the folder as it is now. `None`: nothing changed since the last checkpoint.
    pub async fn checkpoint(
        &self,
        id: &str,
        label: &str,
    ) -> Result<Option<GameCheckpoint>, AgentError> {
        let _turn = self.checkpoint_turn(id).await;
        let made = self.checkpoint_now(id, label).await;
        match &made {
            Ok(_) => self.problems().remove(id),
            Err(e) => self.problems().insert(id.to_owned(), e.to_string()),
        };
        Ok(made?.0)
    }

    /// The new checkpoint (if anything changed) and the folder's manifest.
    async fn checkpoint_now(
        &self,
        id: &str,
        label: &str,
    ) -> Result<(Option<GameCheckpoint>, Manifest), AgentError> {
        let folder = PathBuf::from(self.folder(id).await?);
        let store = self.checkpoint_store(id)?;
        let last = match self.0.store.game_checkpoint(id, None).await? {
            // One damaged manifest must not stop later checkpoints.
            Some((_, m)) => Manifest::parse(&m).ok(),
            None => None,
        };
        let limits = self.0.limits;
        let (now, summary, last) = blocking(move || {
            let (now, left_out) =
                read_folder(&folder, &store, last.as_ref(), limits).map_err(AgentError::Invalid)?;
            let changes = last
                .as_ref()
                .map(|l| now.changes_since(l))
                .unwrap_or_default();
            let summary = GameCheckpointSummary {
                files: u32::try_from(now.files.len()).unwrap_or(u32::MAX),
                change_count: u32::try_from(changes.len()).unwrap_or(u32::MAX),
                changes: changes.into_iter().take(NAMED_CHANGES).collect(),
                left_out,
            };
            Ok((now, summary, last))
        })
        .await?;
        if last.is_some_and(|l| l.same_files(&now)) {
            return Ok((None, now));
        }
        let text = serde_json::to_string(&now).map_err(invalid)?;
        let made = self
            .0
            .store
            .add_game_checkpoint(id, label, &summary, &text)
            .await?;
        if let Err(e) = self.make_room(id).await {
            tracing::warn!("couldn't tidy a game's checkpoints: {e}");
        }
        Ok((Some(made), now))
    }

    /// Drops the oldest checkpoints while there are too many or they take too much room.
    async fn make_room(&self, id: &str) -> Result<(), AgentError> {
        let store = self.checkpoint_store(id)?;
        let max = self.0.limits.max_store;
        let count = self.0.store.list_game_checkpoints(id).await?.len();
        let at = store.clone();
        let used = blocking(move || Ok(kept(&at).iter().map(|(_, s)| s).sum::<u64>())).await?;
        if used <= max && count <= MAX_CHECKPOINTS {
            return Ok(());
        }
        let all = self.0.store.game_manifests(id).await?;
        let (gone, needed) = blocking(move || {
            let sets: Vec<(String, HashMap<String, u64>)> = all
                .into_iter()
                .map(|(id, m)| {
                    let files = Manifest::parse(&m).map(|m| m.files).unwrap_or_default();
                    (id, files.into_values().map(|e| (e.h, e.s)).collect())
                })
                .collect();
            let mut users: HashMap<&str, u32> = HashMap::new();
            let mut total = 0u64;
            for (h, s) in sets.iter().flat_map(|(_, f)| f) {
                let n = users.entry(h).or_default();
                if *n == 0 {
                    total += s;
                }
                *n += 1;
            }
            let mut drop_first = 0;
            while drop_first + 1 < sets.len()
                && (total > max || sets.len() - drop_first > MAX_CHECKPOINTS)
            {
                for (h, s) in &sets[drop_first].1 {
                    if let Some(n) = users.get_mut(h.as_str()) {
                        *n -= 1;
                        if *n == 0 {
                            total -= s;
                        }
                    }
                }
                drop_first += 1;
            }
            let gone: Vec<String> = sets[..drop_first].iter().map(|(i, _)| i.clone()).collect();
            let needed: HashSet<String> = users
                .into_iter()
                .filter(|(_, n)| *n > 0)
                .map(|(h, _)| h.to_owned())
                .collect();
            Ok((gone, needed))
        })
        .await?;
        // The rows first: contents nobody names are only wasted room, not a broken checkpoint.
        self.0.store.remove_game_checkpoints(&gone).await?;
        blocking(move || {
            for (path, _) in kept(&store) {
                let name = path.file_name().map(|n| n.to_string_lossy().into_owned());
                if !name.is_some_and(|n| needed.contains(&n))
                    && let Err(e) = std::fs::remove_file(&path)
                {
                    tracing::info!("couldn't remove an old checkpoint's file: {e}");
                }
            }
            Ok(())
        })
        .await
    }

    async fn checkpoint_with_files(
        &self,
        id: &str,
        checkpoint: &str,
    ) -> Result<(GameCheckpoint, Manifest), AgentError> {
        let (c, m) = self
            .0
            .store
            .game_checkpoint(id, Some(checkpoint))
            .await?
            .ok_or(AgentError::NotFound("checkpoint"))?;
        Ok((c, Manifest::parse(&m)?))
    }

    /// A folder of its own for a repository that is being imported.
    pub(crate) fn importing(&self) -> PathBuf {
        self.0
            .dir
            .join(format!("importing-{}", uuid::Uuid::now_v7()))
    }

    /// Where files wait before [`Games::bring_in`].
    pub(crate) fn incoming(&self, id: &str) -> Result<PathBuf, AgentError> {
        Ok(self
            .dir_of(id)
            .ok_or(AgentError::NotFound("game"))?
            .join("incoming"))
    }

    /// Writes files from elsewhere into the game's folder (a path there, and where its content
    /// is) and removes others, between two checkpoints. When the first can't be made, nothing
    /// changes. Returns the second one's id, and what couldn't be done, one line per file.
    pub(crate) async fn bring_in(
        &self,
        id: &str,
        (before, after): (&str, &str),
        files: Vec<(String, PathBuf)>,
        remove: Vec<String>,
    ) -> Result<(Option<String>, Vec<String>), AgentError> {
        let _turn = self.checkpoint_turn(id).await;
        let folder = PathBuf::from(self.folder(id).await?);
        let (_, now) = self.checkpoint_now(id, before).await?;
        let failed = blocking(move || {
            let mut failed = Vec::new();
            // Removing comes first: on Windows `Hero.js` and `hero.js` are one file.
            for path in remove.iter().filter(|p| now.files.contains_key(*p)) {
                let gone = inside(&folder, path)
                    .and_then(|p| std::fs::remove_file(p).map_err(|e| format!("{path}: {e}")));
                failed.extend(gone.err());
            }
            for (path, from) in &files {
                if now.left_out.contains(path) {
                    failed.push(format!(
                        "{path}: left as it is, because its present content isn't in a checkpoint"
                    ));
                } else {
                    failed.extend(put(&folder, from, path).err());
                }
            }
            Ok(failed)
        })
        .await?;
        let made = match self.checkpoint_now(id, after).await {
            Ok((made, _)) => made.map(|c| c.id),
            Err(e) => {
                tracing::warn!("couldn't make a checkpoint after bringing files in: {e}");
                None
            }
        };
        Ok((made, failed))
    }

    /// What restoring a checkpoint would change. Changes nothing.
    pub async fn restore_plan(
        &self,
        id: &str,
        checkpoint: &str,
    ) -> Result<GameRestorePlan, AgentError> {
        let _turn = self.checkpoint_turn(id).await;
        let (c, then) = self.checkpoint_with_files(id, checkpoint).await?;
        let last = self.0.store.game_checkpoint(id, None).await?;
        let last = last.and_then(|(_, m)| Manifest::parse(&m).ok());
        let folder = PathBuf::from(self.folder(id).await?);
        let store = self.checkpoint_store(id)?;
        let limits = self.0.limits;
        blocking(move || {
            // Reading keeps the contents too: the checkpoint before the restore needs them.
            let (now, _) =
                read_folder(&folder, &store, last.as_ref(), limits).map_err(AgentError::Invalid)?;
            let mut plan = GameRestorePlan {
                checkpoint: c,
                replaced: Vec::new(),
                returned: Vec::new(),
                newer: Vec::new(),
            };
            for (path, e) in &then.files {
                match now.files.get(path) {
                    Some(n) if n.h == e.h => {}
                    Some(_) => plan.replaced.push(path.clone()),
                    // There, but too large or held open now.
                    None if now.left_out.contains(path) => plan.replaced.push(path.clone()),
                    None => plan.returned.push(path.clone()),
                }
            }
            plan.newer = now
                .files
                .iter()
                .filter(|(p, _)| !then.files.contains_key(*p) && !then.left_out.contains(*p))
                .map(|(p, e)| GameFile {
                    path: p.clone(),
                    size: e.s,
                    modified_at: e.m,
                })
                .collect();
            Ok(plan)
        })
        .await
    }

    /// Puts a checkpoint's files back. `remove`: files made since that go too. The folder as
    /// it is now becomes a checkpoint first, so a restore can be undone; when that fails,
    /// nothing changes. Returns what couldn't be done, one line per file.
    pub async fn restore(
        &self,
        id: &str,
        checkpoint: &str,
        remove: Vec<String>,
    ) -> Result<Vec<String>, AgentError> {
        let _turn = self.checkpoint_turn(id).await;
        let (c, then) = self.checkpoint_with_files(id, checkpoint).await?;
        let folder = PathBuf::from(self.folder(id).await?);
        let store = self.checkpoint_store(id)?;
        // Everything must be there before anything changes.
        let (at, files) = (store.clone(), then.files.clone());
        blocking(move || {
            match files
                .iter()
                .find(|(_, e)| !valid_hash(&e.h) || !blob(&at, &e.h).is_file())
            {
                Some((path, _)) => Err(invalid(format!(
                    "This checkpoint can't be restored: Oxide no longer has its {path}."
                ))),
                None => Ok(()),
            }
        })
        .await?;
        let (_, now) = self
            .checkpoint_now(id, &format!("Before restoring “{}”", c.label))
            .await?;
        // The new checkpoint may have pushed out the one to restore.
        self.checkpoint_with_files(id, checkpoint).await?;
        let failed = blocking(move || {
            let mut failed = Vec::new();
            let mut unsaved = |path: &str| {
                let lost = now.left_out.iter().any(|p| p == path);
                if lost {
                    failed.push(format!(
                        "{path}: left as it is, because its present content isn't in a checkpoint"
                    ));
                }
                lost
            };
            let mut todo = Vec::new();
            // Removing comes first: on Windows `Hero.js` and `hero.js` are one file.
            for path in &remove {
                let made_since = now.files.contains_key(path)
                    && !then.files.contains_key(path)
                    && !then.left_out.contains(path);
                if made_since {
                    todo.push((path.clone(), None));
                }
            }
            for (path, e) in &then.files {
                if now.files.get(path).is_none_or(|n| n.h != e.h) && !unsaved(path) {
                    todo.push((path.clone(), Some(e.h.clone())));
                }
            }
            for (path, hash) in todo {
                let done = match hash {
                    Some(h) => put(&folder, &blob(&store, &h), &path),
                    None => inside(&folder, &path)
                        .and_then(|p| std::fs::remove_file(p).map_err(|e| format!("{path}: {e}"))),
                };
                if let Err(e) = done {
                    failed.push(e);
                }
            }
            Ok(failed)
        })
        .await?;
        if let Err(e) = self
            .checkpoint_now(id, &format!("Restored “{}”", c.label))
            .await
        {
            tracing::warn!("couldn't make a checkpoint after a restore: {e}");
        }
        Ok(failed)
    }
}
