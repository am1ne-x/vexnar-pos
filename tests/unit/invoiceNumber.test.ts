/**
 * Invoice Number Unit Tests
 * اختبارات وحدة توليد رقم الفاتورة المتسلسل
 *
 * المراجع:
 * - src/server/utils/invoiceNumber.ts:22 (nextInvoiceNumber)
 * - src/server/utils/invoiceNumber.ts:12 (prefixFor)
 */
import { describe, it, expect, vi } from 'vitest'

// Helper to create a mock transaction that supports trx('table') chaining
function createMockTrx() {
  const builder: Record<string, unknown> = {}

  // Chain methods
  const chainMethods = [
    'where', 'whereNull', 'whereNotNull', 'whereRaw', 'whereNot', 'whereIn',
    'orWhere', 'orderBy', 'limit', 'offset', 'select', 'leftJoin', 'join',
    'modify', 'groupBy', 'groupByRaw', 'forUpdate', 'clone', 'increment',
    'decrement', 'delete', 'count', 'sum', 'max', 'min',
  ]
  for (const m of chainMethods) {
    builder[m] = vi.fn().mockReturnValue(builder)
  }

  builder.first = vi.fn().mockResolvedValue(null)
  builder.then = vi.fn().mockResolvedValue([])
  builder.insert = vi.fn().mockResolvedValue([1])
  builder.update = vi.fn().mockResolvedValue(1)
  builder.raw = vi.fn().mockResolvedValue([])

  // The transaction is callable: trx('table') returns builder
  const trx = vi.fn().mockReturnValue(builder) as unknown as Record<string, unknown>
  Object.assign(trx, builder)
  trx.fn = { now: vi.fn().mockReturnValue(new Date().toISOString()) }
  trx.transaction = vi.fn().mockImplementation(async (fn: (t: unknown) => Promise<unknown>) => fn(trx))

  return { trx, builder }
}

// ═══════════════════════════════════════════════════════════
// اختبارات توليد رقم الفاتورة
// ═══════════════════════════════════════════════════════════
describe('nextInvoiceNumber', () => {
  it('S19: should generate sale invoice with INV prefix', async () => {
    const { nextInvoiceNumber } = await import('../../src/server/utils/invoiceNumber')
    const year = new Date().getFullYear()
    const { trx, builder } = createMockTrx()

    builder.first = vi.fn().mockResolvedValue({
      type: 'sale',
      next_val: 1,
      year: year,
    })

    const result = await nextInvoiceNumber(trx as never, 'sale')
    expect(result).toBe(`INV-${year}-00001`)
  })

  it('S20: should generate purchase invoice with PUR prefix', async () => {
    const { nextInvoiceNumber } = await import('../../src/server/utils/invoiceNumber')
    const year = new Date().getFullYear()
    const { trx, builder } = createMockTrx()

    builder.first = vi.fn().mockResolvedValue({
      type: 'purchase',
      next_val: 5,
      year: year,
    })

    const result = await nextInvoiceNumber(trx as never, 'purchase')
    expect(result).toBe(`PUR-${year}-00005`)
  })

  it('S21: should pad number to 5 digits', async () => {
    const { nextInvoiceNumber } = await import('../../src/server/utils/invoiceNumber')
    const year = new Date().getFullYear()
    const { trx, builder } = createMockTrx()

    builder.first = vi.fn().mockResolvedValue({
      type: 'sale',
      next_val: 123,
      year: year,
    })

    const result = await nextInvoiceNumber(trx as never, 'sale')
    expect(result).toBe(`INV-${year}-00123`)
  })

  it('S22: should reset counter when year changes', async () => {
    const { nextInvoiceNumber } = await import('../../src/server/utils/invoiceNumber')
    const currentYear = new Date().getFullYear()
    const { trx, builder } = createMockTrx()

    builder.first = vi.fn().mockResolvedValue({
      type: 'sale',
      next_val: 999,
      year: currentYear - 1, // سنة مختلفة
    })

    const result = await nextInvoiceNumber(trx as never, 'sale')
    expect(result).toBe(`INV-${currentYear}-00001`)
  })

  it('S23: should fallback to MAX calculation when no counter row', async () => {
    const { nextInvoiceNumber } = await import('../../src/server/utils/invoiceNumber')
    const year = new Date().getFullYear()
    const { trx, builder } = createMockTrx()

    // No counter row
    builder.first = vi.fn().mockResolvedValue(null)
    // Mock raw query fallback - result[0] should be the rows array
    // Set on trx directly since trx.raw is a separate reference from builder.raw
    trx.raw = vi.fn().mockResolvedValue([[{ maxNum: 42 }]])

    const result = await nextInvoiceNumber(trx as never, 'sale')
    expect(result).toBe(`INV-${year}-00043`)
  })

  it('S24: should handle first invoice ever (no existing rows)', async () => {
    const { nextInvoiceNumber } = await import('../../src/server/utils/invoiceNumber')
    const year = new Date().getFullYear()
    const { trx, builder } = createMockTrx()

    builder.first = vi.fn().mockResolvedValue(null)
    builder.raw = vi.fn().mockResolvedValue([[{ maxNum: null }]])

    const result = await nextInvoiceNumber(trx as never, 'sale')
    expect(result).toBe(`INV-${year}-00001`)
  })

  it('S25: should increment counter correctly for sequential calls', async () => {
    const { nextInvoiceNumber } = await import('../../src/server/utils/invoiceNumber')
    const year = new Date().getFullYear()

    // Call 1
    const { trx: trx1, builder: b1 } = createMockTrx()
    b1.first = vi.fn().mockResolvedValue({
      type: 'sale',
      next_val: 10,
      year: year,
    })
    const result1 = await nextInvoiceNumber(trx1 as never, 'sale')
    expect(result1).toBe(`INV-${year}-00010`)

    // Call 2
    const { trx: trx2, builder: b2 } = createMockTrx()
    b2.first = vi.fn().mockResolvedValue({
      type: 'sale',
      next_val: 11,
      year: year,
    })
    const result2 = await nextInvoiceNumber(trx2 as never, 'sale')
    expect(result2).toBe(`INV-${year}-00011`)
  })
})
