//! New games (Phase 51): the templates in `game-templates/`, compiled in, and the libraries
//! every one of them shares (`libs.zip`, built by `npm run game-libs`).

use std::io::Cursor;
use std::path::{Path, PathBuf};

use oxide_core::{CreateGame, Game, GameTemplate, NewGameFolder, NewProject};
use oxide_mcp::archive;

use super::{Games, blocking, invalid};
use crate::error::AgentError;
use crate::tools::files::{display_path, resolve_grant};

macro_rules! files {
    ($folder:literal: $($file:literal),+ $(,)?) => {
        &[$((
            $file,
            include_str!(concat!("../../../../game-templates/", $folder, "/", $file)),
        )),+]
    };
}

/// (path in the game's folder, text).
type Files = &'static [(&'static str, &'static str)];

const COMMON: Files = files!("common": "style.css", "src/assets.js", "src/input.js", "src/scene.js",
    "src/view.js", "lib/oxide-game/oxide-game.js", "lib/oxide-game/oxide-game.d.ts",
    "lib/oxide-game/GAME-RUNTIME.md", "lib/oxide-game/LICENSE");
const EMPTY: Files = files!("empty":
    "index.html", "scenes/level.json", "ARCHITECTURE.md", "MILESTONES.md", "src/main.js",
    "src/config.js",
    "src/state.js", "src/debug.js", "src/systems/world.js", "src/systems/camera.js");
const TOP_DOWN: Files = files!("top-down":
    "index.html", "scenes/level.json", "ARCHITECTURE.md", "MILESTONES.md", "src/main.js",
    "src/config.js",
    "src/state.js", "src/debug.js", "src/systems/map.js", "src/systems/player.js",
    "src/systems/enemies.js", "src/systems/rules.js", "src/systems/camera.js",
    "src/systems/hud.js");
const PLATFORMER: Files = files!("platformer":
    "index.html", "scenes/level.json", "ARCHITECTURE.md", "MILESTONES.md", "src/main.js",
    "src/config.js",
    "src/state.js", "src/debug.js", "src/systems/physics.js", "src/systems/level.js",
    "src/systems/player.js", "src/systems/rules.js", "src/systems/camera.js",
    "src/systems/hud.js");

pub(super) const LIBS: &[u8] = include_bytes!("../../../../game-templates/libs.zip");
/// The largest library file, unpacked (Rapier is 4.3 MB).
pub(super) const MAX_LIB_BYTES: u64 = 16 * 1024 * 1024;

/// What systems put into folders by themselves: a folder with only these is empty.
const CLUTTER: [&str; 3] = ["desktop.ini", ".ds_store", "thumbs.db"];

fn own_files(t: GameTemplate) -> Files {
    match t {
        GameTemplate::Empty => EMPTY,
        GameTemplate::TopDown => TOP_DOWN,
        GameTemplate::Platformer => PLATFORMER,
    }
}

/// Every file of a new game: (path, content).
pub fn files_of(t: GameTemplate, title: &str) -> Result<Vec<(String, Vec<u8>)>, String> {
    let html = title
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;");
    let mut out: Vec<(String, Vec<u8>)> = COMMON
        .iter()
        .chain(own_files(t))
        .map(|(path, text)| {
            let title = if path.ends_with(".html") {
                &html
            } else {
                title
            };
            let text = text.replace("\r\n", "\n").replace("{{title}}", title);
            ((*path).to_owned(), text.into_bytes())
        })
        .collect();
    let mut zip = Cursor::new(LIBS);
    for e in archive::read_entries(&mut zip).map_err(|e| e.to_string())? {
        if e.is_dir() || (e.name.starts_with("rapier/") && t != GameTemplate::Platformer) {
            continue;
        }
        let bytes = archive::read_entry(&mut zip, &e, MAX_LIB_BYTES).map_err(|e| e.to_string())?;
        out.push((format!("lib/{}", e.name), bytes));
    }
    Ok(out)
}

/// A folder name from a title: letters of any language and digits, joined with `-`.
fn folder_name_for(title: &str) -> String {
    let mut out = String::new();
    for c in title.trim().chars().flat_map(char::to_lowercase) {
        if c.is_alphanumeric() {
            out.push(c);
        } else if !out.is_empty() && !out.ends_with('-') {
            out.push('-');
        }
        if out.chars().count() >= 40 {
            break;
        }
    }
    let out = out.trim_matches('-').to_owned();
    // Windows keeps a few names for devices ("con", "com1").
    let device = matches!(out.as_str(), "con" | "prn" | "aux" | "nul")
        || (out.len() == 4 && (out.starts_with("com") || out.starts_with("lpt")));
    if out.is_empty() || device {
        format!("game{}{out}", if out.is_empty() { "" } else { "-" })
    } else {
        out
    }
}

fn is_empty(dir: &Path) -> Result<bool, String> {
    let rd = std::fs::read_dir(dir).map_err(|e| format!("The folder can't be read: {e}"))?;
    Ok(rd.flatten().all(|e| {
        CLUTTER.contains(
            &e.file_name()
                .to_string_lossy()
                .to_ascii_lowercase()
                .as_str(),
        )
    }))
}

/// Where a game called `title` goes when the user picked `place`: into it when it's empty,
/// else into a new folder in it.
fn target(place: &str, title: &str) -> Result<(PathBuf, NewGameFolder), String> {
    let place = PathBuf::from(resolve_grant(place)?);
    let folder = if is_empty(&place)? {
        place
    } else {
        place.join(folder_name_for(title))
    };
    let problem = match std::fs::symlink_metadata(&folder) {
        Err(_) => None,
        Ok(m) if m.is_dir() => (!is_empty(&folder)?)
            .then_some("There is something in this folder already. Pick another name or place."),
        Ok(_) => Some("There is a file with this name. Pick another name or place."),
    };
    let shown = NewGameFolder {
        folder: display_path(&folder),
        problem: problem.map(str::to_owned),
    };
    Ok((folder, shown))
}

/// What a new game's file holds.
pub(crate) enum Source {
    Bytes(Vec<u8>),
    /// A copy of this file.
    File(PathBuf),
}

/// Writes the files; when one fails, removes what was written.
fn write_all(folder: &Path, files: &[(String, Source)]) -> Result<(), String> {
    let made = !folder.exists();
    let mut written: Vec<PathBuf> = Vec::new();
    let done = (|| {
        for (path, content) in files {
            let file = folder.join(path);
            if let Some(dir) = file.parent() {
                std::fs::create_dir_all(dir)?;
            }
            // Never over something that appeared meanwhile.
            let mut f = std::fs::File::create_new(&file)?;
            written.push(file);
            match content {
                Source::Bytes(b) => std::io::Write::write_all(&mut f, b)?,
                Source::File(from) => {
                    std::io::copy(&mut std::fs::File::open(from)?, &mut f)?;
                }
            }
        }
        Ok::<(), std::io::Error>(())
    })();
    done.map_err(|e| {
        for f in &written {
            let _ = std::fs::remove_file(f);
        }
        // Only folders that are empty now, deepest first.
        let mut dirs: Vec<&Path> = written
            .iter()
            .flat_map(|f| f.ancestors().skip(1))
            .filter(|d| d.starts_with(folder) && (made || *d != folder))
            .collect();
        dirs.sort_by_key(|d| std::cmp::Reverse(d.components().count()));
        dirs.dedup();
        for d in dirs {
            let _ = std::fs::remove_dir(d);
        }
        format!("The game's files couldn't be written: {e}")
    })
}

impl Games {
    /// Where a new game would go, for the dialog.
    pub async fn new_folder(&self, place: &str, title: &str) -> Result<NewGameFolder, AgentError> {
        let (place, title) = (place.to_owned(), title.to_owned());
        blocking(move || {
            target(&place, &title)
                .map(|(_, shown)| shown)
                .map_err(AgentError::Invalid)
        })
        .await
    }

    /// Makes a game from a template, in a project of its own, with its first checkpoint.
    pub async fn create(&self, new: CreateGame) -> Result<Game, AgentError> {
        let template = new.template;
        self.make(
            &new.title,
            new.place,
            ("index.html", Some(template)),
            "The new game",
            move |title| {
                let files = files_of(template, title)?;
                Ok(files
                    .into_iter()
                    .map(|(p, b)| (p, Source::Bytes(b)))
                    .collect())
            },
        )
        .await
    }

    /// Makes a game of the files `files` gives for its title, in a folder and a project of its
    /// own, with a first checkpoint called `label`.
    pub(crate) async fn make(
        &self,
        title: &str,
        place: String,
        (entry, template): (&str, Option<GameTemplate>),
        label: &str,
        files: impl FnOnce(&str) -> Result<Vec<(String, Source)>, String> + Send + 'static,
    ) -> Result<Game, AgentError> {
        let title = title.split_whitespace().collect::<Vec<_>>().join(" ");
        if title.is_empty() {
            return Err(invalid("Give the game a name."));
        }
        let title: String = title
            .chars()
            .take(oxide_core::MAX_GAME_TITLE_CHARS)
            .collect();
        let previews = self.0.previews.clone();
        let name = title.clone();
        let folder = blocking(move || {
            let (folder, shown) = target(&place, &name).map_err(AgentError::Invalid)?;
            if let Some(p) = shown.problem {
                return Err(AgentError::Invalid(p));
            }
            let near = folder
                .ancestors()
                .find_map(|a| std::fs::canonicalize(a).ok())
                .unwrap_or_else(|| folder.clone());
            if previews.is_protected(&near) {
                return Err(invalid("That is one of Oxide's own folders. Pick another."));
            }
            let files = files(&name).map_err(AgentError::Invalid)?;
            write_all(&folder, &files).map_err(AgentError::Invalid)?;
            resolve_grant(&folder.to_string_lossy()).map_err(AgentError::Invalid)
        })
        .await?;
        let store = &self.0.store;
        let project = store
            .create_project(NewProject {
                name: title.clone(),
                description: "A game in Creative Studio.".into(),
            })
            .await?
            .id;
        let added = async {
            store.add_project_folder(&project, &folder).await?;
            store
                .add_game(&project, &folder, entry, &title, template)
                .await
        }
        .await;
        let game = match added {
            Ok(g) => g,
            Err(e) => {
                let _ = store.delete_project(&project).await;
                return Err(e.into());
            }
        };
        if let Err(e) = self.checkpoint(&game.id, label).await {
            tracing::warn!("couldn't save a new game's first checkpoint: {e}");
        }
        Ok(game)
    }
}
