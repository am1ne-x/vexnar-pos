param(
  [string]$VideoPath = 'C:\Users\mohamed\Desktop\video\Vexnar-Training.mp4'
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem

$root = Split-Path -Parent $PSScriptRoot
$dist = Join-Path $root 'dist-trial\win-unpacked'
$trialOut = Join-Path $root 'trial'
$build = Join-Path $root 'tools\_build_trial'
$launcherDir = Join-Path $root 'tools\launcher'
$shellDir = Join-Path $root 'tools\trial-shell'
$manifest = Join-Path $launcherDir 'asInvoker.manifest'
$uninstallerDir = Join-Path $root 'tools\uninstaller'
$csc = 'C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe'
$icon = Join-Path $root 'resources\icon.ico'

function Assert-Path($path, $label) {
  if (-not (Test-Path -LiteralPath $path)) { throw "$label not found: $path" }
}

Assert-Path $csc 'csc.exe'
Assert-Path $icon 'icon.ico'
Assert-Path $VideoPath 'training video (Vexnar-Training.mp4)'

# بناء تطبيق موسوم تجريبيًا وقت الترجمة: لا يمكن تحويله إلى نسخة كاملة
# بتعديل edition.txt أو أي ملف آخر. يذهب الناتج إلى dist-trial ولا يمس dist الكاملة.
$env:VEXNAR_TRIAL_BUILD = '1'
Write-Host '[0/8] building trial-marked app (main + preload + renderer)'
& npm.cmd run build
if ($LASTEXITCODE -ne 0) { throw "trial electron-vite build failed: $LASTEXITCODE" }
$mainBundle = Get-Content -LiteralPath (Join-Path $root 'out\main\index.js') -Raw
if ($mainBundle -notmatch 'process\.env\.HOST = "127\.0\.0\.1";\s*process\.env\.VEXNAR_ROLE = "server";') {
  throw 'trial build flag was not compiled into out\main\index.js'
}
if (Test-Path -LiteralPath (Join-Path $root 'dist-trial')) {
  Remove-Item -LiteralPath (Join-Path $root 'dist-trial') -Recurse -Force
}
& npx.cmd electron-builder --win dir --config.win.signAndEditExecutable=false --config.directories.output=dist-trial
if ($LASTEXITCODE -ne 0) { throw "trial electron-builder failed: $LASTEXITCODE" }
Assert-Path $dist 'dist-trial win-unpacked'
Assert-Path (Join-Path $dist 'Vexnar.exe') 'Vexnar.exe in dist-trial win-unpacked'

if (Test-Path -LiteralPath $build) { Remove-Item -LiteralPath $build -Recurse -Force }
New-Item -ItemType Directory -Path $build -Force | Out-Null
$payload = Join-Path $build 'payload'
New-Item -ItemType Directory -Path $payload -Force | Out-Null

Write-Host '[1/7] preparing app identity and printer agent'
# أداة تجهيز الطابعات يجب أن تكون داخل الحزمة (resources) قبل ضغط app.zip
$agentDir = Join-Path $root 'tools\printer-agent'
$agentExe = Join-Path $root 'resources\printer-agent.exe'
& $csc /nologo /codepage:65001 /target:exe /platform:anycpu /optimize+ "/out:$agentExe" `
  /reference:System.dll /reference:System.Core.dll /reference:System.Management.dll /reference:System.Windows.Forms.dll `
  "$agentDir\PrinterAgent.cs"
if ($LASTEXITCODE -ne 0) { throw "printer agent compilation failed: $LASTEXITCODE" }
$distAgent = Join-Path $dist 'resources\printer-agent.exe'
$distResources = Split-Path -Parent $distAgent
if (-not (Test-Path -LiteralPath $distResources)) { New-Item -ItemType Directory -Path $distResources -Force | Out-Null }
Copy-Item -LiteralPath $agentExe -Destination $distAgent -Force

$appMysql = Join-Path $dist 'resources\mysql'
if (Test-Path -LiteralPath $appMysql) { Remove-Item -LiteralPath $appMysql -Recurse -Force }
$appCerts = Join-Path $dist 'resources\certs'
if (Test-Path -LiteralPath $appCerts) { Remove-Item -LiteralPath $appCerts -Recurse -Force }

$versionInfo = (Get-Item -LiteralPath (Join-Path $dist 'Vexnar.exe')).VersionInfo
if ($versionInfo.ProductName -ne 'Vexnar') {
  $rcedit = Get-ChildItem -Path (Join-Path $env:LOCALAPPDATA 'electron-builder\Cache\winCodeSign') -Recurse -Filter 'rcedit-x64.exe' -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($rcedit) {
    & $rcedit.FullName (Join-Path $dist 'Vexnar.exe') --set-icon $icon `
      --set-version-string FileDescription 'Vexnar - gestion de magasin' `
      --set-version-string ProductName 'Vexnar' `
      --set-version-string CompanyName 'Vexnar' `
      --set-version-string LegalCopyright '(c) 2026 Vexnar' `
      --set-file-version 1.0.0.0 --set-product-version 1.0.0.0
    if ($LASTEXITCODE -ne 0) { throw 'rcedit failed' }
    Write-Host '      identity applied'
  } else {
    Write-Host '      WARNING: rcedit not found; exe keeps Electron identity'
  }
}

Write-Host '[2/7] compiling trial launcher, uninstaller and shell'
$trialLauncher = Join-Path $build 'Vexnar.exe'
& $csc /nologo /codepage:65001 /define:TRIAL /target:winexe /platform:anycpu /optimize+ "/win32icon:$icon" "/win32manifest:$manifest" "/out:$trialLauncher" `
  /reference:System.dll /reference:System.Core.dll /reference:System.Windows.Forms.dll /reference:System.Drawing.dll `
  /reference:System.IO.Compression.dll /reference:System.IO.Compression.FileSystem.dll /reference:System.Web.Extensions.dll `
  "$launcherDir\Launcher.cs" "$launcherDir\LauncherCore.cs" "$launcherDir\DeviceBinding.cs" "$launcherDir\Trial.cs" "$launcherDir\AssemblyInfo.cs"
if ($LASTEXITCODE -ne 0) { throw "trial launcher compilation failed: $LASTEXITCODE" }

$uninstallerExe = Join-Path $build 'Uninstall.exe'
& $csc /nologo /codepage:65001 /target:winexe /platform:anycpu /optimize+ "/win32icon:$icon" "/win32manifest:$manifest" "/out:$uninstallerExe" `
  /reference:System.dll /reference:System.Core.dll /reference:System.Windows.Forms.dll /reference:System.Drawing.dll /reference:System.ServiceProcess.dll `
  "$uninstallerDir\Uninstaller.cs" "$uninstallerDir\AssemblyInfo.cs"
if ($LASTEXITCODE -ne 0) { throw "uninstaller compilation failed: $LASTEXITCODE" }

Write-Host '[3/7] staging trimmed MySQL'
$stage = Join-Path $build 'mysql-stage'
$mysqlDir = Join-Path $stage 'mysql'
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

Write-Host '[4/7] building payload archives'
$appZip = Join-Path $payload 'app.zip'
$mysqlZip = Join-Path $payload 'mysql.zip'
$templateZip = Join-Path $payload 'template.zip'
$schema = Join-Path $payload 'schema.sql'
$versionFile = Join-Path $payload 'version.txt'

[IO.Compression.ZipFile]::CreateFromDirectory($dist, $appZip, [IO.Compression.CompressionLevel]::Optimal, $false)
[IO.Compression.ZipFile]::CreateFromDirectory($stage, $mysqlZip, [IO.Compression.CompressionLevel]::Optimal, $false)
Copy-Item -LiteralPath (Join-Path $root 'vendor\mysql\data-template.zip') -Destination $templateZip -Force
Copy-Item -LiteralPath (Join-Path $root 'vendor\mysql\schema.sql') -Destination $schema -Force

$version = '1.0.0+trial-' + (Get-Date -Format 'yyyyMMdd-HHmm')
Set-Content -LiteralPath $versionFile -Value $version -Encoding ASCII
Write-Host "      version: $version"

# دليل النسخة التجريبية: نسخة UTF-8 مع BOM حتى يظهر العربي صحيحًا في المفكرة
$readmeOut = Join-Path $payload 'Vexnar-Readme.txt'
$readmeText = [IO.File]::ReadAllText((Join-Path $shellDir 'Vexnar-Readme.txt'), [Text.Encoding]::UTF8)
[IO.File]::WriteAllText($readmeOut, $readmeText, (New-Object Text.UTF8Encoding($true)))

Write-Host '[5/7] compiling single-file self-extracting trial (Vexnar-Trial.exe)'
if (Test-Path -LiteralPath $trialOut) { Remove-Item -LiteralPath $trialOut -Recurse -Force }
New-Item -ItemType Directory -Path $trialOut -Force | Out-Null
$trialExe = Join-Path $trialOut 'Vexnar-Trial.exe'

$resArgs = @(
  "/resource:$trialLauncher,trial.launcher",
  "/resource:$appZip,trial.app",
  "/resource:$mysqlZip,trial.mysql",
  "/resource:$templateZip,trial.template",
  "/resource:$schema,trial.schema",
  "/resource:$versionFile,trial.version",
  "/resource:$VideoPath,trial.video",
  "/resource:$readmeOut,trial.readme",
  "/resource:$uninstallerExe,trial.uninstaller"
)
& $csc /nologo /codepage:65001 /target:winexe /platform:anycpu /optimize+ "/win32icon:$icon" "/win32manifest:$manifest" "/out:$trialExe" `
  /reference:System.dll /reference:System.Windows.Forms.dll /reference:System.Drawing.dll `
  "$shellDir\TrialShell.cs" @resArgs
if ($LASTEXITCODE -ne 0) { throw "trial shell compilation failed: $LASTEXITCODE" }

$rcedit = Get-ChildItem -Path (Join-Path $env:LOCALAPPDATA 'electron-builder\Cache\winCodeSign') -Recurse -Filter 'rcedit-x64.exe' -ErrorAction SilentlyContinue | Select-Object -First 1
if ($rcedit) {
  & $rcedit.FullName $trialExe --set-icon $icon `
    --set-version-string FileDescription 'Vexnar - Essai 1 jour' `
    --set-version-string ProductName 'Vexnar' `
    --set-version-string CompanyName 'Vexnar' `
    --set-version-string LegalCopyright '(c) 2026 Vexnar' `
    --set-file-version 1.0.0.0 --set-product-version 1.0.0.0
  if ($LASTEXITCODE -ne 0) { throw 'rcedit failed on trial exe' }
  Write-Host '      identity applied'
}

Write-Host '[6/7] writing checksum and version'
$sha = [Security.Cryptography.SHA256]::Create()
$stream = [IO.File]::OpenRead($trialExe)
try {
  $hash = ($sha.ComputeHash($stream) | ForEach-Object { $_.ToString('x2') }) -join ''
} finally { $stream.Dispose(); $sha.Dispose() }
Set-Content -LiteralPath (Join-Path $trialOut 'Vexnar-Trial.exe.sha256') -Value "$hash  Vexnar-Trial.exe" -Encoding ASCII
Set-Content -LiteralPath (Join-Path $trialOut 'version.txt') -Value $version -Encoding ASCII

Write-Host '[7/7] result'
Get-ChildItem -LiteralPath $trialOut -File | ForEach-Object {
  '{0,10:N1} MB  {1}' -f ($_.Length / 1MB), $_.Name
}
'sha256: {0}' -f $hash

if (Test-Path -LiteralPath $build) { Remove-Item -LiteralPath $build -Recurse -Force }
Write-Host '      staging cleaned'
