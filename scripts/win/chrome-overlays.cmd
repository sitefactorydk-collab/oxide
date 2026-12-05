@echo off
chcp 65001 >nul
title Oxide - Chrome overlays
cd /d "%~dp0..\.."
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0chrome-overlays.ps1"
echo.
echo Logs: logs\check-summary.log, logs\commit-summary.log. Reload the extension in chrome://extensions.
pause
