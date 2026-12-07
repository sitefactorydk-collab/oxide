# Phase 31 follow-up from the manual checks (2026-12-07):
#  - the report dialog reads the GitHub accounts again each time it opens (signing out in
#    Settings -> GitHub left "Send as @..." instead of Open on GitHub / Copy details);
#  - Settings -> About no longer scrolls sideways when a report's title is long.
#  1. Every check (check.ps1).  2. Commit by name with logs\commit-msg-phase31b.txt when green.
#  3. Starts the app.
. "$PSScriptRoot\_common.ps1"
Get-Process -Name oxide, oxide-mcp-mock -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Get-NetTCPConnection -LocalPort 1420 -State Listen -ErrorAction SilentlyContinue |
  ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }

& "$PSScriptRoot\check.ps1"
$checks = $LASTEXITCODE

$msg = Join-Path $Root 'logs\commit-msg-phase31b.txt'
$paths = @(
  'PROGRESS.md',
  'src/features/reports/queries.ts', 'src/features/reports/ReportDialog.tsx',
  'src/features/reports/Reports.test.tsx', 'src/features/settings/SettingsDialog.tsx',
  'scripts/win/phase31b.cmd', 'scripts/win/phase31b.ps1'
)
if ($checks -eq 0 -and (Test-Path $msg)) {
  Start-Log 'commit'
  Run 'git add' ("git add -- " + ($paths -join ' '))
  Run 'git commit' "git commit -F `"$msg`""
  Run 'git log' 'git log --oneline -n 3'
  End-Log
  Write-Host 'All green and committed. Starting Oxide (close its window when done).' -ForegroundColor Green
} else {
  Write-Host 'Something failed: see logs\check-summary.log. Not committed. Starting Oxide anyway.' -ForegroundColor Red
}
Start-Process -FilePath (Join-Path $PSScriptRoot 'dev.cmd')
