#Requires -RunAsAdministrator
<#
  Re-point the barcode label queue (2120TU) to the live USB port.
  The USB port number changes when a printer is moved to another socket.
  This script restarts the spooler (clears stuck jobs), then points the
  label queue at the requested port and sends a tiny RAW test line.
  Parameters:
    -LabelPrinter  queue name (default: 2120TU(Label))
    -PortName      target port (default: USB002)
#>
param(
  [string]$LabelPrinter = '2120TU(Label)',
  [string]$PortName = 'USB002'
)

$logPath = Join-Path $env:TEMP 'fix-label-printer.log'
function Log([string]$m) {
  $line = "[{0}] {1}" -f (Get-Date -Format 'HH:mm:ss'), $m
  Add-Content -Path $logPath -Value $line -Encoding UTF8
  Write-Host $line
}
Set-Content -Path $logPath -Value "=== fix-label-printer $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') ===" -Encoding UTF8

$p = Get-Printer -Name $LabelPrinter -ErrorAction SilentlyContinue
if (-not $p) { Log "queue not found: $LabelPrinter"; exit 1 }
Log "current port: $($p.PortName) -> target: $PortName"

try {
  Stop-Service -Name Spooler -Force -ErrorAction Stop
  Start-Sleep -Seconds 2
  Get-ChildItem (Join-Path $env:SystemRoot 'System32\spool\PRINTERS') -ErrorAction SilentlyContinue |
    Remove-Item -Force -ErrorAction SilentlyContinue
  Start-Service -Name Spooler -ErrorAction Stop
  Start-Sleep -Seconds 2
  Log "spooler restarted, stuck jobs cleared"
} catch { Log "spooler restart failed: $($_.Exception.Message)" }

try {
  Set-Printer -Name $LabelPrinter -PortName $PortName -ErrorAction Stop
  Log "queue re-pointed to $PortName"
} catch { Log "Set-Printer failed: $($_.Exception.Message)"; exit 1 }

# ---- RAW test ----
$source = @"
using System;
using System.IO;
using System.Runtime.InteropServices;
public class RawPrinterHelper2 {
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

$doc = 'LBLTEST-' + [guid]::NewGuid().ToString('N').Substring(0, 8)
$bin = Join-Path $env:TEMP ($doc + '.bin')
$payload = [byte[]](0x1B, 0x40) + [Text.Encoding]::ASCII.GetBytes("LABEL PORT $PortName TEST OK`r`n") +
           [byte[]](0x1B, 0x64, 0x04, 0x1D, 0x56, 0x42, 0x00)
[IO.File]::WriteAllBytes($bin, $payload)

if (-not [RawPrinterHelper2]::SendFile($LabelPrinter, $bin, $doc)) {
  Log "RAW write rejected"
  exit 1
}
$deadline = (Get-Date).AddSeconds(5)
$state = 'QUEUED'
while ((Get-Date) -lt $deadline) {
  $job = Get-PrintJob -PrinterName $LabelPrinter -ErrorAction SilentlyContinue |
    Where-Object { $_.DocumentName -eq $doc } | Select-Object -First 1
  if (-not $job) { $state = 'OK'; break }
  if (([string]$job.JobStatus) -match 'Error') { $state = 'ERROR'; break }
  Start-Sleep -Milliseconds 300
}
Log "test result on $PortName => $state"
if ($state -eq 'OK') { Log "SUCCESS: $LabelPrinter now prints on $PortName" }
else { Log "WARNING: job did not complete ($state) - check the label printer connection" }

Write-Host ""
Write-Host "Log: $logPath"
Start-Sleep -Seconds 2
