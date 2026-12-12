/**
 * FIFO Lifecycle Integration Test
 * دورة حياة FIFO كاملة — إنشاء منتج → شراء → بيع → تغيير سعر الشراء → بيع عبر دفعتين → خسارة → مرتجع → تقييم
 *
 * يتحقق خطوة بخطوة من أن FIFO يعمل «أول ما يدخل يخرج أولاً» في التكلفة والربح والخسارة والمخزون.
 *
 * المراجع:
 * - src/server/utils/fifo.ts:50 (consumeFIFO)
 * - src/server/utils/fifo.ts:146 (restoreFIFO)
 * - src/server/modules/sales/sales.service.ts:250 (createSale)
 * - src/server/modules/purchases/purchases.service.ts:57 (createPurchase)
 * - src/server/modules/products/products.service.ts:197 (createProduct)
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createMockDb } from '../__mocks__/dbMock'

vi.mock('../../src/server/db/connection', () => ({
  getDb: vi.fn(),
  db: {},
}))

import { getDb } from '../../src/server/db/connection'
const mockGetDb = vi.mocked(getDb)

describe('FIFO Lifecycle', () => {
  let mockDb: ReturnType<typeof createMockDb>

  beforeEach(() => {
    vi.clearAllMocks()
    mockDb = createMockDb({
      products: [],
      categories: [],
      suppliers: [{ id: 1, name: 'مورد تجريبي', phone: null, address: null, debt: 0 }],
      customers: [{ id: 1, name: 'زبون عام', phone: null, address: null, debt: 0 }],
      stock_batches: [],
      stock_movements: [],
      sales: [],
      sale_items: [],
      purchases: [],
      purchase_items: [],
      returns: [],
      return_items: [],
      customer_payments: [],
      supplier_payments: [],
      invoice_counter: [
        { type: 'sale', next_val: 1, year: new Date().getFullYear(), updated_at: new Date().toISOString() },
        { type: 'purchase', next_val: 1, year: new Date().getFullYear(), updated_at: new Date().toISOString() },
      ],
    })
    mockGetDb.mockReturnValue(mockDb.db as never)
  })

  /** دفعات منتج معيّن مرتّبة بالمعرّف (تماثل ترتيب الإنشاء = ترتيب FIFO) */
  const batchesOf = (productId: number) =>
    mockDb
      .getTable('stock_batches')
      .filter((b: Record<string, unknown>) => Number(b.product_id) === productId)
      .sort((a: Record<string, unknown>, b: Record<string, unknown>) => Number(a.id) - Number(b.id))

  /** قيمة المخزون FIFO = مجموع remaining × purchase_price للدفعات المتبقية */
  const inventoryValue = (productId: number) =>
    mockDb
      .getTable('stock_batches')
      .filter((b: Record<string, unknown>) => Number(b.product_id) === productId && Number(b.remaining_quantity) > 0)
      .reduce((sum, b: Record<string, unknown>) => sum + Number(b.remaining_quantity) * Number(b.purchase_price), 0)

  it('LIFE-01: دورة حياة FIFO كاملة — ربح ثم خسارة مع مراقبة المخزون والدفعات', async () => {
    const { createProduct } = await import('../../src/server/modules/products/products.service')
    const { createPurchase } = await import('../../src/server/modules/purchases/purchases.service')
    const { createSale, returnSaleQuick } = await import('../../src/server/modules/sales/sales.service')

    // ── 1) إنشاء المنتج (سعر بيع 100) ─────────────────────────────
    const product = await createProduct({
      name: 'X',
      barcode: 'X1',
      unit: 'pcs',
      purchase_price: 0,
      sale_price: 100,
      min_quantity: 0,
    })
    expect(Number(product.quantity)).toBe(0)

    // ── 2) شراء الدفعة الأولى: 10 × 50 ────────────────────────────
    await createPurchase({
      supplier_id: 1,
      items: [{ product_id: product.id, quantity: 10, purchase_price: 50 }],
      paid_amount: 0,
    })
    let batches = batchesOf(product.id)
    expect(batches).toHaveLength(1)
    expect(Number(batches[0].remaining_quantity)).toBe(10)
    expect(Number(batches[0].purchase_price)).toBe(50)

    // ── 3) بيع 4 × 100: يستهلك 4 من الدفعة الأولى (COGS = 200) ────
    const sale1 = await createSale({
      customer_id: 1,
      items: [{ product_id: product.id, quantity: 4 }],
      paid_amount: 400,
    })
    expect(Number(sale1.final_amount)).toBe(400)
    expect(Number(sale1.profit)).toBe(200) // 400 − 200 = +200 ربح
    expect(sale1.fifoCosts[0]).toBe(200)
    batches = batchesOf(product.id)
    expect(Number(batches[0].remaining_quantity)).toBe(6)

    // ── 4) شراء الدفعة الثانية بسعر مختلف: 10 × 80 ────────────────
    await createPurchase({
      supplier_id: 1,
      items: [{ product_id: product.id, quantity: 10, purchase_price: 80 }],
      paid_amount: 0,
    })
    batches = batchesOf(product.id)
    expect(batches).toHaveLength(2)
    expect(Number(batches[0].remaining_quantity)).toBe(6) // الدفعة القديمة @50
    expect(Number(batches[1].remaining_quantity)).toBe(10) // الدفعة الجديدة @80

    // ── 5) بيع 8 × 100: يستهلك 6 من الدفعة الأولى + 2 من الثانية ──
    // COGS = 6×50 + 2×80 = 300 + 160 = 460 → يثبت «الأقدم أولاً»
    const sale2 = await createSale({
      customer_id: 1,
      items: [{ product_id: product.id, quantity: 8 }],
      paid_amount: 800,
    })
    expect(Number(sale2.final_amount)).toBe(800)
    expect(Number(sale2.profit)).toBe(340) // 800 − 460 = +340 ربح
    expect(sale2.fifoCosts[0]).toBe(460)
    batches = batchesOf(product.id)
    expect(Number(batches[0].remaining_quantity)).toBe(0) // الدفعة الأقدم نَفدت أولاً
    expect(Number(batches[1].remaining_quantity)).toBe(8) // الباقي كله من الأحدث @80

    // ── 6) بيع 2 بسعر 40 (أقل من التكلفة): خسارة ────────────────
    // COGS = 2×80 = 160، الإيراد 80 → −80 خسارة
    const sale3 = await createSale({
      customer_id: 1,
      items: [{ product_id: product.id, quantity: 2, unit_price: 40 }],
      paid_amount: 80,
    })
    expect(Number(sale3.final_amount)).toBe(80)
    expect(Number(sale3.profit)).toBe(-80) // 80 − 160 = −80 خسارة
    expect(sale3.fifoCosts[0]).toBe(160)
    batches = batchesOf(product.id)
    expect(Number(batches[1].remaining_quantity)).toBe(6)

    // ── 7) مرتجع سريع لوحدة واحدة: دفعة جديدة بتكلفة أقدم دفعة متاحة ──
    // أقدم دفعة متبقية = الدفعة الثانية @80 (الأولى نَفدت)
    const ret = await returnSaleQuick({ items: [{ product_id: product.id, quantity: 1 }] })
    expect(ret).toBeDefined()
    batches = batchesOf(product.id)
    expect(batches).toHaveLength(3)
    const restored = batches.find((b: Record<string, unknown>) => b.purchase_id === null && Number(b.quantity) === 1)
    expect(restored).toBeDefined()
    expect(Number(restored!.purchase_price)).toBe(80) // تكلفة أقدم دفعة متاحة، لا سعر المنتج الحالي
    // الكمية في بطاقة المنتج ارتفعت إلى 7 (6 + 1)
    const prodAfter = mockDb.getTable('products').find((p: Record<string, unknown>) => Number(p.id) === product.id)
    expect(Number(prodAfter!.quantity)).toBe(7)

    // ── 8) التقييم النهائي والتقارير ──────────────────────────────
    // قيمة المخزون = 6×80 + 1×80 = 560
    expect(inventoryValue(product.id)).toBe(560)
    // إجمالي الربح عبر الفواتير الثلاث = 200 + 340 − 80 = 460
    const sales = mockDb.getTable('sales')
    const totalProfit = sales.reduce((s, srow: Record<string, unknown>) => s + Number(srow.profit), 0)
    expect(totalProfit).toBe(460)
    const totalRevenue = sales.reduce((s, srow: Record<string, unknown>) => s + Number(srow.final_amount), 0)
    expect(totalRevenue).toBe(1280)
    // COGS = الإيراد − الربح = 1280 − 460 = 820 (اتساق مع تقرير الأرباح)
    expect(totalRevenue - totalProfit).toBe(820)
  })

  it('LIFE-02: تعديل فاتورة — يعيد البنود القديمة ثم يعيد استهلاك FIFO من الأقدم', async () => {
    const { createProduct } = await import('../../src/server/modules/products/products.service')
    const { createPurchase } = await import('../../src/server/modules/purchases/purchases.service')
    const { createSale, updateSale } = await import('../../src/server/modules/sales/sales.service')

    const product = await createProduct({
      name: 'Y',
      barcode: 'Y1',
      unit: 'pcs',
      purchase_price: 0,
      sale_price: 100,
      min_quantity: 0,
    })

    // دفعتان مختلفتان: الترتيب يجب أن يعتمد على created_at لا على id
    await createPurchase({
      supplier_id: 1,
      items: [{ product_id: product.id, quantity: 10, purchase_price: 50 }],
      paid_amount: 0,
    })
    await createPurchase({
      supplier_id: 1,
      items: [{ product_id: product.id, quantity: 10, purchase_price: 80 }],
      paid_amount: 0,
    })

    // بيع 5: COGS = 5×50 = 250، الربح = 500 − 250 = 250
    const sale = await createSale({
      customer_id: 1,
      items: [{ product_id: product.id, quantity: 5 }],
      paid_amount: 500,
    })
    expect(sale.fifoCosts[0]).toBe(250)
    expect(Number(sale.profit)).toBe(250)

    // تعديل الفاتورة إلى 8 وحدات: تُرجَع الـ5 القديمة كدفعة جديدة ثم يُستهلك 8 من الأقدم
    // COGS المتوقع = 5×50 (الدفعة الأولى) + 3×80 (الثانية) = 250 + 240 = 490
    const updated = await updateSale(sale.id, {
      customer_id: 1,
      items: [{ product_id: product.id, quantity: 8 }],
      paid_amount: 800,
    })
    expect(Number(updated.final_amount)).toBe(800)
    expect(Number(updated.profit)).toBe(310) // 800 − 490
    expect(updated.items).toHaveLength(1)
    expect(Number(updated.items[0].quantity)).toBe(8)
    expect(Number(updated.items[0].purchase_price)).toBe(61.25) // 490 / 8
    expect(Number(updated.items[0].profit)).toBe(310)

    const batches = batchesOf(product.id)
    // الدفعة الأولى نفدت، الثانية بقي منها 7، والدفعة المُستعادة 5 @50
    expect(Number(batches[0].remaining_quantity)).toBe(0)
    expect(Number(batches[1].remaining_quantity)).toBe(7)
    const restored = batches.find((b: Record<string, unknown>) => b.purchase_id === null && Number(b.remaining_quantity) === 5)
    expect(restored).toBeDefined()
    expect(Number(restored!.purchase_price)).toBe(50) // متوسط تكلفة البنود القديمة
    // إجمالي المخزون = 12، وقيمته = 7×80 + 5×50 = 810
    const prodAfter = mockDb.getTable('products').find((p: Record<string, unknown>) => Number(p.id) === product.id)
    expect(Number(prodAfter!.quantity)).toBe(12)
    expect(inventoryValue(product.id)).toBe(810)
  })

  it('LIFE-03: بيع بمخزون سالب — التكلفة البديلة والمخزون السالب', async () => {
    const { createProduct } = await import('../../src/server/modules/products/products.service')
    const { createSale } = await import('../../src/server/modules/sales/sales.service')

    const product = await createProduct({
      name: 'Z',
      barcode: 'Z1',
      unit: 'pcs',
      purchase_price: 60,
      sale_price: 100,
      min_quantity: 0,
    })
    expect(batchesOf(product.id)).toHaveLength(0)

    // تفعيل السماح بالبيع بمخزون غير كافٍ في إعدادات المبيعات
    mockDb.seedTable('settings', [{ id: 1, key: 'sales_allow_negative_stock', value: 'true' }])

    // بيع 5 بلا رصيد: التكلفة البديلة = purchase_price 60 → COGS = 300
    const sale = await createSale({
      customer_id: 1,
      items: [{ product_id: product.id, quantity: 5 }],
      paid_amount: 500,
    })
    expect(Number(sale.final_amount)).toBe(500)
    expect(sale.fifoCosts[0]).toBe(300)
    expect(Number(sale.profit)).toBe(200) // 500 − 300

    // لا دفعات، والمخزون أصبح سالباً 5 (applyUncoveredStock)
    expect(batchesOf(product.id)).toHaveLength(0)
    const prodAfter = mockDb.getTable('products').find((p: Record<string, unknown>) => Number(p.id) === product.id)
    expect(Number(prodAfter!.quantity)).toBe(-5)
    expect(Number(sale.items[0].purchase_price)).toBe(60)
  })

  it('LIFE-04: الترتيب حسب created_at لا حسب ترتيب الإدخال (id)', async () => {
    const { createProduct } = await import('../../src/server/modules/products/products.service')
    const { createPurchase } = await import('../../src/server/modules/purchases/purchases.service')
    const { createSale } = await import('../../src/server/modules/sales/sales.service')

    const product = await createProduct({
      name: 'W',
      barcode: 'W1',
      unit: 'pcs',
      purchase_price: 0,
      sale_price: 100,
      min_quantity: 0,
    })

    // أُدخلت أولاً (id أصغر) لكن تاريخها لاحق → ليست الأقدم في FIFO.
    // تاريخ الفاتورة أصبح تلقائياً، لذا نضبط created_at مباشرة في قاعدة الاختبار.
    await createPurchase({
      supplier_id: 1,
      items: [{ product_id: product.id, quantity: 10, purchase_price: 80 }],
      paid_amount: 0,
    })
    const newerBatch = mockDb.getTable('stock_batches')
      .find((b: Record<string, unknown>) => Number(b.purchase_price) === 80)
    expect(newerBatch).toBeDefined()
    newerBatch!.created_at = '2026-02-01T00:00:00Z'

    // أُدخلت ثانياً (id أكبر) لكن تاريخها أقدم → هي الأولى في FIFO
    await createPurchase({
      supplier_id: 1,
      items: [{ product_id: product.id, quantity: 10, purchase_price: 50 }],
      paid_amount: 0,
    })
    const olderBatch = mockDb.getTable('stock_batches')
      .find((b: Record<string, unknown>) => Number(b.purchase_price) === 50)
    expect(olderBatch).toBeDefined()
    olderBatch!.created_at = '2026-01-01T00:00:00Z'

    // بيع 5 بسعر 100: يجب سحبها من دفعة 2026-01-01 (@50) رغم أن idها أكبر
    const sale = await createSale({
      customer_id: 1,
      items: [{ product_id: product.id, quantity: 5 }],
      paid_amount: 500,
    })
    expect(sale.fifoCosts[0]).toBe(250) // 5×50 وليس 5×80
    expect(Number(sale.profit)).toBe(250) // 500 − 250
    expect(Number(sale.items[0].purchase_price)).toBe(50)

    // الدفعة @80 (id 1) سليمة 10، والدفعة @50 (id 2) بقي منها 5
    const batches = batchesOf(product.id)
    expect(Number(batches[0].purchase_price)).toBe(80)
    expect(Number(batches[0].remaining_quantity)).toBe(10)
    expect(Number(batches[1].purchase_price)).toBe(50)
    expect(Number(batches[1].remaining_quantity)).toBe(5)
    expect(inventoryValue(product.id)).toBe(1050) // 10×80 + 5×50
  })
})
