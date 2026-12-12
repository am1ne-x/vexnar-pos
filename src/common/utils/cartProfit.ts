import { roundMoney } from './units'

/**
 * حسابات الربح التقديرية في نقطة البيع.
 * التكلفة المعروضة تقديرية (من سعر شراء المنتج/الدفعة)؛ الربح النهائي يُحسب
 * في الخادم بـ FIFO عند حفظ الفاتورة.
 */

export function cartLineCost(quantity: number, unitCost: number): number {
  const qty = Number(quantity)
  const cost = Number(unitCost)
  if (!Number.isFinite(qty) || !Number.isFinite(cost) || qty <= 0 || cost <= 0) return 0
  return roundMoney(qty * cost)
}

export function cartLineProfit(revenue: number, quantity: number, unitCost: number): number {
  return roundMoney((Number(revenue) || 0) - cartLineCost(quantity, unitCost))
}

/** ربح الفاتورة التقديري = مجموع أرباح البنود − خصم الفاتورة + المبلغ الإضافي */
export function cartInvoiceProfit(
  lines: Array<{ revenue: number; quantity: number; unitCost: number }>,
  invoiceDiscount = 0,
  extra = 0
): number {
  const total = lines.reduce((sum, line) => {
    const cost = cartLineCost(line.quantity, line.unitCost)
    return sum + (Number(line.revenue) || 0) - cost
  }, 0)
  return roundMoney(total - (Number(invoiceDiscount) || 0) + (Number(extra) || 0))
}
