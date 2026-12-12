import { app, BrowserWindow, type NativeImage } from 'electron'
import { execFile } from 'child_process'
import { promisify } from 'util'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import type { PrintInvoiceData } from '../../server/utils/printing'
import { paperWidthCssPx, renderInvoiceHtml } from '../../common/utils/invoiceRender'
import { normalizeInvoiceTemplate } from '../../common/utils/invoiceTemplate'

/**
 * طباعة الفواتير الحرارية 80mm بأوامر ESC/POS خام (RAW)
 * @see docs/architecture.md:7
 *
 * لماذا RAW؟
 * - طابعة الفاتورة (Xprinter XP-80TS) قد تكون مثبتة بتعريف Generic / Text Only
 *   الذي لا يطبع HTML/رسوميات. الطباعة الخام تتجاوز التعريف نهائياً.
 * - تُرسم الفاتورة كصورة (576 نقطة = 80mm @ 203dpi) ثم تُحوَّل إلى أوامر
 *   GS v 0 ، لذلك تخرج العربية سليمة بلا مشاكل ترميز.
 */

const execFileAsync = promisify(execFile)

/** عرض الطباعة النقطي: 80mm ≈ 72mm قابلة للطباعة، و58mm ≈ 48mm — الصورة الأعرض من الرأس تُقطع من اليمين */
const RASTER_WIDTH_80MM = 576
const RASTER_WIDTH_58MM = 384

export function rasterWidthFor(width?: '58mm' | '80mm'): number {
  return width === '58mm' ? RASTER_WIDTH_58MM : RASTER_WIDTH_80MM
}
/** حدّ أدنى/أقصى لارتفاع الصورة المرسلة */
const MAX_RASTER_HEIGHT = 12000

/** قالب الفاتورة بدقة الطباعة الخام: نفس محرك المعاينة مكبّراً لعرض الصورة الحرارية */
export function buildReceiptRasterHtml(data: PrintInvoiceData): string {
  const rasterWidth = rasterWidthFor(data.width)
  return renderInvoiceHtml(data, {
    scale: rasterWidth / paperWidthCssPx(data.width),
    bodyWidthPx: rasterWidth,
  })
}

/** تحويل صورة الفاتورة إلى أوامر ESC/POS (صورة 1-bit + قص الورق) */
export function imageToEscPos(
  image: NativeImage,
  rasterWidth: number = RASTER_WIDTH_80MM,
  opts: { threshold?: number; cut?: boolean } = {}
): Buffer {
  const threshold = opts.threshold ?? 170
  const cut = opts.cut !== false
  const original = image.getSize()
  if (!original.width || !original.height) throw new Error('تعذر رسم الفاتورة (صورة فارغة)')

  const height = Math.min(
    MAX_RASTER_HEIGHT,
    Math.max(1, Math.round((original.height * rasterWidth) / original.width))
  )
  const scaled = original.width === rasterWidth ? image : image.resize({ width: rasterWidth, height, quality: 'best' })
  const size = scaled.getSize()
  const bmp = scaled.toBitmap() // BGRA
  const bytesPerRow = Math.ceil(size.width / 8)

  const parts: Buffer[] = []
  // ESC @ — تهيئة الطابعة
  parts.push(Buffer.from([0x1b, 0x40]))

  const bandHeight = 128
  for (let y = 0; y < size.height; y += bandHeight) {
    const h = Math.min(bandHeight, size.height - y)
    const header = Buffer.from([0x1d, 0x76, 0x30, 0x00, bytesPerRow & 0xff, (bytesPerRow >> 8) & 0xff, h & 0xff, (h >> 8) & 0xff])
    const band = Buffer.alloc(bytesPerRow * h)
    for (let row = 0; row < h; row++) {
      const srcRow = (y + row) * size.width * 4
      const dstRow = row * bytesPerRow
      for (let x = 0; x < size.width; x++) {
        const i = srcRow + x * 4
        const b = bmp[i]
        const g = bmp[i + 1]
        const r = bmp[i + 2]
        const a = bmp[i + 3]
        const lum = a < 128 ? 255 : 0.299 * r + 0.587 * g + 0.114 * b
        if (lum < threshold) band[dstRow + (x >> 3)] |= 0x80 >> (x & 7)
      }
    }
    parts.push(header, band)
  }

  // تغذية ثم قص جزئي (GS V B 0) — يعمل حتى لو لم توجد سكينة
  parts.push(Buffer.from([0x1b, 0x64, 0x04]))
  if (cut) parts.push(Buffer.from([0x1d, 0x56, 0x42, 0x00]))
  return Buffer.concat(parts)
}

/** رسم HTML في نافذة مخفية والتقاطه كصورة */
async function renderHtmlToImage(html: string, rasterWidth: number): Promise<NativeImage> {
  const win = new BrowserWindow({
    show: false,
    width: rasterWidth,
    height: 900,
    webPreferences: { offscreen: false, backgroundThrottling: false },
  })
  try {
    const loaded = new Promise<void>((resolve) => {
      let settled = false
      const done = () => {
        if (settled) return
        settled = true
        resolve()
      }
      win.webContents.once('did-finish-load', done)
      setTimeout(done, 6000)
    })
    await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`)
    await loaded

    const contentHeight = await win.webContents
      .executeJavaScript(
        'Math.max((document.body&&document.body.scrollHeight)||0,(document.documentElement&&document.documentElement.scrollHeight)||0,1)'
      )
      .catch(() => 900)
    const h = Math.min(MAX_RASTER_HEIGHT, Math.max(200, Math.ceil(Number(contentHeight) || 900)))
    win.setContentSize(rasterWidth, h)
    // إتاحة وقت لإعادة الرسم بعد تغيير الحجم
    await new Promise((r) => setTimeout(r, 120))

    const img = await win.webContents.capturePage()
    if (img.isEmpty()) throw new Error('تعذر التقاط صورة الفاتورة')
    return img
  } finally {
    if (!win.isDestroyed()) win.close()
  }
}

/** نص PowerShell لإرسال بايتات RAW إلى طابور الطباعة (بدون أي تعريف/حزمة أصلية) */
const RAW_PRINT_PS = `param([string]$PrinterName, [string]$FilePath, [string]$DocName)
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @"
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
if (-not [RawPrinterHelper]::SendFile($PrinterName, $FilePath, $DocName)) { Write-Error 'RAW_WRITE_FAILED'; exit 1 }
# تحقّق من الطابور: إن ظهرت المهمة بحالة خطأ نُبلّغ الواجهة بدل إعلان نجاح كاذب
$deadline = (Get-Date).AddSeconds(3)
while ((Get-Date) -lt $deadline) {
  $job = Get-PrintJob -PrinterName $PrinterName -ErrorAction SilentlyContinue | Where-Object { $_.DocumentName -eq $DocName } | Select-Object -First 1
  if ($null -eq $job) { Write-Output 'RAW_OK'; exit 0 }
  if (([string]$job.JobStatus) -match 'Error') { Write-Error 'PRINTER_JOB_ERROR'; exit 2 }
  Start-Sleep -Milliseconds 250
}
Write-Output 'RAW_QUEUED'
exit 0
`

/** كود C# لأداة الإرسال الخام — تُترجم مرة واحدة إلى exe وتُعاد استخدامها */
const RAW_PRINT_CS = `using System;
using System.IO;
using System.Runtime.InteropServices;

public class RawPrinterHelper
{
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    public class DOCINFOA
    {
        [MarshalAs(UnmanagedType.LPWStr)] public string pDocName;
        [MarshalAs(UnmanagedType.LPWStr)] public string pOutputFile;
        [MarshalAs(UnmanagedType.LPWStr)] public string pDataType;
    }

    [DllImport("winspool.Drv", EntryPoint = "OpenPrinterW", SetLastError = true, CharSet = CharSet.Unicode)]
    public static extern bool OpenPrinter(string src, out IntPtr hPrinter, IntPtr pd);

    [DllImport("winspool.Drv", EntryPoint = "ClosePrinter", SetLastError = true)]
    public static extern bool ClosePrinter(IntPtr hPrinter);

    [DllImport("winspool.Drv", EntryPoint = "StartDocPrinterW", SetLastError = true, CharSet = CharSet.Unicode)]
    public static extern bool StartDocPrinter(IntPtr hPrinter, int level, DOCINFOA di);

    [DllImport("winspool.Drv", EntryPoint = "EndDocPrinter", SetLastError = true)]
    public static extern bool EndDocPrinter(IntPtr hPrinter);

    [DllImport("winspool.Drv", EntryPoint = "StartPagePrinter", SetLastError = true)]
    public static extern bool StartPagePrinter(IntPtr hPrinter);

    [DllImport("winspool.Drv", EntryPoint = "EndPagePrinter", SetLastError = true)]
    public static extern bool EndPagePrinter(IntPtr hPrinter);

    [DllImport("winspool.Drv", EntryPoint = "WritePrinter", SetLastError = true)]
    public static extern bool WritePrinter(IntPtr hPrinter, byte[] pBytes, int dwCount, out int dwWritten);

    public static bool SendFile(string printer, string file, string docName)
    {
        IntPtr h;
        if (!OpenPrinter(printer, out h, IntPtr.Zero)) return false;
        try
        {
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
        }
        finally { ClosePrinter(h); }
    }
}

public static class Program
{
    public static int Main(string[] args)
    {
        if (args.Length < 2) return 3;
        string doc = args.Length > 2 ? args[2] : "COSMETIC";
        return RawPrinterHelper.SendFile(args[0], args[1], doc) ? 0 : 1;
    }
}
`

let rawExePromise: Promise<string | null> | null = null

function rawPrintDir(): string {
  try {
    return path.join(app.getPath('userData'), 'raw-print')
  } catch {
    return path.join(os.tmpdir(), 'cosmetic-print')
  }
}

/**
 * ترجمة أداة الإرسال الخام مرة واحدة (csc من .NET Framework الموجود أصلاً في Windows).
 * كان الإرسال يعيد ترجمة C# عبر PowerShell (Add-Type) في كل فاتورة → 1–3 ثوانٍ.
 */
async function compileRawPrintExe(): Promise<string | null> {
  const dir = rawPrintDir()
  fs.mkdirSync(dir, { recursive: true })
  const exe = path.join(dir, 'rawprint-v1.exe')
  if (fs.existsSync(exe)) return exe

  const src = path.join(dir, 'rawprint-v1.cs')
  fs.writeFileSync(src, RAW_PRINT_CS, 'utf8')

  const windir = process.env.WINDIR || 'C:\\Windows'
  const candidates = [
    path.join(windir, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'),
    path.join(windir, 'Microsoft.NET', 'Framework', 'v4.0.30319', 'csc.exe'),
  ]
  const csc = candidates.find((p) => fs.existsSync(p))
  if (!csc) return null

  try {
    await execFileAsync(csc, ['/nologo', '/target:exe', `/out:${exe}`, src], {
      windowsHide: true,
      timeout: 20000,
    })
    return fs.existsSync(exe) ? exe : null
  } catch {
    return null
  }
}

function getRawPrintExe(): Promise<string | null> {
  if (!rawExePromise) rawExePromise = compileRawPrintExe().catch(() => null)
  return rawExePromise
}

/** تهيئة مسبقة (اختيارية) — تُستدعى في الخلفية بعد الإقلاع حتى تكون أول طباعة سريعة */
export async function warmRawPrintHelper(): Promise<void> {
  if (process.platform !== 'win32') return
  await getRawPrintExe()
}

/** إرسال بايتات خام إلى طابور طابعة Windows */
export async function sendRawToPrinter(printerName: string, bytes: Buffer): Promise<void> {
  if (process.platform !== 'win32') throw new Error('الطباعة الخام مدعومة على Windows فقط')

  const dir = path.join(os.tmpdir(), 'cosmetic-print')
  fs.mkdirSync(dir, { recursive: true })
  const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
  const docName = `COSMETIC-${stamp}`
  const binPath = path.join(dir, `receipt-${stamp}.bin`)
  fs.writeFileSync(binPath, bytes)

  try {
    // المسار السريع: أداة exe مترجمة مسبقاً (بدون PowerShell/Add-Type)
    const exe = await getRawPrintExe()
    if (exe) {
      try {
        await execFileAsync(exe, [printerName, binPath, docName], {
          windowsHide: true,
          timeout: 15000,
        })
        return
      } catch (err) {
        const e = err as NodeJS.ErrnoException & { stderr?: string; message?: string }
        // فشل تشغيل الملف نفسه (حُذف/حُظر/تلف) → نكمل بطريقة PowerShell
        if (e.code !== 'ENOENT' && e.code !== 'ENOEXEC' && e.code !== 'EACCES') {
          const detail = (e.stderr || e.message || '').trim()
          throw new Error(`تعذر إرسال الطباعة إلى «${printerName}» — تحقق من اتصال الطابعة${detail ? ` (${detail.slice(0, 120)})` : ''}`)
        }
      }
    }

    // المسار الاحتياطي: PowerShell (أبطأ — يُستخدم فقط إن تعذّر تجهيز الأداة)
    const psPath = path.join(dir, 'raw-print.ps1')
    fs.writeFileSync(psPath, RAW_PRINT_PS, 'utf8')
    await execFileAsync(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-ExecutionPolicy',
        'Bypass',
        '-File',
        psPath,
        '-PrinterName',
        printerName,
        '-FilePath',
        binPath,
        '-DocName',
        docName,
      ],
      { windowsHide: true, timeout: 25000 }
    )
  } catch (err) {
    const e = err as { stderr?: string; message?: string }
    const detail = (e.stderr || e.message || '').trim()
    if (detail.includes('PRINTER_JOB_ERROR')) {
      throw new Error(`الطابعة «${printerName}» أرجعت خطأ في الطباعة — تحقق من تشغيلها واتصال الكابل، أو أعد تثبيت تعريفها من Windows`)
    }
    if (detail.includes('RAW_WRITE_FAILED')) {
      throw new Error(`تعذر إرسال الطباعة إلى «${printerName}» — تحقق من اتصال الطابعة`)
    }
    if (detail.includes('تعذر إرسال الطباعة')) throw err
    throw new Error(`فشلت الطباعة الخام: ${detail.slice(0, 200)}`)
  } finally {
    fs.promises.unlink(binPath).catch(() => undefined)
  }
}

/** طباعة فاتورة كاملة بأوامر ESC/POS خام على الطابعة المحددة */
export async function printReceiptRaw(data: PrintInvoiceData, printerName: string, copies = 1): Promise<void> {
  const rasterWidth = rasterWidthFor(data.width)
  const html = buildReceiptRasterHtml(data)
  const image = await renderHtmlToImage(html, rasterWidth)
  const template = normalizeInvoiceTemplate(data.template)
  const bytes = imageToEscPos(image, rasterWidth, { threshold: template.paper.threshold, cut: template.paper.cutPaper })
  const count = Math.max(1, Math.min(50, Math.floor(Number(copies) || 1)))
  for (let i = 0; i < count; i += 1) {
    await sendRawToPrinter(printerName, bytes)
  }
}

/** فتح درج النقود (ESC p) */
export async function openCashDrawer(printerName: string): Promise<void> {
  // ESC @ ثم ESC p 0 25 250
  const bytes = Buffer.from([0x1b, 0x40, 0x1b, 0x70, 0x00, 0x19, 0xfa])
  await sendRawToPrinter(printerName, bytes)
}
