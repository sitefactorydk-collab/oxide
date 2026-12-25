# Phase 53e (2026-12-25): the Plugin Creator on the shared workbench; the app builder learns the kit.
#  1. Stops a running dev app. 2. Removes the old Plugin Creator's tests (they are in
#  PluginCreator.test.tsx now). 3. Every check. 4. Commits when green. 5. Starts the app.
. "$PSScriptRoot\_common.ps1"
Get-Process -Name oxide, oxide-mcp-mock -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Get-NetTCPConnection -LocalPort 1420 -State Listen -ErrorAction SilentlyContinue |
  ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }

Push-Location $Root
git rm -q -f --ignore-unmatch -- src/features/apps/BuiltinApps.test.tsx
Pop-Location

& "$PSScriptRoot\check.ps1"
$checks = $LASTEXITCODE

$msg = Join-Path $Root 'logs\commit-msg-phase53e.txt'
$paths = @(
  'CLAUDE.md',
  'PROGRESS.md',
  'README.md',
  'crates/oxide-agent/src/apps',
  'docs/PHASE53-PLAN.md',
  'docs/PHASE53E-HANDOVER.md',
  'docs/ui-parity/apps',
  'package.json',
  'scripts/ui-dts.d.mts',
  'scripts/ui-dts.mjs',
  'scripts/win/phase53e.cmd',
  'scripts/win/phase53e.ps1',
  'src/appframe',
  'src/features/apps',
  'src/features/builder',
  'src/test',
  'tsconfig.json',
  'utility-apps'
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
