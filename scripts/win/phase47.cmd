@echo off
chcp 65001 >nul
title Oxide - Phase 47
cd /d "%~dp0..\.."
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0phase47.ps1"
echo.
echo Logs: logs\phase47-prep-summary.log, logs\check-summary.log, logs\commit-summary.log.
echo Oxide starts in its own window. Reload the Oxide extension in chrome://extensions (0.1.16).
pause
