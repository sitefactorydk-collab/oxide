# Chrome extension 0.1.2: cookie and consent banners are hidden by predefined CSS rules
# (extension/static/overlays.css, plus the user's own in the popup) and their scroll lock is
# undone; a click that can't reach a real <a href> (covered, or the page didn't go anywhere)
# opens the link's address instead; the click's hit test no longer reports a neighbour (Google's
# "Translate this page") as a covering banner.
#  1. Builds the extension (npm run extension).
#  2. Every check (check.ps1).
#  3. Commits the changed files by name with logs\commit-msg-chrome-overlays.txt when green.
. "$PSScriptRoot\_common.ps1"

Start-Log 'chrome-overlays-prep'
Run 'extension' 'npm run extension'
End-Log
$prep = $script:Failures

& "$PSScriptRoot\check.ps1"
$checks = $LASTEXITCODE

$msg = Join-Path $Root 'logs\commit-msg-chrome-overlays.txt'
$paths = @(
  'PROGRESS.md',
  'extension/src/background.ts', 'extension/src/content.ts', 'extension/src/popup.ts',
  'extension/src/protocol.ts', 'extension/README.md',
  'extension/static/manifest.json', 'extension/static/overlays.css',
  'extension/static/popup.html', 'extension/static/popup.css',
  'scripts/win/chrome-overlays.cmd', 'scripts/win/chrome-overlays.ps1'
)
if ($prep -eq 0 -and $checks -eq 0 -and (Test-Path $msg)) {
  Start-Log 'commit'
  Run 'git add' ("git add -- " + ($paths -join ' '))
  Run 'git commit' "git commit -F `"$msg`""
  Run 'git log' 'git log --oneline -n 3'
  Run 'git status' 'git status --short'
  End-Log
  Write-Host 'All green and committed. Reload the Oxide extension in chrome://extensions.' -ForegroundColor Green
} else {
  Write-Host 'Something failed: see logs\chrome-overlays-prep-summary.log and logs\check-summary.log. Not committed.' -ForegroundColor Red
}
