# Long visual chats: older tool-result images are left out of requests (the newest 3-6
# results keep theirs), a reminder after 8 playtests without a file change, and the model's
# time per reply in the usage (steps, waiting time, time to first words). Also commits the
# read_file start-line names (read-file-start.cmd isn't needed).
#  1. Stops a running dev app; regenerates the bindings (edited by hand; the generator's
#     changes go to logs\image-limit-bindings.diff).
#  2. Every check (check.ps1).
#  3. Commits the changed files by name with logs\commit-msg-image-limit.txt when green.
#  4. Starts the app for the manual check.
. "$PSScriptRoot\_common.ps1"
Get-Process -Name oxide, oxide-mcp-mock -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Get-NetTCPConnection -LocalPort 1420 -State Listen -ErrorAction SilentlyContinue |
  ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }

Start-Log 'image-limit-prep'
Run 'bindings' 'npm run bindings'
Run 'prettier bindings' 'npx prettier --write src\bindings\index.ts --log-level warn'
cmd /c 'git diff --stat -- src/bindings/index.ts > logs\image-limit-bindings.diff 2>&1'
cmd /c 'git diff -- src/bindings/index.ts >> logs\image-limit-bindings.diff 2>&1'
End-Log
$prep = $script:Failures

& "$PSScriptRoot\check.ps1"
$checks = $LASTEXITCODE

$msg = Join-Path $Root 'logs\commit-msg-image-limit.txt'
$paths = @(
  'PROGRESS.md',
  'crates/oxide-agent/src/apps/runtime.rs',
  'crates/oxide-agent/src/benchmark/score_tests.rs',
  'crates/oxide-agent/src/chat.rs',
  'crates/oxide-agent/src/compaction.rs',
  'crates/oxide-agent/src/demo.rs',
  'crates/oxide-agent/src/tools/files.rs',
  'crates/oxide-core/src/chat.rs',
  'crates/oxide-core/src/usage.rs',
  'crates/oxide-llm/src/anthropic.rs',
  'crates/oxide-llm/src/openai.rs',
  'crates/oxide-store/src/messages.rs',
  'src/bindings/index.ts',
  'src/features/chat/ChatPhase4.test.tsx',
  'src/features/chat/Messages.tsx',
  'src/test/fakeBackend.ts',
  'scripts/win/read-file-start.cmd',
  'scripts/win/read-file-start.ps1',
  'scripts/win/image-limit.cmd',
  'scripts/win/image-limit.ps1'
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
  Write-Host 'Something failed: see logs\image-limit-prep-summary.log and logs\check-summary.log. Not committed. Starting Oxide anyway.' -ForegroundColor Red
}
Start-Process -FilePath (Join-Path $PSScriptRoot 'dev.cmd')
