//! Reference notes: what a chat found out, kept as a Markdown file in its project's Context for
//! later chats (Phase 54b, part 3).

use serde::{Deserialize, Serialize};
use specta::Type;

use crate::knowledge_folder::MAX_KNOWLEDGE_NAME;

/// Oxide's built-in tool that saves such a note when the user asks for it in a chat.
pub const PROJECT_SAVE: &str = "project_save";
/// The folder in a project's Context that holds them.
pub const REFERENCE_FOLDER: &str = "From chats";
/// Most characters of one note.
pub const MAX_REFERENCE_CHARS: usize = 60_000;

/// Whether a file in a project's Context is one of these notes (the only ones a chat changes).
pub fn is_reference(name: &str) -> bool {
    name.strip_prefix(REFERENCE_FOLDER)
        .is_some_and(|r| r.starts_with('/'))
}

/// A note's file name from what a model or the user called it: "Deploying" → "From
/// chats/Deploying.md". `None` when nothing usable is left.
pub fn reference_name(raw: &str) -> Option<String> {
    let base = raw.trim().rsplit(['/', '\\']).next().unwrap_or(raw);
    let base = base
        .strip_suffix(".md")
        .or_else(|| base.strip_suffix(".MD"))
        .unwrap_or(base);
    let clean: String = base
        .chars()
        .map(|c| {
            if c.is_control() || matches!(c, '<' | '>' | ':' | '"' | '|' | '?' | '*' | '`') {
                ' '
            } else {
                c
            }
        })
        .collect();
    let clean = clean.split_whitespace().collect::<Vec<_>>().join(" ");
    let clean = clean.trim_matches('.').trim();
    let room = MAX_KNOWLEDGE_NAME - REFERENCE_FOLDER.len() - "/.md".len();
    let short: String = clean.chars().take(room.min(80)).collect();
    let short = short.trim();
    (!short.is_empty()).then(|| format!("{REFERENCE_FOLDER}/{short}.md"))
}

/// A note as it would be saved.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct ReferenceDraft {
    /// Its name in the project, folder included.
    pub name: String,
    /// The Markdown, without the line that says where it came from.
    pub text: String,
    /// It changes the note with this name.
    pub update: bool,
    /// For a change: a unified diff.
    pub diff: Option<String>,
}

/// What reading a chat for reference material gave.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase", tag = "type")]
pub enum ReferenceResult {
    Draft {
        draft: ReferenceDraft,
    },
    /// The model found nothing later chats would need, and says why.
    Nothing {
        reason: String,
    },
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_are_put_into_the_folder() {
        let n = |s: &str| reference_name(s);
        assert_eq!(n("Deploying").as_deref(), Some("From chats/Deploying.md"));
        assert_eq!(
            n("From chats/Deploying.md").as_deref(),
            Some("From chats/Deploying.md")
        );
        assert_eq!(
            n(" ../x/Ports: which  one? .md").as_deref(),
            Some("From chats/Ports which one.md")
        );
        assert_eq!(n("  .md "), None);
        assert_eq!(n("???"), None);
        assert!(n(&"ø".repeat(500)).is_some_and(|s| s.chars().count() < 100));
        assert!(is_reference("From chats/a.md"));
        assert!(!is_reference("From chats.md") && !is_reference("docs/a.md"));
    }
}
