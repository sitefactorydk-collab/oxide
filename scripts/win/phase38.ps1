# Phase 38 (2026-12-12): Local previews - models open local web pages over http.
# Runs every check (bindings regenerated), commits the phase's files by name with
# logs\commit-msg-phase38.txt when green, then starts the app.
. "$PSScriptRoot\_common.ps1"
Get-Process -Name oxide, oxide-mcp-mock -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Get-NetTCPConnection -LocalPort 1420 -State Listen -ErrorAction SilentlyContinue |
  ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }

& "$PSScriptRoot\check.ps1"
$checks = $LASTEXITCODE

$msg = Join-Path $Root 'logs\commit-msg-phase38.txt'
$paths = @(
  'PLAN.md', 'PROGRESS.md', 'Cargo.lock',
  'crates/oxide-core/src/tools.rs', 'crates/oxide-core/src/workspace.rs',
  'crates/oxide-store/src/tool_log.rs',
  'crates/oxide-agent/Cargo.toml', 'crates/oxide-agent/src/preview.rs',
  'crates/oxide-agent/src/preview_tests.rs', 'crates/oxide-agent/src/lib.rs',
  'crates/oxide-agent/src/chat.rs', 'crates/oxide-agent/src/context.rs',
  'crates/oxide-agent/src/permissions.rs', 'crates/oxide-agent/src/tools/mod.rs',
  'crates/oxide-agent/src/tools/files.rs',
  'src-tauri/src/state.rs',
  'src/bindings/index.ts', 'src/features/tools', 'src/features/workspace/SessionPanel.tsx',
  'src/i18n/da.ts', 'src/i18n/en.ts',
  'scripts/win/phase38.cmd', 'scripts/win/phase38.ps1'
)
if ($checks -eq 0 -and (Test-Path $msg)) {
  Start-Log 'commit'
  Run 'git add' ("git add -A -- " + ($paths -join ' '))
  Run 'git commit' "git commit -F `"$msg`""
  Run 'git log' 'git log --oneline -n 3'
  Run 'git status' 'git status --short'
  End-Log
  Write-Host 'All green and committed. Starting Oxide (close its window when done).' -ForegroundColor Green
} else {
  Write-Host 'Something failed: see logs\check-summary.log. Not committed. Starting Oxide anyway.' -ForegroundColor Red
}
Start-Process -FilePath (Join-Path $PSScriptRoot 'dev.cmd')
