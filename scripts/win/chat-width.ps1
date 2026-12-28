# The chat keeps its width beside an artifact (2026-12-28).
#  1. Stops a running dev app. 2. Every check.
#  3. Commits when green. 4. Starts the app.
. "$PSScriptRoot\_common.ps1"
Get-Process -Name oxide, oxide-mcp-mock -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Get-NetTCPConnection -LocalPort 1420 -State Listen -ErrorAction SilentlyContinue |
  ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }

Set-Location $Root

& "$PSScriptRoot\check.ps1"
$checks = $LASTEXITCODE

$msg = Join-Path $Root 'logs\commit-msg-chat-width.txt'
$paths = @(
  'PROGRESS.md',
  'scripts/win/chat-width.cmd',
  'scripts/win/chat-width.ps1',
  'src/features/artifacts/ArtifactPanel.tsx',
  'src/features/artifacts/Artifacts.test.tsx',
  'src/features/artifacts/store.test.ts',
  'src/features/artifacts/store.ts',
  'src/features/chat/ChatPage.tsx',
  'src/features/composer/Composer.tsx',
  'src/features/composer/ModelPicker.tsx',
  'src/features/workspace/store.ts'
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
