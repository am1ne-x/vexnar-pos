import { UNITS } from '../constants/index'
import { getI18nLocale, t } from '../i18n'
import { formatQtyLocale } from '../i18n/format'

export function roundTo(value: number, decimals: number): number {
  const f = 10 ** decimals
  return Math.round((Number(value) + Number.EPSILON) * f) / f
}

export const roundQty = (v: number) => roundTo(v, 3)
export const roundMoney = (v: number) => roundTo(v, 2)
export const roundCost = (v: number) => roundTo(v, 4)

export function unitLabel(unit: string | null | undefined): string {
  const label = UNITS.find((u) => u.value === unit)?.label
  return label ? t(label) : String(unit || '')
}

export function isMassUnit(unit: string | null | undefined): boolean {
  return unit === 'kg'
}

export function isVolumeUnit(unit: string | null | undefined): boolean {
  return unit === 'mL'
}

export function isWeightUnit(unit: string | null | undefined): boolean {
  return isMassUnit(unit) || isVolumeUnit(unit)
}

/**
 * كمية مُدخلة في نقطة البيع — الوحدة الأساسية مباشرة:
 * كغ بفواصل عشرية (مثال: 0.125 كغ = 125 غ)، مل، أو قطعة.
 * الدقة: 3 أرقام بعد الفاصلة كحدّ أقصى.
 */
export function entryToBaseQuantity(_baseUnit: string | null | undefined, entered: number): number {
  const qty = Number(entered)
  if (!Number.isFinite(qty)) return 0
  return roundQty(qty)
}

/** تنسيق كمية بدون أصفار زائدة */
export function formatQty(value: number, maxDecimals = 3): string {
  const n = Number(value)
  if (!Number.isFinite(n)) return '0'
  return formatQtyLocale(n, getI18nLocale(), maxDecimals)
}

/** عرض كمية المخزون بالوحدة الأساسية */
export function formatStock(baseQuantity: number, baseUnit: string | null | undefined): string {
  const qty = Number(baseQuantity)
  const base = unitLabel(baseUnit)
  if (!Number.isFinite(qty) || qty <= 0) return `0 ${base}`
  return `${formatQty(qty)} ${base}`
}

/**
 * منتج «علبة/حبة»: المخزون محفوظ دائماً بالحبة (الوحدة الصغرى).
 * تحويل إجمالي الحبات إلى (عدد العلب + الحبات المتبقية) عبر القسمة وباقي القسمة.
 */
export function packBreakdown(pieces: number, packSize: number): { packs: number; loose: number; size: number; total: number } {
  const size = Math.max(1, Math.floor(Number(packSize) || 1))
  const total = Math.max(0, Math.floor(Number(pieces) || 0))
  return { packs: Math.floor(total / size), loose: total % size, size, total }
}

/** «3 علبة + 5 حبة» — لعرض مخزون منتجات العلبة */
export function formatPackStock(pieces: number, packSize: number): string {
  const b = packBreakdown(pieces, packSize)
  if (b.packs <= 0) return `${formatQty(b.loose)} ${t('حبة')}`
  if (b.loose === 0) return `${formatQty(b.packs)} ${t('علبة')}`
  return `${formatQty(b.packs)} ${t('علبة')} + ${formatQty(b.loose)} ${t('حبة')}`
}

/**
 * هل المنتج يُباع بالعلبة/الحبة؟
 * نعتبره كذلك إذا كانت وحدته «pack»، أو كان له حجم علبة محدد (> 1)،
 * أو كان له سعر حبة مفردة (> 0) — حتى لا يفشل فتح نافذة اختيار الوحدة
 * بسبب بيانات قديمة أو حقول ناقصة في بعض شاشات العرض.
 */
export function isPackProduct(
  unit: string | null | undefined,
  packSize?: number | null,
  piecePrice?: number | string | null
): boolean {
  if (String(unit || '') === 'pack') return true
  if (Number(packSize) > 1) return true
  return piecePrice != null && piecePrice !== '' && Number(piecePrice) > 0
}

/** عرض المخزون: منتج علبة → علبة/حبة، وإلا الوحدة العادية */
export function formatStockByUnit(quantity: number, unit: string | null | undefined, packSize?: number | null): string {
  if (unit === 'pack') return formatPackStock(Number(quantity) || 0, Number(packSize) || 1)
  return formatStock(quantity, unit)
}
