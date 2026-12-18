@echo off
chcp 65001 >nul
title Oxide - Phase 48
cd /d "%~dp0..\.."
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0phase48.ps1"
echo.
echo Logs: logs\phase48-prep-summary.log, logs\check-summary.log, logs\commit-summary.log.
echo Oxide starts in its own window.
pause
