@echo off
chcp 65001 >nul
title Oxide - release v1.0.22
cd /d "%~dp0..\.."
rem Runs in the console (not redirected), so Git Credential Manager can open its GitHub sign-in.
rem Phases 46b-47 are committed; this checks and commits the search_files change, bumps the
rem version, and pushes all of it with the tag.
if not exist logs mkdir logs
echo.
echo == 1. Checks for the search_files change (fmt, clippy, oxide-agent tests)
cargo fmt --all --check
if errorlevel 1 goto failed
cargo clippy --workspace --all-targets -- -D warnings
if errorlevel 1 goto failed
cargo test -p oxide-agent
if errorlevel 1 goto failed
echo.
echo == 2. Commit search_files
git add crates/oxide-agent/src/tools/files.rs crates/oxide-agent/src/tools/shell.rs crates/oxide-agent/src/context.rs
git commit -F logs\commit-msg-search-files.txt
if errorlevel 1 goto failed
echo.
echo == 3. Commit the version bump (1.0.21 -^> 1.0.22)
git add src-tauri/tauri.conf.json package.json package-lock.json Cargo.toml Cargo.lock README.md PROGRESS.md scripts/win/release-1.0.22.cmd
git commit -F logs\commit-msg-release-1.0.22.txt
if errorlevel 1 goto failed
echo.
echo == 4. Push main (Phases 46b-47, video, search_files and the bump)
git push origin main
if errorlevel 1 goto failed
echo.
echo == 5. Tag v1.0.22 and push the tag (starts the Release workflow on GitHub)
git tag -a v1.0.22 -m "Oxide v1.0.22"
if errorlevel 1 goto failed
git push origin v1.0.22
if errorlevel 1 goto failed
echo.
echo Done. Watch it build: https://github.com/sitefactorydk-collab/oxide/actions
echo The draft release appears at: https://github.com/sitefactorydk-collab/oxide/releases
echo Release notes to paste into it: logs\release-notes-1.0.22.md
goto end
:failed
echo.
echo Something failed (exit code %errorlevel%). Nothing after that step ran.
:end
git status -sb | findstr /b "##"
pause
