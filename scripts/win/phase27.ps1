# Phase 27: skills and agent runs in Utility Apps (2026-12-01). The app builder couldn't make
# Veritas Fact Checker "use the web-research skill": apps had no agent loop and the builder
# never saw the installed skills, so it used browser_task instead and called that the skill.
#  - SDK: ai.agent({ prompt, skills, tools, schema, onStep, ... }) runs an agent loop in the
#    backend (agent.run, crates/oxide-agent/src/apps/agent.rs) with the app's model, the named
#    skills' instructions and the tools the app may use; skills.list().
#  - The builder's prompt lists the installed skills and says to use them through ai.agent.
#  1. Stops a running dev app; regenerates the SDK's types (npm run sdk-types).
#  2. Every check (check.ps1).
#  3. Commits the changed files by name with logs\commit-msg-phase27.txt when green.
#  4. Starts the app for the manual check.
. "$PSScriptRoot\_common.ps1"
Get-Process -Name oxide, oxide-mcp-mock -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Get-NetTCPConnection -LocalPort 1420 -State Listen -ErrorAction SilentlyContinue |
  ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }

Start-Log 'phase27-prep'
Run 'sdk types' 'npm run sdk-types'
Run 'git diff sdk types' 'git diff --stat -- src/appframe/oxide-sdk.d.ts'
End-Log
$prep = $script:Failures

& "$PSScriptRoot\check.ps1"
$checks = $LASTEXITCODE

$msg = Join-Path $Root 'logs\commit-msg-phase27.txt'
$paths = @(
  'PLAN.md', 'PROGRESS.md',
  'crates/oxide-agent/src/apps/agent.rs', 'crates/oxide-agent/src/apps/mod.rs',
  'crates/oxide-agent/src/apps/runtime.rs', 'crates/oxide-agent/src/apps/builder.rs',
  'crates/oxide-agent/src/apps/tests.rs', 'crates/oxide-agent/src/apps/builder_tests.rs',
  'crates/oxide-agent/src/chat.rs', 'crates/oxide-agent/src/tools/mod.rs',
  'src/appframe/sdk.ts', 'src/appframe/oxide-sdk.d.ts', 'src/appframe/sdkAgent.test.ts',
  'src/features/apps/host.ts',
  'scripts/win/phase27.cmd', 'scripts/win/phase27.ps1'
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
  Write-Host 'Something failed: see logs\phase27-prep-summary.log and logs\check-summary.log. Not committed. Starting Oxide anyway.' -ForegroundColor Red
}
Start-Process -FilePath (Join-Path $PSScriptRoot 'dev.cmd')
