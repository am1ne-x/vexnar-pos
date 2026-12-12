/**
 * Suppliers & Customers Integration Tests
 * اختبارات تكامل الموردين والزبائن - ديون ودفعات جزئية
 *
 * المراجع:
 * - src/server/modules/suppliers/suppliers.service.ts:75 (addPayment)
 * - src/server/modules/customers/customers.service.ts:71 (addPayment)
 * - src/server/modules/suppliers/suppliers.service.ts:59 (getStatement)
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createMockDb } from '../__mocks__/dbMock'

vi.mock('../../src/server/db/connection', () => ({
  getDb: vi.fn(),
  db: {},
}))

import { getDb } from '../../src/server/db/connection'
const mockGetDb = vi.mocked(getDb)

describe('Suppliers & Customers Integration', () => {
  let mockDb: ReturnType<typeof createMockDb>

  beforeEach(() => {
    vi.clearAllMocks()
    mockDb = createMockDb({
      suppliers: [
        { id: 1, name: 'مورد أ', phone: '0555', address: null, debt: 5000 },
        { id: 2, name: 'مورد ب', phone: null, address: null, debt: 0 },
      ],
      customers: [
        { id: 1, name: 'زبون عام', phone: null, address: null, debt: 0 },
        { id: 2, name: 'سارة', phone: '0666', address: null, debt: 3000 },
      ],
      purchases: [
        { id: 1, invoice_number: 'PUR-2026-00001', supplier_id: 1, total_amount: 10000, paid_amount: 5000, remaining_amount: 5000, notes: null, created_at: new Date().toISOString() },
      ],
      sales: [
        { id: 1, invoice_number: 'INV-2026-00001', customer_id: 2, total_amount: 5000, discount_amount: 0, final_amount: 5000, paid_amount: 2000, remaining_amount: 3000, profit: 1000, notes: null, created_at: new Date().toISOString() },
      ],
      supplier_payments: [],
      customer_payments: [],
    })
    mockGetDb.mockReturnValue(mockDb.db as never)
  })

  // ── دفع جزئي لمورد ──────────────────────────────────
  it('INT-SC01: should process partial supplier payment', async () => {
    const { addPayment } = await import('../../src/server/modules/suppliers/suppliers.service')

    const payment = await addPayment(1, {
      amount: 2000,
      purchase_id: 1,
    })

    expect(payment).toBeDefined()
    // Debt should decrease from 5000 to 3000
    const suppliers = mockDb.getTable('suppliers')
    const sup = suppliers.find((s: Record<string, unknown>) => s.id === 1)
    expect(Number(sup?.debt)).toBe(3000)
  })

  // ── دفع كامل لمورد ──────────────────────────────────
  it('INT-SC02: should process full supplier payment', async () => {
    const { addPayment } = await import('../../src/server/modules/suppliers/suppliers.service')

    await addPayment(1, { amount: 5000, purchase_id: 1 })

    const suppliers = mockDb.getTable('suppliers')
    const sup = suppliers.find((s: Record<string, unknown>) => s.id === 1)
    expect(Number(sup?.debt)).toBe(0)
  })

  // ── منع دفع أكثر من المتبقي ─────────────────────────
  it('INT-SC03: should prevent payment exceeding remaining', async () => {
    const { addPayment } = await import('../../src/server/modules/suppliers/suppliers.service')

    await expect(addPayment(1, {
      amount: 99999, // more than remaining 5000
      purchase_id: 1,
    })).rejects.toThrow()
  })

  // ── دفع جزئي لزبون ──────────────────────────────────
  it('INT-SC04: should process partial customer payment', async () => {
    const { addPayment } = await import('../../src/server/modules/customers/customers.service')

    const payment = await addPayment(2, {
      amount: 1000,
      sale_id: 1,
    })

    expect(payment).toBeDefined()
    const customers = mockDb.getTable('customers')
    const cust = customers.find((c: Record<string, unknown>) => c.id === 2)
    expect(Number(cust?.debt)).toBe(2000)
  })

  // ── كشف حساب مورد ───────────────────────────────────
  it('INT-SC05: should generate supplier statement', async () => {
    const { getStatement } = await import('../../src/server/modules/suppliers/suppliers.service')

    const statement = await getStatement(1)
    expect(statement.supplier.name).toBe('مورد أ')
    expect(statement.purchases).toHaveLength(1)
    expect(Number(statement.summary.debt)).toBe(5000)
  })

  // ── كشف حساب زبون ───────────────────────────────────
  it('INT-SC06: should generate customer statement', async () => {
    const { getStatement } = await import('../../src/server/modules/customers/customers.service')

    const statement = await getStatement(2)
    expect(statement.customer.name).toBe('سارة')
    expect(statement.sales).toHaveLength(1)
    expect(Number(statement.summary.debt)).toBe(3000)
  })

  // ── منع حذف مورد مرتبط ──────────────────────────────
  it('INT-SC07: should prevent deleting supplier with purchases', async () => {
    const { deleteSupplier } = await import('../../src/server/modules/suppliers/suppliers.service')

    await expect(deleteSupplier(1)).rejects.toThrow()
  })

  // ── منع حذف زبون عام ────────────────────────────────
  it('INT-SC08: should prevent deleting general customer (id=1)', async () => {
    const { deleteCustomer } = await import('../../src/server/modules/customers/customers.service')

    await expect(deleteCustomer(1)).rejects.toThrow()
  })

  // ── قائمة الموردين ──────────────────────────────────
  it('INT-SC09: should list suppliers', async () => {
    const { listSuppliers } = await import('../../src/server/modules/suppliers/suppliers.service')

    const result = await listSuppliers({ page: 1, limit: 10 })
    expect(result.data.length).toBeGreaterThanOrEqual(2)
  })

  // ── جلب مورد بالمعرّف ───────────────────────────────
  it('INT-SC10: should get supplier by id', async () => {
    const { getSupplierById } = await import('../../src/server/modules/suppliers/suppliers.service')

    const sup = await getSupplierById(1)
    expect(sup.name).toBe('مورد أ')
  })

  // ── إنشاء وتحديث مورد ───────────────────────────────
  it('INT-SC11: should create and update supplier', async () => {
    const { createSupplier, updateSupplier } = await import('../../src/server/modules/suppliers/suppliers.service')

    const created = await createSupplier({ name: 'مورد جديد', phone: '0777' })
    expect(created.name).toBe('مورد جديد')

    const updated = await updateSupplier(created.id, { name: 'مورد محدث' })
    expect(updated.name).toBe('مورد محدث')
  })

  // ── الرصيد الابتدائي لدين المورد ──────────────────────
  it('INT-SC11b: should store supplier opening debt', async () => {
    const { createSupplier } = await import('../../src/server/modules/suppliers/suppliers.service')

    const created = await createSupplier({ name: 'مورد قديم', opening_debt: 7500 })
    expect(Number(created.debt)).toBe(7500)
  })

  // ── قائمة الزبائن ───────────────────────────────────
  it('INT-SC12: should list customers', async () => {
    const { listCustomers } = await import('../../src/server/modules/customers/customers.service')

    const result = await listCustomers({ page: 1, limit: 10 })
    expect(result.data.length).toBeGreaterThanOrEqual(2)
  })

  // ── جلب زبون بالمعرّف ───────────────────────────────
  it('INT-SC13: should get customer by id', async () => {
    const { getCustomerById } = await import('../../src/server/modules/customers/customers.service')

    const cust = await getCustomerById(2)
    expect(cust.name).toBe('سارة')
  })

  // ── إنشاء وتحديث زبون ───────────────────────────────
  it('INT-SC14: should create and update customer', async () => {
    const { createCustomer, updateCustomer } = await import('../../src/server/modules/customers/customers.service')

    const created = await createCustomer({ name: 'زبون جديد', phone: '0888' })
    expect(created.name).toBe('زبون جديد')

    const updated = await updateCustomer(created.id, { name: 'زبون محدث' })
    expect(updated.name).toBe('زبون محدث')
  })

  // ── الرصيد الابتدائي لدين الزبون ──────────────────────
  it('INT-SC14b: should store customer opening debt', async () => {
    const { createCustomer } = await import('../../src/server/modules/customers/customers.service')

    const created = await createCustomer({ name: 'زبون قديم', opening_debt: 5000 })
    expect(Number(created.debt)).toBe(5000)
  })

  // ── حذف زبون عادي بلا فواتير ──────────────────────────
  it('INT-SC15: should delete a plain customer without sales', async () => {
    const { createCustomer, deleteCustomer, getCustomerById } = await import('../../src/server/modules/customers/customers.service')

    const created = await createCustomer({ name: 'مؤقت' })
    await deleteCustomer(created.id)
    await expect(getCustomerById(created.id)).rejects.toThrow()
  })

  // ── منع حذف زبون عليه دين ─────────────────────────────
  it('INT-SC16: should prevent deleting a customer with outstanding debt', async () => {
    const { deleteCustomer } = await import('../../src/server/modules/customers/customers.service')

    // سارة (id=2) عليها دين 3000 في البيانات الأولية
    await expect(deleteCustomer(2)).rejects.toThrow()
  })

  // ── حذف زبون له فواتير مسددة: الفواتير تنتقل للزبون العام ──
  it('INT-SC17: should delete customer with settled sales and reassign them', async () => {
    const { deleteCustomer } = await import('../../src/server/modules/customers/customers.service')

    const customers = mockDb.getTable('customers') as Array<Record<string, unknown>>
    const sales = mockDb.getTable('sales') as Array<Record<string, unknown>>
    customers.push({ id: 9, name: 'مسدد', phone: null, address: null, debt: 0 })
    sales.push({ id: 9, invoice_number: 'INV-T-9', customer_id: 9, total_amount: 500, discount_amount: 0, final_amount: 500, paid_amount: 500, remaining_amount: 0, profit: 100, notes: null, created_at: new Date().toISOString() })

    await deleteCustomer(9)

    // ملاحظة: حذف المحاكي يستبدل المصفوفة — نعيد القراءة بعد العملية
    const customersAfter = mockDb.getTable('customers') as Array<Record<string, unknown>>
    const salesAfter = mockDb.getTable('sales') as Array<Record<string, unknown>>
    expect(customersAfter.some((c) => c.id === 9)).toBe(false)
    expect(salesAfter.find((s) => s.id === 9)?.customer_id).toBe(1)
  })
})
