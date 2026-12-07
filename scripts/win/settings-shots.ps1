# Phase 32b: screenshots of every Settings page in light and dark, for the record
# (docs\ui-parity\settings\<theme>-<page>.png). Oxide must be running (dev.cmd or installed).
# Each page is opened with its oxide://settings/<page> link and Oxide's window is captured.
# Only the top of long pages fits the window. Then commits the pictures when asked.
. "$PSScriptRoot\_common.ps1"
Add-Type -AssemblyName System.Drawing
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class OxShot {
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int cmd);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("dwmapi.dll")] public static extern int DwmGetWindowAttribute(IntPtr h, int attr, out RECT r, int size);
}
'@
[OxShot]::SetProcessDPIAware() | Out-Null

$pages = 'general', 'appearance', 'accounts', 'models', 'capabilities', 'permissions', 'memory',
  'desktop', 'usage', 'data', 'developer', 'about'
$out = Join-Path $Root 'docs\ui-parity\settings'
New-Item -ItemType Directory -Force -Path $out | Out-Null

function Get-OxideWindow {
  Get-Process -Name oxide -ErrorAction SilentlyContinue |
    Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1
}

function Save-Window([IntPtr]$h, [string]$file) {
  [OxShot]::ShowWindow($h, 9) | Out-Null   # restore if minimized
  [OxShot]::SetForegroundWindow($h) | Out-Null
  Start-Sleep -Milliseconds 400
  $r = New-Object OxShot+RECT
  [OxShot]::DwmGetWindowAttribute($h, 9, [ref]$r, 16) | Out-Null  # extended frame bounds
  $w = $r.Right - $r.Left; $hgt = $r.Bottom - $r.Top
  $bmp = New-Object System.Drawing.Bitmap $w, $hgt
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.CopyFromScreen($r.Left, $r.Top, 0, 0, $bmp.Size)
  $bmp.Save($file, [System.Drawing.Imaging.ImageFormat]::Png)
  $g.Dispose(); $bmp.Dispose()
}

$proc = Get-OxideWindow
if (-not $proc) {
  Write-Host 'Oxide is not running with a window. Start it (scripts\win\dev.cmd), then run this again.' -ForegroundColor Red
  exit 1
}

foreach ($theme in 'light', 'dark') {
  Write-Host ''
  Write-Host "In Oxide, open Settings - Appearance and pick the $theme theme (the sun or moon button)." -ForegroundColor Yellow
  Read-Host 'Then press Enter here'
  foreach ($page in $pages) {
    Start-Process "oxide://settings/$page"
    Start-Sleep -Milliseconds 1800
    $proc = Get-OxideWindow
    if (-not $proc) { Write-Host 'Oxide closed; stopping.' -ForegroundColor Red; exit 1 }
    $file = Join-Path $out "$theme-$page.png"
    Save-Window $proc.MainWindowHandle $file
    Write-Host "  saved $theme-$page.png"
  }
}

Write-Host ''
Write-Host "24 pictures in docs\ui-parity\settings. Have a look; delete any that caught something else." -ForegroundColor Green
$answer = Read-Host 'Commit them now? (y/n)'
if ($answer -eq 'y') {
  Start-Log 'commit'
  Run 'git add' 'git add -- docs/ui-parity/settings'
  Run 'git commit' 'git commit -m "phase 32b: settings screenshots (light and dark)"'
  Run 'git log' 'git log --oneline -n 2'
  End-Log
}
