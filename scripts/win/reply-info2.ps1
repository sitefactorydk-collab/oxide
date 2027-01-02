# A reply's info tooltip: prefill speed, time to first token, and a click keeps it open (2027-01-02).
#  1. Stops a running dev app; regenerates the bindings (edited by hand; the generator's
#     changes go to logs\reply-info2-bindings.diff). 2. Every check.
#  3. Commits when green. 4. Starts the app.
. "$PSScriptRoot\_common.ps1"
Get-Process -Name oxide, oxide-mcp-mock -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Get-NetTCPConnection -LocalPort 1420 -State Listen -ErrorAction SilentlyContinue |
  ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }

Set-Location $Root
Start-Log 'reply-info2-prep'
Run 'bindings' 'npm run bindings'
Run 'prettier bindings' 'npx prettier --write src\bindings\index.ts --log-level warn'
cmd /c 'git diff -- src/bindings/index.ts > logs\reply-info2-bindings.diff 2>&1'
End-Log
$prep = $script:Failures

& "$PSScriptRoot\check.ps1"
$checks = $LASTEXITCODE

$msg = Join-Path $Root 'logs\commit-msg-reply-info2.txt'
$paths = @(
  'PROGRESS.md',
  'crates/oxide-agent/src/chat.rs',
  'crates/oxide-core/src/chat.rs',
  'crates/oxide-llm/src/anthropic.rs',
  'crates/oxide-llm/src/openai.rs',
  'docs/FEATURES.md',
  'docs/guide/chats.md',
  'scripts/win/reply-info2.cmd',
  'scripts/win/reply-info2.ps1',
  'src/bindings/index.ts',
  'src/components/ui/Tooltip.tsx',
  'src/features/chat/ChatPhase4.test.tsx',
  'src/features/chat/Messages.tsx',
  'src/features/chat/usageTime.test.ts',
  'src/features/chat/usageTime.ts',
  'src/test/fakeBackend.ts'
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
  Write-Host 'Something failed: see logs\reply-info2-prep-summary.log and logs\check-summary.log. Not committed. Starting Oxide anyway.' -ForegroundColor Red
}
Start-Process -FilePath (Join-Path $PSScriptRoot 'dev.cmd')
