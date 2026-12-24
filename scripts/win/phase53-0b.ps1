# Phase 53.0b (2026-12-25): Undo's "Keep my edits" takes back only the AI's lines, and the creators
# show the model that is chosen in the app's settings.
#  1. Stops a running dev app. 2. Every check. 3. Commits when green. 4. Starts the app.
. "$PSScriptRoot\_common.ps1"
Get-Process -Name oxide, oxide-mcp-mock -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Get-NetTCPConnection -LocalPort 1420 -State Listen -ErrorAction SilentlyContinue |
  ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }

& "$PSScriptRoot\check.ps1"
$checks = $LASTEXITCODE

$msg = Join-Path $Root 'logs\commit-msg-phase53-0b.txt'
$paths = @(
  'PROGRESS.md',
  'src/features/apps/CreatorApps.test.tsx',
  'utility-apps/elementor-widget-creator/Workbench.tsx',
  'utility-apps/sp-page-builder-addon-creator/Workbench.tsx',
  'scripts/win/phase53-0b.cmd',
  'scripts/win/phase53-0b.ps1'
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
