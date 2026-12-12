# يختبر -UpdateOnly على مجلد مؤقت، بلا لمس فلاشة حقيقية.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$delivery = Join-Path $root 'delivery'
$work = Join-Path $env:TEMP ('vexnar-usb-update-' + [Guid]::NewGuid().ToString('N'))
$target = Join-Path $work 'usb'

function Hash([string]$path) {
  if (-not (Test-Path -LiteralPath $path)) { return '<missing>' }
  return (Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash
}
function Assert([bool]$condition, [string]$message) {
  if (-not $condition) { throw $message }
}

try {
  Copy-Item -LiteralPath $delivery -Destination $target -Recurse -Force
  $serial = Join-Path $target 'serial.txt'
  $binding = Join-Path $target 'binding.dat'
  $role = Join-Path $target 'role.txt'
  $client = Join-Path $target 'client.json'
  $userDir = Join-Path $target 'قرأن'
  $userFile = Join-Path $userDir 'keep.txt'
  $otherFile = Join-Path $target 'ملف-المستخدم.txt'

  Set-Content -LiteralPath $serial -Value @('VX-UPDATE-CHECK', 'CHECKSUM') -Encoding ASCII
  Set-Content -LiteralPath $binding -Value '{"test":"keep-binding"}' -Encoding ASCII -Force
  Set-Content -LiteralPath $role -Value 'client' -Encoding ASCII
  Set-Content -LiteralPath $client -Value '{"test":"keep-client"}' -Encoding UTF8
  New-Item -ItemType Directory -Path $userDir -Force | Out-Null
  Set-Content -LiteralPath $userFile -Value 'keep' -Encoding UTF8
  Set-Content -LiteralPath $otherFile -Value 'keep' -Encoding UTF8
  Set-Content -LiteralPath (Join-Path $target 'payload\obsolete.tmp') -Value 'remove' -Encoding ASCII
  Set-Content -LiteralPath (Join-Path $target 'payload\version.txt') -Value 'outdated' -Encoding ASCII

  $protected = @($serial, $binding, $role, $client, $userFile, $otherFile)
  $before = @{}
  foreach ($path in $protected) { $before[$path] = Hash $path }

  & (Join-Path $root 'scripts\provision-usb.ps1') -Drive $target -UpdateOnly
  if ($LASTEXITCODE) { throw "provision exit code: $LASTEXITCODE" }

  foreach ($path in $protected) {
    Assert ((Hash $path) -eq $before[$path]) "protected file changed: $path"
  }
  Assert (-not (Test-Path -LiteralPath (Join-Path $target 'payload\obsolete.tmp'))) 'obsolete payload file was not removed'
  Assert ((Hash (Join-Path $target 'payload\app.zip')) -eq (Hash (Join-Path $delivery 'payload\app.zip'))) 'app.zip was not updated'
  Assert ((Hash (Join-Path $target 'Vexnar.exe')) -eq (Hash (Join-Path $delivery 'Vexnar.exe'))) 'launcher was not updated'
  Assert ((Get-Content -LiteralPath (Join-Path $target 'payload\version.txt') -Raw).Trim() -eq
    (Get-Content -LiteralPath (Join-Path $delivery 'payload\version.txt') -Raw).Trim()) 'version was not updated'

  Write-Host 'PASS: UpdateOnly updated program/payload and preserved identity, binding, role, client config and user files.'
}
finally {
  Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue
}
