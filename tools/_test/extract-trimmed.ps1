$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem

$base = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$zipPath = Join-Path $base 'vendor\mysql\mysql-8.0.46-winx64.zip'
$dest = Join-Path $PSScriptRoot 'mysql'
$root = 'mysql-8.0.46-winx64/'

if (Test-Path -LiteralPath $dest) { Remove-Item -LiteralPath $dest -Recurse -Force }
New-Item -ItemType Directory -Path $dest -Force | Out-Null

$include = @(
  '^bin/(mysqld|mysql|mysqladmin)\.exe$',
  '^bin/[^/]+\.dll$',
  '^share/',
  '^lib/libmysql\.dll$',
  '^lib/private/',
  '^LICENSE$'
)

$z = [IO.Compression.ZipFile]::OpenRead($zipPath)
$count = 0
$bytes = 0
foreach ($e in $z.Entries) {
  $rel = $e.FullName.Substring($root.Length)
  if ($e.FullName.EndsWith('/')) { continue }
  if ($rel -match '-debug\.dll$') { continue }
  $match = $false
  foreach ($p in $include) { if ($rel -match $p) { $match = $true; break } }
  if (-not $match) { continue }
  $target = Join-Path $dest ($rel -replace '/', '\')
  $dir = Split-Path -Parent $target
  if (-not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
  [IO.Compression.ZipFileExtensions]::ExtractToFile($e, $target, $true)
  $count++
  $bytes += $e.Length
}
$z.Dispose()

foreach ($dll in 'msvcp140.dll','vcruntime140.dll','vcruntime140_1.dll') {
  Copy-Item -LiteralPath (Join-Path $env:SystemRoot "System32\$dll") -Destination (Join-Path $dest "bin\$dll") -Force
}

"extracted $count files, $([math]::Round($bytes/1MB,1)) MB -> $dest"
