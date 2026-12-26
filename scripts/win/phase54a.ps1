# Phase 54a (2026-12-26): the project page, closer to Claude desktop.
#  1. Stops a running dev app. 2. Every check. 3. Commits when green. 4. Starts the app.
. "$PSScriptRoot\_common.ps1"
Get-Process -Name oxide, oxide-mcp-mock -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Get-NetTCPConnection -LocalPort 1420 -State Listen -ErrorAction SilentlyContinue |
  ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }

& "$PSScriptRoot\check.ps1"
$checks = $LASTEXITCODE

$msg = Join-Path $Root 'logs\commit-msg-phase54a.txt'
$paths = @(
  'PROGRESS.md',
  'README.md',
  'docs/PHASE54-PLAN.md',
  'scripts/win/phase54a.cmd',
  'scripts/win/phase54a.ps1',
  'src/components/ui/Toaster.tsx',
  'src/features/composer',
  'src/features/memory/MemorySection.tsx',
  'src/features/permissions/PermissionModeMenu.tsx',
  'src/features/projects',
  'src/features/scheduled',
  'src/features/sidebar',
  'src/features/workspace',
  'src/styles/index.css'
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
