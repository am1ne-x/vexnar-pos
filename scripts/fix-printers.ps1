#Requires -RunAsAdministrator
<#
  Fix the two printer queues in one click (run as administrator).

  Problem it solves:
    Windows gives each USB printer port a name like USB002 / USB003, and that
    number CHANGES when a printer is plugged into a different socket or when the
    cable is reconnected. Queues that still point at the old (=dead) port stop
    printing ("job stays in the queue" or "printer offline").

  What it does:
    1. restarts the print spooler and clears stuck jobs
    2. finds the live USB port of every connected USB printer
    3. binds each queue to the port that belongs to its device ID
         invoice queue (XP80-FATURA)   -> USB device VID_6868&PID_0500
         label queue   (2120TU(Label)) -> USB device VID_0483&PID_5743
    4. sends a short RAW ESC/POS test line to each queue

  Usage:
    right click -> "Run with PowerShell" (click Yes on the UAC prompt)
    or:  powershell -ExecutionPolicy Bypass -File scripts\fix-printers.ps1

  If a printer is ever replaced, change -InvoiceVid / -LabelVid below. The VID of
  a device can be read with:
    Get-PnpDevice -PresentOnly | ? InstanceId -like 'USBPRINT*'
#>
param(
  [string]$InvoicePrinter = 'XP80-FATURA',
  [string]$LabelPrinter = '2120TU(Label)',
  # USB device IDs of the two printers (stable, unlike the USB00x port number)
  [string]$InvoiceVid = 'VID_6868&PID_0500',
  [string]$LabelVid = 'VID_0483&PID_5743',
  [switch]$CheckOnly,
  [switch]$SkipSpoolerRestart
)

$logPath = Join-Path $env:TEMP 'fix-printers.log'
function Log([string]$m) {
  $line = "[{0}] {1}" -f (Get-Date -Format 'HH:mm:ss'), $m
  Add-Content -Path $logPath -Value $line -Encoding UTF8
  Write-Host $line
}
Set-Content -Path $logPath -Value "=== fix-printers $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') ===" -Encoding UTF8

# ---------- 1. spooler ----------
if (-not $SkipSpoolerRestart -and -not $CheckOnly) {
  try {
    Stop-Service -Name Spooler -Force -ErrorAction Stop
    Start-Sleep -Seconds 2
    Get-ChildItem (Join-Path $env:SystemRoot 'System32\spool\PRINTERS') -ErrorAction SilentlyContinue |
      Remove-Item -Force -ErrorAction SilentlyContinue
    Start-Service -Name Spooler -ErrorAction Stop
    Start-Sleep -Seconds 2
    Log 'spooler restarted, stuck jobs cleared'
  } catch { Log "spooler restart failed: $($_.Exception.Message)" }
}

# ---------- 2. live USB print ports ----------
$live = @{}
$printDevices = Get-PnpDevice -PresentOnly -ErrorAction SilentlyContinue |
  Where-Object { $_.InstanceId -like 'USBPRINT*' -and $_.Status -eq 'OK' }
foreach ($dev in $printDevices) {
  $usbPort = ([regex]::Match($dev.InstanceId, 'USB\d+')).Value
  if (-not $usbPort) { continue }
  $key = "HKLM:\SYSTEM\CurrentControlSet\Control\Print\Monitors\USB Monitor\Ports\$usbPort"
  $deviceId = (Get-ItemProperty -Path $key -ErrorAction SilentlyContinue).'Device Id'
  if ($deviceId) { $live[$usbPort] = $deviceId }
}
if ($live.Count -eq 0) {
  Log 'no live USB print ports found - check that both printers are switched on and plugged in'
} else {
  foreach ($p in $live.Keys) { Log "live port $p <= $($live[$p])" }
}

function Find-Port([string]$vid) {
  foreach ($p in $live.Keys) { if ($live[$p] -like "*$vid*") { return $p } }
  return $null
}

$invoicePort = Find-Port $InvoiceVid
$labelPort = Find-Port $LabelVid
Log "invoice device ($InvoiceVid) -> port $(if ($invoicePort) { $invoicePort } else { 'NOT FOUND' })"
Log "label device   ($LabelVid) -> port $(if ($labelPort) { $labelPort } else { 'NOT FOUND' })"

if ($CheckOnly) { Log 'check only - nothing changed'; return }

# ---------- 3. bind queues ----------
$bound = @{}
foreach ($item in @(
    @{ queue = $InvoicePrinter; port = $invoicePort; vid = $InvoiceVid },
    @{ queue = $LabelPrinter; port = $labelPort; vid = $LabelVid })) {
  if (-not (Get-Printer -Name $item.queue -ErrorAction SilentlyContinue)) {
    Log "queue missing: $($item.queue)"
    continue
  }
  if (-not $item.port) {
    Log "cannot bind $($item.queue): no live port for $($item.vid)"
    continue
  }
  $current = (Get-Printer -Name $item.queue).PortName
  if ($current -eq $item.port) {
    Log "$($item.queue) already on $($item.port)"
  } else {
    try {
      Set-Printer -Name $item.queue -PortName $item.port -ErrorAction Stop
      Log "$($item.queue): $current -> $($item.port)"
    } catch { Log "Set-Printer $($item.queue) failed: $($_.Exception.Message)"; continue }
  }
  $bound[$item.queue] = $item.port
}

# ---------- 4. RAW test ----------
$source = @"
using System;
using System.IO;
using System.Runtime.InteropServices;
public class RawPrinterFix {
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

function Send-Test([string]$printer, [string]$text) {
  $doc = 'FIXTEST-' + [guid]::NewGuid().ToString('N').Substring(0, 8)
  $bin = Join-Path $env:TEMP ($doc + '.bin')
  $payload = [byte[]](0x1B, 0x40) + [Text.Encoding]::ASCII.GetBytes($text + "`r`n") +
             [byte[]](0x1B, 0x64, 0x04, 0x1D, 0x56, 0x42, 0x00)
  [IO.File]::WriteAllBytes($bin, $payload)
  if (-not [RawPrinterFix]::SendFile($printer, $bin, $doc)) { return 'WRITE_FAILED' }
  $deadline = (Get-Date).AddSeconds(6)
  while ((Get-Date) -lt $deadline) {
    $job = Get-PrintJob -PrinterName $printer -ErrorAction SilentlyContinue |
      Where-Object { $_.DocumentName -eq $doc } | Select-Object -First 1
    if (-not $job) { return 'OK' }
    if (([string]$job.JobStatus) -match 'Error') { return 'ERROR' }
    Start-Sleep -Milliseconds 300
  }
  return 'QUEUED'
}

foreach ($q in $bound.Keys) {
  $port = $bound[$q]
  $state = Send-Test $q "PRINTER $q ON $port - TEST OK"
  Log "$q @ $port => $state"
}

Log 'done - keep this file: it lists what was changed'
Write-Host ""
Write-Host "Log file: $logPath"
Start-Sleep -Seconds 3
