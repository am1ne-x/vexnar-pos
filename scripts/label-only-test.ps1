#Requires -RunAsAdministrator
<#
  Repoint the queues and send ONE unmistakable page to the label queue only,
  so the operator can tell exactly which physical printer received it.
    invoice (XP80-FATURA)   -> USB003  (proven: prints on XP-80TS)
    label   (2120TU(Label)) -> USB002
#>
param(
  [string]$InvoicePort = 'USB003',
  [string]$LabelPort = 'USB002',
  [string]$InvoicePrinter = 'XP80-FATURA',
  [string]$LabelPrinter = '2120TU(Label)',
  [switch]$SkipInvoiceTest
)

$logPath = Join-Path $env:TEMP 'label-only-test.log'
function Log([string]$m) {
  $line = "[{0}] {1}" -f (Get-Date -Format 'HH:mm:ss'), $m
  Add-Content -Path $logPath -Value $line -Encoding UTF8
  Write-Host $line
}
Set-Content -Path $logPath -Value "=== label-only-test $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') ===" -Encoding UTF8

try {
  Stop-Service -Name Spooler -Force -ErrorAction Stop
  Start-Sleep -Seconds 2
  Get-ChildItem (Join-Path $env:SystemRoot 'System32\spool\PRINTERS') -ErrorAction SilentlyContinue |
    Remove-Item -Force -ErrorAction SilentlyContinue
  Start-Service -Name Spooler -ErrorAction Stop
  Start-Sleep -Seconds 2
  Log 'spooler restarted, stuck jobs cleared'
} catch { Log "spooler restart failed: $($_.Exception.Message)" }

Set-Printer -Name $InvoicePrinter -PortName $InvoicePort -ErrorAction SilentlyContinue
Set-Printer -Name $LabelPrinter -PortName $LabelPort -ErrorAction SilentlyContinue
Log "$InvoicePrinter -> $((Get-Printer -Name $InvoicePrinter).PortName)"
Log "$LabelPrinter -> $((Get-Printer -Name $LabelPrinter).PortName)"

$source = @"
using System;
using System.IO;
using System.Runtime.InteropServices;
public class RawPrinterHelper6 {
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

function Test-Queue([string]$printer, [byte[]]$payload, [string]$tag) {
  $doc = "$tag-" + [guid]::NewGuid().ToString('N').Substring(0, 8)
  $bin = Join-Path $env:TEMP ($doc + '.bin')
  [IO.File]::WriteAllBytes($bin, $payload)
  if (-not [RawPrinterHelper6]::SendFile($printer, $bin, $doc)) { return 'WRITE_FAILED' }
  $deadline = (Get-Date).AddSeconds(8)
  while ((Get-Date) -lt $deadline) {
    $job = Get-PrintJob -PrinterName $printer -ErrorAction SilentlyContinue |
      Where-Object { $_.DocumentName -eq $doc } | Select-Object -First 1
    if (-not $job) { return 'DELIVERED' }
    if (([string]$job.JobStatus) -match 'Error') { return 'ERROR' }
    Start-Sleep -Milliseconds 300
  }
  return 'STUCK'
}

# ESC/POS: double width+height title, bold, several lines, feed, cut
$esc = [byte[]](0x1B, 0x40, 0x1B, 0x61, 0x01, 0x1B, 0x21, 0x30)
$body = [Text.Encoding]::ASCII.GetBytes("2120TU LABEL`r`nPRINTER TEST`r`nUSB002`r`n")
$normal = [byte[]](0x1B, 0x21, 0x00, 0x1B, 0x61, 0x00) +
          [Text.Encoding]::ASCII.GetBytes("If you see this on the 80mm invoice roll,`r`nthe label queue is on the wrong port.`r`n")
$tail = [byte[]](0x1B, 0x64, 0x06, 0x1D, 0x56, 0x42, 0x00)
$labelPayload = $esc + $body + $normal + $tail

if (-not $SkipInvoiceTest) {
  $invPayload = [byte[]](0x1B, 0x40) + [Text.Encoding]::ASCII.GetBytes("XP80-FATURA on $InvoicePort`r`n") + $tail
  Log "$InvoicePrinter => " + (Test-Queue $InvoicePrinter $invPayload 'INV')
  Start-Sleep -Seconds 1
}

Log "$LabelPrinter => " + (Test-Queue $LabelPrinter $labelPayload 'LBL')
Log 'done: only the label test was sent to the label queue'
Write-Host "Log: $logPath"
Start-Sleep -Seconds 2
