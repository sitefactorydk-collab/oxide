@echo off
chcp 65001 >nul
title Oxide - phase 29 (Utility Apps on GitHub)
cd /d "%~dp0..\.."
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0phase29.ps1"
echo.
echo Logs: logs\phase29-prep-summary.log, logs\check-summary.log, logs\commit-summary.log. Oxide starts in its own window.
pause
