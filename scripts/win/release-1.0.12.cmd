@echo off
chcp 65001 >nul
title Oxide - release v1.0.12
cd /d "%~dp0..\.."
rem Runs in the console (not redirected), so Git Credential Manager can open its GitHub sign-in.
rem Phases 28, 28b and 28c are committed and pushed (1f4024d, df1c5d9, 0692e1a, 7a712c5, 255cae7).
echo.
echo == 1. Commit the version bump (1.0.11 -^> 1.0.12)
git add src-tauri/tauri.conf.json package.json package-lock.json Cargo.toml Cargo.lock README.md PROGRESS.md scripts/win/release-1.0.12.cmd
git commit -F logs\commit-msg-release-1.0.12.txt
if errorlevel 1 goto failed
echo.
echo == 2. Push main (the bump)
git push origin main
if errorlevel 1 goto failed
echo.
echo == 3. Tag v1.0.12 and push the tag (starts the Release workflow on GitHub)
git tag -a v1.0.12 -m "Oxide v1.0.12"
if errorlevel 1 goto failed
git push origin v1.0.12
if errorlevel 1 goto failed
echo.
echo Done. Watch it build: https://github.com/sitefactorydk-collab/oxide/actions
echo The draft release appears at: https://github.com/sitefactorydk-collab/oxide/releases
echo Release notes to paste into it: logs\release-notes-1.0.12.md
goto end
:failed
echo.
echo Something failed (exit code %errorlevel%). Nothing after that step ran.
:end
git status -sb | findstr /b "##"
pause
