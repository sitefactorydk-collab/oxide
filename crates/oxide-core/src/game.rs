//! Games on the shelf of Creative Studio (Phase 50). A game is an ordinary folder of the
//! user's with a page that starts it; Oxide keeps only where it is and which project it
//! belongs to.

use serde::{Deserialize, Serialize};
use specta::Type;

use crate::Timestamp;

/// Longest title of a game, in characters.
pub const MAX_GAME_TITLE_CHARS: usize = 120;

/// Why a game can't be played now.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub enum GameProblem {
    /// Its folder is gone (moved, renamed or deleted, or on a drive that isn't connected).
    FolderMissing,
    /// The folder is there, but the page that starts the game isn't.
    PageMissing,
}

/// A game on the shelf.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct Game {
    pub id: String,
    pub project_id: String,
    pub project_name: String,
    /// Full path of the game's folder.
    pub folder: String,
    /// The page that starts it, relative to the folder (`/`-separated).
    pub entry: String,
    pub title: String,
    pub created_at: Timestamp,
    pub last_played_at: Option<Timestamp>,
    /// When the picture on its card was captured (`None`: there is none).
    pub picture_at: Option<Timestamp>,
    pub problem: Option<GameProblem>,
}

/// A project offered for a new game.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct GameProject {
    pub id: String,
    pub name: String,
}

/// What Oxide found in a folder picked with "Add existing game…".
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct GameFolderInfo {
    /// The folder, resolved.
    pub folder: String,
    /// The suggested title: the page's `<title>`, else the folder's name.
    pub title: String,
    /// The page to start with: `index.html` when there is one, else the user picks.
    pub entry: Option<String>,
    /// The HTML pages found in the folder and one level below, `index.html` first.
    pub pages: Vec<String>,
    /// The project that already links this folder (or one around it).
    pub project: Option<GameProject>,
    /// The game on the shelf that already uses this folder.
    pub existing: Option<String>,
}

/// A game to put on the shelf.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct NewGame {
    pub folder: String,
    pub entry: String,
    pub title: String,
    /// `None`: a new project named after the game, with the folder linked.
    pub project_id: Option<String>,
}

/// A game opened for playing.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct GameSession {
    pub game: Game,
    /// Ends the game's address with `stop_game`.
    pub session: String,
    /// The page's address.
    pub url: String,
    /// The game has an origin of its own, so its saves are kept apart from other games'.
    /// `false` where this system can't open `*.localhost` addresses.
    pub own_origin: bool,
}
