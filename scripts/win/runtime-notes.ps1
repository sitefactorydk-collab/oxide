# Runtime notes (2026-12-24, instead of Phase 52b): notes(100) gives the last hundred notes, and a
# walk that ends at a wall says so.
#  1. Stops a running dev app. 2. Every check. 3. Commits when green. 4. Starts the app.
. "$PSScriptRoot\_common.ps1"
Get-Process -Name oxide, oxide-mcp-mock -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Get-NetTCPConnection -LocalPort 1420 -State Listen -ErrorAction SilentlyContinue |
  ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }

& "$PSScriptRoot\check.ps1"
$checks = $LASTEXITCODE

$msg = Join-Path $Root 'logs\commit-msg-runtime-notes.txt'
$paths = @(
  'PLAN.md',
  'PROGRESS.md',
  'crates/oxide-agent/tests/drive_games.py',
  'game-runtime/GAME-RUNTIME.md',
  'game-runtime/runtime.test.ts',
  'game-runtime/runtime.ts',
  'game-runtime/types.ts',
  'game-templates/common/lib/oxide-game/GAME-RUNTIME.md',
  'game-templates/common/lib/oxide-game/oxide-game.d.ts',
  'game-templates/common/lib/oxide-game/oxide-game.js',
  'game-templates/top-down/ARCHITECTURE.md',
  'game-templates/top-down/src/systems/player.js',
  'scripts/win/runtime-notes.cmd',
  'scripts/win/runtime-notes.ps1'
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
