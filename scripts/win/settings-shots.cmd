@echo off
chcp 65001 >nul
title Oxide - settings screenshots (light and dark)
cd /d "%~dp0..\.."
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0settings-shots.ps1"
echo.
pause
