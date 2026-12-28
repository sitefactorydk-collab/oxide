# Phase 56a: the User guide (2026-12-28).
#  1. Stops a running dev app. 2. Every check.
#  3. Commits when green. 4. Starts the app.
. "$PSScriptRoot\_common.ps1"
Get-Process -Name oxide, oxide-mcp-mock -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Get-NetTCPConnection -LocalPort 1420 -State Listen -ErrorAction SilentlyContinue |
  ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }

Set-Location $Root

& "$PSScriptRoot\check.ps1"
$checks = $LASTEXITCODE

$msg = Join-Path $Root 'logs\commit-msg-phase56a.txt'
$paths = @(
  'CLAUDE.md',
  'PROGRESS.md',
  'README.md',
  'docs/PHASE56-PLAN.md',
  'docs/guide/chats.md',
  'docs/guide/library.md',
  'docs/guide/models.md',
  'docs/guide/permissions.md',
  'docs/guide/projects.md',
  'docs/guide/quick-start.md',
  'scripts/win/phase56a.cmd',
  'scripts/win/phase56a.ps1',
  'src/app/PageRoutes.tsx',
  'src/app/paths.ts',
  'src/app/shell/ProfileMenu.tsx',
  'src/app/shell/TitleBar.tsx',
  'src/components/SearchBox.tsx',
  'src/features/guide/Guide.test.tsx',
  'src/features/guide/GuidePage.tsx',
  'src/features/guide/GuideText.tsx',
  'src/features/guide/guide.test.ts',
  'src/features/guide/links.ts',
  'src/features/guide/pages.ts',
  'src/features/guide/parse.ts',
  'src/features/home/HomePage.tsx',
  'src/features/home/NoModelHint.tsx',
  'src/features/library/LibraryPage.tsx',
  'src/features/search/SearchDialog.tsx',
  'src/i18n/da.ts',
  'src/i18n/en.ts'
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
