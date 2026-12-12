import { describe, it, expect } from 'vitest'
import { computeEditSettlement } from '../../src/common/utils/saleEdit'
import { createSaleSchema, updateSaleSchema } from '../../src/server/modules/sales/sales.validation'

describe('computeEditSettlement', () => {
  it('ES1: مدفوعة بالكامل ونقص الإجمالي → يُرجَع الفرق للزبون', () => {
    expect(computeEditSettlement(10000, 8000)).toEqual({ paid: 8000, refund: 2000, remaining: 0 })
  })

  it('ES2: مدفوعة جزئياً وازداد الإجمالي → المدفوع ثابت والزيادة دين', () => {
    expect(computeEditSettlement(4000, 12000)).toEqual({ paid: 4000, refund: 0, remaining: 8000 })
  })

  it('ES3: مدفوعة جزئياً ونقص الإجمالي تحت المدفوع → تخفيض المدفوع والفرق مرتجع', () => {
    expect(computeEditSettlement(4000, 3000)).toEqual({ paid: 3000, refund: 1000, remaining: 0 })
  })

  it('ES4: مدفوعة جزئياً ونقص الإجمالي دون المدفوع بقليل', () => {
    expect(computeEditSettlement(4000, 3500)).toEqual({ paid: 3500, refund: 500, remaining: 0 })
  })

  it('ES5: الإجمالي الجديد صفر → كل المدفوع مرتجع', () => {
    expect(computeEditSettlement(5000, 0)).toEqual({ paid: 0, refund: 5000, remaining: 0 })
  })

  it('ES6: فاتورة آجلة (مدفوع صفر) → لا مرتجع والإجمالي كله دين', () => {
    expect(computeEditSettlement(0, 7500)).toEqual({ paid: 0, refund: 0, remaining: 7500 })
  })

  it('ES7: تقريب الكسور لمنزلتين', () => {
    expect(computeEditSettlement(0.3, 0.1)).toEqual({ paid: 0.1, refund: 0.2, remaining: 0 })
  })

  it('ES8: تعديل المبلغ المستلم أثناء التعديل (زيادة) → يُحفظ المبلغ والزيادة لا تصبح ديناً', () => {
    expect(computeEditSettlement(4000, 12000, 9000)).toEqual({ paid: 9000, refund: 0, remaining: 3000 })
  })

  it('ES9: تصغير المبلغ المستلم يدوياً → الفرق يُرجَع للزبون', () => {
    expect(computeEditSettlement(10000, 10000, 7000)).toEqual({ paid: 7000, refund: 3000, remaining: 3000 })
  })

  it('ES10: المبلغ المستلم أكبر من الصافي → يُقيَّد بالصافي والباقي للزبون', () => {
    expect(computeEditSettlement(4000, 5000, 7000)).toEqual({ paid: 5000, refund: 0, remaining: 0 })
  })
})

describe('updateSaleSchema', () => {
  it('يقبل إفراغ الفاتورة بالكامل (إرجاع كامل)', () => {
    const parsed = updateSaleSchema.parse({ items: [], paid_amount: 0 })
    expect(parsed.items).toHaveLength(0)
  })

  it('يبقي createSaleSchema رافضاً للفاتورة الفارغة', () => {
    expect(() => createSaleSchema.parse({ items: [], paid_amount: 0 })).toThrow()
  })
})
