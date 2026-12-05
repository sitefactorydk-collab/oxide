@echo off
chcp 65001 >nul
title Oxide - phase 28 (Plugins page)
cd /d "%~dp0..\.."
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0phase28.ps1"
echo.
echo Logs: logs\phase28-prep-summary.log, logs\check-summary.log, logs\commit-summary.log. Oxide starts in its own window.
pause
