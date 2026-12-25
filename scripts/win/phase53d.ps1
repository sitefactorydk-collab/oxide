# Phase 53d (2026-12-25): five fixes, and the shared workbench of the two creator apps.
#  1. Stops a running dev app. 2. Removes the two old Workbench.tsx (their code is in
#  utility-apps\_shared\workbench now). 3. Every check. 4. Commits when green. 5. Starts the app.
. "$PSScriptRoot\_common.ps1"
Get-Process -Name oxide, oxide-mcp-mock -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Get-NetTCPConnection -LocalPort 1420 -State Listen -ErrorAction SilentlyContinue |
  ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }

Push-Location $Root
git rm -q -f --ignore-unmatch -- utility-apps/sp-page-builder-addon-creator/Workbench.tsx utility-apps/elementor-widget-creator/Workbench.tsx
Pop-Location

& "$PSScriptRoot\check.ps1"
$checks = $LASTEXITCODE

$msg = Join-Path $Root 'logs\commit-msg-phase53d.txt'
$paths = @(
  'CLAUDE.md',
  'PROGRESS.md',
  'README.md',
  'crates/oxide-agent/src/apps',
  'docs/PHASE53-PLAN.md',
  'docs/PHASE53D-HANDOVER.md',
  'scripts/win/phase53d.cmd',
  'scripts/win/phase53d.ps1',
  'src/appframe',
  'src/features/apps',
  'src/features/builder',
  'src/test',
  'tsconfig.json',
  'utility-apps',
  'vitest.config.ts'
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
