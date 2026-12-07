//! Errors from reply generation. Messages can be shown to the user as they are.

use oxide_llm::LlmError;

use crate::attachments::AttachmentError;
use oxide_store::StoreError;

#[derive(Debug, thiserror::Error)]
pub enum AgentError {
    #[error(transparent)]
    Store(#[from] StoreError),
    #[error(transparent)]
    Llm(#[from] LlmError),
    #[error("a reply is already being written in this chat")]
    Busy,
    /// A note was added to a chat whose reply already ended (send a message instead).
    #[error("no reply is being written in this chat")]
    NotRunning,
    #[error("{0} not found")]
    NotFound(&'static str),
    #[error("{0}")]
    Invalid(String),
    #[error(transparent)]
    Attachment(#[from] AttachmentError),
}
