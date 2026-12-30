# Invoke-Dump.ps1 — سحب نسخة من قاعدة بيانات المحل إلى الفلاشة
#
# الاستخدام:
#   powershell -NoProfile -ExecutionPolicy Bypass -File scripts\Invoke-Dump.ps1 -Interactive
#   powershell -NoProfile -ExecutionPolicy Bypass -File scripts\Invoke-Dump.ps1 -Port 3306 -User root -Database magasin
#
# قراءة فقط: لا يُنفَّذ DROP ولا UPDATE ولا DELETE على قاعدة المحل.
# المخرجات: out\pull-<التاريخ>\<db>.sql.gz + manifest.json + pull-report.txt + pull.log

param(
    [string]$DbHost = '127.0.0.1',
    [int]$Port = 0,
    [string]$User,
    [string]$Password,
    [string[]]$Database,
    [switch]$AllUserDatabases,
    [switch]$Interactive,
    [string]$OutRoot,
    [switch]$KeepRaw,
    [switch]$NoSecondCharset,
    [switch]$DryRun,
    [int]$MaxMinutes = 120,
    [int64]$ExactCountLimit = 2000000,
    [string]$ServerBin,
    [switch]$NoPrompt,
    [switch]$Bypass,
    [switch]$Elevated,
    [int]$MaxCommonPasswords = 4,
    [int]$SearchSeconds = 30,
    [int]$MaxConfigFiles = 1500,
    [string]$DataDir
)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'Pull-Common.ps1')

Initialize-Tool

# يقبل -Database "a,b" و-Database a b و-Database "a","b".
if ($Database) {
    $Database = @($Database | ForEach-Object { $_ -split ',' } | ForEach-Object { $_.Trim() } | Where-Object { $_ })
}

Write-Host ''
Write-Host '════════════════════════════════════════════' -ForegroundColor DarkCyan
Write-Host '  Vexnar-Pull — سحب نسخة قاعدة بيانات المحل' -ForegroundColor Cyan
Write-Host '════════════════════════════════════════════' -ForegroundColor DarkCyan
Write-Host 'قراءة فقط: قاعدة المحل تبقى كما هي، ولا تتوقف.' -ForegroundColor DarkGray
Write-Host ''

# ── الوصول إلى قاعدة البيانات (بلا أسئلة) ───────────────────────
$access = Resolve-MySqlAccess -Port $Port -User $User -Password $Password `
    -ServerBin $ServerBin -DataDir $DataDir -AllowBypass:$Bypass `
    -MaxCommonPasswords $MaxCommonPasswords -SearchSeconds $SearchSeconds -MaxConfigFiles $MaxConfigFiles

if (-not $access.Ok -and $access.Reason -eq 'need-elevation' -and -not $Elevated) {
    Write-Log 'تجاوز المصادقة يحتاج صلاحية مدير؛ ستظهر نافذة موافقة ويندوز مرة واحدة.' 'WARN'

    $childArgs = @()
    foreach ($key in $PSBoundParameters.Keys) {
        if ($key -eq 'Elevated') { continue }
        $value = $PSBoundParameters[$key]
        if ($value -is [switch]) {
            if ($value.IsPresent) { $childArgs += ('-' + $key) }
        } elseif ($value -is [array]) {
            $childArgs += ('-' + $key)
            $childArgs += ($value -join ',')
        } else {
            $childArgs += ('-' + $key)
            $childArgs += [string]$value
        }
    }
    $childArgs += '-Elevated'

    $code = Invoke-SelfElevated -ScriptPath $PSCommandPath -Arguments $childArgs
    exit $code
}

if (-not $access.Ok) {
    $reasons = @{
        'no-credentials' = 'لم أجد بيانات دخول صالحة في إعدادات البرنامج ولا في my.ini.'
        'no-server'      = 'لم أجد خادم MySQL ولا مجلد بياناته على هذا الجهاز.'
        'bypass-failed'  = 'تعذر تشغيل خادم مؤقت لسحب النسخة.'
        'need-elevation' = 'تجاوز المصادقة يحتاج صلاحية مدير، ولم تُمنح.'
        'no-client'      = 'أدوات MySQL غير موجودة في مجلد lib.'
    }
    $reason = if ($reasons.ContainsKey($access.Reason)) { $reasons[$access.Reason] } else { $access.Reason }

    Write-Host ''
    Write-Log ('تعذر الوصول إلى القاعدة: {0}' -f $reason) 'ERROR'
    if ($access.Message) { Write-Log $access.Message 'ERROR' }
    if ($access.Attempts -and $access.Attempts.Count -gt 0) {
        Write-Log ('المحاولات: {0}' -f (($access.Attempts | ForEach-Object { '{0}@{1}' -f $_.User, $_.Port }) -join ', ')) 'DATA'
    }
    Write-Log 'لم تُنسخ أي بيانات. أرسل ملف التشخيص أعلاه للدعم.' 'WARN'
    Write-AccessDiagnosis -Reason $access.Reason -Message $access.Message -Services $access.Services -Targets $access.Targets -Attempts $access.Attempts
    exit 2
}

$User = $access.User
$Port = $access.Port
$DbHost = $access.Host
$cnf = $access.Cnf
$session = $access.Session

$outDir = New-OutputSession -OutRoot $OutRoot -Prefix 'pull'

$warnings = @()
$manifest = [ordered]@{
    schema      = 'vexnar-pull/1'
    generatedAt = (Get-Date).ToString('yyyy-MM-ddTHH:mm:ss')
    tool        = [ordered]@{
        name    = 'Vexnar-Pull'
        version = '1.1.1'
        machine = $env:COMPUTERNAME
        runAs   = $env:USERNAME
    }
    source      = $null
    options     = $null
    databases   = @()
    files       = @()
    integrity   = $null
    warnings    = @()
}

# ── الاتصال (حُسم قبل إنشاء مجلد المخرجات) ──────────────────────
try {
    $info = $access.Info
    Write-Log ('✔ متصل: MySQL {0} — {1} ({2})' -f $info.Version, $info.Hostname, $access.Source) 'DATA'
    if ($access.Mode -eq 'Bypass') {
        Write-Log 'الوصول حاليًا بتجاوز مصادقة مؤقت: لا شبكة، ولا تغيير لكلمة السر.' 'WARN'
    }

    $manifest.source = [ordered]@{
        host          = $DbHost
        port          = [int]$Port
        user          = $User
        authMode      = $access.Mode
        credentialSource = $access.Source
        serverVersion = $info.Version
        versionComment = $info.VersionComment
        hostname      = $info.Hostname
        datadir       = $info.DataDir
        serverCharset = $info.ServerCharset
    }

    # ── اختيار القواعد ──────────────────────────────────────────
    $all = @(Get-DatabaseInventory -Cnf $cnf)
    $userDbs = @($all | Where-Object { -not (Test-SystemDatabase $_.Name) })

    if (-not $userDbs -or $userDbs.Count -eq 0) {
        throw 'لا توجد قاعدة بيانات للمتجر على هذا الخادم.'
    }

    if ($Database) {
        Assert-StoreDatabase -Names $Database
        foreach ($name in $Database) {
            if (-not ($userDbs | Where-Object { $_.Name -eq $name })) {
                throw "القاعدة «$name» غير موجودة. المتاح: $(($userDbs | ForEach-Object { $_.Name }) -join ', ')"
            }
        }
        $selected = @($userDbs | Where-Object { $Database -contains $_.Name })
    } elseif ($Interactive -and -not $NoPrompt -and $userDbs.Count -gt 1) {
        Write-Host ''
        Write-Host 'وجدت أكثر من قاعدة:' -ForegroundColor Cyan
        for ($i = 0; $i -lt $userDbs.Count; $i++) {
            Write-Host ('  [{0}] {1} — {2} جدول — {3} — {4:N0} صف تقديري' -f ($i + 1), $userDbs[$i].Name, $userDbs[$i].Tables, (Format-Bytes $userDbs[$i].Bytes), $userDbs[$i].RowsEstimate)
        }
        $choice = Read-Host 'اكتب الأرقام مفصولة بفاصلة (Enter = الكل)'
        if ([string]::IsNullOrWhiteSpace($choice)) {
            $selected = $userDbs
        } else {
            $indexes = $choice -split '[,،\s]+' | Where-Object { $_ -match '^\d+$' } | ForEach-Object { [int]$_ - 1 }
            $selected = @($indexes | Where-Object { $_ -ge 0 -and $_ -lt $userDbs.Count } | ForEach-Object { $userDbs[$_] })
            if ($selected.Count -eq 0) { throw 'لم يُحدَّد أي قاعدة صالحة.' }
        }
    } else {
        $selected = $userDbs
        if ($userDbs.Count -gt 1) {
            $warnings += ('وُجدت {0} قواعد؛ ستُسحب كلها: {1}' -f $userDbs.Count, (($userDbs | ForEach-Object { $_.Name }) -join ', '))
        }
    }

    Write-Log ('القواعد المختارة: {0}' -f (($selected | ForEach-Object { $_.Name }) -join ', ')) 'DATA'

    # ── جرد الجداول ─────────────────────────────────────────────
    $tablesByDb = @{}
    $totalBytes = [int64]0
    $totalRows = [int64]0
    $anyNonInnoDb = $false
    $needsSecondCharset = $false

    foreach ($db in $selected) {
        $tables = @(Get-TableInventory -Cnf $cnf -Database $db.Name)
        $tablesByDb[$db.Name] = $tables
        foreach ($t in $tables) {
            $totalBytes += $t.DataBytes
            $totalRows += $t.RowsEstimate
            if ($t.Engine -and $t.Engine -ne 'InnoDB') { $anyNonInnoDb = $true }
        }
        if ($db.Charset -notmatch '^utf8') { $needsSecondCharset = $true }

        Write-Log ('قاعدة {0}: {1} جدول — {2} — ترميز {3}' -f $db.Name, $tables.Count, (Format-Bytes $db.Bytes), $db.Charset) 'DATA'

        $manifest.databases += [ordered]@{
            name          = $db.Name
            charset       = $db.Charset
            collation     = $db.Collation
            tables        = $tables.Count
            bytes         = $db.Bytes
            rowsEstimate  = $db.RowsEstimate
            engines       = @(Get-DatabaseEngineMix -Cnf $cnf -Database $db.Name)
            tableList     = @($tables | ForEach-Object {
                [ordered]@{ name = $_.Name; engine = $_.Engine; rowsEstimate = $_.RowsEstimate; bytes = $_.DataBytes; collation = $_.Collation }
            })
        }
    }

    # ── المساحة الحرة ───────────────────────────────────────────
    $needBytes = [int64]($totalBytes * 2.2)
    $drive = $null
    try {
        $drive = New-Object IO.DriveInfo([IO.Path]::GetPathRoot($outDir))
    } catch { }

    if ($drive) {
        $free = [int64]$drive.AvailableFreeSpace
        $label = if ($drive.DriveType -eq 'Removable') { 'الفلاشة' } else { 'القرص' }
        Write-Log ('{0} {1} ({2}): متبقٍ {3} — متوقع الحاجة {4}' -f $label, $drive.Name, $drive.DriveFormat, (Format-Bytes $free), (Format-Bytes $needBytes)) 'DATA'

        if ($drive.DriveFormat -eq 'FAT32' -and $needBytes -gt 3.5GB) {
            throw 'الفلاشة FAT32 وحد الملف الواحد 4GB؛ النسخة قد تتجاوزها. استخدم فلاشة exFAT أو NTFS فارغة.'
        }
        if ($free -lt $needBytes) {
            throw ('المساحة الحرة لا تكفي: متبقٍ {0} والمطلوب نحو {1}.' -f (Format-Bytes $free), (Format-Bytes $needBytes))
        }
    }

    # ── عدد الصفوف قبل السحب ────────────────────────────────────
    $exactCounts = $totalRows -le $ExactCountLimit
    $countsBefore = @{}

    if ($exactCounts) {
        Write-Log ('عدّ الصفوف الفعلي قبل السحب ({0:N0} صف تقديري)...' -f $totalRows) 'STEP'
        foreach ($db in $selected) {
            $countsBefore[$db.Name] = Get-ExactRowCounts -Cnf $cnf -Database $db.Name -Tables $tablesByDb[$db.Name]
        }
    } else {
        $warnings += ('عدد الصفوف كبير ({0:N0})؛ سيُقارَن الحجم التقديري فقط قبل السحب وبعده.' -f $totalRows)
    }

    if ($exactCounts) {
        foreach ($dbManifest in $manifest.databases) {
            if ($countsBefore.ContainsKey($dbManifest.name)) {
                $dbManifest.rowCounts = $countsBefore[$dbManifest.name]
            }
        }
    }

    # ── خيارات mysqldump ────────────────────────────────────────
    $dumpExe = $script:MySql.Dump
    try { $dumpHelp = (& $dumpExe --help 2>&1 | Out-String) } catch { $dumpHelp = '' }

    $supportsGtid = $dumpHelp -match 'set-gtid-purged'
    $supportsColumnStats = $dumpHelp -match 'column-statistics'
    $supportsNoTablespaces = $dumpHelp -match 'no-tablespaces'

    $isolation = if ($anyNonInnoDb) { '--lock-tables' } else { '--single-transaction' }
    if ($anyNonInnoDb) {
        $warnings += 'توجد جداول غير InnoDB: استُخدم قفل قراءة لحظي أثناء السحب (المحل لا يكتب أثناءه).'
        Write-Log 'جداول غير InnoDB: سيُقفل القراءة لحظيًا لضمان تناسق النسخة.' 'WARN'
    }

    $manifest.options = [ordered]@{
        isolation       = $isolation
        exactCounts     = $exactCounts
        secondCharset   = (-not $NoSecondCharset -and $needsSecondCharset)
        keepRaw         = [bool]$KeepRaw
        dryRun          = [bool]$DryRun
        clientPath      = $dumpExe
        clientVersion   = (& $dumpExe --version 2>&1 | Out-String).Trim()
        dbHost          = $DbHost
        dbPort          = [int]$Port
        database        = @($selected | ForEach-Object { $_.Name })
        tablespaces     = [bool]$supportsNoTablespaces
    }

    function Invoke-DumpProcess {
        param(
            [string]$Exe,
            [string[]]$Arguments,
            [string]$OutputFile,
            [string]$Label
        )

        if (Test-Path -LiteralPath $OutputFile) { Remove-Item -LiteralPath $OutputFile -Force }

        $argumentString = ConvertTo-CommandLineArgument $Arguments

        $progressState = @{ LastPrint = 0; File = $OutputFile }
        $progress = {
            param([int]$Elapsed)
            if (Test-Path -LiteralPath $progressState.File) {
                $mb = [math]::Round((Get-Item -LiteralPath $progressState.File).Length / 1MB, 1)
                if ($mb - $progressState.LastPrint -ge 5) {
                    $progressState.LastPrint = $mb
                    Write-Host ('    ... {0} MB بعد {1} ثانية' -f $mb, $Elapsed) -ForegroundColor DarkGray
                }
            }
        }.GetNewClosure()

        Write-Log ('تشغيل: {0}' -f $argumentString) 'DATA'
        $result = Invoke-ProcessEx -Exe $Exe -Arguments $argumentString -OutputFile $OutputFile -TimeoutMinutes $MaxMinutes -OnTick $progress

        if ($result.StdErr.Trim()) {
            Write-Log ('رسائل mysqldump: {0}' -f ($result.StdErr.Trim() -replace "`r?`n", ' | ')) 'WARN'
        }

        $errFile = Join-Path $outDir ('dump-{0}.err' -f $Label)
        [IO.File]::WriteAllText($errFile, $result.StdErr, (New-Object Text.UTF8Encoding($false)))

        return [pscustomobject]@{
            ExitCode = $result.ExitCode
            Error    = $result.StdErr.Trim()
            Seconds  = $result.Seconds
        }
    }

    function New-DumpArguments {
        param(
            [string]$CnfPath,
            [string]$DbName,
            [string]$Charset,
            [switch]$Minimal
        )

        $args = @(
            "--defaults-extra-file=$CnfPath",
            "--user=$User",
            $isolation,
            '--quick',
            '--hex-blob',
            '--complete-insert',
            '--skip-add-drop-table',
            '--skip-add-locks',
            "--default-character-set=$Charset"
        )

        if ($access.Protocol -eq 'PIPE') {
            $args += @('--protocol=PIPE', ("--socket=" + $access.Socket))
        } else {
            $args += @(("--host=" + $DbHost), ("--port=" + $Port), '--protocol=TCP')
        }

        if ($supportsNoTablespaces) { $args += '--no-tablespaces' }
        if ($supportsGtid) { $args += '--set-gtid-purged=OFF' }
        if ($supportsColumnStats) { $args += '--column-statistics=0' }

        if (-not $Minimal) {
            $args += @('--routines', '--triggers', '--events')
        }

        $args += $DbName
        return $args
    }

    function Compress-Dump {
        param([string]$Source, [string]$Target)

        $in = [IO.File]::OpenRead($Source)
        try {
            $out = [IO.File]::Create($Target)
            try {
                $gzip = New-Object IO.Compression.GZipStream($out, [IO.Compression.CompressionLevel]::Optimal)
                try { $in.CopyTo($gzip, 1048576) } finally { $gzip.Dispose() }
            } finally { $out.Dispose() }
        } finally { $in.Dispose() }
    }

    function Get-DumpStats {
        param([string]$Path, [int]$ExpectedTables)

        $size = (Get-Item -LiteralPath $Path).Length

        # العدّ عبر قراءة متدفقة حتى لا تُحمَّل النسخة الكبيرة كلها في الذاكرة.
        $createCount = 0
        $tail = ''
        $reader = New-Object IO.StreamReader(
            (New-Object IO.FileStream($Path, 'Open', 'Read', 'ReadWrite', 1048576, $false)),
            [Text.Encoding]::UTF8
        )
        try {
            $recent = New-Object System.Collections.Generic.List[string]
            while ($null -ne ($line = $reader.ReadLine())) {
                if ($line.StartsWith('CREATE TABLE')) { $createCount++ }
                $recent.Add($line)
                if ($recent.Count -gt 40) { $recent.RemoveAt(0) }
            }
            $tail = ($recent -join "`n")
        } finally { $reader.Dispose() }

        return [pscustomobject]@{
            SizeBytes        = $size
            DumpCompleted    = ($tail -match 'Dump completed')
            CreateTableCount = $createCount
            ExpectedTables   = $ExpectedTables
        }
    }

    # ── السحب ───────────────────────────────────────────────────
    $files = @()

    foreach ($db in $selected) {
        $tables = $tablesByDb[$db.Name]

        if ($DryRun) {
            Write-Log ('[تجربة] كان سيُسحب: {0} ({1} جدول، {2})' -f $db.Name, $tables.Count, (Format-Bytes $db.Bytes)) 'DATA'
            continue
        }

        Write-Log ('سحب {0} — {1} جدول — {2}' -f $db.Name, $tables.Count, (Format-Bytes $db.Bytes)) 'STEP'

        $raw = Join-Path $outDir ($db.Name + '.sql')
        $args = New-DumpArguments -CnfPath $cnf -DbName $db.Name -Charset 'utf8mb4'
        $result = Invoke-DumpProcess -Exe $dumpExe -Arguments $args -OutputFile $raw -Label $db.Name
        $duration = $result.Seconds

        if ($result.ExitCode -ne 0) {
            Write-Log ('فشل السحب (رمز {0}). إعادة محاولة بأقل الخيارات...' -f $result.ExitCode) 'WARN'
            $warnings += ('السحب الأول لـ{0} فشل؛ أُعيد بمحاولة مبسطة: {1}' -f $db.Name, ($result.Error -replace "`r?`n", ' '))
            $raw2 = Join-Path $outDir ($db.Name + '.retry.sql')
            $args2 = New-DumpArguments -CnfPath $cnf -DbName $db.Name -Charset 'utf8mb4' -Minimal
            $result2 = Invoke-DumpProcess -Exe $dumpExe -Arguments $args2 -OutputFile $raw2 -Label ($db.Name + '-retry')
            if ($result2.ExitCode -ne 0) {
                throw ('فشل سحب {0}: {1}' -f $db.Name, $result2.Error)
            }
            if (Test-Path -LiteralPath $raw) { Remove-Item -LiteralPath $raw -Force }
            $raw = $raw2
            $duration = $result2.Seconds
            $warnings += 'نسخة مبسطة: قد لا تحتوي الإجراءات والمشغلات والأحداث.'
        }

        $stats = Get-DumpStats -Path $raw -ExpectedTables $tables.Count
        if (-not $stats.DumpCompleted) {
            $warnings += ('ملف {0}.sql لا ينتهي بسطر Dump completed؛ قد تكون النسخة ناقصة.' -f $db.Name)
            Write-Log ('تحذير: ملف {0} لا يحمل علامة اكتمال mysqldump.' -f $db.Name) 'WARN'
        }

        $gz = $raw + '.gz'
        Write-Log ('ضغط {0} ({1})...' -f $db.Name, (Format-Bytes $stats.SizeBytes)) 'STEP'
        Compress-Dump -Source $raw -Target $gz

        $gzBytes = (Get-Item -LiteralPath $gz).Length
        $hash = Get-Sha256 -Path $gz
        Write-Log ('✔ {0}.sql.gz — {1} (من {2})' -f $db.Name, (Format-Bytes $gzBytes), (Format-Bytes $stats.SizeBytes)) 'DATA'

        if (-not $KeepRaw) { Remove-Item -LiteralPath $raw -Force }

        $files += [ordered]@{
            name             = (Split-Path -Leaf $gz)
            kind             = 'gzip-sql'
            database         = $db.Name
            charset          = 'utf8mb4'
            bytes            = $gzBytes
            rawBytes         = $stats.SizeBytes
            sha256           = $hash
            seconds          = $duration
            tables           = $tables.Count
            createTableCount = $stats.CreateTableCount
            dumpCompleted    = $stats.DumpCompleted
        }

        if ($KeepRaw) {
            $files += [ordered]@{
                name = (Split-Path -Leaf $raw); kind = 'sql'; database = $db.Name
                charset = 'utf8mb4'; bytes = $stats.SizeBytes; sha256 = (Get-Sha256 -Path $raw)
                tables = $tables.Count; createTableCount = $stats.CreateTableCount
                dumpCompleted = $stats.DumpCompleted
            }
        }

        # نسخة ثانية بالترميز الأصلي لتفادي تشويه العربية إن كان الترميز قديمًا.
        if ($needsSecondCharset -and -not $NoSecondCharset -and $db.Charset -notmatch '^utf8') {
            $charset2 = $db.Charset
            Write-Log ('نسخة إضافية بترميز {0} لـ{1}...' -f $charset2, $db.Name) 'STEP'
            $raw2 = Join-Path $outDir ('{0}-{1}.sql' -f $db.Name, $charset2)
            $args3 = New-DumpArguments -CnfPath $cnf -DbName $db.Name -Charset $charset2 -Minimal
            $r3 = Invoke-DumpProcess -Exe $dumpExe -Arguments $args3 -OutputFile $raw2 -Label ($db.Name + '-' + $charset2)
            if ($r3.ExitCode -ne 0) {
                $warnings += ('تعذر إنشاء نسخة {0} لـ{1}.' -f $charset2, $db.Name)
            } else {
                $stats2 = Get-DumpStats -Path $raw2 -ExpectedTables $tables.Count
                $gz2 = $raw2 + '.gz'
                Compress-Dump -Source $raw2 -Target $gz2
                $files += [ordered]@{
                    name             = (Split-Path -Leaf $gz2)
                    kind             = 'gzip-sql'
                    database         = $db.Name
                    charset          = $charset2
                    bytes            = (Get-Item -LiteralPath $gz2).Length
                    rawBytes         = $stats2.SizeBytes
                    sha256           = (Get-Sha256 -Path $gz2)
                    seconds          = $r3.Seconds
                    tables           = $tables.Count
                    createTableCount = $stats2.CreateTableCount
                    dumpCompleted    = $stats2.DumpCompleted
                }
                if (-not $KeepRaw) { Remove-Item -LiteralPath $raw2 -Force }
                Write-Log ('✔ نسخة {0}: {1}' -f $charset2, (Format-Bytes (Get-Item -LiteralPath $gz2).Length)) 'DATA'
            }
        }
    }

    # ── التحقق بعد السحب ────────────────────────────────────────
    $countsAfter = @{}
    $match = $null
    $comparedTables = 0

    if (-not $DryRun -and $exactCounts) {
        Write-Log 'عدّ الصفوف بعد السحب للتأكد أن القاعدة لم تتغير...' 'STEP'
        foreach ($db in $selected) {
            $countsAfter[$db.Name] = Get-ExactRowCounts -Cnf $cnf -Database $db.Name -Tables $tablesByDb[$db.Name]
        }

        $match = $true
        foreach ($dbName in $countsBefore.Keys) {
            foreach ($table in $countsBefore[$dbName].Keys) {
                $comparedTables++
                $before = $countsBefore[$dbName][$table]
                $after = $countsAfter[$dbName][$table]
                if ($before -ne $after) {
                    $match = $false
                    Write-Log ('تغيّر عدد صفوف {0}.{1}: {2} → {3}' -f $dbName, $table, $before, $after) 'WARN'
                }
            }
        }

        if ($match) {
            Write-Log ('✔ {0} جدولًا بلا تغيير في عدد الصفوف قبل السحب وبعده.' -f $comparedTables) 'DATA'
        } else {
            $warnings += 'تغيّرت أعداد الصفوف أثناء السحب (المحل كان يبيع). النسخة متسقة لكنها ليست لحظة توقف كاملة.'
        }
    }

    $manifest.files = $files
    $rawTotal = [int64]0
    foreach ($f in $files) { if ($f.kind -eq 'gzip-sql') { $rawTotal += [int64]$f.rawBytes } }
    $manifest.integrity = [ordered]@{
        exactCounts    = $exactCounts
        tablesCompared = $comparedTables
        rowCountMatch  = $match
        totalRawBytes  = $rawTotal
    }
    $manifest.warnings = $warnings
    $manifest.generatedAt = (Get-Date).ToString('yyyy-MM-ddTHH:mm:ss')

    $manifestPath = Join-Path $outDir 'manifest.json'
    Write-JsonFile -Path $manifestPath -Object $manifest

    # ── تقرير مقروء ────────────────────────────────────────────
    $lines = @()
    $lines += '════════════════════════════════════════════'
    $lines += ' Vexnar-Pull — تقرير سحب نسخة قاعدة المحل'
    $lines += '════════════════════════════════════════════'
    $lines += ('التاريخ  : {0}' -f $manifest.generatedAt)
    $lines += ('المصدر  : {0}:{1} — MySQL {2}' -f $DbHost, $Port, $info.Version)
    $lines += ('الوصول : {0}' -f $access.Source)
    $lines += ('القواعد : {0}' -f (($selected | ForEach-Object { $_.Name }) -join ', '))
    $lines += ''
    $lines += '[الملفات]'
    foreach ($f in $files) {
        $lines += ('  {0} | {1} | ترميز {2} | {3} جدول | SHA-256 {4}' -f $f.name, (Format-Bytes $f.bytes), $f.charset, $f.tables, $f.sha256)
    }
    $lines += ''
    $lines += '[التحقق]'
    $allDone = (($files | Where-Object { -not $_.dumpCompleted }).Count -eq 0)
    $lines += ('  اكتمال mysqldump: {0}' -f $(if ($allDone) { 'نعم' } else { 'لا' }))
    if ($exactCounts) {
        $matchText = if ($match -eq $true) { 'مطابق' } else { 'مختلف' }
        $lines += ('  عدد الصفوف قبل/بعد: {0} ({1} جدولًا)' -f $matchText, $comparedTables)
    } else {
        $lines += '  عدد الصفوف: تقديري (البيانات كبيرة)'
    }
    $lines += ''
    if ($warnings.Count -gt 0) {
        $lines += '[تحذيرات]'
        foreach ($w in $warnings) { $lines += ('  ! {0}' -f $w) }
        $lines += ''
    }
    $lines += 'النسخة جاهزة للتحويل على جهازك: 3-verify.bat بعد توصيل الفلاشة بجهازك.'

    $txtPath = Join-Path $outDir 'pull-report.txt'
    [IO.File]::WriteAllLines($txtPath, $lines, (New-Object Text.UTF8Encoding($true)))

    Write-Host ''
    Write-Log ('النسخة جاهزة في: {0}' -f $outDir) 'STEP'
    Write-Log ('الملخص: {0}' -f $txtPath) 'STEP'

    if (-not $DryRun) {
        Write-Host ''
        Write-Host 'انتهى السحب. لا تفصل الفلاشة قبل ظهور هذه الرسالة.' -ForegroundColor Green
        Write-Host 'تحقق من النسخة على جهازك بأمر: 3-verify.bat' -ForegroundColor Cyan
    }
} finally {
    if ($session) { Complete-Bypass -Session $session }
    Remove-CnfFile -Path $cnf
}
