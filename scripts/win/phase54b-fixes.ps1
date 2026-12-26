# Phase 54b, part 1: fixes from the comparison with Qwen (2026-12-26).
#  1. Stops a running dev app. 2. Every check. 3. Commits when green. 4. Starts the app.
. "$PSScriptRoot\_common.ps1"
Get-Process -Name oxide, oxide-mcp-mock -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Get-NetTCPConnection -LocalPort 1420 -State Listen -ErrorAction SilentlyContinue |
  ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }

& "$PSScriptRoot\check.ps1"
$checks = $LASTEXITCODE

$msg = Join-Path $Root 'logs\commit-msg-phase54b-fixes.txt'
$paths = @(
  'PROGRESS.md',
  'docs/PHASE54-PLAN.md',
  'crates/oxide-agent/src/context.rs',
  'scripts/win/phase54b-fixes.cmd',
  'scripts/win/phase54b-fixes.ps1',
  'src/features/chat/useChatEvents.ts',
  'src/features/tools',
  'src/features/workspace/Workspace.test.tsx',
  'src/i18n'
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
