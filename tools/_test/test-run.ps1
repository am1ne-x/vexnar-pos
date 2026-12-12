$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$delivery = Join-Path $root 'delivery'
$install = Join-Path $env:TEMP 'vx-test-install'
$log = Join-Path $install 'logs\launcher.log'

# نختبر من نسخة مؤقتة حتى لا نربط حزمة التسليم نفسها بهذا الحاسوب
$testUsb = Join-Path $env:TEMP 'vx-test-usb'
if (Test-Path -LiteralPath $testUsb) { Remove-Item -LiteralPath $testUsb -Recurse -Force }
Copy-Item -LiteralPath $delivery -Destination $testUsb -Recurse -Force

function Show-State([string]$tag) {
  Write-Host "---- $tag ----"
  if (Test-Path (Join-Path $install 'install-state.json')) { Get-Content (Join-Path $install 'install-state.json') -Raw }
  if (Test-Path $log) { Get-Content $log -Tail 12 }
}

if (Test-Path -LiteralPath $install) { Remove-Item -LiteralPath $install -Recurse -Force }
$settingsDir = Join-Path $env:APPDATA 'Vexnar'
if (Test-Path -LiteralPath $settingsDir) {
  Write-Host "WARNING: settings dir already exists: $settingsDir"
}

$env:VEXNAR_INSTALL_DIR = $install
$env:VEXNAR_NO_SHORTCUTS = '1'

$sw = [Diagnostics.Stopwatch]::StartNew()
$launcher = Start-Process -FilePath (Join-Path $testUsb 'Vexnar.exe') -PassThru
Write-Host "launcher pid: $($launcher.Id)"

$initialized = $false
for ($i = 0; $i -lt 240; $i++) {
  Start-Sleep -Seconds 1
  $stateFile = Join-Path $install 'install-state.json'
  if (Test-Path $stateFile) {
    try {
      $state = Get-Content $stateFile -Raw | ConvertFrom-Json
      if ($state.initialized) { $initialized = $true; break }
    } catch { }
  }
  if ($launcher.HasExited) { break }
}
"initialized: $initialized after $([math]::Round($sw.Elapsed.TotalSeconds,1))s"

$app = $null
for ($i = 0; $i -lt 90; $i++) {
  $candidates = Get-Process -Name 'Vexnar' -ErrorAction SilentlyContinue | Where-Object {
    try { $_.MainModule.FileName -like "*$install*" } catch { $false }
  }
  if ($candidates) { $app = $candidates[0]; break }
  Start-Sleep -Seconds 1
}
if ($app) {
  "app pid: $($app.Id)  started after $([math]::Round($sw.Elapsed.TotalSeconds,1))s"
  for ($i = 0; $i -lt 60; $i++) {
    $app.Refresh()
    if ($app.MainWindowTitle) { break }
    Start-Sleep -Seconds 1
  }
  "window title: '$($app.MainWindowTitle)'"
} else {
  "app process not found"
}

$mysqld = Get-Process -Name 'mysqld' -ErrorAction SilentlyContinue
"mysqld running: $([bool]$mysqld)"

if (Test-Path (Join-Path $settingsDir 'settings.json')) {
  "settings.json:"
  Get-Content (Join-Path $settingsDir 'settings.json') -Raw
}

Show-State 'state after first run'

if ($app) {
  Write-Host 'closing app to test mysql shutdown'
  $app.CloseMainWindow() | Out-Null
  if (-not $app.WaitForExit(15000)) { Stop-Process -Id $app.Id -Force }
  Start-Sleep -Seconds 5
  "mysqld after app close: $([bool](Get-Process -Name 'mysqld' -ErrorAction SilentlyContinue))"
  "launcher exited: $($launcher.HasExited)"
}

Show-State 'state after close'
