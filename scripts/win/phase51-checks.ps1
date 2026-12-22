# Phase 51 follow-up (2026-12-22): the chat's own pages open and play in Chrome without a
# safety check; claim checks are off unless a claim reviewer is chosen.
#  1. Stops a running dev app.
#  2. Every check (check.ps1).
#  3. Commits the files by name with logs\commit-msg-phase51-checks.txt when green.
#  4. Starts the app.
. "$PSScriptRoot\_common.ps1"
Get-Process -Name oxide, oxide-mcp-mock -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Get-NetTCPConnection -LocalPort 1420 -State Listen -ErrorAction SilentlyContinue |
  ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }

& "$PSScriptRoot\check.ps1"
$checks = $LASTEXITCODE

$msg = Join-Path $Root 'logs\commit-msg-phase51-checks.txt'
$paths = @(
  'PLAN.md',
  'PROGRESS.md',
  'README.md',
  'crates/oxide-agent/src/chat.rs',
  'crates/oxide-agent/src/claims.rs',
  'crates/oxide-agent/src/grants.rs',
  'crates/oxide-agent/src/permissions.rs',
  'crates/oxide-agent/src/preview.rs',
  'scripts/win/phase51-checks.cmd',
  'scripts/win/phase51-checks.ps1'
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
