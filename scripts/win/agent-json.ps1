# Phase 27 follow-up (2026-12-04): Veritas crashed with "Cannot read properties of undefined
# (reading 'toUpperCase')" because the builder spread ai.agent's result as if it were the
# schema's object. The builder prompt and the SDK's AgentResult comment now say the answer is
# result.json.
#  1. Stops a running dev app; regenerates the SDK's types.
#  2. Every check (check.ps1).
#  3. Commits the changed files by name with logs\commit-msg-agent-json.txt when green.
#  4. Starts the app.
. "$PSScriptRoot\_common.ps1"
Get-Process -Name oxide, oxide-mcp-mock -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Get-NetTCPConnection -LocalPort 1420 -State Listen -ErrorAction SilentlyContinue |
  ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }

Start-Log 'agent-json-prep'
Run 'sdk types' 'npm run sdk-types'
End-Log
$prep = $script:Failures

& "$PSScriptRoot\check.ps1"
$checks = $LASTEXITCODE

$msg = Join-Path $Root 'logs\commit-msg-agent-json.txt'
$paths = @(
  'PROGRESS.md',
  'crates/oxide-agent/src/apps/agent.rs', 'crates/oxide-agent/src/apps/runtime.rs',
  'crates/oxide-agent/src/apps/tests.rs', 'crates/oxide-agent/src/apps/builder.rs', 'crates/oxide-agent/src/apps/builder_tests.rs',
  'src/appframe/sdk.ts', 'src/appframe/oxide-sdk.d.ts',
  'scripts/win/agent-json.cmd', 'scripts/win/agent-json.ps1'
)
if ($prep -eq 0 -and $checks -eq 0 -and (Test-Path $msg)) {
  Start-Log 'commit'
  Run 'git add' ("git add -- " + ($paths -join ' '))
  Run 'git commit' "git commit -F `"$msg`""
  Run 'git log' 'git log --oneline -n 3'
  End-Log
  Write-Host 'All green and committed. Starting Oxide (close its window when done).' -ForegroundColor Green
} else {
  Write-Host 'Something failed: see logs\agent-json-prep-summary.log and logs\check-summary.log. Not committed. Starting Oxide anyway.' -ForegroundColor Red
}
Start-Process -FilePath (Join-Path $PSScriptRoot 'dev.cmd')
