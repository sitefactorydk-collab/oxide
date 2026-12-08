# Follow-up to v1.0.16 (2026-12-08): CI #34 failed on GitHub's Windows runner in
# data::tests::delete_all_removes_chats_files_settings_and_keys: oxide.db, -shm and -wal were
# still held right after the pool closed. wipe_folders now retries what it couldn't remove
# (20 x 100 ms) before leaving it for the next start.
#  1. Every check (check.ps1). 2. Commits data.rs, PROGRESS.md and this script with
#  logs\commit-msg-wipe-retry.txt when green. 3. Pushes main (CI runs again).
. "$PSScriptRoot\_common.ps1"
& "$PSScriptRoot\check.ps1"
$checks = $LASTEXITCODE
$msg = Join-Path $Root 'logs\commit-msg-wipe-retry.txt'
$paths = @('crates/oxide-agent/src/data.rs', 'PROGRESS.md', 'scripts/win/wipe-retry.cmd', 'scripts/win/wipe-retry.ps1')
if ($checks -eq 0 -and (Test-Path $msg)) {
  Start-Log 'commit'
  Run 'git add' ("git add -A -- " + ($paths -join ' '))
  Run 'git commit' "git commit -F `"$msg`""
  Run 'git log' 'git log --oneline -n 3'
  End-Log
  Write-Host 'All green and committed. Pushing main...' -ForegroundColor Green
  git push origin main
} else {
  Write-Host 'Something failed: see logs\check-summary.log. Not committed or pushed.' -ForegroundColor Red
}
