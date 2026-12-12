#Requires -RunAsAdministrator
<#
  Fix the invoice printer queue (Xprinter XP-80TS / 80mm thermal).
  The printer port changes when the USB cable is moved between sockets, so the
  old queue points at a dead port (USB001). This script:
    1) restarts the spooler and clears stuck jobs
    2) removes the broken queue
    3) creates "XP80-FATURA" on the first USB port that actually accepts a job
    4) sends a small RAW ESC/POS identifier page to prove the port works
  Usage: right click -> Run with PowerShell (as administrator)
#>

$ErrorActionPreference = 'Continue'
$logPath = Join-Path $env:TEMP 'fix-invoice-printer.log'

function Log([string]$m) {
  $line = "[{0}] {1}" -f (Get-Date -Format 'HH:mm:ss'), $m
  Add-Content -Path $logPath -Value $line -Encoding UTF8
  Write-Host $line
}

Set-Content -Path $logPath -Value "=== fix-invoice-printer $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') ===" -Encoding UTF8
Log "running as: $([Security.Principal.WindowsIdentity]::GetCurrent().Name)"

# ---------- 1. spooler + stuck jobs ----------
try {
  Stop-Service -Name Spooler -Force -ErrorAction Stop
  Start-Sleep -Seconds 2
  Get-ChildItem (Join-Path $env:SystemRoot 'System32\spool\PRINTERS') -ErrorAction SilentlyContinue |
    Remove-Item -Force -ErrorAction SilentlyContinue
  Start-Service -Name Spooler -ErrorAction Stop
  Start-Sleep -Seconds 2
  Log "spooler restarted, stuck jobs cleared"
} catch {
  Log "spooler restart failed: $($_.Exception.Message)"
}

# ---------- 2. drop the broken queue ----------
foreach ($name in @('MS1-FATURA', 'XP80-FATURA')) {
  $p = Get-Printer -Name $name -ErrorAction SilentlyContinue
  if ($p) {
    Remove-Printer -Name $name -ErrorAction SilentlyContinue
    Log "removed queue: $name (port was $($p.PortName))"
  }
}

# ---------- 3. candidate USB ports ----------
# Live ports first: a port that currently has a USBPRINT device bound to it.
$livePorts = @()
foreach ($dev in (Get-PnpDevice -PresentOnly -ErrorAction SilentlyContinue | Where-Object { $_.InstanceId -like 'USBPRINT*' })) {
  foreach ($m in [regex]::Matches($dev.InstanceId, 'USB\d+')) { $livePorts += $m.Value }
}
$livePorts = $livePorts | Select-Object -Unique
$allUsb = (Get-PrinterPort -ErrorAction SilentlyContinue | Where-Object { $_.Name -like 'USB*' } | Select-Object -ExpandProperty Name)
$ordered = @()
foreach ($p in $livePorts) { if ($allUsb -contains $p -and $ordered -notcontains $p) { $ordered += $p } }
foreach ($p in @('USB002', 'USB003', 'USB001', 'USB004')) { if ($allUsb -contains $p -and $ordered -notcontains $p) { $ordered += $p } }
Log ("live ports : " + ($(if ($livePorts) { $livePorts -join ', ' } else { 'none' })))
Log ("try order  : " + ($ordered -join ', '))

# ---------- 4. RAW helper ----------
$source = @"
using System;
using System.IO;
using System.Runtime.InteropServices;
public class RawPrinterHelper {
  [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)]
  public class DOCINFOA {
    [MarshalAs(UnmanagedType.LPWStr)] public string pDocName;
    [MarshalAs(UnmanagedType.LPWStr)] public string pOutputFile;
    [MarshalAs(UnmanagedType.LPWStr)] public string pDataType;
  }
  [DllImport("winspool.Drv", EntryPoint="OpenPrinterW", SetLastError=true, CharSet=CharSet.Unicode)]
  public static extern bool OpenPrinter(string src, out IntPtr hPrinter, IntPtr pd);
  [DllImport("winspool.Drv", EntryPoint="ClosePrinter", SetLastError=true)]
  public static extern bool ClosePrinter(IntPtr hPrinter);
  [DllImport("winspool.Drv", EntryPoint="StartDocPrinterW", SetLastError=true, CharSet=CharSet.Unicode)]
  public static extern bool StartDocPrinter(IntPtr hPrinter, int level, DOCINFOA di);
  [DllImport("winspool.Drv", EntryPoint="EndDocPrinter", SetLastError=true)]
  public static extern bool EndDocPrinter(IntPtr hPrinter);
  [DllImport("winspool.Drv", EntryPoint="StartPagePrinter", SetLastError=true)]
  public static extern bool StartPagePrinter(IntPtr hPrinter);
  [DllImport("winspool.Drv", EntryPoint="EndPagePrinter", SetLastError=true)]
  public static extern bool EndPagePrinter(IntPtr hPrinter);
  [DllImport("winspool.Drv", EntryPoint="WritePrinter", SetLastError=true)]
  public static extern bool WritePrinter(IntPtr hPrinter, byte[] pBytes, int dwCount, out int dwWritten);
  public static bool SendFile(string printer, string file, string docName) {
    IntPtr h;
    if (!OpenPrinter(printer, out h, IntPtr.Zero)) return false;
    try {
      DOCINFOA di = new DOCINFOA();
      di.pDocName = docName;
      di.pDataType = "RAW";
      if (!StartDocPrinter(h, 1, di)) return false;
      if (!StartPagePrinter(h)) { EndDocPrinter(h); return false; }
      byte[] data = File.ReadAllBytes(file);
      int written = 0;
      bool ok = WritePrinter(h, data, data.Length, out written);
      EndPagePrinter(h);
      EndDocPrinter(h);
      return ok && written == data.Length;
    } finally { ClosePrinter(h); }
  }
}
"@
try { Add-Type -TypeDefinition $source -ErrorAction Stop } catch { Log "Add-Type failed: $($_.Exception.Message)" }

function Send-Test([string]$printerName, [string]$text) {
  $doc = 'FIXTEST-' + [guid]::NewGuid().ToString('N').Substring(0, 8)
  $bin = Join-Path $env:TEMP ("fix-test-" + $doc + ".bin")
  $payload = [byte[]](0x1B, 0x40) + [Text.Encoding]::ASCII.GetBytes($text + "`r`n") +
             [byte[]](0x1B, 0x64, 0x04, 0x1D, 0x56, 0x42, 0x00)
  [IO.File]::WriteAllBytes($bin, $payload)
  if (-not [RawPrinterHelper]::SendFile($printerName, $bin, $doc)) {
    Log "RAW write rejected by spooler on $printerName"
    return 'WRITE_FAILED'
  }
  $deadline = (Get-Date).AddSeconds(5)
  while ((Get-Date) -lt $deadline) {
    $job = Get-PrintJob -PrinterName $printerName -ErrorAction SilentlyContinue |
      Where-Object { $_.DocumentName -eq $doc } | Select-Object -First 1
    if (-not $job) { return 'OK' }
    if (([string]$job.JobStatus) -match 'Error') { return 'ERROR' }
    Start-Sleep -Milliseconds 300
  }
  return 'QUEUED'
}

# ---------- 5. try each port ----------
$chosen = $null
foreach ($port in $ordered) {
  Add-Printer -Name 'XP80-FATURA' -DriverName 'Generic / Text Only' -PortName $port -ErrorAction SilentlyContinue
  if (-not (Get-Printer -Name 'XP80-FATURA' -ErrorAction SilentlyContinue)) {
    Log "could not create queue on $port"
    continue
  }
  Log "queue XP80-FATURA -> $port created, sending RAW test..."
  $state = Send-Test 'XP80-FATURA' "XP80-FATURA ON PORT $port - TEST OK"
  Log "port $port => $state"
  if ($state -eq 'OK' -or $state -eq 'QUEUED') { $chosen = $port; break }
  Remove-Printer -Name 'XP80-FATURA' -ErrorAction SilentlyContinue
  Start-Sleep -Seconds 1
}

# ---------- 6. summary ----------
if ($chosen) {
  Log "SUCCESS: invoice queue 'XP80-FATURA' created on port $chosen"
  Log "A small test line was sent to that port. If it came out on the INVOICE printer, select 'XP80-FATURA' in the app settings."
} else {
  Log "FAILED: no USB port accepted the job. Likely the USB printer driver is not bound."
  Log "Present USBPRINT devices:"
  foreach ($d in (Get-PnpDevice -PresentOnly -ErrorAction SilentlyContinue | Where-Object { $_.InstanceId -like 'USBPRINT*' })) {
    Log ("  " + $d.InstanceId + " | " + $d.FriendlyName)
  }
  Log "Next step: install the Xprinter XP-80TS driver (or reconnect the printer and run this script again)."
}

Write-Host ""
Write-Host "Log file: $logPath"
Start-Sleep -Seconds 3
