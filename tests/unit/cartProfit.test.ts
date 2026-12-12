import { describe, it, expect } from 'vitest'
import { cartLineCost, cartLineProfit, cartInvoiceProfit } from '../../src/common/utils/cartProfit'

describe('cartProfit — الربح التقديري في نقطة البيع', () => {
  it('يحسب تكلفة السطر ويقرّبها إلى سنتيم', () => {
    expect(cartLineCost(3, 1.2333)).toBe(3.7)
    expect(cartLineCost(0, 10)).toBe(0)
    expect(cartLineCost(2, -5)).toBe(0)
  })

  it('يحسب ربح السطر = الإيراد − التكلفة', () => {
    expect(cartLineProfit(6, 3, 1.2333)).toBe(2.3)
    expect(cartLineProfit(50, 1, 20)).toBe(30)
  })

  it('ربح الفاتورة = مجموع أرباح البنود − خصم الفاتورة + الإضافي', () => {
    const profit = cartInvoiceProfit(
      [
        { revenue: 100, quantity: 2, unitCost: 20 },
        { revenue: 50, quantity: 1, unitCost: 30 },
      ],
      10,
      5,
    )
    expect(profit).toBe(75)
  })

  it('يعالج فاتورة فارغة دون قسمة على صفر', () => {
    expect(cartInvoiceProfit([], 0, 0)).toBe(0)
  })
})
