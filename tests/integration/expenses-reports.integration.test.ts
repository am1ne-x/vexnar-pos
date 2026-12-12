/**
 * Expenses & Reports Integration Tests
 * اختبارات تكامل المصاريف والتقارير - صافي الربح
 *
 * المراجع:
 * - src/server/modules/expenses/expenses.service.ts:32 (createExpense)
 * - src/server/modules/expenses/expenses.service.ts:67 (getSummary)
 * - src/server/modules/reports/reports.service.ts:97 (profitReport)
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createMockDb } from '../__mocks__/dbMock'

vi.mock('../../src/server/db/connection', () => ({
  getDb: vi.fn(),
  db: {},
}))

import { getDb } from '../../src/server/db/connection'
const mockGetDb = vi.mocked(getDb)

describe('Expenses & Reports Integration', () => {
  let mockDb: ReturnType<typeof createMockDb>

  beforeEach(() => {
    vi.clearAllMocks()
    mockDb = createMockDb({
      expenses: [],
      expense_categories: [
        { id: 1, name: 'إيجار', description: null },
        { id: 2, name: 'رواتب', description: null },
      ],
      sales: [
        { id: 1, invoice_number: 'INV-2026-00001', customer_id: 1, total_amount: 10000, discount_amount: 0, final_amount: 10000, paid_amount: 10000, remaining_amount: 0, profit: 4000, notes: null, created_at: '2026-09-01T10:00:00Z' },
      ],
      products: [],
      stock_batches: [],
      suppliers: [],
      customers: [{ id: 1, name: 'زبون عام', phone: null, address: null, debt: 0 }],
    })
    mockGetDb.mockReturnValue(mockDb.db as never)
  })

  // ── إنشاء مصروف ─────────────────────────────────────
  it('INT-E01: should create an expense', async () => {
    const { createExpense } = await import('../../src/server/modules/expenses/expenses.service')

    const expense = await createExpense({
      category_id: 1,
      amount: 1500,
      description: 'إيجار شهر سبتمبر',
      expense_date: '2026-09-01',
    })

    expect(expense).toBeDefined()
    expect(Number(expense.amount)).toBe(1500)
  })

  // ── ملخص المصاريف ───────────────────────────────────
  it('INT-E02: should summarize expenses', async () => {
    const { createExpense, getSummary } = await import('../../src/server/modules/expenses/expenses.service')

    await createExpense({ amount: 1000, description: 'أ', expense_date: '2026-09-01' })
    await createExpense({ amount: 2000, description: 'ب', expense_date: '2026-09-02' })

    const summary = await getSummary()
    expect(Number(summary.total)).toBe(3000)
    expect(summary.count).toBe(2)
  })

  // ── مصروف بفئة غير موجودة مرفوض ─────────────────────
  it('INT-E03: should reject expense with non-existent category', async () => {
    const { createExpense } = await import('../../src/server/modules/expenses/expenses.service')

    await expect(createExpense({
      category_id: 999,
      amount: 100,
      description: 'test',
      expense_date: '2026-09-01',
    })).rejects.toThrow()
  })

  // ── صافي الربح = إجمالي الربح - المصاريف ────────────
  it('INT-E04: should calculate net profit = gross profit - expenses', async () => {
    const { createExpense } = await import('../../src/server/modules/expenses/expenses.service')
    const { profitReport } = await import('../../src/server/modules/reports/reports.service')

    // Create expense
    await createExpense({ amount: 1000, description: 'مصروف', expense_date: '2026-09-01' })

    const report = await profitReport({})

    // Gross profit from sale = 4000, expenses = 1000
    expect(Number(report.grossProfit)).toBe(4000)
    expect(Number(report.totalExpenses)).toBe(1000)
    expect(Number(report.netProfit)).toBe(3000)
  })

  // ── تقرير مبيعات ────────────────────────────────────
  it('INT-E05: should generate sales report', async () => {
    const { salesReport } = await import('../../src/server/modules/reports/reports.service')

    const report = await salesReport({})
    expect(Number(report.totals.count)).toBe(1)
    expect(Number(report.totals.finalAmount)).toBe(10000)
    expect(Number(report.totals.totalProfit)).toBe(4000)
  })

  // ── تقرير ديون ──────────────────────────────────────
  it('INT-E06: should generate debts report', async () => {
    const { debtsReport } = await import('../../src/server/modules/reports/reports.service')

    const report = await debtsReport({})
    expect(report).toBeDefined()
    expect(report.supplierDebts).toBeDefined()
    expect(report.customerDebts).toBeDefined()
  })

  // ── تقرير مخزون ─────────────────────────────────────
  it('INT-E07: should generate inventory report', async () => {
    const { inventoryReport } = await import('../../src/server/modules/reports/reports.service')

    const report = await inventoryReport({})
    expect(report).toBeDefined()
    expect(report.byProduct).toBeDefined()
  })

  // ── قائمة المصاريف ──────────────────────────────────
  it('INT-E09: should list expenses', async () => {
    const { createExpense, listExpenses } = await import('../../src/server/modules/expenses/expenses.service')

    await createExpense({ amount: 500, description: 'أ', expense_date: '2026-09-01' })
    await createExpense({ amount: 700, description: 'ب', expense_date: '2026-09-02' })

    const result = await listExpenses({ page: 1, limit: 10 })
    expect(result.data.length).toBeGreaterThanOrEqual(2)
  })

  // ── جلب وتحديث وحذف مصروف ───────────────────────────
  it('INT-E10: should get, update and delete expense', async () => {
    const { createExpense, getExpenseById, updateExpense, deleteExpense } = await import('../../src/server/modules/expenses/expenses.service')

    const expense = await createExpense({ amount: 500, description: 'أ', expense_date: '2026-09-01' })

    const fetched = await getExpenseById(expense.id)
    expect(Number(fetched.amount)).toBe(500)

    const updated = await updateExpense(expense.id, { amount: 900 })
    expect(Number(updated.amount)).toBe(900)

    await deleteExpense(expense.id)
    await expect(getExpenseById(expense.id)).rejects.toThrow()
  })

  // ── فئات المصاريف ───────────────────────────────────
  it('INT-E11: should manage expense categories', async () => {
    const { listCategories, createCategory, deleteCategory } = await import('../../src/server/modules/expenses/expenses.service')

    const categories = await listCategories()
    expect(categories.length).toBeGreaterThanOrEqual(2)

    const created = await createCategory('نقل')
    expect(created.name).toBe('نقل')

    await deleteCategory(created.id)
    const after = await listCategories()
    expect(after.some((c: { id: number }) => c.id === created.id)).toBe(false)
  })
})
