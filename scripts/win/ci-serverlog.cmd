@echo off
chcp 65001 >nul
title Oxide - commit the smoke test's server.log
cd /d "%~dp0..\.."
rem Runs in the console, so Git Credential Manager can open its GitHub sign-in.
echo.
echo == 1. Commit .gitignore's exception and the fixture
git add .gitignore PROGRESS.md scripts/win/ci-serverlog.cmd crates/oxide-agent/tests/data/benchmark/smoke/workspace/data/server.log
git commit -F logs\commit-msg-ci-serverlog.txt
if errorlevel 1 goto failed
echo.
echo == 2. Push main (CI runs again; the smoke test should pass now)
git push origin main
if errorlevel 1 goto failed
echo.
echo Done. Watch CI: https://github.com/sitefactorydk-collab/oxide/actions
goto end
:failed
echo.
echo Something failed (exit code %errorlevel%). Nothing after that step ran.
:end
git status -sb | findstr /b "##"
pause
