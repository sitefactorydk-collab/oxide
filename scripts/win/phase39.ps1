# Phase 39 (2026-12-12): Playtesting - real input and timed frames in Chrome.
# Builds the extension (0.1.3), runs every check, commits the phase's files by name with
# logs\commit-msg-phase39.txt when green, then starts the app. Afterwards reload the Oxide
# extension in chrome://extensions.
. "$PSScriptRoot\_common.ps1"
Get-Process -Name oxide, oxide-mcp-mock -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Get-NetTCPConnection -LocalPort 1420 -State Listen -ErrorAction SilentlyContinue |
  ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }

Start-Log 'phase39-prep'
Run 'extension' 'npm run extension'
End-Log
$prep = $script:Failures

& "$PSScriptRoot\check.ps1"
$checks = $LASTEXITCODE

$msg = Join-Path $Root 'logs\commit-msg-phase39.txt'
$paths = @(
  'PLAN.md', 'PROGRESS.md', 'README.md',
  'crates/oxide-core/src/chrome.rs',
  'crates/oxide-agent/src/chat.rs', 'crates/oxide-agent/src/context.rs',
  'crates/oxide-agent/src/skills.rs', 'crates/oxide-agent/src/tools/chrome.rs',
  'crates/oxide-bridge/tests/real_chrome.rs',
  'docs/samples/README.md', 'docs/samples/skills/playtest',
  'extension/README.md', 'extension/src/background.ts', 'extension/src/chrome.d.ts',
  'extension/src/play.ts', 'extension/static/manifest.json',
  'src/features/tools/Preview.test.tsx', 'src/features/tools/toolView.ts',
  'src/features/builder/Builder.test.tsx', 'src/features/builder/GitHub.test.tsx',
  'scripts/win/phase39.cmd', 'scripts/win/phase39.ps1'
)
if ($prep -eq 0 -and $checks -eq 0 -and (Test-Path $msg)) {
  Start-Log 'commit'
  Run 'git add' ("git add -A -- " + ($paths -join ' '))
  Run 'git commit' "git commit -F `"$msg`""
  Run 'git log' 'git log --oneline -n 3'
  Run 'git status' 'git status --short'
  End-Log
  Write-Host 'All green and committed. Starting Oxide (close its window when done).' -ForegroundColor Green
  Write-Host 'Now reload the Oxide extension in chrome://extensions (version 0.1.3).' -ForegroundColor Yellow
} else {
  Write-Host 'Something failed: see logs\check-summary.log. Not committed. Starting Oxide anyway.' -ForegroundColor Red
}
Start-Process -FilePath (Join-Path $PSScriptRoot 'dev.cmd')
