# Phase 51b, fourth follow-up (2026-12-23): game_preview shows one thing from close by and notices
# what walks over an edge; Auto never checks Blender's scripts.
#  1. Stops a running dev app; unpacks the change (logs\model-close.tgz); regenerates the
#     bindings and bridge.
#  2. Every check (check.ps1).
#  3. Commits the change's files by name with logs\commit-msg-model-close.txt when green.
#  4. Starts the app.
. "$PSScriptRoot\_common.ps1"
Get-Process -Name oxide, oxide-mcp-mock -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Get-NetTCPConnection -LocalPort 1420 -State Listen -ErrorAction SilentlyContinue |
  ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }

Start-Log 'model-close-prep'
# Once: a second run must not put back files changed since.
$change = Join-Path $Root 'logs\model-close.tgz'
if (Test-Path $change) {
  Run 'unpack' 'tar -xzf logs\model-close.tgz'
  if ($script:Failures -eq 0) { Move-Item $change "$change.done" -Force }
}
Run 'bindings' 'npm run bindings'
Run 'game bridge' 'npm run game-bridge'
End-Log
$prep = $script:Failures

& "$PSScriptRoot\check.ps1"
$checks = $LASTEXITCODE

$msg = Join-Path $Root 'logs\commit-msg-model-close.txt'
$paths = @(
  'PROGRESS.md',
  'README.md',
  'crates/oxide-agent/src/chat.rs',
  'crates/oxide-agent/src/games/blender.rs',
  'crates/oxide-agent/src/games/bridge.js',
  'crates/oxide-agent/src/games/chat.rs',
  'crates/oxide-agent/src/games/creator_tests.rs',
  'crates/oxide-agent/src/permissions.rs',
  'crates/oxide-agent/tests/drive_scene.py',
  'crates/oxide-agent/tests/real_games.rs',
  'crates/oxide-core/src/game.rs',
  'docs/samples/skills/game-assets/SKILL.md',
  'docs/samples/skills/playtest/SKILL.md',
  'game-templates/empty/ARCHITECTURE.md',
  'game-templates/platformer/ARCHITECTURE.md',
  'game-templates/top-down/ARCHITECTURE.md',
  'src-tauri/src/events.rs',
  'src/bindings/index.ts',
  'src/features/games/GameCreator.test.tsx',
  'src/features/games/GameFrame.tsx',
  'src/features/games/useGamePreview.ts',
  'src/features/tools/PermissionsSection.tsx',
  'src/gameframe/bridge.ts',
  'src/gameframe/protocol.ts',
  'src/gameframe/scene.test.ts',
  'src/gameframe/scene.ts',
  'scripts/win/model-close.cmd',
  'scripts/win/model-close.ps1'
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
  Write-Host 'Something failed: see logs\model-close-prep-summary.log and logs\check-summary.log. Not committed. Starting Oxide anyway.' -ForegroundColor Red
}
Start-Process -FilePath (Join-Path $PSScriptRoot 'dev.cmd')
