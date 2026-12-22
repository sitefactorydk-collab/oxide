@echo off
chcp 65001 >nul
title Oxide - Phase 50b
cd /d "%~dp0..\.."
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0phase50b.ps1"
echo.
echo Logs: logs\phase50b-summary.log, logs\dev.log.
echo Oxide starts in its own window.
pause
