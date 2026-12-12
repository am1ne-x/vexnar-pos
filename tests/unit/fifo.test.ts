/**
 * FIFO Unit Tests
 * اختبارات وحدة نظام FIFO - استهلاك الدفعات وحساب الربح
 *
 * المراجع:
 * - src/server/utils/fifo.ts:50 (consumeFIFO)
 * - src/server/utils/fifo.ts:123 (restoreFIFO)
 * - src/server/utils/fifo.ts:166 (calculateProfit)
 * - src/server/utils/fifo.ts:182 (calculateInvoiceProfit)
 */
import { describe, it, expect, vi } from 'vitest'
import { createMockDb } from '../__mocks__/dbMock'
import {
  calculateProfit,
  calculateInvoiceProfit,
  consumeFIFO,
  restoreFIFO,
  getInventoryValue,
} from '../../src/server/utils/fifo'
import { roundQty, roundMoney } from '../../src/common/utils/units'

// ═══════════════════════════════════════════════════════════
// اختبار calculateProfit - حساب الربح
// ═══════════════════════════════════════════════════════════
describe('calculateProfit', () => {
  // S1: حساب ربح صحيح - إيراد 1000، تكلفة 600
  it('S1: should calculate profit correctly (revenue 1000, cogs 600)', () => {
    // Arrange
    const revenue = 1000
    const cogs = 600

    // Act
    const result = calculateProfit(revenue, cogs)

    // Assert
    expect(result.revenue).toBe(1000)
    expect(result.cogs).toBe(600)
    expect(result.grossProfit).toBe(400)
    expect(result.grossMarginPercent).toBe(40)
  })

  // S2: هامش ربح 0% - إيراد = تكلفة
  it('S2: should handle zero margin (revenue equals cogs)', () => {
    const result = calculateProfit(500, 500)
    expect(result.grossProfit).toBe(0)
    expect(result.grossMarginPercent).toBe(0)
  })

  // S3: إيراد صفر (هبة مثلاً)
  it('S3: should handle zero revenue', () => {
    const result = calculateProfit(0, 0)
    expect(result.grossProfit).toBe(0)
    expect(result.grossMarginPercent).toBe(0)
  })

  // S4: قيم سالبة ترمي خطأ
  it('S4: should throw NEGATIVE_VALUES_NOT_ALLOWED for negative revenue', () => {
    expect(() => calculateProfit(-100, 50)).toThrow('NEGATIVE_VALUES_NOT_ALLOWED')
  })

  it('S5: should throw NEGATIVE_VALUES_NOT_ALLOWED for negative cogs', () => {
    expect(() => calculateProfit(100, -50)).toThrow('NEGATIVE_VALUES_NOT_ALLOWED')
  })

  // S6: أرقام عشرية
  it('S6: should handle decimal values correctly', () => {
    const result = calculateProfit(100.5, 33.33)
    expect(result.grossProfit).toBeCloseTo(67.17, 2)
    expect(result.grossMarginPercent).toBeCloseTo(66.84, 1)
  })

  // S7: أرقام كبيرة جداً
  it('S7: should handle large values', () => {
    const result = calculateProfit(1000000, 700000)
    expect(result.grossProfit).toBe(300000)
    expect(result.grossMarginPercent).toBe(30)
  })

  // S8: أرقام صغيرة جداً (ostial)
  it('S8: should handle very small values', () => {
    const result = calculateProfit(0.01, 0.005)
    expect(result.grossProfit).toBeCloseTo(0.005, 4)
    expect(result.grossMarginPercent).toBeCloseTo(50, 0)
  })
})

// ═══════════════════════════════════════════════════════════
// اختبار calculateInvoiceProfit - ربح فاتورة متعددة البنود
// ═══════════════════════════════════════════════════════════
describe('calculateInvoiceProfit', () => {
  // S9: فاتورة ببندين
  it('S9: should calculate profit for multi-item invoice', () => {
    const items = [
      { revenue: 500, cogs: 300 },
      { revenue: 300, cogs: 150 },
    ]
    const result = calculateInvoiceProfit(items)
    expect(result.revenue).toBe(800)
    expect(result.cogs).toBe(450)
    expect(result.grossProfit).toBe(350)
    expect(result.grossMarginPercent).toBeCloseTo(43.75, 1)
  })

  // S10: فاتورة ببنود عديدة (10 بنود)
  it('S10: should handle many items', () => {
    const items = Array.from({ length: 10 }, (_, i) => ({
      revenue: 100 * (i + 1),
      cogs: 60 * (i + 1),
    }))
    const result = calculateInvoiceProfit(items)
    expect(result.revenue).toBe(5500)
    expect(result.cogs).toBe(3300)
    expect(result.grossProfit).toBe(2200)
  })

  // S11: فاتورة ببنود零
  it('S11: should handle empty items array', () => {
    const result = calculateInvoiceProfit([])
    expect(result.revenue).toBe(0)
    expect(result.cogs).toBe(0)
    expect(result.grossProfit).toBe(0)
  })

  // S12: فاتورة ببنود بعضها ربح سالب وبعضها ربح موجب
  it('S12: should handle mixed profit/loss items', () => {
    const items = [
      { revenue: 200, cogs: 100 },  // ربح 100
      { revenue: 100, cogs: 200 },  // خسارة 100
    ]
    const result = calculateInvoiceProfit(items)
    expect(result.grossProfit).toBe(0)
    expect(result.grossMarginPercent).toBe(0)
  })
})

// ═══════════════════════════════════════════════════════════
// اختبار consumeFIFO مع mocks ( tester behavior عبر DB mock)
// ═══════════════════════════════════════════════════════════
describe('consumeFIFO (behavior tests with mocked DB)', () => {
  // S13-S15: اختبارات consumeFIFO ستُفحص عبر integration tests
  // هنا نختبر الحالات الحدية للقيم فقط

  it('S13: QTY_MUST_BE_POSITIVE - should reject zero quantity', async () => {
    const { consumeFIFO } = await import('../../src/server/utils/fifo')
    const mockTrx = createMockQueryBuilder()
    await expect(consumeFIFO(mockTrx as never, 1, 0)).rejects.toThrow('QTY_MUST_BE_POSITIVE')
  })

  it('S14: QTY_MUST_BE_POSITIVE - should reject negative quantity', async () => {
    const { consumeFIFO } = await import('../../src/server/utils/fifo')
    const mockTrx = createMockQueryBuilder()
    await expect(consumeFIFO(mockTrx as never, 1, -5)).rejects.toThrow('QTY_MUST_BE_POSITIVE')
  })

  it('S15: INVALID_QTY - should reject Infinity', async () => {
    const { consumeFIFO } = await import('../../src/server/utils/fifo')
    const mockTrx = createMockQueryBuilder()
    await expect(consumeFIFO(mockTrx as never, 1, Infinity)).rejects.toThrow('INVALID_QTY')
  })

  it('S15b: يجمّع تكلفة الدفعات بدقة 4 خانات ثم يقرّب المال مرة واحدة', async () => {
    const db = createMockDb({
      stock_batches: [
        { id: 1, product_id: 1, purchase_id: 1, quantity: 1, remaining_quantity: 1, purchase_price: 0.005, expiry_date: null, created_at: '2026-01-01T00:00:00Z' },
        { id: 2, product_id: 1, purchase_id: 2, quantity: 1, remaining_quantity: 1, purchase_price: 0.005, expiry_date: null, created_at: '2026-01-02T00:00:00Z' },
      ],
    })

    const result = await consumeFIFO(db.db as never, 1, 2)

    // التقريب القديم لكل دفعة كان يعطي 0.01 + 0.01 = 0.02
    expect(result.totalCost).toBe(0.01)
    expect(result.averageCost).toBe(0.005)
    expect(result.batchesUsed).toHaveLength(2)
  })
})

// ═══════════════════════════════════════════════════════════
// اختبار restoreFIFO
// ═══════════════════════════════════════════════════════════
describe('restoreFIFO (behavior tests)', () => {
  it('S16: should reject zero quantity', async () => {
    const { restoreFIFO } = await import('../../src/server/utils/fifo')
    const mockTrx = createMockQueryBuilder()
    await expect(restoreFIFO(mockTrx as never, 1, 0, 100)).rejects.toThrow('QTY_MUST_BE_POSITIVE')
  })

  it('S17: should reject negative cost', async () => {
    const { restoreFIFO } = await import('../../src/server/utils/fifo')
    const mockTrx = createMockQueryBuilder()
    await expect(restoreFIFO(mockTrx as never, 1, 5, -1)).rejects.toThrow('INVALID_COST')
  })

  it('S18: should allow zero cost (free return)', async () => {
    const { restoreFIFO } = await import('../../src/server/utils/fifo')
    const mockTrx = createMockQueryBuilder()
    // The builder returned by trx('stock_batches') needs insert to return [42]
    const builder = mockTrx('stock_batches') as Record<string, unknown>
    builder.insert = vi.fn().mockResolvedValue([42])
    const result = await restoreFIFO(mockTrx as never, 1, 5, 0, 100)
    expect(result).toBe(42)
  })
})

// ════════════════════════════════════════════════════════════
// اختبارات انحدار للإصلاحات (تغطية المشاكل الثلاثة المُصلحة)
// ════════════════════════════════════════════════════════════

describe('fix #1 — uncovered يُقرَّب عبر roundQty (القاعدة أ-10)', () => {
  it('S19: uncovered يُقرَّب إلى 3 خانات عبر roundQty وليس Math.round المباشر', async () => {
    const { consumeFIFO } = await import('../../src/server/utils/fifo')
    const db = createMockDb({
      stock_batches: [
        { id: 1, product_id: 1, purchase_id: 1, quantity: 5, remaining_quantity: 5, purchase_price: 50, expiry_date: null, created_at: '2026-01-01T00:00:00Z' },
      ],
    })
    // المتبقي 0.001 بعد استهلاك 5 من 5.001 مع السماح بالمخزون السالب
    const result = await consumeFIFO(db.db as never, 1, 5.001, { allowNegative: true, fallbackUnitCost: 50 })

    expect(result.uncovered).toBe(roundQty(0.001))
    expect(result.uncovered).toBe(0.001)
    // التأكد من أن القيمة مقربة بالفعل إلى 3 خانات عشرية (لا شوائب عائمة)
    expect(result.uncovered).toBe(roundQty(result.uncovered))
  })
})

describe('fix #2 — getInventoryValue يعيد القيمة مقربة إلى 2 خانات (القاعدة د-1)', () => {
  it('S20: قيمة المخزون تُعاد مقربة عبر roundMoney (سنتيمين)', async () => {
    const db = createMockDb({
      stock_batches: [
        { id: 1, product_id: 1, purchase_id: 1, quantity: 3, remaining_quantity: 3, purchase_price: 10.005, expiry_date: null, created_at: '2026-01-01T00:00:00Z' },
      ],
    })
    const value = await getInventoryValue(db.db as never, 1)

    // القيمة النهائية يجب أن تكون مقربة إلى 2 خانات عشرية (لا أرقام عائمة شائبة)
    expect(value).toBe(roundMoney(value))
    expect(Number.isFinite(value)).toBe(true)
  })
})

describe('fix #3 — restoreFIFO يُسجِّل حركة type=return_sale (القاعدة ب-3)', () => {
  it('S21: restoreFIFO ينشئ batch جديدة وحركة من نوع return_sale (ليس adjustment)', async () => {
    const mockTrx = createMockQueryBuilder()
    const stockBatchesBuilder = mockTrx('stock_batches') as Record<string, unknown>
    stockBatchesBuilder.insert = vi.fn().mockResolvedValue([99])

    const movements: unknown[] = []
    const stockMovementsBuilder = mockTrx('stock_movements') as Record<string, unknown>
    stockMovementsBuilder.insert = vi.fn().mockImplementation(async (row: unknown) => {
      movements.push(row)
      return [1]
    })

    const result = await restoreFIFO(mockTrx as never, 7, 3, 42.5, 55)
    expect(result).toBe(99)

    const movement = movements[0] as { type: string; direction: string; reference_id: number | null }
    expect(movement.type).toBe('return_sale')
    expect(movement.direction).toBe('in')
    expect(movement.reference_id).toBe(55)
  })
})
