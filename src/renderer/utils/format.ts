/**
 * تنسيق الواجهة — يتبع لغة البرنامج الحالية وإعدادات العملة من قسم الإعدادات
 */
import { getI18nLocale, t } from '../../common/i18n'
import { formatDateLocale, formatMoneyLocale, formatTimeLocale } from '../../common/i18n/format'
import { useSettingsStore, readSetting } from '../stores/settingsStore'

export function formatDZD(value: number | string | null | undefined): string {
  const n = value === null || value === undefined || value === '' ? 0 : Number(value)
  const locale = getI18nLocale()
  const settings = useSettingsStore.getState().settings
  const rawCurrency = readSetting<string>(settings, 'currency', 'دج')
  // القيمة الافتراضية تتبع اللغة (دج/DA)؛ أي رمز مخصص يظهر كما كتبه المستخدم.
  const currency = rawCurrency === 'دج' ? t('دج') : rawCurrency
  const decimals = readSetting<number>(settings, 'currency_decimals', 0)
  const position = readSetting<'before' | 'after'>(settings, 'currency_position', 'after')
  if (Number.isNaN(n)) {
    return position === 'before' ? `${currency} 0` : `0 ${currency}`
  }
  return formatMoneyLocale(n, locale, { currency, decimals, position })
}

export function formatMoney(value: number | string | null | undefined): string {
  return formatDZD(value)
}

export function formatDate(value: string | Date | null | undefined): string {
  return formatDateLocale(value, getI18nLocale(), true)
}

export function formatDateOnly(value: string | Date | null | undefined): string {
  return formatDateLocale(value, getI18nLocale(), false)
}

export function formatTime(value: string | Date | null | undefined): string {
  return formatTimeLocale(value, getI18nLocale())
}

export function isExpired(expiry?: string | null): boolean {
  if (!expiry) return false
  return new Date(expiry) <= new Date()
}

export function isNearExpiry(expiry?: string | null, days = 7): boolean {
  if (!expiry) return false
  const exp = new Date(expiry).getTime()
  const now = Date.now()
  const diff = exp - now
  return diff > 0 && diff <= days * 24 * 60 * 60 * 1000
}
