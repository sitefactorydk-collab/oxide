@echo off
chcp 65001 >nul
title Oxide - Model front
cd /d "%~dp0..\.."
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0model-front.ps1"
echo.
echo Logs: logs\model-front-prep-summary.log, logs\check-summary.log, logs\commit-summary.log.
echo Oxide starts in its own window.
pause
