# Phase 51b, third follow-up (2026-12-23): clearer words about a model's scale and an old file,
# and no work in Blender before a new game's plan has its yes.
#  1. Stops a running dev app; unpacks the change (logs\model-words.tgz); regenerates the
#     bindings and bridge.
#  2. Every check (check.ps1).
#  3. Commits the change's files by name with logs\commit-msg-model-words.txt when green.
#  4. Starts the app.
. "$PSScriptRoot\_common.ps1"
Get-Process -Name oxide, oxide-mcp-mock -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Get-NetTCPConnection -LocalPort 1420 -State Listen -ErrorAction SilentlyContinue |
  ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }

Start-Log 'model-words-prep'
# Once: a second run must not put back files changed since.
$change = Join-Path $Root 'logs\model-words.tgz'
if (Test-Path $change) {
  Run 'unpack' 'tar -xzf logs\model-words.tgz'
  if ($script:Failures -eq 0) { Move-Item $change "$change.done" -Force }
}
Run 'bindings' 'npm run bindings'
Run 'game bridge' 'npm run game-bridge'
End-Log
$prep = $script:Failures

& "$PSScriptRoot\check.ps1"
$checks = $LASTEXITCODE

$msg = Join-Path $Root 'logs\commit-msg-model-words.txt'
$paths = @(
  'PROGRESS.md',
  'crates/oxide-agent/src/chat.rs',
  'crates/oxide-agent/src/games/chat.rs',
  'crates/oxide-agent/src/games/creator_tests.rs',
  'crates/oxide-agent/src/games/look.rs',
  'docs/samples/skills/game-assets/SKILL.md',
  'scripts/win/model-words.cmd',
  'scripts/win/model-words.ps1'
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
  Write-Host 'Something failed: see logs\model-words-prep-summary.log and logs\check-summary.log. Not committed. Starting Oxide anyway.' -ForegroundColor Red
}
Start-Process -FilePath (Join-Path $PSScriptRoot 'dev.cmd')
