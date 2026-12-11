# search_files fixes and the model benchmark kit (2026-12-11, the user's requests):
#  - search_files: a file as "path" searches that file (it found nothing before); the note
#    "stopped early" appears whenever matches were left out (it was missing when the 200th
#    match came from the last file searched); a separate note for the 20,000-file limit;
#    the tool description says a file works, text is plain (no regex) and 200 is the cap.
#  - benchmark\: the model benchmark kit (bench.py reset / score / report, selftest.py).
# Removes the agent's leftover _to_delete folder, runs the benchmark self-test and every
# check, commits the files by name with logs\commit-msg-search-fix.txt when green, then
# starts the app.
. "$PSScriptRoot\_common.ps1"
Get-Process -Name oxide, oxide-mcp-mock -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Get-NetTCPConnection -LocalPort 1420 -State Listen -ErrorAction SilentlyContinue |
  ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }

# The agent's temporary copies (benchmark.tgz, .src-for-test.tgz, files.rs.formatted).
if (Test-Path '_to_delete') { Remove-Item -Recurse -Force '_to_delete' }
# An empty git lock file the agent's Linux shell couldn't delete (renamed so git works).
Remove-Item -Force '.git\stale-index-lock-from-claude' -ErrorAction SilentlyContinue

# The benchmark scorer's self-test (a fake Oxide database built from the real migrations).
Start-Log 'benchmark-selftest'
Run 'benchmark selftest' 'python benchmark\selftest.py'
End-Log
$selftest = $script:Failures

& "$PSScriptRoot\check.ps1"
$checks = $LASTEXITCODE

$msg = Join-Path $Root 'logs\commit-msg-search-fix.txt'
$paths = @(
  'PROGRESS.md',
  'crates/oxide-agent/src/tools/files.rs',
  'benchmark/.gitignore',
  'benchmark/README.md',
  'benchmark/PROJECT-INSTRUCTIONS.md',
  'benchmark/bench.py',
  'benchmark/selftest.py',
  'benchmark/fixtures',
  'benchmark/knowledge',
  'scripts/win/README.md',
  'scripts/win/benchmark.cmd',
  'scripts/win/search-fix.cmd',
  'scripts/win/search-fix.ps1'
)
if ($checks -eq 0 -and $selftest -eq 0 -and (Test-Path $msg)) {
  Start-Log 'commit'
  Run 'git add' ("git add -A -- " + ($paths -join ' '))
  Run 'git commit' "git commit -F `"$msg`""
  Run 'git log' 'git log --oneline -n 3'
  Run 'git status' 'git status --short'
  End-Log
  Write-Host 'All green and committed. Starting Oxide (close its window when done).' -ForegroundColor Green
} else {
  Write-Host 'Something failed: see logs\check-summary.log and logs\benchmark-selftest-summary.log. Not committed. Starting Oxide anyway.' -ForegroundColor Red
}
Start-Process -FilePath (Join-Path $PSScriptRoot 'dev.cmd')
