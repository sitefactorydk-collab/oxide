@echo off
chcp 65001 >nul
title Oxide - release v1.0.18
cd /d "%~dp0..\.."
rem Runs in the console (not redirected), so Git Credential Manager can open its GitHub sign-in.
rem Phase 36 (b7f6d3c) and the reasoning-effort change (8b0a2e3, 54a4eb3) are committed; this pushes them with the bump.
echo.
echo == 1. Commit the version bump (1.0.17 -^> 1.0.18)
git add src-tauri/tauri.conf.json package.json package-lock.json Cargo.toml Cargo.lock README.md PLAN.md PROGRESS.md scripts/win/release-1.0.18.cmd
git commit -F logs\commit-msg-release-1.0.18.txt
if errorlevel 1 goto failed
echo.
echo == 2. Push main (the bump)
git push origin main
if errorlevel 1 goto failed
echo.
echo == 3. Tag v1.0.18 and push the tag (starts the Release workflow on GitHub)
git tag -a v1.0.18 -m "Oxide v1.0.18"
if errorlevel 1 goto failed
git push origin v1.0.18
if errorlevel 1 goto failed
echo.
echo Done. Watch it build: https://github.com/sitefactorydk-collab/oxide/actions
echo The draft release appears at: https://github.com/sitefactorydk-collab/oxide/releases
echo Release notes to paste into it: logs\release-notes-1.0.18.md
goto end
:failed
echo.
echo Something failed (exit code %errorlevel%). Nothing after that step ran.
:end
git status -sb | findstr /b "##"
pause
