import { BrowserWindow } from 'electron'
import { execFile } from 'child_process'
import { promisify } from 'util'
import { generateInvoiceHtml, type PrintInvoiceData } from '../../server/utils/printing'
import type { PrinterDetail, PrinterDevice } from '../../common/utils/printerSetup'
import { mergePrinterLists } from '../../common/utils/printerSetup'
import { lookupPrinterModel } from '../../common/data/printerModels'
import { invalidatePrinterAgentCache, listPrintersViaAgent } from './printerAgent.service'

/**
 * خدمة الطباعة الحرارية
 * @see docs/architecture.md:7
 * تطبع HTML عبر BrowserWindow:
 * - silent=false → نافذة اختيار الطابعة في Windows (الورق يختاره المستخدم)
 * - silent=true  → طباعة صامتة على printerName مع مقاس ورق محدّد (pageSize)
 */

const execFileAsync = promisify(execFile)

export interface PrintResult {
  printed: boolean
  printerUsed?: string
  /** ألغى المستخدم نافذة الطباعة */
  cancelled?: boolean
}

export interface PrintOptions {
  silent?: boolean
  printerName?: string
  /** عرض الورق الفعلي بالمليمتر (58/80 للفاتورة، مقاس الملصق للملصقات) */
  pageWidthMm?: number
  /** ارتفاع الورق بالمليمتر — إن غاب يُقاس من محتوى الصفحة */
  pageHeightMm?: number
  copies?: number
}

const MM_TO_MICRONS = 1000
const PX_TO_MM = 25.4 / 96

/** انتظار اكتمال تحميل المستند (مع سقف زمني حتى لا تعلق الطباعة) */
async function waitForLoad(win: BrowserWindow): Promise<void> {
  await new Promise<void>((resolve) => {
    let settled = false
    const done = () => {
      if (settled) return
      settled = true
      resolve()
    }
    win.webContents.once('did-finish-load', done)
    setTimeout(done, 6000)
  })
}

/**
 * مقاس الورق المرسل للطابعة (ميكرون).
 * الارتفاع يُقاس من محتوى الصفحة عند الطباعة الصامتة حتى لا تخرج ورقة طويلة فارغة.
 */
async function resolvePageSize(
  win: BrowserWindow,
  opts: PrintOptions
): Promise<{ width: number; height: number } | undefined> {
  const widthMm = Number(opts.pageWidthMm)
  if (!Number.isFinite(widthMm) || widthMm <= 0) return undefined

  let heightMm = Number(opts.pageHeightMm)
  if (!Number.isFinite(heightMm) || heightMm <= 0) {
    const px = await win.webContents
      .executeJavaScript(
        'Math.max((document.body&&document.body.scrollHeight)||0,(document.documentElement&&document.documentElement.scrollHeight)||0,1)'
      )
      .catch(() => 0)
    heightMm = Math.min(500, Math.max(20, Number(px) * PX_TO_MM + 2))
  }

  return {
    width: Math.round(widthMm * MM_TO_MICRONS),
    height: Math.round(heightMm * MM_TO_MICRONS),
  }
}

async function printHtmlDocument(html: string, opts: PrintOptions = {}): Promise<PrintResult> {
  if (typeof html !== 'string' || html.length < 50 || html.length > 2_000_000) {
    throw new Error('مستند الطباعة غير صالح')
  }

  const win = new BrowserWindow({ show: false, webPreferences: { offscreen: false } })
  try {
    const loaded = waitForLoad(win)
    await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`)
    await loaded

    const printers = await win.webContents.getPrintersAsync().catch(() => [])
    if (printers.length === 0) {
      throw new Error('لا توجد طابعات مثبتة في Windows — ثبّت الطابعة أولاً')
    }

    let deviceName: string | undefined
    const wanted = (opts.printerName || '').trim()
    if (wanted) {
      const found = printers.find((p) => p.name === wanted)
      if (!found) throw new Error(`الطابعة غير موجودة: ${wanted} — تحقق من اتصالها (USB)`)
      deviceName = found.name
    }

    const silent = opts.silent === true
    // مع حوار النظام نترك اختيار الورق للطابعة/المستخدم، ومع الصامت نفرض المقاس
    const pageSize = silent ? await resolvePageSize(win, opts) : undefined

    const result = await new Promise<{ success: boolean; reason?: string }>((resolve) => {
      win.webContents.print(
        {
          silent,
          printBackground: true,
          deviceName,
          margins: { marginType: 'none' },
          ...(pageSize ? { pageSize } : {}),
          ...(opts.copies && opts.copies > 1 ? { copies: Math.min(50, Math.floor(opts.copies)) } : {}),
        },
        (success, failureReason) => resolve({ success, reason: failureReason })
      )
    })

    if (result.success) return { printed: true, printerUsed: deviceName }
    if (/cancel|annul/i.test(result.reason || '')) {
      return { printed: false, cancelled: true, printerUsed: deviceName }
    }
    throw new Error(result.reason || 'رفضت الطابعة مهمة الطباعة')
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    // رسائلنا العربية تُمرَّر كما هي
    if (/^(لا توجد طابعات|الطابعة غير موجودة|مستند الطباعة غير صالح)/.test(msg)) throw err
    throw new Error(`فشلت الطباعة: ${msg}`)
  } finally {
    if (!win.isDestroyed()) win.close()
  }
}

/** طباعة فاتورة (58/80mm) — silent=false يُظهر نافذة اختيار الطابعة */
export async function printInvoice(data: PrintInvoiceData, opts: PrintOptions = {}): Promise<PrintResult> {
  const width = data.width === '58mm' ? 58 : 80
  const html = generateInvoiceHtml({ ...data, width: data.width || '80mm' })
  return printHtmlDocument(html, { pageWidthMm: width, ...opts })
}

let printersCache: { at: number; list: Array<{ name: string; isDefault: boolean; driverName?: string }> } | null = null
const PRINTERS_TTL_MS = 60_000

/**
 * قائمة طابعات Windows من Chromium — مع كاش.
 * إنشاء BrowserWindow لكل استدعاء كان يضيف 100–300ms لكل طباعة/فحص.
 * force=true يتجاوز الكاش فوراً (زر التحديث / كشف طابعة رُبطت حديثاً).
 */
async function readSystemPrinters(
  force = false
): Promise<Array<{ name: string; isDefault: boolean; driverName?: string }>> {
  if (!force && printersCache && Date.now() - printersCache.at < PRINTERS_TTL_MS) {
    return printersCache.list
  }
  if (force) printersCache = null
  const win = new BrowserWindow({ show: false })
  try {
    const printers = await win.webContents.getPrintersAsync()
    const list = printers.map((p) => {
      // الاسم الوصفي يعطينا اسم التعريف على ويندوز (مثل «Xprinter XP-80C»)
      const info = p as unknown as { description?: string; options?: Record<string, string> }
      const driverName = info.options?.['printer-make-and-model'] || info.description || undefined
      return { name: p.name, isDefault: p.isDefault, driverName }
    })
    printersCache = { at: Date.now(), list }
    return list
  } finally {
    if (!win.isDestroyed()) win.close()
  }
}

export async function getPrinters(force = false): Promise<Array<{ name: string; isDefault: boolean }>> {
  const list = await readSystemPrinters(force)
  return list.map((p) => ({ name: p.name, isDefault: p.isDefault }))
}

// ---------------------- كشف تفصيلي لنوع الطابعة ----------------------

interface WindowsPrinterInfo {
  driverName?: string
  portName?: string
  paperNames?: string[]
  offline?: boolean
}

/** صورة الجهاز: طوابير ويندوز + أجهزة USB من فئة الطابعات (بعضها بلا طابور) */
export interface PrinterSnapshot {
  printers: PrinterDetail[]
  devices: PrinterDevice[]
  /** هل أداة التجهيز متوفرة في هذا البناء؟ */
  agentAvailable: boolean
}

let snapshotCache: { at: number; data: PrinterSnapshot } | null = null
const SNAPSHOT_TTL_MS = 20_000

function asPaperNames(value: unknown): string[] {
  if (Array.isArray(value)) return value.filter((v): v is string => typeof v === 'string')
  if (typeof value === 'string' && value.trim()) return [value]
  return []
}

/** تفاصيل إضافية من ويندوز — مسار احتياطي إن غابت أداة التجهيز */
async function readWindowsPrinterInfo(): Promise<Map<string, WindowsPrinterInfo>> {
  const map = new Map<string, WindowsPrinterInfo>()
  try {
    const script =
      '[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; ' +
      'Get-CimInstance Win32_Printer | Select-Object Name,DriverName,PortName,Default,WorkOffline,PrinterPaperNames | ' +
      'ConvertTo-Json -Compress -Depth 3'
    const { stdout } = await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
      windowsHide: true,
      timeout: 15_000,
      maxBuffer: 4 * 1024 * 1024,
    })
    const raw = String(stdout || '').trim()
    if (!raw) return map
    const parsed = JSON.parse(raw) as unknown
    const rows = Array.isArray(parsed) ? parsed : [parsed]
    for (const row of rows) {
      if (!row || typeof row !== 'object') continue
      const r = row as Record<string, unknown>
      const name = typeof r.Name === 'string' ? r.Name.trim() : ''
      if (!name) continue
      map.set(name.toLowerCase(), {
        driverName: typeof r.DriverName === 'string' ? r.DriverName : undefined,
        portName: typeof r.PortName === 'string' ? r.PortName : undefined,
        paperNames: asPaperNames(r.PrinterPaperNames),
        offline: r.WorkOffline === true,
      })
    }
  } catch {
    /* بلا تفاصيل إضافية — يبقى الاسم والافتراضية من Chromium */
  }
  return map
}

function enrichDevice(device: PrinterDevice): PrinterDevice {
  const model = lookupPrinterModel(device.vid, device.pid)
  return {
    ...device,
    ...(model ? { model: model.name, protocol: model.protocol } : { protocol: 'unknown' as const }),
  }
}

/** يربط طابورًا بجهازه الثابت عبر المنفذ أو اسم الطابور */
function findDeviceForPrinter(
  printer: { name: string; portName?: string },
  devices: PrinterDevice[]
): PrinterDevice | undefined {
  const port = String(printer.portName ?? '').trim().toLowerCase()
  if (port) {
    const byPort = devices.find((d) => String(d.portName ?? '').trim().toLowerCase() === port)
    if (byPort) return byPort
  }
  return devices.find((d) => String(d.queueName ?? '').trim().toLowerCase() === printer.name.trim().toLowerCase())
}

function printerFromAgent(
  printer: { name: string; driverName?: string; portName?: string; isDefault?: boolean; offline?: boolean; paperNames?: string[] },
  devices: PrinterDevice[]
): PrinterDetail {
  const device = findDeviceForPrinter(printer, devices)
  const model = device?.model ? null : lookupPrinterModel(device?.vid, device?.pid)
  const protocol = device?.protocol ?? model?.protocol ?? 'unknown'
  const modelName = device?.model ?? model?.name
  return {
    name: printer.name,
    isDefault: printer.isDefault === true,
    driverName: printer.driverName,
    portName: printer.portName,
    paperNames: asPaperNames(printer.paperNames),
    offline: printer.offline === true,
    ...(device ? { deviceId: device.deviceId, vid: device.vid, pid: device.pid, serial: device.serial } : {}),
    ...(modelName ? { model: modelName } : {}),
    protocol,
  }
}

/**
 * كشف موحّد للطابعات والأجهزة.
 * المسار السريع: أداة التجهيز (JSON مباشر بلا PowerShell).
 * المسار الاحتياطي: Chromium + PowerShell إن غابت الأداة.
 */
export async function getPrinterSnapshot(force = false): Promise<PrinterSnapshot> {
  if (!force && snapshotCache && Date.now() - snapshotCache.at < SNAPSHOT_TTL_MS) {
    return snapshotCache.data
  }

  const agent = await listPrintersViaAgent(force)
  if (agent) {
    const devices = agent.devices.map(enrichDevice)
    const printers = agent.printers.map((p) => printerFromAgent(p, devices))
    // دمج مع ما يراه ويندوز مباشرة: الأداة قد تُرجع قائمة ناقصة (تعريف/استعلام متعطل)
    // فلا يجوز أن تختفي طابعة مثبتة ويثبت ويندوز أنه يطبع عليها.
    const system = await readSystemPrinters(force).catch(() => [])
    const merged = mergePrinterLists(
      printers,
      system.map((p) => ({
        name: p.name,
        isDefault: p.isDefault,
        ...(p.driverName ? { driverName: p.driverName } : {}),
        protocol: 'unknown' as const,
      }))
    )
    const data: PrinterSnapshot = {
      printers: merged,
      devices,
      agentAvailable: true,
    }
    snapshotCache = { at: Date.now(), data }
    return data
  }

  const base = await readSystemPrinters(force)
  const winInfo = await readWindowsPrinterInfo()
  const data: PrinterSnapshot = {
    printers: base.map((p) => {
      const extra = winInfo.get(p.name.trim().toLowerCase())
      return {
        name: p.name,
        isDefault: p.isDefault,
        driverName: extra?.driverName || p.driverName,
        portName: extra?.portName,
        paperNames: extra?.paperNames,
        offline: extra?.offline,
        protocol: 'unknown' as const,
      }
    }),
    devices: [],
    agentAvailable: false,
  }
  snapshotCache = { at: Date.now(), data }
  return data
}

export function invalidatePrinterSnapshot(): void {
  snapshotCache = null
  printersCache = null
  invalidatePrinterAgentCache()
}

/** طابعات الجهاز مع نوعها المحتمل (تفاصيل الورق والتعريف) */
export async function getPrinterDetails(force = false): Promise<PrinterDetail[]> {
  return (await getPrinterSnapshot(force)).printers
}

/** أجهزة USB من فئة الطابعات — منها ما لم يُنشأ له طابور بعد */
export async function getPrinterDevices(force = false): Promise<PrinterDevice[]> {
  return (await getPrinterSnapshot(force)).devices
}

/**
 * طباعة مستند HTML جاهز (ملصقات باركود) على طابعة Windows فعلية
 * @param html مستند كامل يتضمن @page بالأبعاد — النسخ مكررة داخله مسبقاً
 * @param opts.pageWidthMm/pageHeightMm مقاس الملصق الفعلي (يُفرض عند الطباعة الصامتة)
 */
export async function printLabelHtml(html: string, opts: PrintOptions = {}): Promise<PrintResult> {
  return printHtmlDocument(html, opts)
}
