$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
Add-Type @'
using System;
using System.Runtime.InteropServices;
public class Win {
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
}
'@

$root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$install = Join-Path $env:TEMP 'vx-test-install'
$env:VEXNAR_INSTALL_DIR = $install
$env:VEXNAR_NO_SHORTCUTS = '1'

$sw = [Diagnostics.Stopwatch]::StartNew()
$launcher = Start-Process -FilePath (Join-Path $install 'Vexnar.exe') -PassThru
"launcher pid: $($launcher.Id)"

$app = $null
for ($i = 0; $i -lt 90; $i++) {
  $candidates = Get-Process -Name 'Vexnar' -ErrorAction SilentlyContinue | Where-Object {
    try { $_.MainModule.FileName -like "*$install*" } catch { $false }
  }
  if ($candidates) { $app = $candidates[0]; break }
  Start-Sleep -Seconds 1
}

if (-not $app) { throw 'app did not start' }
for ($i = 0; $i -lt 60; $i++) {
  $app.Refresh()
  if ($app.MainWindowTitle) { break }
  Start-Sleep -Seconds 1
}
"second run: app pid=$($app.Id) after $([math]::Round($sw.Elapsed.TotalSeconds,1))s title='$($app.MainWindowTitle)'"

Start-Sleep -Seconds 4
[Win]::ShowWindow($app.MainWindowHandle, 9) | Out-Null
[Win]::SetForegroundWindow($app.MainWindowHandle) | Out-Null
Start-Sleep -Seconds 2

$shot = Join-Path $env:TEMP 'vx-app.png'
$bounds = [Windows.Forms.Screen]::PrimaryScreen.Bounds
$bmp = New-Object Drawing.Bitmap $bounds.Width, $bounds.Height
$g = [Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen($bounds.Location, [Drawing.Point]::Empty, $bounds.Size)
$bmp.Save($shot, [Drawing.Imaging.ImageFormat]::Png)
$g.Dispose(); $bmp.Dispose()
"screenshot: $shot"

$mysql = Join-Path $install 'mysql\bin\mysql.exe'
$cnf = Join-Path $install 'root.cnf'
$settings = Get-Content (Join-Path $env:APPDATA 'Vexnar\settings.json') -Raw | ConvertFrom-Json
"port from settings: $($settings.dbPort)"

$tables = & $mysql "--defaults-extra-file=$cnf" -h 127.0.0.1 -P $settings.dbPort -N -B -e "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='cosmetic_store';" 2>&1
"tables: $tables"
$users = & $mysql "--defaults-extra-file=$cnf" -h 127.0.0.1 -P $settings.dbPort -N -B -e "SELECT username, role FROM cosmetic_store.users;" 2>&1
"users: $users"
$guards = & $mysql "--defaults-extra-file=$cnf" -h 127.0.0.1 -P $settings.dbPort -N -B -e "SELECT name FROM cosmetic_store.app_guards;" 2>&1
"guards: $guards"

$app.CloseMainWindow() | Out-Null
if (-not $app.WaitForExit(20000)) { Stop-Process -Id $app.Id -Force }
Start-Sleep -Seconds 4

$stillMysqld = Get-Process -Name 'mysqld' -ErrorAction SilentlyContinue | Where-Object {
  try { $_.MainModule.FileName -like "*$install*" } catch { $false }
}
"our mysqld still running: $([bool]$stillMysqld)"
"launcher exited: $($launcher.HasExited)"
"total second-run time: $([math]::Round($sw.Elapsed.TotalSeconds,1))s"
