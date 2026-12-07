@echo off
chcp 65001 >nul
title Oxide - phase 31 (bug reports and feature requests)
cd /d "%~dp0..\.."
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0phase31.ps1"
echo.
echo Logs: logs\phase31-prep-summary.log, logs\check-summary.log, logs\commit-summary.log. Oxide starts in its own window.
pause
