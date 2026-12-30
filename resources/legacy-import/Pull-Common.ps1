# Pull-Common.ps1 — دوال مشتركة لأداة Vexnar-Pull
# تُحمَّل بـ dot-sourcing من سكربتات الكشف والسحب والتحقق.
# لا تحتوي على أي أمر يكتب في قاعدة بيانات المصدر.

$script:ToolRoot = if ($PSScriptRoot) { $PSScriptRoot } else { (Get-Location).Path }
$script:LibPath = Join-Path $script:ToolRoot 'lib\mysql'
$script:LogFile = $null
$script:OutDir = $null
$script:MySql = $null

$script:SystemDatabases = @('mysql', 'information_schema', 'performance_schema', 'sys')

function Initialize-Tool {
    # توحيد ترميز الطرفية حتى تظهر العربية في النص والملفات.
    try { [Console]::OutputEncoding = [Text.Encoding]::UTF8 } catch { }
    try { $script:OutputEncoding = [Text.Encoding]::UTF8 } catch { }

    # تنظيف ملفات الدخول المؤقتة من تشغيلات قديمة انقطعت قبل حذفها.
    try {
        Get-ChildItem -LiteralPath $env:TEMP -Directory -Filter 'vx-pull-*' -ErrorAction SilentlyContinue |
            Where-Object { ((Get-Date) - $_.LastWriteTime).TotalHours -gt 6 } |
            ForEach-Object { Remove-Item -LiteralPath $_.FullName -Recurse -Force -ErrorAction SilentlyContinue }
    } catch { }
}

function Write-Log {
    param(
        [Parameter(Mandatory = $true)][string]$Message,
        [ValidateSet('INFO', 'WARN', 'ERROR', 'STEP', 'DATA')][string]$Level = 'INFO'
    )

    $colors = @{ INFO = 'Gray'; WARN = 'Yellow'; ERROR = 'Red'; STEP = 'Cyan'; DATA = 'Green' }
    Write-Host ('[{0}] {1}' -f (Get-Date -Format 'HH:mm:ss'), $Message) -ForegroundColor $colors[$Level]

    if ($script:LogFile) {
        try {
            $line = '[{0}] {1} {2}' -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $Level, $Message
            [IO.File]::AppendAllText($script:LogFile, $line + "`r`n", (New-Object Text.UTF8Encoding($false)))
        } catch { }
    }
}

function New-OutputSession {
    param(
        [string]$OutRoot,
        [ValidateSet('scan', 'pull', 'verify')][string]$Prefix = 'pull'
    )

    $base = if ($OutRoot) { $OutRoot } else { Join-Path $script:ToolRoot 'out' }
    if (-not (Test-Path -LiteralPath $base)) {
        New-Item -ItemType Directory -Force -Path $base | Out-Null
    }

    $stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
    $dir = Join-Path $base ('{0}-{1}' -f $Prefix, $stamp)
    New-Item -ItemType Directory -Force -Path $dir | Out-Null

    $script:OutDir = $dir
    $script:LogFile = Join-Path $dir ($Prefix + '.log')
    [IO.File]::WriteAllText($script:LogFile, '', (New-Object Text.UTF8Encoding($false)))
    return $dir
}

function Get-MySqlClientPaths {
    param([string]$ServerBin)

    $candidates = New-Object System.Collections.Generic.List[string]
    if ($ServerBin) { $candidates.Add($ServerBin) }

    # مجلد الخادم المشغّل أولًا: أدواته متوافقة مع نسخته.
    try {
        $proc = Get-CimInstance Win32_Process -Filter "Name='mysqld.exe'" -ErrorAction SilentlyContinue | Select-Object -First 1
        if ($proc -and $proc.ExecutablePath) { $candidates.Add((Split-Path -Parent $proc.ExecutablePath)) }
    } catch { }

    $candidates.Add($script:LibPath)
    $candidates.Add((Join-Path $script:ToolRoot 'lib'))

    # مسارات تثبيت شائعة.
    foreach ($base in @('C:\Program Files\MySQL', 'C:\Program Files (x86)\MySQL', 'C:\Program Files\MariaDB 10.6', 'C:\Program Files\MariaDB 11.4')) {
        if (Test-Path -LiteralPath $base) {
            try { Get-ChildItem -LiteralPath $base -Directory -ErrorAction SilentlyContinue | ForEach-Object { $candidates.Add((Join-Path $_.FullName 'bin')) } } catch { }
        }
    }

    foreach ($dir in $candidates) {
        $mysql = Join-Path $dir 'mysql.exe'
        $dump = Join-Path $dir 'mysqldump.exe'
        if ((Test-Path -LiteralPath $mysql) -and (Test-Path -LiteralPath $dump)) {
            $script:MySql = [pscustomobject]@{ Exe = $mysql; Dump = $dump; Dir = $dir }
            return $script:MySql
        }
    }

    throw 'لم أجد mysql.exe وmysqldump.exe. تأكد من وجود مجلد lib\mysql بجانب الأداة.'
}

function ConvertTo-CnfValue {
    param([string]$Value)
    if ($null -eq $Value) { $Value = '' }
    $escaped = $Value -replace '\\', '\\\\' -replace '"', '\"'
    return '"' + $escaped + '"'
}

function New-CnfFile {
    param(
        [string]$User,
        [string]$Password,
        [string]$DbHost = '127.0.0.1',
        [int]$Port = 3306,
        [ValidateSet('TCP', 'PIPE', 'MEMORY')][string]$Protocol = 'TCP',
        [string]$Socket
    )

    $dir = Join-Path $env:TEMP ('vx-pull-' + [guid]::NewGuid().ToString('N').Substring(0, 8))
    New-Item -ItemType Directory -Force -Path $dir | Out-Null
    $file = Join-Path $dir 'client.cnf'

    $userLine = 'user=' + (ConvertTo-CnfValue $User)
    $passwordLine = 'password=' + (ConvertTo-CnfValue $Password)

    $lines = @(
        '[client]',
        $userLine,
        $passwordLine
    )

    if ($Protocol -eq 'PIPE') {
        if ($Socket) { $lines += ('socket=' + $Socket) }
    } else {
        $lines += ('host=' + $DbHost)
        $lines += ('port=' + $Port)
    }

    $lines += ('protocol=' + $Protocol)
    $lines += 'default-character-set=utf8mb4'

    [IO.File]::WriteAllLines($file, $lines, (New-Object Text.UTF8Encoding($false)))

    # تقييد صلاحيات الملف على المستخدم الحالي فقط.
    try {
        $acl = Get-Acl -LiteralPath $file
        $acl.SetAccessRuleProtection($true, $false)
        $rule = New-Object System.Security.AccessControl.FileSystemAccessRule($env:USERNAME, 'FullControl', 'Allow')
        $acl.AddAccessRule($rule)
        Set-Acl -LiteralPath $file -AclObject $acl
    } catch { }

    return $file
}

function Remove-CnfFile {
    param([string]$Path)
    if (-not $Path) { return }
    try {
        $dir = Split-Path -Parent $Path
        Remove-Item -LiteralPath $Path -Force -ErrorAction SilentlyContinue
        Remove-Item -LiteralPath $dir -Force -Recurse -ErrorAction SilentlyContinue
    } catch { }
}

function Invoke-MySqlQuery {
    param(
        [Parameter(Mandatory = $true)][string]$Cnf,
        [Parameter(Mandatory = $true)][string]$Sql,
        [string]$Database,
        [int]$ConnectTimeout = 8
    )

    $client = $script:MySql.Exe
    $arguments = @(
        "--defaults-extra-file=$Cnf",
        "--connect-timeout=$ConnectTimeout",
        '-B',
        '-N',
        '--skip-column-names'
    )
    if ($Database) { $arguments += "--database=$Database" }
    $arguments += @('-e', $Sql)

    $raw = & $client @arguments 2>&1
    $code = $LASTEXITCODE
    if ($code -ne 0) {
        $text = ($raw | ForEach-Object { "$_" }) -join ' '
        throw "فشل استعلام MySQL (رمز $code): $text"
    }

    $rows = @()
    foreach ($line in $raw) {
        $text = "$line"
        if ($text -eq '') { continue }
        $rows += , ($text -split "`t")
    }
    # الفاصلة تمنع PowerShell من فرد الصفوف عند الإرجاع فتضيع الأعمدة.
    return , $rows
}

function Invoke-MySqlScalar {
    param(
        [Parameter(Mandatory = $true)][string]$Cnf,
        [Parameter(Mandatory = $true)][string]$Sql,
        [string]$Database
    )
    $rows = Invoke-MySqlQuery -Cnf $Cnf -Sql $Sql -Database $Database
    if (-not $rows -or $rows.Count -eq 0) { return $null }
    return $rows[0][0]
}

function Test-MySqlConnection {
    param([Parameter(Mandatory = $true)][string]$Cnf)

    try {
        $rows = Invoke-MySqlQuery -Cnf $Cnf -Sql 'SELECT VERSION(), @@hostname, @@port, @@datadir, @@character_set_server, @@version_comment'
        if (-not $rows -or $rows.Count -eq 0) { return $null }
        return [pscustomobject]@{
            Version         = $rows[0][0]
            Hostname        = $rows[0][1]
            Port            = $rows[0][2]
            DataDir         = $rows[0][3]
            ServerCharset   = $rows[0][4]
            VersionComment  = $rows[0][5]
        }
    } catch {
        return $null
    }
}

function Get-ServerInfo {
    param([Parameter(Mandatory = $true)][string]$Cnf)
    return Test-MySqlConnection -Cnf $Cnf
}

function Get-DatabaseInventory {
    param([Parameter(Mandatory = $true)][string]$Cnf)

    $list = 'mysql','information_schema','performance_schema','sys'
    $inList = ($list | ForEach-Object { "'$_'" }) -join ','

    $sql = "SELECT s.schema_name, s.default_character_set_name, s.default_collation_name, " +
        "COALESCE(t.tables,0), COALESCE(t.bytes,0), COALESCE(t.row_estimate,0) " +
        "FROM information_schema.schemata s " +
        "LEFT JOIN (SELECT table_schema, COUNT(*) tables, " +
        "SUM(COALESCE(data_length,0)+COALESCE(index_length,0)) bytes, " +
        "SUM(COALESCE(table_rows,0)) row_estimate FROM information_schema.tables GROUP BY table_schema) t " +
        "ON t.table_schema = s.schema_name " +
        "WHERE s.schema_name NOT IN ($inList) ORDER BY t.bytes DESC"

    $rows = Invoke-MySqlQuery -Cnf $Cnf -Sql $sql
    $result = @()
    foreach ($r in $rows) {
        $result += [pscustomobject]@{
            Name       = $r[0]
            Charset    = $r[1]
            Collation  = $r[2]
            Tables     = [int](ConvertTo-Int64Value $r[3])
            Bytes      = (ConvertTo-Int64Value $r[4])
            RowsEstimate = (ConvertTo-Int64Value $r[5])
        }
    }
    return $result
}

function Get-DatabaseEngineMix {
    param(
        [Parameter(Mandatory = $true)][string]$Cnf,
        [Parameter(Mandatory = $true)][string]$Database
    )

    $escaped = $Database -replace "'", "''"
    $sql = "SELECT engine, COUNT(*) FROM information_schema.tables WHERE table_schema='$escaped' GROUP BY engine"
    $rows = Invoke-MySqlQuery -Cnf $Cnf -Sql $sql
    $result = @()
    foreach ($r in $rows) {
        $result += [pscustomobject]@{ Engine = $r[0]; Tables = [int]$r[1] }
    }
    return $result
}

function Get-TableInventory {
    param(
        [Parameter(Mandatory = $true)][string]$Cnf,
        [Parameter(Mandatory = $true)][string]$Database
    )

    $escaped = $Database -replace "'", "''"
    $sql = "SELECT table_name, engine, table_rows, data_length, index_length, table_collation " +
        "FROM information_schema.tables WHERE table_schema='$escaped' ORDER BY data_length DESC"

    $rows = Invoke-MySqlQuery -Cnf $Cnf -Sql $sql
    $result = @()
    foreach ($r in $rows) {
        $result += [pscustomobject]@{
            Name      = $r[0]
            Engine    = $r[1]
            RowsEstimate = (ConvertTo-Int64Value $r[2])
            DataBytes = (ConvertTo-Int64Value $r[3])
            IndexBytes = (ConvertTo-Int64Value $r[4])
            Collation = $r[5]
        }
    }
    return $result
}

function Get-ExactRowCounts {
    param(
        [Parameter(Mandatory = $true)][string]$Cnf,
        [Parameter(Mandatory = $true)][string]$Database,
        [Parameter(Mandatory = $true)]$Tables
    )

    $counts = @{}
    foreach ($table in $Tables) {
        $t = $table.Name -replace '`', '``'
        $d = $Database -replace '`', '``'
        $sql = 'SELECT COUNT(*) FROM `' + $d + '`.`' + $t + '`'
        try {
            $value = Invoke-MySqlScalar -Cnf $Cnf -Sql $sql
            $counts[$table.Name] = (ConvertTo-Int64Value $value)
        } catch {
            $counts[$table.Name] = -1
        }
    }
    return $counts
}

function Test-SystemDatabase {
    param([string]$Name)
    return ($script:SystemDatabases -contains $Name.ToLowerInvariant())
}

function Format-Bytes {
    param([int64]$Bytes)
    $c = [Globalization.CultureInfo]::InvariantCulture
    if ($Bytes -ge 1GB) { return (($Bytes / 1GB).ToString('N2', $c) + ' GB') }
    if ($Bytes -ge 1MB) { return (($Bytes / 1MB).ToString('N1', $c) + ' MB') }
    if ($Bytes -ge 1KB) { return (($Bytes / 1KB).ToString('N0', $c) + ' KB') }
    return "$Bytes B"
}

# القيم العددية من MySQL قد تكون NULL (خصوصًا في العروض Views)؛ لا نُسقط العملية.
function ConvertTo-Int64Value {
    param($Value, [int64]$Default = 0)

    if ($null -eq $Value) { return $Default }
    $text = [string]$Value
    if ($text -eq '' -or $text -eq 'NULL') { return $Default }

    $parsed = [int64]0
    if ([int64]::TryParse($text, [ref]$parsed)) { return $parsed }
    return $Default
}

function Get-RemovableDrives {
    $drives = @()
    try {
        $disks = Get-CimInstance Win32_LogicalDisk -Filter 'DriveType=2' -ErrorAction SilentlyContinue
        foreach ($d in $disks) {
            $drives += [pscustomobject]@{
                Drive      = $d.DeviceID
                Label      = $d.VolumeName
                FileSystem = $d.FileSystem
                FreeBytes  = [int64]$d.FreeSpace
                TotalBytes = [int64]$d.Size
            }
        }
    } catch { }
    return $drives
}

function ConvertTo-PlainText {
    param([System.Security.SecureString]$SecureString)
    if (-not $SecureString) { return '' }
    $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($SecureString)
    try { return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr) }
    finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr) }
}

function Read-Secret {
    param([string]$Prompt)

    $secure = Read-Host -Prompt $Prompt -AsSecureString
    return ConvertTo-PlainText $secure
}

function Read-Choice {
    param(
        [string]$Prompt,
        [string[]]$Options,
        [int]$Default = 0
    )

    Write-Host ''
    Write-Host $Prompt -ForegroundColor Cyan
    for ($i = 0; $i -lt $Options.Count; $i++) {
        Write-Host ('  [{0}] {1}' -f ($i + 1), $Options[$i])
    }
    Write-Host ('  [Enter] {0}' -f $Options[$Default])

    while ($true) {
        $answer = Read-Host 'اختيارك'
        if ([string]::IsNullOrWhiteSpace($answer)) { return $Default }
        if ($answer -match '^\d+$') {
            $index = [int]$answer - 1
            if ($index -ge 0 -and $index -lt $Options.Count) { return $index }
        }
        Write-Host 'رقم غير صالح.' -ForegroundColor Yellow
    }
}

function Mask-Secret {
    param([string]$Value)
    if ([string]::IsNullOrEmpty($Value)) { return '(فارغة)' }
    return '••••••'
}

function Write-JsonFile {
    param(
        [Parameter(Mandatory = $true)][string]$Path,
        [Parameter(Mandatory = $true)]$Object,
        [int]$Depth = 8
    )
    $json = $Object | ConvertTo-Json -Depth $Depth
    [IO.File]::WriteAllText($Path, $json, (New-Object Text.UTF8Encoding($false)))
}

function Get-Sha256 {
    param([Parameter(Mandatory = $true)][string]$Path)
    return (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash
}

function Assert-StoreDatabase {
    param([string[]]$Names)

    foreach ($name in $Names) {
        if ([string]::IsNullOrWhiteSpace($name)) { throw 'اسم قاعدة فارغ.' }
        if (Test-SystemDatabase $name) {
            throw "القاعدة «$name» قاعدة نظام ولا تُسحب."
        }
    }
}

function ConvertTo-CommandLineArgument {
    param([string[]]$Arguments)
    return ($Arguments | ForEach-Object {
            if ($_ -match '[\s"]') { '"' + ($_ -replace '"', '\"') + '"' } else { $_ }
        }) -join ' '
}

# تشغيل عملية أصلية بلا سطر أوامر وسيط (Start-Process في PowerShell 5.1
# يفسد الوسائط التي تبدأ بشرطتين، لذا نستخدم .NET Process مباشرة).
function Invoke-ProcessEx {
    param(
        [Parameter(Mandatory = $true)][string]$Exe,
        [Parameter(Mandatory = $true)][string]$Arguments,
        [string]$InputFile,
        [string]$OutputFile,
        [int]$TimeoutMinutes = 0,
        [scriptblock]$OnTick
    )

    $psi = New-Object Diagnostics.ProcessStartInfo
    $psi.FileName = $Exe
    $psi.Arguments = $Arguments
    $psi.UseShellExecute = $false
    $psi.CreateNoWindow = $true
    $psi.RedirectStandardOutput = $true
    $psi.RedirectStandardError = $true
    if ($InputFile) { $psi.RedirectStandardInput = $true }

    $started = Get-Date
    $proc = [Diagnostics.Process]::Start($psi)

    $stderrTask = $proc.StandardError.ReadToEndAsync()
    $stdoutTask = $null
    $outStream = $null

    if ($OutputFile) {
        # الكتابة عبر .NET لأن أدوات MySQL على ويندوز تفشل في المسارات العربية.
        $outStream = [IO.File]::Create($OutputFile)
        $stdoutTask = $proc.StandardOutput.BaseStream.CopyToAsync($outStream)
    } else {
        $stdoutTask = $proc.StandardOutput.ReadToEndAsync()
    }

    if ($InputFile) {
        $input = [IO.File]::OpenRead($InputFile)
        try { $input.CopyTo($proc.StandardInput.BaseStream, 1048576) }
        finally {
            try { $proc.StandardInput.Close() } catch { }
            $input.Dispose()
        }
    }

    while (-not $proc.HasExited) {
        if ($TimeoutMinutes -gt 0 -and ((Get-Date) - $started).TotalMinutes -gt $TimeoutMinutes) {
            try { $proc.Kill() } catch { }
            throw ('تجاوزت العملية {0} دقيقة؛ أُلغيت.' -f $TimeoutMinutes)
        }
        if ($OnTick) { & $OnTick ([int]((Get-Date) - $started).TotalSeconds) }
        Start-Sleep -Milliseconds 900
    }

    $proc.WaitForExit()

    $stdout = ''
    if ($OutputFile) {
        try { $stdoutTask.Wait() } catch { }
        $outStream.Dispose()
    } else {
        $stdout = $stdoutTask.Result
    }

    return [pscustomobject]@{
        ExitCode = $proc.ExitCode
        StdOut   = $stdout
        StdErr   = $stderrTask.Result
        Seconds  = [math]::Round(((Get-Date) - $started).TotalSeconds, 1)
    }
}

# دوال إيجاد بيانات الدخول وتجاوز المصادقة. تُحمَّل بعد الدوال الأساسية
# لأنها تستخدم New-CnfFile وTest-MySqlConnection وWrite-Log.
. (Join-Path $PSScriptRoot 'Access.ps1')

