# Access.ps1 — إيجاد بيانات الدخول تلقائيًا، وتجاوز المصادقة عند تعذّرها
#
# يُحمَّل بـ dot-sourcing من Pull-Common.ps1، ويُستخدم من الكشف والسحب والتحقق.
# القواعد:
#   - كلمات السر تبقى في الذاكرة فقط، ولا تُكتب في أي تقرير أو سجل.
#   - التجاوز المؤقت لا يغيّر كلمة السر، ويعيد كل شيء لحالته في كل المسارات.
#   - لا يُفتح أي منفذ شبكي أثناء التجاوز (--skip-networking إلزامي).
#   - لا يُشترط أن يكون مجلد البيانات مقروءًا للاكتشاف؛ الصلاحية تُرفع عند الحاجة.

$script:DefaultCommonPasswords = @('', 'root', '123456', 'admin')
$script:PendingRestoreFile = 'pending-restore.json'
$script:BypassMarkerFile = 'bypass-server.log'

# ── الصلاحيات ───────────────────────────────────────────────────
function Test-IsAdmin {
    try {
        $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
        $principal = New-Object Security.Principal.WindowsPrincipal($identity)
        return $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
    } catch {
        return $false
    }
}

function Invoke-SelfElevated {
    param(
        [Parameter(Mandatory = $true)][string]$ScriptPath,
        [string[]]$Arguments = @()
    )

    $ps = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
    $list = New-Object System.Collections.Generic.List[string]
    $list.Add('-NoProfile')
    $list.Add('-ExecutionPolicy')
    $list.Add('Bypass')
    $list.Add('-File')
    $list.Add('"' + $ScriptPath + '"')
    foreach ($a in $Arguments) {
        if ($null -eq $a) { continue }
        $text = [string]$a
        if ($text -match '[\s"]') { $list.Add('"' + ($text -replace '"', '\"') + '"') }
        else { $list.Add($text) }
    }

    try {
        $proc = Start-Process -FilePath $ps -ArgumentList ($list -join ' ') -Verb RunAs -WindowStyle Hidden -Wait -PassThru
        return $proc.ExitCode
    } catch {
        Write-Log ('تعذر رفع الصلاحية: {0}' -f $_.Exception.Message) 'ERROR'
        return -1
    }
}

# ── حالة الاستعادة المعلّقة ────────────────────────────────────
function Get-PendingRestorePath {
    return (Join-Path $script:ToolRoot $script:PendingRestoreFile)
}

function Save-PendingState {
    param($State)

    try {
        Write-JsonFile -Path (Get-PendingRestorePath) -Object $State
    } catch {
        Write-Log ('تعذر حفظ حالة الاستعادة: {0}' -f $_.Exception.Message) 'WARN'
    }
}

function Wait-ServiceState {
    param(
        [string]$Name,
        [ValidateSet('Running', 'Stopped')][string]$State,
        [int]$TimeoutSeconds = 120
    )

    $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
    while ((Get-Date) -lt $deadline) {
        $svc = Get-Service -Name $Name -ErrorAction SilentlyContinue
        if ($svc -and $svc.Status -eq $State) { return $true }
        Start-Sleep -Milliseconds 800
    }
    return $false
}

# يعيد تشغيل أي عملية mysqld أوقفناها مؤقتًا.
function Restart-SavedProcesses {
    param($Processes)

    if (-not $Processes) { return }
    foreach ($p in @($Processes)) {
        if (-not $p -or -not $p.exe) { continue }
        if (-not (Test-Path -LiteralPath $p.exe)) { continue }

        $running = Get-CimInstance Win32_Process -Filter "Name='mysqld.exe'" -ErrorAction SilentlyContinue |
            Where-Object { $_.ExecutablePath -and ($_.ExecutablePath -ieq $p.exe) }
        if ($running) { continue }

        try {
            $argText = if ($p.args) { [string]$p.args } else { '' }
            Start-Process -FilePath $p.exe -ArgumentList $argText -WindowStyle Hidden -ErrorAction Stop | Out-Null
            Write-Log ('أُعيد تشغيل خادم MySQL الخاص بالبرنامج: {0}' -f $p.exe) 'DATA'
            Start-Sleep -Seconds 2
        } catch {
            Write-Log ('تعذر إعادة تشغيل خادم MySQL: {0}' -f $_.Exception.Message) 'WARN'
        }
    }
}

function Restore-ServerState {
    $path = Get-PendingRestorePath
    if (-not (Test-Path -LiteralPath $path)) { return }

    $state = $null
    try {
        $state = Get-Content -LiteralPath $path -Raw -Encoding UTF8 | ConvertFrom-Json
    } catch {
        Remove-Item -LiteralPath $path -Force -ErrorAction SilentlyContinue
        return
    }

    # خادمنا المؤقت إن بقي حيًّا يُغلق برفق.
    if ($state.pid -and $script:MySql -and $script:MySql.Exe) {
        $tempPid = [int]$state.pid
        $proc = Get-Process -Id $tempPid -ErrorAction SilentlyContinue
        if ($proc) {
            try {
                $shutdownArgs = @('--protocol=PIPE', ('--socket=' + $state.pipe), '--user=root', '--connect-timeout=5', '-e', 'SHUTDOWN')
                & $script:MySql.Exe @shutdownArgs 2>&1 | Out-Null
            } catch { }

            for ($i = 0; $i -lt 30; $i++) {
                if (-not (Get-Process -Id $tempPid -ErrorAction SilentlyContinue)) { break }
                Start-Sleep -Milliseconds 500
            }
            if (Get-Process -Id $tempPid -ErrorAction SilentlyContinue) {
                Stop-Process -Id $tempPid -Force -ErrorAction SilentlyContinue
                Start-Sleep -Seconds 2
            }
        }
    }

    if ($state.wasRunning -and $state.serviceName) {
        $svc = Get-Service -Name $state.serviceName -ErrorAction SilentlyContinue
        if ($svc -and $svc.Status -ne 'Running') {
            try {
                Start-Service -Name $state.serviceName -ErrorAction Stop
                if (-not (Wait-ServiceState -Name $state.serviceName -State 'Running' -TimeoutSeconds 120)) {
                    Write-Log ('الخدمة {0} لم تعد تشغيلًا بعد 120 ثانية؛ راجعها يدويًا.' -f $state.serviceName) 'ERROR'
                }
            } catch {
                Write-Log ('تعذر إعادة تشغيل الخدمة {0}: {1}' -f $state.serviceName, $_.Exception.Message) 'ERROR'
            }
        }
    }

    if ($state.processes) {
        Restart-SavedProcesses -Processes $state.processes
    }

    Remove-Item -LiteralPath $path -Force -ErrorAction SilentlyContinue
}

# ── قراءة الإعدادات والمسارات ──────────────────────────────────
function Read-MyIniFile {
    param([Parameter(Mandatory = $true)][string]$Path)

    $result = [ordered]@{ port = $null; dataDir = $null; user = $null; password = $null; socket = $null; lowerCase = $null }
    if (-not $Path -or -not (Test-Path -LiteralPath $Path)) { return $result }

    try { $text = [IO.File]::ReadAllText($Path) } catch { return $result }

    $section = ''
    foreach ($line in ($text -split "`r?`n")) {
        $trimmed = $line.Trim()
        if ($trimmed -match '^\[([^\]]+)\]$') { $section = $Matches[1].Trim().ToLowerInvariant(); continue }
        if ($trimmed -eq '' -or $trimmed -match '^[#;]') { continue }
        if ($trimmed -notmatch '^([A-Za-z0-9_\-]+)\s*=\s*(.*)$') { continue }

        $key = $Matches[1].ToLowerInvariant()
        $value = $Matches[2].Trim().Trim('"')

        switch ($key) {
            'port' { if ($null -eq $result.port -and $value -match '^\d+$') { $result.port = [int]$value } }
            'datadir' { if (-not $result.dataDir) { $result.dataDir = $value } }
            'socket' { if (-not $result.socket) { $result.socket = $value } }
            'user' { if (-not $result.user -and $section -in @('client', 'mysqld', 'mysql')) { $result.user = $value } }
            'password' { if ($null -eq $result.password -and $section -in @('client', 'mysqld', 'mysql')) { $result.password = $value } }
            'lower_case_table_names' { if ($null -eq $result.lowerCase -and $value -match '^\d$') { $result.lowerCase = [int]$value } }
        }
    }

    return $result
}

# يستخرج قيمة خيار من سطر أوامر، مع الدعم لصيغتي --opt=value و--opt="value".
function Get-CommandLineOption {
    param([string]$CommandLine, [string]$Name)

    if ([string]::IsNullOrWhiteSpace($CommandLine) -or -not $Name) { return $null }

    $pattern = '--' + [regex]::Escape($Name) + '(?:="([^"]*)"|=([^\s]+))'
    $match = [regex]::Match($CommandLine, $pattern, 'IgnoreCase')
    if (-not $match.Success) { return $null }

    if ($match.Groups[1].Success -and $match.Groups[1].Value) { return $match.Groups[1].Value }
    if ($match.Groups[2].Success) { return $match.Groups[2].Value }
    return $null
}

function Test-DataDir {
    param([string]$Path)

    if ([string]::IsNullOrWhiteSpace($Path)) { return $false }
    if (-not [IO.Directory]::Exists($Path)) { return $false }

    foreach ($marker in @('ibdata1', 'mysql', '#innodb_redo')) {
        if (Test-Path -LiteralPath (Join-Path $Path $marker)) { return $true }
    }
    return $false
}

function Test-DataDirReadable {
    param([string]$Path)

    if ([string]::IsNullOrWhiteSpace($Path)) { return $false }
    try {
        [void][IO.Directory]::GetFileSystemEntries($Path)
        return $true
    } catch {
        return $false
    }
}

# مقارنة مساري مجلد بيانات (MySQL يعيد المسار بشرطة أخيرة وأحيانًا بحالة مختلفة).
function Test-SameDataDir {
    param([string]$Left, [string]$Right)

    if ([string]::IsNullOrWhiteSpace($Left) -or [string]::IsNullOrWhiteSpace($Right)) { return $false }
    $a = (($Left.Trim().TrimEnd('\', '/') -replace '/', '\') -replace '\\+', '\')
    $b = (($Right.Trim().TrimEnd('\', '/') -replace '/', '\') -replace '\\+', '\')
    return ($a -ieq $b)
}

# حداثة آخر تعديل على ملف البيانات: يميّز القاعدة المستخدمة فعلًا عن نسخة مهجورة.
function Get-DataDirRecency {
    param([string]$Path)

    if ([string]::IsNullOrWhiteSpace($Path)) { return [datetime]::MinValue }
    foreach ($marker in @('ibdata1', 'mysql')) {
        try {
            $item = Get-Item -LiteralPath (Join-Path $Path $marker) -ErrorAction Stop
            return $item.LastWriteTime
        } catch { }
    }
    return [datetime]::MinValue
}

# يستنتج مجلد البيانات من موقع MySQL نفسه: my.ini قريب، أو data بجانبه.
function Get-MyIniNearExe {
    param([string]$ExePath)

    if (-not $ExePath) { return $null }
    $binDir = Split-Path -Parent $ExePath
    $dirs = @($binDir, (Split-Path -Parent $binDir), (Split-Path -Parent (Split-Path -Parent $binDir)))
    foreach ($base in $dirs) {
        if (-not $base) { continue }
        foreach ($name in @('my.ini', 'my.cnf')) {
            $candidate = Join-Path $base $name
            if (Test-Path -LiteralPath $candidate) { return $candidate }
        }
    }
    return $null
}

function Get-DataDirNearExe {
    param([string]$ExePath, [string]$DefaultsFile)

    if (-not $ExePath) { return $null }

    $candidates = New-Object System.Collections.Generic.List[string]

    if ($DefaultsFile -and (Test-Path -LiteralPath $DefaultsFile)) {
        $ini = Read-MyIniFile -Path $DefaultsFile
        if ($ini.dataDir) { $candidates.Add($ini.dataDir) }
    }

    $binDir = Split-Path -Parent $ExePath
    $mysqlDir = if ($binDir) { Split-Path -Parent $binDir } else { $null }
    $appDir = if ($mysqlDir) { Split-Path -Parent $mysqlDir } else { $null }

    foreach ($base in @($binDir, $mysqlDir, $appDir)) {
        if (-not $base) { continue }
        foreach ($name in @('my.ini', 'my.cnf')) {
            $iniPath = Join-Path $base $name
            if (Test-Path -LiteralPath $iniPath) {
                $ini = Read-MyIniFile -Path $iniPath
                if ($ini.dataDir) { $candidates.Add($ini.dataDir) }
            }
        }
    }

    if ($mysqlDir) { $candidates.Add((Join-Path $mysqlDir 'data')) }
    if ($appDir) { $candidates.Add((Join-Path $appDir 'data')) }

    foreach ($candidate in $candidates) {
        if ([string]::IsNullOrWhiteSpace($candidate)) { continue }
        $expanded = [Environment]::ExpandEnvironmentVariables($candidate)
        if (-not [IO.Path]::IsPathRooted($expanded)) {
            $baseDir = if ($appDir) { $appDir } else { $binDir }
            $expanded = Join-Path $baseDir $expanded
        }
        if (Test-DataDir $expanded) { return $expanded }
    }

    return $null
}

# ── اكتشاف الخدمات والعمليات والنسخ المحمولة ───────────────────
function Get-MySqlServiceInfo {
    $result = @()

    try {
        $services = Get-CimInstance Win32_Service -ErrorAction SilentlyContinue |
            Where-Object {
                $_.Name -match '(?i)mysql|maria' -or
                $_.DisplayName -match '(?i)mysql|maria' -or
                ($_.PathName -and $_.PathName -match '(?i)mysqld')
            }
    } catch {
        return @()
    }

    foreach ($svc in $services) {
        $raw = ("$($svc.PathName)").Trim()
        $exe = $null
        $dataDir = $null
        $port = $null
        $defaults = $null

        if ($raw) {
            if ($raw -match '^\s*"([^"]+)"') { $exe = $Matches[1] }
            elseif ($raw -match '^\s*(\S+\.exe)') { $exe = $Matches[1] }

            $fromLine = Get-CommandLineOption -CommandLine $raw -Name 'datadir'
            if ($fromLine) { $dataDir = $fromLine }
            $defaults = Get-CommandLineOption -CommandLine $raw -Name 'defaults-file'
            $portText = Get-CommandLineOption -CommandLine $raw -Name 'port'
            if ($portText -match '^\d+$') { $port = [int]$portText }
        }

        if ($defaults) {
            $ini = Read-MyIniFile -Path $defaults
            if (-not $dataDir -and $ini.dataDir) { $dataDir = $ini.dataDir }
            if ($null -eq $port -and $ini.port) { $port = [int]$ini.port }
        }

        # إن لم يُذكر datadir صراحةً، نستنتجه من موقع mysqld.exe نفسه.
        if (-not $dataDir -and $exe) {
            $dataDir = Get-DataDirNearExe -ExePath $exe -DefaultsFile $defaults
        }

        $result += [pscustomobject]@{
            Name        = $svc.Name
            DisplayName = $svc.DisplayName
            State       = $svc.State
            StartMode   = $svc.StartMode
            PathName    = $raw
            ExePath     = $exe
            DataDir     = $dataDir
            Port        = $port
            IniFile     = $defaults
            Source      = 'service'
        }
    }

    return $result
}

function Get-RunningMySql {
    $found = @()
    try {
        $procs = Get-CimInstance Win32_Process -Filter "Name='mysqld.exe'" -ErrorAction SilentlyContinue
        foreach ($p in $procs) {
            $dataDir = $null
            $port = $null
            $defaults = $null

            $fromLine = Get-CommandLineOption -CommandLine $p.CommandLine -Name 'datadir'
            if ($fromLine) { $dataDir = $fromLine }

            $defaults = Get-CommandLineOption -CommandLine $p.CommandLine -Name 'defaults-file'
            if ($defaults) {
                $ini = Read-MyIniFile -Path $defaults
                if (-not $dataDir -and $ini.dataDir) { $dataDir = $ini.dataDir }
                if (-not $port -and $ini.port) { $port = [int]$ini.port }
            }

            $portText = Get-CommandLineOption -CommandLine $p.CommandLine -Name 'port'
            if ($portText -match '^\d+$') { $port = [int]$portText }

            if (-not $dataDir -and $p.ExecutablePath) {
                $dataDir = Get-DataDirNearExe -ExePath $p.ExecutablePath -DefaultsFile $defaults
            }

            $found += [pscustomobject]@{
                ProcessId   = $p.ProcessId
                ExePath     = $p.ExecutablePath
                CommandLine = $p.CommandLine
                DataDir     = $dataDir
                Port        = $port
                Source      = 'process'
            }
        }
    } catch { }
    return $found
}

# يبحث عن نسخة MySQL محمولة (داخل AppData أو مجلد برنامج) بلا خدمة.
function Find-PortableMySql {
    param([int]$MaxDepth = 5, [int]$MaxResults = 5)

    $roots = @(
        $env:LOCALAPPDATA,
        $env:APPDATA,
        $env:ProgramData,
        $env:ProgramFiles,
        ${env:ProgramFiles(x86)}
    ) | Where-Object { $_ -and (Test-Path -LiteralPath $_) } | Select-Object -Unique

    $found = @()

    foreach ($root in $roots) {
        if ($found.Count -ge $MaxResults) { break }
        try {
            $exes = Get-ChildItem -LiteralPath $root -Recurse -Depth $MaxDepth -Filter 'mysqld.exe' -File -Force -ErrorAction SilentlyContinue
        } catch { continue }

        foreach ($exe in $exes) {
            if ($found.Count -ge $MaxResults) { break }
            $dataDir = Get-DataDirNearExe -ExePath $exe.FullName
            if (-not $dataDir) { continue }

            $port = $null
            $iniPath = Get-MyIniNearExe -ExePath $exe.FullName
            if ($iniPath) { $port = (Read-MyIniFile -Path $iniPath).port }

            $found += [pscustomobject]@{
                ExePath   = $exe.FullName
                DataDir   = $dataDir
                Port      = $port
                ProcessId = $null
                Running   = $false
                Source    = 'portable'
            }
        }
    }

    return $found
}

# يبني قائمة أهداف موحّدة من العمليات والخدمات والنسخ المحمولة.
function Get-MySqlTargets {
    param($Services)

    $targets = @()
    $seen = @{}

    foreach ($p in (Get-RunningMySql)) {
        $key = if ($p.DataDir) { $p.DataDir.ToLowerInvariant() } else { "exe:$($p.ExePath)" }
        if ($seen.ContainsKey($key)) { continue }
        $seen[$key] = $true
        $targets += [pscustomobject]@{
            Recency     = (Get-DataDirRecency $p.DataDir)
            DataDir     = $p.DataDir
            Exe         = $p.ExePath
            Port        = $p.Port
            ProcessId   = $p.ProcessId
            Running     = $true
            Source      = 'process'
            CommandLine = $p.CommandLine
            Service     = $null
        }
    }

    foreach ($s in $Services) {
        if (-not $s.DataDir) { continue }
        $key = $s.DataDir.ToLowerInvariant()
        if ($seen.ContainsKey($key)) { continue }
        $seen[$key] = $true
        $targets += [pscustomobject]@{
            Recency     = (Get-DataDirRecency $s.DataDir)
            DataDir     = $s.DataDir
            Exe         = $s.ExePath
            Port        = $s.Port
            ProcessId   = $null
            Running     = ($s.State -eq 'Running')
            Source      = 'service'
            CommandLine = $s.PathName
            Service     = $s
        }
    }

    foreach ($x in (Find-PortableMySql)) {
        $key = $x.DataDir.ToLowerInvariant()
        if ($seen.ContainsKey($key)) { continue }
        $seen[$key] = $true
        $targets += [pscustomobject]@{
            Recency     = (Get-DataDirRecency $x.DataDir)
            DataDir     = $x.DataDir
            Exe         = $x.ExePath
            Port        = $x.Port
            ProcessId   = $null
            Running     = $false
            Source      = 'portable'
            CommandLine = $null
            Service     = $null
        }
    }

    return $targets
}

# ── كلمات السر من ملفات الإعداد ────────────────────────────────
function Expand-PasswordVariants {
    param([string]$Value)

    $list = @()
    if ($null -eq $Value) { return @('') }
    $list += $Value

    # بعض البرامج تخزّن كلمة السر بترميز Base64.
    if ($Value -match '^[A-Za-z0-9+/]{8,}={0,2}$') {
        try {
            $bytes = [Convert]::FromBase64String($Value)
            $decoded = [Text.Encoding]::UTF8.GetString($bytes)
            if ($decoded -match '^[\x20-\x7E]{3,}$' -and $decoded -ne $Value) { $list += $decoded }
        } catch { }
    }

    return $list
}

function Find-ShopConfigCredentials {
    param(
        [int]$SearchSeconds = 30,
        [int]$MaxFiles = 2000
    )

    $extensions = @('.ini', '.cnf', '.env', '.json', '.xml', '.config', '.yml', '.yaml', '.properties', '.conf')
    $excludePattern = '(?i)\\\\Windows\\\\|\\\\node_modules\\\\|\\\$Recycle\.Bin|\\\\Temp\\\\|\\\\Vexnar-Pull'
    $roots = @(
        $env:LOCALAPPDATA,
        $env:APPDATA,
        $env:ProgramData,
        ${env:ProgramFiles(x86)},
        $env:ProgramFiles,
        'C:\',
        'D:\'
    ) | Where-Object { $_ -and (Test-Path -LiteralPath $_) } | Select-Object -Unique

    $deadline = (Get-Date).AddSeconds($SearchSeconds)
    $scanned = 0
    $results = @()

    foreach ($root in $roots) {
        if ((Get-Date) -gt $deadline -or $scanned -ge $MaxFiles) { break }

        $depth = if ($root -match '^[A-Za-z]:\\$') { 2 } else { 4 }
        try {
            $files = Get-ChildItem -LiteralPath $root -Recurse -Depth $depth -File -Force -ErrorAction SilentlyContinue |
                Where-Object {
                    $extensions -contains $_.Extension.ToLowerInvariant() -and
                    $_.Length -lt 1MB -and
                    $_.FullName -notmatch $excludePattern
                }
        } catch { continue }

        foreach ($file in $files) {
            if ((Get-Date) -gt $deadline -or $scanned -ge $MaxFiles) { break }
            $scanned++

            try { $text = [IO.File]::ReadAllText($file.FullName) } catch { continue }

            # ملفات اعتماد MySQL لا تحتوي كلمة mysql، فأرقام المنافذ شرط كافٍ أيضًا.
            if ($text -notmatch '(?i)mysql|mariadb|mysqld|3306|3307|3308|33060') { continue }

            $host2 = $null; $port2 = $null; $user2 = $null; $db2 = $null; $pass2 = $null

            if ($text -match '(?im)^\s*(?:host|hostname|server|dbhost|db_host|datasource|address)\s*[=:]\s*["'']?([A-Za-z0-9_.\-]+)') { $host2 = $Matches[1] }
            if ($text -match '(?im)^\s*(?:port|dbport|db_port)\s*[=:]\s*["'']?(\d{2,5})') { $port2 = [int]$Matches[1] }
            if ($text -match '(?im)^\s*(?:user|username|userid|user_id|uid|dbuser|db_user)\s*[=:]\s*["'']?([^"''\s;]+)') { $user2 = $Matches[1] }
            if ($text -match '(?im)^\s*(?:database|dbname|db_name|schema|catalog)\s*[=:]\s*["'']?([^"''\s;]+)') { $db2 = $Matches[1] }

            if ($text -match '(?im)^\s*(?:password|passwd|pwd|pass|dbpass|db_password)\s*[=:]\s*["'']?([^"''\s;]+)') {
                $candidate = $Matches[1]
                if ($candidate -notmatch '(?i)change_me|your_password|example|=x') { $pass2 = $candidate }
            }

            if (-not $user2 -and $text -match '(?i)(?:user\s*id|uid)\s*=\s*([^;''"\s]+)') { $user2 = $Matches[1] }
            if ($null -eq $pass2 -and $text -match '(?i)(?:password|pwd)\s*=\s*([^;''"\s]+)') { $pass2 = $Matches[1] }

            if ($text -match '(?i)(?:mysql|mariadb)://([^:@\s/]+):([^@\s/]*)@([^/\s:]+)') {
                if (-not $user2) { $user2 = $Matches[1] }
                if ($null -eq $pass2) { $pass2 = $Matches[2] }
                if (-not $host2) { $host2 = $Matches[3] }
            }

            if (-not $user2 -and $null -eq $port2) { continue }

            $results += [pscustomobject]@{
                Path     = $file.FullName
                Host     = $host2
                Port     = $port2
                User     = $user2
                Password = $pass2
                Database = $db2
            }
        }
    }

    return $results
}

# ── محاولات الاتصال العادية ────────────────────────────────────
function Add-AccessCandidate {
    param(
        $List,
        $Seen,
        [string]$User,
        [string]$Password,
        [int]$Port,
        [string]$Source
    )

    if ([string]::IsNullOrWhiteSpace($User)) { return }
    if (-not $Port -or $Port -le 0) { $Port = 3306 }

    $key = '{0}|{1}|{2}' -f $User.ToLowerInvariant(), $Password, $Port
    if ($Seen.ContainsKey($key)) { return }
    $Seen[$key] = $true

    $List.Add([pscustomobject]@{
            User     = $User
            Password = $Password
            Port     = [int]$Port
            Source   = $Source
        })
}

function Test-CredentialCandidate {
    param([string]$User, [string]$Password, [int]$Port, [string]$Host2 = '127.0.0.1')

    $cnf = $null
    try {
        $cnf = New-CnfFile -User $User -Password $Password -DbHost $Host2 -Port $Port
        $info = Test-MySqlConnection -Cnf $cnf
        if ($info) {
            return [pscustomobject]@{ Ok = $true; Info = $info; Cnf = $cnf }
        }
    } catch { }

    if ($cnf) { Remove-CnfFile -Path $cnf }
    return [pscustomobject]@{ Ok = $false; Info = $null; Cnf = $null }
}

# ── تجاوز المصادقة ─────────────────────────────────────────────
function Get-BypassTarget {
    param(
        $Targets,
        [string]$DataDir,
        [string]$MysqldExe,
        [string]$ServiceName,
        [string]$ServerBin,
        [int[]]$PreferPorts
    )

    $chosen = $null

    if ($DataDir -and (Test-DataDir $DataDir)) {
        $chosen = $Targets | Where-Object { $_.DataDir -and (Test-SameDataDir $_.DataDir $DataDir) } | Select-Object -First 1
        if (-not $chosen) {
            $exe = $MysqldExe
            if (-not $exe -and $ServerBin) {
                $candidate = Join-Path $ServerBin 'mysqld.exe'
                if (Test-Path -LiteralPath $candidate) { $exe = $candidate }
            }
            if (-not $exe) { $exe = Get-DataDirNearExeExe -DataDir $DataDir }
            $chosen = [pscustomobject]@{ DataDir = $DataDir; Exe = $exe; Service = $null; Running = $false; CommandLine = $null; Source = 'explicit' }
        }
    }

    if (-not $chosen -and $ServiceName) {
        $chosen = $Targets | Where-Object { $_.Service -and $_.Service.Name -eq $ServiceName } | Select-Object -First 1
    }

    if (-not $chosen) {
        # التشغيل الجاري أولًا (قاعدة المتجر الحيّة)، ثم خدمات، ثم نسخ محمولة.
        $order = @{ 'process' = 0; 'service' = 1; 'portable' = 2 }
        if (-not $PreferPorts) { $PreferPorts = @() }
        $chosen = $Targets |
            Where-Object { $_.Exe -and (Test-Path -LiteralPath $_.Exe) } |
            Sort-Object @{ Expression = { $order[$_.Source] } }, `
                @{ Expression = { if ($_.Port -and ($PreferPorts -contains [int]$_.Port)) { 0 } else { 1 } } }, `
                @{ Expression = { if ($_.Running) { 0 } else { 1 } } }, `
                @{ Expression = { $_.Recency }; Descending = $true } |
            Select-Object -First 1
    }

    if (-not $chosen) { return $null }

    $exe = $chosen.Exe
    if (-not $exe -and $ServerBin) {
        $candidate = Join-Path $ServerBin 'mysqld.exe'
        if (Test-Path -LiteralPath $candidate) { $exe = $candidate }
    }
    if (-not $exe -or -not (Test-Path -LiteralPath $exe)) { return $null }

    if (-not $chosen.DataDir -or -not (Test-DataDir $chosen.DataDir)) { return $null }

    $service = if ($chosen.Service) { $chosen.Service } else { $null }
    $wasRunningService = [bool]($service -and $service.State -eq 'Running')

    # إعداد حساس مخزَّن في قاموس البيانات: يجب أن يطابق عند تشغيل نسخة أخرى.
    $lowerCase = $null
    if ($service -and $service.IniFile) {
        $ini = Read-MyIniFile -Path $service.IniFile
        if ($null -ne $ini.lowerCase) { $lowerCase = [int]$ini.lowerCase }
    }
    if ($null -eq $lowerCase) {
        $guessIni = Join-Path (Split-Path -Parent $chosen.DataDir.TrimEnd('\')) 'my.ini'
        if (Test-Path -LiteralPath $guessIni) {
            $ini = Read-MyIniFile -Path $guessIni
            if ($null -ne $ini.lowerCase) { $lowerCase = [int]$ini.lowerCase }
        }
    }

    return [pscustomobject]@{
        DataDir     = $chosen.DataDir
        Exe         = $exe
        Service     = $service
        WasRunning  = $wasRunningService
        Running     = [bool]$chosen.Running
        Source      = $chosen.Source
        CommandLine = $chosen.CommandLine
        LowerCase   = $lowerCase
        Readable    = (Test-DataDirReadable $chosen.DataDir)
    }
}

function Get-DataDirNearExeExe {
    param([string]$DataDir)
    if (-not $DataDir) { return $null }
    $parent = Split-Path -Parent $DataDir.TrimEnd('\')
    if (-not $parent) { return $null }
    foreach ($candidate in @((Join-Path $parent 'bin\mysqld.exe'), (Join-Path $parent 'mysql\bin\mysqld.exe'))) {
        if (Test-Path -LiteralPath $candidate) { return $candidate }
    }
    return $null
}

# يوقف عمليات mysqld الجارية التي تستخدم نفس الملف التنفيذي، ويحفظ أمر إعادتها.
function Stop-PortableServer {
    param([Parameter(Mandatory = $true)]$Target)

    $saved = @()
    $procs = Get-CimInstance Win32_Process -Filter "Name='mysqld.exe'" -ErrorAction SilentlyContinue |
        Where-Object { $_.ExecutablePath -and ($_.ExecutablePath -ieq $Target.Exe) }

    foreach ($p in @($procs)) {
        $argsText = ''
        if ($p.CommandLine) {
            $cl = $p.CommandLine.Trim()
            if ($cl.StartsWith('"')) {
                $end = $cl.IndexOf('"', 1)
                if ($end -gt 0) { $argsText = $cl.Substring($end + 1).Trim() }
            } elseif ($p.ExecutablePath -and $cl.StartsWith($p.ExecutablePath, [StringComparison]::OrdinalIgnoreCase)) {
                $argsText = $cl.Substring($p.ExecutablePath.Length).Trim()
            }
        }

        $saved += [pscustomobject]@{ exe = $p.ExecutablePath; args = $argsText; pid = $p.ProcessId }
        Write-Log ('إيقاف خادم MySQL مؤقتًا (PID {0}) لإتاحة الملفات...' -f $p.ProcessId) 'STEP'
        try { Stop-Process -Id $p.ProcessId -Force -ErrorAction Stop } catch {
            Write-Log ('تعذر إيقاف العملية {0}: {1}' -f $p.ProcessId, $_.Exception.Message) 'WARN'
        }
    }

    for ($i = 0; $i -lt 60; $i++) {
        $still = Get-CimInstance Win32_Process -Filter "Name='mysqld.exe'" -ErrorAction SilentlyContinue |
            Where-Object { $_.ExecutablePath -and ($_.ExecutablePath -ieq $Target.Exe) }
        if (-not $still) { break }
        Start-Sleep -Milliseconds 500
    }

    return $saved
}

function Wait-ForPipeServer {
    param([string]$Pipe, [int]$ProcessId, [int]$TimeoutSeconds = 120)

    if (-not $script:MySql -or -not $script:MySql.Exe) { return $false }

    $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
    while ((Get-Date) -lt $deadline) {
        if ($ProcessId -gt 0 -and -not (Get-Process -Id $ProcessId -ErrorAction SilentlyContinue)) {
            return $false
        }
        try {
            $probe = @('--protocol=PIPE', ('--socket=' + $Pipe), '--user=root', '--connect-timeout=3', '-e', 'SELECT 1')
            & $script:MySql.Exe @probe 2>&1 | Out-Null
            if ($LASTEXITCODE -eq 0) { return $true }
        } catch { }
        Start-Sleep -Seconds 2
    }

    return $false
}

function Start-BypassServer {
    param(
        [Parameter(Mandatory = $true)]$Target,
        [string]$WorkDir
    )

    if (-not $WorkDir) { $WorkDir = $script:ToolRoot }

    $pipe = 'VexnarPull_' + [guid]::NewGuid().ToString('N').Substring(0, 10)
    $logPath = Join-Path $WorkDir $script:BypassMarkerFile
    $pidPath = Join-Path $WorkDir 'bypass-server.pid'

    $state = [ordered]@{
        serviceName = if ($Target.Service) { $Target.Service.Name } else { $null }
        wasRunning  = [bool]$Target.WasRunning
        dataDir     = $Target.DataDir
        pipe        = $pipe
        pid         = $null
        startedAt   = (Get-Date).ToString('o')
        processes   = @()
    }

    if ($state.wasRunning) {
        Save-PendingState -State $state
        Write-Log ('إيقاف خدمة {0} مؤقتًا لإتاحة مجلد البيانات...' -f $state.serviceName) 'STEP'
        Stop-Service -Name $state.serviceName -Force -ErrorAction Stop
        if (-not (Wait-ServiceState -Name $state.serviceName -State 'Stopped' -TimeoutSeconds 120)) {
            Restore-ServerState
            throw ('لم تتوقف الخدمة {0} خلال 120 ثانية.' -f $state.serviceName)
        }
    } elseif ($Target.Running -and -not $Target.Service) {
        # خادم محمول يعمل: نوقفه ونحفظ أمره لنعيده بعد السحب.
        $state.processes = @(Stop-PortableServer -Target $Target)
        Save-PendingState -State $state
    } else {
        Save-PendingState -State $state
    }

    if (Test-Path -LiteralPath $logPath) { Remove-Item -LiteralPath $logPath -Force -ErrorAction SilentlyContinue }

    $arguments = @(
        '--no-defaults',
        ('--datadir="' + $Target.DataDir.TrimEnd('\') + '"'),
        '--skip-grant-tables',
        '--skip-networking',
        '--enable-named-pipe',
        ('--socket=' + $pipe),
        '--loose-mysqlx=0',
        '--skip-log-bin',
        ('--log-error="' + $logPath + '"'),
        ('--pid-file="' + $pidPath + '"'),
        ('--tmpdir="' + $env:TEMP.TrimEnd('\') + '"')
    )
    if ($null -ne $Target.LowerCase) { $arguments += ('--lower-case-table-names=' + $Target.LowerCase) }

    Write-Log ('تشغيل خادم مؤقت للقراءة فقط من: {0}' -f $Target.DataDir) 'STEP'

    $proc = $null
    $ready = $false
    $tail = ''

    for ($attempt = 1; $attempt -le 2; $attempt++) {
        if (Test-Path -LiteralPath $logPath) { Remove-Item -LiteralPath $logPath -Force -ErrorAction SilentlyContinue }

        $proc = Start-Process -FilePath $Target.Exe -ArgumentList ($arguments -join ' ') -PassThru -WindowStyle Hidden
        $state.pid = $proc.Id
        Save-PendingState -State $state

        if (Wait-ForPipeServer -Pipe $pipe -ProcessId $proc.Id -TimeoutSeconds 120) {
            $ready = $true
            break
        }

        $tail = ''
        if (Test-Path -LiteralPath $logPath) {
            try { $tail = ((Get-Content -LiteralPath $logPath -Tail 12) -join ' | ') } catch { }
        }
        try { if (-not $proc.HasExited) { Stop-Process -Id $proc.Id -Force } } catch { }
        Start-Sleep -Seconds 2

        # إعداد قاموس البيانات لا يُغيَّر: نقرأ القيمة الصحيحة من رسالة الخطأ ونعيد المحاولة.
        if ($attempt -eq 1 -and $tail -match "data dictionary \('(\d)'\)") {
            $needed = [int]$Matches[1]
            Write-Log ('بيانات المحل مهيّأة بـlower_case_table_names={0}؛ إعادة المحاولة به.' -f $needed) 'WARN'
            $arguments = @($arguments | Where-Object { $_ -notmatch '^--lower-case-table-names=' })
            $arguments += ('--lower-case-table-names=' + $needed)
            continue
        }

        Restore-ServerState
        throw ('تعذر تشغيل خادم MySQL مؤقت. {0}' -f $tail)
    }

    if (-not $ready) {
        Restore-ServerState
        throw ('تعذر تشغيل خادم MySQL مؤقت. {0}' -f $tail)
    }

    return [pscustomobject]@{ Pipe = $pipe; ProcessId = $proc.Id; State = $state }
}

function Stop-BypassServer {
    param($Session)

    if (-not $Session) { return }

    if ($script:MySql -and $script:MySql.Exe) {
        try {
            $shutdownArgs = @('--protocol=PIPE', ('--socket=' + $Session.Pipe), '--user=root', '--connect-timeout=5', '-e', 'SHUTDOWN')
            & $script:MySql.Exe @shutdownArgs 2>&1 | Out-Null
        } catch { }
    }

    $stoppedCleanly = $false
    for ($i = 0; $i -lt 40; $i++) {
        if (-not (Get-Process -Id $Session.ProcessId -ErrorAction SilentlyContinue)) { $stoppedCleanly = $true; break }
        Start-Sleep -Milliseconds 500
    }

    if (-not $stoppedCleanly) {
        Write-Log 'الخادم المؤقت لم يتوقف بلطف؛ يُغلق قسريًا.' 'WARN'
        try { Stop-Process -Id $Session.ProcessId -Force -ErrorAction SilentlyContinue } catch { }
        Start-Sleep -Seconds 2
    } else {
        # لا نُبقي أثرًا على الفلاشة بعد إغلاق نظيف؛ السجل يبقى فقط عند فشل الإغلاق.
        foreach ($name in @($script:BypassMarkerFile, 'bypass-server.pid')) {
            Remove-Item -LiteralPath (Join-Path $script:ToolRoot $name) -Force -ErrorAction SilentlyContinue
        }
    }
}

function Complete-Bypass {
    param($Session)

    if ($Session) {
        Stop-BypassServer -Session $Session
    }
    Restore-ServerState
}

# ── تشخيص عند الفشل ────────────────────────────────────────────
function Write-AccessDiagnosis {
    param(
        [string]$Reason,
        [string]$Message,
        $Services,
        $Targets,
        $Attempts
    )

    try {
        $stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
        $dir = Join-Path $script:ToolRoot 'out'
        if (-not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Force -Path $dir | Out-Null }
        $path = Join-Path $dir ('access-diagnosis-{0}.txt' -f $stamp)

        $lines = @()
        $lines += 'Vexnar-Pull 1.1.1 — تقرير تعذّر الوصول'
        $lines += ('الوقت    : {0}' -f (Get-Date).ToString('yyyy-MM-dd HH:mm:ss'))
        $lines += ('الجهاز  : {0} — المستخدم {1} — مدير: {2}' -f $env:COMPUTERNAME, $env:USERNAME, (Test-IsAdmin))
        $lines += ('السبب   : {0}' -f $Reason)
        if ($Message) { $lines += ('التفصيل : {0}' -f $Message) }
        $lines += ''
        $lines += '[الخدمات]'
        if ($Services -and @($Services).Count -gt 0) {
            foreach ($s in @($Services)) {
                $lines += ('  {0} | {1} | datadir={2} | {3}' -f $s.Name, $s.State, $s.DataDir, $s.PathName)
            }
        } else { $lines += '  (لا شيء)' }
        $lines += ''
        $lines += '[الأهداف المكتشفة]'
        if ($Targets -and @($Targets).Count -gt 0) {
            foreach ($t in @($Targets)) {
                $lines += ('  {0} | {1} | datadir={2} | يعمل={3} | {4}' -f $t.Source, $t.Exe, $t.DataDir, $t.Running, $t.CommandLine)
            }
        } else { $lines += '  (لا شيء)' }
        $lines += ''
        $lines += '[محاولات الاتصال]'
        foreach ($a in @($Attempts)) {
            $lines += ('  {0}@{1} | {2} | نجح={3}' -f $a.User, $a.Port, $a.Source, $a.Ok)
        }
        $lines += ''
        $lines += '[العمليات]'
        foreach ($p in (Get-RunningMySql)) {
            $lines += ('  PID {0} | {1} | {2}' -f $p.ProcessId, $p.ExePath, $p.CommandLine)
        }

        [IO.File]::WriteAllLines($path, $lines, (New-Object Text.UTF8Encoding($true)))
        Write-Log ('تقرير التشخيص: {0}' -f $path) 'STEP'
    } catch { }
}

# ── المنسّق ────────────────────────────────────────────────────
function Resolve-MySqlAccess {
    param(
        [int]$Port = 0,
        [string]$User,
        [string]$Password,
        [string]$ServerBin,
        [string]$DataDir,
        [string]$MysqldExe,
        [string]$ServiceName,
        [switch]$AllowBypass,
        [int]$MaxCommonPasswords = 4,
        [int]$SearchSeconds = 30,
        [int]$MaxConfigFiles = 2000,
        [switch]$Quiet
    )

    $note = {
        param([string]$Message, [string]$Level = 'DATA')
        if (-not $Quiet) { Write-Log $Message $Level }
    }

    # 1) تنظيف أي حالة سابقة انقطعت في المنتصف.
    $clientError = $null
    try {
        Get-MySqlClientPaths -ServerBin $ServerBin | Out-Null
    } catch {
        $clientError = $_
    }

    Restore-ServerState

    if ($clientError) {
        return [pscustomobject]@{ Ok = $false; Reason = 'no-client'; Message = $clientError.Exception.Message; Attempts = @(); Services = @(); Targets = @() }
    }

    $services = Get-MySqlServiceInfo
    $targets = Get-MySqlTargets -Services $services
    $attempts = @()
    $seen = @{}

    # عند تحديد مجلد بيانات صراحةً نلتصق بخادمه: نفس المنفذ، ونتحقق من @@datadir.
    $pinnedTarget = $null
    if ($DataDir) {
        $pinnedTarget = $targets | Where-Object { $_.DataDir -and (Test-SameDataDir $_.DataDir $DataDir) } | Select-Object -First 1
        if ($pinnedTarget -and $pinnedTarget.Port -and $Port -le 0) { $Port = [int]$pinnedTarget.Port }
    }

    $ports = New-Object System.Collections.Generic.List[int]
    if ($Port -gt 0) {
        # منفذ محدَّد صراحة يعني: لا تبحث في منافذ أخرى.
        $ports.Add($Port)
    } else {
        # خوادم البرامج المحمولة أولًا، ثم الخدمات، ثم المنافذ المعتادة.
        foreach ($t in $targets) { if ($t.Source -eq 'process' -and $t.Port) { $ports.Add([int]$t.Port) } }
        foreach ($svc in $services) { if ($svc.Port) { $ports.Add([int]$svc.Port) } }
        foreach ($p in @(3306, 3307, 3308)) { $ports.Add($p) }
    }
    $ports = @($ports | Select-Object -Unique)

    $candidates = New-Object System.Collections.Generic.List[object]

    # أ) بيانات مقدَّمة صراحة.
    if ($User) {
        Add-AccessCandidate -List $candidates -Seen $seen -User $User -Password $Password -Port $(if ($Port -gt 0) { $Port } else { 3306 }) -Source 'المستخدم المقدَّم'
    }

    # ب) ملفات إعداد البرنامج (root.cnf وأمثاله).
    & $note 'البحث عن بيانات الدخول في ملفات إعداد البرنامج...' 'STEP'
    $configs = @(Find-ShopConfigCredentials -SearchSeconds $SearchSeconds -MaxFiles $MaxConfigFiles)

    # المنافذ التي عليها خادم يعمل تُجرَّب أولًا، فلا نضيع وقتًا على منفذ قديم.
    $livePorts = @($targets | Where-Object { $_.Port } | ForEach-Object { [int]$_.Port })
    $configs = @($configs | Sort-Object @{ Expression = {
                if ($_.Port -and ($livePorts -contains [int]$_.Port)) { 0 }
                elseif (-not $_.Port) { 1 }
                else { 2 }
            }
        })

    foreach ($cfg in $configs) {
        if (-not $cfg.User) { continue }
        $cfgPort = if ($cfg.Port) { [int]$cfg.Port } elseif ($Port -gt 0) { $Port } else { 3306 }
        foreach ($variant in (Expand-PasswordVariants $cfg.Password)) {
            Add-AccessCandidate -List $candidates -Seen $seen -User $cfg.User -Password $variant -Port $cfgPort -Source ('ملف إعداد: ' + (Split-Path -Leaf $cfg.Path))
        }
        if ($candidates.Count -ge 12) { break }
    }
    if ($configs.Count -gt 0) {
        & $note ('فحص {0} ملف إعداد مرشّح.' -f $configs.Count) 'DATA'
    }

    # ج) my.ini (بما فيها ملفات الخدمات).
    $iniPaths = New-Object System.Collections.Generic.List[string]
    foreach ($svc in $services) { if ($svc.IniFile) { $iniPaths.Add($svc.IniFile) } }
    foreach ($p in @('C:\ProgramData\MySQL', 'D:\ProgramData\MySQL')) {
        if (-not (Test-Path -LiteralPath $p)) { continue }
        try {
            Get-ChildItem -LiteralPath $p -Recurse -Filter 'my.ini' -ErrorAction SilentlyContinue |
                ForEach-Object { $iniPaths.Add($_.FullName) }
        } catch { }
    }

    foreach ($iniPath in ($iniPaths | Select-Object -Unique)) {
        $ini = Read-MyIniFile -Path $iniPath
        if (-not $ini.user) { continue }
        $iniPort = if ($ini.port) { [int]$ini.port } elseif ($Port -gt 0) { $Port } else { 3306 }
        Add-AccessCandidate -List $candidates -Seen $seen -User $ini.user -Password $ini.password -Port $iniPort -Source ('my.ini: ' + (Split-Path -Leaf $iniPath))
    }

    # د) محاولات محدودة بكلمات شائعة.
    $guesses = 0
    foreach ($guess in ($script:DefaultCommonPasswords | Select-Object -First $MaxCommonPasswords)) {
        foreach ($p in $ports) {
            if ($guesses -ge $MaxCommonPasswords) { break }
            Add-AccessCandidate -List $candidates -Seen $seen -User 'root' -Password $guess -Port $p -Source 'كلمة سر شائعة'
            $guesses++
        }
        if ($guesses -ge $MaxCommonPasswords) { break }
    }

    # هـ) التجربة.
    $index = 0
    foreach ($candidate in $candidates) {
        if ($pinnedTarget -and $pinnedTarget.Port -and [int]$candidate.Port -ne [int]$pinnedTarget.Port) { continue }
        if ($Port -gt 0 -and [int]$candidate.Port -ne $Port) { continue }
        $index++
        & $note ('محاولة اتصال {0}/{1}: مستخدم {2} على منفذ {3} ({4})' -f $index, $candidates.Count, $candidate.User, $candidate.Port, $candidate.Source) 'DATA'

        $result = Test-CredentialCandidate -User $candidate.User -Password $candidate.Password -Port $candidate.Port

        # عند تثبيت مجلد بيانات، نرفض اتصالًا بخادم آخر ولو نجحت كلمته.
        if ($pinnedTarget -and $result.Ok -and -not (Test-SameDataDir $result.Info.DataDir $DataDir)) {
            & $note ('منفذ {0} يعمل لكن مجلد بياناته مختلف؛ أتجاهله.' -f $candidate.Port) 'WARN'
            Remove-CnfFile -Path $result.Cnf
            $result = [pscustomobject]@{ Ok = $false; Info = $null; Cnf = $null }
        }

        $attempts += [pscustomobject]@{
            User   = $candidate.User
            Port   = $candidate.Port
            Source = $candidate.Source
            Ok     = [bool]$result.Ok
        }

        if ($result.Ok) {
            & $note ('✔ اتصال ناجح ({0}).' -f $candidate.Source) 'DATA'
            return [pscustomobject]@{
                Ok       = $true
                Mode     = 'Normal'
                User     = $candidate.User
                Password = $candidate.Password
                Host     = '127.0.0.1'
                Port     = [int]$candidate.Port
                Protocol = 'TCP'
                Socket   = $null
                Cnf      = $result.Cnf
                Info     = $result.Info
                Source   = $candidate.Source
                Session  = $null
                Services = $services
                Targets  = $targets
                Attempts = $attempts
            }
        }
    }

    if (-not $AllowBypass) {
        return [pscustomobject]@{
            Ok = $false; Reason = 'no-credentials'; Mode = $null; Cnf = $null
            Message = 'لم أجد بيانات دخول صالحة.'; Services = $services; Targets = $targets; Attempts = $attempts
        }
    }

    # و) تجاوز المصادقة.
    $preferPorts = @()
    if ($Port -gt 0) { $preferPorts += $Port }
    foreach ($cfg in $configs) { if ($cfg.Port) { $preferPorts += [int]$cfg.Port } }

    $target = Get-BypassTarget -Targets $targets -DataDir $DataDir -MysqldExe $MysqldExe -ServiceName $ServiceName -ServerBin $ServerBin -PreferPorts $preferPorts
    if (-not $target) {
        return [pscustomobject]@{
            Ok = $false; Reason = 'no-server'; Mode = $null; Cnf = $null
            Message = 'لم أجد خادم MySQL ولا مجلد بياناته.'; Services = $services; Targets = $targets; Attempts = $attempts
        }
    }

    # منفذ محدَّد صراحةً: لا نتجاوز إلى خادم على منفذ آخر.
    if ($Port -gt 0 -and (-not $target.Port -or [int]$target.Port -ne $Port)) {
        return [pscustomobject]@{
            Ok = $false; Reason = 'no-server'; Mode = $null; Cnf = $null
            Message = ('لا يوجد خادم على المنفذ {0}.' -f $Port); Services = $services; Targets = $targets; Attempts = $attempts
        }
    }

    if (-not $target.Readable -and -not (Test-IsAdmin)) {
        return [pscustomobject]@{
            Ok = $false; Reason = 'need-elevation'; Mode = $null; Cnf = $null
            Message = ('مجلد بيانات MySQL يحتاج صلاحية مدير: {0}' -f $target.DataDir)
            Services = $services; Targets = $targets; Attempts = $attempts
        }
    }

    if ($target.WasRunning -and -not (Test-IsAdmin)) {
        return [pscustomobject]@{
            Ok = $false; Reason = 'need-elevation'; Mode = $null; Cnf = $null
            Message = 'الخدمة تعمل، وإيقافها المؤقت يحتاج صلاحية مدير.'; Services = $services; Targets = $targets; Attempts = $attempts
        }
    }

    & $note 'تعذّرت المصادقة العادية؛ سأستخدم تجاوزًا مؤقتًا (بلا مصادقة، وبلا شبكة).' 'WARN'

    $session = $null
    try {
        $session = Start-BypassServer -Target $target -WorkDir $script:ToolRoot
    } catch {
        Complete-Bypass -Session $null
        if (-not (Test-IsAdmin)) {
            return [pscustomobject]@{
                Ok = $false; Reason = 'need-elevation'; Mode = $null; Cnf = $null
                Message = $_.Exception.Message; Services = $services; Targets = $targets; Attempts = $attempts
            }
        }
        return [pscustomobject]@{
            Ok = $false; Reason = 'bypass-failed'; Mode = $null; Cnf = $null
            Message = $_.Exception.Message; Services = $services; Targets = $targets; Attempts = $attempts
        }
    }

    $cnf = $null
    try {
        $cnf = New-CnfFile -User 'root' -Password '' -Protocol 'PIPE' -Socket $session.Pipe
        $info = Test-MySqlConnection -Cnf $cnf
        if (-not $info) { throw 'الخادم المؤقت يعمل لكن الاستعلام فشل.' }
    } catch {
        if ($cnf) { Remove-CnfFile -Path $cnf }
        Complete-Bypass -Session $session
        return [pscustomobject]@{
            Ok = $false; Reason = 'bypass-failed'; Mode = $null; Cnf = $null
            Message = $_.Exception.Message; Services = $services; Targets = $targets; Attempts = $attempts
        }
    }

    return [pscustomobject]@{
        Ok       = $true
        Mode     = 'Bypass'
        User     = 'root'
        Password = ''
        Host     = 'localhost'
        Port     = 0
        Protocol = 'PIPE'
        Socket   = $session.Pipe
        Cnf      = $cnf
        Info     = $info
        Source   = 'تجاوز مصادقة مؤقت (skip-grant-tables)'
        Session  = $session
        Services = $services
        Targets  = $targets
        Attempts = $attempts
    }
}
