/**
 * Discount helpers - موحد لكل المشروع
 * يحسب مبلغ الخصم مع دقة للكسور
 * @see docs/code-review.md M2
 */

export type DiscountType = 'percent' | 'amount' | null | undefined

/**
 * حساب مبلغ الخصم من الإجمالي
 * - percent: amount * value / 100
 * - amount: value ثابت
 * @returns مبلغ الخصم (>=0) مقرب لـ 2 عشري
 */
export function calcDiscount(
  amount: number,
  type?: DiscountType | string | null,
  value?: number | null,
): number {
  if (!type || value == null || value === 0) return 0
  const v = Number(value)
  const a = Number(amount)
  if (!Number.isFinite(v) || !Number.isFinite(a) || a <= 0) return 0
  let disc = 0
  if (type === 'percent') {
    // percent 0..100 (validation elsewhere)
    disc = (a * v) / 100
  } else {
    disc = v
  }
  // تقريب لضمان 2 decimals لتجنب -0.0000001
  return Math.round(disc * 100) / 100
}

/**
 * إجمالي سطر بعد خصم البند
 */
export function lineTotalWithDiscount(
  quantity: number,
  unitPrice: number,
  discountType?: DiscountType,
  discountValue?: number | null,
): { before: number; discount: number; total: number } {
  const before = Math.round(Number(quantity) * Number(unitPrice) * 100) / 100
  const discount = calcDiscount(before, discountType, discountValue)
  const total = Math.max(0, Math.round((before - discount) * 100) / 100)
  return { before, discount, total }
}
