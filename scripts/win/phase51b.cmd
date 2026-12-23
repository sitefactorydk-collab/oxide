@echo off
chcp 65001 >nul
title Oxide - Phase 51b
cd /d "%~dp0..\.."
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0phase51b.ps1"
echo.
echo Logs: logs\phase51b-prep-summary.log, logs\check-summary.log, logs\commit-summary.log.
echo Oxide starts in its own window.
pause
