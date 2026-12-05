@echo off
chcp 65001 >nul
title Oxide - phase 28c (plugin bundles and marketplaces)
cd /d "%~dp0..\.."
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0phase28c.ps1"
echo.
echo Logs: logs\phase28c-prep-summary.log, logs\check-summary.log, logs\commit-summary.log. Oxide starts in its own window.
pause
