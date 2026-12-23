# Phase 52 (2026-12-23): The Oxide Game Runtime, and a trial on Emberfall.
#  1. Stops a running dev app; builds the runtime into the game templates.
#  2. Every check (check.ps1).
#  3. Commits the phase's files by name with logs\commit-msg-phase52.txt when green.
#  4. Starts the app.
. "$PSScriptRoot\_common.ps1"
Get-Process -Name oxide, oxide-mcp-mock -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Get-NetTCPConnection -LocalPort 1420 -State Listen -ErrorAction SilentlyContinue |
  ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }

Start-Log 'phase52-prep'
Run 'game runtime' 'npm run game-runtime'
End-Log
$prep = $script:Failures

& "$PSScriptRoot\check.ps1"
$checks = $LASTEXITCODE

$msg = Join-Path $Root 'logs\commit-msg-phase52.txt'
$paths = @(
  'CLAUDE.md',
  'PLAN.md',
  'PROGRESS.md',
  'README.md',
  'crates/oxide-agent/src/games/creator_tests.rs',
  'crates/oxide-agent/src/games/templates.rs',
  'crates/oxide-agent/tests/drive_games.py',
  'crates/oxide-agent/tests/drive_runtime.py',
  'crates/oxide-agent/tests/real_games.rs',
  'eslint.config.js',
  'game-runtime',
  'game-templates',
  'package.json',
  'scripts/build-game-runtime.mjs',
  'scripts/win/phase52.cmd',
  'scripts/win/phase52.ps1',
  'vitest.config.ts'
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
  Write-Host 'Something failed: see logs\phase52-prep-summary.log and logs\check-summary.log. Not committed. Starting Oxide anyway.' -ForegroundColor Red
}
Start-Process -FilePath (Join-Path $PSScriptRoot 'dev.cmd')
