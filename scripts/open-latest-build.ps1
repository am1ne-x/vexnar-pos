<#
  يضمن تشغيل MySQL المرفق (نسخة USB المثبتة) ثم يفتح آخر بناء من dist\win-unpacked.
  يُستدعى من scripts\open-latest-build.vbs عبر اختصار سطح المكتب (بلا نافذة console).

  لماذا: البناء المجمّع في dist لا يحمل .env، فيقرأ إعدادات القاعدة من
  %APPDATA%\Vexnar\settings.json التي تشير إلى MySQL المرفق على المنفذ 3307.
  وهذا الخادم لا يعمل إلا عند تشغيل المشغّل، فيفشل تسجيل الدخول برسالة
  «تعذر الاتصال بقاعدة البيانات» رغم أن الشبكة سليمة.

  السلوك:
    - إن كان المنفذ مفتوحًا: لا يشغّل MySQL ثانية.
    - إن كان مغلقًا: يشغّل mysqld بملف my.ini، وينتظر الجهوزية حتى 120 ثانية.
    - عند الفشل: رسالة عربية + مسار السجل، ولا يفتح البرنامج.
    - لا يغلق MySQL عند خروج البرنامج (تبقى البيانات والخدمة جاهزة).
#>
[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'

$Root = Split-Path -Parent $PSScriptRoot
$AppExe = Join-Path $Root 'dist\win-unpacked\Vexnar.exe'
$InstallDir = Join-Path $env:LOCALAPPDATA 'Vexnar'
$MysqlExe = Join-Path $InstallDir 'mysql\bin\mysqld.exe'
$MyIni = Join-Path $InstallDir 'my.ini'
$MysqlLog = Join-Path $InstallDir 'logs\mysql-error.log'
$ScriptLog = Join-Path $InstallDir 'logs\open-latest-build.log'

function Write-Log([string]$message) {
  try {
    $line = '{0}  {1}' -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $message
    Add-Content -LiteralPath $ScriptLog -Value $line -Encoding UTF8
  } catch { }
}

function Show-Error([string]$text) {
  try {
    Add-Type -AssemblyName System.Windows.Forms
    [System.Windows.Forms.MessageBox]::Show($text, 'Vexnar', 'OK', 'Error') | Out-Null
  } catch { }
}

function Get-MySqlPort {
  try {
    foreach ($line in Get-Content -LiteralPath $MyIni -ErrorAction Stop) {
      if ($line -match '^\s*port\s*=\s*(\d+)') { return [int]$matches[1] }
    }
  } catch { }
  return 3307
}

function Test-Port([int]$port) {
  $client = New-Object System.Net.Sockets.TcpClient
  try {
    $iar = $client.BeginConnect('127.0.0.1', $port, $null, $null)
    if (-not $iar.AsyncWaitHandle.WaitOne(500)) { return $false }
    $client.EndConnect($iar)
    return $true
  } catch {
    return $false
  } finally {
    try { $client.Close() } catch { }
  }
}

function Wait-MySqlReady([int]$port) {
  $deadline = (Get-Date).AddSeconds(120)
  while ((Get-Date) -lt $deadline) {
    if (Test-Port $port) { return $true }
    Start-Sleep -Milliseconds 800
  }
  return $false
}

try {
  Write-Log '--- بدء التشغيل من الاختصار ---'

  if (-not (Test-Path -LiteralPath $AppExe)) {
    Write-Log "البناء غير موجود: $AppExe"
    Show-Error ("لم يُعثر على آخر بناء للبرنامج:`n$AppExe`n`nأعِد بناء الحزمة (npm run build ثم بناء win-unpacked) أو راجع مسار المشروع.")
    exit 2
  }

  $port = Get-MySqlPort

  if (Test-Port $port) {
    Write-Log "MySQL يعمل مسبقًا على المنفذ $port"
  } else {
    if (-not (Test-Path -LiteralPath $MysqlExe) -or -not (Test-Path -LiteralPath $MyIni)) {
      Write-Log "ملفات MySQL المرفق غير موجودة: $MysqlExe"
      Show-Error ("لم يُعثر على MySQL المرفق في:`n$InstallDir`n`nشغّل نسخة USB مرة واحدة لتهيئتها، أو راجع الإعدادات.")
      exit 3
    }

    Write-Log "تشغيل MySQL على المنفذ $port"
    Start-Process -FilePath $MysqlExe -ArgumentList ('--defaults-file="' + $MyIni + '"') -WorkingDirectory $InstallDir -WindowStyle Hidden | Out-Null

    if (-not (Wait-MySqlReady $port)) {
      Write-Log "انتهت المهلة: MySQL لم يصبح جاهزًا على المنفذ $port"
      Show-Error ("تعذر تشغيل قاعدة البيانات على المنفذ $port خلال دقيقتين.`n`nراجع السجل:`n$MysqlLog`n`nقد يكون الخادم يعمل في الخلفية بلا استجابة، أو أن ملفات البيانات مقفلة.")
      exit 4
    }
    Write-Log "MySQL أصبح جاهزًا على المنفذ $port"
  }

  Write-Log "فتح البرنامج: $AppExe"
  Start-Process -FilePath $AppExe -WorkingDirectory (Split-Path -Parent $AppExe) | Out-Null

  exit 0
} catch {
  Write-Log ("خطأ غير متوقع: " + $_.Exception.Message)
  Show-Error ("تعذر فتح Vexnar:`n" + $_.Exception.Message + "`n`nالسجل:`n$ScriptLog")
  exit 1
}
