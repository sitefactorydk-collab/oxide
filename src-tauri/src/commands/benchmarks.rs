//! Benchmarks (Phase 37): start and stop runs, their scores, the leaderboard, harness
//! findings, importing the command-line kit's results and exporting the leaderboard.

use oxide_core::benchmark::{
    BenchmarkImport, BenchmarkLive, BenchmarkRun, FindingGroup, LeaderboardRow, StartBenchmark,
    leaderboard_csv, leaderboard_markdown,
};
use tauri::{AppHandle, State};
use tauri_plugin_dialog::DialogExt as _;

use crate::error::{CmdResult, CommandError};
use crate::state::AppState;

/// Starts a run with `input`'s model: Oxide resets the workspace, starts the run's chat and
/// follows it; `benchmarkChanged` reports how it goes. Refused while a run is going.
#[tauri::command]
#[specta::specta]
pub async fn benchmark_start(
    state: State<'_, AppState>,
    input: StartBenchmark,
) -> CmdResult<BenchmarkRun> {
    Ok(state.benchmarks.start(input).await?)
}

/// Stops the run going now (it isn't scored). Returns whether one was going.
#[tauri::command]
#[specta::specta]
pub fn benchmark_stop(state: State<'_, AppState>) -> bool {
    state.benchmarks.stop()
}

/// The run going now, if any.
#[tauri::command]
#[specta::specta]
pub fn benchmark_current(state: State<'_, AppState>) -> Option<BenchmarkLive> {
    state.benchmarks.current()
}

/// Every run, newest first.
#[tauri::command]
#[specta::specta]
pub async fn benchmark_runs(state: State<'_, AppState>) -> CmdResult<Vec<BenchmarkRun>> {
    Ok(state.benchmarks.runs().await?)
}

#[tauri::command]
#[specta::specta]
pub async fn benchmark_run(state: State<'_, AppState>, id: String) -> CmdResult<BenchmarkRun> {
    Ok(state.benchmarks.run(&id).await?)
}

/// Deletes a run and its chat.
#[tauri::command]
#[specta::specta]
pub async fn benchmark_delete_run(state: State<'_, AppState>, id: String) -> CmdResult<()> {
    Ok(state.benchmarks.delete(&id).await?)
}

#[tauri::command]
#[specta::specta]
pub async fn benchmark_leaderboard(state: State<'_, AppState>) -> CmdResult<Vec<LeaderboardRow>> {
    Ok(state.benchmarks.leaderboard().await?)
}

/// Possible harness problems across all scored runs.
#[tauri::command]
#[specta::specta]
pub async fn benchmark_findings(state: State<'_, AppState>) -> CmdResult<Vec<FindingGroup>> {
    Ok(state.benchmarks.findings().await?)
}

/// Imports the command-line kit's scored runs: the user picks its `results` folder (or the
/// `benchmark` folder) in the system's folder picker. `None` when the picker was closed.
#[tauri::command]
#[specta::specta]
pub async fn benchmark_import(
    app: AppHandle,
    state: State<'_, AppState>,
) -> CmdResult<Option<BenchmarkImport>> {
    let (tx, rx) = tokio::sync::oneshot::channel();
    app.dialog()
        .file()
        .set_title("Import benchmark results (the kit's results folder)")
        .pick_folder(move |p| {
            let _ = tx.send(p);
        });
    let picked = rx
        .await
        .map_err(|_| CommandError::Internal("the picker closed unexpectedly".into()))?;
    let Some(dir) = picked.and_then(|p| p.into_path().ok()) else {
        return Ok(None);
    };
    Ok(Some(state.benchmarks.import(dir).await?))
}

/// Saves the leaderboard as Markdown where the user picks, and as CSV beside it (same name,
/// `.csv`). Returns the Markdown file's path, or `None` when the dialog was closed.
#[tauri::command]
#[specta::specta]
pub async fn benchmark_export(
    app: AppHandle,
    state: State<'_, AppState>,
) -> CmdResult<Option<String>> {
    let scores = state.benchmarks.scores().await?;
    let rows = oxide_core::benchmark::leaderboard(&scores);
    let built = oxide_agent::benchmark::score::fmt_ms(oxide_store::now_ms());
    let markdown = leaderboard_markdown(&rows, scores.len(), &format!("{built} UTC"));
    let csv = leaderboard_csv(&rows);
    let (tx, rx) = tokio::sync::oneshot::channel();
    app.dialog()
        .file()
        .set_title("Export the leaderboard")
        .set_file_name("LEADERBOARD.md")
        .add_filter("Markdown", &["md"])
        .save_file(move |path| {
            let _ = tx.send(path);
        });
    let picked = rx
        .await
        .map_err(|_| CommandError::Internal("the save dialog closed unexpectedly".into()))?;
    let Some(path) = picked.and_then(|p| p.into_path().ok()) else {
        return Ok(None);
    };
    let write = |p: std::path::PathBuf, text: String| async move {
        tokio::fs::write(&p, text).await.map_err(|e| {
            tracing::warn!("couldn't write the leaderboard: {e}");
            CommandError::Invalid(format!("The file couldn't be saved: {e}"))
        })
    };
    write(path.clone(), markdown).await?;
    write(path.with_extension("csv"), csv).await?;
    Ok(Some(path.to_string_lossy().into_owned()))
}
