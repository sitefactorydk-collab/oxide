@echo off
chcp 65001 >nul
title Oxide - agent result json
cd /d "%~dp0..\.."
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0agent-json.ps1"
echo.
echo Logs: logs\agent-json-prep-summary.log, logs\check-summary.log, logs\commit-summary.log. Oxide starts in its own window.
pause
