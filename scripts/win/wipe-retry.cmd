@echo off
chcp 65001 >nul
title Oxide - Delete all data retries (CI fix)
cd /d "%~dp0..\.."
rem Runs in the console, so Git Credential Manager can open its GitHub sign-in for the push.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0wipe-retry.ps1"
echo.
echo Logs: logs\check-summary.log, logs\commit-summary.log. CI: https://github.com/sitefactorydk-collab/oxide/actions
pause
