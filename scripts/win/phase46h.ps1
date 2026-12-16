# Phase 46h (2026-12-16): Sharp recorded close-ups; motion near the point; nudges toward
# recording. chrome__play's record.around takes each recorded frame as a close-up at screen
# resolution (extension 0.1.15); chrome__frames gives them back as recorded and crops inside
# them; busiest moments measure motion near the point and name evenly spread flicker; a
# hand-made rAF sampler, setup-only frames and the 8-playtest reminder point to record.
#  1. Stops a running dev app; builds the extension.
#  2. Every check (check.ps1).
#  3. Commits the phase's files by name with logs\commit-msg-phase46h.txt when green.
#  4. Starts the app. Afterwards reload the Oxide extension in chrome://extensions (0.1.15).
. "$PSScriptRoot\_common.ps1"
Get-Process -Name oxide, oxide-mcp-mock -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Get-NetTCPConnection -LocalPort 1420 -State Listen -ErrorAction SilentlyContinue |
  ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }

Start-Log 'phase46h-prep'
Run 'extension' 'npm run extension'
End-Log
$prep = $script:Failures

& "$PSScriptRoot\check.ps1"
$checks = $LASTEXITCODE

$msg = Join-Path $Root 'logs\commit-msg-phase46h.txt'
$paths = @(
  'PLAN.md', 'PROGRESS.md', 'Cargo.lock',
  'extension/src/record.ts', 'extension/src/play.ts',
  'extension/static/manifest.json', 'extension/README.md',
  'docs/samples/skills/playtest/SKILL.md',
  'crates/oxide-bridge/Cargo.toml', 'crates/oxide-bridge/tests/real_chrome.rs',
  'crates/oxide-agent/src/recordings.rs', 'crates/oxide-agent/src/recordings_tests.rs',
  'crates/oxide-agent/src/chat.rs', 'crates/oxide-agent/src/context.rs',
  'crates/oxide-agent/src/skills.rs', 'crates/oxide-agent/src/tools/chrome.rs',
  'src/features/tools/recordClock.test.ts',
  'scripts/win/phase46h.cmd', 'scripts/win/phase46h.ps1'
)
if ($prep -eq 0 -and $checks -eq 0 -and (Test-Path $msg)) {
  Start-Log 'commit'
  Run 'git add' ("git add -A -- " + ($paths -join ' '))
  Run 'git commit' "git commit -F `"$msg`""
  Run 'git log' 'git log --oneline -n 3'
  Run 'git status' 'git status --short'
  End-Log
  Write-Host 'All green and committed. Starting Oxide (close its window when done).' -ForegroundColor Green
  Write-Host 'Now reload the Oxide extension in chrome://extensions (version 0.1.15).' -ForegroundColor Yellow
} else {
  Write-Host 'Something failed: see logs\phase46h-prep-summary.log and logs\check-summary.log. Not committed. Starting Oxide anyway.' -ForegroundColor Red
}
Start-Process -FilePath (Join-Path $PSScriptRoot 'dev.cmd')
