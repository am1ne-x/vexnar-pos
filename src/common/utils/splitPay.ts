/**
 * Split payment helpers - تقسيم الدفع نقدي + دين
 * @see src/server/modules/sales/sales.service.ts:180 (الفرق يُسجل دينًا تلقائيًا)
 */

export interface SplitResult {
  /** الجزء النقدي المسجل كمدفوع (مغطى بالإجمالي) */
  cashPart: number
  /** الباقي على الحساب — يُسجل دينًا على الزبون */
  debtPart: number
  /** الباقي النقدي الراجع للزبون عند الزيادة */
  change: number
}

function round2(n: number): number {
  return Math.round(n * 100) / 100
}

/**
 * قسمة المدفوع على الإجمالي:
 * - paid <= grand: نقدي = paid والفرق دين
 * - paid > grand: نقدي = grand والزيادة باقي للزبون
 */
export function calcSplit(grand: number, paid: number): SplitResult {
  const g = Math.max(0, Number(grand) || 0)
  const p = Math.max(0, Number(paid) || 0)
  if (p <= g) {
    return { cashPart: round2(p), debtPart: round2(g - p), change: 0 }
  }
  return { cashPart: g, debtPart: 0, change: round2(p - g) }
}
