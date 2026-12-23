# Phase 51b, fifth follow-up (2026-12-23): game_preview says whether a thing moves, and names one
# whose model stays behind while the game moves something else.
#  1. Stops a running dev app; unpacks the change (logs\model-moves.tgz); regenerates the
#     bindings and bridge.
#  2. Every check (check.ps1).
#  3. Commits the change's files by name with logs\commit-msg-model-moves.txt when green.
#  4. Starts the app.
. "$PSScriptRoot\_common.ps1"
Get-Process -Name oxide, oxide-mcp-mock -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Get-NetTCPConnection -LocalPort 1420 -State Listen -ErrorAction SilentlyContinue |
  ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }

Start-Log 'model-moves-prep'
# Once: a second run must not put back files changed since.
$change = Join-Path $Root 'logs\model-moves.tgz'
if (Test-Path $change) {
  Run 'unpack' 'tar -xzf logs\model-moves.tgz'
  if ($script:Failures -eq 0) { Move-Item $change "$change.done" -Force }
}
Run 'bindings' 'npm run bindings'
Run 'game bridge' 'npm run game-bridge'
End-Log
$prep = $script:Failures

& "$PSScriptRoot\check.ps1"
$checks = $LASTEXITCODE

$msg = Join-Path $Root 'logs\commit-msg-model-moves.txt'
$paths = @(
  'PROGRESS.md',
  'crates/oxide-agent/src/games/bridge.js',
  'crates/oxide-agent/src/games/chat.rs',
  'crates/oxide-agent/tests/drive_scene.py',
  'crates/oxide-agent/tests/real_games.rs',
  'src/gameframe/scene.test.ts',
  'src/gameframe/scene.ts',
  'scripts/win/model-moves.cmd',
  'scripts/win/model-moves.ps1'
)
if ($prep -eq 0 -and $checks -eq 0 -and (Test-Path $msg)) {
  Start-Log 'commit'
  Run 'git add' ("git add -A -- " + ($paths -join ' '))
  Run 'git commit' "git commit -F `"$msg`""
  Run 'git log' 'git log --oneline -n 3'
  Run 'git status' 'git status --short'
  End-Log
  Write-Host 'All green and committed. Starting Oxide (close its window when done).' -ForegroundColor Green
} else {
  Write-Host 'Something failed: see logs\model-moves-prep-summary.log and logs\check-summary.log. Not committed. Starting Oxide anyway.' -ForegroundColor Red
}
Start-Process -FilePath (Join-Path $PSScriptRoot 'dev.cmd')
