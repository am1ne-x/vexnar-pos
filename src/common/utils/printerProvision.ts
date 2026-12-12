import type { PrinterDevice } from './printerSetup'

/**
 * قواعد قرار تجهيز الطابعات — نقي بلا Electron ولا ويندوز، قابل للاختبار.
 *
 * لا ننشئ طابورًا من تلقاء أنفسنا عند الإقلاع لأن إنشاء طابور في ويندوز
 * يحتاج صلاحية مدير (نافذة UAC). بدلًا من ذلك نكشف الجهاز الموصول بلا طابور
 * ونعرضه كدعوة واحدة واضحة، ثم ترفع الأداة صلاحيتها مرة واحدة عند الضغط.
 */

/** الأجهزة الموصولة التي لم يُنشأ لها طابور في ويندوز */
export function devicesNeedingSetup(devices: PrinterDevice[]): PrinterDevice[] {
  return (devices ?? []).filter((d) => d && d.deviceId && d.hasQueue !== true)
}

/** هل يمكن تجهيز هذا الجهاز تلقائيًا؟ (جهاز USB printer class موصول) */
export function canAutoProvision(device: PrinterDevice | undefined | null): boolean {
  if (!device) return false
  if (device.hasQueue) return false
  return !!device.deviceId
}

/** وصف مختصر يظهر في الواجهة */
export function describeDevice(device: PrinterDevice): string {
  const name = String(device.name || device.model || 'طابعة USB').trim()
  const vid = device.vid ? `VID ${device.vid}` : ''
  const pid = device.pid ? `PID ${device.pid}` : ''
  const ids = [vid, pid].filter(Boolean).join(' / ')
  return ids ? `${name} (${ids})` : name
}

/** وصف الخطوة التي كانت الأداة تعمل فيها — تُقرأ بعد انهيار أصلي */
export function describeProvisionStep(step?: string): string {
  switch (step) {
    case 'spooler':
      return 'فحص خدمة الطباعة'
    case 'driver':
      return 'اختيار تعريف الطباعة'
    case 'create':
      return 'إنشاء الطابور في ويندوز'
    case 'verify':
      return 'التحقق من الطابور'
    case 'start':
      return 'بدء التجهيز'
    default:
      return step || 'بدء التجهيز'
  }
}

/** رمز خروج الأداة بصيغة مقروءة: ست عشري وعشري */
export function formatAgentExit(code?: number | string | null): string {
  if (code === undefined || code === null || code === '') return ''
  const n = typeof code === 'number' ? code : Number(code)
  if (!Number.isFinite(n)) return String(code)
  const unsigned = n < 0 ? n >>> 0 : n
  return `0x${unsigned.toString(16).toUpperCase().padStart(8, '0')} (${n})`
}

/** معنى رموز الخروج المعروفة من ويندوز و.NET — تُعرض للمستخدم بدل رسالة عامة */
export function describeAgentExit(code?: number | string | null): string {
  if (code === undefined || code === null) return ''
  const n = typeof code === 'number' ? code : Number(code)
  if (!Number.isFinite(n)) return ''
  const unsigned = (n < 0 ? n >>> 0 : n) >>> 0
  switch (unsigned) {
    case 0xc0000005:
      return 'انهيار داخلي في أداة ويندوز (انتهاك وصول)'
    case 0xc0000409:
      return 'أُنهيت الأداة لحماية الذاكرة (stack buffer overrun)'
    case 0xc000013a:
      return 'أُغلقت الأداة قبل إنهاء العمل'
    case 0xe0434352:
      return 'استثناء .NET غير معالج داخل الأداة'
    case 0x4c7:
      return 'أُلغيت نافذة صلاحيات Windows'
    default:
      return ''
  }
}

/** رسالة عربية واضحة لكل سبب فشل من أداة التجهيز */
export function provisionErrorText(error?: string, detail?: string): string {
  switch (error) {
    case 'elevation_cancelled':
      return 'أُلغيت نافذة صلاحيات Windows — أعد المحاولة واضغط «نعم».'
    case 'no_port':
      return 'الطابعة موصولة لكن ويندوز لا يخصّص لها منفذًا — ثبّت تعريف الشركة ثم أعد الكشف.'
    case 'port_ambiguous':
      return 'وُجد أكثر من منفذ USB محتمل — وصّل هذه الطابعة وحدها ثم أعد المحاولة.'
    case 'device_not_found':
      return 'الجهاز غير موصول الآن — تحقق من كابل USB ثم أعد الكشف.'
    case 'no_driver':
      return 'تعريف الطباعة العام غير متوفر في ويندوز — ثبّت تعريف الشركة ثم أعد المحاولة.'
    case 'spooler_off':
      return 'خدمة الطباعة في ويندوز متوقفة — شغّلها ثم أعد المحاولة.'
    case 'add_printer_failed':
      return detail || 'تعذر إنشاء الطابعة — قد يلزم تثبيت تعريف الشركة.'
    case 'agent_missing':
      return 'أداة تجهيز الطابعات غير متوفرة في هذا البناء.'
    case 'agent_failed':
      return 'أداة التجهيز لم تُرجع نتيجة — أعد المحاولة، وإن تكرّر أرسل تقرير «تشخيص الطابعات».'
    case 'agent_crashed':
      return detail || 'انهارت أداة إنشاء الطابور قبل إنهاء العمل — أعد المحاولة، وإن تكرّر أرسل تقرير التشخيص.'
    case 'exception':
      return detail || 'انهارت أداة التجهيز قبل إنهاء العملية.'
    case 'not_elevated':
      return 'التجهيز الصامت يحتاج صلاحيات مدير.'
    default:
      return detail || 'تعذر تجهيز الطابعة.'
  }
}
