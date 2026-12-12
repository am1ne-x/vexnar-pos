$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

$install = Join-Path $env:LOCALAPPDATA 'Vexnar'
$appExe = Join-Path $install 'app\Vexnar.exe'
$uninstaller = Get-ChildItem 'E:\' -Filter '*Vexnar.exe' -File | Where-Object { $_.Name -ne 'Vexnar.exe' } | Select-Object -First 1

function Wait-AppWindow([int]$seconds) {
  $sw = [Diagnostics.Stopwatch]::StartNew()
  while ($sw.Elapsed.TotalSeconds -lt $seconds) {
    foreach ($p in (Get-Process -Name 'Vexnar' -ErrorAction SilentlyContinue)) {
      try { if ($p.MainModule.FileName -eq $appExe -and $p.MainWindowTitle) { return $p } } catch { }
    }
    Start-Sleep -Milliseconds 500
  }
  return $null
}

if (Test-Path $install) { Remove-Item $install -Recurse -Force }

Start-Process -FilePath 'E:\Vexnar.exe' | Out-Null
$app = Wait-AppWindow 300
if (-not $app) { throw 'install failed' }
Get-Process -Name 'Vexnar' -ErrorAction SilentlyContinue | ForEach-Object {
  try { if ($_.MainModule.FileName -eq $appExe) { Stop-Process -Id $_.Id -Force } } catch { }
}
Start-Sleep -Seconds 6

"launching uninstaller UI"
$u = Start-Process -FilePath $uninstaller.FullName -PassThru
Start-Sleep -Seconds 3
"main window: '$($u.MainWindowTitle)'"
[Microsoft.VisualBasic.Interaction]::AppActivate($u.Id) 2>$null

$bounds = [Windows.Forms.Screen]::PrimaryScreen.Bounds
$bmp = New-Object Drawing.Bitmap $bounds.Width, $bounds.Height
$g = [Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen($bounds.Location, [Drawing.Point]::Empty, $bounds.Size)
$shot = Join-Path $env:TEMP 'vx-uninstall-ui.png'
$bmp.Save($shot, [Drawing.Imaging.ImageFormat]::Png)
$g.Dispose(); $bmp.Dispose()
"screenshot: $shot"

$u.CloseMainWindow() | Out-Null
$u.WaitForExit(15000) | Out-Null
"exited: $($u.HasExited) / install still present after cancel: $(Test-Path $install)"

"cleaning"
$p = Start-Process -FilePath $uninstaller.FullName -ArgumentList '--clean', '--quiet' -PassThru -Wait
"clean exit: $($p.ExitCode) / install removed: $(-not (Test-Path $install))"
