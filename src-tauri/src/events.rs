//! Typed events sent to the frontend (registered in `specta_builder`).

use oxide_agent::EventSink;
use oxide_core::{
    BrowserFrame, BrowserStatus, ChatStreamEvent, Conversation, ConversationChanged, DesktopAction,
    McpEvent, PythonStatus, SandboxChange, TaskList,
};
use serde::{Deserialize, Serialize};
use specta::Type;
use tauri::AppHandle;
use tauri_specta::Event;

/// A step of a reply being written (`events.chatStream` in TypeScript).
#[derive(Debug, Clone, Serialize, Deserialize, Type, Event)]
pub struct ChatStream(pub ChatStreamEvent);

/// A chat changed in the background, e.g. it got an automatic title
/// (`events.conversationUpdated`).
#[derive(Debug, Clone, Serialize, Deserialize, Type, Event)]
pub struct ConversationUpdated(pub ConversationChanged);

/// Something changed in the MCP layer: a server's state, its lists, a log line, progress,
/// or a question for the user (`events.mcpChanged`).
#[derive(Debug, Clone, Serialize, Deserialize, Type, Event)]
pub struct McpChanged(pub McpEvent);

/// Memory items were learned in the background (`events.memoryChanged`).
#[derive(Debug, Clone, Serialize, Deserialize, Type, Event)]
#[serde(rename_all = "camelCase")]
pub struct MemoryChanged {
    pub added: u32,
}

/// The model set a chat's task list (`events.taskListChanged`).
#[derive(Debug, Clone, Serialize, Deserialize, Type, Event)]
pub struct TaskListChanged(pub TaskList);

/// The managed Python environment is installing, or finished or failed doing so
/// (`events.pythonChanged`).
#[derive(Debug, Clone, Serialize, Deserialize, Type, Event)]
pub struct PythonChanged(pub PythonStatus);

/// Docker's status or a chat's sandbox changed (`events.sandboxChanged`): the frontend reads
/// it again.
#[derive(Debug, Clone, Serialize, Deserialize, Type, Event)]
pub struct SandboxChanged(pub SandboxChange);

/// The browser agent is being set up, or a chat's browser opened or closed
/// (`events.browserChanged`).
#[derive(Debug, Clone, Serialize, Deserialize, Type, Event)]
pub struct BrowserChanged(pub BrowserStatus);

/// A live screenshot of a chat's browser while a browser call runs (`events.browserLive`).
#[derive(Debug, Clone, Serialize, Deserialize, Type, Event)]
pub struct BrowserLive(pub BrowserFrame);

/// The Chrome link changed: listening, a Chrome connected or went, pairing
/// (`events.chromeChanged`).
#[derive(Debug, Clone, Serialize, Deserialize, Type, Event)]
pub struct ChromeChanged(pub oxide_core::ChromeStatus);

/// A scheduled task or one of its runs changed (`events.scheduleChanged`).
#[derive(Debug, Clone, Serialize, Deserialize, Type, Event)]
pub struct ScheduleChanged(pub oxide_core::ScheduleChange);

/// A benchmark run changed, was deleted, or the run going now moved on
/// (`events.benchmarkChanged`, Phase 37).
#[derive(Debug, Clone, Serialize, Deserialize, Type, Event)]
pub struct BenchmarkChanged(pub oxide_core::BenchmarkChange);

/// What chats controlling the computer do now (`events.computerChanged`), for the control
/// bar and the main window. `chats` is empty when none does.
#[derive(Debug, Clone, Serialize, Deserialize, Type, Event)]
#[serde(rename_all = "camelCase")]
pub struct ComputerChanged {
    pub chats: Vec<oxide_core::computer::ComputerActivity>,
    /// The chat that changed.
    pub changed: oxide_core::computer::ComputerActivity,
}

/// The updater checked, found a version, downloaded part of it or failed
/// (`events.updateChanged`).
#[derive(Debug, Clone, Serialize, Deserialize, Type, Event)]
pub struct UpdateChanged(pub oxide_core::UpdateStatus);

/// The tray, a menu, quick entry or a deep link asks the main window to do something
/// (`events.desktopRequest`; sent to the main window only).
#[derive(Debug, Clone, Serialize, Deserialize, Type, Event)]
pub struct DesktopRequest(pub DesktopAction);

/// Forwards the Python environment's progress to every window.
pub struct TauriPythonSink {
    app: AppHandle,
}

impl TauriPythonSink {
    pub fn new(app: AppHandle) -> Self {
        Self { app }
    }
}

impl oxide_pyenv::PythonSink for TauriPythonSink {
    fn changed(&self, status: &PythonStatus) {
        if let Err(e) = PythonChanged(status.clone()).emit(&self.app) {
            tracing::warn!("couldn't send a Python update: {e}");
        }
    }
}

/// Forwards the sandbox's changes to every window.
pub struct TauriSandboxSink {
    app: AppHandle,
}

impl TauriSandboxSink {
    pub fn new(app: AppHandle) -> Self {
        Self { app }
    }
}

impl oxide_sandbox::SandboxSink for TauriSandboxSink {
    fn changed(&self, conversation_id: Option<&str>) {
        let change = SandboxChange {
            conversation_id: conversation_id.map(str::to_owned),
        };
        if let Err(e) = SandboxChanged(change).emit(&self.app) {
            tracing::warn!("couldn't send a sandbox update: {e}");
        }
    }
}

/// Forwards the browser agent's setup progress and live screenshots to every window.
pub struct TauriBrowserSink {
    app: AppHandle,
}

impl TauriBrowserSink {
    pub fn new(app: AppHandle) -> Self {
        Self { app }
    }
}

impl oxide_pyenv::BrowserSink for TauriBrowserSink {
    fn status(&self, status: &BrowserStatus) {
        if let Err(e) = BrowserChanged(status.clone()).emit(&self.app) {
            tracing::warn!("couldn't send a browser update: {e}");
        }
    }

    fn frame(&self, frame: BrowserFrame) {
        if let Err(e) = BrowserLive(frame).emit(&self.app) {
            tracing::warn!("couldn't send a browser screenshot: {e}");
        }
    }
}

/// Forwards the Chrome bridge's changes to every window; Stop pressed in a tab stops that
/// chat's reply.
pub struct TauriChromeSink {
    app: AppHandle,
}

impl TauriChromeSink {
    pub fn new(app: AppHandle) -> Self {
        Self { app }
    }
}

impl oxide_bridge::BridgeSink for TauriChromeSink {
    fn changed(&self, status: &oxide_core::ChromeStatus) {
        if let Err(e) = ChromeChanged(status.clone()).emit(&self.app) {
            tracing::warn!("couldn't send a Chrome update: {e}");
        }
    }

    fn stopped(&self, session: &str) {
        use tauri::Manager;
        if let Some(state) = self.app.try_state::<crate::state::AppState>() {
            tracing::info!(conversation = %session, "stopped from Chrome");
            state.chat.stop(session);
        }
    }
}

/// Forwards the scheduler's changes to every window and notifies about runs that need the
/// user or ended.
pub struct TauriScheduleSink {
    app: AppHandle,
}

impl TauriScheduleSink {
    pub fn new(app: AppHandle) -> Self {
        Self { app }
    }
}

impl oxide_agent::SchedulerSink for TauriScheduleSink {
    fn changed(&self, change: oxide_core::ScheduleChange) {
        if let Err(e) = ScheduleChanged(change).emit(&self.app) {
            tracing::warn!("couldn't send a schedule update: {e}");
        }
    }

    fn chat_started(&self, conversation: Conversation) {
        if let Err(e) = ConversationUpdated(ConversationChanged { conversation }).emit(&self.app) {
            tracing::warn!("couldn't send a conversation update: {e}");
        }
    }

    fn run_event(&self, task: &oxide_core::ScheduledTask, run: &oxide_core::TaskRun) {
        crate::desktop::notify::on_task_run(&self.app, task, run);
    }
}

/// Forwards benchmark runs' changes to every window and notifies when a run ends.
pub struct TauriBenchmarkSink {
    app: AppHandle,
}

impl TauriBenchmarkSink {
    pub fn new(app: AppHandle) -> Self {
        Self { app }
    }
}

impl oxide_agent::BenchmarkSink for TauriBenchmarkSink {
    fn changed(&self, change: oxide_core::BenchmarkChange) {
        if let Err(e) = BenchmarkChanged(change).emit(&self.app) {
            tracing::warn!("couldn't send a benchmark update: {e}");
        }
    }

    fn finished(&self, run: &oxide_core::BenchmarkRun) {
        crate::desktop::notify::on_benchmark_run(&self.app, run);
    }
}

/// Forwards reply events from `oxide-agent` to every window.
pub struct TauriSink {
    app: AppHandle,
}

impl TauriSink {
    pub fn new(app: AppHandle) -> Self {
        Self { app }
    }
}

impl EventSink for TauriSink {
    fn stream_event(&self, event: ChatStreamEvent) {
        crate::desktop::notify::on_stream_event(&self.app, &event);
        if let Err(e) = ChatStream(event).emit(&self.app) {
            tracing::warn!("couldn't send a chat stream event: {e}");
        }
    }

    fn conversation_changed(&self, conversation: Conversation) {
        if let Err(e) = ConversationUpdated(ConversationChanged { conversation }).emit(&self.app) {
            tracing::warn!("couldn't send a conversation update: {e}");
        }
    }

    fn memory_changed(&self, added: u32) {
        if let Err(e) = (MemoryChanged { added }).emit(&self.app) {
            tracing::warn!("couldn't send a memory update: {e}");
        }
    }

    fn tasks_changed(&self, list: TaskList) {
        if let Err(e) = TaskListChanged(list).emit(&self.app) {
            tracing::warn!("couldn't send a task list update: {e}");
        }
    }
}

/// Streamed text or progress of a Utility App's SDK call (`events.appCallEvent`). `event_json`
/// is the event as JSON (`{"type":"delta","text":…}`, `{"type":"progress",…}`).
#[derive(Debug, Clone, Serialize, Deserialize, Type, Event)]
#[serde(rename_all = "camelCase")]
pub struct AppCallEvent {
    pub call_id: String,
    pub event_json: String,
}

/// A Utility App draft's files changed in the builder (the model wrote, a checkpoint was
/// restored): the builder reloads Preview and Code (`events.appDraftChanged`).
#[derive(Debug, Clone, Serialize, Deserialize, Type, Event)]
#[serde(rename_all = "camelCase")]
pub struct AppDraftChanged {
    pub app_id: String,
}

/// The builder's model wants the Preview's state (`events.appPreviewRequest`); the builder
/// answers with `answer_preview_request`.
#[derive(Debug, Clone, Serialize, Deserialize, Type, Event)]
#[serde(rename_all = "camelCase")]
pub struct AppPreviewRequest {
    pub request_id: String,
    pub app_id: String,
    pub kind: oxide_core::PreviewRequestKind,
}

/// Forwards the builder's draft changes and Preview requests to every window.
pub struct TauriBuilderSink {
    app: AppHandle,
}

impl TauriBuilderSink {
    pub fn new(app: AppHandle) -> Self {
        Self { app }
    }
}

impl oxide_agent::BuilderSink for TauriBuilderSink {
    fn draft_changed(&self, app_id: &str) {
        let e = AppDraftChanged {
            app_id: app_id.to_owned(),
        };
        if let Err(e) = e.emit(&self.app) {
            tracing::warn!("couldn't send a draft update: {e}");
        }
    }

    fn preview_request(
        &self,
        request_id: &str,
        app_id: &str,
        kind: oxide_core::PreviewRequestKind,
    ) {
        let e = AppPreviewRequest {
            request_id: request_id.to_owned(),
            app_id: app_id.to_owned(),
            kind,
        };
        if let Err(e) = e.emit(&self.app) {
            tracing::warn!("couldn't ask the Preview: {e}");
        }
    }
}

/// Files in a game's folder changed during a reply (`events.gameFilesChanged`).
#[derive(Debug, Clone, Serialize, Deserialize, Type, Event)]
#[serde(rename_all = "camelCase")]
pub struct GameFilesChanged {
    pub game_id: String,
    pub conversation_id: String,
    /// The reply is over and its checkpoint is made.
    pub ended: bool,
}

/// A model asks for `game_preview` (`events.gamePreviewRequest`); the open game answers with
/// `answer_game_preview`.
#[derive(Debug, Clone, Serialize, Deserialize, Type, Event)]
#[serde(rename_all = "camelCase")]
pub struct GamePreviewRequest {
    pub request_id: String,
    pub game_id: String,
    /// How long to let the game run before the picture.
    pub wait_ms: u32,
    /// Something in the game to look at from close by: an entity's id or an object's name.
    pub look_at: Option<String>,
}

/// Oxide wants a picture of a game's model from its front (`events.gameModelRequest`); the open
/// game answers with `answer_game_model`.
#[derive(Debug, Clone, Serialize, Deserialize, Type, Event)]
#[serde(rename_all = "camelCase")]
pub struct GameModelRequest {
    pub request_id: String,
    pub game_id: String,
    pub path: String,
    pub modified_at: oxide_core::Timestamp,
}

/// Forwards games' file changes, preview and model requests to every window.
pub struct TauriGameSink {
    app: AppHandle,
}

impl TauriGameSink {
    pub fn new(app: AppHandle) -> Self {
        Self { app }
    }
}

impl oxide_agent::games::chat::GameSink for TauriGameSink {
    fn files_changed(&self, game_id: &str, conversation_id: &str, ended: bool) {
        let e = GameFilesChanged {
            game_id: game_id.to_owned(),
            conversation_id: conversation_id.to_owned(),
            ended,
        };
        if let Err(e) = e.emit(&self.app) {
            tracing::warn!("couldn't send a game's file change: {e}");
        }
    }

    fn preview_request(
        &self,
        request_id: &str,
        game_id: &str,
        wait_ms: u32,
        look_at: Option<&str>,
    ) {
        let e = GamePreviewRequest {
            request_id: request_id.to_owned(),
            game_id: game_id.to_owned(),
            wait_ms,
            look_at: look_at.map(str::to_owned),
        };
        if let Err(e) = e.emit(&self.app) {
            tracing::warn!("couldn't ask the game: {e}");
        }
    }

    fn model_request(&self, request_id: &str, game_id: &str, path: &str, modified_at: i64) {
        let e = GameModelRequest {
            request_id: request_id.to_owned(),
            game_id: game_id.to_owned(),
            path: path.to_owned(),
            modified_at,
        };
        if let Err(e) = e.emit(&self.app) {
            tracing::warn!("couldn't ask for a model's picture: {e}");
        }
    }
}
