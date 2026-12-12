$ErrorActionPreference = 'Stop'

$install = Join-Path $env:LOCALAPPDATA 'Vexnar'
$settings = Join-Path $env:APPDATA 'Vexnar'
$appExe = Join-Path $install 'app\Vexnar.exe'
$desktopLink = Join-Path ([Environment]::GetFolderPath('DesktopDirectory')) 'Vexnar.lnk'
$startLink = Join-Path ([Environment]::GetFolderPath('Programs')) 'Vexnar.lnk'
$uninstaller = Get-ChildItem 'E:\' -Filter '*Vexnar.exe' -File | Where-Object { $_.Name -ne 'Vexnar.exe' } | Select-Object -First 1

function Wait-AppWindow([int]$seconds) {
  $sw = [Diagnostics.Stopwatch]::StartNew()
  while ($sw.Elapsed.TotalSeconds -lt $seconds) {
    foreach ($p in (Get-Process -Name 'Vexnar' -ErrorAction SilentlyContinue)) {
      try {
        if ($p.MainModule.FileName -eq $appExe -and $p.MainWindowTitle) { return $p }
      } catch { }
    }
    Start-Sleep -Milliseconds 500
  }
  return $null
}

function Stop-App {
  Get-Process -Name 'Vexnar' -ErrorAction SilentlyContinue | ForEach-Object {
    try { if ($_.MainModule.FileName -eq $appExe) { Stop-Process -Id $_.Id -Force } } catch { }
  }
  $sw = [Diagnostics.Stopwatch]::StartNew()
  while ($sw.Elapsed.TotalSeconds -lt 60) {
    $left = Get-CimInstance Win32_Process -Filter "Name='mysqld.exe'" | Where-Object { $_.ExecutablePath -like "*$install*" }
    if (-not $left) { break }
    Start-Sleep -Milliseconds 500
  }
}

Write-Host "uninstaller: $($uninstaller.FullName)"
Write-Host "install before: $(Test-Path $install) / settings before: $(Test-Path $settings)"
if (Test-Path $install) { throw 'install already exists before test' }

$beforeBackups = @(Get-ChildItem "$env:USERPROFILE\Desktop" -Directory -Filter 'Vexnar-Backup-*' -ErrorAction SilentlyContinue | Select-Object -ExpandProperty FullName)

Write-Host '=== install from USB ==='
$sw = [Diagnostics.Stopwatch]::StartNew()
Start-Process -FilePath 'E:\Vexnar.exe' | Out-Null
$app = Wait-AppWindow 300
if (-not $app) { throw 'app did not start' }
"app window: $([math]::Round($sw.Elapsed.TotalSeconds,1))s"
$port = (Get-Content "$settings\settings.json" -Raw | ConvertFrom-Json).dbPort
"tables: $((& "$install\mysql\bin\mysql.exe" "--defaults-extra-file=$install\root.cnf" -h 127.0.0.1 -P $port -N -B -e "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='cosmetic_store';" 2>&1))"
"shortcuts: desktop=$(Test-Path $desktopLink) start=$(Test-Path $startLink)"

Write-Host '=== close app ==='
Stop-App
"mysqld stopped: $(-not (Get-CimInstance Win32_Process -Filter "Name='mysqld.exe'" | Where-Object { $_.ExecutablePath -like "*$install*" }))"

Write-Host '=== uninstall with backup ==='
$p = Start-Process -FilePath $uninstaller.FullName -ArgumentList '--backup', '--quiet' -PassThru -Wait
"uninstaller exit: $($p.ExitCode)"
"install removed: $(-not (Test-Path $install))"
"settings removed: $(-not (Test-Path $settings))"
"desktop shortcut removed: $(-not (Test-Path $desktopLink))"
"start shortcut removed: $(-not (Test-Path $startLink))"
"mysqld left: $([bool](Get-CimInstance Win32_Process -Filter "Name='mysqld.exe'" | Where-Object { $_.ExecutablePath -like "*$install*" }))"

$afterBackups = @(Get-ChildItem "$env:USERPROFILE\Desktop" -Directory -Filter 'Vexnar-Backup-*' -ErrorAction SilentlyContinue | Select-Object -ExpandProperty FullName)
$newBackups = @($afterBackups | Where-Object { $beforeBackups -notcontains $_ })
"new backup folders: $($newBackups.Count)"
if ($newBackups.Count -gt 0) {
  $b = $newBackups[0]
  "backup path: $b"
  Get-ChildItem $b -Recurse -File | ForEach-Object { "   {0,8:N1} KB  {1}" -f ($_.Length/1KB), $_.FullName.Substring($b.Length + 1) } | Select-Object -First 10
  $sql = Join-Path $b 'portable\vexnar-database.sql'
  "sql exists: $(Test-Path $sql) size: $(if (Test-Path $sql) { (Get-Item $sql).Length } else { 0 })"
  "data copied: $(Test-Path (Join-Path $b 'portable\data\mysql.ibd'))"
  "settings copied: $(Test-Path (Join-Path $b 'portable\settings.json'))"
  "stale pid file: $(Test-Path (Join-Path $b 'portable\data\auto.cnf')) / ibtmp: $(Test-Path (Join-Path $b 'portable\data\ibtmp1'))"
}

Write-Host '=== reinstall and clean without backup ==='
Start-Process -FilePath 'E:\Vexnar.exe' | Out-Null
$app2 = Wait-AppWindow 300
if (-not $app2) { throw 'app did not start on reinstall' }
Stop-App
$beforeClean = @(Get-ChildItem "$env:USERPROFILE\Desktop" -Directory -Filter 'Vexnar-Backup-*' -ErrorAction SilentlyContinue).Count
$p2 = Start-Process -FilePath $uninstaller.FullName -ArgumentList '--clean', '--quiet' -PassThru -Wait
"uninstaller exit: $($p2.ExitCode)"
"install removed: $(-not (Test-Path $install))"
"settings removed: $(-not (Test-Path $settings))"
$afterClean = @(Get-ChildItem "$env:USERPROFILE\Desktop" -Directory -Filter 'Vexnar-Backup-*' -ErrorAction SilentlyContinue).Count
"backup folders unchanged: $($beforeClean -eq $afterClean)"

"log tail:"
Get-Content (Join-Path $env:TEMP 'Vexnar-Uninstall.log') -Tail 12
