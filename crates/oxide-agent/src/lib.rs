//! Reply generation for Oxide, and (from Phase 6) the agent loop, tool registry, approvals
//! and built-in tools.
//!
//! - [`ModelRegistry`]: the models every enabled endpoint offers, with capabilities.
//! - [`ChatService`]: writes replies. It builds the context from the visible thread, streams
//!   the model's answer to an [`EventSink`], saves the reply (also when stopped or failed
//!   part-way) and names new chats after their first exchange.
//!
//! - [`AttachmentStore`]: checks, converts and stores attached files.
//! - [`export`]: conversations as Markdown or JSON.
//! - [`knowledge`]: project knowledge files, full or searched (`project_search`).
//! - [`artifacts`]: the `artifact` tool (documents, code, pages, diagrams, React).
//! - [`memory`]: learning memory items from chats (opt-in).
//! - [`skills`]: the skills folder and the `load_skill` tool.
//! - [`tasks`]: the `task_list` tool; [`tools::files`] and [`tools::shell`]: file tools and
//!   commands confined to a chat's granted folders.
//!
//! This crate has no Tauri dependency: the app crate implements [`EventSink`].

pub mod apps;
pub mod artifacts;
pub mod attachments;
pub mod benchmark;
pub mod bundles;
mod capabilities;
mod chat;
pub mod claims;
pub mod compaction;
pub mod computer;
mod context;
pub mod data;
pub mod demo;
mod error;
pub mod export;
mod full_access;
pub mod games;
pub mod generation;
mod grants;
pub mod knowledge;
pub mod knowledge_folder;
pub mod markdown_html;
pub mod memory;
mod permissions;
pub mod plugins;
pub mod preview;
pub mod recordings;
pub mod reference;
mod registry;
pub mod reports;
pub mod sampling;
pub mod scheduler;
pub mod skills;
pub mod tasks;
mod title;
pub mod tools;

pub use apps::UtilityApps;
pub use apps::builder::{AppBuilder, BuilderSink};
pub use apps::runtime::AppRuntime;
pub use attachments::{AttachmentError, AttachmentStore};
pub use benchmark::{BenchmarkSink, Benchmarks};
pub use chat::{ChatService, EventSink, RunLimits, path_to};
pub use computer::{ComputerControl, ComputerSink, ComputerUse, NoComputerSink, Press};
pub use context::{
    PromptContext, build_messages, plan_request, reply_turns, request_messages, system_prompt,
};
pub use error::AgentError;
pub use games::Games;
pub use generation::Generation;
pub use registry::{Connector, ModelRegistry};
pub use reports::Reports;
pub use sampling::run_sampling;
pub use scheduler::{Scheduler, SchedulerSink};
pub use skills::Skills;
pub use title::{clean_title, pick_title_model};
pub use tools::{McpTools, Tools, WebTools};
