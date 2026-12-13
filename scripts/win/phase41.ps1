# Phase 41 (2026-12-13): Playtesting, round three - sudden changes, fewer frames, test-the-test rules.
# Builds the extension (0.1.5), runs every check, commits the phase's files by name with
# logs\commit-msg-phase41.txt when green, then starts the app. Afterwards reload the Oxide
# extension in chrome://extensions.
. "$PSScriptRoot\_common.ps1"
Get-Process -Name oxide, oxide-mcp-mock -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Get-NetTCPConnection -LocalPort 1420 -State Listen -ErrorAction SilentlyContinue |
  ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }

Start-Log 'phase41-prep'
Run 'extension' 'npm run extension'
End-Log
$prep = $script:Failures

& "$PSScriptRoot\check.ps1"
$checks = $LASTEXITCODE

$msg = Join-Path $Root 'logs\commit-msg-phase41.txt'
$paths = @(
  'PLAN.md', 'PROGRESS.md',
  'crates/oxide-agent/src/context.rs', 'crates/oxide-agent/src/tools/chrome.rs',
  'crates/oxide-bridge/tests/real_chrome.rs',
  'docs/samples/skills/playtest/SKILL.md',
  'extension/src/play.ts', 'extension/src/watch.ts', 'extension/static/manifest.json',
  'src/features/tools/watchSummary.test.ts',
  'scripts/win/phase41.cmd', 'scripts/win/phase41.ps1'
)
if ($prep -eq 0 -and $checks -eq 0 -and (Test-Path $msg)) {
  Start-Log 'commit'
  Run 'git add' ("git add -A -- " + ($paths -join ' '))
  Run 'git commit' "git commit -F `"$msg`""
  Run 'git log' 'git log --oneline -n 3'
  Run 'git status' 'git status --short'
  End-Log
  Write-Host 'All green and committed. Starting Oxide (close its window when done).' -ForegroundColor Green
  Write-Host 'Now reload the Oxide extension in chrome://extensions (version 0.1.5).' -ForegroundColor Yellow
} else {
  Write-Host 'Something failed: see logs\check-summary.log. Not committed. Starting Oxide anyway.' -ForegroundColor Red
}
Start-Process -FilePath (Join-Path $PSScriptRoot 'dev.cmd')
