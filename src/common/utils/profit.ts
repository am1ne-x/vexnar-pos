/**
 * حاسبة الأرباح — حسابات مالية دقيقة (تقريب لخانتين، متوافقة مع DECIMAL(12,2))
 * الأساس: سعر الشراء للوحدة مقابل سعر البيع للوحدة (نفس وحدة القياس دائماً)
 * لا تُخلط أي تكاليف إضافية — الأساس معلن في الواجهة
 */

/** تقريب مالي لخانتين عشريتين */
export function round2(n: number): number {
  if (!Number.isFinite(n)) return 0
  return Math.round((n + Number.EPSILON) * 100) / 100
}

export type ProfitStatus = 'profit' | 'zero' | 'loss'

export interface ProfitInput {
  purchasePrice: number // تكلفة الوحدة
  salePrice: number // سعر البيع للوحدة
  quantity: number // الكمية
}

export interface ProfitResult {
  unitProfit: number // الربح/الخسارة للوحدة (سالب عند الخسارة)
  marginPct: number | null // هامش الربح % (null عندما سعر البيع <= 0 لتجنب القسمة على صفر)
  expectedProfit: number // الربح/الخسارة المتوقعة من الكمية
  status: ProfitStatus
}

export function calcProfit(input: ProfitInput): ProfitResult {
  const purchase = Number(input.purchasePrice) || 0
  const sale = Number(input.salePrice) || 0
  const qty = Number(input.quantity) || 0

  const unitProfit = round2(sale - purchase)
  const expectedProfit = round2(unitProfit * qty)
  const marginPct = sale > 0 ? round2((unitProfit / sale) * 100) : null
  const status: ProfitStatus = unitProfit > 0 ? 'profit' : unitProfit < 0 ? 'loss' : 'zero'

  return { unitProfit, marginPct, expectedProfit, status }
}
