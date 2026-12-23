//! Games on the shelf of Creative Studio (Phase 50). A game is an ordinary folder of the
//! user's with a page that starts it; Oxide keeps only where it is and which project it
//! belongs to.

use serde::{Deserialize, Serialize};
use specta::Type;

use crate::{FileChangeKind, Timestamp};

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

/// What a new game starts from (`game-templates/` in the repository, Phase 51).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub enum GameTemplate {
    /// A light, a camera and a loop.
    Empty,
    /// A character on a small map, with enemies that chase.
    TopDown,
    /// Running and jumping on Rapier's character controller.
    Platformer,
}

impl GameTemplate {
    pub const ALL: [GameTemplate; 3] = [
        GameTemplate::Empty,
        GameTemplate::TopDown,
        GameTemplate::Platformer,
    ];

    /// Its folder in `game-templates/`, also how the database names it.
    pub fn as_str(self) -> &'static str {
        match self {
            GameTemplate::Empty => "empty",
            GameTemplate::TopDown => "top-down",
            GameTemplate::Platformer => "platformer",
        }
    }

    pub fn parse(s: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|t| t.as_str() == s)
    }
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
    /// The template it was made from (`None`: an existing folder was added).
    pub template: Option<GameTemplate>,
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
    /// The address of the game's folder (ends with `/`).
    pub base_url: String,
    /// The game has an origin of its own, so its saves are kept apart from other games'.
    /// `false` where this system can't open `*.localhost` addresses.
    pub own_origin: bool,
}

// ----- The Game Creator (Phase 51) -----

/// A game to make from a template.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct CreateGame {
    pub title: String,
    /// The folder the user picked: used itself when it is empty, else the game gets a new
    /// folder in it (see [`NewGameFolder`]).
    pub place: String,
    pub template: GameTemplate,
}

/// Where a new game would go.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct NewGameFolder {
    pub folder: String,
    /// Why it can't be used (there is something in it).
    pub problem: Option<String>,
}

/// A file in a game's folder, for the Code view.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct GameFile {
    /// Relative to the game's folder, `/`-separated.
    pub path: String,
    pub size: u64,
    /// When it last changed, so the Code view knows to read it again.
    pub modified_at: Timestamp,
}

/// The files of a game (`node_modules`, `.git` and `_to_delete` are left out).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct GameFiles {
    pub files: Vec<GameFile>,
    /// There are more than Oxide lists.
    pub more: bool,
}

/// A text file opened in the Code view.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct GameFileText {
    /// Its text with `\n` line endings (`None`: it can't be edited here, see `problem`).
    pub text: Option<String>,
    pub problem: Option<String>,
}

/// One file's change between two checkpoints.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct GameChange {
    pub path: String,
    pub kind: FileChangeKind,
}

/// Why a file isn't in a checkpoint.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub enum GameLeftOutReason {
    TooLarge,
    /// Another program had it open, or it can't be read.
    Unreadable,
}

/// A file that isn't in a checkpoint.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct GameLeftOut {
    pub path: String,
    pub size: u64,
    pub reason: GameLeftOutReason,
}

/// What the list shows about a checkpoint besides its name and time.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(default, rename_all = "camelCase")]
pub struct GameCheckpointSummary {
    pub files: u32,
    /// The first changes since the checkpoint before it, and how many there were.
    pub changes: Vec<GameChange>,
    pub change_count: u32,
    pub left_out: Vec<GameLeftOut>,
}

/// A version of a game's folder that can be restored.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct GameCheckpoint {
    pub id: String,
    pub label: String,
    pub created_at: Timestamp,
    pub summary: GameCheckpointSummary,
}

/// A game's checkpoints, newest first.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct GameCheckpoints {
    pub list: Vec<GameCheckpoint>,
    /// Why the last checkpoint couldn't be made.
    pub problem: Option<String>,
}

/// What restoring a checkpoint would do to the folder as it is now.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct GameRestorePlan {
    pub checkpoint: GameCheckpoint,
    /// Files whose content changes back.
    pub replaced: Vec<String>,
    /// Files that are gone now and come back.
    pub returned: Vec<String>,
    /// Files made since: they stay unless the user ticks them.
    pub newer: Vec<GameFile>,
}

/// One line of a game's console, as `game_preview` reports it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct GameConsoleLine {
    /// `error`, `warn`, `info`, `log` or `debug`.
    pub level: String,
    pub text: String,
    /// `src/main.js:12:5`.
    pub at: Option<String>,
    pub count: u32,
}

/// The Play view's answer to `game_preview`.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(default, rename_all = "camelCase")]
pub struct GamePreviewReport {
    /// The page answered after the reload.
    pub started: bool,
    /// The game drew something.
    pub drawn: bool,
    /// Errors first.
    pub console: Vec<GameConsoleLine>,
    /// The largest canvas as a `data:image/jpeg;base64,…` URL.
    pub picture: Option<String>,
    /// Why there is no picture, or no answer at all.
    pub note: Option<String>,
    /// What Oxide's bridge saw while the game ran: things that go over an edge, and what the
    /// AI asked to look at.
    pub seen: Vec<String>,
    /// That thing from close by, as `picture`.
    pub close_up: Option<String>,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn templates_have_stable_names() {
        for t in GameTemplate::ALL {
            assert_eq!(GameTemplate::parse(t.as_str()), Some(t));
        }
        assert_eq!(GameTemplate::parse("rpg"), None);
    }
}
