# Phase 34: Agent robustness from the Joomla test (2026-12-08).
#  - Notes outrank the plan (NOTE_PREFIX and the system prompt).
#  - PowerShell: real exit codes (status line with $? and $LASTEXITCODE; native stderr records
#    from a successful program are no longer a failure).
#  - One nudge when a reply ends with unfinished task-list steps.
#  - dev.log: "model request ended" per step.
#  1. Stops a running dev app. 2. Every check (check.ps1; the Windows shell tests run the new
#  PowerShell rules for real). 3. Commits the changed files by name with
#  logs\commit-msg-phase34.txt when green. 4. Starts the app.
. "$PSScriptRoot\_common.ps1"
Get-Process -Name oxide, oxide-mcp-mock -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Get-NetTCPConnection -LocalPort 1420 -State Listen -ErrorAction SilentlyContinue |
  ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }

& "$PSScriptRoot\check.ps1"
$checks = $LASTEXITCODE

$msg = Join-Path $Root 'logs\commit-msg-phase34.txt'
$paths = @(
  'PROGRESS.md', 'PLAN.md',
  'crates/oxide-core/src/message.rs',
  'crates/oxide-agent/src/context.rs', 'crates/oxide-agent/src/chat.rs',
  'crates/oxide-agent/src/tools/shell.rs',
  'crates/oxide-llm/src/openai.rs',
  'scripts/win/phase34.cmd', 'scripts/win/phase34.ps1'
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
