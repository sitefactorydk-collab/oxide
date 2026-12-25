# Phase 53a (2026-12-25): the utility apps' UI kit, and Meta Tags as the first app on it.
#  1. Stops a running dev app. 2. Every check. 3. Commits when green. 4. Starts the app.
. "$PSScriptRoot\_common.ps1"
Get-Process -Name oxide, oxide-mcp-mock -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Get-NetTCPConnection -LocalPort 1420 -State Listen -ErrorAction SilentlyContinue |
  ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }

& "$PSScriptRoot\check.ps1"
$checks = $LASTEXITCODE

$msg = Join-Path $Root 'logs\commit-msg-phase53a.txt'
$paths = @(
  'PROGRESS.md',
  'README.md',
  'app-frame.html',
  'crates/oxide-agent/src/apps',
  'docs/PHASE53-PLAN.md',
  'scripts/sdk-dts.mjs',
  'scripts/win/phase53a.cmd',
  'scripts/win/phase53a.ps1',
  'src/appframe',
  'src/features/apps',
  'src/test/mountApp.tsx',
  'utility-apps/README.md',
  'utility-apps/ai-meta-tag-generator',
  'utility-apps/tsconfig.json'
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
