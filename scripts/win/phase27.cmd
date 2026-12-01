@echo off
chcp 65001 >nul
title Oxide - phase 27 (skills and agent runs in Utility Apps)
cd /d "%~dp0..\.."
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0phase27.ps1"
echo.
echo Logs: logs\phase27-prep-summary.log, logs\check-summary.log, logs\commit-summary.log. Oxide starts in its own window.
pause
