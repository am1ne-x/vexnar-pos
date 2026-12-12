/**
 * Purchases Integration Tests
 * اختبارات تكامل المشتريات - شراء + زيادة مخزون + FIFO + دين مورد
 *
 * المراجع:
 * - src/server/modules/purchases/purchases.service.ts:45 (createPurchase)
 * - src/server/modules/purchases/purchases.service.ts:132 (deletePurchase)
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createMockDb } from '../__mocks__/dbMock'

vi.mock('../../src/server/db/connection', () => ({
  getDb: vi.fn(),
  db: {},
}))

import { getDb } from '../../src/server/db/connection'
const mockGetDb = vi.mocked(getDb)

describe('Purchases Integration', () => {
  let mockDb: ReturnType<typeof createMockDb>

  beforeEach(() => {
    vi.clearAllMocks()
    mockDb = createMockDb({
      products: [
        { id: 1, name: 'كريم', barcode: 'B001', unit: 'pcs', purchase_price: 500, sale_price: 800, quantity: 10, min_quantity: 5, deleted_at: null, category_id: null, supplier_id: 1, expiry_date: null, image_path: null, internal_code: null, created_at: new Date().toISOString(), updated_at: new Date().toISOString() },
        { id: 2, name: 'علبة كريم', barcode: 'B002', unit: 'pack', pack_size: 20, purchase_price: 1000, sale_price: 1500, quantity: 40, min_quantity: 5, deleted_at: null, category_id: null, supplier_id: 1, expiry_date: null, image_path: null, internal_code: null, created_at: new Date().toISOString(), updated_at: new Date().toISOString() },
      ],
      stock_batches: [
        { id: 1, product_id: 1, purchase_id: 1, quantity: 10, remaining_quantity: 10, purchase_price: 500, expiry_date: null, created_at: '2026-01-01T00:00:00Z', updated_at: new Date().toISOString() },
      ],
      stock_movements: [],
      categories: [],
      suppliers: [{ id: 1, name: 'مورد تجريبي', phone: null, address: null, debt: 0 }],
      customers: [{ id: 1, name: 'زبون عام', phone: null, address: null, debt: 0 }],
      purchases: [],
      purchase_items: [],
      invoice_counter: [{ type: 'purchase', next_val: 1, year: new Date().getFullYear(), updated_at: new Date().toISOString() }],
      supplier_payments: [],
    })
    mockGetDb.mockReturnValue(mockDb.db as never)
  })

  // ── وقت الفاتورة يُسجَّل تلقائياً من ساعة التطبيق ─────
  it('INT-P13: saves invoice timestamp automatically from the app clock', async () => {
    const { createPurchase } = await import('../../src/server/modules/purchases/purchases.service')

    const before = Date.now()
    await createPurchase({
      supplier_id: 1,
      items: [{ product_id: 1, quantity: 5, purchase_price: 500 }],
      paid_amount: 500,
    })
    const after = Date.now()

    const rows = mockDb.getTable('purchases') as Array<Record<string, unknown>>
    const row = rows[rows.length - 1]
    const ts = row.created_at instanceof Date
      ? row.created_at.getTime()
      : new Date(String(row.created_at)).getTime()

    // الوقت المحفوظ هو وقت الحفظ الفعلي (وليس منتصف الليل)
    expect(ts).toBeGreaterThanOrEqual(before - 1000)
    expect(ts).toBeLessThanOrEqual(after + 1000)
  })

  // ── شراء يزيد المخزون ────────────────────────────────
  it('INT-P01: should increase stock when purchasing', async () => {
    const { createPurchase } = await import('../../src/server/modules/purchases/purchases.service')

    const result = await createPurchase({
      supplier_id: 1,
      items: [{ product_id: 1, quantity: 20, purchase_price: 450 }],
      paid_amount: 9000,
    })

    expect(result).toBeDefined()
    const batches = mockDb.getTable('stock_batches')
    // Should have the original batch + new batch
    expect(batches.length).toBeGreaterThanOrEqual(2)
  })

  // ── منتج علبة: سعر الشراء المحفوظ يبقى سعر العلبة ──
  it('INT-P11: pack purchase keeps pack price (not doubled) on product and sends base price to items', async () => {
    const { createPurchase } = await import('../../src/server/modules/purchases/purchases.service')

    const result = await createPurchase({
      supplier_id: 1,
      // عبوتان × 20 حبة، سعر العبوة 1000
      items: [{ product_id: 2, quantity: 2, purchase_price: 1000, unit_factor: 20 }],
      paid_amount: 2000,
    })

    // سعر الشراء في بطاقة المنتج يجب أن يبقى سعر العلبة (1000) لا 1000×20
    const product = mockDb.getTable('products').find((x: Record<string, unknown>) => x.id === 2)
    expect(Number(product?.purchase_price)).toBe(1000)

    // بنود الفاتورة تُحفظ بالوحدة الصغرى: 40 حبة × 50 دج = 2000
    const line = (result.items as Array<Record<string, unknown>>).find((x) => Number(x.product_id) === 2)
    expect(Number(line?.quantity)).toBe(40)
    expect(Number(line?.purchase_price)).toBe(50)
    expect(Number(line?.entered_unit_price)).toBe(1000)
    expect(Number(result.total_amount)).toBe(2000)
  })

  // ── منتج علبة يُشترى بالحبة: يُعاد سعر العلبة ────────
  it('INT-P12: buying a pack product by piece stores equivalent pack price', async () => {
    const { createPurchase } = await import('../../src/server/modules/purchases/purchases.service')

    await createPurchase({
      supplier_id: 1,
      items: [{ product_id: 2, quantity: 5, purchase_price: 60 }],
      paid_amount: 300,
    })

    const product = mockDb.getTable('products').find((x: Record<string, unknown>) => x.id === 2)
    // 60 دج للحبة × 20 حبة = 1200 دج للعلبة (وليس 60)
    expect(Number(product?.purchase_price)).toBe(1200)
  })

  // ── شراء بسعر جديد + FIFO ────────────────────────────
  it('INT-P02: should create separate batch with new price (FIFO)', async () => {
    const { createPurchase } = await import('../../src/server/modules/purchases/purchases.service')

    await createPurchase({
      supplier_id: 1,
      items: [{ product_id: 1, quantity: 10, purchase_price: 400 }], // cheaper batch
      paid_amount: 0,
    })

    const batches = mockDb.getTable('stock_batches')
    const productBatches = batches.filter((b: Record<string, unknown>) => b.product_id === 1)
    // Should have 2 batches with different prices
    expect(productBatches.length).toBe(2)
    expect(productBatches[0].purchase_price).toBe(500) // original
    expect(productBatches[1].purchase_price).toBe(400) // new cheaper
  })

  // ── شراء جزئي مدفوع ──────────────────────────────────
  it('INT-P03: should track paid and remaining amounts', async () => {
    const { createPurchase } = await import('../../src/server/modules/purchases/purchases.service')

    const result = await createPurchase({
      supplier_id: 1,
      items: [{ product_id: 1, quantity: 10, purchase_price: 500 }], // 5000
      paid_amount: 2000,
    })

    // total = 5000, paid = 2000, remaining = 3000
    expect(Number(result.total_amount)).toBe(5000)
    expect(Number(result.paid_amount)).toBe(2000)
    expect(Number(result.remaining_amount)).toBe(3000)
  })

  // ── شراء كلي مدفوع ──────────────────────────────────
  it('INT-P04: should handle fully paid purchase', async () => {
    const { createPurchase } = await import('../../src/server/modules/purchases/purchases.service')

    const result = await createPurchase({
      supplier_id: 1,
      items: [{ product_id: 1, quantity: 5, purchase_price: 500 }], // 2500
      paid_amount: 2500,
    })

    expect(Number(result.paid_amount)).toBe(2500)
    expect(Number(result.remaining_amount)).toBe(0)
  })

  // ── دين مورد + دفع جزئي ────────────────────────────
  it('INT-P05: should increase supplier debt and allow partial payment', async () => {
    const { createPurchase } = await import('../../src/server/modules/purchases/purchases.service')

    await createPurchase({
      supplier_id: 1,
      items: [{ product_id: 1, quantity: 10, purchase_price: 500 }],
      paid_amount: 0,
    })

    // Check debt increased
    const suppliers = mockDb.getTable('suppliers')
    const sup = suppliers.find((s: Record<string, unknown>) => s.id === 1)
    expect(Number(sup?.debt)).toBe(5000)

    // Make partial payment
    const { addPayment } = await import('../../src/server/modules/suppliers/suppliers.service')
    await addPayment(1, { amount: 2000 })

    const suppliersAfter = mockDb.getTable('suppliers')
    const supAfter = suppliersAfter.find((s: Record<string, unknown>) => s.id === 1)
    expect(Number(supAfter?.debt)).toBe(3000)
  })

  // ── شراء بدون مورد مرفوض ────────────────────────────
  it('INT-P06: should reject purchase without supplier', async () => {
    const { createPurchase } = await import('../../src/server/modules/purchases/purchases.service')

    await expect(createPurchase({
      supplier_id: 999, // non-existent
      items: [{ product_id: 1, quantity: 5, purchase_price: 100 }],
      paid_amount: 0,
    })).rejects.toThrow()
  })

  // ── كمية شراء صفر مرفوضة ────────────────────────────
  it('INT-P07: should reject zero quantity purchase', async () => {
    const { createPurchase } = await import('../../src/server/modules/purchases/purchases.service')

    await expect(createPurchase({
      supplier_id: 1,
      items: [{ product_id: 1, quantity: 0, purchase_price: 100 }],
      paid_amount: 0,
    })).rejects.toThrow()
  })

  // ── جلب فاتورة شراء بالمعرّف ────────────────────────
  it('INT-P08: should get a purchase by id', async () => {
    const { createPurchase, getPurchaseById } = await import('../../src/server/modules/purchases/purchases.service')

    const purchase = await createPurchase({
      supplier_id: 1,
      items: [{ product_id: 1, quantity: 2, purchase_price: 100 }],
      paid_amount: 200,
    })

    const fetched = await getPurchaseById(purchase.id)
    expect(fetched.id).toBe(purchase.id)
  })

  // ── قائمة فواتير الشراء ─────────────────────────────
  it('INT-P09: should list purchases', async () => {
    const { createPurchase, listPurchases } = await import('../../src/server/modules/purchases/purchases.service')

    await createPurchase({ supplier_id: 1, items: [{ product_id: 1, quantity: 1, purchase_price: 100 }], paid_amount: 100 })
    await createPurchase({ supplier_id: 1, items: [{ product_id: 1, quantity: 1, purchase_price: 200 }], paid_amount: 200 })

    const result = await listPurchases({ page: 1, limit: 10 })
    expect(result.data.length).toBeGreaterThanOrEqual(2)
  })

  // ── حذف فاتورة شراء ─────────────────────────────────
  it('INT-P10: should delete a purchase', async () => {
    const { createPurchase, deletePurchase, getPurchaseById } = await import('../../src/server/modules/purchases/purchases.service')

    const purchase = await createPurchase({
      supplier_id: 1,
      items: [{ product_id: 1, quantity: 1, purchase_price: 100 }],
      paid_amount: 100,
    })

    await deletePurchase(purchase.id)
    await expect(getPurchaseById(purchase.id)).rejects.toThrow()
  })
})
