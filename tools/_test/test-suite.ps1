$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

$root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$delivery = Join-Path $root 'delivery'
$install = Join-Path $env:TEMP 'vx-test-install'
$appDir = Join-Path $install 'app'
$appExe = Join-Path $appDir 'Vexnar.exe'
$settingsFile = Join-Path $env:APPDATA 'Vexnar\settings.json'

# نختبر من نسخة مؤقتة حتى لا نربط حزمة التسليم نفسها بهذا الحاسوب
$testUsb = Join-Path $env:TEMP 'vx-test-usb'
if (Test-Path -LiteralPath $testUsb) { Remove-Item -LiteralPath $testUsb -Recurse -Force }
Copy-Item -LiteralPath $delivery -Destination $testUsb -Recurse -Force

$env:VEXNAR_INSTALL_DIR = $install
$env:VEXNAR_NO_SHORTCUTS = '1'

function Get-OurApp {
  $candidates = Get-Process -Name 'Vexnar' -ErrorAction SilentlyContinue
  foreach ($p in $candidates) {
    try {
      $path = $p.MainModule.FileName
      if ($path -and ($path.ToLower() -eq $appExe.ToLower()) -and $p.MainWindowTitle) { return $p }
    } catch { }
  }
  return $null
}

function Stop-OurApp {
  Get-Process -Name 'Vexnar' -ErrorAction SilentlyContinue | ForEach-Object {
    try {
      if ($_.MainModule.FileName -and ($_.MainModule.FileName.ToLower() -eq $appExe.ToLower())) {
        Stop-Process -Id $_.Id -Force -ErrorAction SilentlyContinue
      }
    } catch { }
  }
  Start-Sleep -Seconds 2
}

function Wait-AppWindow([int]$seconds) {
  $sw = [Diagnostics.Stopwatch]::StartNew()
  while ($sw.Elapsed.TotalSeconds -lt $seconds) {
    $app = Get-OurApp
    if ($app) {
      $app.Refresh()
      if ($app.MainWindowTitle) { return @{ Process = $app; Seconds = [math]::Round($sw.Elapsed.TotalSeconds, 1) } }
    }
    Start-Sleep -Milliseconds 500
  }
  return @{ Process = (Get-OurApp); Seconds = -1 }
}

function Get-OurMysql {
  Get-CimInstance Win32_Process -Filter "Name='mysqld.exe'" | Where-Object {
    $_.ExecutablePath -and ($_.ExecutablePath.ToLower() -like "*$install*")
  }
}

function Wait-MysqlStopped([int]$seconds) {
  $sw = [Diagnostics.Stopwatch]::StartNew()
  while ($sw.Elapsed.TotalSeconds -lt $seconds) {
    if (-not (Get-OurMysql)) { return $true }
    Start-Sleep -Milliseconds 500
  }
  return $false
}

function Stop-OurApp {
  Get-Process -Name 'Vexnar' -ErrorAction SilentlyContinue | ForEach-Object {
    try {
      if ($_.MainModule.FileName -and ($_.MainModule.FileName.ToLower() -eq $appExe.ToLower())) {
        Stop-Process -Id $_.Id -Force -ErrorAction SilentlyContinue
      }
    } catch { }
  }
  Start-Sleep -Seconds 2
}

function Get-Port {
  $settings = Get-Content $settingsFile -Raw | ConvertFrom-Json
  return [int]$settings.dbPort
}

function Query([string]$sql) {
  $port = Get-Port
  & (Join-Path $install 'mysql\bin\mysql.exe') "--defaults-extra-file=$install\root.cnf" -h 127.0.0.1 -P $port -N -B -e $sql 2>&1
}

Write-Host '=== cleanup ==='
Get-Process -Name Vexnar -ErrorAction SilentlyContinue | Where-Object { try { $_.MainModule.FileName -like "*$install*" } catch { $false } } | Stop-Process -Force -ErrorAction SilentlyContinue
$ours = Get-OurMysql
if ($ours) {
  & (Join-Path $install 'mysql\bin\mysqladmin.exe') "--defaults-extra-file=$install\root.cnf" shutdown 2>&1 | Out-Null
  Start-Sleep -Seconds 3
}
$ours = Get-OurMysql
if ($ours) { $ours | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue } }
if (Test-Path -LiteralPath $install) { Remove-Item -LiteralPath $install -Recurse -Force }
if (Test-Path -LiteralPath (Split-Path -Parent $settingsFile)) { Remove-Item -LiteralPath (Split-Path -Parent $settingsFile) -Recurse -Force }
Start-Sleep -Seconds 1

Write-Host '=== test 1: first run from USB delivery ==='
$sw = [Diagnostics.Stopwatch]::StartNew()
$launcher = Start-Process -FilePath (Join-Path $testUsb 'Vexnar.exe') -PassThru
$result = Wait-AppWindow 300
"first-run app window: $($result.Seconds)s (total $([math]::Round($sw.Elapsed.TotalSeconds,1))s)"
if (-not $result.Process) { throw 'first run: app window did not appear' }
"port: $(Get-Port)"
"tables: $(Query "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='cosmetic_store';")"
"users: $(Query 'SELECT username FROM cosmetic_store.users;')"
"our mysqld count: $((Get-OurMysql | Measure-Object).Count)"
$connections = netstat -ano | Select-String ":$([string](Get-Port))\s" | Select-String 'ESTABLISHED'
"app->db established connections: $($connections.Count)"

Write-Host '=== test 2: force close app, launcher must stop mysql ==='
Stop-OurApp
$stopped = Wait-MysqlStopped 60
"mysql stopped after app close: $stopped"
"launcher exited: $($launcher.HasExited)"

Write-Host '=== test 3: second run from installed launcher ==='
$sw = [Diagnostics.Stopwatch]::StartNew()
$launcher2 = Start-Process -FilePath (Join-Path $install 'Vexnar.exe') -PassThru
$result2 = Wait-AppWindow 180
"second-run app window: $($result2.Seconds)s (total $([math]::Round($sw.Elapsed.TotalSeconds,1))s)"
"our mysqld count: $((Get-OurMysql | Measure-Object).Count)"
Stop-OurApp
$stopped2 = Wait-MysqlStopped 60
"mysql stopped after second close: $stopped2"
"launcher2 exited: $($launcher2.HasExited)"

Write-Host '=== test 4: port 3307 occupied ==='
$job = Start-Job -ScriptBlock {
  $listener = New-Object System.Net.Sockets.TcpListener([System.Net.IPAddress]::Loopback, 3307)
  $listener.Start()
  Start-Sleep -Seconds 240
  $listener.Stop()
}
Start-Sleep -Seconds 3
"netstat on 3307 before launcher: $((netstat -ano | Select-String ':3307\s' | Select-String 'LISTENING').Count)"
$sw = [Diagnostics.Stopwatch]::StartNew()
$launcher3 = Start-Process -FilePath (Join-Path $install 'Vexnar.exe') -PassThru
$result3 = Wait-AppWindow 240
"conflict-run app window: $($result3.Seconds)s (total $([math]::Round($sw.Elapsed.TotalSeconds,1))s)"
"port after conflict: $(Get-Port)"
"tables on new port: $(Query "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='cosmetic_store';")"
Stop-OurApp
$stopped3 = Wait-MysqlStopped 60
"mysql stopped: $stopped3"
Stop-Job $job -ErrorAction SilentlyContinue
Remove-Job $job -ErrorAction SilentlyContinue

Write-Host '=== done ==='
