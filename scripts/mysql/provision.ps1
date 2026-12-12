<#
  Vexnar - تهيئة MySQL الرسمية بصمت (يعمل أثناء التثبيت بصلاحيات مدير)
  - يفكّ أرشيف MySQL المرفق إلى مجلد البرنامج
  - يهيّئ مجلد بيانات مستقل في ProgramData
  - يثبّت خدمة Windows باسم VexnarMySQL على منفذ 3307 (127.0.0.1 فقط)
  - ينشئ قاعدة cosmetic_store ومستخدم vexnar بكلمة مرور عشوائية
  - يستورد المخطط الجاهز + حساب المدير
  - يكتب إعدادات الاتصال في %APPDATA%\Vexnar\settings.json
  آمن للتكرار: إن كانت الخدمة والقاعدة موجودتين يتخطى.
  رموز الخروج: 0 نجاح، 11 بدون صلاحيات مدير، 12 نظام غير 64بت،
  13 مساحة غير كافية، 14 المنفذ مشغول، 21 أرشيف MySQL ناقص،
  22 أرشيف غير صالح، 31 فشل تهيئة البيانات، 32 فشل تثبيت الخدمة،
  33 الخدمة لم تصبح جاهزة، 41 ملف المخطط ناقص، 42 فشل استيراد المخطط،
  90 خطأ غير متوقع.
#>
[CmdletBinding()]
param(
  [string]$AppDir = (Split-Path -Parent (Split-Path -Parent $PSScriptRoot)),
  [string]$InstallRoot = '',
  [string]$DataRoot = "$env:ProgramData\Vexnar",
  [int]$Port = 3307,
  [string]$ServiceName = 'VexnarMySQL',
  [string]$DbName = 'cosmetic_store',
  [string]$DbUser = 'vexnar',
  [string]$AdminUser = 'amine',
  [switch]$KeepExistingData
)

$ErrorActionPreference = 'Stop'
$logDir = $DataRoot
if (-not (Test-Path -LiteralPath $logDir)) { New-Item -ItemType Directory -Path $logDir -Force | Out-Null }
$logFile = Join-Path $logDir 'install.log'
function Log([string]$msg) {
  $line = "[{0}] {1}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $msg
  Add-Content -LiteralPath $logFile -Value $line -Encoding utf8
  Write-Host $line
}

function Fail([string]$msg, [int]$code = 1) { Log "ERROR [$code]: $msg"; exit $code }

function Invoke-InitializeWithTimeout([string]$exe, [string]$iniFile, [int]$timeoutSec = 600) {
  $job = Start-Job -ScriptBlock {
    param($e, $f)
    & $e --defaults-file="$f" --initialize-insecure --console 2>&1
    $LASTEXITCODE
  } -ArgumentList $exe, $iniFile
  $done = Wait-Job $job -Timeout $timeoutSec
  if (-not $done) {
    Stop-Job $job -ErrorAction SilentlyContinue
    Remove-Job $job -Force -ErrorAction SilentlyContinue
    return @{ TimedOut = $true; ExitCode = -1; Output = @() }
  }
  $out = @(Receive-Job $job)
  Remove-Job $job -Force -ErrorAction SilentlyContinue
  $code = 0
  if ($out.Count -gt 0 -and ($out[-1] -is [int])) { $code = $out[-1]; $out = $out[0..($out.Count - 2)] }
  return @{ TimedOut = $false; ExitCode = $code; Output = $out }
}

try {
  $isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
  if (-not $isAdmin) { Fail 'التثبيت يتطلب صلاحيات مدير. أعد التشغيل بزر يمين ثم "تشغيل كمسؤول".' 11 }

  # 0) فحوصات مسبقة لأجهزة المحلات المختلفةة
  if (-not [System.Environment]::Is64BitOperatingSystem) { Fail 'يتطلب ويندوز 64بت (x64).' 12 }
  if (-not $InstallRoot) { $InstallRoot = Join-Path $env:ProgramFiles 'Vexnar' }
  foreach ($p in @($InstallRoot, $DataRoot)) {
    $qual = Split-Path -Qualifier $p
    if ($qual) {
      $drv = Get-PSDrive ($qual.TrimEnd(':')) -ErrorAction SilentlyContinue
      if ($drv -and $drv.Free -ne $null -and $drv.Free -lt 2GB) {
        Fail ("مساحة غير كافية على القرص {0} (المطلوب 2GB على الأقل)." -f $qual) 13
      }
    }
  }
  $portInUse = Get-NetTCPConnection -LocalPort $Port -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($portInUse) {
    $ownSvc = Get-Service -Name $ServiceName -ErrorAction SilentlyContinue
    if (-not ($ownSvc -and $ownSvc.Status -eq 'Running')) {
      Fail ("المنفذ {0} مشغول ببرنامج آخر. أغلق البرنامج الذي يستعمله ثم أعد التثبيت." -f $Port) 14
    }
    Log ("المنفذ {0} مستعمل من خدمة VexnarMySQL القائم — متابعت" -f $Port)
  }

  $mysqlDir = Join-Path $InstallRoot 'mysql'
  $dataDir = Join-Path $DataRoot 'data'
  $zipPath = Join-Path $AppDir 'resources\mysql\mysql-8.0.46-winx64.zip'
  $schemaPath = Join-Path $AppDir 'resources\mysql\schema.sql'
  $vcRedist = Join-Path $AppDir 'resources\mysql\vc_redist.x64.exe'

  Log "بدء التهيئة: InstallRoot=$InstallRoot DataRoot=$DataRoot Port=$Port"

  # 1) متطلب VC++ (MySQL 8 يحتاجه) — يُثبَّت قبل أي شيء
  if (-not (Test-Path -LiteralPath "$env:SystemRoot\System32\vcruntime140_1.dll")) {
    if (Test-Path -LiteralPath $vcRedist) {
      Log 'تثبيت متطلب VC++ Runtime…'
      $p = Start-Process -FilePath $vcRedist -ArgumentList '/install','/quiet','/norestart' -Wait -PassThru
      Log "VC++ exit=$($p.ExitCode)"
      if ($p.ExitCode -ne 0 -and $p.ExitCode -ne 3010 -and $p.ExitCode -ne 1638) {
        Fail ("فشل تثبيت متطلب VC++ (رمز {0})." -f $p.ExitCode) 15
      }
    } else {
      Log 'تحذير: vcruntime140_1.dll غير موجود وحزمة VC++ غير مرفقة'
    }
  } else {
    Log 'متطلب VC++ موجود'
  }

  # 2) فكّ أرشيف MySQL عند الحاجة
  $mysqld = Join-Path $mysqlDir 'bin\mysqld.exe'
  if (-not (Test-Path -LiteralPath $mysqld)) {
    if (-not (Test-Path -LiteralPath $zipPath)) { Fail "أرشيف MySQL غير موجود: $zipPath" 21 }
    Log 'فكّ أرشيف MySQL…'
    $tmp = Join-Path $DataRoot 'extract'
    if (Test-Path -LiteralPath $tmp) { Remove-Item -LiteralPath $tmp -Recurse -Force }
    New-Item -ItemType Directory -Path $tmp -Force | Out-Null
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    [System.IO.Compression.ZipFile]::ExtractToDirectory($zipPath, $tmp)
    $inner = Get-ChildItem -LiteralPath $tmp -Directory | Select-Object -First 1
    if (-not $inner) { Fail 'أرشيف MySQL غير صالح' 22 }
    if (Test-Path -LiteralPath $mysqlDir) { Remove-Item -LiteralPath $mysqlDir -Recurse -Force }
    New-Item -ItemType Directory -Path (Split-Path -Parent $mysqlDir) -Force | Out-Null
    Move-Item -LiteralPath $inner.FullName -Destination $mysqlDir
    Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue
    Log 'تم فكّ الأرشيف'
  } else {
    Log 'ملفات MySQL موجودة مسبقاً'
  }

  # 3) ملف الإعداد
  if (-not (Test-Path -LiteralPath $dataDir)) { New-Item -ItemType Directory -Path $dataDir -Force | Out-Null }
  $ini = Join-Path $mysqlDir 'my.ini'
  $iniBody = @"
[mysqld]
basedir=$($mysqlDir -replace '\\','/')
datadir=$($dataDir -replace '\\','/')
port=$Port
bind-address=127.0.0.1
character-set-server=utf8mb4
collation-server=utf8mb4_unicode_ci
max_connections=150
log-error=$((Join-Path $dataDir 'error.log') -replace '\\','/')
[client]
port=$Port
"@
  Set-Content -LiteralPath $ini -Value $iniBody -Encoding ascii
  Log 'كُتب my.ini'

  # قتل عمليات mysqld العالق من محاولات سابقة (تمسك مجلد البيانات وتمنع التهيئة)
  if (-not (Test-Path -LiteralPath (Join-Path $dataDir 'mysql'))) {
    Get-Process -Name 'mysqld' -ErrorAction SilentlyContinue | ForEach-Object {
      try {
        if ($_.Path -and ($_.Path -like ($mysqlDir + '*'))) {
          Log ("إنهاء mysqld عالق: PID={0}" -f $_.Id)
          $_ | Stop-Process -Force
        }
      } catch {}
    }
  }

  # استثناء Defender لمجلدات MySQL (أفضل جهد — يُتجاهل الفشل بصمت)
  try {
    Add-MpPreference -ExclusionPath $dataDir -ErrorAction Stop
    Add-MpPreference -ExclusionPath $mysqlDir -ErrorAction Stop
    Add-MpPreference -ExclusionProcess (Join-Path $mysqlDir 'bin\mysqld.exe') -ErrorAction Stop
    Log 'أُضيف استثناء Defender'
  } catch {
    Log 'تعذّر استثناء Defender — متابعت بدونه'
  }

  # 4) مجلد البيانات: قالب جاهز مسبقاً (لا تهيئة على جهاز الزبون)
  $initialized = Test-Path -LiteralPath (Join-Path $dataDir 'mysql')
  if (-not $initialized) {
    $templateZip = Join-Path $AppDir 'resources\mysql\data-template.zip'
    $usedTemplate = $false
    if (Test-Path -LiteralPath $templateZip) {
      try {
        Log 'فكّ قالب البيانات الجاهز…'
        $existing = @(Get-ChildItem -LiteralPath $dataDir -Force -ErrorAction SilentlyContinue)
        if ($existing.Count -gt 0) {
          $bak = "$dataDir.bak-$(Get-Date -Format 'yyyyMMdd-HHmmss')"
          Move-Item -LiteralPath $dataDir -Destination $bak -Force
          New-Item -ItemType Directory -Path $dataDir -Force | Out-Null
        }
        [System.IO.Compression.ZipFile]::ExtractToDirectory($templateZip, $dataDir)
        $usedTemplate = Test-Path -LiteralPath (Join-Path $dataDir 'mysql')
        if ($usedTemplate) { Log 'تم فكّ قالب البيانات' } else { Log 'قالب البيانات ناقص — التهيئة الاحتياطيط' }
      } catch {
        Log ("فشل فكّ القالب: " + $_.Exception.Message)
        $usedTemplate = $false
      }
    } else {
      Log 'قالب البيانات غير مرفق — التهيئة الاحتياطيط'
    }
    if (-not $usedTemplate) {
      Log 'تهيئة مجلد البيانات (مسار احتياطي، مهلة 10 دقائق)…'
      $res = Invoke-InitializeWithTimeout $mysqld $ini 600
      $res.Output | ForEach-Object { Log "$_" }
      if ($res.TimedOut -or $res.ExitCode -ne 0) {
        $errLog = Join-Path $dataDir 'error.log'
        if (Test-Path -LiteralPath $errLog) {
          Log '--- ذيل error.log ---'
          Get-Content -LiteralPath $errLog -Tail 30 | ForEach-Object { Log "MYSQL: $_" }
        }
        if ($res.TimedOut) { Fail 'انتهت مهلة التهيئة (10 دقائق) — مضاد الفيروسات غالبا يمنع mysqld.' 31 }
        Fail "فشل تهيئة البيانات exit=$($res.ExitCode)" 31
      }
    }
  } else {
    Log 'مجلد البيانات مهيّأ مسبقاً'
  }

  # 5) خدمة Windows (إصلاح المسار إن تغيّر مجلد التثبيت)
  $svc = Get-Service -Name $ServiceName -ErrorAction SilentlyContinue
  if ($svc) {
    try {
      $wmi = Get-CimInstance Win32_Service -Filter "Name='$ServiceName'" -ErrorAction SilentlyContinue
      if ($wmi -and $wmi.PathName -and $wmi.PathName -notlike ('*"' + $mysqld + '"*') -and $wmi.PathName -notlike ('*' + $mysqld + '*')) {
        Log 'مسار الخدمة القائم قديم — إزالتها وإعادة تثبيتها…'
        Stop-Service -Name $ServiceName -Force -ErrorAction SilentlyContinue
        & $mysqld --remove $ServiceName 2>&1 | ForEach-Object { Log $_ }
        Start-Sleep -Seconds 2
        $svc = $null
      }
    } catch { Log ("تعذّر فحص مسار الخدمة: " + $_.Exception.Message) }
  }
  if (-not $svc) {
    Log 'تثبيت خدمة VexnarMySQL…'
    & $mysqld --install $ServiceName --defaults-file="$ini" 2>&1 | ForEach-Object { Log $_ }
    if ($LASTEXITCODE -ne 0) { Fail "فشل تثبيت الخدمة exit=$LASTEXITCODE" 32 }
    Start-Sleep -Seconds 2
    $svc = Get-Service -Name $ServiceName
  }
  if ($svc.Status -ne 'Running') {
    Log 'تشغيل الخدمة…'
    Start-Service -Name $ServiceName
  }
  # تشغيل تلقائي مع Windows حتى تعمل قاعدة البيانات بعد إعادة تشغيل الجهاز
  & sc.exe config $ServiceName start= auto 2>&1 | ForEach-Object { Log $_ }
  Log 'ضُبطت الخدمة على التشغيل التلقائي'

  # 6) انتظار الجاهزية (120 ثانية للأجهزة البطيئ)
  $mysql = Join-Path $mysqlDir 'bin\mysql.exe'
  $admin = Join-Path $mysqlDir 'bin\mysqladmin.exe'
  $ready = $false
  for ($i = 0; $i -lt 120; $i++) {
    & $admin --defaults-file="$ini" -u root ping 2>$null | Out-Null
    if ($LASTEXITCODE -eq 0) { $ready = $true; break }
    Start-Sleep -Milliseconds 1000
  }
  if (-not $ready) { Fail 'الخدمة لم تصبح جاهزة خلال 120 ثانية (قد يمنعها مضاد الفيروسات).' 33 }
  Log 'الخدمة جاهزة'

  # 7) كلمات المرور والإعدادات
  $settingsDir = Join-Path $env:APPDATA 'Vexnar'
  if (-not (Test-Path -LiteralPath $settingsDir)) { New-Item -ItemType Directory -Path $settingsDir -Force | Out-Null }
  $settingsFile = Join-Path $settingsDir 'settings.json'

  function New-Password {
    $bytes = New-Object byte[] 18
    [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
    return ([Convert]::ToBase64String($bytes)).Replace('+','A').Replace('/','B').Replace('=','')
  }

  # استرجاع كلمات المرور من تشغيل سابق (إصلاح/إعادة تثبيت) حتى لا نكسر التثبيت القائم
  function Decode-Secret([string]$v) {
    if ($v -and $v.StartsWith('b64:')) {
      try { return [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($v.Substring(4))) } catch { return $v }
    }
    return $v
  }
  $existing = $null
  try { if (Test-Path -LiteralPath $settingsFile) { $existing = Get-Content -LiteralPath $settingsFile -Raw | ConvertFrom-Json } } catch {}
  $dbPass = if ($existing -and $existing.dbPassword) { Decode-Secret ([string]$existing.dbPassword) } else { New-Password }
  $rootPass = if ($existing -and $existing.dbRootPassword) { Decode-Secret ([string]$existing.dbRootPassword) } else { New-Password }

  # 8) تعيين كلمة مرور root (مرة واحدة فقط؛ تُحفظ لإعادة الاستخدام)
  $rootHasPassword = [bool]($existing -and $existing.dbRootPassword)
  if (-not $rootHasPassword) {
    $sql = "ALTER USER 'root'@'localhost' IDENTIFIED BY '$rootPass';"
    Set-Content -LiteralPath (Join-Path $DataRoot 'tmp.sql') -Value $sql -Encoding utf8
    & $mysql --defaults-file="$ini" -u root -e "source $((Join-Path $DataRoot 'tmp.sql') -replace '\\','/')" 2>&1 | ForEach-Object { Log $_ }
    Remove-Item -LiteralPath (Join-Path $DataRoot 'tmp.sql') -Force -ErrorAction SilentlyContinue
    Log 'عُيّنت كلمة مرور root'
  } else {
    Log 'كلمة مرور root محفوظة مسبقاً - إعادة استخدامها'
  }

  # 9) إنشاء القاعدة والمستخدم (باستخدام root)
  $rootCnf = Join-Path $DataRoot 'root.cnf'
  Set-Content -LiteralPath $rootCnf -Value "[client]`nuser=root`npassword=$rootPass`nport=$Port`nhost=127.0.0.1" -Encoding ascii

  $exists = & $mysql --defaults-extra-file="$rootCnf" -N -B -e "SELECT COUNT(*) FROM INFORMATION_SCHEMA.SCHEMATA WHERE SCHEMA_NAME='$DbName';" 2>$null
  if ($exists -ne '1') {
    Log "إنشاء قاعدة $DbName…"
    & $mysql --defaults-extra-file="$rootCnf" -e "CREATE DATABASE ``$DbName`` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;" 2>&1 | ForEach-Object { Log $_ }
  }

  $userExists = & $mysql --defaults-extra-file="$rootCnf" -N -B -e "SELECT COUNT(*) FROM mysql.user WHERE user='$DbUser' AND host='localhost';" 2>$null
  if ($userExists -ne '1') {
    Log "إنشاء مستخدم $DbUser…"
    & $mysql --defaults-extra-file="$rootCnf" -e "CREATE USER '$DbUser'@'localhost' IDENTIFIED BY '$dbPass'; CREATE USER IF NOT EXISTS '$DbUser'@'127.0.0.1' IDENTIFIED BY '$dbPass'; GRANT ALL PRIVILEGES ON ``$DbName``.* TO '$DbUser'@'localhost'; GRANT ALL PRIVILEGES ON ``$DbName``.* TO '$DbUser'@'127.0.0.1'; FLUSH PRIVILEGES;" 2>&1 | ForEach-Object { Log $_ }
  } else {
    # مستخدم موجود: نعيد تعيين كلمة مروره لضمان تطابق الإعدادات
    & $mysql --defaults-extra-file="$rootCnf" -e "ALTER USER '$DbUser'@'localhost' IDENTIFIED BY '$dbPass'; CREATE USER IF NOT EXISTS '$DbUser'@'127.0.0.1' IDENTIFIED BY '$dbPass'; ALTER USER '$DbUser'@'127.0.0.1' IDENTIFIED BY '$dbPass'; GRANT ALL PRIVILEGES ON ``$DbName``.* TO '$DbUser'@'127.0.0.1'; FLUSH PRIVILEGES;" 2>&1 | ForEach-Object { Log $_ }
  }

  # 10) استيراد المخطط عند قاعدة فارغ
  $tableCount = & $mysql --defaults-extra-file="$rootCnf" -N -B -e "SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA='$DbName' AND TABLE_NAME='users';" 2>$null
  if ($tableCount -ne '1') {
    if (-not (Test-Path -LiteralPath $schemaPath)) { Fail "ملف المخطط غير موجود: $schemaPath" 41 }
    Log 'استيراد المخطط وحساب المدير…'
    & $mysql --defaults-extra-file="$rootCnf" -e "source $($schemaPath -replace '\\','/')" 2>&1 | ForEach-Object { Log $_ }
    if ($LASTEXITCODE -ne 0) { Fail "فشل استيراد المخطط exit=$LASTEXITCODE" 42 }
  } else {
    Log 'قاعدة البيانات تحتوي جداول مسبقاً - لم يُستورد المخطط'
  }

  # 11) إعدادات الاتصال للتطبيق
  $payload = [ordered]@{
    dbHost = '127.0.0.1'
    dbPort = $Port
    dbName = $DbName
    dbUser = $DbUser
    dbPassword = 'b64:' + [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($dbPass))
    dbRootPassword = 'b64:' + [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($rootPass))
    language = 'ar'
    dbRootPasswordSet = $true
  }
  $payload | ConvertTo-Json | Set-Content -LiteralPath $settingsFile -Encoding utf8
  Log "كُتبت الإعدادات: $settingsFile"
  $sharedSettings = Join-Path $DataRoot 'settings.json'
  $payload | ConvertTo-Json | Set-Content -LiteralPath $sharedSettings -Encoding utf8
  Log "كُتبت الإعدادات المشتركة: $sharedSettings"

  Remove-Item -LiteralPath $rootCnf -Force -ErrorAction SilentlyContinue
  Log 'اكتملت التهيئة بنجاح'
  exit 0
}
catch {
  Log ("استثناء [90]: " + $_.Exception.Message)
  exit 90
}
