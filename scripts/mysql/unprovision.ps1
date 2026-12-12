<#
  Vexnar - إزالة خدمة MySQL عند إلغاء التثبيت.
  يحتفظ بمجلد البيانات افتراضياً (لا يمسّ بيانات المحل).
  استخدم -PurgeData لحذف البيانات أيضاً.
#>
[CmdletBinding()]
param(
  [string]$ServiceName = 'VexnarMySQL',
  [string]$DataRoot = "$env:ProgramData\Vexnar",
  [string]$InstallRoot = '',
  [switch]$PurgeData
)
$ErrorActionPreference = 'Continue'
$logFile = Join-Path $DataRoot 'install.log'
function Log([string]$m) {
  $line = "[{0}] {1}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $m
  if (Test-Path -LiteralPath $DataRoot) { Add-Content -LiteralPath $logFile -Value $line -Encoding utf8 }
  Write-Host $line
}
try {
  $svc = Get-Service -Name $ServiceName -ErrorAction SilentlyContinue
  if ($svc) {
    if ($svc.Status -ne 'Stopped') { Stop-Service -Name $ServiceName -Force -ErrorAction SilentlyContinue; Log 'أُوقفت الخدمة' }
    if (-not $InstallRoot) { $InstallRoot = Join-Path $env:ProgramFiles 'Vexnar' }
    $mysqld = Join-Path $InstallRoot 'mysql\bin\mysqld.exe'
    if (-not (Test-Path -LiteralPath $mysqld)) {
      $mysqld = Join-Path (Split-Path -Parent $DataRoot) 'Vexnar\mysql\bin\mysqld.exe'
    }
    if (Test-Path -LiteralPath $mysqld) {
      & $mysqld --remove $ServiceName 2>&1 | ForEach-Object { Log $_ }
    } else {
      sc.exe delete $ServiceName | Out-Null
    }
    Log 'أُزيلت الخدمة'
  } else {
    Log 'الخدمة غير موجودة'
  }
  if ($PurgeData -and (Test-Path -LiteralPath (Join-Path $DataRoot 'data'))) {
    Remove-Item -LiteralPath (Join-Path $DataRoot 'data') -Recurse -Force
    Log 'حُذفت بيانات قاعدة البيانات'
  } else {
    Log 'أُبقيت بيانات قاعدة البيانات'
  }
  exit 0
} catch { Log ("استثناء: " + $_.Exception.Message); exit 0 }
