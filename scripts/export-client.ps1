# تصدير إعداد اتصال جهاز المحل الثاني من الجهاز الرئيسي.
#
# يُشغَّل على الجهاز الرئيسي (الذي عليه قاعدة البيانات) بعد تثبيت النسخة
# وتشغيلها مرة واحدة، فيقرأ بيانات مستخدم الشبكة المحلية ويكتب client.json.
# ثم تُجهَّز فلاشة العميل:
#   powershell -NoProfile -ExecutionPolicy Bypass -File scripts\provision-usb.ps1 -Drive F: -Role client -ClientConfig .\client.json
#
# الاستخدام:
#   powershell -NoProfile -ExecutionPolicy Bypass -File scripts\export-client.ps1
#   powershell -NoProfile -ExecutionPolicy Bypass -File scripts\export-client.ps1 -ServerIp 192.168.1.10
#   powershell -NoProfile -ExecutionPolicy Bypass -File scripts\export-client.ps1 -Drive F:
#
# لا تُشارك client.json أو كلمة مرور مستخدم الشبكة مع أي جهة خارجية.

param(
  [string]$ServerIp,
  [int]$Port,
  [string]$Shop,
  [string]$Out = '.\client.json',
  [string]$Drive,
  # جذر تثبيت بديل (للاختبار أو عند تثبيت غير افتراضي).
  [string]$InstallRoot
)

$ErrorActionPreference = 'Stop'

$installRoot = if ($InstallRoot) { $InstallRoot } else { Join-Path $env:LOCALAPPDATA 'Vexnar' }
$statePath = Join-Path $installRoot 'install-state.json'
$settingsPath = Join-Path $env:APPDATA 'Vexnar\settings.json'

if (-not (Test-Path -LiteralPath $statePath)) {
  throw "تثبيت Vexnar غير موجود على هذا الجهاز: $statePath"
}
if (-not (Test-Path -LiteralPath $settingsPath)) {
  throw "ملف إعدادات الاتصال غير موجود: $settingsPath`nشغّل Vexnar مرة واحدة على هذا الجهاز أولا."
}

$state = Get-Content -LiteralPath $statePath -Raw -Encoding UTF8 | ConvertFrom-Json
$settings = Get-Content -LiteralPath $settingsPath -Raw -Encoding UTF8 | ConvertFrom-Json

if (-not $state.lanUser -or -not $state.lanPassword) {
  throw "مستخدم الشبكة المحلية غير موجود بعد.`nشغّل النسخة الجديدة من Vexnar على هذا الجهاز مرة واحدة حتى ينشئه المشغّل، ثم أعد المحاولة."
}

if (-not $Port -or $Port -le 0) {
  $Port = [int]$settings.dbPort
}
if (-not $Port -or $Port -le 0) {
  $Port = 3307
}

if (-not $ServerIp) {
  # بطاقة الشبكة ذات المسار الافتراضي (نفس منطق خادم الهاتف في البرنامج).
  $route = Get-NetRoute -DestinationPrefix '0.0.0.0/0' -ErrorAction SilentlyContinue |
    Where-Object { $_.NextHop -ne '0.0.0.0' } |
    Sort-Object RouteMetric, InterfaceMetric |
    Select-Object -First 1
  if ($route) {
    $address = Get-NetIPAddress -InterfaceIndex $route.InterfaceIndex -AddressFamily IPv4 -ErrorAction SilentlyContinue |
      Where-Object { $_.IPAddress -notlike '169.254.*' -and $_.IPAddress -notlike '127.*' } |
      Select-Object -First 1
    if ($address) { $ServerIp = $address.IPAddress }
  }
}
if (-not $ServerIp) {
  throw 'تعذر تحديد عنوان الجهاز الرئيسي تلقائيا. حدّده بـ-ServerIp (مثال: -ServerIp 192.168.1.10).'
}

$passwordB64 = 'b64:' + [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($state.lanPassword))

$config = [ordered]@{
  server   = $ServerIp.Trim()
  port     = $Port
  database = 'cosmetic_store'
  user     = $state.lanUser
  password = $passwordB64
}
if ($Shop) { $config.shop = $Shop }

$json = $config | ConvertTo-Json

$targetDir = $null
if ($Drive) {
  $targetDir = $Drive.Trim()
  if ($targetDir -match '^[A-Za-z]:$') { $targetDir = $targetDir + '\' }
  if (-not (Test-Path -LiteralPath $targetDir)) { throw "الفلاشة غير موجودة: $targetDir" }
  if (-not (Test-Path -LiteralPath (Join-Path $targetDir 'payload\app.zip'))) {
    throw "الفلاشة لا تحمل حزمة Vexnar. جهّزها أولا: scripts\provision-usb.ps1 -Drive $Drive"
  }
  $configPath = Join-Path $targetDir 'client.json'
} else {
  $configPath = $Out
  $parent = Split-Path -Parent $configPath
  if ($parent -and -not (Test-Path -LiteralPath $parent)) { New-Item -ItemType Directory -Path $parent -Force | Out-Null }
}

[IO.File]::WriteAllText($configPath, $json, (New-Object Text.UTF8Encoding($false)))

if ($targetDir) {
  Set-Content -LiteralPath (Join-Path $targetDir 'role.txt') -Value 'client' -Encoding ASCII
}

$rule = netsh advfirewall firewall show rule name=Vexnar-DB 2>$null | Out-String
$firewallOk = $rule -match 'Vexnar-DB'

Write-Host ''
Write-Host 'تم إنشاء إعداد جهاز المحل الثاني:'
Write-Host "  الملف: $configPath"
Write-Host "  الجهاز الرئيسي: $ServerIp`:$Port"
Write-Host "  المستخدم: $($state.lanUser)"
Write-Host ''
if (-not $firewallOk) {
  Write-Host 'تنبيه: قاعدة جدار الحماية Vexnar-DB غير موجودة.'
  Write-Host '  افتح Vexnar على الرئيسي واسمح بالاتصال، أو أضف القاعدة من إعدادات الهاتف.'
}
if (-not $targetDir) {
  Write-Host 'الخطوة التالية: جهّز فلاشة العميل:'
  Write-Host "  powershell -NoProfile -ExecutionPolicy Bypass -File scripts\provision-usb.ps1 -Drive F: -Role client -ClientConfig `"$configPath`""
}
