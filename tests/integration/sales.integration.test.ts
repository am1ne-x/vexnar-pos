/**
 * Sales Integration Tests
 * اختبارات تكامل المبيعات - بيع، منع بيع فوق المخزون، منع منتهي الصلاحية، تعليق فاتورة
 *
 * المراجع:
 * - src/server/modules/sales/sales.service.ts:49 (createSale)
 * - src/server/modules/sales/sales.service.ts:188 (returnSale)
 * - src/server/modules/sales/sales.service.ts:276 (holdSale)
 * - src/server/utils/fifo.ts:50 (consumeFIFO)
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createMockDb } from '../__mocks__/dbMock'

vi.mock('../../src/server/db/connection', () => ({
  getDb: vi.fn(),
  db: {},
}))

import { getDb } from '../../src/server/db/connection'
const mockGetDb = vi.mocked(getDb)

describe('Sales Integration', () => {
  let mockDb: ReturnType<typeof createMockDb>

  beforeEach(() => {
    vi.clearAllMocks()
    mockDb = createMockDb({
      products: [
        { id: 1, name: 'كريم', barcode: 'B001', unit: 'pcs', purchase_price: 500, sale_price: 800, quantity: 20, min_quantity: 5, deleted_at: null, category_id: null, supplier_id: null, expiry_date: null, image_path: null, internal_code: null, created_at: new Date().toISOString(), updated_at: new Date().toISOString() },
        { id: 2, name: 'شامبو', barcode: 'B002', unit: 'pcs', purchase_price: 300, sale_price: 500, quantity: 10, min_quantity: 3, deleted_at: null, category_id: null, supplier_id: null, expiry_date: null, image_path: null, internal_code: null, created_at: new Date().toISOString(), updated_at: new Date().toISOString() },
        { id: 3, name: 'منتهي', barcode: 'B003', unit: 'pcs', purchase_price: 200, sale_price: 300, quantity: 5, min_quantity: 0, deleted_at: null, category_id: null, supplier_id: null, expiry_date: '2020-01-01', image_path: null, internal_code: null, created_at: new Date().toISOString(), updated_at: new Date().toISOString() },
        // منتج علبة/حبة: علبة = 20 حبة، سعر شراء العلبة 200 (10 للحبة)، سعر الحبة يختاره صاحب المحل = 30
        { id: 4, name: 'افراز', barcode: 'B004', unit: 'pack', pack_size: 20, piece_price: 30, purchase_price: 200, sale_price: 300, quantity: 200, min_quantity: 0, deleted_at: null, category_id: null, supplier_id: null, expiry_date: null, image_path: null, internal_code: null, created_at: new Date().toISOString(), updated_at: new Date().toISOString() },
        // نفس المنتج لكن دون سعر حبة محدد → يُشتق تلقائياً = 300 ÷ 20 = 15
        { id: 5, name: 'افراز بدون سعر حبة', barcode: 'B005', unit: 'pack', pack_size: 20, piece_price: null, purchase_price: 200, sale_price: 300, quantity: 100, min_quantity: 0, deleted_at: null, category_id: null, supplier_id: null, expiry_date: null, image_path: null, internal_code: null, created_at: new Date().toISOString(), updated_at: new Date().toISOString() },
      ],
      stock_batches: [
        { id: 1, product_id: 1, purchase_id: 1, quantity: 20, remaining_quantity: 20, purchase_price: 500, expiry_date: null, created_at: '2026-01-01T00:00:00Z', updated_at: new Date().toISOString() },
        { id: 2, product_id: 2, purchase_id: 2, quantity: 10, remaining_quantity: 10, purchase_price: 300, expiry_date: null, created_at: '2026-01-01T00:00:00Z', updated_at: new Date().toISOString() },
        { id: 3, product_id: 3, purchase_id: 3, quantity: 5, remaining_quantity: 5, purchase_price: 200, expiry_date: '2020-01-01', created_at: '2026-01-01T00:00:00Z', updated_at: new Date().toISOString() },
        { id: 4, product_id: 4, purchase_id: null, quantity: 200, remaining_quantity: 200, purchase_price: 10, expiry_date: null, created_at: '2026-01-01T00:00:00Z', updated_at: new Date().toISOString() },
        { id: 5, product_id: 5, purchase_id: null, quantity: 100, remaining_quantity: 100, purchase_price: 10, expiry_date: null, created_at: '2026-01-01T00:00:00Z', updated_at: new Date().toISOString() },
      ],
      stock_movements: [],
      categories: [],
      suppliers: [{ id: 1, name: 'مورد', phone: null, address: null, debt: 0 }],
      customers: [{ id: 1, name: 'زبون عام', phone: null, address: null, debt: 0 }, { id: 2, name: 'سارة', phone: '0555', address: null, debt: 0 }],
      sales: [],
      sale_items: [],
      invoice_counter: [{ type: 'sale', next_val: 1, year: new Date().getFullYear(), updated_at: new Date().toISOString() }],
      held_sales: [],
      held_sale_items: [],
      returns: [],
      return_items: [],
      customer_payments: [],
    })
    mockGetDb.mockReturnValue(mockDb.db as never)
  })

  // ── وقت البيع يُسجَّل تلقائياً من ساعة التطبيق ───────
  it('INT-S18: saves sale timestamp automatically from the app clock', async () => {
    const { createSale } = await import('../../src/server/modules/sales/sales.service')

    const before = Date.now()
    const result = await createSale({
      customer_id: 1,
      items: [{ product_id: 1, quantity: 2 }],
      paid_amount: 1600,
    })
    const after = Date.now()

    const rows = mockDb.getTable('sales') as Array<Record<string, unknown>>
    const row = rows[rows.length - 1]
    const ts = row.created_at instanceof Date
      ? row.created_at.getTime()
      : new Date(String(row.created_at)).getTime()

    expect(ts).toBeGreaterThanOrEqual(before - 1000)
    expect(ts).toBeLessThanOrEqual(after + 1000)
    // النتيجة المعادة تحمل نفس الطابع الزمني
    const returned = result.created_at instanceof Date
      ? result.created_at.getTime()
      : new Date(String(result.created_at)).getTime()
    expect(returned).toBe(ts)
  })

  // ── بيع منتج واحد ──────────────────────────────────
  it('INT-S01: should sell a single product and reduce stock', async () => {
    const { createSale } = await import('../../src/server/modules/sales/sales.service')

    const result = await createSale({
      customer_id: 1,
      items: [{ product_id: 1, quantity: 2 }],
      paid_amount: 1600,
    })

    expect(result).toBeDefined()
    expect(result.items).toHaveLength(1)
    // Stock should be reduced
    const batches = mockDb.getTable('stock_batches')
    const batch = batches.find((b: Record<string, unknown>) => b.product_id === 1)
    expect(Number(batch?.remaining_quantity)).toBe(18)
  })

  // ── منتج يباع بالعلبة والحبة: ربح الحبة ─────────────
  it('INT-S19: pack product sold by piece uses the piece cost (200÷20=10) and the owner piece price', async () => {
    const { createSale } = await import('../../src/server/modules/sales/sales.service')

    const result = await createSale({
      customer_id: 1,
      items: [{ product_id: 4, quantity: 1, unit_price: 30, unit_factor: 1 }],
      paid_amount: 30,
    })

    const item = result.items[0]
    expect(Number(item.quantity)).toBe(1)
    expect(Number(item.unit_price)).toBe(30) // السعر الذي اختاره صاحب المحل
    expect(Number(item.purchase_price)).toBe(10) // 200 ÷ 20
    expect(Number(item.profit)).toBe(20) // 30 − 10
    expect(Number(result.profit)).toBe(20)
  })

  // ── منتج يباع بالعلبة: الخصم من المخزون بالحبة ──────
  it('INT-S22: a pack piece sale uses the configured piece_price and stores its unit metadata', async () => {
    const { createSale } = await import('../../src/server/modules/sales/sales.service')

    const result = await createSale({
      customer_id: 1,
      items: [{ product_id: 4, quantity: 1, unit_factor: 1, unit_name: 'حبة' }],
      paid_amount: 30,
    })

    const item = result.items[0]
    expect(Number(item.quantity)).toBe(1)
    expect(Number(item.unit_price)).toBe(30) // piece_price المضبوط في المنتج
    expect(Number(item.purchase_price)).toBe(10) // 200 ÷ 20
    expect(Number(item.profit)).toBe(20) // 30 - 10

    const row = mockDb.getTable('sale_items').find(
      (r: Record<string, unknown>) => Number(r.sale_id) === Number(result.id) && Number(r.product_id) === 4,
    )
    expect(row).toBeDefined()
    // الحبة المباعة يجب أن تُحفظ بوحدتها وسعرها الأصلي — لا كعلبة كاملة
    expect(row?.unit_name).toBe('حبة')
    expect(Number(row?.unit_factor)).toBe(1)
    expect(Number(row?.entered_quantity)).toBe(1)
    expect(Number(row?.entered_unit_price)).toBe(30)
  })

  it('INT-S20: selling one pack consumes 20 pieces and profits 300−200', async () => {
    const { createSale } = await import('../../src/server/modules/sales/sales.service')

    const result = await createSale({
      customer_id: 1,
      items: [{ product_id: 4, quantity: 1, unit_factor: 20, unit_price: 300 }],
      paid_amount: 300,
    })

    const item = result.items[0]
    expect(Number(item.quantity)).toBe(20) // الكمية الأساسية بالحبة
    expect(Number(item.purchase_price)).toBe(10)
    expect(Number(item.profit)).toBe(100) // 300 − 20×10
    expect(Number(result.profit)).toBe(100)

    const batch = mockDb.getTable('stock_batches').find((b: Record<string, unknown>) => b.product_id === 4)
    expect(Number(batch?.remaining_quantity)).toBe(180)
  })

  // ── سعر الحبة يُشتق من سعر العلبة عند عدم تحديده ────
  it('INT-S21: when piece_price is not set, a piece defaults to sale_price ÷ pack_size', async () => {
    const { createSale } = await import('../../src/server/modules/sales/sales.service')

    const result = await createSale({
      customer_id: 1,
      items: [{ product_id: 5, quantity: 1, unit_factor: 1 }],
      paid_amount: 15,
    })

    const item = result.items[0]
    expect(Number(item.unit_price)).toBe(15) // 300 ÷ 20، وليس 300
    expect(Number(item.total)).toBe(15)
    expect(Number(item.profit)).toBe(5) // 15 − 10
  })

  // ── بيع عدة منتجات ──────────────────────────────────
  it('INT-S02: should sell multiple products', async () => {
    const { createSale } = await import('../../src/server/modules/sales/sales.service')

    const result = await createSale({
      customer_id: 1,
      items: [
        { product_id: 1, quantity: 1 },
        { product_id: 2, quantity: 2 },
      ],
      paid_amount: 1800,
    })

    expect(result.items).toHaveLength(2)
    // Check both batches reduced
    const batches = mockDb.getTable('stock_batches')
    const b1 = batches.find((b: Record<string, unknown>) => b.product_id === 1)
    const b2 = batches.find((b: Record<string, unknown>) => b.product_id === 2)
    expect(Number(b1?.remaining_quantity)).toBe(19)
    expect(Number(b2?.remaining_quantity)).toBe(8)
  })

  // ── منع بيع كمية غير متوفرة ─────────────────────────
  it('INT-S03: should prevent selling more than available stock', async () => {
    const { createSale } = await import('../../src/server/modules/sales/sales.service')

    await expect(createSale({
      customer_id: 1,
      items: [{ product_id: 1, quantity: 100 }], // only 20 available
      paid_amount: 0,
    })).rejects.toThrow()
  })

  // ── منع بيع منتهي الصلاحية ──────────────────────────
  it('INT-S04: should prevent selling expired product', async () => {
    const { createSale } = await import('../../src/server/modules/sales/sales.service')

    await expect(createSale({
      customer_id: 1,
      items: [{ product_id: 3, quantity: 1 }],
      paid_amount: 0,
    })).rejects.toThrow()
  })

  // ── بيع دين (آجل) ──────────────────────────────────
  it('INT-S05: should create debt when paid < final amount', async () => {
    const { createSale } = await import('../../src/server/modules/sales/sales.service')

    await createSale({
      customer_id: 2,
      items: [{ product_id: 1, quantity: 2 }], // 1600
      paid_amount: 500,
    })

    const customers = mockDb.getTable('customers')
    const customer = customers.find((c: Record<string, unknown>) => c.id === 2)
    expect(Number(customer?.debt)).toBe(1100)
  })

  // ── تعليق فاتورة ────────────────────────────────────
  it('INT-S06: should hold a sale', async () => {
    const { holdSale } = await import('../../src/server/modules/sales/sales.service')

    const held = await holdSale({
      customer_id: 1,
      items: [{ product_id: 1, quantity: 3, unit_price: 800 }],
      notes: 'الزبون عاد بعد قليل',
    })

    expect(held).toBeDefined()
    const heldSales = mockDb.getTable('held_sales')
    expect(heldSales.length).toBe(1)
  })

  // ── مرتجع كامل ──────────────────────────────────────
  it('INT-S07: should process a full return', async () => {
    const { createSale, returnSale } = await import('../../src/server/modules/sales/sales.service')

    // First sell
    const sale = await createSale({
      customer_id: 1,
      items: [{ product_id: 1, quantity: 5 }],
      paid_amount: 4000,
    })

    // Full return
    const ret = await returnSale(sale.id, {
      items: [{ product_id: 1, quantity: 5 }],
      reason: 'تالف',
    })

    expect(ret).toBeDefined()
    // Stock should be restored
    const batches = mockDb.getTable('stock_batches')
    const batch = batches.find((b: Record<string, unknown>) => b.product_id === 1 && Number(b.remaining_quantity) > 20)
    // We should have an extra batch from the return
    const returnBatch = batches.filter((b: Record<string, unknown>) => b.product_id === 1)
    expect(returnBatch.length).toBeGreaterThanOrEqual(2)
  })

  // ── مرتجع جزئي ──────────────────────────────────────
  it('INT-S08: should process a partial return', async () => {
    const { createSale, returnSale } = await import('../../src/server/modules/sales/sales.service')

    const sale = await createSale({
      customer_id: 1,
      items: [{ product_id: 1, quantity: 10 }],
      paid_amount: 8000,
    })

    // Return 3 out of 10
    const ret = await returnSale(sale.id, {
      items: [{ product_id: 1, quantity: 3 }],
    })

    expect(ret).toBeDefined()
  })

  // ── منع مرتجع يتجاوز المباع ──────────────────────────
  it('INT-S09: should prevent return exceeding sold quantity', async () => {
    const { createSale, returnSale } = await import('../../src/server/modules/sales/sales.service')

    const sale = await createSale({
      customer_id: 1,
      items: [{ product_id: 1, quantity: 2 }],
      paid_amount: 1600,
    })

    await expect(returnSale(sale.id, {
      items: [{ product_id: 1, quantity: 5 }], // more than sold
    })).rejects.toThrow()
  })

  // ── خصم على فاتورة ──────────────────────────────────
  it('INT-S10: should apply invoice discount', async () => {
    const { createSale } = await import('../../src/server/modules/sales/sales.service')

    const result = await createSale({
      customer_id: 1,
      items: [{ product_id: 1, quantity: 2 }], // 1600
      discount_type: 'amount',
      discount_value: 200,
      paid_amount: 1400,
    })

    expect(Number(result.final_amount)).toBe(1400)
  })

  // ── مبلغ إضافي فوق الإجمالي (مثال: 1600 − 200 + 100 = 1500) ──
  it('INT-S14: should add extra amount on top of total', async () => {
    const { createSale } = await import('../../src/server/modules/sales/sales.service')

    const result = await createSale({
      customer_id: 1,
      items: [{ product_id: 1, quantity: 2 }], // 1600
      discount_type: 'amount',
      discount_value: 200,
      extra_label: 'توصيل',
      extra_amount: 100,
      paid_amount: 1500,
    })

    expect(Number(result.final_amount)).toBe(1500)
    expect(Number(result.extra_amount)).toBe(100)
    // الربح = الصافي بعد خصم الفاتورة (1600−200) − التكلفة (1000) + المبلغ الإضافي (100) = 500
    // (الخصم على الفاتورة يقلل الربح — كان سابقاً يُحتسب 700 بتجاهل الخصم)
    expect(Number(result.profit)).toBe(500)
  })

  // ── جلب فاتورة بالمعرّف ─────────────────────────────
  it('INT-S11: should get a sale by id', async () => {
    const { createSale, getSaleById } = await import('../../src/server/modules/sales/sales.service')

    const sale = await createSale({
      customer_id: 1,
      items: [{ product_id: 1, quantity: 1 }],
      paid_amount: 800,
    })

    const fetched = await getSaleById(sale.id)
    expect(fetched.id).toBe(sale.id)
    expect(fetched.invoice_number).toBe(sale.invoice_number)
  })

  // ── قائمة الفواتير ──────────────────────────────────
  it('INT-S12: should list sales', async () => {
    const { createSale, listSales } = await import('../../src/server/modules/sales/sales.service')

    await createSale({ customer_id: 1, items: [{ product_id: 1, quantity: 1 }], paid_amount: 800 })
    await createSale({ customer_id: 1, items: [{ product_id: 2, quantity: 1 }], paid_amount: 500 })

    const result = await listSales({ page: 1, limit: 10 })
    expect(result.data.length).toBeGreaterThanOrEqual(2)
  })

  // ── حذف فاتورة معلّقة ──────────────────────────────
  it('INT-S13: should delete a held sale', async () => {
    const { holdSale, deleteHeldSale, listHeldSales } = await import('../../src/server/modules/sales/sales.service')

    const held = await holdSale({
      customer_id: 1,
      items: [{ product_id: 1, quantity: 1 }],
    })

    await deleteHeldSale(held.id)
    const remaining = await listHeldSales()
    expect(remaining.some((h: { id: number }) => h.id === held.id)).toBe(false)
  })

  // ══ مرتجع سريع بلا فاتورة (returnSaleQuick) ══════════════════
  it('INT-S14: should quick-return a product without an invoice and restore stock', async () => {
    const { returnSaleQuick } = await import('../../src/server/modules/sales/sales.service')

    const before = mockDb.getTable('stock_batches').filter((b: Record<string, unknown>) => b.product_id === 1).length

    const res = await returnSaleQuick({ items: [{ product_id: 1, quantity: 3 }], reason: 'تالف' })

    // بلا فاتورة ⇒ reference_id فارغ
    const ret = mockDb.getTable('returns').find((r: Record<string, unknown>) => r.id === res.id)
    expect(ret).toBeDefined()
    expect(ret!.reference_id).toBeNull()
    expect(Number(ret!.total_amount)).toBe(2400) // 3 × 800

    // سطر المرتجع بالسعر الحالي للمنتج
    const ri = mockDb.getTable('return_items').filter((r: Record<string, unknown>) => r.return_id === res.id)
    expect(ri.length).toBe(1)
    expect(Number(ri[0].quantity)).toBe(3)
    expect(Number(ri[0].unit_price)).toBe(800)

    // batch جديد للمخزون + حركة return_sale
    const after = mockDb.getTable('stock_batches').filter((b: Record<string, unknown>) => b.product_id === 1)
    expect(after.length).toBe(before + 1)
    const moves = mockDb.getTable('stock_movements').filter((m: Record<string, unknown>) => m.product_id === 1)
    expect(moves.some((m: Record<string, unknown>) => m.type === 'return_sale' && m.direction === 'in')).toBe(true)

    // الكمية المعروضة في المنتج ارتفعت
    const prod = mockDb.getTable('products').find((p: Record<string, unknown>) => p.id === 1)
    expect(Number(prod!.quantity)).toBe(23) // 20 + 3
  })

  it('INT-S14b: quick return uses the oldest FIFO batch cost, not the current product price', async () => {
    const { returnSaleQuick } = await import('../../src/server/modules/sales/sales.service')

    // السعر الحالي تغيّر إلى 900 بعد الشراء — التكلفة التاريخية (أقدم دفعة) هي 500
    const product = mockDb.getTable('products').find((p: Record<string, unknown>) => p.id === 1)!
    product.purchase_price = 900
    mockDb.getTable('stock_batches').push({
      id: 50, product_id: 1, purchase_id: 2, quantity: 5, remaining_quantity: 5,
      purchase_price: 700, expiry_date: null, created_at: '2026-06-01T00:00:00Z',
      updated_at: new Date().toISOString(),
    })

    await returnSaleQuick({ items: [{ product_id: 1, quantity: 1 }] })

    const restored = mockDb.getTable('stock_batches')
      .filter((b: Record<string, unknown>) => b.product_id === 1 && b.purchase_id === null)
      .pop()
    expect(restored).toBeDefined()
    expect(Number(restored!.purchase_price)).toBe(500)
  })

  it('INT-S14c: invoice profit equals the sum of line profits for rounded kg invoices', async () => {
    const { createSale } = await import('../../src/server/modules/sales/sales.service')

    mockDb.getTable('products').push({
      id: 10, name: 'منتج كيلو', barcode: 'KG-01', unit: 'kg', purchase_price: 40, sale_price: 100,
      quantity: 5, min_quantity: 0, deleted_at: null, category_id: null, supplier_id: null,
      expiry_date: null, image_path: null, internal_code: null, pack_size: 1, piece_price: null,
      created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
    })
    mockDb.getTable('stock_batches').push({
      id: 60, product_id: 10, purchase_id: null, quantity: 5, remaining_quantity: 5,
      purchase_price: 40, expiry_date: null, created_at: '2026-06-01T00:00:00Z',
    })

    const sale = await createSale({
      customer_id: 1,
      items: [{ product_id: 10, quantity: 2.25, unit_price: 60.5 }],
      paid_amount: 136,
    })

    expect(Number(sale.final_amount)).toBe(136)
    expect(Number(sale.items[0].profit)).toBe(46.13)
    expect(Number(sale.profit)).toBe(46.13)
  })

  it('INT-S15: should reject a quick return exceeding the available stock', async () => {
    const { returnSaleQuick } = await import('../../src/server/modules/sales/sales.service')

    // المتوفر للمنتج 2 هو 10
    await expect(returnSaleQuick({ items: [{ product_id: 2, quantity: 99 }] })).rejects.toThrow()

    // ولم يُسجَّل شيء
    expect(mockDb.getTable('returns').length).toBe(0)
    expect(mockDb.getTable('return_items').length).toBe(0)
  })

  it('INT-S16: should merge duplicate product lines into one movement', async () => {
    const { returnSaleQuick } = await import('../../src/server/modules/sales/sales.service')

    const res = await returnSaleQuick({
      items: [
        { product_id: 2, quantity: 2 },
        { product_id: 2, quantity: 3 },
      ],
    })

    const ri = mockDb.getTable('return_items').filter((r: Record<string, unknown>) => r.return_id === res.id)
    expect(ri.length).toBe(1)
    expect(Number(ri[0].quantity)).toBe(5)
    expect(res.restored?.length).toBe(1)
  })

  it('INT-S17: should reject an unknown product', async () => {
    const { returnSaleQuick } = await import('../../src/server/modules/sales/sales.service')
    await expect(returnSaleQuick({ items: [{ product_id: 9999, quantity: 1 }] })).rejects.toThrow()
  })
})
