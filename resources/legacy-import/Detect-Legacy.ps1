# Detect-Legacy.ps1 — كشف قواعد البيانات الموجودة على الحاسوب (قراءة فقط، بلا تعديل)
#
# يُستدعى من Vexnar عند أول تشغيل. يكتب تقرير JSON في OutFile:
#   - أهداف MySQL/MariaDB (خدمات، عمليات، نسخ محمولة) مع مجلد البيانات والمنفذ
#   - خدمات محركات أخرى (SQL Server، Firebird، PostgreSQL...) للعلم
#   - ملفات قواعد محلية محتملة (.db .sqlite .mdb .accdb .fdb ...) مع أول 16 بايت
#   - البرامج المثبتة التي لها مجلد تثبيت (لتصنيف الملفات)
# لا يقرأ أي كلمة سر ولا يكتب في قاعدة بيانات.

param(
    [Parameter(Mandatory = $true)][string]$OutFile,
    [int]$MaxFileScanSeconds = 25,
    [int]$MaxFiles = 200
)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'Pull-Common.ps1')

Initialize-Tool

$result = [ordered]@{
    ok                = $true
    generatedAt       = (Get-Date).ToString('yyyy-MM-ddTHH:mm:ss')
    machine           = $env:COMPUTERNAME
    mysql             = [ordered]@{
        targets    = @()
        services   = @()
        clientBins = @()
    }
    otherServices     = @()
    installedPrograms = @()
    files             = @()
    warnings          = @()
}

try {
    $services = @(Get-MySqlServiceInfo)
    $targets = @(Get-MySqlTargets -Services $services)

    $result.mysql.services = @($services | ForEach-Object {
            [ordered]@{
                name        = $_.Name
                displayName = $_.DisplayName
                state       = $_.State
                pathName    = $_.PathName
                exePath     = $_.ExePath
                dataDir     = $_.DataDir
                port        = $_.Port
            }
        })

    $result.mysql.targets = @($targets | ForEach-Object {
            [ordered]@{
                dataDir      = $_.DataDir
                port         = $_.Port
                exe          = $_.Exe
                running      = [bool]$_.Running
                source       = $_.Source
                processId    = $_.ProcessId
                serviceName  = if ($_.Service) { $_.Service.Name } else { $null }
                serviceState = if ($_.Service) { $_.Service.State } else { $null }
            }
        })

    $bins = @()
    foreach ($t in $targets) {
        if (-not $t.Exe) { continue }
        $dir = Split-Path -Parent $t.Exe
        if ($dir -and (Test-Path -LiteralPath (Join-Path $dir 'mysql.exe')) -and (Test-Path -LiteralPath (Join-Path $dir 'mysqldump.exe'))) {
            $bins += $dir
        }
    }
    $result.mysql.clientBins = @($bins | Select-Object -Unique)
} catch {
    $result.warnings += ('mysql: ' + $_.Exception.Message)
}

# ── خدمات محركات أخرى (للعلم فقط) ──────────────────────────────
try {
    $other = Get-CimInstance Win32_Service -ErrorAction SilentlyContinue | Where-Object {
        ($_.Name -match '(?i)MSSQL|SQLSERVER|Firebird|postgres') -or
        ($_.DisplayName -match '(?i)SQL Server|Firebird|PostgreSQL') -or
        ($_.PathName -and $_.PathName -match '(?i)sqlservr\.exe|firebird|fbserver|postgres\.exe')
    }
    foreach ($s in $other) {
        $kind = 'other'
        $probe = ("$($s.Name) $($s.DisplayName) $($s.PathName)")
        if ($probe -match '(?i)mssql|sqlservr|SQL Server') { $kind = 'sqlserver' }
        elseif ($probe -match '(?i)firebird|fbserver|fbguard') { $kind = 'firebird' }
        elseif ($probe -match '(?i)postgres') { $kind = 'postgres' }
        $result.otherServices += [ordered]@{
            name        = $s.Name
            displayName = $s.DisplayName
            state       = $s.State
            kind        = $kind
            pathName    = $s.PathName
        }
    }
} catch {
    $result.warnings += ('otherServices: ' + $_.Exception.Message)
}

# ── البرامج المثبتة ────────────────────────────────────────────
$programs = @()
try {
    $regPaths = @(
        'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*',
        'HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*',
        'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*'
    )
    $seenProgram = @{}
    foreach ($rp in $regPaths) {
        try {
            Get-ItemProperty -Path $rp -ErrorAction SilentlyContinue | ForEach-Object {
                $name = [string]$_.DisplayName
                $loc = [string]$_.InstallLocation
                if (-not $name -or -not $loc) { return }
                $loc = $loc.Trim().Trim('"')
                if (-not $loc -or -not (Test-Path -LiteralPath $loc)) { return }
                $key = ($name + '|' + $loc).ToLowerInvariant()
                if ($seenProgram.ContainsKey($key)) { return }
                $seenProgram[$key] = $true
                $programs += [pscustomobject]@{ name = $name; location = $loc }
            }
        } catch { }
    }
    $programs = @($programs | Sort-Object name | Select-Object -First 120)
    $result.installedPrograms = @($programs | ForEach-Object {
            [ordered]@{ name = $_.name; location = $_.location }
        })
} catch {
    $result.warnings += ('programs: ' + $_.Exception.Message)
}

# ── ملفات قواعد البيانات المحتملة (تعداد .NET سريع) ────────────
try {
    $exts = @('.db', '.sqlite', '.sqlite3', '.db3', '.mdb', '.accdb', '.fdb', '.gdb', '.mdf')
    $excludeRx = '(?i)\\Vexnar(\\|$)|\\Windows\\|\\\$Recycle\.Bin|\\Google\\Chrome\\|\\Microsoft\\Edge\\|\\Mozilla\\Firefox\\|\\node_modules\\|\\Temp\\|\\Packages\\|\\Cache\\|\\Crashpad\\'

    $roots = New-Object System.Collections.Generic.List[object]
    foreach ($p in $programs) {
        $roots.Add([pscustomobject]@{ path = $p.location; depth = 4; program = $p.name })
    }
    foreach ($r in @($env:ProgramData, $env:LOCALAPPDATA, $env:APPDATA)) {
        if ($r -and (Test-Path -LiteralPath $r)) {
            $roots.Add([pscustomobject]@{ path = $r; depth = 2; program = $null })
        }
    }

    $seenFiles = @{}
    $found = New-Object System.Collections.Generic.List[object]
    $watch = [Diagnostics.Stopwatch]::StartNew()
    $timeUp = $false

    foreach ($root in $roots) {
        if ($timeUp -or $found.Count -ge $MaxFiles) { break }
        if (-not (Test-Path -LiteralPath $root.path)) { continue }

        $stack = New-Object System.Collections.Generic.Stack[object]
        $stack.Push([pscustomobject]@{ dir = $root.path; depth = 0 })

        while ($stack.Count -gt 0) {
            if ($watch.Elapsed.TotalSeconds -ge $MaxFileScanSeconds -or $found.Count -ge $MaxFiles) {
                $timeUp = $true
                break
            }
            $item = $stack.Pop()
            $dir = $item.dir
            $depth = [int]$item.depth

            try {
                foreach ($file in [IO.Directory]::EnumerateFiles($dir)) {
                    if ($found.Count -ge $MaxFiles) { break }
                    $ext = [IO.Path]::GetExtension($file).ToLowerInvariant()
                    if ($exts -notcontains $ext) { continue }
                    if ($file -match $excludeRx) { continue }
                    $lk = $file.ToLowerInvariant()
                    if ($seenFiles.ContainsKey($lk)) { continue }

                    $info = $null
                    try { $info = New-Object IO.FileInfo($file) } catch { continue }
                    if ($info.Length -le 0 -or $info.Length -gt 536870912) { continue }
                    $seenFiles[$lk] = $true
                    $found.Add([pscustomobject]@{ file = $file; info = $info; ext = $ext; program = $root.program })
                }
            } catch { }

            if ($depth -lt $root.depth) {
                try {
                    foreach ($sub in [IO.Directory]::EnumerateDirectories($dir)) {
                        if ($sub -match $excludeRx) { continue }
                        try {
                            $attr = [IO.File]::GetAttributes($sub)
                            if (($attr -band [IO.FileAttributes]::ReparsePoint) -ne 0) { continue }
                        } catch { continue }
                        $stack.Push([pscustomobject]@{ dir = $sub; depth = ($depth + 1) })
                    }
                } catch { }
            }
        }
    }

    foreach ($entry in $found) {
        $full = $entry.file
        $hex = ''
        $ascii = ''
        $read = 0
        try {
            $fs = [IO.File]::Open($full, 'Open', 'Read', 'ReadWrite')
            try {
                $buf = New-Object byte[] 16
                $read = $fs.Read($buf, 0, 16)
                if ($read -gt 0) {
                    $hex = (($buf[0..($read - 1)] | ForEach-Object { $_.ToString('x2') }) -join '')
                    $ascii = -join ($buf[0..($read - 1)] | ForEach-Object {
                            if ($_ -ge 32 -and $_ -lt 127) { [char]$_ } else { '.' }
                        })
                }
            } finally {
                $fs.Dispose()
            }
        } catch { }

        $ext = $entry.ext
        $kind = 'unknown'
        if ($ascii.StartsWith('SQLite format 3')) { $kind = 'sqlite' }
        elseif ($ascii -match 'Standard (Jet|ACE) DB') { $kind = 'access' }
        elseif ($ext -eq '.mdb' -or $ext -eq '.accdb') { $kind = 'access' }
        elseif ($ext -eq '.fdb' -or $ext -eq '.gdb') { $kind = 'firebird' }
        elseif ($ext -eq '.mdf') { $kind = 'sqlserver' }

        $result.files += [ordered]@{
            path           = $full
            ext            = $ext
            bytes          = [int64]$entry.info.Length
            modified       = $entry.info.LastWriteTime.ToString('yyyy-MM-ddTHH:mm:ss')
            kind           = $kind
            headerAscii    = $ascii
            headerHex      = $hex
            program        = $entry.program
            encryptedGuess = (($ext -eq '.db' -or $ext -eq '.sqlite' -or $ext -eq '.sqlite3' -or $ext -eq '.db3') -and $kind -ne 'sqlite')
        }
    }

    $result.files = @($result.files | Sort-Object @{ Expression = { if ($_.program) { 0 } else { 1 } } }, @{ Expression = { $_.modified }; Descending = $true })
    if ($timeUp) { $result.warnings += 'انتهت مهلة فحص ملفات القواعد؛ قد توجد ملفات أخرى.' }
} catch {
    $result.warnings += ('files: ' + $_.Exception.Message)
}

try {
    $json = $result | ConvertTo-Json -Depth 8
    $dir = Split-Path -Parent $OutFile
    if ($dir -and -not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Force -Path $dir | Out-Null }
    [IO.File]::WriteAllText($OutFile, $json, (New-Object Text.UTF8Encoding($false)))
    exit 0
} catch {
    $text = $_.Exception.Message -replace '"', "'"
    [IO.File]::WriteAllText($OutFile, ('{"ok":false,"warnings":["' + $text + '"]}'), (New-Object Text.UTF8Encoding($false)))
    exit 1
}
