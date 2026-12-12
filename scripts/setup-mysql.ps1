<#>
.SYNOPSIS
    Script تثبيت وإعداد MySQL لـ Vexnar على Windows
    يقوم بتثبيت MySQL Community Server، إنشاء قاعدة البيانات، المستخدم، وقاعدة جدار الحماية

.DESCRIPTION
    هذا السكريبت يقوم بـ:
    1. تحميل وتثبيت MySQL 8.0 Community Server (صامت)
    2. إنشاء قاعدة البيانات 'cosmetic_store'
    3. إنشاء مستخدم مخصص 'cosmetic_user' مع صلاحيات كاملة
    4. تكوين MySQL لقبول اتصالات LAN (bind-address = 0.0.0.0)
    5. إضافة قاعدة جدار حماية Windows للمنفذ 3306
    6. اختبار الاتصال

.PARAMETER MySQLVersion
    إصدار MySQL للتثبيت (افتراضي: 8.0.39)

.PARAMETER DBName
    اسم قاعدة البيانات (افتراضي: cosmetic_store)

.PARAMETER DBUser
    اسم مستخدم قاعدة البيانات (افتراضي: cosmetic_user)

.PARAMETER DBPassword
    كلمة مرور مستخدم قاعدة البيانات (مطلوبة)

.PARAMETER RootPassword
    كلمة مرور root لـ MySQL (مطلوبة)

.PARAMETER InstallDir
    مسار تثبيت MySQL (افتراضي: C:\Program Files\MySQL\MySQL Server 8.0)

.PARAMETER DataDir
    مسار بيانات MySQL (افتراضي: C:\ProgramData\MySQL\MySQL Server 8.0\Data)

.PARAMETER Port
    منفذ MySQL (افتراضي: 3306)

.PARAMETER SkipDownload
    تخطي تحميل MySQL إن كان مثبتاً مسبقاً

.PARAMETER Silent
    تشغيل صامت بدون تأكيدات

.EXAMPLE
    .\setup-mysql.ps1 -DBPassword "StrongPass123!" -RootPassword "RootPass123!"

.EXAMPLE
    .\setup-mysql.ps1 -DBPassword "StrongPass123!" -RootPassword "RootPass123!" -Silent

.NOTES
    يتطلب صلاحيات Administrator
    يجب تشغيل PowerShell كمسؤول
#>

[CmdletBinding()]
param(
    [Parameter(Mandatory=$false)]
    [string]$MySQLVersion = "8.0.39",

    [Parameter(Mandatory=$false)]
    [string]$DBName = "cosmetic_store",

    [Parameter(Mandatory=$false)]
    [string]$DBUser = "cosmetic_user",

    [Parameter(Mandatory=$true)]
    [string]$DBPassword,

    [Parameter(Mandatory=$true)]
    [string]$RootPassword,

    [Parameter(Mandatory=$false)]
    [string]$InstallDir = "C:\Program Files\MySQL\MySQL Server 8.0",

    [Parameter(Mandatory=$false)]
    [string]$DataDir = "C:\ProgramData\MySQL\MySQL Server 8.0\Data",

    [Parameter(Mandatory=$false)]
    [int]$Port = 3306,

    [Parameter(Mandatory=$false)]
    [switch]$SkipDownload,

    [Parameter(Mandatory=$false)]
    [switch]$Silent
)

# ============================================================
# Helper Functions
# ============================================================

function Write-Log {
    param([string]$Message, [string]$Level = "INFO")
    $timestamp = Get-Date -Format "yyyy-MM-dd HH:mm:ss"
    $prefix = switch ($Level) {
        "ERROR" { "[✗] " }
        "WARN"  { "[!] " }
        "SUCCESS" { "[✓] " }
        default { "[•] " }
    }
    Write-Host "$timestamp $prefix $Message"
}

function Confirm-Action {
    param([string]$Message)
    if ($Silent) { return $true }
    $response = Read-Host "$Message (y/n)"
    return $response -eq 'y' -or $response -eq 'Y'
}

function Test-Admin {
    $principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
    return $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
}

function Get-MySQLInstallerUrl {
    param([string]$Version)
    # MySQL Community Server download URL
    # Using official MySQL CDN
    return "https://dev.mysql.com/get/Downloads/MySQL-8.0/mysql-${Version}-winx64.msi"
}

# ============================================================
# Main Script
# ============================================================

Write-Log "بدء إعداد MySQL لـ Vexnar" "INFO"
Write-Log "الإصدار: $MySQLVersion | DB: $DBName | User: $DBUser | Port: $Port" "INFO"

# Check admin rights
if (-not (Test-Admin)) {
    Write-Log "هذا السكريبت يتطلب صلاحيات Administrator. يرجى تشغيل PowerShell كمسؤول." "ERROR"
    exit 1
}

# Confirm if not silent
if (-not $Silent) {
    if (-not (Confirm-Action "سيتم تثبيت MySQL $MySQLVersion وإعداد قاعدة البيانات. المتابعة؟")) {
        Write-Log "تم الإلغاء من قبل المستخدم" "WARN"
        exit 0
    }
}

# ------------------------------------------------------------------
# 1. Download MySQL Installer (if not skipped)
# ------------------------------------------------------------------
$msiPath = "$env:TEMP\mysql-${MySQLVersion}-winx64.msi"

if (-not $SkipDownload) {
    Write-Log "تحميل MySQL $MySQLVersion..." "INFO"
    $url = Get-MySQLInstallerUrl -Version $MySQLVersion
    try {
        Invoke-WebRequest -Uri $url -OutFile $msiPath -UseBasicParsing
        Write-Log "تم تحميل MySQL installer" "SUCCESS"
    } catch {
        Write-Log "فشل تحميل MySQL: $($_.Exception.Message)" "ERROR"
        Write-Log "يمكنك تحميل الملف يدوياً من: $url" "WARN"
        Write-Log "ثم ضعيه في: $msiPath وأعد تشغيل السكريبت مع -SkipDownload" "WARN"
        exit 1
    }
} else {
    if (-not (Test-Path $msiPath)) {
        Write-Log "ملف MSI غير موجود و -SkipDownload مفعل. يرجى توفير الملف أو إزالة -SkipDownload" "ERROR"
        exit 1
    }
    Write-Log "تخطي التحميل، استخدام الملف الموجود: $msiPath" "INFO"
}

# ------------------------------------------------------------------
# 2. Install MySQL silently
# ------------------------------------------------------------------
Write-Log "تثبيت MySQL Server..." "INFO"

$installArgs = @(
    "/i", $msiPath
    "/qn"                    # Quiet, no UI
    "/norestart"             # Don't restart
    "INSTALLDIR=`"$InstallDir`""
    "DATADIR=`"$DataDir`""
    "SERVERROOTPASSWORD=$RootPassword"
    "MYSQL_SERVER_PORT=$Port"
)

$process = Start-Process msiexec.exe -ArgumentList $installArgs -Wait -PassThru -NoNewWindow

if ($process.ExitCode -ne 0) {
    Write-Log "فشل تثبيت MySQL (Exit Code: $($process.ExitCode))" "ERROR"
    Write-Log "تحقق من السجلات في: %TEMP%\mysql_install.log" "WARN"
    exit 1
}
Write-Log "تم تثبيت MySQL بنجاح" "SUCCESS"

# ------------------------------------------------------------------
# 3. Wait for MySQL service to start
# ------------------------------------------------------------------
Write-Log "انتظار بدء خدمة MySQL..." "INFO"
$serviceName = "MySQL80"
$timeout = 120
$elapsed = 0
while ($elapsed -lt $timeout) {
    $service = Get-Service -Name $serviceName -ErrorAction SilentlyContinue
    if ($service -and $service.Status -eq 'Running') {
        Write-Log "خدمة MySQL تعمل" "SUCCESS"
        break
    }
    Start-Sleep -Seconds 5
    $elapsed += 5
}
if ($elapsed -ge $timeout) {
    Write-Log "انتهت مهلة انتظار خدمة MySQL" "ERROR"
    exit 1
}

# ------------------------------------------------------------------
# 4. Configure MySQL for LAN (bind-address = 0.0.0.0)
# ------------------------------------------------------------------
Write-Log "تكوين MySQL لقبول اتصالات LAN..." "INFO"

$myIniPath = "$InstallDir\my.ini"
if (Test-Path $myIniPath) {
    $content = Get-Content $myIniPath -Raw
    # Update bind-address
    if ($content -match 'bind-address\s*=') {
        $content = $content -replace 'bind-address\s*=\s*\S+', "bind-address = 0.0.0.0"
    } else {
        # Add under [mysqld] section
        $content = $content -replace '\[mysqld\]', "[mysqld]`nbind-address = 0.0.0.0"
    }
    # Ensure port is set
    if ($content -notmatch 'port\s*=') {
        $content = $content -replace '\[mysqld\]', "[mysqld]`nport = $Port"
    }
    Set-Content -Path $myIniPath -Value $content -Encoding UTF8
    Write-Log "تم تحديث my.ini" "SUCCESS"
    
    # Restart MySQL service to apply changes
    Restart-Service -Name $serviceName -Force
    Start-Sleep -Seconds 10
    Write-Log "تم إعادة تشغيل خدمة MySQL" "SUCCESS"
} else {
    Write-Log "ملف my.ini غير موجود في: $myIniPath" "WARN"
}

# ------------------------------------------------------------------
# 5. Create database and user via mysql command line
# ------------------------------------------------------------------
Write-Log "إنشاء قاعدة البيانات والمستخدم..." "INFO"

$mysqlExe = "$InstallDir\bin\mysql.exe"
if (-not (Test-Path $mysqlExe)) {
    Write-Log "mysql.exe غير موجود في: $mysqlExe" "ERROR"
    exit 1
}

# SQL script to create database and user
$sqlScript = @"
CREATE DATABASE IF NOT EXISTS \`$DBName\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER IF NOT EXISTS '$DBUser'@'%' IDENTIFIED BY '$DBPassword';
GRANT ALL PRIVILEGES ON \`$DBName\`.* TO '$DBUser'@'%';
CREATE USER IF NOT EXISTS '$DBUser'@'localhost' IDENTIFIED BY '$DBPassword';
GRANT ALL PRIVILEGES ON \`$DBName\`.* TO '$DBUser'@'localhost';
FLUSH PRIVILEGES;
SELECT 'Database and user created successfully' AS result;
"@

$sqlFile = "$env:TEMP\setup_cosmetic_db.sql"
Set-Content -Path $sqlFile -Value $sqlScript -Encoding UTF8

# Execute SQL
$cmd = "& `"$mysqlExe`" -u root -p`"$RootPassword`" -P $Port < `"$sqlFile`""
$result = Invoke-Expression $cmd

if ($LASTEXITCODE -ne 0) {
    Write-Log "فشل تنفيذ SQL: $result" "ERROR"
    exit 1
}
Write-Log "تم إنشاء قاعدة البيانات والمستخدم بنجاح" "SUCCESS"

# Clean up SQL file
Remove-Item -Path $sqlFile -Force -ErrorAction SilentlyContinue

# ------------------------------------------------------------------
# 6. Add Windows Firewall Rule for MySQL port (3306)
# ------------------------------------------------------------------
Write-Log "إضافة قاعدة جدار حماية لـ MySQL (المنفذ $Port)..." "INFO"

$fwRuleName = "Vexnar - MySQL Server"
try {
    # Inbound rule for MySQL port
    New-NetFirewallRule -DisplayName $fwRuleName -Direction Inbound -Protocol TCP -LocalPort $Port -Action Allow -Profile Domain,Private,Public -Description "السماح لاتصالات MySQL لتطبيق Vexnar" -ErrorAction Stop
    Write-Log "تم إضافة قاعدة جدار الحماية: $fwRuleName" "SUCCESS"
} catch {
    Write-Log "فشل إضافة قاعدة جدار الحماية (قد تكون موجودة مسبقاً): $($_.Exception.Message)" "WARN"
}

# ------------------------------------------------------------------
# 7. Test Connection
# ------------------------------------------------------------------
Write-Log "اختبار الاتصال بقاعدة البيانات..." "INFO"

$testSql = "SELECT VERSION() as version, DATABASE() as db, USER() as user;"
$testFile = "$env:TEMP\test_connection.sql"
Set-Content -Path $testFile -Value $testSql -Encoding UTF8

$testCmd = "& `"$mysqlExe`" -u $DBUser -p`"$DBPassword`" -h 127.0.0.1 -P $Port -D $DBName < `"$testFile`""
$testResult = Invoke-Expression $testCmd

if ($LASTEXITCODE -eq 0) {
    Write-Log "اختبار الاتصال ناجح!" "SUCCESS"
    Write-Log "نتيجة الاختبار: $testResult" "INFO"
} else {
    Write-Log "فشل اختبار الاتصال: $testResult" "ERROR"
    exit 1
}

Remove-Item -Path $testFile -Force -ErrorAction SilentlyContinue

# ------------------------------------------------------------------
# 8. Summary
# ------------------------------------------------------------------
Write-Log "==========================================" "SUCCESS"
Write-Log "تم إعداد MySQL بنجاح لـ Vexnar!" "SUCCESS"
Write-Log "==========================================" "SUCCESS"
Write-Log "تفاصيل الاتصال:" "INFO"
Write-Log "  Host: 127.0.0.1 (أو IP الجهاز للـ LAN)" "INFO"
Write-Log "  Port: $Port" "INFO"
Write-Log "  Database: $DBName" "INFO"
Write-Log "  User: $DBUser" "INFO"
Write-Log "  Password: $DBPassword" "INFO"
Write-Log "" "INFO"
Write-Log "للاستخدام مع Vexnar، أضف إلى .env أو إعدادات التطبيق:" "INFO"
Write-Log "  DB_HOST=127.0.0.1" "INFO"
Write-Log "  DB_PORT=$Port" "INFO"
Write-Log "  DB_NAME=$DBName" "INFO"
Write-Log "  DB_USER=$DBUser" "INFO"
Write-Log "  DB_PASSWORD=$DBPassword" "INFO"
Write-Log "" "INFO"
Write-Log "ملفات مهمة:" "INFO"
Write-Log "  MySQL Config: $myIniPath" "INFO"
Write-Log "  Data Directory: $DataDir" "INFO"
Write-Log "  Log Directory: $InstallDir\data" "INFO"
Write-Log "" "INFO"
Write-Log "للنسخ الاحتياطي التلقائي، راجع: scripts/backup-cron.js" "INFO"
Write-Log "للإعدادات الشبكية، راجع: docs/network-setup.md" "INFO"