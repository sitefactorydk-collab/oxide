# Phase 55: Your library (2026-12-27).
#  1. Stops a running dev app; removes the three pages the library replaces. 2. Every check.
#  3. Commits when green. 4. Starts the app.
. "$PSScriptRoot\_common.ps1"
Get-Process -Name oxide, oxide-mcp-mock -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Get-NetTCPConnection -LocalPort 1420 -State Listen -ErrorAction SilentlyContinue |
  ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }

Set-Location $Root
git rm -q -f --ignore-unmatch -- src/features/artifacts/ArtifactsPage.tsx src/features/chats/RecentsPage.tsx src/features/scheduled/ScheduledPage.tsx

& "$PSScriptRoot\check.ps1"
$checks = $LASTEXITCODE

$msg = Join-Path $Root 'logs\commit-msg-phase55.txt'
$paths = @(
  'PROGRESS.md',
  'README.md',
  'scripts/win/phase55.cmd',
  'scripts/win/phase55.ps1',
  'src/app/PageRoutes.tsx',
  'src/app/shell/Sidebar.tsx',
  'src/app/shell/TitleBar.tsx',
  'src/features/artifacts/Artifacts.test.tsx',
  'src/features/artifacts/views/FrameView.tsx',
  'src/features/artifacts/views/MermaidView.tsx',
  'src/features/artifacts/views/frameUrl.ts',
  'src/features/benchmarks/Benchmarks.test.tsx',
  'src/features/chat/ChatMenuItems.tsx',
  'src/features/chat/ChatRowMenu.tsx',
  'src/features/desktop/useDesktopActions.ts',
  'src/features/library/ArtifactLine.tsx',
  'src/features/library/ArtifactThumb.tsx',
  'src/features/library/ArtifactsTab.tsx',
  'src/features/library/ChatLine.tsx',
  'src/features/library/ChatsTab.tsx',
  'src/features/library/Library.test.tsx',
  'src/features/library/LibraryPage.tsx',
  'src/features/library/RecentsTab.tsx',
  'src/features/library/ScheduledTab.tsx',
  'src/features/library/SelectionBar.tsx',
  'src/features/library/controls.tsx',
  'src/features/library/hooks.ts',
  'src/features/library/lists.ts',
  'src/features/library/make.ts',
  'src/features/library/styles.ts',
  'src/features/library/templates.ts',
  'src/features/library/useFoundChats.ts',
  'src/features/library/useOpenArtifact.ts',
  'src/features/permissions/Permissions.test.tsx',
  'src/features/scheduled/Scheduled.test.tsx',
  'src/features/scheduled/TaskDialog.tsx',
  'src/features/scheduled/TaskList.tsx',
  'src/features/scheduled/TaskPage.tsx',
  'src/features/sidebar/RecentsSection.tsx',
  'src/features/sidebar/Sidebar.test.tsx',
  'src/i18n/da.ts',
  'src/i18n/en.ts',
  'src/stores/ui.ts',
  'src/styles/index.css',
  'src/styles/tokens.css'
)
if ($checks -eq 0 -and (Test-Path $msg)) {
  Start-Log 'commit'
  Run 'git add' ("git add -- " + ($paths -join ' '))
  Run 'git commit' "git commit -F `"$msg`""
  Run 'git log' 'git log --oneline -n 3'
  Run 'git status' 'git status --short'
  End-Log
  Write-Host 'All green and committed. Starting Oxide (close its window when done).' -ForegroundColor Green
} else {
  Write-Host 'Something failed: see logs\check-summary.log. Not committed. Starting Oxide anyway.' -ForegroundColor Red
}
Start-Process -FilePath (Join-Path $PSScriptRoot 'dev.cmd')
