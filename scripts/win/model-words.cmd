@echo off
chcp 65001 >nul
title Oxide - Model words
cd /d "%~dp0..\.."
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0model-words.ps1"
echo.
echo Logs: logs\model-words-prep-summary.log, logs\check-summary.log, logs\commit-summary.log.
echo Oxide starts in its own window.
pause
