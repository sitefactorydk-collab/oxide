# Step limit (2026-12-10, the user's request): "Most tool steps per reply" goes up to 5000
# (was 200): MAX_MAX_STEPS in oxide-core, the Permissions page's input, their tests.
# Runs every check, commits the files by name with logs\commit-msg-max-steps.txt when green,
# then starts the app.
. "$PSScriptRoot\_common.ps1"
Get-Process -Name oxide, oxide-mcp-mock -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Get-NetTCPConnection -LocalPort 1420 -State Listen -ErrorAction SilentlyContinue |
  ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }

& "$PSScriptRoot\check.ps1"
$checks = $LASTEXITCODE

$msg = Join-Path $Root 'logs\commit-msg-max-steps.txt'
$paths = @(
  'PROGRESS.md',
  'crates/oxide-core/src/settings.rs',
  'src/features/tools/PermissionsSection.tsx',
  'src/features/tools/Tools.test.tsx',
  'scripts/win/max-steps.cmd',
  'scripts/win/max-steps.ps1'
)
if ($checks -eq 0 -and (Test-Path $msg)) {
  Start-Log 'commit'
  Run 'git add' ("git add -A -- " + ($paths -join ' '))
  Run 'git commit' "git commit -F `"$msg`""
  Run 'git log' 'git log --oneline -n 3'
  Run 'git status' 'git status --short'
  End-Log
  Write-Host 'All green and committed. Starting Oxide (close its window when done).' -ForegroundColor Green
} else {
  Write-Host 'Something failed: see logs\check-summary.log. Not committed. Starting Oxide anyway.' -ForegroundColor Red
}
Start-Process -FilePath (Join-Path $PSScriptRoot 'dev.cmd')
