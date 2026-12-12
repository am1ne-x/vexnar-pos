import { describe, it, expect } from 'vitest'
import {
  roundQty,
  roundMoney,
  roundCost,
  entryToBaseQuantity,
  formatStock,
  packBreakdown,
  formatPackStock,
  formatStockByUnit,
  isPackProduct,
} from '../../src/common/utils/units'

describe('unit conversions', () => {
  it('U05: rounds quantities/money/cost to the DB precision', () => {
    expect(roundQty(0.1 + 0.2)).toBe(0.3)
    expect(roundMoney(10.005)).toBe(10.01)
    expect(roundCost(1.23456)).toBe(1.2346)
  })

  it('U05b: POS entry is the base unit directly (kg with decimals / mL)', () => {
    expect(entryToBaseQuantity('kg', 0.125)).toBe(0.125)
    expect(entryToBaseQuantity('kg', 1.0005)).toBe(1.001)
    expect(entryToBaseQuantity('mL', 250)).toBe(250)
    expect(entryToBaseQuantity('pcs', 3)).toBe(3)
  })
})

describe('formatStock', () => {
  it('U07: shows the base unit label', () => {
    expect(formatStock(7, 'pcs')).toBe('7 قطعة')
  })

  it('U08: zero or negative stock is displayed as zero', () => {
    expect(formatStock(0, 'kg')).toBe('0 كغ')
    expect(formatStock(-5, 'pcs')).toBe('0 قطعة')
  })
})

describe('pack (علبة/حبة) breakdown', () => {
  it('U09: converts total pieces into packs + loose pieces', () => {
    expect(packBreakdown(45, 20)).toMatchObject({ packs: 2, loose: 5, size: 20, total: 45 })
    expect(packBreakdown(40, 20)).toMatchObject({ packs: 2, loose: 0 })
    expect(packBreakdown(7, 20)).toMatchObject({ packs: 0, loose: 7 })
    expect(packBreakdown(-3, 20)).toMatchObject({ packs: 0, loose: 0 })
  })

  it('U10: formats pack stock in Arabic', () => {
    expect(formatPackStock(45, 20)).toBe('2 علبة + 5 حبة')
    expect(formatPackStock(40, 20)).toBe('2 علبة')
    expect(formatPackStock(7, 20)).toBe('7 حبة')
  })

  it('U11: formatStockByUnit uses pack format only for pack products', () => {
    expect(formatStockByUnit(45, 'pack', 20)).toBe('2 علبة + 5 حبة')
    expect(formatStockByUnit(7, 'pcs', 20)).toBe('7 قطعة')
  })

  it('U12: detects pack products by unit, pack size or piece price', () => {
    expect(isPackProduct('pack', 20)).toBe(true)
    expect(isPackProduct('pack', 1)).toBe(true)
    expect(isPackProduct('pcs', 20)).toBe(true)
    expect(isPackProduct('pcs', 1)).toBe(false)
    expect(isPackProduct('pcs', 1, 30)).toBe(true)
    expect(isPackProduct('pcs', 1, '30.00')).toBe(true)
    expect(isPackProduct('pcs', 1, 0)).toBe(false)
    expect(isPackProduct(null, null)).toBe(false)
  })
})
