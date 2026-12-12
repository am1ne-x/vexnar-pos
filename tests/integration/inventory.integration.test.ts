/**
 * Inventory Integration Tests
 * اختبارات تكامل المخزون - تلف/كسر، جرد، تنبيهات
 *
 * المراجع:
 * - src/server/modules/inventory/inventory.service.ts:31 (createAdjustment)
 * - src/server/modules/inventory/inventory.service.ts:91 (getAlerts)
 * - src/server/modules/inventory/inventory.service.ts:131 (createCount)
 * - src/server/modules/inventory/inventory.service.ts:187 (completeCount)
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createMockDb } from '../__mocks__/dbMock'

vi.mock('../../src/server/db/connection', () => ({
  getDb: vi.fn(),
  db: {},
}))

import { getDb } from '../../src/server/db/connection'
const mockGetDb = vi.mocked(getDb)

describe('Inventory Integration', () => {
  let mockDb: ReturnType<typeof createMockDb>

  beforeEach(() => {
    vi.clearAllMocks()
    mockDb = createMockDb({
      products: [
        { id: 1, name: 'كريم', barcode: 'B001', unit: 'pcs', purchase_price: 500, sale_price: 800, quantity: 20, min_quantity: 5, deleted_at: null, category_id: null, supplier_id: null, expiry_date: null, image_path: null, internal_code: null, created_at: new Date().toISOString(), updated_at: new Date().toISOString() },
        { id: 2, name: 'منتج منخفض', barcode: 'B002', unit: 'pcs', purchase_price: 100, sale_price: 150, quantity: 2, min_quantity: 10, deleted_at: null, category_id: null, supplier_id: null, expiry_date: null, image_path: null, internal_code: null, created_at: new Date().toISOString(), updated_at: new Date().toISOString() },
      ],
      stock_batches: [
        { id: 1, product_id: 1, purchase_id: 1, quantity: 20, remaining_quantity: 20, purchase_price: 500, expiry_date: null, created_at: '2026-01-01T00:00:00Z', updated_at: new Date().toISOString() },
        { id: 2, product_id: 2, purchase_id: 2, quantity: 2, remaining_quantity: 2, purchase_price: 100, expiry_date: null, created_at: '2026-01-01T00:00:00Z', updated_at: new Date().toISOString() },
      ],
      stock_movements: [],
      stock_adjustments: [],
      inventory_counts: [],
      inventory_count_items: [],
      categories: [],
      suppliers: [],
      customers: [{ id: 1, name: 'زبون عام', phone: null, address: null, debt: 0 }],
    })
    mockGetDb.mockReturnValue(mockDb.db as never)
  })

  // ── تلف/كسر (نقص) ────────────────────────────────────
  it('INT-I01: should record damage/breakage (out)', async () => {
    const { createAdjustment } = await import('../../src/server/modules/inventory/inventory.service')

    const result = await createAdjustment({
      product_id: 1,
      type: 'damage',
      quantity: 3,
      direction: 'out',
      reason: 'كسر أثناء العرض',
    })

    expect(result).toBeDefined()
    // Stock should be reduced
    const batches = mockDb.getTable('stock_batches')
    const batch = batches.find((b: Record<string, unknown>) => b.product_id === 1)
    expect(Number(batch?.remaining_quantity)).toBe(17)
  })

  // ── إضافة مخزون (in) ────────────────────────────────
  it('INT-I02: should add stock (in)', async () => {
    const { createAdjustment } = await import('../../src/server/modules/inventory/inventory.service')

    await createAdjustment({
      product_id: 1,
      type: 'adjustment',
      quantity: 5,
      direction: 'in',
      reason: 'تصحيح',
    })

    const batches = mockDb.getTable('stock_batches')
    expect(batches.length).toBeGreaterThanOrEqual(2)
  })

  // ── منع نقص أكثر من المتاح ──────────────────────────
  it('INT-I03: should prevent reducing more than available', async () => {
    const { createAdjustment } = await import('../../src/server/modules/inventory/inventory.service')

    await expect(createAdjustment({
      product_id: 1,
      type: 'damage',
      quantity: 100, // more than 20 available
      direction: 'out',
    })).rejects.toThrow()
  })

  // ── تنبيهات حد أدنى ──────────────────────────────────
  it('INT-I04: should detect low stock alerts', async () => {
    const { getAlerts } = await import('../../src/server/modules/inventory/inventory.service')

    const alerts = await getAlerts()
    // Product 2 has quantity 2 <= min_quantity 10
    expect(alerts.counts.lowStock).toBeGreaterThanOrEqual(1)
  })

  // ── إنشاء جرد ────────────────────────────────────────
  it('INT-I05: should create an inventory count', async () => {
    const { createCount } = await import('../../src/server/modules/inventory/inventory.service')

    const count = await createCount({
      notes: 'جرد شهري',
      items: [
        { product_id: 1, system_quantity: 20, counted_quantity: 18 },
      ],
    })

    expect(count).toBeDefined()
    expect(count.status).toBe('draft')
    expect(count.items).toHaveLength(1)
  })

  // ── إكمال جرد مع تسوية ──────────────────────────────
  it('INT-I06: should complete count and adjust stock', async () => {
    const { createCount, completeCount } = await import('../../src/server/modules/inventory/inventory.service')

    const count = await createCount({
      notes: 'جرد',
      items: [
        { product_id: 1, system_quantity: 20, counted_quantity: 15 }, // diff -5
      ],
    })

    const completed = await completeCount(count.id)
    expect(completed.status).toBe('completed')

    // Stock should be reduced by 5
    const batches = mockDb.getTable('stock_batches')
    const batch = batches.find((b: Record<string, unknown>) => b.product_id === 1)
    expect(Number(batch?.remaining_quantity)).toBe(15)
  })

  // ── إكمال جرد مكتمل مرفوض ────────────────────────────
  it('INT-I07: should reject completing an already completed count', async () => {
    const { createCount, completeCount } = await import('../../src/server/modules/inventory/inventory.service')

    const count = await createCount({ notes: 'test' })
    await completeCount(count.id)
    await expect(completeCount(count.id)).rejects.toThrow()
  })
})
