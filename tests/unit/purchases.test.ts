/**
 * Purchases Unit Tests
 * اختبارات وحدة المشتريات - validation
 *
 * المراجع:
 * - src/server/modules/purchases/purchases.validation.ts:10 (createPurchaseSchema)
 */
import { describe, it, expect } from 'vitest'
import { createPurchaseSchema } from '../../src/server/modules/purchases/purchases.validation'

// ═══════════════════════════════════════════════════════════
// اختبارات Validation للمشتريات
// ═══════════════════════════════════════════════════════════
describe('createPurchaseSchema validation', () => {
  // S71: فاتورة شراء صحيحة
  it('S71: should accept a valid purchase', () => {
    const result = createPurchaseSchema.parse({
      supplier_id: 1,
      items: [{ product_id: 1, quantity: 10, purchase_price: 50 }],
      paid_amount: 500,
    })
    expect(result.items).toHaveLength(1)
    expect(result.paid_amount).toBe(500)
  })

  // S72: فاتورة بدون بنود مرفوضة
  it('S72: should reject purchase with no items', () => {
    expect(() => createPurchaseSchema.parse({
      supplier_id: 1,
      items: [],
      paid_amount: 0,
    })).toThrow()
  })

  // S73: كمية سالبة مرفوضة
  it('S73: should reject negative quantity', () => {
    expect(() => createPurchaseSchema.parse({
      supplier_id: 1,
      items: [{ product_id: 1, quantity: -5, purchase_price: 50 }],
      paid_amount: 0,
    })).toThrow()
  })

  // S74: كمية صفر مرفوضة
  it('S74: should reject zero quantity', () => {
    expect(() => createPurchaseSchema.parse({
      supplier_id: 1,
      items: [{ product_id: 1, quantity: 0, purchase_price: 50 }],
      paid_amount: 0,
    })).toThrow()
  })

  // S75: سعر شراء سالب مرفوض
  it('S75: should reject negative purchase price', () => {
    expect(() => createPurchaseSchema.parse({
      supplier_id: 1,
      items: [{ product_id: 1, quantity: 5, purchase_price: -10 }],
      paid_amount: 0,
    })).toThrow()
  })

  // S76: مبلغ مدفوع سالب مرفوض
  it('S76: should reject negative paid amount', () => {
    expect(() => createPurchaseSchema.parse({
      supplier_id: 1,
      items: [{ product_id: 1, quantity: 5, purchase_price: 50 }],
      paid_amount: -100,
    })).toThrow()
  })

  // S77: تاريخ صلاحية صالح
  it('S77: should accept valid expiry date', () => {
    const result = createPurchaseSchema.parse({
      supplier_id: 1,
      items: [{ product_id: 1, quantity: 5, purchase_price: 50, expiry_date: '2027-01-01' }],
      paid_amount: 0,
    })
    expect(result.items[0].expiry_date).toBe('2027-01-01')
  })

  // S78: تاريخ صلاحية غير صالح مرفوض
  it('S78: should reject invalid expiry date', () => {
    expect(() => createPurchaseSchema.parse({
      supplier_id: 1,
      items: [{ product_id: 1, quantity: 5, purchase_price: 50, expiry_date: 'bad-date' }],
      paid_amount: 0,
    })).toThrow()
  })

  // S79: بدون supplier_id مرفوض
  it('S79: should reject missing supplier_id', () => {
    expect(() => createPurchaseSchema.parse({
      items: [{ product_id: 1, quantity: 5, purchase_price: 50 }],
      paid_amount: 0,
    })).toThrow()
  })

  // S80: paid_amount افتراضي 0
  it('S80: should default paid_amount to 0', () => {
    const result = createPurchaseSchema.parse({
      supplier_id: 1,
      items: [{ product_id: 1, quantity: 5, purchase_price: 50 }],
    })
    expect(result.paid_amount).toBe(0)
  })

  // S81: تاريخ الفاتورة أصبح تلقائياً — لا يُشترط تمريره في الطلب
  it('S81: invoice date is automatic and not part of the create payload', () => {
    const result = createPurchaseSchema.parse({
      supplier_id: 1,
      items: [{ product_id: 1, quantity: 5, purchase_price: 50 }],
      paid_amount: 0,
    })
    expect(result).not.toHaveProperty('invoice_date')
  })
})