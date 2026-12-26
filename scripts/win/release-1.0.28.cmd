@echo off
chcp 65001 >nul
title Oxide - release v1.0.28
cd /d "%~dp0..\.."
rem Runs in the console (not redirected), so Git Credential Manager can open its GitHub sign-in.
rem Phases 52 and 53 are committed and checked (every check green on Windows); this commits the
rem version bump, brings in what was changed on GitHub itself (the Mac build machine in
rem release.yml, 2026-12-23), and pushes main and the tag. Safe to run again after a failed push.
if not exist logs mkdir logs
echo.
echo == 1. Commit the version bump (1.0.27 -^> 1.0.28)
if not exist logs\release-1.0.28.tgz goto unpacked
tar -xzf logs\release-1.0.28.tgz
if errorlevel 1 goto failed
move /y logs\release-1.0.28.tgz logs\release-1.0.28.tgz.done >nul
:unpacked
git add src-tauri/tauri.conf.json package.json package-lock.json Cargo.toml Cargo.lock PROGRESS.md docs/PHASE53-PLAN.md docs/PHASE54-PLAN.md scripts/win/release-1.0.28.cmd
if errorlevel 1 goto failed
git diff --cached --quiet
if not errorlevel 1 goto committed
git commit -F logs\commit-msg-release-1.0.28.txt
if errorlevel 1 goto failed
:committed
echo.
echo == 2. Bring in what was changed on GitHub
git fetch origin main
if errorlevel 1 goto failed
git merge --no-edit origin/main
if errorlevel 1 goto nomerge
echo.
echo == 3. Push main (Phases 52 and 53 and the bump)
git push origin main
if errorlevel 1 goto failed
echo.
echo == 4. Tag v1.0.28 and push the tag (starts the Release workflow on GitHub)
git rev-parse -q --verify refs/tags/v1.0.28 >nul 2>nul
if not errorlevel 1 goto tagged
git tag -a v1.0.28 -m "Oxide v1.0.28"
if errorlevel 1 goto failed
:tagged
git push origin v1.0.28
if errorlevel 1 goto failed
echo.
echo Done. Watch it build: https://github.com/sitefactorydk-collab/oxide/actions
echo The draft release appears at: https://github.com/sitefactorydk-collab/oxide/releases
echo Release notes to paste into it: logs\release-notes-1.0.28.md
goto end
:nomerge
git merge --abort
echo.
echo The changes on GitHub don't fit together with yours. Nothing was pushed.
goto end
:failed
echo.
echo Something failed (exit code %errorlevel%). Nothing after that step ran.
:end
git status -sb | findstr /b "##"
pause
