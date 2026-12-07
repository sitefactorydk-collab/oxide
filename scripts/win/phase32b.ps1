# Phase 32b: Settings pages as rows (2026-12-07).
#  - src/features/settings/ui.tsx: SettingsPage, SettingsGroup, SettingRow, SettingBlock,
#    DangerZone and the controls (Switch, Select, Segmented, RadioRows, Toggle, NumberSetting,
#    TextSetting); every part of the 13 pages converted to them.
#  - Theme as three icon buttons, chat font and tool steps as selects; General and Appearance
#    as rows; Delete all data and Reset Python in a Danger zone at the bottom of their pages.
#  - src/components/NumberSetting.tsx moved into ui.tsx (the old file is removed here: the
#    agent can't delete files in the linked folder).
#  1. Stops a running dev app. 2. Every check (check.ps1). 3. Commits the changed files by name
#  with logs\commit-msg-phase32b.txt when green. 4. Starts the app.
. "$PSScriptRoot\_common.ps1"
Get-Process -Name oxide, oxide-mcp-mock -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Get-NetTCPConnection -LocalPort 1420 -State Listen -ErrorAction SilentlyContinue |
  ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }

$old = Join-Path $Root 'src\components\NumberSetting.tsx'
if (Test-Path $old) { Remove-Item $old -Force }

& "$PSScriptRoot\check.ps1"
$checks = $LASTEXITCODE

$msg = Join-Path $Root 'logs\commit-msg-phase32b.txt'
$paths = @(
  'PROGRESS.md', 'PLAN.md', 'src',
  'scripts/win/phase32b.cmd', 'scripts/win/phase32b.ps1',
  'scripts/win/settings-shots.cmd', 'scripts/win/settings-shots.ps1'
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
