//! The shell tool: commands run in a chat's granted folders (Phase 11, off by default).
//!
//! Windows runs commands in PowerShell (`pwsh` when installed, else Windows PowerShell),
//! other systems in `sh`. Each command has a time limit; its output is captured and cut to
//! a size models can read. Whether a command needs approval is decided by the chat service
//! ([`oxide_core::workspace::command_allowed`]).

use std::path::Path;
use std::process::Stdio;
use std::time::Duration;

use oxide_core::workspace::{COPY_FILE, LIST_DIR, READ_FILE, RUN_COMMAND, SEARCH_FILES};
use serde_json::{Value, json};
use tokio::io::AsyncReadExt;

use super::files::{Sandbox, display_path};
use super::{Builtin, ToolEntry, ToolKind};

/// Most characters of stdout (and of stderr) a result shows.
pub const MAX_OUTPUT_CHARS: usize = 30_000;
/// Most bytes read from each stream (the rest is drained and dropped).
const MAX_CAPTURE_BYTES: usize = 4 * 1024 * 1024;
/// Longest command, in characters.
const MAX_COMMAND_CHARS: usize = 10_000;

/// The shell commands run in.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Shell {
    pub program: String,
    pub args: Vec<String>,
    /// What models are told ("PowerShell 7", "Windows PowerShell", "sh").
    pub label: String,
}

impl Shell {
    /// The shell of this system.
    pub fn detect() -> Self {
        if cfg!(windows) {
            if which("pwsh.exe") {
                Self::powershell("pwsh.exe", "PowerShell 7")
            } else {
                Self::powershell("powershell.exe", "Windows PowerShell")
            }
        } else {
            Self {
                program: "sh".into(),
                args: vec!["-c".into()],
                label: "sh (POSIX shell)".into(),
            }
        }
    }

    fn powershell(program: &str, label: &str) -> Self {
        Self {
            program: program.into(),
            args: vec![
                "-NoLogo".into(),
                "-NoProfile".into(),
                "-NonInteractive".into(),
                "-ExecutionPolicy".into(),
                "Bypass".into(),
                "-Command".into(),
            ],
            label: label.into(),
        }
    }

    fn is_powershell(&self) -> bool {
        self.program.to_ascii_lowercase().contains("powershell")
            || self.program.to_ascii_lowercase().starts_with("pwsh")
    }
}

fn which(exe: &str) -> bool {
    std::env::var_os("PATH")
        .map(|paths| std::env::split_paths(&paths).any(|d| d.join(exe).is_file()))
        .unwrap_or(false)
}

/// The command a call asks for (trimmed), or why it can't run.
pub fn command_of(input: &Value) -> Result<String, String> {
    let c = input
        .get("command")
        .and_then(Value::as_str)
        .map(str::trim)
        .unwrap_or("");
    if c.is_empty() {
        return Err("run_command needs a \"command\" string.".into());
    }
    if c.chars().count() > MAX_COMMAND_CHARS {
        return Err(format!(
            "The command is too long (at most {MAX_COMMAND_CHARS} characters)."
        ));
    }
    Ok(c.to_owned())
}

/// Runs a command in a granted folder. `timeout` ends it (and its child processes).
pub async fn run_command(
    sandbox: &Sandbox,
    shell: &Shell,
    input: &Value,
    timeout: Duration,
) -> Result<(String, bool), String> {
    let command = command_of(input)?;
    let cwd_raw = input
        .get("cwd")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_owned();
    let sb = sandbox.clone();
    let cwd = tokio::task::spawn_blocking(move || sb.resolve(&cwd_raw))
        .await
        .map_err(|e| e.to_string())??;
    if !cwd.is_dir() {
        return Err(format!(
            "The working folder “{}” doesn't exist.",
            display_path(&cwd)
        ));
    }
    let script = if shell.is_powershell() {
        powershell_script(&command)
    } else {
        command.clone()
    };
    let mut cmd = tokio::process::Command::new(&shell.program);
    cmd.args(&shell.args)
        .arg(&script)
        .current_dir(strip_verbatim(&cwd))
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    #[cfg(windows)]
    {
        // CREATE_NO_WINDOW: no console window flashes up.
        cmd.creation_flags(0x0800_0000);
    }
    let started = std::time::Instant::now();
    let mut child = cmd
        .spawn()
        .map_err(|e| format!("{} couldn't start: {e}", shell.label))?;
    let pid = child.id();
    let mut out = child.stdout.take();
    let mut err = child.stderr.take();
    let read_out = async move { capture(out.as_mut()).await };
    let read_err = async move { capture(err.as_mut()).await };
    let waited = tokio::time::timeout(timeout, async {
        let (o, e, status) = tokio::join!(read_out, read_err, child.wait());
        (o, e, status)
    })
    .await;
    let secs = started.elapsed().as_secs_f32();
    match waited {
        Ok((mut stdout, stderr, status)) => {
            let status = status.map_err(|e| format!("The command failed: {e}"))?;
            let outcome = if shell.is_powershell() {
                let st = take_status(&mut stdout);
                powershell_outcome(status.code(), st, &stdout, &stderr)
            } else {
                Outcome {
                    code: status.code(),
                    failed: status.code() != Some(0),
                    errors: false,
                    stdout,
                    stderr,
                }
            };
            let text = format_result(
                &command,
                &cwd,
                outcome.code,
                &outcome.stdout,
                &outcome.stderr,
                secs,
                false,
                outcome.errors,
            );
            Ok((text, outcome.failed))
        }
        Err(_) => {
            kill_tree(pid).await;
            Ok((
                format_result(
                    &command,
                    &cwd,
                    None,
                    b"",
                    b"",
                    timeout.as_secs_f32(),
                    true,
                    false,
                ),
                true,
            ))
        }
    }
}

/// Starts the status line PowerShell runs print last (see [`powershell_script`]).
const STATUS_MARK: &str = "<<oxide-status ";

/// The script PowerShell runs: UTF-8 output instead of the console's code page, the command,
/// then (on a line of its own, so a trailing comment can't hide it) one status line with `$?`
/// after the command and `$LASTEXITCODE`, the last native program's exit code. A command that
/// calls `exit` never prints it, and its own code is used.
fn powershell_script(command: &str) -> String {
    format!(
        "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; $OutputEncoding = \
         [System.Text.Encoding]::UTF8; {command}\n$__oxideOk = $?; [Console]::Out.WriteLine(\
         \"{STATUS_MARK}ok=$__oxideOk native=$global:LASTEXITCODE>>\")"
    )
}

/// What the status line said.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct PsStatus {
    /// `$?` right after the command.
    ok: bool,
    /// The last native program's exit code (none when no program ran).
    native: Option<i32>,
}

/// Removes the status line from the end of `stdout` and reads it.
fn take_status(stdout: &mut Vec<u8>) -> Option<PsStatus> {
    let text = String::from_utf8_lossy(stdout).into_owned();
    let at = text.rfind(STATUS_MARK)?;
    let rest = text[at + STATUS_MARK.len()..].trim_end();
    let rest = rest.strip_suffix(">>")?;
    let mut ok = None;
    let mut native = None;
    for part in rest.split_whitespace() {
        if let Some(v) = part.strip_prefix("ok=") {
            ok = Some(v.eq_ignore_ascii_case("true"));
        } else if let Some(v) = part.strip_prefix("native=") {
            native = v.parse().ok();
        }
    }
    let ok = ok?;
    let keep = text[..at].trim_end_matches(['\r', '\n']).len();
    *stdout = text.as_bytes()[..keep].to_vec();
    Some(PsStatus { ok, native })
}

/// How a run ended, as the model is told.
struct Outcome {
    code: Option<i32>,
    failed: bool,
    /// PowerShell printed error records that make an otherwise clean run count as failed.
    errors: bool,
    stdout: Vec<u8>,
    stderr: Vec<u8>,
}

/// A PowerShell run's outcome (Phase 34). Windows PowerShell 5.1 turns every line a native
/// program writes to stderr into an error record (`NativeCommandError`) once stderr is
/// redirected (`docker compose up -d 2>&1 | …`), which sets `$?` to false and the exit code
/// to 1 although the program succeeded. With the status line:
/// - `$?` false: a failure, unless the only error records are native stderr and the last
///   native program ended with 0 (then those records are cleaned up into plain lines);
/// - `$?` true: failed only when cmdlets reported errors (as before Phase 34);
/// - no status line (the command called `exit`, or output was cut): PowerShell's own code.
fn powershell_outcome(
    code: Option<i32>,
    status: Option<PsStatus>,
    stdout: &[u8],
    stderr: &[u8],
) -> Outcome {
    let err_text = String::from_utf8_lossy(stderr);
    let native_only = only_native_records(&err_text);
    let stdout = drop_remote_exception_lines(stdout);
    let Some(st) = status else {
        // PowerShell ends with 0 when only cmdlets failed (non-terminating errors, e.g.
        // a `Move-Item` whose file is gone): the errors on stderr still mean it failed.
        let errors = code == Some(0) && powershell_reported_errors(stderr);
        return Outcome {
            code,
            failed: code != Some(0) || errors,
            errors,
            stdout,
            stderr: stderr.to_vec(),
        };
    };
    let cleaned = if native_only {
        clean_native_records(&err_text).into_bytes()
    } else {
        stderr.to_vec()
    };
    if !st.ok {
        let clean_run = native_only && st.native.unwrap_or(0) == 0;
        return Outcome {
            code: Some(if clean_run {
                0
            } else {
                st.native.filter(|n| *n != 0).unwrap_or(1)
            }),
            failed: !clean_run,
            errors: false,
            stdout,
            stderr: cleaned,
        };
    }
    let cmdlet_errors = !native_only && powershell_reported_errors(stderr);
    Outcome {
        code: Some(0),
        failed: cmdlet_errors,
        errors: cmdlet_errors,
        stdout,
        stderr: cleaned,
    }
}

/// Whether every error record in Windows PowerShell's full view came from a native program's
/// stderr (`FullyQualifiedErrorId : NativeCommandError`), and there is at least one.
fn only_native_records(stderr: &str) -> bool {
    let clean = strip_ansi(stderr);
    let mut ids = clean
        .lines()
        .filter_map(|l| {
            l.split_once("FullyQualifiedErrorId :")
                .map(|(_, id)| id.trim())
        })
        .peekable();
    ids.peek().is_some() && ids.all(|id| id == "NativeCommandError")
}

/// Native stderr wrapped as error records, back as the program's own lines: `docker : text`
/// followed by `At line:…` and `+ …` lines becomes `text`; the empty records PowerShell
/// prints as `System.Management.Automation.RemoteException` are dropped.
fn clean_native_records(stderr: &str) -> String {
    let lines: Vec<&str> = stderr.lines().collect();
    let mut out: Vec<&str> = Vec::with_capacity(lines.len());
    let mut i = 0;
    while i < lines.len() {
        let line = lines[i];
        let next_is_position = lines
            .get(i + 1)
            .is_some_and(|n| n.trim_start().starts_with("At ") && n.contains(" char:"));
        if next_is_position && let Some((_, text)) = line.split_once(" : ") {
            out.push(text);
            i += 2;
            while lines
                .get(i)
                .is_some_and(|l| l.trim_start().starts_with('+'))
            {
                i += 1;
            }
            if lines.get(i).is_some_and(|l| l.trim().is_empty()) {
                i += 1;
            }
            continue;
        }
        if line.trim() != "System.Management.Automation.RemoteException" {
            out.push(line);
        }
        i += 1;
    }
    out.join("\n")
}

/// `stdout` without the `System.Management.Automation.RemoteException` lines Windows
/// PowerShell prints for empty native stderr lines piped on (`2>&1 | Select-String …`).
fn drop_remote_exception_lines(stdout: &[u8]) -> Vec<u8> {
    let text = String::from_utf8_lossy(stdout);
    if !text.contains("System.Management.Automation.RemoteException") {
        return stdout.to_vec();
    }
    text.lines()
        .filter(|l| l.trim() != "System.Management.Automation.RemoteException")
        .collect::<Vec<_>>()
        .join("\n")
        .into_bytes()
}

/// `current_dir` with `\\?\` paths can confuse PowerShell; use the plain form.
fn strip_verbatim(p: &Path) -> std::path::PathBuf {
    std::path::PathBuf::from(display_path(p))
}

async fn capture<R: tokio::io::AsyncRead + Unpin>(r: Option<&mut R>) -> Vec<u8> {
    let Some(r) = r else { return Vec::new() };
    let mut buf = Vec::new();
    let mut chunk = [0u8; 8192];
    loop {
        match r.read(&mut chunk).await {
            Ok(0) | Err(_) => break,
            Ok(n) => {
                if buf.len() < MAX_CAPTURE_BYTES {
                    let take = n.min(MAX_CAPTURE_BYTES - buf.len());
                    buf.extend_from_slice(&chunk[..take]);
                }
            }
        }
    }
    buf
}

/// Ends a timed-out command and what it started.
async fn kill_tree(pid: Option<u32>) {
    let Some(pid) = pid else { return };
    if cfg!(windows) {
        let mut k = tokio::process::Command::new("taskkill");
        k.args(["/PID", &pid.to_string(), "/T", "/F"])
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        #[cfg(windows)]
        {
            k.creation_flags(0x0800_0000);
        }
        let _ = k.status().await;
    } else {
        let _ = tokio::process::Command::new("kill")
            .args(["-9", &pid.to_string()])
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
            .await;
    }
}

/// Keeps the start and the end of long output.
fn clip(text: &str) -> String {
    let n = text.chars().count();
    if n <= MAX_OUTPUT_CHARS {
        return text.to_owned();
    }
    let head: String = text.chars().take(MAX_OUTPUT_CHARS / 2).collect();
    let tail: String = text.chars().skip(n - MAX_OUTPUT_CHARS / 2).collect();
    format!(
        "{head}\n[… {} characters cut …]\n{tail}",
        n - MAX_OUTPUT_CHARS
    )
}

/// Whether PowerShell printed error records on stderr: Windows PowerShell's full view
/// (`CategoryInfo` / `FullyQualifiedErrorId`), or PowerShell 7's concise view, where a record
/// is a line starting with the command's name (`Move-Item: Cannot find path …`), sometimes
/// followed by a `Line |` block. Errors silenced with `-ErrorAction SilentlyContinue` aren't
/// printed, so they don't count. Colour codes (PowerShell 7 colours its errors) are ignored.
fn powershell_reported_errors(stderr: &[u8]) -> bool {
    let err = strip_ansi(&String::from_utf8_lossy(stderr));
    err.contains("FullyQualifiedErrorId")
        || err.contains("+ CategoryInfo")
        || err.lines().any(|line| {
            let line = line.trim_end();
            line == "Line |" || is_concise_error_line(line)
        })
}

/// Text without terminal escape sequences: colours and other CSI codes (`ESC [ … letter`),
/// titles and links (`ESC ] … BEL` or `ESC ] … ESC \`), and two-character escapes.
fn strip_ansi(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut chars = text.chars().peekable();
    while let Some(c) = chars.next() {
        if c != '\u{1b}' {
            out.push(c);
            continue;
        }
        match chars.next() {
            Some('[') => {
                // Parameters and intermediates, then one final byte in `@`..=`~`.
                for c in chars.by_ref() {
                    if ('@'..='~').contains(&c) {
                        break;
                    }
                }
            }
            Some(']') => {
                while let Some(c) = chars.next() {
                    if c == '\u{7}' {
                        break;
                    }
                    if c == '\u{1b}' && chars.peek() == Some(&'\\') {
                        chars.next();
                        break;
                    }
                }
            }
            _ => {}
        }
    }
    out
}

/// `Verb-Noun: message`, as PowerShell 7 writes an error record (`Move-Item: …`,
/// `Write-Error: …`), not a native program's own `name: message`.
fn is_concise_error_line(line: &str) -> bool {
    let Some((name, _)) = line.split_once(':') else {
        return false;
    };
    let Some((verb, noun)) = name.split_once('-') else {
        return false;
    };
    let word = |w: &str| {
        w.chars().next().is_some_and(|c| c.is_ascii_uppercase())
            && w.chars().all(|c| c.is_ascii_alphanumeric())
    };
    word(verb) && word(noun)
}

#[allow(clippy::too_many_arguments)]
fn format_result(
    command: &str,
    cwd: &Path,
    code: Option<i32>,
    stdout: &[u8],
    stderr: &[u8],
    secs: f32,
    timed_out: bool,
    errors_reported: bool,
) -> String {
    let mut s = format!("$ {command}\n(in {})\n", display_path(cwd));
    if timed_out {
        s.push_str(&format!(
            "The command was stopped after {secs:.0} s (the time limit). Its output is lost; \
             run shorter steps or ask the user to raise the limit in Settings → Permissions.\n"
        ));
        return s;
    }
    match code {
        Some(c) => s.push_str(&format!("Exit code {c} after {secs:.1} s\n")),
        None => s.push_str(&format!("Ended by a signal after {secs:.1} s\n")),
    }
    if errors_reported {
        s.push_str(
            "PowerShell reported errors (see stderr), so this counts as failed: some steps may \
             not have run. Check the result before going on.\n",
        );
    }
    let out = strip_ansi(&String::from_utf8_lossy(stdout));
    let err = strip_ansi(&String::from_utf8_lossy(stderr));
    if !out.trim().is_empty() {
        s.push_str(&format!(
            "\n<stdout>\n{}\n</stdout>\n",
            clip(out.trim_end())
        ));
    }
    if !err.trim().is_empty() {
        s.push_str(&format!(
            "\n<stderr>\n{}\n</stderr>\n",
            clip(err.trim_end())
        ));
    }
    if out.trim().is_empty() && err.trim().is_empty() {
        s.push_str("(no output)\n");
    }
    s
}

/// The tool as models see it.
/// Names of Oxide's own tools a model may mistake for commands (Phase 46b).
const TOOL_NAMES: &[&str] = &[
    oxide_core::workspace::OPEN_PREVIEW,
    oxide_core::workspace::LIST_DIR,
    oxide_core::workspace::READ_FILE,
    oxide_core::workspace::WRITE_FILE,
    oxide_core::workspace::EDIT_FILE,
    oxide_core::workspace::SEARCH_FILES,
    oxide_core::workspace::MOVE_FILE,
    oxide_core::workspace::COPY_FILE,
    oxide_core::workspace::DELETE_FILE,
    oxide_core::workspace::TASK_LIST,
    oxide_core::RUN_PYTHON,
    crate::games::chat::GAME_PREVIEW,
    oxide_core::SCENE_EDIT,
    "web_search",
    "web_fetch",
    "load_skill",
];

/// The tool a command names as its first word (`open_preview index.html`, `chrome__play …`),
/// if it is one of Oxide's tools or a connector's (`server__tool`) rather than a program.
pub fn tool_named_in(command: &str) -> Option<String> {
    let first = command
        .trim_start()
        .trim_start_matches(['&', '.'])
        .split_whitespace()
        .next()?
        .trim_matches(['\'', '"']);
    let connector = first.split_once("__").is_some_and(|(a, b)| {
        !a.is_empty()
            && !b.is_empty()
            && first
                .chars()
                .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '_')
    });
    (TOOL_NAMES.contains(&first) || connector).then(|| first.to_owned())
}

/// A failed shell command whose first word is one of the model's tools gets told to call the
/// tool directly (Phase 46b: `open_preview index.html` was run in PowerShell).
pub(crate) fn with_tool_name_hint(
    entry: Option<&ToolEntry>,
    input: &Value,
    mut out: super::ToolOutput,
) -> super::ToolOutput {
    if !out.is_error || entry.map(|e| &e.kind) != Some(&ToolKind::Builtin(Builtin::RunCommand)) {
        return out;
    }
    if let Some(name) = input
        .get("command")
        .and_then(Value::as_str)
        .and_then(tool_named_in)
    {
        out.content.push(oxide_core::ContentBlock::text(format!(
            "{name} is one of your tools, not a program: call the {name} tool directly instead \
             of running it with {RUN_COMMAND}."
        )));
    }
    out
}

pub fn shell_entry(shell: &Shell) -> ToolEntry {
    ToolEntry {
        api_name: RUN_COMMAND.into(),
        kind: ToolKind::Builtin(Builtin::RunCommand),
        title: Some("Run command".into()),
        description: format!(
            "Run a command in {} on the user's computer, in a shared folder (`cwd`, default: \
             the first shared folder). Returns the exit code and output. Commands can't read \
             input and are stopped after a time limit. The user approves commands unless \
             they're on their allowlist. To find, list or read files, use {LIST_DIR}, \
             {SEARCH_FILES} and {READ_FILE} instead: they need no approval. They also count \
             lines (the first line of {READ_FILE}; a name search lists line counts), show the \
             end of a file ({READ_FILE} tail), search with regular expressions ({SEARCH_FILES} \
             regex), show file sizes and dates, read glTF models (.glb, .gltf) and zoom into \
             images ({READ_FILE} region and scale); {COPY_FILE} copies files and folders.",
            shell.label
        ),
        schema: json!({"type": "object", "properties": {
            "command": {"type": "string", "description": format!("The command, in {} syntax.", shell.label)},
            "cwd": {"type": "string", "description": "Working folder inside a shared folder."}
        }, "required": ["command"]}),
        read_only: false,
        destructive: true,
    }
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use oxide_core::ChatFolder;

    fn sandbox(dir: &Path) -> Sandbox {
        Sandbox::from_folders(
            &[ChatFolder {
                path: dir.to_string_lossy().into_owned(),
                name: "work".into(),
                added_at: 0,
                from_project: false,
            }],
            false,
        )
    }

    #[tokio::test]
    async fn commands_run_in_the_folder_and_report_output() {
        let tmp = tempfile::tempdir().expect("tmp");
        std::fs::create_dir(tmp.path().join("sub")).expect("mkdir");
        let sb = sandbox(tmp.path());
        let sh = Shell::detect();
        let r = run_command(
            &sb,
            &sh,
            &json!({"command": "pwd; echo hi; echo oops >&2"}),
            Duration::from_secs(10),
        )
        .await
        .expect("runs");
        let (r, bad) = r;
        assert!(r.contains("Exit code 0"), "{r}");
        assert!(
            r.contains("<stdout>\n") && r.contains("hi\n</stdout>"),
            "{r}"
        );
        assert!(r.contains("<stderr>\noops\n</stderr>"), "{r}");
        assert!(!bad);
        let r = run_command(
            &sb,
            &sh,
            &json!({"command": "exit 3", "cwd": "sub"}),
            Duration::from_secs(10),
        )
        .await
        .expect("runs");
        assert!(
            r.0.contains("Exit code 3") && r.0.contains("sub"),
            "{}",
            r.0
        );
        assert!(r.1);
    }

    #[tokio::test]
    async fn time_limit_and_folder_checks() {
        let tmp = tempfile::tempdir().expect("tmp");
        let sb = sandbox(tmp.path());
        let sh = Shell::detect();
        let started = std::time::Instant::now();
        let r = run_command(
            &sb,
            &sh,
            &json!({"command": "sleep 20"}),
            Duration::from_millis(300),
        )
        .await
        .expect("runs");
        assert!(r.0.contains("time limit"), "{}", r.0);
        assert!(started.elapsed() < Duration::from_secs(5));
        assert!(r.1);
        let e = run_command(
            &sb,
            &sh,
            &json!({"command": "ls", "cwd": "/"}),
            Duration::from_secs(5),
        )
        .await
        .expect_err("outside");
        assert!(e.contains("outside"), "{e}");
        assert!(
            run_command(
                &Sandbox::default(),
                &sh,
                &json!({"command": "ls"}),
                Duration::from_secs(5)
            )
            .await
            .is_err()
        );
        assert!(command_of(&json!({"command": "  "})).is_err());
    }

    #[test]
    fn long_output_keeps_both_ends() {
        let text = format!("{}{}", "a".repeat(MAX_OUTPUT_CHARS), "b".repeat(100));
        let c = clip(&text);
        assert!(c.starts_with('a') && c.ends_with('b') && c.contains("cut"));
    }
}

#[cfg(test)]
mod error_tests {
    use super::*;

    #[test]
    fn powershell_error_records_count_as_failures() {
        let stderr = b"move : Cannot find path 'C:\\x' because it does not exist.\r\n\
            + CategoryInfo          : ObjectNotFound: (C:\\x:String) [Move-Item]\r\n\
            + FullyQualifiedErrorId : PathNotFound,Microsoft.PowerShell.Commands.MoveItemCommand";
        assert!(powershell_reported_errors(stderr));
        assert!(!powershell_reported_errors(
            b"warning: something native said"
        ));
        // PowerShell 7's concise view (found on GitHub's Windows runner, 2026-11-22).
        assert!(powershell_reported_errors(
            b"Move-Item: Cannot find path 'C:\\x\\nope.txt' because it does not exist.\r\n"
        ));
        assert!(powershell_reported_errors(
            b"Get-Content:\r\nLine |\r\n   1 |  Get-Content nope\r\n     | Cannot find path.\r\n"
        ));
        // As GitHub's runner prints it: in red (found on CI for v1.0.2, 2026-11-22).
        assert!(powershell_reported_errors(
            b"\x1b[31;1mMove-Item: \x1b[31;1mCannot find path 'C:\\x\\nope.txt' because it does not exist.\x1b[0m\r\n"
        ));
        assert_eq!(
            strip_ansi("\u{1b}[31;1mred\u{1b}[0m \u{1b}]0;title\u{7}plain \u{1b}]8;;x\u{1b}\\link"),
            "red plain link"
        );
        // Native programs' own messages don't count.
        let natives: [&[u8]; 4] = [
            b"npm-cli: warn deprecated",
            b"error: could not compile",
            b"git-lfs: not installed",
            b"x-y: z",
        ];
        for native in natives {
            assert!(
                !powershell_reported_errors(native),
                "{}",
                String::from_utf8_lossy(native)
            );
        }
        let text = format_result(
            "move a b",
            Path::new("/tmp"),
            Some(0),
            b"",
            stderr,
            1.0,
            false,
            true,
        );
        assert!(text.contains("Exit code 0"), "{text}");
        assert!(text.contains("counts as failed"), "{text}");
    }
}

#[cfg(all(test, windows))]
mod windows_tests {
    use super::*;
    use oxide_core::ChatFolder;

    #[tokio::test]
    async fn powershell_runs_in_the_folder() {
        let tmp = tempfile::tempdir().expect("tmp");
        let sb = Sandbox::from_folders(
            &[ChatFolder {
                path: tmp.path().to_string_lossy().into_owned(),
                name: "work".into(),
                added_at: 0,
                from_project: false,
            }],
            false,
        );
        let sh = Shell::detect();
        assert!(sh.label.contains("PowerShell"), "{}", sh.label);
        let (out, failed) = run_command(
            &sb,
            &sh,
            &json!({"command": "Write-Output 'hej æøå'; (Get-Location).Path"}),
            Duration::from_secs(60),
        )
        .await
        .expect("runs");
        assert!(!failed, "{out}");
        assert!(out.contains("hej æøå"), "{out}");
        let (out, failed) = run_command(
            &sb,
            &sh,
            &json!({"command": "exit 4"}),
            Duration::from_secs(60),
        )
        .await
        .expect("runs");
        assert!(failed && out.contains("Exit code 4"), "{out}");
        // A cmdlet fails, then a later line works: PowerShell says 0, Oxide says failed.
        let (out, failed) = run_command(
            &sb,
            &sh,
            &json!({"command": "Move-Item nope.txt elsewhere.txt\nWrite-Output done"}),
            Duration::from_secs(60),
        )
        .await
        .expect("runs");
        assert!(
            failed && out.contains("Exit code 0") && out.contains("counts as failed"),
            "{out}"
        );
        // Silenced errors don't count.
        let (out, failed) = run_command(
            &sb,
            &sh,
            &json!({
                "command": "Move-Item nope.txt elsewhere.txt -ErrorAction SilentlyContinue\nWrite-Output done"
            }),
            Duration::from_secs(60),
        )
        .await
        .expect("runs");
        assert!(!failed, "{out}");
    }

    /// Phase 34: a native program's stderr, redirected, isn't a failure in either
    /// PowerShell (Windows PowerShell 5.1 turns it into `NativeCommandError` records); its
    /// own exit code is what counts.
    #[tokio::test]
    async fn native_stderr_is_not_a_failure_but_its_exit_code_is() {
        let tmp = tempfile::tempdir().expect("tmp");
        let sb = Sandbox::from_folders(
            &[ChatFolder {
                path: tmp.path().to_string_lossy().into_owned(),
                name: "work".into(),
                added_at: 0,
                from_project: false,
            }],
            false,
        );
        let sh = Shell::detect();
        let (out, failed) = run_command(
            &sb,
            &sh,
            &json!({"command": "cmd /c \"echo progress 1>&2\" 2>&1 | Select-Object -Last 3"}),
            Duration::from_secs(60),
        )
        .await
        .expect("runs");
        assert!(!failed, "{out}");
        assert!(
            out.contains("Exit code 0") && out.contains("progress"),
            "{out}"
        );
        assert!(!out.contains("NativeCommandError"), "{out}");
        assert!(!out.contains(STATUS_MARK), "{out}");
        let (out, failed) = run_command(
            &sb,
            &sh,
            &json!({"command": "cmd /c \"echo broken 1>&2 & exit 3\" 2>&1"}),
            Duration::from_secs(60),
        )
        .await
        .expect("runs");
        assert!(failed && out.contains("Exit code 3"), "{out}");
        // A native success after a failed cmdlet still counts as failed.
        let (out, failed) = run_command(
            &sb,
            &sh,
            &json!({"command": "Get-Item nope.txt\ncmd /c echo fine"}),
            Duration::from_secs(60),
        )
        .await
        .expect("runs");
        assert!(failed && out.contains("fine"), "{out}");
    }
}

/// The PowerShell outcome rules (Phase 34), with Windows PowerShell 5.1's real output.
#[cfg(test)]
mod outcome_tests {
    use super::*;

    /// `docker compose up -d 2>&1 | Select-Object -Last 3` in Windows PowerShell 5.1.
    const DOCKER_51: &str = "docker : ========================================================================\r\n\
At line:1 char:181\r\n\
+ ... {.State}} {{.Status}} {{.Ports}}\"; docker logs j6website 2>&1 | Selec ...\r\n\
+                                        ~~~~~~~~~~~~~~~~~~~~~~~~~~\r\n\
    + CategoryInfo          : NotSpecified: (===============...===============:String) [], RemoteException\r\n\
    + FullyQualifiedErrorId : NativeCommandError\r\n\
 \r\n\
Ensuring Joomla database is present\r\n\
MySQL Database Created\r\n\
[INFO] Copying Joomla into /var/www/html.\r\n";

    const MOVE_ITEM_51: &str = "Move-Item : Cannot find path 'C:\\w\\nope.txt' because it does not exist.\r\n\
At line:1 char:1\r\n\
+ Move-Item nope.txt elsewhere.txt\r\n\
+ ~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~\r\n\
    + CategoryInfo          : ObjectNotFound: (C:\\w\\nope.txt:String) [Move-Item], ItemNotFoundException\r\n\
    + FullyQualifiedErrorId : PathNotFound,Microsoft.PowerShell.Commands.MoveItemCommand\r\n";

    fn status(ok: bool, native: Option<i32>) -> Option<PsStatus> {
        Some(PsStatus { ok, native })
    }

    fn text(b: &[u8]) -> String {
        String::from_utf8_lossy(b).into_owned()
    }

    #[test]
    fn the_status_line_is_read_and_removed() {
        let mut out = b"hello\r\n<<oxide-status ok=False native=0>>\r\n".to_vec();
        assert_eq!(take_status(&mut out), status(false, Some(0)));
        assert_eq!(text(&out), "hello");
        // No native program ran: `$LASTEXITCODE` is empty.
        let mut out = b"<<oxide-status ok=True native=>>\n".to_vec();
        assert_eq!(take_status(&mut out), status(true, None));
        assert!(out.is_empty());
        // `exit 4` never prints it.
        let mut out = b"partial output".to_vec();
        assert_eq!(take_status(&mut out), None);
        assert_eq!(text(&out), "partial output");
        // The script runs the command, then the status line on a line of its own.
        let script = powershell_script("docker ps # list");
        assert!(
            script.contains("docker ps # list\n$__oxideOk = $?;"),
            "{script}"
        );
        assert!(script.contains(STATUS_MARK), "{script}");
    }

    #[test]
    fn native_stderr_from_a_successful_program_is_cleaned_up() {
        let o = powershell_outcome(Some(0), status(false, Some(0)), b"", DOCKER_51.as_bytes());
        assert!(!o.failed && !o.errors);
        assert_eq!(o.code, Some(0));
        let err = text(&o.stderr);
        assert!(err.starts_with("========"), "{err}");
        assert!(err.contains("Ensuring Joomla database is present"), "{err}");
        assert!(
            !err.contains("CategoryInfo") && !err.contains("At line:"),
            "{err}"
        );
        // The same records after a later statement that worked.
        let o = powershell_outcome(Some(0), status(true, Some(0)), b"", DOCKER_51.as_bytes());
        assert!(!o.failed);
    }

    #[test]
    fn a_failing_program_keeps_its_exit_code() {
        let o = powershell_outcome(Some(0), status(false, Some(125)), b"", DOCKER_51.as_bytes());
        assert!(o.failed);
        assert_eq!(o.code, Some(125));
        let o = powershell_outcome(Some(0), status(false, Some(3)), b"", b"");
        assert!(o.failed);
        assert_eq!(o.code, Some(3));
    }

    #[test]
    fn cmdlet_errors_still_count() {
        // The last statement failed.
        let o = powershell_outcome(Some(0), status(false, None), b"", MOVE_ITEM_51.as_bytes());
        assert!(o.failed);
        assert_eq!(o.code, Some(1));
        assert!(text(&o.stderr).contains("CategoryInfo"));
        // A later statement worked: still failed, as before Phase 34.
        let o = powershell_outcome(Some(0), status(true, None), b"", MOVE_ITEM_51.as_bytes());
        assert!(o.failed && o.errors);
        assert_eq!(o.code, Some(0));
        // Native records next to a cmdlet's: not only native, so failed.
        let both = format!("{DOCKER_51}{MOVE_ITEM_51}");
        let o = powershell_outcome(Some(0), status(false, Some(0)), b"", both.as_bytes());
        assert!(o.failed);
    }

    #[test]
    fn without_a_status_line_powershell_decides_as_before() {
        let o = powershell_outcome(Some(4), None, b"", b"");
        assert!(o.failed);
        assert_eq!(o.code, Some(4));
        let o = powershell_outcome(Some(0), None, b"", MOVE_ITEM_51.as_bytes());
        assert!(o.failed && o.errors);
        let o = powershell_outcome(Some(0), None, b"ok", b"");
        assert!(!o.failed);
    }

    #[test]
    fn remote_exception_lines_are_dropped_from_stdout() {
        let out = drop_remote_exception_lines(
            b"9828\r\nSystem.Management.Automation.RemoteException\r\nChecking system requirements...OK",
        );
        assert_eq!(text(&out), "9828\nChecking system requirements...OK");
        assert_eq!(drop_remote_exception_lines(b"plain"), b"plain".to_vec());
    }
}

/// Phase 46b: a model that runs one of its tools as a command is told to call it.
#[cfg(test)]
mod tool_name_tests {
    use super::*;

    #[test]
    fn tool_names_as_commands() {
        assert_eq!(
            tool_named_in("open_preview index.html").as_deref(),
            Some("open_preview")
        );
        assert_eq!(
            tool_named_in("  & chrome__play '{}'").as_deref(),
            Some("chrome__play")
        );
        assert_eq!(
            tool_named_in("blender__look").as_deref(),
            Some("blender__look")
        );
        for cmd in [
            "npm run dev",
            "python -m http.server",
            "dir",
            "__init__",
            "Get__Thing x",
            "",
        ] {
            assert_eq!(tool_named_in(cmd), None, "{cmd}");
        }

        let entry = |b: Builtin| ToolEntry {
            api_name: b.name().into(),
            kind: ToolKind::Builtin(b),
            title: None,
            description: String::new(),
            schema: json!({}),
            read_only: false,
            destructive: false,
        };
        let failed = || {
            super::super::ToolOutput::error(
                "open_preview : The term 'open_preview' is not recognized",
            )
        };
        let hinted = |o: &super::super::ToolOutput| {
            o.content.iter().any(|b| {
                matches!(b, oxide_core::ContentBlock::Text { text, .. }
                    if text.contains("call the open_preview tool directly"))
            })
        };
        let input = json!({"command": "open_preview index.html"});
        let shell = entry(Builtin::RunCommand);
        assert!(hinted(&with_tool_name_hint(Some(&shell), &input, failed())));
        // Not when it worked, or for other tools.
        let ok = super::super::ToolOutput {
            content: vec![oxide_core::ContentBlock::text("ok")],
            is_error: false,
            duration_ms: 0,
        };
        assert!(!hinted(&with_tool_name_hint(Some(&shell), &input, ok)));
        let python = entry(Builtin::RunPython);
        assert!(!hinted(&with_tool_name_hint(
            Some(&python),
            &input,
            failed()
        )));
    }
}
