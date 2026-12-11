@echo off
chcp 65001 >nul
title Oxide - model benchmark
cd /d "%~dp0..\..\benchmark"
rem The model benchmark (benchmark\README.md). Double-click, then pick a number.

:menu
echo.
echo ==================== Oxide model benchmark ====================
echo   1  Start a new run   (fresh test files; then type Begin in a new chat)
echo   2  Score the run     (after the model says "Benchmark finished.")
echo   3  Leaderboard       (all scored runs)
echo   4  Open the results folder
echo   5  Quit
echo ===============================================================
choice /c 12345 /n /m "Pick 1-5: "
if errorlevel 5 goto end
if errorlevel 4 goto open
if errorlevel 3 goto report
if errorlevel 2 goto score
if errorlevel 1 goto reset

:reset
python bench.py reset
if errorlevel 1 goto failed
echo.
echo Now in Oxide: open the benchmark project, start a NEW chat, pick the model,
echo type  Begin  and press Enter. Come back here and pick 2 when it has finished.
goto menu

:score
echo.
echo Give this model a name for the leaderboard, e.g.  gemma3-12b q4 32k
echo (use the same name every time you test the same model; Enter = the model's own id)
set "LABEL="
set /p "LABEL=Name: "
if defined LABEL (python bench.py score --label "%LABEL%") else (python bench.py score)
if errorlevel 1 goto failed
goto menu

:report
python bench.py report
if errorlevel 1 goto failed
start "" "results\LEADERBOARD.md"
goto menu

:open
if not exist results mkdir results
start "" explorer "results"
goto menu

:failed
echo.
echo Something went wrong (exit code %errorlevel%). Copy the text above and send it to Claude.
goto menu

:end
