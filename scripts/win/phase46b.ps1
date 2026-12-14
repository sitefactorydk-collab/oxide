# Phase 46b (2026-12-13): Playtest fixes from the Emberfall chats.
# Builds the extension (0.1.10), runs every check, commits the phase's files by name with
# logs\commit-msg-phase46b.txt when green, then starts the app. Afterwards reload the Oxide
# extension in chrome://extensions.
. "$PSScriptRoot\_common.ps1"
Get-Process -Name oxide, oxide-mcp-mock -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Get-NetTCPConnection -LocalPort 1420 -State Listen -ErrorAction SilentlyContinue |
  ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }

Start-Log 'phase46b-prep'
Run 'extension' 'npm run extension'
End-Log
$prep = $script:Failures

& "$PSScriptRoot\check.ps1"
$checks = $LASTEXITCODE

$msg = Join-Path $Root 'logs\commit-msg-phase46b.txt'
$paths = @(
  'PLAN.md', 'PROGRESS.md',
  'extension/src/watch.ts', 'extension/src/play.ts', 'extension/static/manifest.json',
  'extension/README.md', 'src/features/tools/watchSummary.test.ts',
  'crates/oxide-agent/src/chat.rs', 'crates/oxide-agent/src/context.rs',
  'crates/oxide-agent/src/preview.rs', 'crates/oxide-agent/src/preview_tests.rs',
  'crates/oxide-agent/src/tools/chrome.rs', 'crates/oxide-agent/src/tools/shell.rs',
  'crates/oxide-bridge/tests/real_chrome.rs', 'docs/samples/skills/playtest/SKILL.md',
  'scripts/win/phase46b.cmd', 'scripts/win/phase46b.ps1'
)
if ($prep -eq 0 -and $checks -eq 0 -and (Test-Path $msg)) {
  Start-Log 'commit'
  Run 'git add' ("git add -A -- " + ($paths -join ' '))
  Run 'git commit' "git commit -F `"$msg`""
  Run 'git log' 'git log --oneline -n 3'
  Run 'git status' 'git status --short'
  End-Log
  Write-Host 'All green and committed. Starting Oxide (close its window when done).' -ForegroundColor Green
  Write-Host 'Now reload the Oxide extension in chrome://extensions (version 0.1.10).' -ForegroundColor Yellow
} else {
  Write-Host 'Something failed: see logs\check-summary.log. Not committed. Starting Oxide anyway.' -ForegroundColor Red
}
Start-Process -FilePath (Join-Path $PSScriptRoot 'dev.cmd')
