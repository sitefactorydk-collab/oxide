@echo off
chcp 65001 >nul
title Oxide - phase 28b (connector catalogue)
cd /d "%~dp0..\.."
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0phase28b.ps1"
echo.
echo Logs: logs\phase28b-prep-summary.log, logs\check-summary.log, logs\commit-summary.log. Oxide starts in its own window.
pause
