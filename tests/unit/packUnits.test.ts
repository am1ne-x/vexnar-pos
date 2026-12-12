import { describe, it, expect } from 'vitest'
import { summarizePackUnits } from '../../src/server/modules/reports/packUnits'

describe('summarizePackUnits — سعر الحبة/العلبة في تقرير الأرباح', () => {
  const PACK = 20
  const PIECE_PRICE = 30
  const PIECE_COST = 10
  const PACK_PRICE = 300
  const PACK_COST = 200

  it('PACK-U01: يستخدم سعر الحبة الفعلي من مبيعات الفترة لا السعر الحالي', () => {
    // حبتان بسعر 30 للحبة (ربح 25 للحبة)، وعلبة واحدة بسعر 300 (ربح 100)
    const summary = summarizePackUnits(
      [
        { unit_factor: 1, quantity: 2, total: 60, profit: 50 },
        { unit_factor: 20, quantity: 20, entered_quantity: 1, total: 300, profit: 100 },
      ],
      PACK,
      PIECE_PRICE,
      PIECE_COST,
      PACK_PRICE,
      PACK_COST,
    )

    expect(summary.piece.quantity).toBe(2)
    expect(summary.piece.price).toBe(30)
    expect(summary.piece.unitCost).toBe(5)
    expect(summary.piece.unitProfit).toBe(25)
    expect(summary.piece.revenue).toBe(60)
    expect(summary.piece.hasSales).toBe(true)

    expect(summary.pack.quantity).toBe(1)
    expect(summary.pack.price).toBe(300)
    expect(summary.pack.unitCost).toBe(200)
    expect(summary.pack.unitProfit).toBe(100)
    expect(summary.pack.hasSales).toBe(true)
  })

  it('PACK-U02: بند حبة قديم بلا entered_quantity يُحتسب بالحبة (unit_factor = 1)', () => {
    const summary = summarizePackUnits(
      [{ unit_factor: 1, quantity: 1, total: 30, profit: 20 }],
      PACK,
      PIECE_PRICE,
      PIECE_COST,
      PACK_PRICE,
      PACK_COST,
    )

    expect(summary.piece.quantity).toBe(1)
    expect(summary.piece.price).toBe(30)
    expect(summary.piece.unitCost).toBe(10)
    expect(summary.piece.unitProfit).toBe(20)
  })

  it('PACK-U03: عند عدم وجود مبيعات بالحبة يُعرض السعر الحالي المضبوط', () => {
    const summary = summarizePackUnits(
      [{ unit_factor: 20, quantity: 20, entered_quantity: 1, total: 300, profit: 100 }],
      PACK,
      PIECE_PRICE,
      PIECE_COST,
      PACK_PRICE,
      PACK_COST,
    )

    expect(summary.piece.hasSales).toBe(false)
    expect(summary.piece.quantity).toBe(0)
    expect(summary.piece.price).toBe(30)
    expect(summary.piece.unitCost).toBe(10)
    expect(summary.piece.unitProfit).toBe(20)
  })

  it('PACK-U04: الخصم على بند الحبة يخفض سعر الوحدة الفعلي', () => {
    // حبتان بإجمالي 50 بدل 60 → 25 للحبة، التكلفة 5 → ربح 20
    const summary = summarizePackUnits(
      [{ unit_factor: 1, quantity: 2, total: 50, profit: 40 }],
      PACK,
      PIECE_PRICE,
      PIECE_COST,
      PACK_PRICE,
      PACK_COST,
    )

    expect(summary.piece.price).toBe(25)
    expect(summary.piece.unitCost).toBe(5)
    expect(summary.piece.unitProfit).toBe(20)
  })
})
