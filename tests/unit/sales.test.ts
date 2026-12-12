/**
 * Sales Unit Tests
 * اختبارات وحدة المبيعات - validation + discount calculation
 *
 * المراجع:
 * - src/server/modules/sales/sales.validation.ts:11 (createSaleSchema)
 * - src/server/modules/sales/sales.service.ts:14 (calcDiscount)
 */
import { describe, it, expect } from 'vitest'
import { createSaleSchema, heldSaleSchema, returnSaleSchema } from '../../src/server/modules/sales/sales.validation'

// ═══════════════════════════════════════════════════════════
// اختبارات Validation للمبيعات
// ═══════════════════════════════════════════════════════════
describe('createSaleSchema validation', () => {
  // S56: فاتورة بيع صحيحة
  it('S56: should accept a valid sale', () => {
    const result = createSaleSchema.parse({
      customer_id: 1,
      items: [{ product_id: 1, quantity: 2, unit_price: 100 }],
      paid_amount: 200,
    })
    expect(result.items).toHaveLength(1)
    expect(result.paid_amount).toBe(200)
  })

  // S57: فاتورة بدون بنود مرفوضة
  it('S57: should reject sale with no items', () => {
    expect(() => createSaleSchema.parse({ items: [], paid_amount: 0 })).toThrow()
  })

  // S58: كمية سالبة مرفوضة
  it('S58: should reject negative quantity', () => {
    expect(() => createSaleSchema.parse({
      items: [{ product_id: 1, quantity: -1 }],
      paid_amount: 0,
    })).toThrow()
  })

  // S59: كمية صفر مرفوضة
  it('S59: should reject zero quantity', () => {
    expect(() => createSaleSchema.parse({
      items: [{ product_id: 1, quantity: 0 }],
      paid_amount: 0,
    })).toThrow()
  })

  // S60: مبلغ مدفوع سالب مرفوض
  it('S60: should reject negative paid amount', () => {
    expect(() => createSaleSchema.parse({
      items: [{ product_id: 1, quantity: 1 }],
      paid_amount: -10,
    })).toThrow()
  })

  // S61: خصم نوع غير صالح مرفوض
  it('S61: should reject invalid discount type', () => {
    expect(() => createSaleSchema.parse({
      items: [{ product_id: 1, quantity: 1 }],
      discount_type: 'invalid',
      paid_amount: 0,
    })).toThrow()
  })

  // S62: خصم نسبة صحيح
  it('S62: should accept percent discount', () => {
    const result = createSaleSchema.parse({
      items: [{ product_id: 1, quantity: 1 }],
      discount_type: 'percent',
      discount_value: 10,
      paid_amount: 0,
    })
    expect(result.discount_type).toBe('percent')
    expect(result.discount_value).toBe(10)
  })

  // S63: خصم مبلغ صحيح
  it('S63: should accept amount discount', () => {
    const result = createSaleSchema.parse({
      items: [{ product_id: 1, quantity: 1 }],
      discount_type: 'amount',
      discount_value: 50,
      paid_amount: 0,
    })
    expect(result.discount_type).toBe('amount')
  })

  // S64: customer_id افتراضي 1
  it('S64: should default customer_id to 1', () => {
    const result = createSaleSchema.parse({
      items: [{ product_id: 1, quantity: 1 }],
      paid_amount: 0,
    })
    expect(result.customer_id).toBe(1)
  })

  // S73: مبلغ إضافي صحيح (مثال: إجمالي 200 + إضافي 100)
  it('S73: should accept extra amount with label', () => {
    const result = createSaleSchema.parse({
      items: [{ product_id: 1, quantity: 1, unit_price: 200 }],
      extra_label: 'توصيل',
      extra_amount: 100,
      paid_amount: 300,
    })
    expect(result.extra_amount).toBe(100)
    expect(result.extra_label).toBe('توصيل')
  })

  // S74: مبلغ إضافي سالب مرفوض
  it('S74: should reject negative extra amount', () => {
    expect(() => createSaleSchema.parse({
      items: [{ product_id: 1, quantity: 1 }],
      extra_amount: -10,
      paid_amount: 0,
    })).toThrow()
  })

  // S75: extra_amount افتراضي 0
  it('S75: should default extra_amount to 0', () => {
    const result = createSaleSchema.parse({
      items: [{ product_id: 1, quantity: 1 }],
      paid_amount: 0,
    })
    expect(result.extra_amount).toBe(0)
  })
})

// ═══════════════════════════════════════════════════════════
// اختبارات Held Sale (تعليق فاتورة)
// ═══════════════════════════════════════════════════════════
describe('heldSaleSchema validation', () => {
  it('S65: should accept a valid held sale', () => {
    const result = heldSaleSchema.parse({
      customer_id: 1,
      items: [{ product_id: 1, quantity: 1, unit_price: 100 }],
    })
    expect(result.items).toHaveLength(1)
  })

  it('S66: should reject held sale with no items', () => {
    expect(() => heldSaleSchema.parse({ items: [] })).toThrow()
  })

  it('S67: should allow null customer_id', () => {
    const result = heldSaleSchema.parse({
      customer_id: null,
      items: [{ product_id: 1, quantity: 1 }],
    })
    expect(result.customer_id).toBeNull()
  })

  it('S71: should accept held sale with extra amount', () => {
    const result = heldSaleSchema.parse({
      customer_id: 1,
      items: [{ product_id: 1, quantity: 1, unit_price: 200 }],
      extra_label: 'توصيل',
      extra_amount: 100,
    })
    expect(result.extra_amount).toBe(100)
    expect(result.extra_label).toBe('توصيل')
  })

  it('S72: should reject negative extra amount in held sale', () => {
    expect(() => heldSaleSchema.parse({
      items: [{ product_id: 1, quantity: 1 }],
      extra_amount: -5,
    })).toThrow()
  })
})

// ═══════════════════════════════════════════════════════════
// اختبارات Return Sale (مرتجع)
// ═══════════════════════════════════════════════════════════
describe('returnSaleSchema validation', () => {
  it('S68: should accept a valid return', () => {
    const result = returnSaleSchema.parse({
      items: [{ product_id: 1, quantity: 1 }],
    })
    expect(result.items).toHaveLength(1)
  })

  it('S69: should reject return with no items', () => {
    expect(() => returnSaleSchema.parse({ items: [] })).toThrow()
  })

  it('S70: should reject negative return quantity', () => {
    expect(() => returnSaleSchema.parse({
      items: [{ product_id: 1, quantity: -1 }],
    })).toThrow()
  })
})