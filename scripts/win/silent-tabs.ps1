# Tabs Oxide opens on websites are silent (2026-12-29).
#  1. Stops a running dev app. 2. Builds the Chrome extension. 3. Every check.
#  4. Commits when green. 5. Starts the app.
. "$PSScriptRoot\_common.ps1"
Get-Process -Name oxide, oxide-mcp-mock -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Get-NetTCPConnection -LocalPort 1420 -State Listen -ErrorAction SilentlyContinue |
  ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }

Set-Location $Root

Start-Log 'silent-tabs-prep'
Run 'extension' 'npm run extension'
End-Log

& "$PSScriptRoot\check.ps1"
$checks = $LASTEXITCODE

$msg = Join-Path $Root 'logs\commit-msg-silent-tabs.txt'
$paths = @(
  'PROGRESS.md',
  'crates/oxide-bridge/tests/real_chrome.rs',
  'docs/FEATURES.md',
  'docs/PHASE57-58-PLAN.md',
  'docs/guide/web.md',
  'extension/README.md',
  'extension/src/background.ts',
  'extension/src/chrome.d.ts',
  'extension/static/manifest.json',
  'extension/tests/drive_chrome.py',
  'python/oxide_browser_agent/host.py',
  'scripts/win/silent-tabs.cmd',
  'scripts/win/silent-tabs.ps1'
)
if ($checks -eq 0 -and (Test-Path $msg)) {
  Start-Log 'commit'
  Run 'git add' ("git add -- " + ($paths -join ' '))
  Run 'git commit' "git commit -F `"$msg`""
  Run 'git log' 'git log --oneline -n 3'
  Run 'git status' 'git status --short'
  End-Log
  Write-Host 'Now reload the extension: chrome://extensions, the round arrow on Oxide.' -ForegroundColor Yellow
  Write-Host 'All green and committed. Starting Oxide (close its window when done).' -ForegroundColor Green
} else {
  Write-Host 'Something failed: see logs\check-summary.log. Not committed. Starting Oxide anyway.' -ForegroundColor Red
}
Start-Process -FilePath (Join-Path $PSScriptRoot 'dev.cmd')
