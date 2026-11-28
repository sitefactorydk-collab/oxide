# How long each tool call took, in the chat and in the details panel: a call's time is kept
# with its result (ContentBlock::ToolResult.duration_ms) and in the usage log (migration
# 0015_tool_durations.sql); the call's line shows it from 1 s, "Used in this session" shows
# each row's time with every call's time on hover.
#  1. Stops a running dev app; regenerates the bindings (edited by hand; the generator's
#     changes go to logs\tool-times-bindings.diff).
#  2. Every check (check.ps1).
#  3. Commits the changed files by name with logs\commit-msg-tool-times.txt when green.
#  4. Starts the app for the manual check.
. "$PSScriptRoot\_common.ps1"
Get-Process -Name oxide, oxide-mcp-mock -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Get-NetTCPConnection -LocalPort 1420 -State Listen -ErrorAction SilentlyContinue |
  ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }

# Comparison copies the agent unpacked into logs\ (ESLint lints them, and the agent can't delete).
Remove-Item -Recurse -Force -ErrorAction SilentlyContinue (Join-Path $Root 'logs\du'), (Join-Path $Root 'logs\ie')
Start-Log 'tool-times-prep'
Run 'bindings' 'npm run bindings'
Run 'prettier bindings' 'npx prettier --write src\bindings\index.ts --log-level warn'
cmd /c 'git diff --stat -- src/bindings/index.ts > logs\tool-times-bindings.diff 2>&1'
cmd /c 'git diff -- src/bindings/index.ts >> logs\tool-times-bindings.diff 2>&1'
End-Log
$prep = $script:Failures

& "$PSScriptRoot\check.ps1"
$checks = $LASTEXITCODE

$msg = Join-Path $Root 'logs\commit-msg-tool-times.txt'
$paths = @(
  'PROGRESS.md',
  'crates/oxide-core/src/message.rs', 'crates/oxide-core/src/tools.rs',
  'crates/oxide-store/src/tool_log.rs', 'crates/oxide-store/migrations/0015_tool_durations.sql',
  'crates/oxide-llm/src/anthropic.rs', 'crates/oxide-llm/src/openai.rs',
  'crates/oxide-agent/src/chat.rs', 'crates/oxide-agent/src/compaction.rs',
  'crates/oxide-agent/src/computer.rs', 'crates/oxide-agent/src/context.rs',
  'crates/oxide-agent/src/permissions.rs',
  'src/bindings/index.ts', 'src/lib/time.ts', 'src/app/units.test.ts',
  'src/features/tools/ToolCallBlock.tsx', 'src/features/tools/toolView.ts',
  'src/features/tools/Tools.test.tsx', 'src/features/workspace/SessionPanel.tsx',
  'src/features/workspace/Workspace.test.tsx', 'src/features/generation/Generation.test.tsx',
  'scripts/win/tool-times.cmd', 'scripts/win/tool-times.ps1'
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
  Write-Host 'Something failed: see logs\tool-times-prep-summary.log and logs\check-summary.log. Not committed. Starting Oxide anyway.' -ForegroundColor Red
}
Start-Process -FilePath (Join-Path $PSScriptRoot 'dev.cmd')
