# Games on GitHub: a GitHub button beside Checkpoints (2026-12-27).
#  1. Stops a running dev app; regenerates the bindings. 2. Every check.
#  3. Commits when green. 4. Starts the app.
. "$PSScriptRoot\_common.ps1"
Get-Process -Name oxide, oxide-mcp-mock -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Get-NetTCPConnection -LocalPort 1420 -State Listen -ErrorAction SilentlyContinue |
  ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }

Start-Log 'games-github-prep'
Run 'bindings' 'npm run bindings'
Run 'prettier bindings' 'npx prettier --write src\bindings\index.ts --log-level warn'
End-Log
$prep = $script:Failures

& "$PSScriptRoot\check.ps1"
$checks = $LASTEXITCODE

$msg = Join-Path $Root 'logs\commit-msg-games-github.txt'
$paths = @(
  'Cargo.lock',
  'PROGRESS.md',
  'README.md',
  'crates/oxide-agent/Cargo.toml',
  'crates/oxide-agent/src/apps/github.rs',
  'crates/oxide-agent/src/apps/github/games.rs',
  'crates/oxide-agent/src/apps/github_games_tests.rs',
  'crates/oxide-agent/src/apps/github_tests.rs',
  'crates/oxide-agent/src/games/checkpoints.rs',
  'crates/oxide-agent/src/games/mod.rs',
  'crates/oxide-agent/src/reports.rs',
  'crates/oxide-core/src/github.rs',
  'crates/oxide-core/src/lib.rs',
  'scripts/win/games-github.cmd',
  'scripts/win/games-github.ps1',
  'src-tauri/src/commands/github.rs',
  'src-tauri/src/state.rs',
  'src/bindings/index.ts',
  'src/features/builder/BuilderPage.tsx',
  'src/features/games/GameGitHub.test.tsx',
  'src/features/games/GamePage.tsx',
  'src/features/games/useGameReload.ts',
  'src/features/github/GitHubButton.tsx',
  'src/features/github/GitHubPanel.tsx',
  'src/features/github/queries.ts',
  'src/test/fakeGitHub.ts'
)
if ($prep -eq 0 -and $checks -eq 0 -and (Test-Path $msg)) {
  Start-Log 'commit'
  Run 'git add' ("git add -- " + ($paths -join ' '))
  Run 'git commit' "git commit -F `"$msg`""
  Run 'git log' 'git log --oneline -n 3'
  Run 'git status' 'git status --short'
  End-Log
  Write-Host 'All green and committed. Starting Oxide (close its window when done).' -ForegroundColor Green
} else {
  Write-Host 'Something failed: see logs\games-github-prep-summary.log and logs\check-summary.log. Not committed. Starting Oxide anyway.' -ForegroundColor Red
}
Start-Process -FilePath (Join-Path $PSScriptRoot 'dev.cmd')
