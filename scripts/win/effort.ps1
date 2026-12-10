# Reasoning effort (2026-12-10, the user's requests):
#  - reasoning_effort for every provider that takes it (Strata, LM Studio, other
#    OpenAI-compatible services: gpt-oss, Qwen 3.8, Gemini), top-level in the request;
#  - per-model effort levels in Settings -> Models (Automatic / none / a set);
#  - Strata's readable model names and picture support from its model list;
#  - Effort moved into the model picker (pill shows the level; "Thinking disabled" first),
#    the separate Thinking and Effort buttons removed (ReasoningControls.tsx deleted).
# Runs every check (bindings regenerated), commits the files by name with
# logs\commit-msg-effort.txt when green, then starts the app.
. "$PSScriptRoot\_common.ps1"
Get-Process -Name oxide, oxide-mcp-mock -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Get-NetTCPConnection -LocalPort 1420 -State Listen -ErrorAction SilentlyContinue |
  ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }

# The thinking switch and effort button moved into the model picker: remove the old file
# before the checks (the type check would still compile it).
if (Test-Path 'src/features/composer/ReasoningControls.tsx') {
  git rm -q -f -- src/features/composer/ReasoningControls.tsx
}
& "$PSScriptRoot\check.ps1"
$checks = $LASTEXITCODE

$msg = Join-Path $Root 'logs\commit-msg-effort.txt'
$paths = @(
  'PROGRESS.md',
  'crates/oxide-core/src/lib.rs',
  'crates/oxide-core/src/settings.rs',
  'crates/oxide-llm/src/openai.rs',
  'crates/oxide-llm/src/capabilities.rs',
  'crates/oxide-agent/src/context.rs',
  'crates/oxide-agent/src/registry.rs',
  'src/bindings/index.ts',
  'src/stores/ui.ts',
  'src/features/models/models.ts',
  'src/features/models/ModelsSection.tsx',
  'src/features/composer/Composer.tsx',
  'src/features/composer/ModelPicker.tsx',
  'src/features/composer/EffortMenu.tsx',
  'src/features/composer/reasoning.ts',
  'src/features/workspace/SessionPanel.tsx',
  'src/features/settings/queries.ts',
  'src/features/chat/ChatPhase4.test.tsx',
  'src/features/chat/ChatStreaming.test.tsx',
  'src/test/fakeBackend.ts',
  'scripts/win/effort.cmd',
  'scripts/win/effort.ps1'
)
if ($checks -eq 0 -and (Test-Path $msg)) {
  Start-Log 'commit'
  Run 'git add' ("git add -A -- " + ($paths -join ' '))
  Run 'git commit' "git commit -F `"$msg`""
  Run 'git log' 'git log --oneline -n 3'
  Run 'git status' 'git status --short'
  End-Log
  Write-Host 'All green and committed. Starting Oxide (close its window when done).' -ForegroundColor Green
} else {
  Write-Host 'Something failed: see logs\check-summary.log. Not committed. Starting Oxide anyway.' -ForegroundColor Red
}
Start-Process -FilePath (Join-Path $PSScriptRoot 'dev.cmd')
