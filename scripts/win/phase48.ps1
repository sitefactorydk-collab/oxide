# Phase 48 (2026-12-18): File tools that make commands unnecessary. read_file sums up glTF
# models (.glb, .gltf; raw: true gives the JSON), gives image sizes and close-ups (region,
# scale), always gives the line count and takes tail; search_files takes regex: true and
# lists line counts; list_dir shows dates; a new copy_file copies files and folders.
#  1. Stops a running dev app; regenerates the bindings.
#  2. Every check (check.ps1).
#  3. Commits the phase's files by name with logs\commit-msg-phase48.txt when green.
#  4. Starts the app.
. "$PSScriptRoot\_common.ps1"
Get-Process -Name oxide, oxide-mcp-mock -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Get-NetTCPConnection -LocalPort 1420 -State Listen -ErrorAction SilentlyContinue |
  ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }

Start-Log 'phase48-prep'
Run 'bindings' 'npm run bindings'
End-Log
$prep = $script:Failures

& "$PSScriptRoot\check.ps1"
$checks = $LASTEXITCODE

$msg = Join-Path $Root 'logs\commit-msg-phase48.txt'
$paths = @(
  'PLAN.md', 'PROGRESS.md',
  'crates/oxide-core/src/workspace.rs',
  'crates/oxide-agent/src/chat.rs', 'crates/oxide-agent/src/context.rs',
  'crates/oxide-agent/src/permissions.rs',
  'crates/oxide-agent/src/tools/files.rs', 'crates/oxide-agent/src/tools/gltf.rs',
  'crates/oxide-agent/src/tools/mod.rs', 'crates/oxide-agent/src/tools/python.rs',
  'crates/oxide-agent/src/tools/shell.rs',
  'src/bindings/index.ts',
  'src/features/tools/toolGroups.ts', 'src/features/tools/toolView.ts',
  'src/features/workspace/Workspace.test.tsx',
  'src/i18n/da.ts', 'src/i18n/en.ts',
  'scripts/win/phase48.cmd', 'scripts/win/phase48.ps1'
)
if ($prep -eq 0 -and $checks -eq 0 -and (Test-Path $msg)) {
  Start-Log 'commit'
  Run 'git add' ("git add -A -- " + ($paths -join ' '))
  Run 'git commit' "git commit -F `"$msg`""
  Run 'git log' 'git log --oneline -n 3'
  Run 'git status' 'git status --short'
  End-Log
  Write-Host 'All green and committed. Starting Oxide (close its window when done).' -ForegroundColor Green
} else {
  Write-Host 'Something failed: see logs\phase48-prep-summary.log and logs\check-summary.log. Not committed. Starting Oxide anyway.' -ForegroundColor Red
}
Start-Process -FilePath (Join-Path $PSScriptRoot 'dev.cmd')
