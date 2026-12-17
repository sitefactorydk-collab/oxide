# Phase 47 (2026-12-17): Playtests that stay honest. chrome__play ends with the page's clock
# held until the next call (extension 0.1.16), names the element each mouse step lands on and
# skips clicks off click_on, says when an until waited for nothing, allows 60 s per call and
# emulates a playtest viewport; a claim check hints and (with Settings -> Models -> Claim
# reviewer) reviews results written into Markdown after a playtest; the user's exact call is
# pointed to.
#  1. Stops a running dev app; regenerates the bindings; builds the extension.
#  2. Every check (check.ps1).
#  3. Commits the phase's files by name with logs\commit-msg-phase47.txt when green.
#  4. Starts the app. Afterwards reload the Oxide extension in chrome://extensions (0.1.16).
. "$PSScriptRoot\_common.ps1"
Get-Process -Name oxide, oxide-mcp-mock -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Get-NetTCPConnection -LocalPort 1420 -State Listen -ErrorAction SilentlyContinue |
  ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }

Start-Log 'phase47-prep'
Run 'bindings' 'npm run bindings'
Run 'extension' 'npm run extension'
End-Log
$prep = $script:Failures

& "$PSScriptRoot\check.ps1"
$checks = $LASTEXITCODE

$msg = Join-Path $Root 'logs\commit-msg-phase47.txt'
$paths = @(
  'PLAN.md', 'PROGRESS.md',
  'extension/src/hold.ts', 'extension/src/hit.ts', 'extension/src/record.ts',
  'extension/src/play.ts', 'extension/src/background.ts',
  'extension/static/manifest.json', 'extension/README.md',
  'docs/samples/skills/playtest/SKILL.md',
  'crates/oxide-core/src/chat.rs', 'crates/oxide-core/src/chrome.rs',
  'crates/oxide-core/src/lib.rs', 'crates/oxide-core/src/message.rs',
  'crates/oxide-core/src/settings.rs',
  'crates/oxide-llm/src/anthropic.rs',
  'crates/oxide-agent/src/claims.rs', 'crates/oxide-agent/src/chat.rs',
  'crates/oxide-agent/src/compaction.rs', 'crates/oxide-agent/src/context.rs',
  'crates/oxide-agent/src/export.rs', 'crates/oxide-agent/src/lib.rs',
  'crates/oxide-agent/src/skills.rs', 'crates/oxide-agent/src/tools/chrome.rs',
  'crates/oxide-bridge/src/tests.rs', 'crates/oxide-bridge/tests/real_chrome.rs',
  'src/bindings/index.ts',
  'src/features/chat/ClaimCheck.tsx', 'src/features/chat/ClaimCheck.test.tsx',
  'src/features/chat/claimCheckTitle.ts', 'src/features/chat/Messages.tsx',
  'src/features/chat/streams.ts', 'src/features/chat/usageTime.test.ts',
  'src/features/chrome/ChromeSection.tsx', 'src/features/models/ModelsSection.tsx',
  'src/features/settings/queries.ts', 'src/features/tools/playHold.test.ts',
  'src/features/tools/toolGroups.ts', 'src/features/tools/toolView.ts',
  'src/test/fakeBackend.ts',
  'scripts/win/phase47.cmd', 'scripts/win/phase47.ps1'
)
if ($prep -eq 0 -and $checks -eq 0 -and (Test-Path $msg)) {
  Start-Log 'commit'
  Run 'git add' ("git add -A -- " + ($paths -join ' '))
  Run 'git commit' "git commit -F `"$msg`""
  Run 'git log' 'git log --oneline -n 3'
  Run 'git status' 'git status --short'
  End-Log
  Write-Host 'All green and committed. Starting Oxide (close its window when done).' -ForegroundColor Green
  Write-Host 'Now reload the Oxide extension in chrome://extensions (version 0.1.16).' -ForegroundColor Yellow
} else {
  Write-Host 'Something failed: see logs\phase47-prep-summary.log and logs\check-summary.log. Not committed. Starting Oxide anyway.' -ForegroundColor Red
}
Start-Process -FilePath (Join-Path $PSScriptRoot 'dev.cmd')
