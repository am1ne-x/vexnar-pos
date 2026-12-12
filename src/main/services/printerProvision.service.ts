import { provisionPrinterDevice, type ProvisionResult } from './printerAgent.service'
import { invalidatePrinterSnapshot } from './printer.service'

/**
 * تجهيز الطابعات — يغلّف أداة الويندوز ويبطل كاش الكشف بعد النجاح.
 * القرارات النقية في src/common/utils/printerProvision.ts (قابلة للاختبار).
 */

export interface ProvisionOutcome extends ProvisionResult {
  /** طابور أصبح متاحًا بعد التجهيز */
  queueName?: string
}

/**
 * يجهّز طابورًا لجهاز غير مجهّز ثم يبطل كاش الكشف
 * حتى ترى الواجهة الطابور الجديد فورًا.
 */
export async function provisionDevice(deviceId: string): Promise<ProvisionOutcome> {
  const id = String(deviceId ?? '').trim()
  if (!id) return { ok: false, error: 'missing_device', message: 'لم يُحدَّد الجهاز' }
  const result = await provisionPrinterDevice(id)
  invalidatePrinterSnapshot()
  return result
}
