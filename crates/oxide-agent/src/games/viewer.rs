//! The page that shows a game's models (Phase 51b), served beside an open game under
//! `__oxide/`: the viewer, three.js as new games get it, and earlier contents of a model from
//! the game's checkpoints. Nothing of it is in the game's folder.

use std::collections::HashMap;
use std::io::Cursor;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

use oxide_mcp::archive;

use super::checkpoints::{blob, valid_hash};
use super::templates::{LIBS, MAX_LIB_BYTES};

/// Where it is, under an open game's address. A folder of the game's own with this name isn't
/// served.
pub const PREFIX: &str = "__oxide/";

const PAGE: &str = include_str!("viewer/viewer.html");
const SCRIPT: &str = include_str!("viewer/viewer.js");

pub enum Own {
    /// Something compiled in: its type by this name, its content.
    Text(&'static str, &'static [u8]),
    /// A model's earlier content.
    File(PathBuf),
}

/// three.js' files, unpacked once.
fn library(name: &str) -> Option<(&'static str, &'static [u8])> {
    static FILES: OnceLock<HashMap<String, Vec<u8>>> = OnceLock::new();
    let files = FILES.get_or_init(|| {
        let mut zip = Cursor::new(LIBS);
        let entries = archive::read_entries(&mut zip).unwrap_or_default();
        entries
            .iter()
            .filter(|e| !e.is_dir() && e.name.starts_with("three/"))
            .filter_map(|e| {
                let bytes = archive::read_entry(&mut zip, e, MAX_LIB_BYTES).ok()?;
                Some((e.name.clone(), bytes))
            })
            .collect()
    });
    files
        .get_key_value(name)
        .map(|(k, v)| (k.as_str(), v.as_slice()))
}

/// What is at `path` (after [`PREFIX`]). `kept`: where the game's checkpoints keep contents.
/// Blocking.
pub fn find(path: &str, kept: Option<&Path>) -> Option<Own> {
    match path {
        "viewer.html" => return Some(Own::Text("viewer.html", PAGE.as_bytes())),
        "viewer.js" => return Some(Own::Text("viewer.js", SCRIPT.as_bytes())),
        _ => {}
    }
    if let Some(name) = path.strip_prefix("old/") {
        let hash = name.split('.').next()?;
        if !valid_hash(hash) {
            return None;
        }
        let file = blob(kept?, hash);
        return file.is_file().then_some(Own::File(file));
    }
    library(path).map(|(name, bytes)| Own::Text(name, bytes))
}
