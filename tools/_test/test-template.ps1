$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem

$base = $PSScriptRoot
$project = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$mysqlDir = Join-Path $base 'mysql'
$dataDir = Join-Path $base 'data'
$port = 3399

if (Test-Path -LiteralPath $dataDir) { Remove-Item -LiteralPath $dataDir -Recurse -Force }
New-Item -ItemType Directory -Path $dataDir -Force | Out-Null
[IO.Compression.ZipFile]::ExtractToDirectory((Join-Path $project 'vendor\mysql\data-template.zip'), $dataDir)

$ini = Join-Path $base 'my.ini'
$iniText = @"
[mysqld]
basedir=$($mysqlDir -replace '\\','/')
datadir=$($dataDir -replace '\\','/')
port=$port
bind-address=127.0.0.1
skip-log-bin
performance_schema=OFF
character-set-server=utf8mb4
collation-server=utf8mb4_unicode_ci
shared-memory=OFF
"@
Set-Content -LiteralPath $ini -Value $iniText -Encoding ASCII

$log = Join-Path $base 'mysqld.out.log'
if (Test-Path $log) { Remove-Item $log -Force }

$p = Start-Process -FilePath (Join-Path $mysqlDir 'bin\mysqld.exe') `
  -ArgumentList @("--defaults-file=$ini", '--console') `
  -RedirectStandardOutput $log -RedirectStandardError (Join-Path $base 'mysqld.err.log') `
  -PassThru -WindowStyle Hidden

$ready = $false
for ($i = 0; $i -lt 60; $i++) {
  Start-Sleep -Milliseconds 1000
  $c = New-Object System.Net.Sockets.TcpClient
  try { $c.Connect('127.0.0.1', $port); $ready = $true; $c.Close(); break } catch { $c.Close() }
  if ($p.HasExited) { break }
}

"mysqld exited: $($p.HasExited)  ready: $ready  pid: $($p.Id)"

if ($ready) {
  $mysql = Join-Path $mysqlDir 'bin\mysql.exe'
  $out = & $mysql -h 127.0.0.1 -P $port -u root --connect-timeout=5 -N -B -e "SELECT CURRENT_USER(), VERSION();" 2>&1
  "root-no-password query: $out"
  $out2 = & $mysql -h 127.0.0.1 -P $port -u root --connect-timeout=5 -N -B -e "SELECT user, host, plugin FROM mysql.user;" 2>&1
  "users: $out2"
  & $mysql -h 127.0.0.1 -P $port -u root -e "SHUTDOWN;" 2>&1 | Out-Null
  Start-Sleep -Seconds 2
} else {
  "--- error log tail ---"
  Get-Content (Join-Path $dataDir 'error.log') -ErrorAction SilentlyContinue -Tail 25
  if (-not $p.HasExited) { Stop-Process -Id $p.Id -Force }
}
