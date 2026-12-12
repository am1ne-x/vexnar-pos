#Requires -RunAsAdministrator
<#
  Diagnostic: create a temporary Generic/Text Only queue on a USB port and send
  a RAW ESC/POS identifier line, to find out whether that port actually drives
  a printer. The queue is removed again if the job does not go through.
  Parameters:
    -PortName  USB port to test (default USB002)
    -Name      temporary queue name (default TEST-USB002)
#>
param(
  [string]$PortName = 'USB002',
  [string]$Name = 'TEST-USB002'
)

$logPath = Join-Path $env:TEMP 'test-usb-port.log'
function Log([string]$m) {
  $line = "[{0}] {1}" -f (Get-Date -Format 'HH:mm:ss'), $m
  Add-Content -Path $logPath -Value $line -Encoding UTF8
  Write-Host $line
}
Set-Content -Path $logPath -Value "=== test-usb-port $PortName $(Get-Date -Format 'HH:mm:ss') ===" -Encoding UTF8

if (Get-Printer -Name $Name -ErrorAction SilentlyContinue) { Remove-Printer -Name $Name -ErrorAction SilentlyContinue }
Add-Printer -Name $Name -DriverName 'Generic / Text Only' -PortName $PortName -ErrorAction SilentlyContinue
if (-not (Get-Printer -Name $Name -ErrorAction SilentlyContinue)) { Log "cannot create queue on $PortName"; exit 1 }
Log "queue $Name created on $PortName"

$source = @"
using System;
using System.IO;
using System.Runtime.InteropServices;
public class RawPrinterHelper3 {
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

$doc = 'PORTTEST-' + [guid]::NewGuid().ToString('N').Substring(0, 8)
$bin = Join-Path $env:TEMP ($doc + '.bin')
$payload = [byte[]](0x1B, 0x40) + [Text.Encoding]::ASCII.GetBytes("PORT $PortName TEST OK`r`n") +
           [byte[]](0x1B, 0x64, 0x04, 0x1D, 0x56, 0x42, 0x00)
[IO.File]::WriteAllBytes($bin, $payload)

if (-not [RawPrinterHelper3]::SendFile($Name, $bin, $doc)) { Log "RAW write rejected"; exit 1 }
$deadline = (Get-Date).AddSeconds(6)
$state = 'QUEUED'
while ((Get-Date) -lt $deadline) {
  $job = Get-PrintJob -PrinterName $Name -ErrorAction SilentlyContinue |
    Where-Object { $_.DocumentName -eq $doc } | Select-Object -First 1
  if (-not $job) { $state = 'OK'; break }
  if (([string]$job.JobStatus) -match 'Error') { $state = 'ERROR'; break }
  Start-Sleep -Milliseconds 300
}
Log "result on $PortName => $state"

if ($state -ne 'OK') {
  Remove-Printer -Name $Name -ErrorAction SilentlyContinue
  Log "temporary queue removed"
} else {
  Log "port $PortName works - queue $Name kept"
}
Write-Host "Log: $logPath"
Start-Sleep -Seconds 2
