<#
  Vexnar — مشغّل بضغطة واحدة
  ---------------------------------------------------------------
  يشغّل معاً:
    - Express API            : http://127.0.0.1:3001
    - واجهة الحاسوب (Electron): النافذة الرئيسية
    - واجهة الهاتف (LAN)     : https://<IP>:5443  (أو http://<IP>:5173 بدون شهادة)
  واجهة الهاتف تُشغَّل داخل Electron نفسه (lan.service.ts) فور الإقلاع،
  وهذا السكربت يبقى للتحقق من الجاهزية/البناء التلقائي فقط.

  يُستدعى من: scripts/launch-app.vbs  (مخفي، بدون نافذة سوداء)
  للتشخيص يدوياً:
      powershell -NoProfile -Sta -ExecutionPolicy Bypass -File scripts/launch-app.ps1
  تشغيل بدون نافذة (اختبار/أتمتة):
      powershell -NoProfile -Sta -ExecutionPolicy Bypass -File scripts/launch-app.ps1 -NoDialog
  تشغيل هادئ من الاختصار (بلا أي نوافذ منبثقة عند النجاح أو إذا كان يعمل):
      powershell -NoProfile -Sta -ExecutionPolicy Bypass -File scripts/launch-app.ps1 -Silent -AppStarted
  إعادة البناء فقط عند طلبه صراحةً (لا يتم تلقائياً عند النقر على الاختصار):
      powershell -NoProfile -Sta -ExecutionPolicy Bypass -File scripts/launch-app.ps1 -BuildIfStale
#>
[CmdletBinding()]
param(
  [switch]$NoDialog,
  [switch]$Silent,
  [switch]$AppStarted,
  [switch]$BuildIfStale
)

$ErrorActionPreference = 'Stop'

$Root      = Split-Path -Parent $PSScriptRoot
$LogDir    = Join-Path $Root 'logs'
$LogFile   = Join-Path $LogDir 'app.log'
$ErrFile   = Join-Path $LogDir 'app.err.log'
$LauncherLog = Join-Path $LogDir 'launcher.log'
$UrlFile   = Join-Path $LogDir 'phone-url.txt'
$IconPath  = Join-Path $Root 'resources\icon.ico'
$CertCrt   = Join-Path $Root '.certs\server.crt'
$CertKey   = Join-Path $Root '.certs\server.key'
$ApiHealth = 'http://127.0.0.1:3001/api/health'
$SiteName  = 'Vexnar'

$script:RestartRequested = $false

New-Item -ItemType Directory -Force -Path $LogDir | Out-Null

# ------------------------------------------------------------------ قفل النسخة الواحدة

# يُحرَّر قبل عرض أي نافذة حتى تبقى النقرات اللاحقة فعّالة،
# ويُعاد أخذه عند إعادة التشغيل.
$script:LauncherMutex = $null

function Acquire-LauncherMutex {
  if ($script:LauncherMutex) { return $true }
  $m = New-Object System.Threading.Mutex($false, 'Local\CosmeticStoreLauncher')
  if (-not $m.WaitOne(0)) {
    try { $m.Dispose() } catch { }
    return $false
  }
  $script:LauncherMutex = $m
  return $true
}

function Release-LauncherMutex {
  if (-not $script:LauncherMutex) { return }
  try { $script:LauncherMutex.ReleaseMutex() } catch { }
  try { $script:LauncherMutex.Dispose() } catch { }
  $script:LauncherMutex = $null
}

# ------------------------------------------------------------------ أدوات

function Write-Log {
  param([string]$Message)
  try {
    $line = '[{0}] {1}' -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $Message
    Add-Content -LiteralPath $LauncherLog -Value $line -Encoding UTF8
  } catch { }
}

function Test-Port {
  param([int]$Port)
  $client = New-Object System.Net.Sockets.TcpClient
  try {
    $iar = $client.BeginConnect('127.0.0.1', $Port, $null, $null)
    if (-not $iar.AsyncWaitHandle.WaitOne(500)) { return $false }
    $client.EndConnect($iar)
    return $true
  } catch {
    return $false
  } finally {
    $client.Close()
  }
}

function Test-Api {
  try {
    $res = Invoke-WebRequest -Uri $ApiHealth -UseBasicParsing -TimeoutSec 2
    return ($res.StatusCode -eq 200)
  } catch {
    return $false
  }
}

function Get-LanIp {
  # .NET سريع (~50ms) بدل Get-NetIPAddress البطيء
  try {
    $fallback = $null
    foreach ($nic in [System.Net.NetworkInformation.NetworkInterface]::GetAllNetworkInterfaces()) {
      if ($nic.OperationalStatus -ne [System.Net.NetworkInformation.OperationalStatus]::Up) { continue }
      if ($nic.NetworkInterfaceType -eq [System.Net.NetworkInformation.NetworkInterfaceType]::Loopback) { continue }
      $name = $nic.Name
      if ($name -match '(?i)vEthernet|Loopback|Docker|VirtualBox|VMware|Hyper-V|Bluetooth|WSL|Tailscale|ZeroTier') { continue }
      $isPreferred = $name -match '(?i)^(Wi-?Fi|Wireless|WLAN|Ethernet|LAN)'
      foreach ($addr in $nic.GetIPProperties().UnicastAddresses) {
        if ($addr.Address.AddressFamily -ne [System.Net.Sockets.AddressFamily]::InterNetwork) { continue }
        $ip = $addr.Address.ToString()
        if ($ip -match '^(127\.|169\.254\.|0\.)') { continue }
        if ($isPreferred) { return $ip }
        if (-not $fallback) { $fallback = $ip }
      }
    }
    if ($fallback) { return $fallback }
  } catch { }
  return '127.0.0.1'
}

function Get-PhoneUrl {
  $ip = Get-LanIp
  $hasCerts = (Test-Path -LiteralPath $CertCrt) -and (Test-Path -LiteralPath $CertKey)
  if ($hasCerts -and (Test-Port 5443)) { return "https://${ip}:5443" }
  return "http://${ip}:5173"
}

function Stop-Stack {
  Write-Log 'إيقاف نسخة قيد التشغيل'
  try {
    $procs = Get-CimInstance Win32_Process -ErrorAction SilentlyContinue |
      Where-Object {
        ($_.Name -eq 'node.exe' -or $_.Name -eq 'electron.exe') -and
        $_.CommandLine -and ($_.CommandLine -like "*$Root*")
      }
    foreach ($p in $procs) {
      try { Stop-Process -Id $p.ProcessId -Force -ErrorAction Stop } catch { }
    }
  } catch {
    Write-Log ("تعذر إيقاف النسخة السابقة: " + $_.Exception.Message)
  }
  for ($i = 0; $i -lt 40; $i++) {
    $left = @(Get-Process electron -ErrorAction SilentlyContinue |
        Where-Object { $_.Path -and ($_.Path -like "*$Root*") })
    if ($left.Count -eq 0 -and -not (Test-Port 3001) -and -not (Test-Port 5173) -and -not (Test-Port 5443)) { break }
    Start-Sleep -Milliseconds 250
  }
  # مهلة قصيرة حتى يُحرَّر قفل النسخة الواحدة قبل بدء نسخة جديدة
  Start-Sleep -Milliseconds 600
}

# ------------------------------------------------------------------ النافذة الصغيرة

function Show-Dialog {
  param(
    [string]$Headline = $SiteName,
    [string]$Url = '',
    [string]$Note = '',
    [switch]$IsError,
    [switch]$AllowRestart
  )

  Add-Type -AssemblyName System.Windows.Forms
  Add-Type -AssemblyName System.Drawing
  [System.Windows.Forms.Application]::EnableVisualStyles()

  # لم نعد في مرحلة البدء — اسمح بنقرة جديدة أثناء عرض النافذة
  Release-LauncherMutex

  $W = 480
  $pad = 20
  $y = 18

  $form = New-Object System.Windows.Forms.Form
  $form.Text = "$SiteName — التشغيل"
  $form.StartPosition = [System.Windows.Forms.FormStartPosition]::CenterScreen
  $form.FormBorderStyle = [System.Windows.Forms.FormBorderStyle]::FixedDialog
  $form.MaximizeBox = $false
  $form.MinimizeBox = $false
  $form.TopMost = $true
  $form.RightToLeft = [System.Windows.Forms.RightToLeft]::Yes
  $form.Font = New-Object System.Drawing.Font('Segoe UI', 10)
  $form.BackColor = [System.Drawing.Color]::FromArgb(246, 248, 252)
  $form.AutoScaleMode = [System.Windows.Forms.AutoScaleMode]::Dpi
  if (Test-Path -LiteralPath $IconPath) {
    try { $form.Icon = New-Object System.Drawing.Icon($IconPath) } catch { }
  }

  $head = New-Object System.Windows.Forms.Label
  $head.AutoSize = $true
  $head.MaximumSize = New-Object System.Drawing.Size(($W - 2 * $pad), 0)
  $head.Font = New-Object System.Drawing.Font('Segoe UI', 14, [System.Drawing.FontStyle]::Bold)
  if ($IsError) {
    $head.ForeColor = [System.Drawing.Color]::FromArgb(178, 32, 32)
  } else {
    $head.ForeColor = [System.Drawing.Color]::FromArgb(21, 91, 181)
  }
  $head.Text = $Headline
  $head.Location = New-Object System.Drawing.Point($pad, $y)
  $form.Controls.Add($head)
  $y += $head.Height + 10

  if ($Url) {
    $sub = New-Object System.Windows.Forms.Label
    $sub.AutoSize = $true
    $sub.MaximumSize = New-Object System.Drawing.Size(($W - 2 * $pad), 0)
    $sub.ForeColor = [System.Drawing.Color]::FromArgb(60, 66, 80)
    $sub.Text = 'افتح هذا العنوان من متصفح الهاتف (نفس شبكة Wi-Fi):'
    $sub.Location = New-Object System.Drawing.Point($pad, $y)
    $form.Controls.Add($sub)
    $y += $sub.Height + 8

    $box = New-Object System.Windows.Forms.TextBox
    $box.ReadOnly = $true
    $box.TabStop = $false
    $box.RightToLeft = [System.Windows.Forms.RightToLeft]::No
    $box.TextAlign = [System.Windows.Forms.HorizontalAlignment]::Center
    $box.Font = New-Object System.Drawing.Font('Consolas', 13, [System.Drawing.FontStyle]::Bold)
    $box.ForeColor = [System.Drawing.Color]::FromArgb(20, 20, 20)
    $box.BackColor = [System.Drawing.Color]::White
    $box.Text = $Url
    $box.Width = ($W - 2 * $pad)
    $box.Location = New-Object System.Drawing.Point($pad, $y)
    $form.Controls.Add($box)
    $y += $box.Height + 14
  }

  $btnH = 34
  $btnW = 118
  $btnClose = New-Object System.Windows.Forms.Button
  $btnClose.Text = 'إغلاق'
  $btnClose.Size = New-Object System.Drawing.Size($btnW, $btnH)
  $btnClose.Location = New-Object System.Drawing.Point(($W - $pad - $btnW), $y)
  $btnClose.Add_Click({ $form.Close() })
  $form.Controls.Add($btnClose)
  $form.AcceptButton = $btnClose
  $form.CancelButton = $btnClose

  $btnX = $W - $pad - $btnW - 10 - $btnW

  if ($Url) {
    $btnCopy = New-Object System.Windows.Forms.Button
    $btnCopy.Text = 'نسخ الرابط'
    $btnCopy.Size = New-Object System.Drawing.Size($btnW, $btnH)
    $btnCopy.Location = New-Object System.Drawing.Point($btnX, $y)
    $btnCopy.Add_Click({
        try {
          [System.Windows.Forms.Clipboard]::SetText($Url)
          $btnCopy.Text = 'تم النسخ'
          $btnCopy.Enabled = $false
        } catch {
          [void][System.Windows.Forms.MessageBox]::Show('تعذر النسخ إلى الحافظة.', $SiteName)
        }
      })
    $form.Controls.Add($btnCopy)
    $btnX -= ($btnW + 10)
  }

  if ($AllowRestart) {
    $btnRestart = New-Object System.Windows.Forms.Button
    $btnRestart.Text = 'إعادة التشغيل'
    $btnRestart.Size = New-Object System.Drawing.Size($btnW, $btnH)
    $btnRestart.Location = New-Object System.Drawing.Point($btnX, $y)
    $btnRestart.Add_Click({
        $answer = [System.Windows.Forms.MessageBox]::Show(
          'سيُغلق البرنامج الحالي ثم يُعاد تشغيله. هل تريد المتابعة؟',
          'تأكيد',
          [System.Windows.Forms.MessageBoxButtons]::YesNo,
          [System.Windows.Forms.MessageBoxIcon]::Question)
        if ($answer -eq [System.Windows.Forms.DialogResult]::Yes) {
          $script:RestartRequested = $true
          $form.Close()
        }
      })
    $form.Controls.Add($btnRestart)
  }

  $y += $btnH + 16

  if ($Note) {
    $noteLabel = New-Object System.Windows.Forms.Label
    $noteLabel.AutoSize = $true
    $noteLabel.MaximumSize = New-Object System.Drawing.Size(($W - 2 * $pad), 0)
    if ($IsError) {
      $noteLabel.ForeColor = [System.Drawing.Color]::FromArgb(140, 32, 32)
    } else {
      $noteLabel.ForeColor = [System.Drawing.Color]::FromArgb(90, 96, 110)
    }
    $noteLabel.Text = $Note
    $noteLabel.Location = New-Object System.Drawing.Point($pad, $y)
    $form.Controls.Add($noteLabel)
    $y += $noteLabel.Height + 18
  }

  $form.ClientSize = New-Object System.Drawing.Size($W, ($y + 6))

  # توسيط على الشاشة الرئيسية — بعض الأجهزة تعرّف شاشة ثانية وهمية
  $form.StartPosition = [System.Windows.Forms.FormStartPosition]::Manual
  $area = [System.Windows.Forms.Screen]::PrimaryScreen.WorkingArea
  $form.Location = New-Object System.Drawing.Point(
    ($area.X + [int](($area.Width - $form.Width) / 2)),
    ($area.Y + [int](($area.Height - $form.Height) / 2)))

  $form.Add_Shown({
      $area = [System.Windows.Forms.Screen]::PrimaryScreen.WorkingArea
      $form.Left = $area.X + [int](($area.Width - $form.Width) / 2)
      $form.Top = $area.Y + [int](($area.Height - $form.Height) / 2)

      # إعادة التوسيط بعد اكتمال أول تخطيط (بعض الأنظمة تعيد تحريك النافذة)
      $script:dlgTicks = 0
      $script:dlgTimer = New-Object System.Windows.Forms.Timer
      $script:dlgTimer.Interval = 400
      $script:dlgTimer.Add_Tick({
          if ($form.IsDisposed -or -not $form.Visible) { $script:dlgTimer.Stop(); return }
          $script:dlgTicks++
          $a = [System.Windows.Forms.Screen]::PrimaryScreen.WorkingArea
          $form.Left = $a.X + [int](($a.Width - $form.Width) / 2)
          $form.Top = $a.Y + [int](($a.Height - $form.Height) / 2)
          $form.Activate()
          if ($script:dlgTicks -ge 3) {
            $script:dlgTimer.Stop()
            Write-Log ("نافذة المعلومات في $($form.Left),$($form.Top)")
          }
        })
      $script:dlgTimer.Start()
      $form.Activate()
    })

  [void]$form.ShowDialog()
  if ($script:dlgTimer) {
    try { $script:dlgTimer.Stop(); $script:dlgTimer.Dispose() } catch { }
    $script:dlgTimer = $null
  }
  $form.Dispose()
}

# ------------------------------------------------------------------ التشغيل

function Resolve-Node {
  $node = Get-Command node -ErrorAction SilentlyContinue
  if ($node -and $node.Source) { return $node.Source }
  $candidates = @(
    (Join-Path $env:ProgramFiles 'nodejs\node.exe'),
    (Join-Path $env:LOCALAPPDATA 'Programs\nodejs\node.exe'),
    'D:\Applications\node js\node.exe'
  )
  foreach ($c in $candidates) {
    if ($c -and (Test-Path -LiteralPath $c)) { return $c }
  }
  return $null
}

function Test-BuildIsStale {
  $mainJs = Join-Path $Root 'out\main\index.js'
  $rendererIndex = Join-Path $Root 'out\renderer\index.html'
  if (-not (Test-Path -LiteralPath $mainJs) -or -not (Test-Path -LiteralPath $rendererIndex)) { return $true }

  # طابع زمني يُكتب بعد كل بناء ناجح (أدق من مقارنة مهل ملفات البناء)
  $stamp = Join-Path $Root 'out\.last-build'
  if (Test-Path -LiteralPath $stamp) {
    $builtAt = (Get-Item -LiteralPath $stamp).LastWriteTimeUtc
  } else {
    $mainAt = (Get-Item -LiteralPath $mainJs).LastWriteTimeUtc
    $rendererAt = (Get-Item -LiteralPath $rendererIndex).LastWriteTimeUtc
    $builtAt = if ($mainAt -gt $rendererAt) { $mainAt } else { $rendererAt }
  }

  $srcDir = Join-Path $Root 'src'
  if (Test-Path -LiteralPath $srcDir) {
    $newest = Get-ChildItem -LiteralPath $srcDir -Recurse -File -ErrorAction SilentlyContinue |
      Sort-Object LastWriteTimeUtc -Descending | Select-Object -First 1
    if ($newest -and $newest.LastWriteTimeUtc -gt $builtAt) { return $true }
  }
  foreach ($cfg in @('electron.vite.config.ts', 'vite.config.ts', 'package.json')) {
    $p = Join-Path $Root $cfg
    if ((Test-Path -LiteralPath $p) -and ((Get-Item -LiteralPath $p).LastWriteTimeUtc -gt $builtAt)) { return $true }
  }
  return $false
}

function Build-App {
  param([string]$NodeExe)
  $cli = Join-Path $Root 'node_modules\electron-vite\bin\electron-vite.js'
  if (-not (Test-Path -LiteralPath $cli)) { throw 'BUILD_TOOLS_MISSING' }

  Write-Log 'بناء نسخة سريعة (بعد تعديل الكود)...'
  $buildLog = Join-Path $LogDir 'build.log'
  $buildErr = Join-Path $LogDir 'build.err.log'
  $proc = Start-Process -FilePath $NodeExe `
    -ArgumentList @("`"$cli`"", 'build') `
    -WorkingDirectory $Root `
    -NoNewWindow -Wait -PassThru `
    -RedirectStandardOutput $buildLog `
    -RedirectStandardError $buildErr
  if ($proc.ExitCode -ne 0) { throw 'BUILD_FAILED' }
  # طابع البناء: يمنع إعادة البناء عند كل تشغيل
  try { Set-Content -LiteralPath (Join-Path $Root 'out\.last-build') -Value (Get-Date -Format 'o') -Encoding UTF8 } catch { }
  Write-Log 'انتهى البناء'
}

function Start-App {
  param([switch]$ElectronAlreadyStarted)
  $startedAt = Get-Date
  $nodeExe = Resolve-Node
  if (-not $nodeExe) { throw 'NODE_NOT_FOUND' }

  $electronExe = Join-Path $Root 'node_modules\electron\dist\electron.exe'
  if (-not (Test-Path -LiteralPath $electronExe)) { throw 'ELECTRON_NOT_FOUND' }

  # نسخة مبنية = إقلاع فوري (بدون Vite).
  # الأداء: لا نعيد البناء تلقائياً عند كل نقرة على الاختصار — كان يوقف البرنامج
  # ثم يبني 20-40 ثانية قبل إعادة فتحه. البناء يتم فقط عند طلب -BuildIfStale
  # أو يدوياً عبر: npm run build
  $buildExists = (Test-Path -LiteralPath (Join-Path $Root 'out\main\index.js')) -and
                 (Test-Path -LiteralPath (Join-Path $Root 'out\renderer\index.html'))
  if (-not $buildExists -or ($BuildIfStale -and (Test-BuildIsStale))) {
    Build-App -NodeExe $nodeExe
    # كان الاختصار قد بدأ Electron قبل البناء (أول تشغيل) — نعيد تشغيله بالنسخة الجديدة
    if ($ElectronAlreadyStarted) { $ElectronAlreadyStarted = $false }
  }

  # لا نفتح DevTools عند الإقلاع من الاختصار
  $env:OPEN_DEVTOOLS = '0'

  $appProc = $null
  if (-not $ElectronAlreadyStarted) {
    $attempt = 0
    while ($true) {
      $attempt++
      Write-Log "بدء البرنامج (محاولة $attempt)..."
      $appProc = Start-Process -FilePath $electronExe `
        -ArgumentList '.' `
        -WorkingDirectory $Root `
        -RedirectStandardOutput $LogFile `
        -RedirectStandardError $ErrFile `
        -PassThru
      Start-Sleep -Milliseconds 1200
      $appProc.Refresh()
      if (-not $appProc.HasExited) { break }
      Write-Log "انتهى البرنامج فوراً (رمز الخروج $($appProc.ExitCode))"
      if ($attempt -ge 2) { break }
      Start-Sleep -Milliseconds 800
    }
  }

  $hasCerts = (Test-Path -LiteralPath $CertCrt) -and (Test-Path -LiteralPath $CertKey)
  $webPort = if ($hasCerts) { 5443 } else { 5173 }

  # خادم واجهة الهاتف أصبح داخل عملية Electron نفسها (src/main/services/lan.service.ts)
  # — لا نُشغّل scripts\lan-server.js هنا حتى لا يتأخر ظهور الهاتف ولا يتكرر الخادم.

  $apiOk = $false
  $webOk = $false
  $windowOk = $false
  $electronSeen = $false

  $deadline = (Get-Date).AddSeconds(90)
  while ((Get-Date) -lt $deadline) {
    if ($appProc -and $appProc.HasExited) { break }
    $procs = @(Get-Process electron -ErrorAction SilentlyContinue |
        Where-Object { $_.Path -and ($_.Path -like "*$Root*") })
    if ($procs.Count -gt 0) { $electronSeen = $true }
    if (-not $windowOk) {
      $windowOk = [bool]($procs | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1)
    }
    if (-not $apiOk) { $apiOk = Test-Api }
    if (-not $webOk) { $webOk = Test-Port $webPort }
    if ($apiOk -and $webOk -and $windowOk) { break }
    # لا تنتظر طويلاً إن لم تظهر أي نافذة إطلاقاً
    if (-not $electronSeen -and ((Get-Date) - $startedAt).TotalSeconds -gt 8) { break }
    Start-Sleep -Milliseconds 200
  }

  $ok = ($apiOk -and $webOk -and $windowOk)

  $tail = ''
  if (($appProc -and $appProc.HasExited) -or -not $electronSeen) {
    Write-Log 'توقّف البرنامج قبل الجاهزية'
    if (Test-Path -LiteralPath $ErrFile) {
      $tail = ((Get-Content -LiteralPath $ErrFile -Tail 10 -ErrorAction SilentlyContinue) -join "`r`n")
    }
    if (-not $tail -and (Test-Path -LiteralPath $LogFile)) {
      $tail = ((Get-Content -LiteralPath $LogFile -Tail 10 -ErrorAction SilentlyContinue) -join "`r`n")
    }
  }

  $elapsed = [int]((Get-Date) - $startedAt).TotalMilliseconds
  return [pscustomobject]@{
    Ok     = $ok
    Api    = $apiOk
    Web    = $webOk
    Window = $windowOk
    Ms     = $elapsed
    Tail   = $tail
  }
}

function Show-AlreadyRunning {
  Write-Log 'نسخة تعمل بالفعل'

  # محاولة إبراز النافذة الحالية: نسخة Electron ثانية تُنبّه الأولى ثم تنتهي فوراً
  # (إن كان الاختصار قد شغّل نسخة الإبراز بالفعل، لا نكرّرها)
  $electronExe = Join-Path $Root 'node_modules\electron\dist\electron.exe'
  if (-not $AppStarted -and (Test-Path -LiteralPath $electronExe)) {
    try {
      Start-Process -FilePath $electronExe -ArgumentList '.' -WorkingDirectory $Root | Out-Null
    } catch { }
  }

  # من الاختصار: لا ننتظر ولا نعرض أي نافذة — البرنامج يعمل بالفعل وتظهر نافذته
  if ($Silent) { return }

  Start-Sleep -Milliseconds 1200
  $url = Get-PhoneUrl
  if (-not $NoDialog) {
    Show-Dialog -Headline 'البرنامج يعمل بالفعل' -Url $url -AllowRestart -Note ('إن لم تظهر نافذة البرنامج، ابحث عنها في شريط المهام.' + "`r`n" + 'لبدء نسخة جديدة اضغط «إعادة التشغيل».')
  }
}

function Invoke-Main {
  # -AppStarted: الاختصار شغّل Electron مباشرة قبل هذا السكربت (أسرع ظهوراً)
  $wasRunning = Test-Port 3001

  if ($wasRunning) {
    # البرنامج يعمل بالفعل: نُبرز نافذته فوراً. لا نعيد البناء تلقائياً هنا
    # حتى لا يُغلق البرنامج وينتظر المستخدم 20-40 ثانية عند كل نقرة.
    Show-AlreadyRunning
    if (-not $script:RestartRequested) { return }
    if (-not (Acquire-LauncherMutex)) {
      Write-Log 'طلب بدء متزامن آخر — تم تجاهله'
      return
    }
    Stop-Stack
    $result = Start-App
  } else {
    if (-not $AppStarted -and (Test-Port 5443)) {
      # بقايا خادم الهاتف من تشغيل سابق
      Stop-Stack
    }
    $result = Start-App -ElectronAlreadyStarted:$AppStarted
  }

  if (-not $result.Ok) {
    Write-Log "لم يكتمل التشغيل (api=$($result.Api) web=$($result.Web) window=$($result.Window))"
    if (-not $NoDialog) {
      $note = "لم يكتمل تشغيل البرنامج خلال المهلة.`r`n`r`n" +
        "السجل: $LogFile`r`n" +
        "سجل المشغّل: $LauncherLog"
      if ($result.Tail) { $note += "`r`n`r`nآخر الرسائل:`r`n" + $result.Tail }
      Show-Dialog -Headline 'تعذر إكمال التشغيل' -Note $note -IsError
    }
    return
  }

  $url = Get-PhoneUrl
  try { Set-Content -LiteralPath $UrlFile -Value $url -Encoding UTF8 } catch { }
  Write-Log "جاهز في $($result.Ms)ms — رابط الهاتف: $url"
  # الوضع الهادئ (الاختصار): لا نافذة منبثقة إطلاقاً — البرنامج يظهر مباشرة
  if (-not $NoDialog -and -not $Silent) {
    $note = "افتح العنوان أعلاه من متصفح الهاتف (نفس شبكة Wi-Fi).`r`n" +
      "إن ظهر تحذير الشهادة: اضغط «متقدم» ثم «متابعة».`r`n`r`n" +
      "لإيقاف كل شيء: أغلق نافذة البرنامج."
    Show-Dialog -Headline 'البرنامج يعمل الآن' -Url $url -Note $note
  }
}

try {
  Write-Log 'بدأ المشغّل'
  # قفل بسيط: نقرة مزدوجة سريعة لا تُشغّل نسختين
  if (-not (Acquire-LauncherMutex)) {
    Write-Log 'طلب تشغيل آخر قيد المعالجة — تم تجاهله'
    exit 0
  }
  Invoke-Main
} catch {
  $message = $_.Exception.Message
  Write-Log "خطأ: $message"
  $note = $message
  if ($message -eq 'NODE_NOT_FOUND') {
    $note = "لم يتم العثور على Node.js على هذا الجهاز.`r`nثبّت Node.js ثم أعد المحاولة."
  } elseif ($message -eq 'ELECTRON_NOT_FOUND') {
    $note = "لم يتم العثور على Electron داخل المشروع.`r`nشغّل: npm install"
  } elseif ($message -eq 'BUILD_TOOLS_MISSING') {
    $note = "أدوات البناء (electron-vite) غير مثبتة.`r`nشغّل: npm install"
  } elseif ($message -eq 'BUILD_FAILED') {
    $note = "تعذر تجهيز نسخة التشغيل السريعة.`r`n`r`nراجع: $(Join-Path $LogDir 'build.err.log')"
  } else {
    $note = $message + "`r`n`r`nالسجل: $LauncherLog"
  }
  if (-not $NoDialog) {
    try { Show-Dialog -Headline 'تعذر تشغيل البرنامج' -Note $note -IsError } catch { }
  }
  exit 1
} finally {
  Release-LauncherMutex
}
