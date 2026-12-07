@echo off
chcp 65001 >nul
title Oxide - progress notes
cd /d "%~dp0..\.."
rem Commits only PROGRESS.md (the untracked "Claude outputs" folder stays out), then pushes.
git add PROGRESS.md scripts/win/docs-release.cmd
git commit -F logs\commit-msg-docs-release.txt
if errorlevel 1 goto end
git push origin main
:end
git status -sb | findstr /b "##"
pause
