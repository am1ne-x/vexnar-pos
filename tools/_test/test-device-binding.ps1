# فحص ربط النسخة بالحاسوب والفلاشة المحمولة والثنائية (DeviceBinding.cs).
#
# يشغّل 35 فحصًا دون لمس أي فلاشة أو تثبيت حقيقي:
#   - صحة توقيع القوالب العادي والمحمول والثنائي
#   - التوافق مع السجلات القديمة (بلا mode)
#   - قبول الفلاشة المحمولة على أي بصمة، وعدم كتابتها عند التثبيت
#   - اختيار الخادم أولًا ثم العميل، وحفظ بصمتيهما ورفض الجهاز الثالث
#   - رفض التوقيع المعدّل والرقم غير المطابق وmode المجهول
#   - كتابة ربط التثبيت العادي في كل الحالات
#
# الاستخدام:
#   powershell -NoProfile -ExecutionPolicy Bypass -File tools\_test\test-device-binding.ps1

param(
  [switch]$Keep
)

$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$launcher = Join-Path $root 'tools\launcher'
$csc = 'C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe'
$normalTemplate = Join-Path $root 'tools\support\binding-single.dat'
$portableTemplate = Join-Path $root 'tools\support\binding-portable.dat'
$dualTemplate = Join-Path $root 'tools\delivery\binding.dat'

foreach ($required in @($csc, $normalTemplate, $portableTemplate, $dualTemplate, (Join-Path $launcher 'DeviceBinding.cs'))) {
  if (-not (Test-Path -LiteralPath $required)) { throw "missing: $required" }
}

$work = Join-Path $env:TEMP ('vexnar-binding-check-' + (Get-Date -Format 'yyyyMMdd-HHmmss'))
New-Item -ItemType Directory -Path $work -Force | Out-Null
$exe = Join-Path $work 'BindingChecks.exe'

Write-Host 'compiling DeviceBinding checks'
& $csc /nologo /codepage:65001 /target:exe /platform:anycpu /optimize+ "/out:$exe" `
  /reference:System.dll /reference:System.Core.dll /reference:System.Web.Extensions.dll `
  "$launcher\DeviceBinding.cs" "$PSScriptRoot\BindingTestDriver.cs"
if ($LASTEXITCODE -ne 0) { throw "compilation failed: $LASTEXITCODE" }

Write-Host 'running checks'
& $exe $normalTemplate $portableTemplate $dualTemplate $work
$code = $LASTEXITCODE

if (-not $Keep) {
  Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue
}

exit $code
