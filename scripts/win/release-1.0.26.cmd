@echo off
chcp 65001 >nul
title Oxide - release v1.0.26
cd /d "%~dp0..\.."
rem Runs in the console (not redirected), so Git Credential Manager can open its GitHub sign-in.
rem Phase 51 and its follow-up are committed and checked (every check green on Windows); this
rem commits the version bump and pushes it with the tag.
if not exist logs mkdir logs
echo.
echo == 1. Commit the version bump (1.0.25 -^> 1.0.26)
git add src-tauri/tauri.conf.json package.json package-lock.json Cargo.toml Cargo.lock PLAN.md PROGRESS.md scripts/win/release-1.0.26.cmd
git commit -F logs\commit-msg-release-1.0.26.txt
if errorlevel 1 goto failed
echo.
echo == 2. Push main (Phase 51, its follow-up and the bump)
git push origin main
if errorlevel 1 goto failed
echo.
echo == 3. Tag v1.0.26 and push the tag (starts the Release workflow on GitHub)
git tag -a v1.0.26 -m "Oxide v1.0.26"
if errorlevel 1 goto failed
git push origin v1.0.26
if errorlevel 1 goto failed
echo.
echo Done. Watch it build: https://github.com/sitefactorydk-collab/oxide/actions
echo The draft release appears at: https://github.com/sitefactorydk-collab/oxide/releases
echo Release notes to paste into it: logs\release-notes-1.0.26.md
goto end
:failed
echo.
echo Something failed (exit code %errorlevel%). Nothing after that step ran.
:end
git status -sb | findstr /b "##"
pause
