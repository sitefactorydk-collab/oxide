//! Games on the shelf of Creative Studio (Phase 50) and the Game Creator (Phase 51):
//! [`templates`] makes new games, [`files`] is the Code view, [`checkpoints`] keeps versions of
//! a game's folder, [`chat`] is what a game's chats get. Phase 51b added [`scenes`] (levels as
//! data), [`assets`] (the 3D models), [`blender`] (whether Blender can be used) and [`viewer`]
//! (the page that shows a model).
//!
//! A game is an ordinary folder of the user's with a page that starts it. Oxide keeps where
//! it is and the project it belongs to (`oxide-store`'s `games`), and serves it while it is
//! played ([`crate::preview::Previews::mount_game`]). Only the Code view, a restore, a pull from
//! GitHub and a new or imported game write in a game's folder.

pub mod assets;
pub mod blender;
pub mod chat;
pub mod checkpoints;
pub mod files;
pub mod look;
pub mod scenes;
pub mod templates;
pub mod viewer;

use std::collections::HashMap;
use std::io::Cursor;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use base64::Engine as _;
use base64::engine::general_purpose::STANDARD;
use oxide_core::{
    Game, GameFolderInfo, GameProblem, GameProject, GameSession, NewGame, NewProject,
};
use oxide_store::{Store, folder_name};

use crate::error::AgentError;
use crate::preview::Previews;
use crate::tools::files::resolve_grant;
use crate::tools::html::decode_entities;

/// The most pages offered when a folder has no `index.html`.
const MAX_PAGES: usize = 50;
/// The most entries looked at while finding them.
const MAX_SEEN: usize = 5_000;
/// How much of a page is read to find its title.
const TITLE_BYTES: u64 = 256 * 1024;
/// The largest picture accepted from a game's frame, decoded from its `data:` URL.
const MAX_PICTURE_BYTES: usize = 1_500_000;
/// The longest side of a card's picture.
const PICTURE_SIDE: u32 = 640;
const PICTURE_FILE: &str = "picture.jpg";
/// The session that keeps a game served after "Open in browser".
const BROWSER_SESSION: &str = "browser";

struct Inner {
    store: Store,
    previews: Previews,
    /// `<data dir>/games`: a folder per game for what Oxide keeps about it (the picture).
    dir: PathBuf,
    /// Who has each game open; it is served while anyone has.
    sessions: Mutex<HashMap<String, Vec<String>>>,
    sink: Mutex<Arc<dyn chat::GameSink>>,
    /// `game_preview` calls waiting for the window, by request id.
    previews_waiting:
        Mutex<HashMap<String, tokio::sync::oneshot::Sender<oxide_core::GamePreviewReport>>>,
    preview_timeout: Mutex<std::time::Duration>,
    /// Pictures of models waiting for the window, by request id.
    looks_waiting: Mutex<HashMap<String, tokio::sync::oneshot::Sender<Option<String>>>>,
    /// One at a time per game: making and restoring checkpoints.
    checkpointing: Mutex<HashMap<String, Arc<tokio::sync::Mutex<()>>>>,
    /// Why a game's last checkpoint couldn't be made.
    checkpoint_problems: Mutex<HashMap<String, String>>,
    limits: checkpoints::Limits,
    /// One scene file changes at a time.
    scene_editing: tokio::sync::Mutex<()>,
    /// What was read from the files of the games whose models were listed.
    seen_assets: Mutex<HashMap<String, HashMap<String, assets::Seen>>>,
}

/// The shelf. Cheap to clone.
#[derive(Clone)]
pub struct Games(Arc<Inner>);

fn invalid(e: impl std::fmt::Display) -> AgentError {
    AgentError::Invalid(e.to_string())
}

async fn blocking<T: Send + 'static>(
    f: impl FnOnce() -> Result<T, AgentError> + Send + 'static,
) -> Result<T, AgentError> {
    tokio::task::spawn_blocking(f).await.map_err(invalid)?
}

impl Games {
    /// `dir`: where Oxide keeps the cards' pictures and the checkpoints (`<data dir>/games`).
    pub fn new(store: Store, previews: Previews, dir: PathBuf) -> Self {
        Self::with_limits(store, previews, dir, checkpoints::Limits::default())
    }

    /// [`Games::new`] with other sizes for the checkpoints (tests).
    pub fn with_limits(
        store: Store,
        previews: Previews,
        dir: PathBuf,
        limits: checkpoints::Limits,
    ) -> Self {
        Self(Arc::new(Inner {
            store,
            previews,
            dir,
            sessions: Mutex::new(HashMap::new()),
            sink: Mutex::new(Arc::new(chat::NoGameSink)),
            previews_waiting: Mutex::new(HashMap::new()),
            preview_timeout: Mutex::new(chat::preview_timeout()),
            looks_waiting: Mutex::new(HashMap::new()),
            checkpointing: Mutex::new(HashMap::new()),
            checkpoint_problems: Mutex::new(HashMap::new()),
            limits,
            scene_editing: tokio::sync::Mutex::new(()),
            seen_assets: Mutex::new(HashMap::new()),
        }))
    }

    /// The games on the shelf, last played first, with what is wrong with any of them.
    pub async fn list(&self) -> Result<Vec<Game>, AgentError> {
        let mut games = self.0.store.list_games().await?;
        blocking(move || {
            for g in &mut games {
                g.problem = problem_of(g);
            }
            Ok(games)
        })
        .await
    }

    pub(crate) async fn get(&self, id: &str) -> Result<Game, AgentError> {
        let mut game = self.0.store.get_game(id).await?;
        blocking(move || {
            game.problem = problem_of(&game);
            Ok(game)
        })
        .await
    }

    /// Looks into a folder the user picked: its pages, a title, and the project that already
    /// links it.
    pub async fn inspect(&self, folder: &str) -> Result<GameFolderInfo, AgentError> {
        let raw = folder.to_owned();
        let previews = self.0.previews.clone();
        let (folder, pages, title) = blocking(move || {
            let folder = resolve_grant(&raw).map_err(AgentError::Invalid)?;
            let root = std::fs::canonicalize(&folder).map_err(invalid)?;
            if previews.is_protected(&root) {
                return Err(AgentError::Invalid(
                    "That is one of Oxide's own folders. Pick the game's folder.".into(),
                ));
            }
            let pages = pages_in(&root);
            if pages.is_empty() {
                return Err(AgentError::Invalid(format!(
                    "There is no web page (.html) in “{folder}”. Pick the folder with the \
                     game's index.html."
                )));
            }
            let title = title_of(&root.join(&pages[0]));
            Ok((folder, pages, title))
        })
        .await?;
        let entry = clear_page(&pages);
        Ok(GameFolderInfo {
            title: title.unwrap_or_else(|| folder_name(&folder)),
            project: self.project_for(&folder).await?,
            existing: self.0.store.game_in_folder(&folder).await?.map(|g| g.id),
            entry,
            pages,
            folder,
        })
    }

    /// The project that links `folder`, or the nearest folder around it.
    async fn project_for(&self, folder: &str) -> Result<Option<GameProject>, AgentError> {
        let linked = self.0.store.linked_folders().await?;
        let folder = Path::new(folder);
        let mut best: Option<(usize, GameProject)> = None;
        for (path, project) in linked {
            let path = Path::new(&path);
            if folder.starts_with(path) {
                let depth = path.components().count();
                if best.as_ref().is_none_or(|(d, _)| depth > *d) {
                    best = Some((depth, project));
                }
            }
        }
        Ok(best.map(|(_, p)| p))
    }

    /// Puts a game on the shelf. Without a project, one is made with the game's title. The
    /// project gets the folder linked unless a linked folder already holds it.
    pub async fn add(&self, new: NewGame) -> Result<Game, AgentError> {
        let info = self.inspect(&new.folder).await?;
        let entry = info
            .pages
            .iter()
            .find(|p| **p == new.entry)
            .cloned()
            .ok_or_else(|| invalid("Pick the page that starts the game."))?;
        if let Some(id) = info.existing {
            let g = self.0.store.get_game(&id).await?;
            return Err(AgentError::Invalid(format!(
                "This folder is already on the shelf as “{}”.",
                g.title
            )));
        }
        let title = new.title.trim();
        if title.is_empty() {
            return Err(invalid("Give the game a title."));
        }
        let store = &self.0.store;
        let made = match &new.project_id {
            Some(_) => None,
            None => Some(
                store
                    .create_project(NewProject {
                        name: title.to_owned(),
                        description: "A game in Creative Studio.".into(),
                    })
                    .await?
                    .id,
            ),
        };
        let project = new.project_id.as_deref().or(made.as_deref()).unwrap_or("");
        let added = async {
            let folders = store.project_folders(project).await?;
            if !folders
                .iter()
                .any(|f| Path::new(&info.folder).starts_with(&f.path))
            {
                store.add_project_folder(project, &info.folder).await?;
            }
            store
                .add_game(project, &info.folder, &entry, title, None)
                .await
        }
        .await;
        if added.is_err()
            && let Some(id) = &made
        {
            // Don't leave an empty project behind.
            let _ = store.delete_project(id).await;
        }
        Ok(added?)
    }

    pub async fn rename(&self, id: &str, title: &str) -> Result<Game, AgentError> {
        self.0.store.rename_game(id, title).await?;
        self.get(id).await
    }

    /// Takes a game off the shelf: its row and picture go, its folder and project stay.
    pub async fn remove(&self, id: &str) -> Result<(), AgentError> {
        self.0.store.remove_game(id).await?;
        self.forget(id).await;
        Ok(())
    }

    /// Stops serving a game and removes what Oxide kept about it.
    async fn forget(&self, id: &str) {
        self.sessions().remove(id);
        self.seen_assets().remove(id);
        self.0.previews.unmount_game(id);
        // Its repository stays on GitHub.
        let github = oxide_core::github_id_of_game(id);
        if let Err(e) = self.0.store.delete_app_github(&github).await {
            tracing::warn!("couldn't forget a game's link to GitHub: {e}");
        }
        if let Some(dir) = self.dir_of(id)
            && let Err(e) = tokio::fs::remove_dir_all(&dir).await
            && e.kind() != std::io::ErrorKind::NotFound
        {
            tracing::warn!("couldn't remove a game's picture and checkpoints: {e}");
        }
    }

    /// Deletes a project. Its games leave the shelf with it.
    pub async fn delete_project(&self, project_id: &str) -> Result<(), AgentError> {
        let games = self.0.store.list_games().await?;
        self.0.store.delete_project(project_id).await?;
        for g in games.iter().filter(|g| g.project_id == project_id) {
            self.forget(&g.id).await;
        }
        Ok(())
    }

    // ----- Playing -----

    /// Opens a game: it is served until every session is ended with [`Games::stop`].
    pub async fn play(&self, id: &str) -> Result<GameSession, AgentError> {
        if !self.0.previews.framable().await.map_err(invalid)? {
            return Err(invalid(
                "Other programs use every address Oxide can show games at. Open the game in \
                 your browser instead, or restart the computer.",
            ));
        }
        self.open(id, uuid::Uuid::now_v7().to_string()).await
    }

    /// The address to open a game at in the user's browser. It works until Oxide closes or
    /// the game leaves the shelf.
    pub async fn browser_url(&self, id: &str) -> Result<String, AgentError> {
        Ok(self.open(id, BROWSER_SESSION.into()).await?.url)
    }

    async fn open(&self, id: &str, session: String) -> Result<GameSession, AgentError> {
        let game = self.get(id).await?;
        match game.problem {
            Some(GameProblem::FolderMissing) => {
                return Err(AgentError::Invalid(format!(
                    "The game's folder is gone: {}",
                    game.folder
                )));
            }
            Some(GameProblem::PageMissing) => {
                return Err(AgentError::Invalid(format!(
                    "The game's page is gone: {} in {}",
                    game.entry, game.folder
                )));
            }
            None => {}
        }
        // Held before the mount, so a session that ends now can't take it away.
        {
            let mut sessions = self.sessions();
            let open = sessions.entry(id.to_owned()).or_default();
            if !open.contains(&session) {
                open.push(session.clone());
            }
        }
        let mount = match self
            .0
            .previews
            .mount_game(id, Path::new(&game.folder))
            .await
        {
            Ok(m) => m,
            Err(e) => {
                self.stop(id, &session);
                return Err(AgentError::Invalid(e));
            }
        };
        if let Ok(kept) = self.checkpoint_store(id) {
            self.0.previews.set_versions(id, kept);
        }
        let own_origin = self.0.previews.own_hosts().await;
        let base = if own_origin {
            mount.own_url
        } else {
            mount.shared_url
        };
        let page = if game.entry == "index.html" {
            ""
        } else {
            &game.entry
        };
        let url = crate::preview::url_under(&base, page);
        let mut game = self.0.store.touch_game(id).await?;
        game.problem = None;
        Ok(GameSession {
            game,
            session,
            url,
            base_url: base,
            own_origin,
        })
    }

    /// Ends a session; the last one stops the game being served.
    pub fn stop(&self, id: &str, session: &str) {
        let mut sessions = self.sessions();
        let Some(open) = sessions.get_mut(id) else {
            return;
        };
        open.retain(|s| s != session);
        if open.is_empty() {
            sessions.remove(id);
            self.0.previews.unmount_game(id);
        }
    }

    fn sessions(&self) -> std::sync::MutexGuard<'_, HashMap<String, Vec<String>>> {
        self.0.sessions.lock().unwrap_or_else(|e| e.into_inner())
    }

    // ----- Pictures -----

    /// `None` for an id that isn't one of Oxide's (it becomes a folder name).
    fn dir_of(&self, id: &str) -> Option<PathBuf> {
        uuid::Uuid::parse_str(id)
            .ok()
            .map(|u| self.0.dir.join(u.to_string()))
    }

    /// Keeps a frame of the game for its card. `data_url` comes from the game's own page, so
    /// it is decoded and written anew, never stored as it came.
    pub async fn save_picture(&self, id: &str, data_url: &str) -> Result<(), AgentError> {
        self.0.store.get_game(id).await?;
        let dir = self.dir_of(id).ok_or(AgentError::NotFound("game"))?;
        let url = data_url.to_owned();
        blocking(move || {
            let out = clean_jpeg(&url, PICTURE_SIDE)?;
            std::fs::create_dir_all(&dir).map_err(invalid)?;
            std::fs::write(dir.join(PICTURE_FILE), out).map_err(invalid)
        })
        .await?;
        Ok(self.0.store.set_game_picture_time(id).await?)
    }

    /// The card's picture as a `data:` URL.
    pub async fn picture(&self, id: &str) -> Result<Option<String>, AgentError> {
        let Some(dir) = self.dir_of(id) else {
            return Ok(None);
        };
        match tokio::fs::read(dir.join(PICTURE_FILE)).await {
            Ok(b) => Ok(Some(format!(
                "data:image/jpeg;base64,{}",
                STANDARD.encode(b)
            ))),
            Err(_) => Ok(None),
        }
    }

    /// The folder of a game, for the file manager.
    pub async fn folder(&self, id: &str) -> Result<String, AgentError> {
        let g = self.get(id).await?;
        if g.problem == Some(GameProblem::FolderMissing) {
            return Err(AgentError::Invalid(format!(
                "The game's folder is gone: {}",
                g.folder
            )));
        }
        Ok(g.folder)
    }
}

/// A picture from a game's own page, decoded and written anew at most `side` pixels long.
fn clean_jpeg(data_url: &str, side: u32) -> Result<Vec<u8>, AgentError> {
    let bad = || invalid("That isn't a picture Oxide can use.");
    let b64 = data_url
        .strip_prefix("data:image/jpeg;base64,")
        .filter(|b| b.len() / 4 * 3 <= MAX_PICTURE_BYTES)
        .ok_or_else(bad)?;
    let bytes = STANDARD.decode(b64).map_err(|_| bad())?;
    let mut reader = image::ImageReader::with_format(Cursor::new(bytes), image::ImageFormat::Jpeg);
    let mut limits = image::Limits::default();
    limits.max_image_width = Some(4096);
    limits.max_image_height = Some(4096);
    reader.limits(limits);
    let img = reader.decode().map_err(|_| bad())?;
    let img = if img.width().max(img.height()) > side {
        img.thumbnail(side, side)
    } else {
        img
    };
    let mut out = Vec::new();
    image::codecs::jpeg::JpegEncoder::new_with_quality(&mut out, 82)
        .encode_image(&img.to_rgb8())
        .map_err(invalid)?;
    Ok(out)
}

fn problem_of(g: &Game) -> Option<GameProblem> {
    let folder = Path::new(&g.folder);
    if !folder.is_dir() {
        Some(GameProblem::FolderMissing)
    } else if !folder.join(&g.entry).is_file() {
        Some(GameProblem::PageMissing)
    } else {
        None
    }
}

/// The HTML pages in `root` and one level below (`dist/index.html`), as relative paths:
/// `index.html` first, then other index pages, then by name.
fn pages_in(root: &Path) -> Vec<String> {
    let mut pages = Vec::new();
    let mut folders = Vec::new();
    let mut seen = 0;
    let mut look = |dir: &Path, prefix: &str, folders: Option<&mut Vec<(PathBuf, String)>>| {
        let Ok(rd) = std::fs::read_dir(dir) else {
            return;
        };
        let mut found = Vec::new();
        for e in rd.flatten() {
            seen += 1;
            if seen > MAX_SEEN {
                break;
            }
            let name = e.file_name().to_string_lossy().into_owned();
            let Ok(kind) = e.file_type() else { continue };
            if kind.is_dir() {
                let skip = name.starts_with(['.', '_']) || name == "node_modules";
                if !skip {
                    found.push((e.path(), name));
                }
            } else if kind.is_file() {
                let lower = name.to_ascii_lowercase();
                if lower.ends_with(".html") || lower.ends_with(".htm") {
                    pages.push(format!("{prefix}{name}"));
                }
            }
        }
        if let Some(f) = folders {
            *f = found;
        }
    };
    look(root, "", Some(&mut folders));
    folders.sort();
    for (path, name) in &folders {
        look(path, &format!("{name}/"), None);
    }
    sorted_pages(pages)
}

/// Index pages first, then by name; not too many.
fn sorted_pages(mut pages: Vec<String>) -> Vec<String> {
    pages.sort_by_key(|p| {
        let lower = p.to_ascii_lowercase();
        let index = lower == "index.html" || lower.ends_with("/index.html");
        (!index, lower.contains('/'), lower)
    });
    pages.truncate(MAX_PAGES);
    pages
}

/// The pages a game may start with among a repository's files, as in a folder.
pub(crate) fn pages_among<'a>(files: impl Iterator<Item = &'a str>) -> Vec<String> {
    let page = |p: &&str| {
        let lower = p.to_ascii_lowercase();
        (lower.ends_with(".html") || lower.ends_with(".htm"))
            && p.matches('/').count() <= 1
            && !(p.contains('/') && p.starts_with('_'))
    };
    sorted_pages(files.filter(page).map(str::to_owned).collect())
}

/// The page to suggest: the only one, or `index.html`.
pub(crate) fn clear_page(pages: &[String]) -> Option<String> {
    pages
        .first()
        .filter(|p| pages.len() == 1 || p.eq_ignore_ascii_case("index.html"))
        .cloned()
}

/// A page's `<title>`, on one line.
fn title_of(page: &Path) -> Option<String> {
    use std::io::Read as _;
    let mut buf = Vec::new();
    std::fs::File::open(page)
        .ok()?
        .take(TITLE_BYTES)
        .read_to_end(&mut buf)
        .ok()?;
    title_in(&buf)
}

pub(crate) fn title_in(page: &[u8]) -> Option<String> {
    let text = String::from_utf8_lossy(page);
    let lower = text.to_ascii_lowercase();
    let open = lower.find("<title")?;
    let start = open + lower[open..].find('>')? + 1;
    let end = start + lower[start..].find("</title")?;
    let title = decode_entities(&text[start..end])
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    (!title.is_empty()).then(|| {
        title
            .chars()
            .take(oxide_core::MAX_GAME_TITLE_CHARS)
            .collect()
    })
}

#[cfg(test)]
mod tests;
