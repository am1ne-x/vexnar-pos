$ErrorActionPreference = 'Stop'

$install = Join-Path $env:TEMP 'vx-usb-install'
$env:VEXNAR_INSTALL_DIR = $install
Remove-Item Env:VEXNAR_NO_SHORTCUTS -ErrorAction SilentlyContinue
$desktopLink = Join-Path ([Environment]::GetFolderPath('DesktopDirectory')) 'Vexnar.lnk'
$startLink = Join-Path ([Environment]::GetFolderPath('Programs')) 'Vexnar.lnk'
$appExe = Join-Path $install 'app\Vexnar.exe'

if (Test-Path $install) { Remove-Item $install -Recurse -Force }
Remove-Item $desktopLink, $startLink -Force -ErrorAction SilentlyContinue

$sw = [Diagnostics.Stopwatch]::StartNew()
$launcher = Start-Process -FilePath 'E:\Vexnar.exe' -PassThru
"launcher pid: $($launcher.Id) from E:"

$app = $null
while ($sw.Elapsed.TotalSeconds -lt 300) {
  foreach ($p in (Get-Process -Name 'Vexnar' -ErrorAction SilentlyContinue)) {
    try {
      if ($p.MainModule.FileName -eq $appExe -and $p.MainWindowTitle) { $app = $p; break }
    } catch { }
  }
  if ($app) { break }
  Start-Sleep -Milliseconds 500
}

if (-not $app) { throw 'app window did not appear from USB' }
"app window after $([math]::Round($sw.Elapsed.TotalSeconds,1))s: '$($app.MainWindowTitle)'"
"desktop shortcut: $(Test-Path $desktopLink)"
"start menu shortcut: $(Test-Path $startLink)"
if (Test-Path $desktopLink) {
  $shell = New-Object -ComObject WScript.Shell
  $link = $shell.CreateShortcut($desktopLink)
  "shortcut target: $($link.TargetPath)"
  "shortcut workdir: $($link.WorkingDirectory)"
}
"settings exists: $(Test-Path (Join-Path $env:APPDATA 'Vexnar\settings.json'))"
$settings = Get-Content (Join-Path $env:APPDATA 'Vexnar\settings.json') -Raw | ConvertFrom-Json
"db port: $($settings.dbPort)"

# close app and verify mysql stops
Get-Process -Name 'Vexnar' -ErrorAction SilentlyContinue | Where-Object { try { $_.MainModule.FileName -eq $appExe } catch { $false } } | Stop-Process -Force -ErrorAction SilentlyContinue
$sw2 = [Diagnostics.Stopwatch]::StartNew()
while ($sw2.Elapsed.TotalSeconds -lt 60) {
  $left = Get-CimInstance Win32_Process -Filter "Name='mysqld.exe'" | Where-Object { $_.ExecutablePath -like "*$install*" }
  if (-not $left) { break }
  Start-Sleep -Milliseconds 500
}
"mysql stopped: $(-not (Get-CimInstance Win32_Process -Filter "Name='mysqld.exe'" | Where-Object { $_.ExecutablePath -like "*$install*" }))"

# cleanup this USB test install and shortcuts
Remove-Item $desktopLink, $startLink -Force -ErrorAction SilentlyContinue
if (Test-Path $install) { Remove-Item $install -Recurse -Force }
if (Test-Path (Join-Path $env:APPDATA 'Vexnar')) { Remove-Item (Join-Path $env:APPDATA 'Vexnar') -Recurse -Force }
"cleanup done: install gone=$(-not (Test-Path $install)) shortcuts gone=$(-not (Test-Path $desktopLink))"
