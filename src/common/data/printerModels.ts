/**
 * قاعدة معروفة (وصغيرة) لموديلات الطابعات حسب معرّف USB.
 *
 * الهدف: عندما يوصّل الزبون طابعة نعرف عائلتها وبروتوكولها قبل أي تجربة،
 * فنضبط الدور والوضع تلقائيًا بدل سؤاله.
 *
 * القاعدة تُبنى تدريجيًا: لا نضيف معرّفًا إلا بعد التحقق من الجهاز فعليًا،
 * وكل جهاز غير معروف يرجع إلى التصنيف بالاسم والمقاسات في printerSetup.ts.
 */

export type PrinterProtocol = 'escpos' | 'tspl' | 'zpl' | 'unknown'
export type PrinterFamilyHint = 'receipt' | 'label' | 'unknown'

export interface PrinterModel {
  /** VID بصيغة hex رباعية أحرف كبيرة، مثل 04B8 */
  vid: string
  /** PID اختياري — إن غاب ينطبق على كل أجهزة الشركة */
  pid?: string
  /** اسم تجاري مختصر يظهر للمستخدم */
  name: string
  family: PrinterFamilyHint
  protocol: PrinterProtocol
  width?: '58mm' | '80mm'
}

/** معرّفات مؤكدة من الشركات المصنّعة (لا تُضاف تخمينًا) */
export const PRINTER_MODELS: PrinterModel[] = [
  { vid: '04B8', name: 'Epson', family: 'receipt', protocol: 'escpos' },
  { vid: '0519', name: 'Star Micronics', family: 'receipt', protocol: 'escpos' },
  { vid: '1504', name: 'Bixolon', family: 'receipt', protocol: 'escpos' },
  { vid: '0A5F', name: 'Zebra', family: 'label', protocol: 'zpl' },
  { vid: '0C2E', name: 'Honeywell', family: 'label', protocol: 'zpl' },
  { vid: '0922', name: 'DYMO', family: 'label', protocol: 'unknown' },
  { vid: '04F9', name: 'Brother', family: 'label', protocol: 'unknown' },
]

function normalizeHex(value?: string | null): string {
  return String(value ?? '').trim().toUpperCase().replace(/^0X/, '')
}

/** يبحث عن الموديل بمعرّف الجهاز؛ يعيد null إن لم يكن معروفًا */
export function lookupPrinterModel(vid?: string | null, pid?: string | null): PrinterModel | null {
  const v = normalizeHex(vid)
  if (!v) return null
  const p = normalizeHex(pid)
  const exact = PRINTER_MODELS.find((m) => m.vid === v && m.pid && m.pid === p)
  if (exact) return exact
  return PRINTER_MODELS.find((m) => m.vid === v && !m.pid) ?? null
}

/** هل البروتوكول يطبع الملصقات؟ */
export function isLabelProtocol(protocol: PrinterProtocol): boolean {
  return protocol === 'tspl' || protocol === 'zpl'
}

/** الوضع الافتراضي للدور حسب البروتوكول */
export function defaultModesFor(protocol: PrinterProtocol): { invoiceMode: 'escpos' | 'html'; labelMode: 'tspl' | 'html' } {
  return {
    invoiceMode: protocol === 'escpos' || protocol === 'unknown' ? 'escpos' : 'html',
    labelMode: isLabelProtocol(protocol) ? 'tspl' : 'html',
  }
}
