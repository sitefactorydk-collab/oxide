@echo off
chcp 65001 >nul
title Oxide - phase 32b (settings pages as rows)
cd /d "%~dp0..\.."
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0phase32b.ps1"
echo.
echo Logs: logs\check-summary.log, logs\commit-summary.log. Oxide starts in its own window.
echo When it is open: double-click scripts\win\settings-shots.cmd for the light and dark screenshots.
pause
