# Phase 58, after the first test: the GitHub row says what waits first (2026-12-29).
#  1. Stops a running dev app. 2. Every check.
#  3. Commits when green. 4. Starts the app.
. "$PSScriptRoot\_common.ps1"
Get-Process -Name oxide, oxide-mcp-mock -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Get-NetTCPConnection -LocalPort 1420 -State Listen -ErrorAction SilentlyContinue |
  ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }

Set-Location $Root
if (-not (git ls-files src/features/projects/GitHubRow.tsx)) {
  Write-Host 'Run phase58.cmd first.' -ForegroundColor Red
  exit 1
}

& "$PSScriptRoot\check.ps1"
$checks = $LASTEXITCODE

$msg = Join-Path $Root 'logs\commit-msg-phase58-row.txt'
$paths = @(
  'PROGRESS.md',
  'docs/PHASE57-58-PLAN.md',
  'scripts/win/phase58-row.cmd',
  'scripts/win/phase58-row.ps1',
  'src/features/github/queries.ts',
  'src/features/projects/GitHubRow.tsx',
  'src/features/projects/ProjectGitHub.test.tsx'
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
