# Phase 53c (2026-12-25): Translator and llms.txt on the kit, and three small fixes.
#  1. Stops a running dev app. 2. Every check. 3. Commits when green. 4. Starts the app.
. "$PSScriptRoot\_common.ps1"
Get-Process -Name oxide, oxide-mcp-mock -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Get-NetTCPConnection -LocalPort 1420 -State Listen -ErrorAction SilentlyContinue |
  ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }

& "$PSScriptRoot\check.ps1"
$checks = $LASTEXITCODE

$msg = Join-Path $Root 'logs\commit-msg-phase53c.txt'
$paths = @(
  'PROGRESS.md',
  'README.md',
  'crates/oxide-agent/src/apps',
  'crates/oxide-agent/src/tools/html.rs',
  'docs/PHASE53-PLAN.md',
  'scripts/win/phase53c.cmd',
  'scripts/win/phase53c.ps1',
  'src/appframe',
  'src/features/apps',
  'utility-apps/ai-html-table-from-image',
  'utility-apps/ai-meta-tag-generator',
  'utility-apps/ai-svg-creator',
  'utility-apps/llms-txt-generator',
  'utility-apps/multi-purpose-ai-translator'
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
