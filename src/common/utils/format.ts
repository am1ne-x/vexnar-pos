/**
 * تنسيق مشترك - Shared formatting utilities
 * يستخدم في Main/Renderer/Server — يتبع لغة البرنامج الحالية
 * @see src/renderer/utils/format.ts:1
 * @see src/server/utils/printing.ts:30
 */
import { getI18nLocale } from '../i18n'
import { formatDateLocale, formatMoneyLocale, formatNumberLocale } from '../i18n/format'

export function formatDZD(value: number | string | null | undefined): string {
  return formatMoneyLocale(value, getI18nLocale())
}

export function formatMoney(value: number | string | null | undefined): string {
  return formatDZD(value)
}

export function formatNumber(value: number | string | null | undefined, decimals = 2): string {
  return formatNumberLocale(value, getI18nLocale(), decimals)
}

export function formatDate(value: string | Date | null | undefined): string {
  return formatDateLocale(value, getI18nLocale(), true)
}

export function formatDateOnly(value: string | Date | null | undefined): string {
  return formatDateLocale(value, getI18nLocale(), false)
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
