# Phase 46f (2026-12-16): Close-up playtest frames (frames.around / frames.size, extension
# 0.1.13); the unchanged-playtest nudge fits checks too; where a reply's time went (reply,
# tool, approval and preparation time in the usage and its tooltip).
#  1. Stops a running dev app; builds the extension; regenerates the bindings (edited by hand;
#     the generator's changes go to logs\phase46f-bindings.diff).
#  2. Every check (check.ps1).
#  3. Commits the phase's files by name with logs\commit-msg-phase46f.txt when green.
#  4. Starts the app. Afterwards reload the Oxide extension in chrome://extensions (0.1.13).
. "$PSScriptRoot\_common.ps1"
Get-Process -Name oxide, oxide-mcp-mock -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Get-NetTCPConnection -LocalPort 1420 -State Listen -ErrorAction SilentlyContinue |
  ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }

Start-Log 'phase46f-prep'
Run 'extension' 'npm run extension'
Run 'bindings' 'npm run bindings'
Run 'prettier bindings' 'npx prettier --write src\bindings\index.ts --log-level warn'
cmd /c 'git diff --stat -- src/bindings/index.ts > logs\phase46f-bindings.diff 2>&1'
cmd /c 'git diff -- src/bindings/index.ts >> logs\phase46f-bindings.diff 2>&1'
End-Log
$prep = $script:Failures

& "$PSScriptRoot\check.ps1"
$checks = $LASTEXITCODE

$msg = Join-Path $Root 'logs\commit-msg-phase46f.txt'
$paths = @(
  'PLAN.md', 'PROGRESS.md', 'Cargo.lock',
  'extension/src/watch.ts', 'extension/src/play.ts', 'extension/static/manifest.json',
  'extension/README.md', 'docs/samples/skills/playtest/SKILL.md',
  'crates/oxide-core/src/chat.rs',
  'crates/oxide-agent/src/chat.rs', 'crates/oxide-agent/src/context.rs',
  'crates/oxide-agent/src/skills.rs', 'crates/oxide-agent/src/tools/chrome.rs',
  'crates/oxide-bridge/Cargo.toml', 'crates/oxide-bridge/tests/real_chrome.rs',
  'src/bindings/index.ts', 'src/test/fakeBackend.ts',
  'src/features/chat/Messages.tsx', 'src/features/chat/usageTime.ts',
  'src/features/chat/usageTime.test.ts', 'src/features/chat/ChatPhase4.test.tsx',
  'src/features/tools/watchSummary.test.ts',
  'scripts/win/phase46f.cmd', 'scripts/win/phase46f.ps1'
)
if ($prep -eq 0 -and $checks -eq 0 -and (Test-Path $msg)) {
  Start-Log 'commit'
  Run 'git add' ("git add -A -- " + ($paths -join ' '))
  Run 'git commit' "git commit -F `"$msg`""
  Run 'git log' 'git log --oneline -n 3'
  Run 'git status' 'git status --short'
  End-Log
  Write-Host 'All green and committed. Starting Oxide (close its window when done).' -ForegroundColor Green
  Write-Host 'Now reload the Oxide extension in chrome://extensions (version 0.1.13).' -ForegroundColor Yellow
} else {
  Write-Host 'Something failed: see logs\phase46f-prep-summary.log and logs\check-summary.log. Not committed. Starting Oxide anyway.' -ForegroundColor Red
}
Start-Process -FilePath (Join-Path $PSScriptRoot 'dev.cmd')
