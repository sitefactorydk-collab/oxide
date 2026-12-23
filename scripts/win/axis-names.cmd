@echo off
chcp 65001 >nul
title Oxide - Axis names
cd /d "%~dp0..\.."
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0axis-names.ps1"
echo.
echo Logs: logs\axis-names-prep-summary.log, logs\check-summary.log, logs\commit-summary.log.
echo Oxide starts in its own window.
pause
