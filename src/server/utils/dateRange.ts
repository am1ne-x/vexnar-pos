/**
 * حدود الفترات الزمنية الموحّدة للتقارير والاستعلامات.
 *
 * القاعدة: تاريخ بصيغة YYYY-MM-DD يعني يوماً محلياً كاملاً (00:00:00.000 →
 * 23:59:59.999) وليس منتصف ليل UTC. كان `new Date('YYYY-MM-DD')` يفسَّر
 * كمنتصف ليل UTC، فتُفقد الساعة الأولى من اليوم المحلي في المناطق شرق UTC.
 */

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/

/** بداية اليوم المحلي لتاريخ YYYY-MM-DD، أو تحليل القيمة كما هي إن حملت وقتاً. */
export function parseStartOfDay(value?: string | Date | null): Date | undefined {
  if (value === undefined || value === null || value === '') return undefined
  if (value instanceof Date) return startOfLocalDay(value)
  const raw = String(value).trim()
  const m = DATE_ONLY.exec(raw)
  if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 0, 0, 0, 0)
  const parsed = new Date(raw)
  return Number.isNaN(parsed.getTime()) ? undefined : parsed
}

/** نهاية اليوم المحلي لتاريخ YYYY-MM-DD، أو تحليل القيمة كما هي إن حملت وقتاً. */
export function parseEndOfDay(value?: string | Date | null): Date | undefined {
  if (value === undefined || value === null || value === '') return undefined
  if (value instanceof Date) return endOfLocalDay(value)
  const raw = String(value).trim()
  const m = DATE_ONLY.exec(raw)
  if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 23, 59, 59, 999)
  const parsed = new Date(raw)
  return Number.isNaN(parsed.getTime()) ? undefined : parsed
}

export function startOfLocalDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0, 0)
}

export function endOfLocalDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59, 999)
}

/**
 * تاريخ YYYY-MM-DD بالتوقيت المحلي — للأعمدة من نوع DATE
 * (expense_date / payment_date / expiry_date) حيث لا معنى للوقت.
 */
export function localDateOnly(value: Date): string {
  const y = value.getFullYear()
  const m = String(value.getMonth() + 1).padStart(2, '0')
  const d = String(value.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}
