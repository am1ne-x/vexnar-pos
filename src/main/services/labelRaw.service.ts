import { BrowserWindow, type NativeImage } from 'electron'
import { buildTsplJob, labelBitmapSize, packMonochrome, type TsplBitmap } from '../../common/utils/tspl'
import { sendRawToPrinter } from './escapos.service'

/**
 * طباعة ملصقات الباركود RAW/TSPL على طابور Windows محدد.
 *
 * - يُرسم كل ملصق في نافذة مخفية بدقة الطابعة (203/300 dpi).
 * - يُحوَّل إلى صورة 1-bit ثم يُرسل كأوامر TSPL مباشرة إلى الطابور.
 * - لا نستخدم webContents.print إطلاقاً هنا: فهو قد يتجاهل deviceName
 *   على Windows فتخرج الملصقات على طابعة الفاتورة.
 *
 * @see docs/printing.md
 */

const BASE_DPI = 96

export interface LabelJobItem {
  /** مستند HTML لملصق واحد (ليس عدة ملصقات) */
  html: string
  copies: number
}

export interface LabelRawOptions {
  widthMm: number
  heightMm: number
  dpi?: number
  gapMm?: number
  /** سقف أمان لعدد الملصقات في المهمة الواحدة */
  maxLabels?: number
}

export interface LabelRawResult {
  labels: number
  dpi: number
  widthDots: number
  heightDots: number
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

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

/** رسم ملصق واحد بالأبعاد الفعلية بالنقاط */
async function renderLabel(win: BrowserWindow, html: string, widthDots: number, heightDots: number, dpi: number): Promise<NativeImage> {
  const loaded = waitForLoad(win)
  await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`)
  await loaded

  // 96dpi هي مرجع CSS؛ التكبير يجعل 1mm = dpi/25.4 نقطة فعلية
  win.webContents.setZoomFactor(dpi / BASE_DPI)
  win.setContentSize(widthDots, heightDots)
  await delay(120)

  const img = await win.webContents.capturePage({ x: 0, y: 0, width: widthDots, height: heightDots })
  if (img.isEmpty()) throw new Error('تعذر رسم الملصق (صورة فارغة)')
  const size = img.getSize()
  if (size.width === widthDots && size.height === heightDots) return img
  return img.resize({ width: widthDots, height: heightDots, quality: 'best' })
}

function toBitmap(img: NativeImage, widthDots: number, heightDots: number): TsplBitmap {
  const size = img.getSize()
  if (size.width !== widthDots || size.height !== heightDots) {
    img = img.resize({ width: widthDots, height: heightDots, quality: 'best' })
  }
  return {
    widthBytes: Math.ceil(widthDots / 8),
    height: heightDots,
    data: packMonochrome(img.toBitmap(), widthDots, heightDots),
  }
}

/** طباعة قائمة ملصقات (كل عنصر قد يتكرر بعدد نسخ) على طابور الملصقات */
export async function printLabelsTspl(printerName: string, items: LabelJobItem[], opts: LabelRawOptions): Promise<LabelRawResult> {
  const name = String(printerName || '').trim()
  if (!name) throw new Error('لم تُحدَّد طابعة الملصقات — اخترها من الإعدادات ← الطابعات')

  const widthMm = Number(opts.widthMm)
  const heightMm = Number(opts.heightMm)
  if (!Number.isFinite(widthMm) || widthMm < 15 || widthMm > 210) throw new Error('عرض الملصق يجب أن يكون بين 15 و 210 مم')
  if (!Number.isFinite(heightMm) || heightMm < 10 || heightMm > 297) throw new Error('ارتفاع الملصق يجب أن يكون بين 10 و 297 مم')

  const dpi = opts.dpi === 300 ? 300 : 203
  const maxLabels = Math.max(1, Math.min(1000, Math.floor(opts.maxLabels ?? 300)))
  const { widthDots, heightDots } = labelBitmapSize(widthMm, heightMm, dpi)

  const list = (Array.isArray(items) ? items : []).filter(
    (it) => it && typeof it.html === 'string' && it.html.length >= 50 && it.html.length <= 2_000_000
  )
  if (list.length === 0) throw new Error('مستند الطباعة غير صالح')

  const total = list.reduce((sum, it) => sum + Math.max(1, Math.min(1000, Math.floor(Number(it.copies) || 1))), 0)
  if (total > maxLabels) throw new Error(`عدد الملصقات كبير (${total}) — اطبعها على دفعات لا تتجاوز ${maxLabels} ملصقاً`)

  const win = new BrowserWindow({
    show: false,
    width: widthDots,
    height: heightDots,
    useContentSize: true,
    webPreferences: { backgroundThrottling: false, offscreen: false },
  })

  const bitmaps: TsplBitmap[] = []
  try {
    for (const item of list) {
      const copies = Math.max(1, Math.min(1000, Math.floor(Number(item.copies) || 1)))
      const img = await renderLabel(win, item.html, widthDots, heightDots, dpi)
      const bm = toBitmap(img, widthDots, heightDots)
      for (let i = 0; i < copies; i++) bitmaps.push(bm)
    }
  } finally {
    if (!win.isDestroyed()) win.close()
  }

  const job = buildTsplJob(bitmaps, { widthMm, heightMm, gapMm: opts.gapMm })
  await sendRawToPrinter(name, job)
  return { labels: bitmaps.length, dpi, widthDots, heightDots }
}
