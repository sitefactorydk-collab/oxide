@echo off
chcp 65001 >nul
title Oxide - Reply info
cd /d "%~dp0..\.."
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0reply-info.ps1"
echo.
echo Logs: logs\check-summary.log, logs\commit-summary.log.
echo Oxide starts in its own window.
pause
