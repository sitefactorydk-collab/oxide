@echo off
chcp 65001 >nul
title Oxide - Phase 49 fix
cd /d "%~dp0..\.."
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0phase49-fix.ps1"
echo.
echo Log: logs\commit-summary.log
pause
