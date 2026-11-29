# Chrome: the tabs Oxide opened for a chat close when the reply ends (Settings > Chrome >
# Tabs, on by default; the user's own tabs never close; not after Stop). The bridge sends
# session/release {session, closeTabs}; the extension (0.1.1) closes the chat's own tabs.
#  1. Stops a running dev app; regenerates the bindings (edited by hand; the generator's
#     changes go to logs\chrome-tabs-bindings.diff); builds the extension.
#  2. Every check (check.ps1).
#  3. Commits the changed files by name with logs\commit-msg-chrome-tabs.txt when green.
#  4. Starts the app for the manual check.
. "$PSScriptRoot\_common.ps1"
Get-Process -Name oxide, oxide-mcp-mock -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Get-NetTCPConnection -LocalPort 1420 -State Listen -ErrorAction SilentlyContinue |
  ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }

Start-Log 'chrome-tabs-prep'
Run 'bindings' 'npm run bindings'
Run 'prettier bindings' 'npx prettier --write src\bindings\index.ts --log-level warn'
cmd /c 'git diff --stat -- src/bindings/index.ts > logs\chrome-tabs-bindings.diff 2>&1'
cmd /c 'git diff -- src/bindings/index.ts >> logs\chrome-tabs-bindings.diff 2>&1'
Run 'extension' 'npm run extension'
End-Log
$prep = $script:Failures

& "$PSScriptRoot\check.ps1"
$checks = $LASTEXITCODE

$msg = Join-Path $Root 'logs\commit-msg-chrome-tabs.txt'
$paths = @(
  'PROGRESS.md',
  'crates/oxide-core/src/chrome.rs',
  'crates/oxide-bridge/src/lib.rs', 'crates/oxide-bridge/src/tests.rs',
  'crates/oxide-bridge/tests/real_chrome.rs',
  'crates/oxide-agent/src/chat.rs', 'crates/oxide-agent/src/context.rs',
  'extension/src/background.ts', 'extension/README.md', 'extension/static/manifest.json',
  'src/bindings/index.ts',
  'src/features/chrome/ChromeSection.tsx', 'src/features/chrome/Chrome.test.tsx',
  'src/features/settings/queries.ts', 'src/test/fakeBackend.ts',
  'scripts/win/chrome-tabs.cmd', 'scripts/win/chrome-tabs.ps1'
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
  Write-Host 'Something failed: see logs\chrome-tabs-prep-summary.log and logs\check-summary.log. Not committed. Starting Oxide anyway.' -ForegroundColor Red
}
Start-Process -FilePath (Join-Path $PSScriptRoot 'dev.cmd')
