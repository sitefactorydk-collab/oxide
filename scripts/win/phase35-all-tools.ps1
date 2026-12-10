# Phase 35 follow-up: All tools (2026-12-10). A gear in the Tool Checks header sets "all tools"
# (`*`) for the chat and the project. Stops a running dev app, runs every check (bindings
# regenerated), commits the files by name with logs\commit-msg-phase35-all-tools.txt when green,
# then starts the app.
. "$PSScriptRoot\_common.ps1"
Get-Process -Name oxide, oxide-mcp-mock -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Get-NetTCPConnection -LocalPort 1420 -State Listen -ErrorAction SilentlyContinue |
  ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }

& "$PSScriptRoot\check.ps1"
$checks = $LASTEXITCODE

$msg = Join-Path $Root 'logs\commit-msg-phase35-all-tools.txt'
$paths = @(
  'PROGRESS.md',
  'PLAN.md',
  'crates/oxide-core/src/lib.rs',
  'crates/oxide-core/src/grants.rs',
  'crates/oxide-store/src/grants.rs',
  'crates/oxide-agent/src/grants.rs',
  'crates/oxide-agent/src/permissions.rs',
  'src/bindings/index.ts',
  'src/features/workspace/ToolChecks.tsx',
  'src/features/workspace/ToolChecks.test.tsx',
  'src/features/workspace/toolCheckText.ts',
  'src/test/fakeBackend.ts',
  'scripts/win/phase35-all-tools.cmd',
  'scripts/win/phase35-all-tools.ps1'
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
