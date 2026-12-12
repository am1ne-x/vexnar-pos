import { normalizeLabelTemplate, type LabelTemplate } from './labelTemplate'
import type { Locale } from '../i18n'

/**
 * إعدادات ملصق كاملة — مشتركة بين القالب العام في الإعدادات وقالب كل منتج.
 *
 * قالب المنتج يُحفظ في قاعدة البيانات داخل العمود `products.label_template`
 * كحزمة JSON بالإصدار 1، فتبقى القوالب القديمة (قالب خام بلا حزمة) مقروءة
 * وتُعامل كتخصيص تصميم فقط مع وراثة المقاس والنسخ وصيغة الباركود.
 */

export interface LabelSize {
  key: string
  label: string
  widthMm: number
  heightMm: number
}

export const LABEL_SIZES: LabelSize[] = [
  { key: '30x20', label: '30 × 20 مم', widthMm: 30, heightMm: 20 },
  { key: '40x20', label: '40 × 20 مم', widthMm: 40, heightMm: 20 },
  { key: '40x30', label: '40 × 30 مم', widthMm: 40, heightMm: 30 },
  { key: '50x25', label: '50 × 25 مم', widthMm: 50, heightMm: 25 },
  { key: '50x30', label: '50 × 30 مم', widthMm: 50, heightMm: 30 },
  { key: '60x40', label: '60 × 40 مم', widthMm: 60, heightMm: 40 },
  { key: 'custom', label: 'مخصص...', widthMm: 40, heightMm: 30 },
]

export const MAX_COPIES = 100

export type BarcodeFormatPref = 'auto' | 'EAN13' | 'CODE128'

export const BARCODE_FORMAT_OPTIONS: Array<{ value: BarcodeFormatPref; label: string }> = [
  { value: 'auto', label: 'تلقائي' },
  { value: 'EAN13', label: 'EAN-13' },
  { value: 'CODE128', label: 'CODE128' },
]

export const PRODUCT_LABEL_CONFIG_VERSION = 1

/** حدود المقاس بالمليمتر — نفس حدود واجهة الإعدادات */
export const LABEL_MIN_WIDTH_MM = 15
export const LABEL_MAX_WIDTH_MM = 210
export const LABEL_MIN_HEIGHT_MM = 10
export const LABEL_MAX_HEIGHT_MM = 297

export interface LabelConfigValues {
  template: LabelTemplate
  sizeKey: string
  widthMm: number
  heightMm: number
  copies: number
  barcodeFormat: BarcodeFormatPref
}

/** القيم الفعّالة بعد دمج تخصيص المنتج مع الإعدادات العامة */
export interface EffectiveLabelConfig extends LabelConfigValues {
  size: { widthMm: number; heightMm: number }
}

/**
 * تخصيص ملصق منتج. الحقول `null` تعني «اتبع القالب العام»،
 * لكن الحفظ من الواجهة بعد تفعيل القالب الخاص يكتبها كلها صريحة
 * فيصبح المنتج مستقلًا تمامًا عن تغييرات الإعدادات العامة.
 */
export interface ProductLabelConfig {
  version: number
  template: LabelTemplate
  sizeKey: string | null
  widthMm: number | null
  heightMm: number | null
  copies: number | null
  barcodeFormat: BarcodeFormatPref | null
}

const SIZE_KEYS = new Set(LABEL_SIZES.map((s) => s.key))
const FORMAT_KEYS = new Set<string>(BARCODE_FORMAT_OPTIONS.map((o) => o.value))

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function num(value: unknown): number | undefined {
  const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value
  return typeof n === 'number' && Number.isFinite(n) ? n : undefined
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function pickDimension(value: unknown, min: number, max: number): number | null {
  const n = num(value)
  if (n === undefined) return null
  return Math.round(clamp(n, min, max))
}

function pickCopies(value: unknown): number | null {
  const n = num(value)
  if (n === undefined) return null
  return Math.round(clamp(n, 1, MAX_COPIES))
}

function pickSizeKey(value: unknown): string | null {
  return typeof value === 'string' && SIZE_KEYS.has(value) ? value : null
}

function pickFormat(value: unknown): BarcodeFormatPref | null {
  return typeof value === 'string' && FORMAT_KEYS.has(value) ? (value as BarcodeFormatPref) : null
}

/**
 * يطبّع حزمة إعدادات منتج، ويقبل القالب الخام القديم كتوافق خلفي.
 * null/فراغ أو JSON تالف = لا تخصيص (وراثة كاملة).
 */
export function normalizeProductLabelConfig(raw: unknown, locale?: Locale): ProductLabelConfig | null {
  if (raw === null || raw === undefined || raw === '') return null

  let input: unknown = raw
  if (typeof raw === 'string') {
    try {
      input = JSON.parse(raw)
    } catch {
      return null
    }
  }
  if (!isPlainObject(input)) return null

  // حزمة جديدة: تحتوي مفتاح template
  if (isPlainObject(input.template) || input.version !== undefined) {
    return {
      version: PRODUCT_LABEL_CONFIG_VERSION,
      template: normalizeLabelTemplate(input.template, locale),
      sizeKey: pickSizeKey(input.sizeKey),
      widthMm: pickDimension(input.widthMm, LABEL_MIN_WIDTH_MM, LABEL_MAX_WIDTH_MM),
      heightMm: pickDimension(input.heightMm, LABEL_MIN_HEIGHT_MM, LABEL_MAX_HEIGHT_MM),
      copies: pickCopies(input.copies),
      barcodeFormat: pickFormat(input.barcodeFormat),
    }
  }

  // توافق خلفي: القالب المحفوظ سابقًا كائن قالب خام
  return {
    version: PRODUCT_LABEL_CONFIG_VERSION,
    template: normalizeLabelTemplate(input, locale),
    sizeKey: null,
    widthMm: null,
    heightMm: null,
    copies: null,
    barcodeFormat: null,
  }
}

/** يبني حزمة تخصيص كاملة من القيم الحالية (نسخة مستقلة عن الإعدادات العامة) */
export function productLabelConfigFrom(values: LabelConfigValues): ProductLabelConfig {
  return {
    version: PRODUCT_LABEL_CONFIG_VERSION,
    template: values.template,
    sizeKey: values.sizeKey,
    widthMm: pickDimension(values.widthMm, LABEL_MIN_WIDTH_MM, LABEL_MAX_WIDTH_MM),
    heightMm: pickDimension(values.heightMm, LABEL_MIN_HEIGHT_MM, LABEL_MAX_HEIGHT_MM),
    copies: pickCopies(values.copies),
    barcodeFormat: pickFormat(values.barcodeFormat),
  }
}

/** يقيس المقاس الفعلي: القيم الجاهزة من القائمة، أو المخصص المحفوظ */
export function resolveLabelSize(sizeKey: string, customW: number, customH: number): { widthMm: number; heightMm: number } {
  if (sizeKey === 'custom') {
    return {
      widthMm: Math.round(clamp(num(customW) ?? 40, LABEL_MIN_WIDTH_MM, LABEL_MAX_WIDTH_MM)),
      heightMm: Math.round(clamp(num(customH) ?? 30, LABEL_MIN_HEIGHT_MM, LABEL_MAX_HEIGHT_MM)),
    }
  }
  const preset = LABEL_SIZES.find((s) => s.key === sizeKey && s.key !== 'custom')
    || LABEL_SIZES.find((s) => s.key === '40x30')
    || LABEL_SIZES[0]
  return { widthMm: preset.widthMm, heightMm: preset.heightMm }
}

/**
 * دمج تخصيص المنتج مع الإعدادات العامة.
 * أي حقل غير مخصص في المنتج يتبع القالب العام، وهذا ما يحفظ توافق
 * القوالب القديمة المحفوظة قبل إضافة المقاس والنسخ.
 */
export function resolveProductLabelConfig(
  config: ProductLabelConfig | null | undefined,
  fallback: LabelConfigValues
): EffectiveLabelConfig {
  const sizeKey = config?.sizeKey ?? fallback.sizeKey
  const customW = config?.widthMm ?? fallback.widthMm
  const customH = config?.heightMm ?? fallback.heightMm
  const size = resolveLabelSize(sizeKey, customW, customH)
  return {
    template: config?.template ?? fallback.template,
    sizeKey,
    widthMm: size.widthMm,
    heightMm: size.heightMm,
    copies: config?.copies ?? fallback.copies,
    barcodeFormat: config?.barcodeFormat ?? fallback.barcodeFormat,
    size,
  }
}
