@echo off
chcp 65001 >nul
title Oxide - Phase 54b save to project fixes
cd /d "%~dp0..\.."
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0phase54b-reference-fixes.ps1"
echo.
echo Logs: logs\check-summary.log, logs\commit-summary.log.
echo Oxide starts in its own window.
pause
