# Phase 50b (2026-12-22): Oxide starts again on Windows (the main window gets the same browser
# switches as the others, also from tauri.windows.conf.json).
#  1. Formatting, clippy and the app crate's tests.
#  2. Commits with logs\commit-msg-phase50b.txt when green.
#  3. Starts the app.
. "$PSScriptRoot\_common.ps1"
Get-Process -Name oxide, oxide-mcp-mock -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Get-NetTCPConnection -LocalPort 1420 -State Listen -ErrorAction SilentlyContinue |
  ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }

Start-Log 'phase50b'
Run 'cargo fmt' 'cargo fmt --all --check'
Run 'clippy (app)' 'cargo clippy -p oxide --all-targets -- -D warnings'
Run 'tests (app)' 'cargo test -p oxide --lib'
if ($script:Failures -eq 0) {
  Run 'git add' 'git add -- CLAUDE.md PROGRESS.md src-tauri/src/webview.rs src-tauri/tauri.windows.conf.json scripts/win/phase50b.cmd scripts/win/phase50b.ps1'
  Run 'git commit' 'git commit -F logs\commit-msg-phase50b.txt'
}
End-Log
if ($script:Failures -eq 0) {
  Write-Host 'All green and committed. Starting Oxide.' -ForegroundColor Green
} else {
  Write-Host 'Something failed: see logs\phase50b-summary.log. Starting Oxide anyway.' -ForegroundColor Red
}
Start-Process -FilePath (Join-Path $PSScriptRoot 'dev.cmd')
