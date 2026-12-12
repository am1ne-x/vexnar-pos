/**
 * تنسيق الأرقام والتواريخ والعملة حسب لغة البرنامج.
 * العربية تبقى كما كانت (ar-DZ مع اللاحقة دج)، والفرنسية تستخدم fr-FR مع DA.
 */
import { getI18nLocale, localeTag, translate, type Locale } from './index'

function toNumber(value: unknown): number {
  const n = Number(value ?? 0)
  return Number.isFinite(n) ? n : 0
}

export function formatNumberLocale(
  value: number | string | null | undefined,
  locale: Locale = getI18nLocale(),
  decimals?: number
): string {
  const n = toNumber(value)
  const options: Intl.NumberFormatOptions =
    decimals === undefined
      ? { maximumFractionDigits: 2 }
      : { minimumFractionDigits: decimals, maximumFractionDigits: decimals }
  return new Intl.NumberFormat(localeTag(locale), options).format(n)
}

export function formatQtyLocale(
  value: number | string | null | undefined,
  locale: Locale = getI18nLocale(),
  maxDecimals = 3
): string {
  const n = toNumber(value)
  return new Intl.NumberFormat(localeTag(locale), {
    minimumFractionDigits: 0,
    maximumFractionDigits: maxDecimals,
  }).format(n)
}

export function formatMoneyLocale(
  value: number | string | null | undefined,
  locale: Locale = getI18nLocale(),
  opts: { decimals?: number; currency?: string; position?: 'before' | 'after' } = {}
): string {
  const n = toNumber(value)
  const currency = opts.currency ?? translate(locale, 'دج')
  const number = new Intl.NumberFormat(localeTag(locale), {
    minimumFractionDigits: opts.decimals ?? 0,
    maximumFractionDigits: opts.decimals ?? 2,
  }).format(n)
  return opts.position === 'before' ? `${currency} ${number}` : `${number} ${currency}`
}

/** تاريخ مجرد بدون وقت (أعمدة DATE مثل expense_date / payment_date / expiry_date) */
const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/

/**
 * يحوّل قيمة التاريخ إلى Date محلي.
 *
 * `new Date('YYYY-MM-DD')` يفسَّر كمنتصف ليل UTC، فيظهر اليوم السابق في
 * المناطق غرب UTC (أو وقت مزاح في المناطق شرقه). لذلك نبني تاريخ الأعمدة
 * المجردة من الوقت بالتوقيت المحلي حتى يطابق ما يظهر على حاسوب المستخدم.
 */
export function parseLocalDate(value: string | Date): Date {
  if (value instanceof Date) return value
  const raw = String(value).trim()
  const m = DATE_ONLY.exec(raw)
  if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
  return new Date(raw)
}

export function formatDateLocale(
  value: string | Date | null | undefined,
  locale: Locale = getI18nLocale(),
  withTime = true
): string {
  if (!value) return '-'
  const isDateOnly = typeof value === 'string' && DATE_ONLY.test(value.trim())
  const d = parseLocalDate(value)
  if (Number.isNaN(d.getTime())) return String(value)
  // التواريخ المجردة تُعرض كيوم فقط بلا ساعة حتى لا تظهر 00:00/01:00
  const options: Intl.DateTimeFormatOptions = withTime && !isDateOnly
    ? { dateStyle: 'short', timeStyle: 'short' }
    : { dateStyle: 'short' }
  return new Intl.DateTimeFormat(localeTag(locale), options).format(d)
}

export function formatDateOnlyLocale(
  value: string | Date | null | undefined,
  locale: Locale = getI18nLocale()
): string {
  return formatDateLocale(value, locale, false)
}

/** الوقت فقط (ساعة:دقيقة) بتوقيت الحاسوب المحلي */
export function formatTimeLocale(
  value: string | Date | null | undefined,
  locale: Locale = getI18nLocale()
): string {
  if (!value) return ''
  const d = parseLocalDate(value)
  if (Number.isNaN(d.getTime())) return ''
  return new Intl.DateTimeFormat(localeTag(locale), { timeStyle: 'short' }).format(d)
}
