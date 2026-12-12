import { t } from '../i18n'

/**
 * أدوات الباركود الداخلي — EAN-13 مخصص للاستخدام داخل المتجر (بادئة 2)
 * @see docs/database-design.md
 * البادئات 200-299 محجوزة للاستخدام الداخلي (in-store) ولا تتعارض مع باركود المصنع
 */

/** حساب رقم التحقق EAN-13 لأول 12 رقماً */
export function ean13CheckDigit(first12: string): number {
  if (!/^\d{12}$/.test(first12)) throw new Error(t('EAN-13 يتطلب 12 رقماً لحساب رقم التحقق'))
  let sum = 0
  for (let i = 0; i < 12; i++) {
    const d = Number(first12[i])
    sum += i % 2 === 0 ? d : d * 3
  }
  return (10 - (sum % 10)) % 10
}

/** التحقق من باركود EAN-13 كامل (13 رقماً) */
export function isValidEAN13(code: string): boolean {
  if (!/^\d{13}$/.test(code)) return false
  return ean13CheckDigit(code.slice(0, 12)) === Number(code[12])
}

const ARABIC_INDIC_DIGITS = '٠١٢٣٤٥٦٧٨٩'
const EXTENDED_ARABIC_DIGITS = '۰۱۲۳۴۵۶۷۸۹'

/** تحويل الأرقام العربية/الفارسية إلى أرقام إنجليزية قبل أي معالجة */
export function asciiDigits(value: unknown): string {
  return String(value ?? '')
    .replace(/[٠-٩]/g, (d) => String(ARABIC_INDIC_DIGITS.indexOf(d)))
    .replace(/[۰-۹]/g, (d) => String(EXTENDED_ARABIC_DIGITS.indexOf(d)))
}

/**
 * ترميز رقم الفاتورة إلى EAN-13 قابل للمسح والعكس.
 * فواتير البيع بالصيغة INV-YYYY-NNNNN:
 *   البادئة 20 (نطاق الاستخدام الداخلي) + آخر رقمين من السنة + رقم الفاتورة بـ 8 خانات.
 * أي رقم آخر: البادئة 2 + آخر 11 رقماً (مع إضافة أصفار) — يبقى EAN-13 صالحاً.
 */
export function invoiceEan13(invoiceNumber: string): string {
  const raw = asciiDigits(invoiceNumber)
  const m = raw.match(/INV[\s_-]*(\d{4})[\s_-]*(\d+)/i)
  let first12: string
  if (m) {
    const year2 = m[1].slice(-2)
    const seq = m[2].replace(/\D/g, '').slice(-8).padStart(8, '0')
    first12 = `20${year2}${seq}`
  } else {
    const digits = raw.replace(/\D/g, '').slice(-11).padStart(11, '0')
    first12 = `2${digits}`
  }
  return first12 + String(ean13CheckDigit(first12))
}

/**
 * استرجاع رقم فاتورة البيع من باركود EAN-13 المولَّد بـ invoiceEan13.
 * يعيد null إذا كان الباركود غير صالح أو لا يتبع صيغة فواتير البيع.
 */
export function invoiceNumberFromEan13(code: string): string | null {
  const clean = asciiDigits(code).trim()
  if (!isValidEAN13(clean)) return null
  const m = clean.slice(0, 12).match(/^20(\d{2})(\d{8})$/)
  if (!m) return null
  const year = 2000 + Number(m[1])
  const seq = Number(m[2])
  if (!Number.isFinite(seq) || seq <= 0) return null
  return `INV-${year}-${String(seq).padStart(5, '0')}`
}

const EAN_L = ['0001101', '0011001', '0010011', '0111101', '0100011', '0110001', '0101111', '0111011', '0110111', '0001011']
const EAN_G = ['0100111', '0110011', '0011011', '0100001', '0011101', '0111001', '0000101', '0010001', '0001001', '0010111']
const EAN_R = ['1110010', '1100110', '1101100', '1000010', '1011100', '1001110', '1010000', '1000100', '1001000', '1110100']
const EAN_PARITY = ['LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG', 'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL']

/** وحدات الباركود (95 وحدة: بداية + 6 يسار + فاصل + 6 يمين + نهاية) */
function ean13Bits(code: string): string {
  const d = code.split('').map(Number)
  const parity = EAN_PARITY[d[0]]
  let bits = '101'
  for (let i = 1; i <= 6; i++) bits += (parity[i - 1] === 'L' ? EAN_L : EAN_G)[d[i]]
  bits += '01010'
  for (let i = 7; i <= 12; i++) bits += EAN_R[d[i]]
  bits += '101'
  return bits
}

/**
 * رسم باركود EAN-13 كـ SVG خالص (بدون DOM) — يعمل في المعاينة وElectron Main والاختبارات.
 * يحتوي هامشاً أبيض (Quiet Zone) ويُعرض بأسود/أبيض دائماً لضمان المسح.
 */
export function ean13Svg(code: string): string {
  const value = asciiDigits(code).trim()
  if (!isValidEAN13(value)) throw new Error(t('EAN-13 غير صالح'))
  const bits = ean13Bits(value)
  const quiet = 9
  const totalWidth = bits.length + quiet * 2
  const rects: string[] = []
  let x = quiet
  for (let i = 0; i < bits.length; ) {
    if (bits[i] === '1') {
      let end = i
      while (end < bits.length && bits[end] === '1') end++
      rects.push(`<rect x="${x}" y="0" width="${end - i}" height="100"/>`)
      x += end - i
      i = end
    } else {
      x++
      i++
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${totalWidth} 100" preserveAspectRatio="none" shape-rendering="crispEdges" role="img" aria-label="EAN-13 ${value}" data-ean13="${value}"><rect x="0" y="0" width="${totalWidth}" height="100" fill="#ffffff"/><g fill="#000000">${rects.join('')}</g></svg>`
}

/**
 * توليد باركود داخلي فريد الشكل: '2' + 11 رقم عشوائي + رقم تحقق
 * ملاحظة: التفرد النهائي مضمون بقيد UNIQUE في قاعدة البيانات + فحص مسبق عند الحفظ
 */
export function generateInternalBarcode(randomFn: () => number = Math.random): string {
  let body = '2'
  for (let i = 0; i < 11; i++) {
    body += Math.floor(randomFn() * 10).toString()
  }
  return body + ean13CheckDigit(body).toString()
}
