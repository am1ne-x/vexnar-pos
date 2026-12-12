/**
 * Products Integration Tests
 * اختبارات تكامل المنتجات - إضافة، تعديل، بحث، barcode
 *
 * المراجع:
 * - src/server/modules/products/products.service.ts:91 (createProduct)
 * - src/server/modules/products/products.service.ts:154 (updateProduct)
 * - src/server/modules/products/products.service.ts:80 (getByBarcode)
 * - src/server/modules/products/products.service.ts:187 (softDeleteProduct)
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createMockDb } from '../__mocks__/dbMock'

// Mock getDb before importing service
vi.mock('../../src/server/db/connection', () => ({
  getDb: vi.fn(),
  db: {},
}))

import { getDb } from '../../src/server/db/connection'
const mockGetDb = vi.mocked(getDb)

describe('Products Integration', () => {
  let mockDb: ReturnType<typeof createMockDb>

  beforeEach(() => {
    vi.clearAllMocks()
    mockDb = createMockDb({
      products: [],
      categories: [{ id: 1, name: 'تجميل' }],
      suppliers: [{ id: 1, name: 'مورد تجريبي' }],
      stock_batches: [],
      stock_movements: [],
    })
    mockGetDb.mockReturnValue(mockDb.db as never)
  })

  // ── إضافة منتج ──────────────────────────────────────
  it('INT-01: should create a new product', async () => {
    const { createProduct } = await import('../../src/server/modules/products/products.service')
    const result = await createProduct({
      name: 'كريم مرطب',
      barcode: 'BAR001',
      unit: 'pcs',
      purchase_price: 500,
      sale_price: 800,
      min_quantity: 5,
    })

    expect(result).toBeDefined()
    expect(result.name).toBe('كريم مرطب')
    expect(result.barcode).toBe('BAR001')
  })

  // ── تعديل منتج ──────────────────────────────────────
  it('INT-02: should update a product', async () => {
    const { createProduct, updateProduct } = await import('../../src/server/modules/products/products.service')

    // Create first
    const created = await createProduct({
      name: 'شامبو',
      barcode: 'BAR002',
      unit: 'pcs',
      purchase_price: 300,
      sale_price: 500,
      min_quantity: 2,
    })

    // Update
    const updated = await updateProduct(created.id, {
      sale_price: 600,
      name: 'شامبو م reformulated',
    })

    expect(updated.name).toBe('شامبو م reformulated')
    expect(updated.sale_price).toBe(600)
  })

  // ── بحث بـ barcode ──────────────────────────────────
  it('INT-03: should find product by barcode', async () => {
    const { createProduct, getByBarcode } = await import('../../src/server/modules/products/products.service')

    await createProduct({
      name: 'ماسكرا',
      barcode: '987654321',
      unit: 'pcs',
      purchase_price: 200,
      sale_price: 350,
      min_quantity: 0,
    })

    const found = await getByBarcode('987654321')
    expect(found.name).toBe('ماسكرا')
    expect(found.barcode).toBe('987654321')
  })

  // ── بحث barcode غير موجود ──────────────────────────
  it('INT-04: should throw for non-existent barcode', async () => {
    const { getByBarcode } = await import('../../src/server/modules/products/products.service')
    await expect(getByBarcode('NONEXISTENT')).rejects.toThrow('المنتج غير موجود')
  })

  // ── منع barcode مكرر ────────────────────────────────
  it('INT-05: should reject duplicate barcode', async () => {
    const { createProduct } = await import('../../src/server/modules/products/products.service')

    await createProduct({
      name: 'منتج أ',
      barcode: 'DUP001',
      unit: 'pcs',
      purchase_price: 100,
      sale_price: 150,
      min_quantity: 0,
    })

    await expect(createProduct({
      name: 'منتج ب',
      barcode: 'DUP001',
      unit: 'pcs',
      purchase_price: 100,
      sale_price: 150,
      min_quantity: 0,
    })).rejects.toThrow('هذا الباركود مستخدم بالفعل لمنتج آخر')
  })

  // ── Soft Delete ─────────────────────────────────────
  it('INT-06: should soft delete a product', async () => {
    const { createProduct, softDeleteProduct } = await import('../../src/server/modules/products/products.service')

    const created = await createProduct({
      name: 'منتج للحذف',
      unit: 'pcs',
      purchase_price: 100,
      sale_price: 150,
      min_quantity: 0,
    })

    await softDeleteProduct(created.id)

    const { getProductById } = await import('../../src/server/modules/products/products.service')
    await expect(getProductById(created.id)).rejects.toThrow()
  })

  // ── رصيد افتتاحي ────────────────────────────────────
  it('INT-07: should create initial stock batch when quantity > 0', async () => {
    const { createProduct } = await import('../../src/server/modules/products/products.service')

    const created = await createProduct({
      name: 'منتج برصيد',
      unit: 'pcs',
      purchase_price: 100,
      sale_price: 150,
      min_quantity: 0,
      quantity: 50,
    })

    expect(created.quantity).toBe(50)
    // Check batch was created
    const batches = mockDb.getTable('stock_batches')
    expect(batches.length).toBe(1)
    expect(batches[0].remaining_quantity).toBe(50)
  })

  // ── وحدات مختلفة ────────────────────────────────────
  it('INT-08: should accept different units (kg, g, L, mL)', async () => {
    const { createProduct } = await import('../../src/server/modules/products/products.service')

    const units = ['pcs', 'kg', 'mL'] as const
    for (const unit of units) {
      const p = await createProduct({
        name: `منتج ${unit}`,
        unit,
        purchase_price: 100,
        sale_price: 150,
        min_quantity: 0,
      })
      expect(p.unit).toBe(unit)
    }
  })

  // ── قائمة المنتجات مع ترقيم ─────────────────────────
  it('INT-09: should list products with pagination', async () => {
    const { createProduct, listProducts } = await import('../../src/server/modules/products/products.service')

    await createProduct({ name: 'كريم ترطيب', unit: 'pcs', purchase_price: 100, sale_price: 150, min_quantity: 0 })
    await createProduct({ name: 'شامبو', unit: 'pcs', purchase_price: 200, sale_price: 300, min_quantity: 0 })

    const result = await listProducts({ page: 1, limit: 10 })
    expect(result.data.length).toBeGreaterThanOrEqual(2)
    expect(result.pagination.total).toBeGreaterThanOrEqual(2)
  })

  // ── استعادة منتج محذوف ──────────────────────────────
  it('INT-10: should restore a soft-deleted product', async () => {
    const { createProduct, softDeleteProduct, restoreProduct, getProductById } = await import('../../src/server/modules/products/products.service')

    const created = await createProduct({ name: 'منتج للاستعادة', unit: 'pcs', purchase_price: 100, sale_price: 150, min_quantity: 0 })
    await softDeleteProduct(created.id)

    const restored = await restoreProduct(created.id)
    expect(restored.deleted_at).toBeNull()
    // Now getProductById should work
    const p = await getProductById(created.id)
    expect(p.name).toBe('منتج للاستعادة')
  })

  // ── حذف نهائي محظور عند الارتباط ────────────────────
  it('INT-11: should prevent hard delete when product is linked to sales', async () => {
    const { createProduct, hardDeleteProduct } = await import('../../src/server/modules/products/products.service')

    const created = await createProduct({ name: 'منتج مرتبط', unit: 'pcs', purchase_price: 100, sale_price: 150, min_quantity: 0 })

    // Seed a sale_item linking to this product
    mockDb.seedTable('sale_items', [{ id: 1, sale_id: 1, product_id: created.id, quantity: 1, unit_price: 150, total: 150, purchase_price: 100, profit: 50 }])

    await expect(hardDeleteProduct(created.id)).rejects.toThrow()
  })

  // ── تنبيهات مخزون منخفض ─────────────────────────────
  it('INT-12: should detect low stock products', async () => {
    const { createProduct, getLowStock } = await import('../../src/server/modules/products/products.service')

    await createProduct({ name: 'منتج منخفض', unit: 'pcs', purchase_price: 100, sale_price: 150, min_quantity: 10, quantity: 5 })

    const low = await getLowStock()
    expect(low.length).toBeGreaterThanOrEqual(1)
    expect(low[0].name).toBe('منتج منخفض')
  })

  // ── تنبيهات انتهاء الصلاحية ─────────────────────────
  it('INT-13: should detect expiring products', async () => {
    const { createProduct, getExpiryAlerts } = await import('../../src/server/modules/products/products.service')

    await createProduct({ name: 'منتج قريب الصلاحية', unit: 'pcs', purchase_price: 100, sale_price: 150, min_quantity: 0, quantity: 10, expiry_date: new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10) })

    const alerts = await getExpiryAlerts(7)
    expect(alerts.length).toBeGreaterThanOrEqual(1)
  })

  // ── حقول التفاصيل الجديدة (brand/model/description/notes/location) ──
  it('INT-14: should save and update new detail fields', async () => {
    const { createProduct, updateProduct, getProductById } = await import('../../src/server/modules/products/products.service')

    const created = await createProduct({
      name: 'شوكولاتة سنكرز', unit: 'pcs', purchase_price: 70, sale_price: 100, min_quantity: 5,
      brand: 'Mars', model: 'سنكرز', description: 'وصف', notes: 'ملاحظة', location: 'الرف A1',
    })
    expect(created.brand).toBe('Mars')
    expect(created.location).toBe('الرف A1')

    const updated = await updateProduct(created.id, { brand: 'Mars Updated', location: null } as never)
    expect(updated.brand).toBe('Mars Updated')

    const fetched = await getProductById(created.id)
    expect(fetched.model).toBe('سنكرز')
    expect(fetched.notes).toBe('ملاحظة')
  })

  // ── فهرس نقطة البيع يحمل سعر الشراء (لحساب الربح التقديري) ──
  it('INT-15: product index includes purchase_price for POS profit estimates', async () => {
    const { createProduct, listProductIndex } = await import('../../src/server/modules/products/products.service')

    await createProduct({
      name: 'علبة اختبار',
      unit: 'pack',
      pack_size: 20,
      piece_price: 30,
      purchase_price: 200,
      sale_price: 300,
      min_quantity: 0,
      quantity: 2,
    })

    const index = await listProductIndex()
    const row = index.find((p) => p.name === 'علبة اختبار')
    expect(row).toBeDefined()
    // بدون سعر الشراء كانت نقطة البيع تحسب تكلفة الحبة = 0 وربحها = 30
    expect(Number(row?.purchase_price)).toBe(200)
    expect(Number(row?.piece_price)).toBe(30)
    expect(Number(row?.pack_size)).toBe(20)
  })
})
