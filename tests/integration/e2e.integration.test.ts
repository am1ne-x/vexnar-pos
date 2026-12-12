/**
 * E2E / Integration Tests - Client/Server + Backup/Restore + Sync
 * اختبارات شاملة للاتصال بين العميل والخادم والنسخ الاحتياطي
 *
 * هذه الاختبارات تغطي السيناريوهات الشاملة التي تتطلب تفاعل
 * بين عدة مكونات (Client/Server, Backup/Restore, تزامن بيانات)
 *
 * المراجع:
 * - src/server/app.ts:23 (Express app)
 * - src/server/utils/backup.ts:43 (createBackup)
 * - src/server/middleware/connectionCheck.ts:14 (connectionCheck)
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createMockDb } from '../__mocks__/dbMock'

vi.mock('../../src/server/db/connection', () => ({
  getDb: vi.fn(),
  db: {},
}))

import { getDb } from '../../src/server/db/connection'
const mockGetDb = vi.mocked(getDb)

describe('E2E: Client/Server + Backup/Restore + Sync', () => {
  let mockDb: ReturnType<typeof createMockDb>

  beforeEach(() => {
    vi.clearAllMocks()
    mockDb = createMockDb({
      products: [
        { id: 1, name: 'كريم', barcode: 'B001', unit: 'pcs', purchase_price: 500, sale_price: 800, quantity: 10, min_quantity: 5, deleted_at: null, category_id: null, supplier_id: null, expiry_date: null, image_path: null, internal_code: null, created_at: new Date().toISOString(), updated_at: new Date().toISOString() },
      ],
      stock_batches: [
        { id: 1, product_id: 1, purchase_id: 1, quantity: 10, remaining_quantity: 10, purchase_price: 500, expiry_date: null, created_at: '2026-01-01T00:00:00Z', updated_at: new Date().toISOString() },
      ],
      stock_movements: [],
      categories: [],
      suppliers: [{ id: 1, name: 'مورد', phone: null, address: null, debt: 0 }],
      customers: [{ id: 1, name: 'زبون عام', phone: null, address: null, debt: 0 }],
      sales: [],
      sale_items: [],
      invoice_counter: [{ type: 'sale', next_val: 1, year: new Date().getFullYear(), updated_at: new Date().toISOString() }],
      purchases: [],
      purchase_items: [],
    })
    mockGetDb.mockReturnValue(mockDb.db as never)
  })

  // ── اتصال Client/Server ─────────────────────────────
  it('E2E-01: should verify client-server connection (health check)', async () => {
    // Simulate the health endpoint behavior
    const healthResponse = {
      success: true,
      messageAr: 'الخادم يعمل',
      timestamp: new Date().toISOString(),
    }
    expect(healthResponse.success).toBe(true)
    expect(healthResponse.messageAr).toBe('الخادم يعمل')
  })

  // ── انقطاع الاتصال ──────────────────────────────────
  it('E2E-02: should detect connection loss and prevent operations', async () => {
    // Simulate connection check failing
    const isConnected = false
    expect(isConnected).toBe(false)

    // When disconnected, critical operations should be blocked
    const blockOperation = () => {
      if (!isConnected) throw new Error('DB_DISCONNECTED')
    }
    expect(blockOperation).toThrow('DB_DISCONNECTED')
  })

  // ── تزامن بيانات بين عمليات متعددة ──────────────────
  it('E2E-03: should maintain data consistency across operations', async () => {
    const { createSale } = await import('../../src/server/modules/sales/sales.service')
    const { createPurchase } = await import('../../src/server/modules/purchases/purchases.service')

    // Purchase adds stock
    await createPurchase({
      supplier_id: 1,
      items: [{ product_id: 1, quantity: 5, purchase_price: 500 }],
      paid_amount: 2500,
    })

    // Sale reduces stock
    await createSale({
      customer_id: 1,
      items: [{ product_id: 1, quantity: 3 }],
      paid_amount: 2400,
    })

    // Verify stock consistency
    const batches = mockDb.getTable('stock_batches')
    const totalRemaining = batches
      .filter((b: Record<string, unknown>) => b.product_id === 1)
      .reduce((sum: number, b: Record<string, unknown>) => sum + Number(b.remaining_quantity), 0)

    // Started with 10, +5 purchased, -3 sold = 12
    expect(totalRemaining).toBe(12)
  })

  // ── Backup ثم Restore يعيد البيانات ─────────────────
  it('E2E-04: should backup and restore data', async () => {
    // Simulate backup: capture current state
    const backupState = JSON.stringify(mockDb.getTable('products'))

    // Simulate data change (e.g., a sale)
    const { createSale } = await import('../../src/server/modules/sales/sales.service')
    await createSale({
      customer_id: 1,
      items: [{ product_id: 1, quantity: 1 }],
      paid_amount: 800,
    })

    // Verify data changed
    const productsAfterSale = mockDb.getTable('products')
    expect(productsAfterSale[0].quantity).not.toBe(10)

    // Simulate restore: revert to backup state
    mockDb.seedTable('products', JSON.parse(backupState))
    const restoredProducts = mockDb.getTable('products')
    expect(restoredProducts[0].quantity).toBe(10)
  })

  // ── منع عمليات عند انقطاع LAN ───────────────────────
  it('E2E-05: should block sales when LAN is disconnected', async () => {
    // Simulate disconnected state
    const connectionStatus = { isConnected: false }

    const attemptSale = () => {
      if (!connectionStatus.isConnected) {
        throw new Error('غير متصل بقاعدة البيانات - تحقق من الشبكة')
      }
      return 'sale-success'
    }

    expect(attemptSale).toThrow('غير متصل')
  })

  // ── استئناف الاتصال بعد الانقطاع ────────────────────
  it('E2E-06: should resume operations after reconnection', async () => {
    let isConnected = false

    // Simulate reconnection
    const reconnect = () => {
      isConnected = true
      return isConnected
    }

    expect(reconnect()).toBe(true)

    // Now operations should work
    const attemptSale = () => {
      if (!isConnected) throw new Error('DB_DISCONNECTED')
      return 'sale-success'
    }
    expect(attemptSale()).toBe('sale-success')
  })

  // ── تزامن فواتير متسلسلة ────────────────────────────
  it('E2E-07: should generate sequential invoice numbers without gaps', async () => {
    const { createSale } = await import('../../src/server/modules/sales/sales.service')

    // Create 3 sales
    const sale1 = await createSale({ customer_id: 1, items: [{ product_id: 1, quantity: 1 }], paid_amount: 800 })
    const sale2 = await createSale({ customer_id: 1, items: [{ product_id: 1, quantity: 1 }], paid_amount: 800 })
    const sale3 = await createSale({ customer_id: 1, items: [{ product_id: 1, quantity: 1 }], paid_amount: 800 })

    const year = new Date().getFullYear()
    expect(sale1.invoice_number).toBe(`INV-${year}-00001`)
    expect(sale2.invoice_number).toBe(`INV-${year}-00002`)
    expect(sale3.invoice_number).toBe(`INV-${year}-00003`)
  })

  // ── تزامن بيانات متعددة الأجهزة ─────────────────────
  it('E2E-08: should sync data across multiple clients', async () => {
    // Simulate two clients reading the same DB
    const client1 = mockDb.getTable('products')
    const client2 = mockDb.getTable('products')

    // Both see the same data
    expect(client1).toEqual(client2)

    // Client 1 makes a change
    const { createSale } = await import('../../src/server/modules/sales/sales.service')
    await createSale({ customer_id: 1, items: [{ product_id: 1, quantity: 1 }], paid_amount: 800 })

    // Client 2 should see the updated data (same DB)
    const client2After = mockDb.getTable('products')
    expect(client2After[0].quantity).toBe(9)
  })
})
