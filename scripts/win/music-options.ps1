# Music generation: the comfy-bridge server's new options (bpm, keyscale, timesignature,
# language) and durations up to 600 s, in generate_music and the SDK's media.music.
#  1. Stops a running dev app. 2. Every check (check.ps1).
#  3. Commits the changed files by name with logs\commit-msg-music-options.txt when green.
#  4. Starts the app for the manual check.
. "$PSScriptRoot\_common.ps1"
Get-Process -Name oxide, oxide-mcp-mock -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Get-NetTCPConnection -LocalPort 1420 -State Listen -ErrorAction SilentlyContinue |
  ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }

cmd /c 'attrib -r src\appframe\oxide-sdk.d.ts > nul 2>&1'
npm run sdk-types
& "$PSScriptRoot\check.ps1"
$checks = $LASTEXITCODE

$msg = Join-Path $Root 'logs\commit-msg-music-options.txt'
$paths = @(
  'PROGRESS.md',
  'crates/oxide-llm/src/generation.rs',
  'crates/oxide-agent/src/generation.rs', 'crates/oxide-agent/src/apps/runtime.rs',
  'src/appframe/sdk.ts', 'src/appframe/oxide-sdk.d.ts',
  'scripts/win/music-options.cmd', 'scripts/win/music-options.ps1'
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
