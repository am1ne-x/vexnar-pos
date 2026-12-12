#Requires -RunAsAdministrator
<#
  Bind each print queue to the correct USB port and prove it with a RAW test.
    invoice queue (XP80-FATURA)   -> USB002  (device reports itself as "PrinterPOS-80")
    label queue   (2120TU(Label)) -> USB003  (unknown-ID device, mass-storage label printer)
  Parameters let you flip them if the physical result shows the opposite.
#>
param(
  [string]$InvoicePrinter = 'XP80-FATURA',
  [string]$LabelPrinter = '2120TU(Label)',
  [string]$InvoicePort = 'USB002',
  [string]$LabelPort = 'USB003'
)

$logPath = Join-Path $env:TEMP 'set-printer-ports.log'
function Log([string]$m) {
  $line = "[{0}] {1}" -f (Get-Date -Format 'HH:mm:ss'), $m
  Add-Content -Path $logPath -Value $line -Encoding UTF8
  Write-Host $line
}
Set-Content -Path $logPath -Value "=== set-printer-ports $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') ===" -Encoding UTF8

try {
  Stop-Service -Name Spooler -Force -ErrorAction Stop
  Start-Sleep -Seconds 2
  Get-ChildItem (Join-Path $env:SystemRoot 'System32\spool\PRINTERS') -ErrorAction SilentlyContinue |
    Remove-Item -Force -ErrorAction SilentlyContinue
  Start-Service -Name Spooler -ErrorAction Stop
  Start-Sleep -Seconds 2
  Log 'spooler restarted, stuck jobs cleared'
} catch { Log "spooler restart failed: $($_.Exception.Message)" }

foreach ($q in @($InvoicePrinter, $LabelPrinter)) {
  if (-not (Get-Printer -Name $q -ErrorAction SilentlyContinue)) { Log "queue missing: $q"; exit 1 }
}

try {
  Set-Printer -Name $InvoicePrinter -PortName $InvoicePort -ErrorAction Stop
  Log "$InvoicePrinter -> $InvoicePort"
} catch { Log "Set-Printer $InvoicePrinter failed: $($_.Exception.Message)" }

try {
  Set-Printer -Name $LabelPrinter -PortName $LabelPort -ErrorAction Stop
  Log "$LabelPrinter -> $LabelPort"
} catch { Log "Set-Printer $LabelPrinter failed: $($_.Exception.Message)" }

$source = @"
using System;
using System.IO;
using System.Runtime.InteropServices;
public class RawPrinterHelper5 {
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

function Test-Queue([string]$printer, [string]$text) {
  $doc = 'SETTEST-' + [guid]::NewGuid().ToString('N').Substring(0, 8)
  $bin = Join-Path $env:TEMP ($doc + '.bin')
  $payload = [byte[]](0x1B, 0x40) + [Text.Encoding]::ASCII.GetBytes($text + "`r`n") +
             [byte[]](0x1B, 0x64, 0x04, 0x1D, 0x56, 0x42, 0x00)
  [IO.File]::WriteAllBytes($bin, $payload)
  if (-not [RawPrinterHelper5]::SendFile($printer, $bin, $doc)) { return 'WRITE_FAILED' }
  $deadline = (Get-Date).AddSeconds(6)
  while ((Get-Date) -lt $deadline) {
    $job = Get-PrintJob -PrinterName $printer -ErrorAction SilentlyContinue |
      Where-Object { $_.DocumentName -eq $doc } | Select-Object -First 1
    if (-not $job) { return 'DELIVERED' }
    if (([string]$job.JobStatus) -match 'Error') { return 'ERROR' }
    Start-Sleep -Milliseconds 300
  }
  return 'STUCK'
}

$s1 = Test-Queue $InvoicePrinter '*** INVOICE PRINTER (XP80-FATURA) ***'
Log "$InvoicePrinter => $s1"
Start-Sleep -Seconds 1
$s2 = Test-Queue $LabelPrinter '*** LABEL PRINTER (2120TU) ***'
Log "$LabelPrinter => $s2"

Log "result: invoice=$s1 label=$s2"
Log 'check which printer produced which line; flip ports with -InvoicePort/-LabelPort if swapped'
Write-Host "Log: $logPath"
Start-Sleep -Seconds 2
