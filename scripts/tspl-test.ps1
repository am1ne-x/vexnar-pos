#Requires -RunAsAdministrator
<#
  Discriminating test: sends a TSPL (label printer language) page to the label queue.
    - if the label printer receives it -> a 40x30 label with "LABEL PRINTER / USB002 OK"
    - if the queue is routed to the receipt printer instead -> the same text appears
      as literal words on the 80 mm roll (garbage-looking), which proves the mix-up.
#>
param([string]$Printer = '2120TU(Label)')

$logPath = Join-Path $env:TEMP 'tspl-test.log'
function Log([string]$m) {
  $line = "[{0}] {1}" -f (Get-Date -Format 'HH:mm:ss'), $m
  Add-Content -Path $logPath -Value $line -Encoding UTF8
  Write-Host $line
}
Set-Content -Path $logPath -Value "=== tspl-test $(Get-Date -Format 'HH:mm:ss') ===" -Encoding UTF8
Log "queue $Printer on port $((Get-Printer -Name $Printer).PortName)"

$source = @"
using System;
using System.IO;
using System.Runtime.InteropServices;
public class RawTSPL {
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

$tspl = "SIZE 40 mm,30 mm`r`n" +
        "GAP 2 mm,0`r`n" +
        "DIRECTION 1`r`n" +
        "CLS`r`n" +
        "TEXT 20,20,`"3`",0,1,1,`"LABEL PRINTER`"`r`n" +
        "TEXT 20,70,`"3`",0,1,1,`"USB002 OK`"`r`n" +
        "BARCODE 20,120,`"128`",60,1,0,2,4,`"123456789012`"`r`n" +
        "PRINT 1,1`r`n"

$doc = 'TSPL-' + [guid]::NewGuid().ToString('N').Substring(0, 8)
$bin = Join-Path $env:TEMP ($doc + '.txt')
[IO.File]::WriteAllBytes($bin, [Text.Encoding]::ASCII.GetBytes($tspl))

if (-not [RawTSPL]::SendFile($Printer, $bin, $doc)) {
  Log 'RAW write rejected by the spooler'
  exit 1
}
$deadline = (Get-Date).AddSeconds(8)
$state = 'QUEUED'
while ((Get-Date) -lt $deadline) {
  $job = Get-PrintJob -PrinterName $Printer -ErrorAction SilentlyContinue |
    Where-Object { $_.DocumentName -eq $doc } | Select-Object -First 1
  if (-not $job) { $state = 'DELIVERED'; break }
  if (([string]$job.JobStatus) -match 'Error') { $state = 'ERROR'; break }
  Start-Sleep -Milliseconds 300
}
Log "TSPL job => $state"
Write-Host "Log: $logPath"
Start-Sleep -Seconds 2
