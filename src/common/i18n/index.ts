/**
 * نظام الترجمة المركزي — العربية (المصدر) والفرنسية
 *
 * المبدأ: النص العربي المستخدم في الواجهة هو مفتاح الترجمة نفسه.
 * - عند اختيار العربية يُعرض النص كما هو (بدون أي تغيير في السلوك الحالي).
 * - عند اختيار الفرنسية يُبحث عن الترجمة في القاموس، وإن لم توجد يعود النص العربي.
 * هذا يجعل الترجمة تدريجية وآمنة: أي نص لم يُترجم بعد لا يظهر فارغاً.
 */

export type Locale = 'ar' | 'fr'

export const SUPPORTED_LOCALES: Array<{ value: Locale; label: string; nativeLabel: string }> = [
  { value: 'ar', label: 'العربية', nativeLabel: 'العربية' },
  { value: 'fr', label: 'Français', nativeLabel: 'Français' },
]

export const DEFAULT_LOCALE: Locale = 'ar'

export function isLocale(value: unknown): value is Locale {
  return value === 'ar' || value === 'fr'
}

export function normalizeLocale(value: unknown): Locale {
  return isLocale(value) ? value : DEFAULT_LOCALE
}

export function localeDirection(locale: Locale): 'rtl' | 'ltr' {
  return locale === 'ar' ? 'rtl' : 'ltr'
}

export function localeTag(locale: Locale): string {
  return locale === 'ar' ? 'ar-DZ' : 'fr-FR'
}

export type TranslationParams = Record<string, string | number | null | undefined>
export type TranslationMap = Record<string, string>

import { frCommon } from './fr/common'
import { frShell } from './fr/shell'
import { frHome } from './fr/home'
import { frPos } from './fr/pos'
import { frProducts } from './fr/products'
import { frInventory } from './fr/inventory'
import { frReports } from './fr/reports'
import { frInvoice } from './fr/invoice'
import { frSettings } from './fr/settings'
import { frServer } from './fr/server'
import { frMain } from './fr/main'

/**
 * ترتيب الدمج مهم: القاموس العام أولاً ثم القواميس المتخصصة.
 * عند تكرار نفس النص العربي في أكثر من قسم، يفوز التخصص الأدق.
 */
const FR: TranslationMap = {
  ...frCommon,
  ...frServer,
  ...frMain,
  ...frShell,
  ...frHome,
  ...frPos,
  ...frProducts,
  ...frInventory,
  ...frReports,
  ...frInvoice,
  ...frSettings,
}

let currentLocale: Locale = DEFAULT_LOCALE

/** تحديث اللغة الحالية للدوال غير المرتبطة بـ React (التنسيق، الفواتير، الوحدات...) */
export function setI18nLocale(locale: unknown): Locale {
  currentLocale = normalizeLocale(locale)
  return currentLocale
}

export function getI18nLocale(): Locale {
  return currentLocale
}

/** تعويض {name} داخل النص */
export function interpolate(template: string, params?: TranslationParams): string {
  if (!params) return template
  return template.replace(/\{(\w+)\}/g, (match, key: string) => {
    const value = params[key]
    return value === undefined || value === null ? match : String(value)
  })
}

interface PatternEntry {
  regex: RegExp
  names: string[]
  french: string
}

let patternCache: PatternEntry[] | null = null

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** يبني أنماطاً للنصوص الديناميكية مثل «الطابعة غير موجودة: {name} — ...» */
function getPatterns(): PatternEntry[] {
  if (patternCache) return patternCache
  patternCache = []
  for (const [arabic, french] of Object.entries(FR)) {
    const names = [...arabic.matchAll(/\{(\w+)\}/g)].map((m) => m[1])
    if (!names.length) continue
    let source = ''
    let last = 0
    for (const match of arabic.matchAll(/\{(\w+)\}/g)) {
      source += escapeRegExp(arabic.slice(last, match.index))
      source += '([\\s\\S]+?)'
      last = (match.index ?? 0) + match[0].length
    }
    source += escapeRegExp(arabic.slice(last))
    try {
      patternCache.push({ regex: new RegExp(`^${source}$`), names, french })
    } catch {
      /* تجاهل أي نمط غير صالح */
    }
  }
  return patternCache
}

function translateDynamic(key: string): string | null {
  for (const entry of getPatterns()) {
    const match = entry.regex.exec(key)
    if (!match) continue
    const values: TranslationParams = {}
    entry.names.forEach((name, index) => {
      values[name] = match[index + 1]
    })
    return interpolate(entry.french, values)
  }
  return null
}

/** ترجمة نص إلى لغة محددة صراحةً */
export function translate(locale: Locale, key: string, params?: TranslationParams): string {
  if (!key) return ''
  if (locale === 'ar') return interpolate(key, params)
  const exact = FR[key]
  if (exact !== undefined) return interpolate(exact, params)
  const dynamic = translateDynamic(key)
  return dynamic !== null ? dynamic : interpolate(key, params)
}

/** ترجمة باستخدام اللغة الحالية (للاستخدام داخل الواجهة والدوال المساعدة) */
export function t(key: string, params?: TranslationParams): string {
  return translate(currentLocale, key, params)
}

/**
 * صيغة الجمع البسيطة: يُستعمل النص المفرد عندما count === 0 أو 1،
 * والجمع في بقية الحالات. الفرنسية تحتاج أيضاً "0" مفرداً في أغلب الحالات.
 */
export function tCount(one: string, other: string, count: number, params?: TranslationParams): string {
  return t(count === 0 || count === 1 ? one : other, { ...params, count })
}

/** كل مفاتيح القاموس الفرنسي — تستخدمها الاختبارات وأدوات التدقيق */
export function frenchDictionary(): Readonly<TranslationMap> {
  return FR
}

export function hasTranslation(key: string): boolean {
  return Object.prototype.hasOwnProperty.call(FR, key)
}
