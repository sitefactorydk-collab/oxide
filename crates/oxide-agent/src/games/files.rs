//! A game's files: what is in the folder, and the Code view's reading and editing.
//!
//! Every path goes through the file tools' [`Sandbox`], so links can't lead out of the folder.

use std::path::Path;
use std::time::UNIX_EPOCH;

use oxide_core::{ChatFolder, GameFile, GameFileText, GameFiles};
use serde_json::json;

use super::{Games, blocking, invalid};
use crate::error::AgentError;
use crate::tools::files::{FileOp, Sandbox};

/// Folders that never count as part of a game.
pub const LEFT_OUT_FOLDERS: [&str; 3] = ["node_modules", ".git", "_to_delete"];
/// The most files the Code view lists.
const MAX_LISTED: usize = 3_000;
/// A folder with more files than this isn't a game's (somebody added their whole disk).
pub const MAX_FILES: usize = 20_000;
/// The largest text the Code view opens.
const MAX_TEXT: u64 = 1_000_000;

/// The files under `root`, by path; links aren't followed.
pub fn scan(root: &Path) -> Result<Vec<GameFile>, String> {
    let mut out = Vec::new();
    let mut open = vec![(root.to_path_buf(), String::new())];
    while let Some((dir, prefix)) = open.pop() {
        let entries = match std::fs::read_dir(&dir) {
            Ok(e) => e,
            Err(e) if prefix.is_empty() => return Err(format!("The folder can't be read: {e}")),
            // Deleted meanwhile, or not ours to read.
            Err(_) => continue,
        };
        for e in entries.flatten() {
            // A name that isn't Unicode can't be shown or restored.
            let Ok(name) = e.file_name().into_string() else {
                continue;
            };
            let Ok(kind) = e.file_type() else { continue };
            if kind.is_dir() {
                if !LEFT_OUT_FOLDERS.contains(&name.as_str()) {
                    open.push((e.path(), format!("{prefix}{name}/")));
                }
            } else if kind.is_file()
                && let Ok(meta) = e.metadata()
            {
                if out.len() >= MAX_FILES {
                    return Err(format!(
                        "There are more than {MAX_FILES} files in the game's folder."
                    ));
                }
                out.push(GameFile {
                    path: format!("{prefix}{name}"),
                    size: meta.len(),
                    modified_at: modified(&meta),
                });
            }
        }
    }
    out.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(out)
}

fn modified(meta: &std::fs::Metadata) -> i64 {
    meta.modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .and_then(|d| i64::try_from(d.as_millis()).ok())
        .unwrap_or(0)
}

/// The file tools on the game's folder alone. Deleting moves to `_to_delete`.
pub(super) fn sandbox(folder: &str) -> Result<Sandbox, AgentError> {
    let s = Sandbox::from_folders(
        &[ChatFolder {
            path: folder.to_owned(),
            // No shorthand by the folder's name: a game may have a folder called like itself.
            name: String::new(),
            added_at: 0,
            from_project: false,
        }],
        false,
    );
    if s.is_empty() {
        return Err(invalid(format!("The game's folder is gone: {folder}")));
    }
    Ok(s)
}

/// A path the window sent, as one inside the game's folder.
pub(super) fn relative(path: &str) -> Result<&str, AgentError> {
    let path = path.trim();
    let bad = path.is_empty()
        || path.ends_with('/')
        || path.contains(['\\', ':', '\0'])
        || path
            .split('/')
            .any(|p| p.is_empty() || p == "." || p == ".." || LEFT_OUT_FOLDERS.contains(&p));
    if bad {
        return Err(invalid(format!("“{path}” isn't a file name for the game.")));
    }
    Ok(path)
}

const BOM: char = '\u{feff}';

/// The text as the editor shows it: no byte order mark, `\n` line endings.
pub(super) fn shown(raw: &str) -> String {
    raw.strip_prefix(BOM).unwrap_or(raw).replace("\r\n", "\n")
}

/// `text` from the editor in the style `old` had on disk.
pub(super) fn like(old: &str, text: &str) -> String {
    let crlf = old.matches("\r\n").count() * 2 > old.matches('\n').count();
    let body = text.replace("\r\n", "\n");
    let body = if crlf {
        body.replace('\n', "\r\n")
    } else {
        body
    };
    if old.starts_with(BOM) {
        format!("{BOM}{body}")
    } else {
        body
    }
}

impl Games {
    pub async fn files(&self, id: &str) -> Result<GameFiles, AgentError> {
        let folder = self.folder(id).await?;
        blocking(move || {
            let mut files = scan(Path::new(&folder)).map_err(AgentError::Invalid)?;
            let more = files.len() > MAX_LISTED;
            files.truncate(MAX_LISTED);
            Ok(GameFiles { files, more })
        })
        .await
    }

    /// A file for the editor, or why it can't be edited here.
    pub async fn read_file(&self, id: &str, path: &str) -> Result<GameFileText, AgentError> {
        let folder = self.folder(id).await?;
        let path = relative(path)?.to_owned();
        blocking(move || {
            let file = sandbox(&folder)?.resolve(&path).map_err(invalid)?;
            let size = std::fs::metadata(&file)
                .map_err(|_| invalid(format!("{path} is gone.")))?
                .len();
            let problem = |p: &str| {
                Ok(GameFileText {
                    text: None,
                    problem: Some(p.to_owned()),
                })
            };
            if size > MAX_TEXT {
                return problem("This file is too large to open here.");
            }
            let bytes = std::fs::read(&file).map_err(|e| invalid(format!("{path}: {e}")))?;
            match String::from_utf8(bytes) {
                Ok(t) if !t.contains('\0') => Ok(GameFileText {
                    text: Some(shown(&t)),
                    problem: None,
                }),
                _ => problem("This isn't a text file."),
            }
        })
        .await
    }

    /// Saves a file from the editor. `base`: the text it was opened with (`None`: a new
    /// file); when the file has changed since, nothing is written.
    pub async fn save_file(
        &self,
        id: &str,
        path: &str,
        text: &str,
        base: Option<&str>,
    ) -> Result<(), AgentError> {
        let folder = self.folder(id).await?;
        let path = relative(path)?.to_owned();
        let (text, base) = (text.to_owned(), base.map(str::to_owned));
        blocking(move || {
            let file = sandbox(&folder)?.resolve(&path).map_err(invalid)?;
            let old = match std::fs::read(&file) {
                Ok(b) => Some(
                    String::from_utf8(b)
                        .map_err(|_| invalid(format!("{path} isn't a text file.")))?,
                ),
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => None,
                Err(e) => return Err(invalid(format!("{path}: {e}"))),
            };
            match (&old, &base) {
                (Some(_), None) => return Err(invalid(format!("{path} exists already."))),
                (Some(old), Some(base)) if shown(old) != shown(base) => {
                    return Err(invalid(format!(
                        "{path} changed on disk while you were editing it. Nothing was saved."
                    )));
                }
                _ => {}
            }
            if let Some(dir) = file.parent() {
                std::fs::create_dir_all(dir).map_err(|e| invalid(format!("{path}: {e}")))?;
            }
            std::fs::write(&file, like(old.as_deref().unwrap_or(""), &text))
                .map_err(|e| invalid(format!("{path} couldn't be saved: {e}")))
        })
        .await
    }

    pub async fn rename_file(&self, id: &str, from: &str, to: &str) -> Result<(), AgentError> {
        let input = json!({ "from": relative(from)?, "to": relative(to)? });
        self.file_op(id, FileOp::Move, input).await
    }

    /// Moves a file into the folder's `_to_delete`.
    pub async fn delete_file(&self, id: &str, path: &str) -> Result<(), AgentError> {
        self.file_op(id, FileOp::Delete, json!({ "path": relative(path)? }))
            .await
    }

    async fn file_op(
        &self,
        id: &str,
        op: FileOp,
        input: serde_json::Value,
    ) -> Result<(), AgentError> {
        let folder = self.folder(id).await?;
        blocking(move || {
            sandbox(&folder)?
                .run(op, &input)
                .map(|_| ())
                .map_err(AgentError::Invalid)
        })
        .await
    }
}
