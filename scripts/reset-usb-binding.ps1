# إلغاء ربط فلاشة Vexnar بحاسوب (لأداة الدعم فقط — لا تُسلَّم للزبون).
# يعيد binding.dat إلى قالب غير مربوط ويبقي الرقم التسلسلي.
#
# الاستخدام:
#   powershell -NoProfile -ExecutionPolicy Bypass -File scripts\reset-usb-binding.ps1 -Drive E:

param(
  [Parameter(Mandatory = $true)][string]$Drive
)

$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $PSScriptRoot
$template = Join-Path $root 'tools\delivery\binding.dat'

$target = $Drive.Trim()
if ($target -match '^[A-Za-z]:$') { $target = $target + '\' }
if (-not (Test-Path -LiteralPath $target)) { throw "المسار غير موجود: $target" }
if (-not (Test-Path -LiteralPath $template)) { throw "قالب الربط غير موجود: $template" }

$bindingPath = Join-Path $target 'binding.dat'
$serialPath = Join-Path $target 'serial.txt'

if (-not (Test-Path -LiteralPath $serialPath)) {
  throw "الفلاشة لا تحمل serial.txt — ليست حزمة Vexnar معروفة."
}

if (Test-Path -LiteralPath $bindingPath) { (Get-Item -LiteralPath $bindingPath -Force).Attributes = 'Normal' }
Copy-Item -LiteralPath $template -Destination $bindingPath -Force
(Get-Item -LiteralPath $bindingPath -Force).Attributes = 'Hidden'

$serial = (Get-Content -LiteralPath $serialPath -TotalCount 1).Trim()
Write-Host "تم إلغاء الربط: $target"
Write-Host "  الرقم التسلسلي: $serial"
Write-Host "  الفلاشة سترتبط بأول حاسوب يُدخل فيه."
