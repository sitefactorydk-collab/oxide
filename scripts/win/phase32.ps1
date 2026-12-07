# Phase 32: Settings reorganised (2026-12-07).
#  - 13 pages in four groups (sections.ts: pages with parts and keywords), search (Ctrl/Cmd+F),
#    old ids keep working (/settings/<old id> and /settings/<page>/<part> scroll to the part).
#  - Language moved to General, managed Python to Developer, Data & privacy's
#    "What leaves this computer"; Plugins opens /plugins.
#  - "Settings → X" texts updated in the app, Rust, Python, the extension, README and docs.
#  1. Stops a running dev app; regenerates the bindings (Rust doc comments changed; the
#     generator's changes go to logs\phase32-bindings.diff).
#  2. Every check (check.ps1).
#  3. Commits the changed files by name with logs\commit-msg-phase32.txt when green.
#  4. Starts the app for the manual check.
. "$PSScriptRoot\_common.ps1"
Get-Process -Name oxide, oxide-mcp-mock -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Get-NetTCPConnection -LocalPort 1420 -State Listen -ErrorAction SilentlyContinue |
  ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }

Start-Log 'phase32-prep'
Run 'bindings' 'npm run bindings'
cmd /c 'git diff --stat -- src/bindings/index.ts > logs\phase32-bindings.diff 2>&1'
cmd /c 'git diff -- src/bindings/index.ts >> logs\phase32-bindings.diff 2>&1'
End-Log
$prep = $script:Failures

& "$PSScriptRoot\check.ps1"
$checks = $LASTEXITCODE

$msg = Join-Path $Root 'logs\commit-msg-phase32.txt'
$paths = @(
  'PROGRESS.md', 'README.md', 'docs/RELEASING.md', 'docs/SECURITY.md',
  'crates', 'src-tauri/src', 'src', 'python', 'extension/src', 'extension/static',
  'scripts/win/phase32.cmd', 'scripts/win/phase32.ps1', 'scripts/win/README.md'
)
if ($prep -eq 0 -and $checks -eq 0 -and (Test-Path $msg)) {
  Start-Log 'commit'
  Run 'git add' ("git add -- " + ($paths -join ' '))
  Run 'git commit' "git commit -F `"$msg`""
  Run 'git log' 'git log --oneline -n 3'
  Run 'git status' 'git status --short'
  End-Log
  Write-Host 'All green and committed. Starting Oxide (close its window when done).' -ForegroundColor Green
} else {
  Write-Host 'Something failed: see logs\phase32-prep-summary.log and logs\check-summary.log. Not committed. Starting Oxide anyway.' -ForegroundColor Red
}
Start-Process -FilePath (Join-Path $PSScriptRoot 'dev.cmd')
