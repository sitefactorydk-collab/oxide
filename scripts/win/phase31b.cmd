@echo off
chcp 65001 >nul
title Oxide - phase 31 follow-up (report dialog accounts, About layout)
cd /d "%~dp0..\.."
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0phase31b.ps1"
echo.
echo Logs: logs\check-summary.log, logs\commit-summary.log. Oxide starts in its own window.
pause
