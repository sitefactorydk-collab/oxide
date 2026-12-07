@echo off
chcp 65001 >nul
title Oxide - phase 30 (messages while the AI is working)
cd /d "%~dp0..\.."
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0phase30.ps1"
echo.
echo Logs: logs\phase30-prep-summary.log, logs\check-summary.log, logs\commit-summary.log. Oxide starts in its own window.
pause
