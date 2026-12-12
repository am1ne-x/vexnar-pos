/**
 * Profit Calculator Unit Tests
 * اختبارات وحدة حاسبة الأرباح الفورية
 *
 * المراجع:
 * - src/common/utils/profit.ts (round2, calcProfit)
 */
import { describe, it, expect } from 'vitest'
import { round2, calcProfit } from '../../src/common/utils/profit'

describe('round2', () => {
  it('P01: دقة مالية (0.1+0.2 مشهورة)', () => {
    expect(round2(0.1 + 0.2)).toBe(0.3)
    expect(round2(19.99 - 10.1)).toBe(9.89)
  })

  it('P02: قيم غير منتهية', () => {
    expect(round2(NaN)).toBe(0)
    expect(round2(Infinity)).toBe(0)
  })
})

describe('calcProfit', () => {
  it('P03: ربح عادي', () => {
    const r = calcProfit({ purchasePrice: 500, salePrice: 800, quantity: 10 })
    expect(r.unitProfit).toBe(300)
    expect(r.marginPct).toBe(37.5)
    expect(r.expectedProfit).toBe(3000)
    expect(r.status).toBe('profit')
  })

  it('P04: خسارة مع قيم سالبة', () => {
    const r = calcProfit({ purchasePrice: 800, salePrice: 500, quantity: 4 })
    expect(r.unitProfit).toBe(-300)
    expect(r.marginPct).toBe(-60)
    expect(r.expectedProfit).toBe(-1200)
    expect(r.status).toBe('loss')
  })

  it('P05: ربح صفر عند تساوي السعرين', () => {
    const r = calcProfit({ purchasePrice: 500, salePrice: 500, quantity: 7 })
    expect(r.unitProfit).toBe(0)
    expect(r.marginPct).toBe(0)
    expect(r.expectedProfit).toBe(0)
    expect(r.status).toBe('zero')
  })

  it('P06: سعر بيع صفر — لا قسمة على صفر', () => {
    const r = calcProfit({ purchasePrice: 500, salePrice: 0, quantity: 3 })
    expect(r.unitProfit).toBe(-500)
    expect(r.marginPct).toBeNull()
    expect(r.expectedProfit).toBe(-1500)
    expect(r.status).toBe('loss')
  })

  it('P07: كمية صفر — ربح متوقع صفر', () => {
    const r = calcProfit({ purchasePrice: 100, salePrice: 150, quantity: 0 })
    expect(r.unitProfit).toBe(50)
    expect(r.expectedProfit).toBe(0)
    expect(r.status).toBe('profit')
  })

  it('P08: كسور عشرية دقيقة', () => {
    const r = calcProfit({ purchasePrice: 10.1, salePrice: 19.99, quantity: 3 })
    expect(r.unitProfit).toBe(9.89)
    expect(r.expectedProfit).toBe(29.67)
  })
})
