@echo off
chcp 65001 >nul
title Oxide - Phase 48b
cd /d "%~dp0..\.."
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0phase48b.ps1"
echo.
echo Logs: logs\phase48b-prep-summary.log, logs\check-summary.log, logs\commit-summary.log.
echo Oxide starts in its own window.
pause
