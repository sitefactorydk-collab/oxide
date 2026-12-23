@echo off
chcp 65001 >nul
title Oxide - Model look
cd /d "%~dp0..\.."
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0model-look.ps1"
echo.
echo Logs: logs\model-look-prep-summary.log, logs\check-summary.log, logs\commit-summary.log.
echo Oxide starts in its own window.
pause
