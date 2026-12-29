# Phase 57b: skills that come with Oxide (2026-12-29).
#  1. Stops a running dev app. 2. Every check.
#  3. Commits when green. 4. Starts the app.
. "$PSScriptRoot\_common.ps1"
Get-Process -Name oxide, oxide-mcp-mock -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Get-NetTCPConnection -LocalPort 1420 -State Listen -ErrorAction SilentlyContinue |
  ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }

Set-Location $Root

& "$PSScriptRoot\check.ps1"
$checks = $LASTEXITCODE

$msg = Join-Path $Root 'logs\commit-msg-phase57b.txt'
$paths = @(
  'PROGRESS.md',
  'crates/oxide-agent/skills/web-research/SKILL.md',
  'crates/oxide-agent/skills/youtube-transcript/SKILL.md',
  'crates/oxide-agent/src/context.rs',
  'crates/oxide-agent/src/plugins.rs',
  'crates/oxide-agent/src/plugins_tests.rs',
  'crates/oxide-agent/src/skills.rs',
  'crates/oxide-core/src/extension.rs',
  'docs/FEATURES.md',
  'docs/guide/plugins.md',
  'scripts/win/phase57b.cmd',
  'scripts/win/phase57b.ps1',
  'src-tauri/src/state.rs',
  'src/bindings/index.ts',
  'src/features/extensions/SkillsSection.tsx',
  'src/features/plugins/Plugins.test.tsx',
  'src/test/fakeExtensions.ts',
  'src/test/fakePlugins.ts'
)
if ($checks -eq 0 -and (Test-Path $msg)) {
  Start-Log 'commit'
  Run 'git add' ("git add -- " + ($paths -join ' '))
  Run 'git commit' "git commit -F `"$msg`""
  Run 'git log' 'git log --oneline -n 3'
  Run 'git status' 'git status --short'
  End-Log
  Write-Host 'All green and committed. Starting Oxide (close its window when done).' -ForegroundColor Green
} else {
  Write-Host 'Something failed: see logs\check-summary.log. Not committed. Starting Oxide anyway.' -ForegroundColor Red
}
Start-Process -FilePath (Join-Path $PSScriptRoot 'dev.cmd')
