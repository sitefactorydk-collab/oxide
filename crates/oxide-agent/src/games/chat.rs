//! What a chat of a game gets (Phase 51): its paragraph in the system prompt, `game_preview`,
//! the two game skills, a checkpoint per reply, and "plan first" in a new game.

use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use oxide_core::{ContentBlock, Game, GameConsoleLine, GamePreviewReport, checkpoint_label};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use tokio::sync::oneshot;

use super::files::scan;
use super::{BROWSER_SESSION, Games, blocking, clean_jpeg};
use crate::error::AgentError;
use crate::tools::files::{FileOp, Sandbox};
use crate::tools::{Builtin, ToolEntry, ToolKind, ToolOutput};

pub const GAME_PREVIEW: &str = "game_preview";
pub const DESIGN_FILE: &str = "DESIGN.md";

/// How long `game_preview` waits after the first drawing before it takes the picture.
const DEFAULT_WAIT_MS: u64 = 1_500;
const MAX_WAIT_MS: u64 = 15_000;
/// How long the window may take on top of that.
const PREVIEW_TIMEOUT: Duration = Duration::from_secs(40);
/// The longest side of the picture a model gets.
const PICTURE_SIDE: u32 = 1_280;
/// Console lines a model gets, and how much of each.
const MAX_LINES: usize = 40;
const MAX_LINE_CHARS: usize = 600;
/// What the bridge saw while the game ran.
const MAX_SEEN: usize = 12;

/// What Oxide's window hears about games.
pub trait GameSink: Send + Sync {
    /// Files in a game's folder changed during a chat's reply; `ended`: the reply is over.
    fn files_changed(&self, game_id: &str, conversation_id: &str, ended: bool);
    /// A model asks for `game_preview`; the window answers with [`Games::answer_preview`].
    /// `look_at`: something in the game to show from close by.
    fn preview_request(&self, request_id: &str, game_id: &str, wait_ms: u32, look_at: Option<&str>);
    /// Oxide wants a picture of one of the game's models; the window answers with
    /// [`Games::answer_look`].
    fn model_request(&self, request_id: &str, game_id: &str, path: &str, modified_at: i64);
}

pub struct NoGameSink;

impl GameSink for NoGameSink {
    fn files_changed(&self, _: &str, _: &str, _: bool) {}
    fn preview_request(&self, _: &str, _: &str, _: u32, _: Option<&str>) {}
    fn model_request(&self, _: &str, _: &str, _: &str, _: i64) {}
}

/// The two skills every game chat has unless the user has one of that name: (name, SKILL.md).
const SKILLS: [(&str, &str); 2] = [
    (
        "game-assets",
        include_str!("../../../../docs/samples/skills/game-assets/SKILL.md"),
    ),
    (
        "playtest",
        include_str!("../../../../docs/samples/skills/playtest/SKILL.md"),
    ),
];

/// The built-in game skills the user has no skill of the same name for, switched off or not:
/// (name, description). `taken`: his skills' names.
pub fn skills_besides(taken: &[String]) -> Vec<(String, String)> {
    SKILLS
        .iter()
        .filter(|(name, _)| !taken.iter().any(|t| same_name(t, name)))
        .filter_map(|(name, text)| {
            let (front, _) = crate::skills::parse_skill_md(text);
            Some(((*name).to_owned(), front.description?))
        })
        .collect()
}

fn same_name(a: &str, b: &str) -> bool {
    a.trim().eq_ignore_ascii_case(b)
}

/// What `load_skill` returns for one of them.
fn load_skill(name: &str) -> Option<String> {
    let (name, text) = SKILLS.iter().find(|(n, _)| same_name(name, n))?;
    let (_, body) = crate::skills::parse_skill_md(text);
    Some(format!(
        "<skill name=\"{name}\">\n{}\n</skill>",
        body.trim()
    ))
}

pub fn preview_entry() -> ToolEntry {
    ToolEntry {
        api_name: GAME_PREVIEW.into(),
        kind: ToolKind::Builtin(Builtin::GamePreview),
        title: Some("Look at the game".into()),
        description: "Reloads this chat's game in Creative Studio's Play view, with its files as \
             they are now, and returns errors (with file and line), the console and a picture of \
             the game's canvas. Use it after every change to see that the game starts and what \
             it looks like. The picture shows the canvas only: HTML over it (a HUD, menus) isn't \
             in it. While the game runs it also notices things of the scene file that walk over \
             an edge or sink into the ground. If something can't be seen, is small or looks \
             wrong, give its id as look_at instead of guessing with screenshots: you get a \
             close-up, its size, where it is, what it stands on and whether it moves. It presses no keys: to play the game or test a mechanic, use chrome__play on \
             an open_preview address."
            .into(),
        schema: json!({
            "type": "object",
            "properties": {
                "wait_ms": {
                    "type": "integer",
                    "description": "How long to let the game run before the picture, in \
                        milliseconds (default 1500, at most 15000). Raise it for a game with a \
                        loading screen or to see a whole patrol."
                },
                "look_at": {
                    "type": "string",
                    "description": "One thing to see from close by: the id of an entity in the \
                        scene file (\"porcupine-1\"), or the name of an object or model."
                }
            }
        }),
        read_only: true,
        destructive: false,
    }
}

/// One reply in a game's chat.
pub struct GameTurn {
    pub(super) games: Games,
    game: Game,
    conversation_id: String,
    /// The game is new and has no design yet: the plan comes first.
    plan_first: bool,
    /// The plan was written in this reply: code waits for the user's yes.
    planned: AtomicBool,
    /// The model was told once that a plan comes first.
    reminded: AtomicBool,
    /// Something ran that may have changed files, and what the folder looked like last.
    seen: Mutex<Option<String>>,
    started: AtomicBool,
    changed: AtomicBool,
    /// The game's models as they were after the last call ([`super::look`]).
    pub(super) models: Mutex<super::look::Models>,
    pub(super) told: Mutex<super::look::Told>,
    /// The scene files there were at the start (`scene_edit` is offered when there are any).
    scenes: Vec<String>,
}

impl GameTurn {
    pub fn game(&self) -> &Game {
        &self.game
    }

    /// The paragraph about the game in the system prompt.
    pub fn prompt(&self) -> String {
        let root = Path::new(&self.game.folder);
        let docs: Vec<&str> = ["ARCHITECTURE.md", DESIGN_FILE, "MILESTONES.md"]
            .into_iter()
            .filter(|f| root.join(f).is_file())
            .collect();
        let rules = if docs.is_empty() {
            String::new()
        } else {
            format!(
                " Before you change code, read {} in that folder and follow the rules there.",
                docs.join(", ")
            )
        };
        let mut s = format!(
            "This chat works on the game “{}”, a web game in {} (its page is {}). The user plays \
             it beside this chat, in Oxide's Creative Studio.{rules} After changing files call \
             {GAME_PREVIEW}: it reloads the game there and returns errors, the console and a \
             picture. Keys and mouse need chrome__play. Oxide saves a checkpoint of the folder \
             after every reply that changed it, so don't make backup copies. “[In the game: …]” \
             in a message is something the user selected in the running game. A 3D model's front is \
             +z in the game, which is −Y in Blender, unless this game's own files say otherwise: \
             build a character's face, chest and toes towards −Y (not +Y), and turn it with \
             atan2(dx, dz) so the face leads. After a call that writes a .glb, Oxide adds the \
             model's real size and a picture from its front: look at it before you go on.",
            self.game.title, self.game.folder, self.game.entry
        );
        if !self.scenes.is_empty() {
            s.push_str(&format!(
                " What stands where is data, in {}: use {} to add, move, turn, scale, copy or \
                 remove things there, not numbers in code.",
                self.scenes.join(", "),
                oxide_core::SCENE_EDIT
            ));
        }
        if self.plan_first {
            s.push_str(&format!(
                "\n\nThis game is new and has no {DESIGN_FILE} yet. When the user says what game \
                 they want, plan before you write code: write {DESIGN_FILE} (the idea in two \
                 sentences, the controls, how it is won and lost, what is in it, how it looks) \
                 and replace MILESTONES.md with 3 to 6 small milestones that each end in \
                 something playable. Then stop: sum up the plan in a few lines and ask whether \
                 to start with milestone 1. Write no code before the user says yes, and make or export nothing in \
                 Blender: looking is fine."
            ));
        } else if docs.contains(&"MILESTONES.md") {
            s.push_str(
                " Work on one milestone at a time; tick it in MILESTONES.md when you have seen \
                 it work. If the user changes the plan before saying yes to it, change the plan \
                 and ask again.",
            );
        }
        s
    }

    /// Whether a file change may run now; the text tells the model why not.
    pub fn refuse(&self, op: FileOp, input: &Value, sandbox: &Sandbox) -> Option<String> {
        if !self.plan_first || op.read_only() {
            return None;
        }
        let paths: Vec<PathBuf> = ["path", "from", "source", "to", "destination"]
            .iter()
            .filter_map(|k| input.get(*k).and_then(Value::as_str))
            .filter_map(|p| sandbox.resolve(p).ok())
            .collect();
        let root = std::fs::canonicalize(&self.game.folder).ok()?;
        let code = paths.iter().any(|p| {
            p.starts_with(&root) && !p.extension().is_some_and(|e| e.eq_ignore_ascii_case("md"))
        });
        if code { self.refuse_code() } else { None }
    }

    /// Whether the game has scenes as data.
    pub fn has_scenes(&self) -> bool {
        !self.scenes.is_empty()
    }

    /// Whether the game itself may be changed now, also by `scene_edit` and by a script for a
    /// connector (Blender makes models for a game nobody has agreed on yet).
    pub fn refuse_code(&self) -> Option<String> {
        if !self.plan_first {
            return None;
        }
        if self.planned.load(Ordering::SeqCst) {
            return Some(format!(
                "Nothing was changed. You wrote {DESIGN_FILE} in this reply, and the user hasn't \
                 seen the plan yet. End your reply now: sum up the plan and ask whether to start \
                 with milestone 1."
            ));
        }
        if self.reminded.swap(true, Ordering::SeqCst) {
            return None;
        }
        Some(format!(
            "Nothing was changed. This new game has no {DESIGN_FILE} yet. If the user described a \
             game to make, write {DESIGN_FILE} and MILESTONES.md first, then stop and ask for \
             their yes. If they only asked for a small change to the game as it is, or for one \
             model, make this call again."
        ))
    }

    /// Runs `scene_edit`.
    pub async fn edit_scene(&self, input: &Value) -> ToolOutput {
        let _one = self.games.0.scene_editing.lock().await;
        let (folder, input) = (self.game.folder.clone(), input.clone());
        blocking(move || Ok(super::scenes::run_edit(&folder, &input)))
            .await
            .unwrap_or_else(|e| ToolOutput::error(e.to_string()))
    }

    /// What is wrong with a scene file a file tool just wrote.
    pub async fn scene_note(&self, op: FileOp, input: &Value, sandbox: &Sandbox) -> Option<String> {
        let key = match op {
            FileOp::Write | FileOp::Edit => "path",
            _ => return None,
        };
        let wrote = sandbox.resolve(input.get(key)?.as_str()?).ok()?;
        let root = std::fs::canonicalize(&self.game.folder).ok()?;
        let path = wrote
            .strip_prefix(&root)
            .ok()?
            .components()
            .map(|c| c.as_os_str().to_string_lossy().into_owned())
            .collect::<Vec<_>>()
            .join("/");
        if !super::scenes::is_scene(&path) {
            return None;
        }
        let folder = self.game.folder.clone();
        blocking(move || Ok(super::scenes::note_after_write(&folder, &path)))
            .await
            .ok()?
    }

    /// A file tool ran: notes when it wrote the design.
    pub fn ran(&self, op: FileOp, input: &Value, sandbox: &Sandbox) {
        if !self.plan_first || !matches!(op, FileOp::Write | FileOp::Edit) {
            return;
        }
        let wrote = input
            .get("path")
            .and_then(Value::as_str)
            .and_then(|p| sandbox.resolve(p).ok());
        let root = std::fs::canonicalize(&self.game.folder).ok();
        let design = wrote.is_some_and(|p| {
            p.parent() == root.as_deref()
                && p.file_name()
                    .is_some_and(|n| n.eq_ignore_ascii_case(DESIGN_FILE))
        });
        if design {
            self.planned.store(true, Ordering::SeqCst);
        }
    }

    /// Before the reply's first call that may change files: keeps the folder as it is, so the
    /// user can come back to it, their own changes since the last reply included.
    pub async fn before_change(&self) {
        if self.started.swap(true, Ordering::SeqCst) {
            return;
        }
        let first = self
            .games
            .checkpoints(&self.game.id)
            .await
            .is_ok_and(|c| c.list.is_empty());
        let label = if first {
            "Before the first change"
        } else {
            "Your own changes"
        };
        if let Err(e) = self.games.checkpoint(&self.game.id, label).await {
            tracing::warn!("couldn't make a game checkpoint: {e}");
        }
        let now = self.fingerprint().await;
        *self.seen.lock().unwrap_or_else(|e| e.into_inner()) = now;
        self.note_models().await;
    }

    /// After such a call: tells the window when files really changed.
    pub async fn after_change(&self) {
        let Some(now) = self.fingerprint().await else {
            return;
        };
        let changed = {
            let mut seen = self.seen.lock().unwrap_or_else(|e| e.into_inner());
            let changed = seen.as_ref() != Some(&now);
            *seen = Some(now);
            changed
        };
        if changed {
            self.changed.store(true, Ordering::SeqCst);
            self.games
                .sink()
                .files_changed(&self.game.id, &self.conversation_id, false);
        }
    }

    /// The reply is over: its checkpoint, then the window reloads the game.
    pub async fn finish(&self, request: &str) {
        if !self.started.load(Ordering::SeqCst) {
            return;
        }
        // A command stopped half-way may have written something after its last look.
        self.after_change().await;
        if !self.changed.load(Ordering::SeqCst) {
            return;
        }
        if let Err(e) = self
            .games
            .checkpoint(&self.game.id, &checkpoint_label(request))
            .await
        {
            tracing::warn!("couldn't make a game checkpoint: {e}");
        }
        self.games
            .sink()
            .files_changed(&self.game.id, &self.conversation_id, true);
    }

    /// The names, sizes and times of the folder's files, as one hash.
    async fn fingerprint(&self) -> Option<String> {
        let folder = self.game.folder.clone();
        blocking(move || {
            let mut h = Sha256::new();
            for f in scan(Path::new(&folder)).map_err(AgentError::Invalid)? {
                h.update(format!("{}\0{}\0{}\n", f.path, f.size, f.modified_at));
            }
            Ok(h.finalize().iter().map(|b| format!("{b:02x}")).collect())
        })
        .await
        .ok()
    }

    /// `load_skill` for one of the built-in game skills (`None`: not one of them, or the user
    /// has his own).
    pub fn load_skill(&self, input: &Value, taken: &[String]) -> Option<ToolOutput> {
        let name = input.get("name").and_then(Value::as_str)?;
        if taken.iter().any(|t| same_name(t, name)) {
            return None;
        }
        Some(text_output(load_skill(name)?))
    }

    /// Runs `game_preview`.
    pub async fn preview(&self, input: &Value) -> ToolOutput {
        let wait = input
            .get("wait_ms")
            .and_then(Value::as_u64)
            .unwrap_or(DEFAULT_WAIT_MS)
            .min(MAX_WAIT_MS);
        let look = input
            .get("look_at")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|l| !l.is_empty())
            .map(|l| l.chars().take(200).collect::<String>());
        self.games
            .preview(&self.game.id, wait, look.as_deref())
            .await
    }
}

pub(super) fn text_output(text: String) -> ToolOutput {
    ToolOutput {
        content: vec![ContentBlock::text(text)],
        is_error: false,
        duration_ms: 0,
    }
}

impl Games {
    pub fn set_sink(&self, sink: std::sync::Arc<dyn GameSink>) {
        *self.0.sink.lock().unwrap_or_else(|e| e.into_inner()) = sink;
    }

    pub(super) fn sink(&self) -> std::sync::Arc<dyn GameSink> {
        std::sync::Arc::clone(&self.0.sink.lock().unwrap_or_else(|e| e.into_inner()))
    }

    /// Starts a reply of a game's chat (`None`: the chat isn't a game's, or its folder is
    /// gone). `alone`: nobody is there to say yes to a plan.
    pub async fn turn(&self, conversation_id: &str, alone: bool) -> Option<GameTurn> {
        let game = self.0.store.game_of_chat(conversation_id).await.ok()??;
        let folder = PathBuf::from(&game.folder);
        let new = game.template.is_some();
        let (there, designed, scenes) = blocking(move || {
            Ok((
                folder.is_dir(),
                folder.join(DESIGN_FILE).is_file(),
                super::scenes::scene_files(&folder),
            ))
        })
        .await
        .ok()?;
        there.then(|| GameTurn {
            games: self.clone(),
            conversation_id: conversation_id.to_owned(),
            plan_first: new && !designed && !alone,
            planned: AtomicBool::new(false),
            reminded: AtomicBool::new(false),
            seen: Mutex::new(None),
            started: AtomicBool::new(false),
            changed: AtomicBool::new(false),
            models: Mutex::new(Default::default()),
            told: Mutex::new(Default::default()),
            scenes,
            game,
        })
    }

    /// Whether Oxide's window shows the game now.
    pub(super) fn is_shown(&self, id: &str) -> bool {
        self.sessions()
            .get(id)
            .is_some_and(|open| open.iter().any(|s| s != BROWSER_SESSION))
    }

    async fn preview(&self, id: &str, wait_ms: u64, look_at: Option<&str>) -> ToolOutput {
        const CLOSED: &str = "The game isn't open in Creative Studio, so there is nothing to look \
             at. Ask the user to open it there (Creative Studio → Games), or check it in Chrome: \
             open_preview, then chrome__navigate and chrome__get_console.";
        if !self.is_shown(id) {
            return ToolOutput::error(CLOSED);
        }
        let request = uuid::Uuid::now_v7().to_string();
        let (tx, rx) = oneshot::channel();
        self.previews_waiting().insert(request.clone(), tx);
        // Also when the reply is stopped while waiting.
        let _forget = Forget(self, &request);
        self.sink()
            .preview_request(&request, id, u32::try_from(wait_ms).unwrap_or(0), look_at);
        let limit = *self
            .0
            .preview_timeout
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        match tokio::time::timeout(limit + Duration::from_millis(wait_ms), rx).await {
            Ok(Ok(report)) => report_output(report).await,
            _ => ToolOutput::error(CLOSED),
        }
    }

    fn previews_waiting(
        &self,
    ) -> std::sync::MutexGuard<
        '_,
        std::collections::HashMap<String, oneshot::Sender<GamePreviewReport>>,
    > {
        self.0
            .previews_waiting
            .lock()
            .unwrap_or_else(|e| e.into_inner())
    }

    /// The window answered `game_preview`. `false`: nobody waits for it any more.
    pub fn answer_preview(&self, request_id: &str, report: GamePreviewReport) -> bool {
        let waiting = self.previews_waiting().remove(request_id);
        waiting.is_some_and(|tx| tx.send(report).is_ok())
    }

    #[cfg(test)]
    pub(crate) fn set_preview_timeout(&self, limit: Duration) {
        *self
            .0
            .preview_timeout
            .lock()
            .unwrap_or_else(|e| e.into_inner()) = limit;
    }
}

pub(super) const fn preview_timeout() -> Duration {
    PREVIEW_TIMEOUT
}

struct Forget<'a>(&'a Games, &'a str);

impl Drop for Forget<'_> {
    fn drop(&mut self) {
        self.0.previews_waiting().remove(self.1);
    }
}

/// What a report tells the model.
async fn report_output(report: GamePreviewReport) -> ToolOutput {
    let errors: u32 = report
        .console
        .iter()
        .filter(|l| l.level == "error")
        .map(|l| l.count)
        .sum();
    let mut t = String::from(match (report.started, report.drawn) {
        (false, _) => "The game's page didn't answer after the reload.",
        (true, false) => "The game's page loaded, but the game has drawn nothing.",
        (true, true) => "The game loaded and draws.",
    });
    t.push_str(&match errors {
        0 => " No errors.".to_owned(),
        1 => " 1 error.".to_owned(),
        n => format!(" {n} errors."),
    });
    if let Some(n) = report
        .note
        .as_deref()
        .map(str::trim)
        .filter(|n| !n.is_empty())
    {
        t.push(' ');
        t.push_str(&cut(n));
    }
    if !report.seen.is_empty() {
        t.push_str("\n\nSeen while it ran:");
        for s in report.seen.iter().take(MAX_SEEN) {
            t.push_str("\n- ");
            t.push_str(&cut(s));
        }
    }
    if !report.console.is_empty() {
        t.push_str("\n\nConsole (errors first):");
        for l in report.console.iter().take(MAX_LINES) {
            t.push('\n');
            t.push_str(&line(l));
        }
        if report.console.len() > MAX_LINES {
            t.push_str(&format!("\n({} more)", report.console.len() - MAX_LINES));
        }
    }
    let mut content = Vec::new();
    // The picture comes from the game's own page: decoded and written anew.
    let picture = match report.picture {
        Some(url) => blocking(move || clean_jpeg(&url, PICTURE_SIDE)).await.ok(),
        None => None,
    };
    if picture.is_some() {
        t.push_str(
            "\n\nThe canvas follows. HTML over it (a HUD, menus, messages) isn't in the picture.",
        );
    } else {
        t.push_str("\n\nThere is no picture.");
    }
    let close = match report.close_up {
        Some(url) => blocking(move || clean_jpeg(&url, PICTURE_SIDE)).await.ok(),
        None => None,
    };
    if close.is_some() {
        t.push_str(if picture.is_some() {
            " The second picture is the close-up you asked for."
        } else {
            " The picture is the close-up you asked for."
        });
    }
    content.push(ContentBlock::text(t));
    for bytes in [picture, close].into_iter().flatten() {
        use base64::Engine as _;
        content.push(ContentBlock::Image {
            media_type: "image/jpeg".into(),
            source: oxide_core::MediaSource::Base64 {
                data: base64::engine::general_purpose::STANDARD.encode(bytes),
            },
        });
    }
    ToolOutput {
        content,
        is_error: !report.started,
        duration_ms: 0,
    }
}

fn cut(text: &str) -> String {
    let mut out: String = text.chars().take(MAX_LINE_CHARS).collect();
    if text.chars().nth(MAX_LINE_CHARS).is_some() {
        out.push('…');
    }
    out
}

fn line(l: &GameConsoleLine) -> String {
    let at =
        l.at.as_deref()
            .map(|a| format!(" ({})", cut(a)))
            .unwrap_or_default();
    let times = if l.count > 1 {
        format!(" ×{}", l.count)
    } else {
        String::new()
    };
    format!("[{}] {}{at}{times}", cut(&l.level), cut(&l.text))
}
