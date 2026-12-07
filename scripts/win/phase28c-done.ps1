# Phase 28c done: commits PLAN.md and PROGRESS.md (by name) with logs\commit-msg.txt.
. "$PSScriptRoot\_common.ps1"
Start-Log 'commit'
Run 'git add' 'git add -- PLAN.md PROGRESS.md'
Run 'git commit' 'git commit -F logs\commit-msg.txt'
Run 'git log' 'git log --oneline -n 3'
End-Log
