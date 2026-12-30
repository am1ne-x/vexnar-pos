$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem

$root = Split-Path -Parent $PSScriptRoot
$dist = Join-Path $root 'dist\win-unpacked'
$delivery = Join-Path $root 'delivery'
$old = Join-Path $root 'delivery-old-2026-11-24'
$work = Join-Path $root 'tools\_build'
$launcherDir = Join-Path $root 'tools\launcher'
$launcherExe = Join-Path $launcherDir 'Vexnar.exe'
$staticDir = Join-Path $root 'tools\delivery'
$csc = 'C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe'
$icon = Join-Path $root 'resources\icon.ico'

function Assert-Path($path, $label) {
  if (-not (Test-Path -LiteralPath $path)) { throw "$label not found: $path" }
}

Assert-Path $dist 'win-unpacked'
Assert-Path (Join-Path $dist 'Vexnar.exe') 'Vexnar.exe in win-unpacked'
Assert-Path $csc 'csc.exe'
Assert-Path $icon 'icon.ico'

Write-Host '[1/6] compiling launcher'
& $csc /nologo /codepage:65001 /target:winexe /platform:anycpu /optimize+ "/win32icon:$icon" "/out:$launcherExe" `
  /reference:System.dll /reference:System.Core.dll /reference:System.Windows.Forms.dll /reference:System.Drawing.dll `
  /reference:System.IO.Compression.dll /reference:System.IO.Compression.FileSystem.dll /reference:System.Web.Extensions.dll `
  "$launcherDir\Launcher.cs" "$launcherDir\LauncherCore.cs" "$launcherDir\DeviceBinding.cs" "$launcherDir\Trial.cs" "$launcherDir\AssemblyInfo.cs"
if ($LASTEXITCODE -ne 0) { throw "launcher compilation failed: $LASTEXITCODE" }

Write-Host '[1b/6] compiling uninstaller'
$uninstallerDir = Join-Path $root 'tools\uninstaller'
$uninstallerExe = Join-Path $uninstallerDir 'Uninstall.exe'
& $csc /nologo /codepage:65001 /target:winexe /platform:anycpu /optimize+ "/win32icon:$icon" "/out:$uninstallerExe" `
  /reference:System.dll /reference:System.Core.dll /reference:System.Windows.Forms.dll /reference:System.Drawing.dll /reference:System.ServiceProcess.dll `
  "$uninstallerDir\Uninstaller.cs" "$uninstallerDir\AssemblyInfo.cs"
if ($LASTEXITCODE -ne 0) { throw "uninstaller compilation failed: $LASTEXITCODE" }

Write-Host '[1c/6] compiling printer agent'
$agentDir = Join-Path $root 'tools\printer-agent'
$agentExe = Join-Path $root 'resources\printer-agent.exe'
& $csc /nologo /codepage:65001 /target:exe /platform:anycpu /optimize+ "/out:$agentExe" `
  /reference:System.dll /reference:System.Core.dll /reference:System.Management.dll /reference:System.Windows.Forms.dll `
  "$agentDir\PrinterAgent.cs"
if ($LASTEXITCODE -ne 0) { throw "printer agent compilation failed: $LASTEXITCODE" }

Write-Host '[2/6] trimming app payload (installer-only MySQL files are shipped separately)'
$appMysql = Join-Path $dist 'resources\mysql'
if (Test-Path -LiteralPath $appMysql) { Remove-Item -LiteralPath $appMysql -Recurse -Force }
# شهادة HTTPS لم تعد تُشحن: تُولَّد لكل جهاز عند أول تشغيل (certs.service)
$appCerts = Join-Path $dist 'resources\certs'
if (Test-Path -LiteralPath $appCerts) { Remove-Item -LiteralPath $appCerts -Recurse -Force }

# Exe identity (name/icon/version): needed after each build because signing is disabled
$versionInfo = (Get-Item -LiteralPath (Join-Path $dist 'Vexnar.exe')).VersionInfo
if ($versionInfo.ProductName -ne 'Vexnar') {
  $rcedit = Get-ChildItem -Path (Join-Path $env:LOCALAPPDATA 'electron-builder\Cache\winCodeSign') -Recurse -Filter 'rcedit-x64.exe' -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($rcedit) {
    & $rcedit.FullName (Join-Path $dist 'Vexnar.exe') --set-icon $icon `
      --set-version-string FileDescription 'Vexnar - gestion de magasin' `
      --set-version-string ProductName 'Vexnar' `
      --set-version-string CompanyName 'Vexnar' `
      --set-version-string LegalCopyright '(c) 2026 Vexnar' `
      --set-file-version 1.0.1.0 --set-product-version 1.0.1.0
    if ($LASTEXITCODE -ne 0) { throw 'rcedit failed' }
    Write-Host '      identity applied'
  } else {
    Write-Host '      WARNING: rcedit not found; exe keeps Electron identity'
  }
}

# أداة تجهيز الطابعات يجب أن تكون داخل الحزمة (resources) قبل ضغط app.zip
$distAgent = Join-Path $dist 'resources\printer-agent.exe'
if (Test-Path -LiteralPath $agentExe) {
  $distResources = Split-Path -Parent $distAgent
  if (-not (Test-Path -LiteralPath $distResources)) { New-Item -ItemType Directory -Path $distResources -Force | Out-Null }
  Copy-Item -LiteralPath $agentExe -Destination $distAgent -Force
}

Write-Host '[3/6] staging trimmed MySQL'
$stage = Join-Path $work 'mysql-stage'
$mysqlDir = Join-Path $stage 'mysql'
if (Test-Path -LiteralPath $stage) { Remove-Item -LiteralPath $stage -Recurse -Force }
New-Item -ItemType Directory -Path $mysqlDir -Force | Out-Null

$include = @(
  '^bin/(mysqld|mysqldump|mysql|mysqladmin)\.exe$',
  '^bin/[^/]+\.dll$',
  '^share/',
  '^lib/libmysql\.dll$',
  '^lib/private/',
  '^LICENSE$'
)
$zipPath = Join-Path $root 'vendor\mysql\mysql-8.0.46-winx64.zip'
$zipRoot = 'mysql-8.0.46-winx64/'
$archive = [IO.Compression.ZipFile]::OpenRead($zipPath)
try {
  foreach ($entry in $archive.Entries) {
    if ($entry.FullName.EndsWith('/')) { continue }
    $rel = $entry.FullName.Substring($zipRoot.Length)
    if ($rel -match '-debug\.dll$') { continue }
    $matched = $false
    foreach ($pattern in $include) { if ($rel -match $pattern) { $matched = $true; break } }
    if (-not $matched) { continue }
    $target = Join-Path $mysqlDir ($rel -replace '/', '\')
    $dir = Split-Path -Parent $target
    if (-not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
    [IO.Compression.ZipFileExtensions]::ExtractToFile($entry, $target, $true)
  }
}
finally { $archive.Dispose() }

foreach ($dll in 'msvcp140.dll','vcruntime140.dll','vcruntime140_1.dll') {
  Copy-Item -LiteralPath (Join-Path $env:SystemRoot "System32\$dll") -Destination (Join-Path $mysqlDir "bin\$dll") -Force
}

Write-Host '[4/6] building payload archives'
$payload = Join-Path $work 'payload'
if (Test-Path -LiteralPath $payload) { Remove-Item -LiteralPath $payload -Recurse -Force }
New-Item -ItemType Directory -Path $payload -Force | Out-Null

$appZip = Join-Path $payload 'app.zip'
$mysqlZip = Join-Path $payload 'mysql.zip'
$templateZip = Join-Path $payload 'template.zip'

[IO.Compression.ZipFile]::CreateFromDirectory($dist, $appZip, [IO.Compression.CompressionLevel]::Optimal, $false)
[IO.Compression.ZipFile]::CreateFromDirectory($stage, $mysqlZip, [IO.Compression.CompressionLevel]::Optimal, $false)
Copy-Item -LiteralPath (Join-Path $root 'vendor\mysql\data-template.zip') -Destination $templateZip -Force
Copy-Item -LiteralPath (Join-Path $root 'vendor\mysql\schema.sql') -Destination (Join-Path $payload 'schema.sql') -Force

$version = '1.0.1+' + (Get-Date -Format 'yyyyMMdd-HHmm')
Set-Content -LiteralPath (Join-Path $payload 'version.txt') -Value $version -Encoding ASCII
Write-Host "      version: $version"

Write-Host '[5/6] assembling delivery folder'
if (Test-Path -LiteralPath $delivery) {
  $oldTarget = $old
  if (Test-Path -LiteralPath $oldTarget) {
    $oldTarget = Join-Path $root ('delivery-old-' + (Get-Date -Format 'yyyyMMdd-HHmmss'))
  }
  Move-Item -LiteralPath $delivery -Destination $oldTarget
}
New-Item -ItemType Directory -Path $delivery -Force | Out-Null
Copy-Item -LiteralPath $launcherExe -Destination (Join-Path $delivery 'Vexnar.exe') -Force
Copy-Item -LiteralPath $uninstallerExe -Destination (Join-Path $delivery (('{0}-Vexnar.exe' -f (-join ([char[]](0x0625,0x0632,0x0627,0x0644,0x0629)))))) -Force
Copy-Item -Path (Join-Path $staticDir '*') -Destination $delivery -Force
# ملف الربط مخفي، ومحرف * لا ينسخ الملفات المخفية في PowerShell.
Copy-Item -LiteralPath (Join-Path $staticDir 'binding.dat') -Destination (Join-Path $delivery 'binding.dat') -Force

# تبدأ الفلاشة الثنائية كخادم؛ يحدد binding.dat دور كل جهاز تلقائيًا بعد أول تثبيت.
Set-Content -LiteralPath (Join-Path $delivery 'role.txt') -Value 'server' -Encoding ASCII

# Readme files as UTF-8 with BOM so Notepad shows Arabic correctly
Get-ChildItem -LiteralPath $delivery -Filter '*.txt' | ForEach-Object {
  $text = [IO.File]::ReadAllText($_.FullName, [Text.Encoding]::UTF8)
  [IO.File]::WriteAllText($_.FullName, $text, (New-Object Text.UTF8Encoding($true)))
}

# رقم تسلسلي للحزمة + قالب ربط غير مربوط (يُربط بأول جهاز عند التثبيت).
# يجب أن يطابق حساب البصمة DeviceBinding.cs و deviceBinding.ts.
$serial = 'VX-' + (Get-Date -Format 'yyyyMMdd-HHmm')
$sha = [Security.Cryptography.SHA256]::Create()
$serialHash = $sha.ComputeHash([Text.Encoding]::UTF8.GetBytes('vexnar-serial:' + $serial.ToUpperInvariant()))
$serialChecksum = (($serialHash[0..7] | ForEach-Object { $_.ToString('x2') }) -join '').ToUpperInvariant()
Set-Content -LiteralPath (Join-Path $delivery 'serial.txt') -Value @($serial, $serialChecksum) -Encoding ASCII
$bindingFile = Join-Path $delivery 'binding.dat'
if (Test-Path -LiteralPath $bindingFile) { (Get-Item -LiteralPath $bindingFile).Attributes = 'Hidden' }
Write-Host "      serial: $serial"

Copy-Item -LiteralPath $payload -Destination (Join-Path $delivery 'payload') -Recurse -Force

Write-Host '[6/6] result'
Get-ChildItem -LiteralPath $delivery -Recurse -File | ForEach-Object {
  '{0,10:N1} MB  {1}' -f ($_.Length / 1MB), $_.FullName.Substring($delivery.Length + 1)
}
$total = (Get-ChildItem -LiteralPath $delivery -Recurse -File | Measure-Object Length -Sum).Sum
'total: {0:N1} MB' -f ($total / 1MB)

if (Test-Path -LiteralPath $work) { Remove-Item -LiteralPath $work -Recurse -Force }
Write-Host '      staging cleaned'
