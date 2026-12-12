#Requires -RunAsAdministrator
<#
  Diagnostic: identify which USB port drives which physical printer.
  Restarts the spooler (clears stuck jobs), then sends one short RAW ESC/POS
  line to every live USB port using a throw-away Generic/Text Only queue and
  reports whether the spooler managed to hand the job to the device.
  Parameters:
    -Ports  comma separated list (default USB002,USB003)
#>
param(
  [string[]]$Ports = @('USB002', 'USB003')
)

$logPath = Join-Path $env:TEMP 'test-usb-ports.log'
function Log([string]$m) {
  $line = "[{0}] {1}" -f (Get-Date -Format 'HH:mm:ss'), $m
  Add-Content -Path $logPath -Value $line -Encoding UTF8
  Write-Host $line
}
Set-Content -Path $logPath -Value "=== test-usb-ports $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') ===" -Encoding UTF8

try {
  Stop-Service -Name Spooler -Force -ErrorAction Stop
  Start-Sleep -Seconds 2
  Get-ChildItem (Join-Path $env:SystemRoot 'System32\spool\PRINTERS') -ErrorAction SilentlyContinue |
    Remove-Item -Force -ErrorAction SilentlyContinue
  Start-Service -Name Spooler -ErrorAction Stop
  Start-Sleep -Seconds 2
  Log 'spooler restarted, stuck jobs cleared'
} catch { Log "spooler restart failed: $($_.Exception.Message)" }

$source = @"
using System;
using System.IO;
using System.Runtime.InteropServices;
public class RawPrinterHelper4 {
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

foreach ($port in $Ports) {
  $name = "TEST-$port"
  if (Get-Printer -Name $name -ErrorAction SilentlyContinue) { Remove-Printer -Name $name -ErrorAction SilentlyContinue }
  Add-Printer -Name $name -DriverName 'Generic / Text Only' -PortName $port -ErrorAction SilentlyContinue
  if (-not (Get-Printer -Name $name -ErrorAction SilentlyContinue)) { Log "cannot create queue on $port"; continue }
  Log "queue $name -> $port created"

  $doc = 'PORTTEST-' + [guid]::NewGuid().ToString('N').Substring(0, 8)
  $bin = Join-Path $env:TEMP ($doc + '.bin')
  $text = "== PORT $port TEST ==`r`n"
  $payload = [byte[]](0x1B, 0x40) + [Text.Encoding]::ASCII.GetBytes($text) +
             [byte[]](0x1B, 0x64, 0x04, 0x1D, 0x56, 0x42, 0x00)
  [IO.File]::WriteAllBytes($bin, $payload)

  if (-not [RawPrinterHelper4]::SendFile($name, $bin, $doc)) {
    Log "$port => WRITE_FAILED (no printer device bound to this port)"
    Remove-Printer -Name $name -ErrorAction SilentlyContinue
    continue
  }

  $deadline = (Get-Date).AddSeconds(6)
  $state = 'STUCK'
  while ((Get-Date) -lt $deadline) {
    $job = Get-PrintJob -PrinterName $name -ErrorAction SilentlyContinue |
      Where-Object { $_.DocumentName -eq $doc } | Select-Object -First 1
    if (-not $job) { $state = 'DELIVERED'; break }
    if (([string]$job.JobStatus) -match 'Error') { $state = 'ERROR'; break }
    Start-Sleep -Milliseconds 300
  }
  Log "$port => $state"
  Remove-Printer -Name $name -ErrorAction SilentlyContinue
  Log "queue $name removed"
}

Log 'done'
Write-Host "Log: $logPath"
Start-Sleep -Seconds 2
