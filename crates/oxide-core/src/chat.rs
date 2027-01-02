//! Generating replies: options, and the events that stream a reply to the UI.

use serde::{Deserialize, Serialize};
use specta::Type;

use crate::{
    Attachment, Compaction, ContentBlock, ContextUsage, Conversation, Effort, Message, Timestamp,
    ToolApprovalRequest,
};

/// Per-request options chosen in the composer.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct GenerateOptions {
    /// Extended thinking, for models that support it. Ignored by the others.
    pub thinking: bool,
    /// Effort level. `None` (and levels the model doesn't accept) leave the model's default.
    pub effort: Option<Effort>,
}

/// Why a reply ended.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub enum StopReason {
    /// The model finished its answer.
    EndTurn,
    /// The output token limit was reached.
    MaxTokens,
    StopSequence,
    /// The model wants to call a tool. The tool loop runs it and continues; a saved reply only
    /// ends this way if its tools couldn't be run.
    ToolUse,
    /// The provider paused a long turn (Anthropic server tools); the tool loop continues it.
    PauseTurn,
    /// The reply used the most tool steps allowed (Settings → Permissions).
    StepLimit,
    /// The model declined to answer.
    Refusal,
    /// The context window is full.
    ContextFull,
    /// The user pressed Stop.
    Stopped,
    /// The request failed part-way; the content is what arrived before the error.
    Error,
    /// A reason Oxide doesn't know.
    Other,
}

impl StopReason {
    /// The value stored in the database (same as the serde name).
    pub fn as_str(self) -> &'static str {
        match self {
            StopReason::EndTurn => "endTurn",
            StopReason::MaxTokens => "maxTokens",
            StopReason::StopSequence => "stopSequence",
            StopReason::ToolUse => "toolUse",
            StopReason::PauseTurn => "pauseTurn",
            StopReason::StepLimit => "stepLimit",
            StopReason::Refusal => "refusal",
            StopReason::ContextFull => "contextFull",
            StopReason::Stopped => "stopped",
            StopReason::Error => "error",
            StopReason::Other => "other",
        }
    }

    pub fn parse(s: &str) -> Self {
        match s {
            "endTurn" => StopReason::EndTurn,
            "maxTokens" => StopReason::MaxTokens,
            "stopSequence" => StopReason::StopSequence,
            "toolUse" => StopReason::ToolUse,
            "pauseTurn" => StopReason::PauseTurn,
            "stepLimit" => StopReason::StepLimit,
            "refusal" => StopReason::Refusal,
            "contextFull" => StopReason::ContextFull,
            "stopped" => StopReason::Stopped,
            "error" => StopReason::Error,
            _ => StopReason::Other,
        }
    }
}

/// Token counts for one reply, and how long it waited for the model.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(default, rename_all = "camelCase")]
pub struct Usage {
    pub input_tokens: u32,
    pub output_tokens: u32,
    /// Prompt tokens served from the provider's cache.
    pub cache_read_tokens: u32,
    /// Prompt tokens written to the provider's cache.
    pub cache_write_tokens: u32,
    /// Model requests in the reply (one per step; 0 in replies saved before Oxide counted).
    pub steps: u32,
    /// Time spent waiting for the model, all steps together (tools not included), in ms.
    pub model_ms: u32,
    /// Of that, the time until each step's first output, summed: mostly the model
    /// reading the prompt (images included) before it writes anything.
    pub first_token_ms: u32,
    /// The longest single step, in ms.
    pub slowest_step_ms: u32,
    /// The reply's wall time, from its start to the end of its last step or tool call, in ms
    /// (Phase 46f; 0 in replies saved before).
    pub reply_ms: u32,
    /// Tool time: the calls' durations summed (calls that ran side by side count each).
    pub tool_ms: u32,
    /// Time spent waiting for the user to answer approval cards (overlapping cards count once).
    pub approval_ms: u32,
    /// Time spent building each step's request before it was sent: compaction, clearing old
    /// results and images, counting tokens.
    pub prepare_ms: u32,
    /// The claim reviewer's request (Phase 47), counted apart from the reply's own: tokens and
    /// how long it took. 0 when there was no review.
    pub review_input_tokens: u32,
    pub review_output_tokens: u32,
    pub review_ms: u32,
    /// Time to the first token: from the reply's first request until the model wrote anything,
    /// in ms (0 when it never did, and in replies saved before Oxide measured it).
    pub ttft_ms: u32,
    /// Prompt tokens the model had to read, without those from the cache, in the steps whose
    /// provider told the two apart; and those steps' time until the first token, in ms.
    pub prefill_tokens: u32,
    pub prefill_ms: u32,
}

impl Usage {
    /// Adds counts reported in several parts (streams report input first, output last).
    /// Non-zero values from `other` replace this one's.
    pub fn merge(&mut self, other: Usage) {
        let pick = |a: &mut u32, b: u32| {
            if b > 0 {
                *a = b;
            }
        };
        pick(&mut self.input_tokens, other.input_tokens);
        pick(&mut self.output_tokens, other.output_tokens);
        pick(&mut self.cache_read_tokens, other.cache_read_tokens);
        pick(&mut self.cache_write_tokens, other.cache_write_tokens);
        pick(&mut self.steps, other.steps);
        pick(&mut self.model_ms, other.model_ms);
        pick(&mut self.first_token_ms, other.first_token_ms);
        pick(&mut self.slowest_step_ms, other.slowest_step_ms);
        pick(&mut self.reply_ms, other.reply_ms);
        pick(&mut self.tool_ms, other.tool_ms);
        pick(&mut self.approval_ms, other.approval_ms);
        pick(&mut self.prepare_ms, other.prepare_ms);
        pick(&mut self.review_input_tokens, other.review_input_tokens);
        pick(&mut self.review_output_tokens, other.review_output_tokens);
        pick(&mut self.review_ms, other.review_ms);
        pick(&mut self.ttft_ms, other.ttft_ms);
        pick(&mut self.prefill_tokens, other.prefill_tokens);
        pick(&mut self.prefill_ms, other.prefill_ms);
    }
}

/// One step of a reply being written. Sent to the UI as it happens.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Type)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum StreamEvent {
    /// A reply to `parent_id` has started. `message_id` is the id it will be saved under.
    #[serde(rename_all = "camelCase")]
    Started {
        message_id: String,
        parent_id: String,
        model: String,
        started_at: Timestamp,
    },
    TextDelta {
        text: String,
    },
    ThinkingDelta {
        text: String,
    },
    /// The model started a tool call; its arguments are still streaming.
    ToolUse {
        id: String,
        name: String,
    },
    /// More of a tool call's arguments (JSON text, in pieces). Lets the UI show an artifact
    /// while it's being written.
    #[serde(rename_all = "camelCase")]
    ToolInputDelta {
        id: String,
        partial_json: String,
    },
    /// A tool call's arguments are complete. `server` is the MCP server (`None` for built-in
    /// tools, `Some("anthropic")` for a tool the provider runs itself); `tool` is the tool's
    /// own name and `title` its display name.
    #[serde(rename_all = "camelCase")]
    ToolCall {
        id: String,
        name: String,
        server: Option<String>,
        tool: String,
        title: Option<String>,
        input_json: String,
    },
    /// A tool call waits for the user's approval (answer with `answer_tool_approval`).
    ToolApproval {
        request: ToolApprovalRequest,
    },
    /// Auto's safety check is looking at a tool call.
    ToolChecking {
        id: String,
    },
    /// How Auto handled a tool call (its **Auto** mark).
    ToolAuto {
        id: String,
        mark: crate::AutoMark,
    },
    /// A tool call was approved (or needed no approval) and is running.
    ToolRunning {
        id: String,
    },
    /// How far a long tool call has come (a video being made).
    ToolProgress {
        id: String,
        progress: crate::generation::ToolProgress,
    },
    /// A tool call finished. `content` is what the model sees.
    #[serde(rename_all = "camelCase")]
    ToolResult {
        id: String,
        content: Vec<ContentBlock>,
        is_error: bool,
        duration_ms: u32,
    },
    Usage {
        usage: Usage,
    },
    /// How full the context is, just before a request goes to the model.
    Context {
        usage: ContextUsage,
    },
    /// Oxide is summarizing the start of the conversation to make room.
    Compacting,
    /// A summary now stands in for the start of the conversation (also saved with the chat).
    Compacted {
        compaction: Compaction,
    },
    /// The user added a note while the reply runs (Phase 30); it waits for the next step.
    NoteQueued {
        note: PendingNote,
    },
    /// The waiting note changed (edited, or more text added to it).
    NoteUpdated {
        note: PendingNote,
    },
    /// The waiting note was taken back without being sent: its text and files go back to
    /// the message box.
    NoteRemoved {
        note: PendingNote,
        why: NoteRemoval,
    },
    /// The model read the waiting note between two steps: `block` (a
    /// [`ContentBlock::UserNote`]) is now the reply's newest block.
    NoteRead {
        block: ContentBlock,
    },
    /// The claim reviewer is looking at what the reply wrote (Phase 47).
    #[serde(rename_all = "camelCase")]
    ClaimChecking {
        model: String,
    },
    /// The claim reviewer's findings: `block` (a [`ContentBlock::ClaimCheck`]) is now the
    /// reply's newest block.
    ClaimChecked {
        block: ContentBlock,
    },
    /// The reply ended before the note could be read: it was sent as the next message
    /// (`message`), and its reply starts next.
    NoteSentAfter {
        message: Message,
    },
    /// The reply is saved. `message` is `None` when it was stopped before any output.
    Done {
        message: Option<Message>,
    },
    /// The reply failed. `message` is the partial reply if any of it was saved.
    Failed {
        error: String,
        message: Option<Message>,
    },
}

/// A note the user added while a reply runs, waiting for the model's next step (Phase 30).
/// One per chat: sending again adds to it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct PendingNote {
    pub conversation_id: String,
    pub text: String,
    pub attachments: Vec<Attachment>,
    pub queued_at: Timestamp,
    /// Goes up with every change (edits, added text).
    pub revision: u32,
}

impl PendingNote {
    /// Adds more text (after a blank line) and files to the note.
    pub fn append(&mut self, text: &str, attachments: Vec<Attachment>) {
        let text = text.trim();
        if !text.is_empty() {
            if self.text.trim().is_empty() {
                self.text = text.to_owned();
            } else {
                self.text = format!("{}\n\n{text}", self.text.trim_end());
            }
        }
        for a in attachments {
            if !self.attachments.iter().any(|b| b.path == a.path) {
                self.attachments.push(a);
            }
        }
        self.revision = self.revision.saturating_add(1);
    }

    /// The block the reply keeps once the model has read the note.
    pub fn to_block(&self, sent_at: Timestamp) -> ContentBlock {
        ContentBlock::UserNote {
            text: self.text.trim().to_owned(),
            attachments: self.attachments.iter().map(Attachment::to_block).collect(),
            sent_at,
        }
    }
}

/// Why a waiting note was taken back.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub enum NoteRemoval {
    /// The user removed it.
    Removed,
    /// The user stopped the reply before the note was read.
    Stopped,
    /// The reply failed before the note was read.
    Failed,
}

/// A [`StreamEvent`] for one conversation.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct ChatStreamEvent {
    pub conversation_id: String,
    pub event: StreamEvent,
}

/// A chat changed in the background (for example, it got an automatic title).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct ConversationChanged {
    pub conversation: Conversation,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stop_reasons_round_trip() {
        for r in [
            StopReason::EndTurn,
            StopReason::MaxTokens,
            StopReason::StopSequence,
            StopReason::ToolUse,
            StopReason::PauseTurn,
            StopReason::StepLimit,
            StopReason::Refusal,
            StopReason::ContextFull,
            StopReason::Stopped,
            StopReason::Error,
            StopReason::Other,
        ] {
            assert_eq!(StopReason::parse(r.as_str()), r);
            let json = serde_json::to_string(&r).expect("serializes");
            assert_eq!(json, format!("\"{}\"", r.as_str()));
        }
    }

    #[test]
    fn usage_merge_keeps_reported_parts() {
        let mut u = Usage {
            input_tokens: 10,
            cache_read_tokens: 4,
            ..Usage::default()
        };
        u.merge(Usage {
            output_tokens: 7,
            ..Usage::default()
        });
        assert_eq!(
            u,
            Usage {
                input_tokens: 10,
                output_tokens: 7,
                cache_read_tokens: 4,
                cache_write_tokens: 0,
                ..Default::default()
            }
        );
    }

    /// Usage saved before Phase 46f (no time split) still reads, with the new parts at 0; new
    /// usage keeps them.
    #[test]
    fn old_usage_json_without_the_time_split_still_reads() {
        let old: Usage = serde_json::from_str(
            r#"{"inputTokens":5,"outputTokens":2,"steps":3,"modelMs":900,"firstTokenMs":400,"slowestStepMs":500}"#,
        )
        .expect("reads");
        assert_eq!(old.model_ms, 900);
        assert_eq!(
            (old.reply_ms, old.tool_ms, old.approval_ms, old.prepare_ms),
            (0, 0, 0, 0)
        );
        assert_eq!((old.ttft_ms, old.prefill_tokens, old.prefill_ms), (0, 0, 0));
        let new = Usage {
            reply_ms: 5000,
            tool_ms: 800,
            approval_ms: 1200,
            prepare_ms: 300,
            ..old
        };
        let json = serde_json::to_value(new).expect("writes");
        assert_eq!(json["replyMs"], 5000);
        assert_eq!(json["approvalMs"], 1200);
        assert_eq!(serde_json::from_value::<Usage>(json).expect("reads"), new);
    }

    #[test]
    fn stream_events_are_tagged() {
        let json =
            serde_json::to_value(StreamEvent::TextDelta { text: "hi".into() }).expect("serializes");
        assert_eq!(json, serde_json::json!({"type": "textDelta", "text": "hi"}));
        let json = serde_json::to_value(StreamEvent::Started {
            message_id: "m".into(),
            parent_id: "p".into(),
            model: "a/b".into(),
            started_at: 1,
        })
        .expect("serializes");
        assert_eq!(json["messageId"], "m");
    }

    fn file(path: &str) -> Attachment {
        Attachment {
            id: path.into(),
            name: path.into(),
            kind: crate::AttachmentKind::Image,
            media_type: "image/png".into(),
            path: path.into(),
            size: 1,
            original_size: 1,
            width: None,
            height: None,
            pages: None,
            thumbnail: None,
            note: None,
        }
    }

    #[test]
    fn notes_add_up_and_become_blocks() {
        let mut note = PendingNote {
            conversation_id: "c".into(),
            text: "only under 300 euros".into(),
            attachments: vec![file("a.png")],
            queued_at: 1,
            revision: 0,
        };
        note.append("  and in stock ", vec![file("a.png"), file("b.png")]);
        assert_eq!(note.text, "only under 300 euros\n\nand in stock");
        assert_eq!(note.attachments.len(), 2);
        assert_eq!(note.revision, 1);
        let ContentBlock::UserNote {
            text,
            attachments,
            sent_at,
        } = note.to_block(9)
        else {
            panic!("a note block");
        };
        assert_eq!(text, note.text);
        assert_eq!(attachments.len(), 2);
        assert_eq!(sent_at, 9);
        let json = serde_json::to_value(StreamEvent::NoteRemoved {
            note,
            why: NoteRemoval::Stopped,
        })
        .expect("serializes");
        assert_eq!(json["type"], "noteRemoved");
        assert_eq!(json["why"], "stopped");
        assert_eq!(json["note"]["conversationId"], "c");
    }
}
