import { t } from '../i18n'

/**
 * مولد أوامر TSPL لطابعات الملصقات (Gprinter 2120TF / TSC ...)
 *
 * لماذا TSPL خام؟
 * - webContents.print (Chromium) قد يتجاهل deviceName على Windows
 *   فتخرج الملصقات على الطابعة الافتراضية (طابعة الفاتورة).
 * - الإرسال الخام إلى طابور محدد يضمن أن الملصق يذهب للطابعة الصحيحة.
 *
 * وحدة نقية (بدون Electron) لتكون قابلة للاختبار.
 * @see docs/printing.md
 */

export interface TsplBitmap {
  /** عرض السطر بالبايت = ceil(widthDots / 8) */
  widthBytes: number
  /** الارتفاع بالنقاط (dots) */
  height: number
  /** بيانات 1-bit مضغوطة، MSB أولاً، 0 = أسود (يُطبع)، 1 = أبيض (لا يُطبع) */
  data: Uint8Array
}

export interface TsplOptions {
  widthMm: number
  heightMm: number
  /** الفجوة بين الملصقات (مم) — 0 للورق المتصل */
  gapMm?: number
}

export interface BitmapSize {
  widthDots: number
  heightDots: number
  widthBytes: number
}

/** أبعاد الملصق بالنقاط حسب دقة الطابعة (203 أو 300 dpi) */
export function labelBitmapSize(widthMm: number, heightMm: number, dpi = 203): BitmapSize {
  const safeDpi = dpi === 300 ? 300 : 203
  const widthDots = Math.max(1, Math.round((widthMm * safeDpi) / 25.4))
  const heightDots = Math.max(1, Math.round((heightMm * safeDpi) / 25.4))
  return { widthDots, heightDots, widthBytes: Math.ceil(widthDots / 8) }
}

/**
 * تحويل صورة BGRA (مخرجات Electron NativeImage.toBitmap) إلى 1-bit
 * مناسب لأمر TSPL BITMAP. الخلفية الشفافة تُعتبر بيضاء.
 *
 * قطبية TSPL عكس ESC/POS: البت 0 = نقطة سوداء تُطبع، والبت 1 = أبيض لا يُطبع.
 * لذلك نبدأ ببايتات كلها 1 (ورق أبيض) ونمسح بت النقطة الداكنة فقط؛ هذا يُبقي
 * أيضًا بتات الحشو في آخر بايت بيضاء فلا يظهر شريط أسود على حافة الملصق.
 */
export function packMonochrome(
  bgra: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number,
  threshold = 170
): Uint8Array {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    throw new Error(t('أبعاد الصورة غير صالحة'))
  }
  if (bgra.length < width * height * 4) throw new Error(t('بيانات الصورة غير مكتملة'))

  const widthBytes = Math.ceil(width / 8)
  // 1 = أبيض (لا يُطبع) — القيمة الابتدائية تغطي الحشو في آخر بايت أيضًا
  const out = new Uint8Array(widthBytes * height).fill(0xff)
  for (let y = 0; y < height; y++) {
    const srcRow = y * width * 4
    const dstRow = y * widthBytes
    for (let x = 0; x < width; x++) {
      const i = srcRow + x * 4
      const b = bgra[i]
      const g = bgra[i + 1]
      const r = bgra[i + 2]
      const a = bgra[i + 3]
      const lum = a < 128 ? 255 : 0.299 * r + 0.587 * g + 0.114 * b
      // البكسل الداكن = 0 (أسود يُطبع)
      if (lum < threshold) out[dstRow + (x >> 3)] &= ~(0x80 >> (x & 7))
    }
  }
  return out
}

function mm(v: number): string {
  const n = Number(v)
  if (!Number.isFinite(n) || n <= 0) throw new Error(t('مقاس الورق غير صالح'))
  return Number.isInteger(n) ? String(n) : n.toFixed(1)
}

/**
 * بناء مهمة TSPL كاملة: رأس + (BITMAP + PRINT) لكل ملصق.
 * كل ملصق يُطبع على حدة حتى يحترم الفجوة/الحساس بين الملصقات.
 */
export function buildTsplJob(bitmaps: TsplBitmap[], opts: TsplOptions): Buffer {
  if (!Array.isArray(bitmaps) || bitmaps.length === 0) throw new Error(t('لا توجد ملصقات للطباعة'))
  const gap = Number.isFinite(Number(opts.gapMm)) ? Math.max(0, Math.min(10, Number(opts.gapMm))) : 2
  const header =
    `SIZE ${mm(opts.widthMm)} mm,${mm(opts.heightMm)} mm\r\n` +
    `GAP ${mm(gap)} mm,0 mm\r\n` +
    'DIRECTION 1\r\n' +
    'REFERENCE 0,0\r\n' +
    'CLS\r\n'

  const parts: Buffer[] = [Buffer.from(header, 'ascii')]
  for (const bm of bitmaps) {
    if (!bm || bm.height <= 0 || bm.widthBytes <= 0) throw new Error(t('بيانات ملصق غير صالحة'))
    if (bm.data.length < bm.widthBytes * bm.height) throw new Error(t('بيانات صورة الملصق غير مكتملة'))
    parts.push(Buffer.from(`BITMAP 0,0,${bm.widthBytes},${bm.height},0,`, 'ascii'))
    parts.push(Buffer.from(bm.data.subarray(0, bm.widthBytes * bm.height)))
    parts.push(Buffer.from('\r\nPRINT 1,1\r\n', 'ascii'))
  }
  return Buffer.concat(parts)
}
