# تجهيز فلاشة Vexnar للبيع: ينسخ الحزمة (إن لزم) ويكتب رقمًا تسلسليًا فريدًا
# وقالب ربط ثنائي غير مربوط: الرئيسي أولًا ثم العميل من الفلاشة نفسها.
#
# الاستخدام:
#   powershell -NoProfile -ExecutionPolicy Bypass -File scripts\provision-usb.ps1 -Drive E:
#   powershell -NoProfile -ExecutionPolicy Bypass -File scripts\provision-usb.ps1 -Drive E: -Serial VX-20261127-0001
#   powershell -NoProfile -ExecutionPolicy Bypass -File scripts\provision-usb.ps1 -Drive E: -Force
#   powershell -NoProfile -ExecutionPolicy Bypass -File scripts\provision-usb.ps1 -Drive F: -Role client -ClientConfig .\client.json
#   powershell -NoProfile -ExecutionPolicy Bypass -File scripts\provision-usb.ps1 -Drive E: -Portable -Force
#   powershell -NoProfile -ExecutionPolicy Bypass -File scripts\provision-usb.ps1 -Drive E: -UpdateOnly
#
# -UpdateOnly يحدّث البرنامج وpayload فقط، ولا يمس serial/binding/role/client.json أو ملفات المستخدم.
#
# تنبيه: لا تشغّل فلاشة زبون على حاسوبك، فتُربط به. استخدم فلاشة اختبار منفصلة.
#
# وضع -Portable (فلاشة دعم واختبار فقط، لا تُستخدم لفلاشات البيع):
#   تُقبل الفلاشة على أي حاسوب ولا تُختم بجهاز. التثبيت يكتب ربطًا محليًا عاديًا،
#   فتبقى حماية «نسخ مجلد التثبيت إلى حاسوب آخر» كما هي.
#
# دور الفلاشة:
#   dual (افتراضي): أول تثبيت خادم رئيسي، والثاني من الفلاشة نفسها عميل؛ جهازان فقط.
#   server: الخادم الرئيسي وحده بالنظام القديم، قاعدة البيانات عليه.
#   client: جهاز المحل الثاني بالنظام القديم، يتصل بقاعدة الخادم عبر client.json المُصدَّر
#           من الرئيسي بأداة scripts\export-client.ps1.

param(
  [Parameter(Mandatory = $true)][string]$Drive,
  [string]$Serial,
  [ValidateSet('dual', 'server', 'client')][string]$Role = 'dual',
  [string]$ClientConfig,
  [switch]$Portable,
  [switch]$Force,
  [switch]$UpdateOnly
)

$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $PSScriptRoot
$delivery = Join-Path $root 'delivery'
$template = Join-Path $root $(if ($Portable) {
  'tools\support\binding-portable.dat'
} elseif ($Role -eq 'dual') {
  'tools\delivery\binding.dat'
} else {
  'tools\support\binding-single.dat'
})

if (-not (Test-Path -LiteralPath $delivery)) { throw "مجلد delivery غير موجود: $delivery" }
if (-not (Test-Path -LiteralPath $template)) { throw "قالب الربط غير موجود: $template" }

$target = $Drive.Trim()
if ($target -match '^[A-Za-z]:$') { $target = $target + '\' }
if (-not (Test-Path -LiteralPath $target)) { throw "المسار غير موجود: $target" }

$payload = Join-Path $target 'payload\app.zip'
if ($UpdateOnly) {
  foreach ($name in 'Force', 'Portable', 'Serial', 'Role', 'ClientConfig') {
    if ($PSBoundParameters.ContainsKey($name)) { throw "لا يمكن الجمع بين -UpdateOnly و-$name" }
  }
  foreach ($required in @('payload\app.zip', 'serial.txt', 'binding.dat')) {
    if (-not (Test-Path -LiteralPath (Join-Path $target $required))) {
      throw "الفلاشة غير مكتملة، لا يمكن تحديثها فقط: $required"
    }
  }

  Write-Host "تحديث ملفات البرنامج في $target مع الحفاظ على الهوية والربط والدور وclient.json ..."
  foreach ($name in @('Vexnar.exe', 'إزالة-Vexnar.exe', 'autorun.inf', 'اقرأني.txt')) {
    Copy-Item -LiteralPath (Join-Path $delivery $name) -Destination (Join-Path $target $name) -Force
  }
  robocopy (Join-Path $delivery 'payload') (Join-Path $target 'payload') /MIR /NFL /NDL /NJH /NJS /NP | Out-Null
  if ($LASTEXITCODE -ge 8) { throw "فشل تحديث payload: $LASTEXITCODE" }
  Write-Host 'تم التحديث دون تغيير serial.txt أو binding.dat أو role.txt أو client.json.'
  exit 0
}

if (-not (Test-Path -LiteralPath $payload)) {
  Write-Host "نسخ الحزمة إلى $target ..."
  robocopy $delivery $target /E /NFL /NDL /NJH /NJS /NP | Out-Null
  if ($LASTEXITCODE -ge 8) { throw "فشل نسخ الحزمة إلى الفلاشة: $LASTEXITCODE" }
}

$bindingPath = Join-Path $target 'binding.dat'
if (Test-Path -LiteralPath $bindingPath) {
  try {
    $existing = Get-Content -LiteralPath $bindingPath -Raw | ConvertFrom-Json
  } catch {
    if (-not $Force) { throw 'ملف binding.dat معطوب. استخدم -Force لإعادة تجهيز الفلاشة، أو -UpdateOnly لتحديث البرنامج فقط.' }
  }
  if (-not $Force -and $existing -and ($existing.hw -or $existing.guid -or $existing.clientHw -or $existing.clientGuid)) {
    throw 'هذه الفلاشة مربوطة بحاسوب بالفعل. استخدم -Force لإعادة تجهيزها، أو -UpdateOnly لتحديث البرنامج مع الحفاظ على الربط.'
  }
}

if (-not $Serial) { $Serial = 'VX-' + (Get-Date -Format 'yyyyMMdd-HHmmss') }
$Serial = $Serial.Trim().ToUpperInvariant()

$sha = [Security.Cryptography.SHA256]::Create()
$hash = $sha.ComputeHash([Text.Encoding]::UTF8.GetBytes('vexnar-serial:' + $Serial))
$checksum = (($hash[0..7] | ForEach-Object { $_.ToString('x2') }) -join '').ToUpperInvariant()

Set-Content -LiteralPath (Join-Path $target 'serial.txt') -Value @($Serial, $checksum) -Encoding ASCII

if (Test-Path -LiteralPath $bindingPath) { (Get-Item -LiteralPath $bindingPath -Force).Attributes = 'Normal' }
Copy-Item -LiteralPath $template -Destination $bindingPath -Force
(Get-Item -LiteralPath $bindingPath -Force).Attributes = 'Hidden'

# دور الفلاشة: server = النسخة التقليدية، client = جهاز المحل الثاني بقاعدة الرئيسي.
if ($Role -eq 'client') {
  if (-not $ClientConfig -or -not (Test-Path -LiteralPath $ClientConfig)) {
    throw 'فلاشة العميل تحتاج -ClientConfig يشير إلى client.json المُصدَّر من الجهاز الرئيسي (scripts\export-client.ps1).'
  }
  $config = Get-Content -LiteralPath $ClientConfig -Raw | ConvertFrom-Json
  if (-not $config.server -or -not $config.user -or -not $config.password) {
    throw 'client.json غير مكتمل: يجب أن يحتوي server وuser وpassword.'
  }
  Copy-Item -LiteralPath $ClientConfig -Destination (Join-Path $target 'client.json') -Force
  Set-Content -LiteralPath (Join-Path $target 'role.txt') -Value 'client' -Encoding ASCII
  Write-Host "  الدور: عميل (الجهاز الرئيسي: $($config.server):$($config.port))"
} else {
  $oldConfig = Join-Path $target 'client.json'
  if (Test-Path -LiteralPath $oldConfig) { Remove-Item -LiteralPath $oldConfig -Force }
  Set-Content -LiteralPath (Join-Path $target 'role.txt') -Value 'server' -Encoding ASCII
  Write-Host $(if ($Role -eq 'dual') { '  الدور: فلاشة واحدة لجهازين — رئيسي أولًا ثم عميل' } else { '  الدور: خادم رئيسي فقط (قاعدة البيانات على هذا الجهاز)' })
}

$total = (Get-ChildItem -LiteralPath $target -Recurse -File -Force | Measure-Object Length -Sum).Sum
Write-Host "الفلاشة جاهزة: $target"
Write-Host "  الرقم التسلسلي: $Serial"
Write-Host ("  الحجم: {0:N1} MB" -f ($total / 1MB))
if ($Role -eq 'dual' -and -not $Portable) {
  Write-Host '  الربط: جهازان كحد أقصى (خادم + عميل)'
}
if ($Portable) {
  Write-Host '  الربط: محمول (تعمل على أي حاسوب، ولا تُختم بجهاز)'
} elseif ($Role -eq 'dual') {
  Write-Host '  الربط: غير مربوط (الرئيسي أولًا ثم العميل)'
} else {
  Write-Host '  الربط: غير مربوط (سيُربط بأول حاسوب)'
}
