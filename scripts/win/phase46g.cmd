@echo off
chcp 65001 >nul
title Oxide - Phase 46g
cd /d "%~dp0..\.."
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0phase46g.ps1"
echo.
echo Logs: logs\phase46g-prep-summary.log, logs\check-summary.log, logs\commit-summary.log.
echo Oxide starts in its own window. Reload the Oxide extension in chrome://extensions (0.1.14).
pause
