@echo off
chcp 65001 >nul
title Oxide - search_files fix + benchmark kit
cd /d "%~dp0..\.."
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0search-fix.ps1"
echo.
echo Logs: logs\check-summary.log, logs\commit-summary.log, logs\benchmark-selftest.log. Oxide starts in its own window.
pause
