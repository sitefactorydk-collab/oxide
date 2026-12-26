//! Whole folders in a project's knowledge (Phase 54b): a file's name holds its folder
//! ("docs/PLAN.md"), and a folder is looked through before anything is added.

use serde::{Deserialize, Serialize};
use specta::Type;

use crate::KnowledgeFile;

/// Most characters of a knowledge file's name, its folders included.
pub const MAX_KNOWLEDGE_NAME: usize = 200;

/// A path as a knowledge file's name: `/` between the parts, without a drive, `.`, `..` or empty
/// parts. `None` when nothing is left or it is too long to keep whole.
pub fn knowledge_path(path: &str) -> Option<String> {
    let parts: Vec<String> = path
        .split(['/', '\\'])
        .map(|p| {
            p.chars()
                .filter(|c| !c.is_control())
                .collect::<String>()
                .trim()
                .to_owned()
        })
        .filter(|p| !p.is_empty() && p != "." && p != ".." && !is_drive(p))
        .collect();
    let name = parts.join("/");
    (!name.is_empty() && name.chars().count() <= MAX_KNOWLEDGE_NAME).then_some(name)
}

fn is_drive(part: &str) -> bool {
    let mut c = part.chars();
    matches!((c.next(), c.next(), c.next()), (Some(l), Some(':'), None) if l.is_ascii_alphabetic())
}

/// A file of a folder that can be added.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct FolderFile {
    /// Its path in the folder, with `/`.
    pub path: String,
    /// Bytes on the disk.
    pub size: u32,
}

/// Why something in a folder isn't offered.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub enum LeftOutReason {
    /// Folders with what tools make or fetch (`node_modules`, `target`) and hidden ones.
    Folders,
    /// Hidden files.
    Hidden,
    /// Pictures, programs and other files without text.
    NoText,
    /// Written by a tool (lock files, minified code).
    Generated,
    /// Named like a file that holds a key or a certificate.
    Keys,
    TooLarge,
    /// Links to other places.
    Links,
    /// Names too long to keep, and what can't be opened.
    Unreadable,
}

/// What a folder holds that isn't offered, for one reason.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct LeftOut {
    pub reason: LeftOutReason,
    pub count: u32,
    /// Up to three paths.
    pub examples: Vec<String>,
}

/// What a folder holds, before it is added.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct FolderScan {
    /// The resolved path.
    pub path: String,
    /// The folder's own name: the first part of its files' names in the project.
    pub name: String,
    /// By path, folders and files mixed as sorted.
    pub files: Vec<FolderFile>,
    pub left_out: Vec<LeftOut>,
}

/// Paths dropped on the window, by what they are.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct SortedPaths {
    pub files: Vec<String>,
    pub folders: Vec<String>,
}

/// What adding a file under a name did.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub enum KnowledgeChange {
    Added,
    /// It replaced the file with the same name.
    Updated,
    /// The same text was there already.
    Unchanged,
}

/// A file added from a folder.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct StoredKnowledge {
    pub file: KnowledgeFile,
    pub change: KnowledgeChange,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn paths_become_clean_names() {
        let n = |p: &str| knowledge_path(p);
        assert_eq!(n("docs\\PLAN.md").as_deref(), Some("docs/PLAN.md"));
        assert_eq!(n("C:\\a\\b.md").as_deref(), Some("a/b.md"));
        assert_eq!(n("/etc/../x//./y.md").as_deref(), Some("etc/x/y.md"));
        assert_eq!(n("æ ø/å.md").as_deref(), Some("æ ø/å.md"));
        assert_eq!(n("../.."), None);
        assert_eq!(n(" / "), None);
        assert_eq!(n(&"a/".repeat(150)), None, "too long to keep whole");
    }
}
