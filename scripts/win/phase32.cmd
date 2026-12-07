@echo off
chcp 65001 >nul
title Oxide - phase 32 (settings reorganised)
cd /d "%~dp0..\.."
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0phase32.ps1"
echo.
echo Logs: logs\phase32-prep-summary.log, logs\check-summary.log, logs\commit-summary.log. Oxide starts in its own window.
pause
