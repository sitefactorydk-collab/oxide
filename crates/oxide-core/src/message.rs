//! Messages and their content blocks.

use serde::{Deserialize, Serialize};
use specta::Type;

use crate::Timestamp;
use crate::chat::{StopReason, Usage};

/// Who wrote a message.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, Type)]
#[serde(rename_all = "lowercase")]
pub enum Role {
    User,
    Assistant,
}

impl Role {
    /// The value stored in the database.
    pub fn as_str(self) -> &'static str {
        match self {
            Role::User => "user",
            Role::Assistant => "assistant",
        }
    }

    /// Parses the stored value.
    pub fn parse(s: &str) -> Option<Self> {
        match s {
            "user" => Some(Role::User),
            "assistant" => Some(Role::Assistant),
            _ => None,
        }
    }
}

/// One message in a conversation.
///
/// `parent_id` makes the messages a tree: editing a message adds a sibling under the same
/// parent, and regenerating a reply adds a sibling reply. The visible thread is one path
/// from the root to a leaf.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct Message {
    pub id: String,
    pub conversation_id: String,
    pub parent_id: Option<String>,
    pub role: Role,
    pub content: Vec<ContentBlock>,
    /// Model that wrote an assistant message.
    pub model: Option<String>,
    pub created_at: Timestamp,
    /// Why an assistant reply ended. `None` for user messages.
    pub stop_reason: Option<StopReason>,
    /// Token counts of an assistant reply, when the provider reported them.
    pub usage: Option<Usage>,
    /// The user's rating of an assistant reply. Stored locally; never sent anywhere.
    pub feedback: Option<Feedback>,
}

/// Thumbs up or down on a reply.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub enum Rating {
    Good,
    Bad,
}

/// A rating with an optional note ("what went wrong").
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct Feedback {
    pub rating: Rating,
    pub note: Option<String>,
    pub created_at: Timestamp,
}

/// Where the bytes of an image or document live.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum MediaSource {
    /// Inline base64 data.
    Base64 { data: String },
    /// A file on disk: an attachment's copy in the app's data folder.
    Path { path: String },
}

/// A piece of message content. Mirrors the block types of the model APIs.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Type)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum ContentBlock {
    Text {
        text: String,
    },
    #[serde(rename_all = "camelCase")]
    Image {
        media_type: String,
        source: MediaSource,
    },
    #[serde(rename_all = "camelCase")]
    Document {
        media_type: String,
        name: String,
        source: MediaSource,
    },
    /// Extended-thinking output. `signature` is the provider's opaque token for replaying it.
    #[serde(rename_all = "camelCase")]
    Thinking {
        text: String,
        signature: Option<String>,
        duration_ms: Option<u32>,
    },
    /// A tool call made by the model. `input_json` is the JSON arguments as text; `name` is
    /// the name the model used (MCP tools are `server__tool`).
    ///
    /// `server` (the MCP server; `None` for Oxide's built-in tools) and `tool` (the tool's own
    /// name) are filled in by the tool loop, so the UI can label the call.
    #[serde(rename_all = "camelCase")]
    ToolUse {
        id: String,
        name: String,
        input_json: String,
        #[serde(default)]
        server: Option<String>,
        #[serde(default)]
        tool: Option<String>,
    },
    #[serde(rename_all = "camelCase")]
    ToolResult {
        tool_use_id: String,
        content: Vec<ContentBlock>,
        is_error: bool,
        /// How long the call took (`None` in replies saved before Oxide kept it).
        #[serde(default)]
        duration_ms: Option<u32>,
    },
    /// A tool the provider ran itself during the reply (Anthropic's web search).
    #[serde(rename_all = "camelCase")]
    ServerToolUse {
        id: String,
        name: String,
        input_json: String,
    },
    /// The result of a [`ContentBlock::ServerToolUse`], kept exactly as the provider sent it
    /// (`raw_json`), because it must be sent back unchanged while the reply continues.
    #[serde(rename_all = "camelCase")]
    ServerToolResult {
        tool_use_id: String,
        raw_json: String,
    },
    #[serde(rename_all = "camelCase")]
    ArtifactRef {
        artifact_id: String,
        title: String,
        version: u32,
    },
    /// Something the user added while the reply was being written, read by the model between
    /// two steps (Phase 30). It sits in the reply where it was read; `attachments` are its
    /// files (image and document blocks) and `sent_at` when the model got it.
    #[serde(rename_all = "camelCase")]
    UserNote {
        text: String,
        #[serde(default)]
        attachments: Vec<ContentBlock>,
        sent_at: Timestamp,
    },
    /// What the claim reviewer found (Phase 47): after a reply that playtested and wrote a
    /// result into a Markdown file, another model checked each claim against the playtests.
    /// Shown under the reply; when it found something, the model reads it as a note from Oxide
    /// (`expand_notes`) and gets one more turn to fix the file or say why the claim holds.
    #[serde(rename_all = "camelCase")]
    ClaimCheck {
        /// The reviewer (`<providerId>/<model>`).
        model: String,
        findings: Vec<ClaimFinding>,
        /// Why the review couldn't be done, when it couldn't (nothing goes to the model then).
        #[serde(default)]
        error: Option<String>,
    },
}

/// One thing the claim reviewer couldn't find support for.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct ClaimFinding {
    /// The claim as written, or the user's step that wasn't carried out.
    pub claim: String,
    /// Why the reviewer couldn't find it in the playtests.
    pub why: String,
    /// `Claim` for a written result, `Step` for a user's step not run as given.
    #[serde(default)]
    pub kind: ClaimKind,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub enum ClaimKind {
    #[default]
    Claim,
    Step,
}

/// How models read a [`ContentBlock::ClaimCheck`] with findings.
pub const CLAIM_CHECK_PREFIX: &str = "[Note from Oxide] A second model checked what you just wrote against this reply's playtests and couldn't find support for the following. For each one, either fix the file (mark it Not tested, or correct it) or answer with the playtest line that shows it:";

/// The text a model reads for a claim check, or `None` when there is nothing to read.
pub fn claim_check_text(findings: &[ClaimFinding]) -> Option<String> {
    if findings.is_empty() {
        return None;
    }
    let mut text = CLAIM_CHECK_PREFIX.to_owned();
    for (i, f) in findings.iter().enumerate() {
        let what = match f.kind {
            ClaimKind::Claim => "Claim",
            ClaimKind::Step => "The user's step",
        };
        text.push_str(&format!(
            "\n{}. {what}: {} — {}",
            i + 1,
            f.claim.trim(),
            f.why.trim()
        ));
    }
    Some(text)
}

impl ContentBlock {
    /// A plain text block.
    pub fn text(text: impl Into<String>) -> Self {
        ContentBlock::Text { text: text.into() }
    }
}

/// How models are told a [`ContentBlock::UserNote`] came in while they worked. It says the
/// note outranks the model's own plan (Phase 34: a model acknowledged "stop checking" and
/// went on checking "one quick step" more).
pub const NOTE_PREFIX: &str =
    "[A note from the user, written while you were working. It overrides your plan:]";

/// `content` with each [`ContentBlock::UserNote`] replaced by what a model reads: its text
/// (after [`NOTE_PREFIX`]), then its files; and each [`ContentBlock::ClaimCheck`] by its
/// findings (nothing when it has none). Other blocks are unchanged.
pub fn expand_notes(content: &[ContentBlock]) -> Vec<ContentBlock> {
    let mut out = Vec::with_capacity(content.len());
    for b in content {
        match b {
            ContentBlock::UserNote {
                text, attachments, ..
            } => {
                out.push(ContentBlock::text(format!("{NOTE_PREFIX} {}", text.trim())));
                out.extend(attachments.iter().cloned());
            }
            ContentBlock::ClaimCheck { findings, .. } => {
                if let Some(t) = claim_check_text(findings) {
                    out.push(ContentBlock::text(t));
                }
            }
            other => out.push(other.clone()),
        }
    }
    out
}

/// The searchable text of some content: text blocks and tool-result text, joined by blank lines.
/// Thinking, tool inputs and media are left out.
pub fn plain_text(content: &[ContentBlock]) -> String {
    let mut parts: Vec<&str> = Vec::new();
    collect_text(content, &mut parts);
    parts.join("\n\n")
}

fn collect_text<'a>(content: &'a [ContentBlock], out: &mut Vec<&'a str>) {
    for block in content {
        match block {
            ContentBlock::Text { text } if !text.trim().is_empty() => out.push(text),
            ContentBlock::ToolResult { content, .. } => collect_text(content, out),
            ContentBlock::UserNote { text, .. } if !text.trim().is_empty() => out.push(text),
            _ => {}
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn content_blocks_use_camel_case_tags() {
        let block = ContentBlock::ToolUse {
            id: "t1".into(),
            name: "search".into(),
            input_json: "{}".into(),
            server: None,
            tool: None,
        };
        let json = serde_json::to_value(&block).expect("serializes");
        assert_eq!(json["type"], "toolUse");
        assert_eq!(json["inputJson"], "{}");
        // Blocks saved before Phase 6 have no server/tool fields.
        let old: ContentBlock =
            serde_json::from_str(r#"{"type":"toolUse","id":"t","name":"n","inputJson":"{}"}"#)
                .expect("parses");
        assert!(matches!(
            old,
            ContentBlock::ToolUse {
                server: None,
                tool: None,
                ..
            }
        ));
    }

    #[test]
    fn content_round_trips() {
        let content = vec![
            ContentBlock::text("hi"),
            ContentBlock::Thinking {
                text: "hmm".into(),
                signature: None,
                duration_ms: Some(1200),
            },
            ContentBlock::Image {
                media_type: "image/png".into(),
                source: MediaSource::Path {
                    path: "a.png".into(),
                },
            },
        ];
        let json = serde_json::to_string(&content).expect("serializes");
        let back: Vec<ContentBlock> = serde_json::from_str(&json).expect("deserializes");
        assert_eq!(back, content);
    }

    #[test]
    fn plain_text_skips_thinking_and_tools() {
        let content = vec![
            ContentBlock::Thinking {
                text: "secret plan".into(),
                signature: None,
                duration_ms: None,
            },
            ContentBlock::text("Visible answer"),
            ContentBlock::ToolResult {
                tool_use_id: "t".into(),
                content: vec![ContentBlock::text("tool output")],
                is_error: false,
                duration_ms: None,
            },
        ];
        assert_eq!(plain_text(&content), "Visible answer\n\ntool output");
    }

    #[test]
    fn notes_expand_to_text_then_files() {
        let content = vec![
            ContentBlock::text("before"),
            ContentBlock::UserNote {
                text: " cheaper please ".into(),
                attachments: vec![ContentBlock::Image {
                    media_type: "image/png".into(),
                    source: MediaSource::Path {
                        path: "a.png".into(),
                    },
                }],
                sent_at: 1,
            },
        ];
        let out = expand_notes(&content);
        assert_eq!(out.len(), 3);
        assert_eq!(
            out[1],
            ContentBlock::text(format!("{NOTE_PREFIX} cheaper please"))
        );
        assert!(matches!(out[2], ContentBlock::Image { .. }));
    }

    #[test]
    fn user_notes_round_trip_and_are_searchable() {
        let note = ContentBlock::UserNote {
            text: "only under 300 euros".into(),
            attachments: vec![ContentBlock::Image {
                media_type: "image/png".into(),
                source: MediaSource::Path {
                    path: "a.png".into(),
                },
            }],
            sent_at: 5,
        };
        let json = serde_json::to_value(&note).expect("serializes");
        assert_eq!(json["type"], "userNote");
        assert_eq!(json["sentAt"], 5);
        let back: ContentBlock = serde_json::from_value(json).expect("parses");
        assert_eq!(back, note);
        // A note without files.
        let bare: ContentBlock =
            serde_json::from_str(r#"{"type":"userNote","text":"hi","sentAt":1}"#).expect("parses");
        assert!(
            matches!(bare, ContentBlock::UserNote { attachments, .. } if attachments.is_empty())
        );
        assert_eq!(
            plain_text(&[ContentBlock::text("Answer"), note]),
            "Answer\n\nonly under 300 euros"
        );
    }

    #[test]
    fn role_round_trips() {
        for r in [Role::User, Role::Assistant] {
            assert_eq!(Role::parse(r.as_str()), Some(r));
        }
        assert_eq!(Role::parse("system"), None);
    }
}
