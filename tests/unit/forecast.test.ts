/**
 * Forecast utils unit tests
 * المراجع: src/server/utils/forecast.ts:1
 */
import { describe, it, expect } from 'vitest'
import {
  movingAverage,
  exponentialMovingAverage,
  salesVelocity,
  daysUntilStockout,
  predictedStockoutDate,
  confidenceLevel,
  stagnationScore,
  abcCategory,
  reorderSuggestion,
  blendedVelocity,
} from '../../src/server/utils/forecast'

describe('movingAverage', () => {
  it('F1: متوسط 3 قيم', () => expect(movingAverage([1, 2, 3])).toBe(2))
  it('F2: window=2 يأخذ آخر قيمتين', () => expect(movingAverage([1, 2, 3, 4], 2)).toBe(3.5))
  it('F3: array فارغ =>0', () => expect(movingAverage([])).toBe(0))
  it('F4: window أكبر من الطول', () => expect(movingAverage([10, 20], 5)).toBe(15))
})

describe('exponentialMovingAverage', () => {
  it('F5: EMA قيمة واحدة', () => expect(exponentialMovingAverage([5])).toBe(5))
  it('F6: EMA alpha=1 => آخر قيمة', () => expect(exponentialMovingAverage([1, 2, 10], 1)).toBe(10))
  it('F7: EMA alpha=0.5', () => {
    const v = exponentialMovingAverage([10, 20, 30], 0.5)
    // ema0=10, ema1=0.5*20+0.5*10=15, ema2=0.5*30+0.5*15=22.5
    expect(v).toBe(22.5)
  })
  it('F8: EMA فارغ =>0', () => expect(exponentialMovingAverage([])).toBe(0))
})

describe('salesVelocity', () => {
  it('F9: 30 مباع /30 يوم =1', () => expect(salesVelocity(30, 30)).toBe(1))
  it('F10: 0 مباع =>0', () => expect(salesVelocity(0, 30)).toBe(0))
  it('F11: days 0 =>0', () => expect(salesVelocity(10, 0)).toBe(0))
  it('F12: 7 مباع /7 =>1', () => expect(salesVelocity(7, 7)).toBe(1))
})

describe('daysUntilStockout', () => {
  it('F13: 12 qty /1.2 vel =10', () => expect(daysUntilStockout(12, 1.2)).toBeCloseTo(10))
  it('F14: velocity 0 =>null', () => expect(daysUntilStockout(10, 0)).toBeNull())
  it('F15: quantity 0 =>0', () => expect(daysUntilStockout(0, 5)).toBe(0))
  it('F16: 0 qty و 0 vel => null', () => expect(daysUntilStockout(0, 0)).toBeNull())
})

describe('predictedStockoutDate', () => {
  it('F17: 10 أيام من اليوم', () => {
    const from = new Date('2026-09-02')
    const d = predictedStockoutDate(10, 1, from)
    expect(d).toBe('2026-09-12')
  })
  it('F18: velocity 0 =>null', () => expect(predictedStockoutDate(10, 0)).toBeNull())
  it('F19: quantity 0 => اليوم', () => {
    const from = new Date('2026-09-02')
    expect(predictedStockoutDate(0, 5, from)).toBe('2026-09-02')
  })
})

describe('confidenceLevel', () => {
  it('F20: high عندما 30 يوم و20 مباع', () => expect(confidenceLevel(30, 20, 1)).toBe('high'))
  it('F21: medium 14 يوم و10 مباع', () => expect(confidenceLevel(14, 10, 1)).toBe('medium'))
  it('F22: low عندما عينة صغيرة', () => expect(confidenceLevel(5, 2, 0.5)).toBe('low'))
  it('F23: none عندما velocity 0', () => expect(confidenceLevel(30, 0, 0)).toBe('none'))
})

describe('stagnationScore', () => {
  it('F24: null => stagnant', () => expect(stagnationScore(null, 5)).toBe('stagnant'))
  it('F25: 70 يوم => stagnant', () => expect(stagnationScore(70, 5)).toBe('stagnant'))
  it('F26: 40 يوم => slow', () => expect(stagnationScore(40, 5)).toBe('slow'))
  it('F27: 10 أيام => active', () => expect(stagnationScore(10, 5)).toBe('active'))
  it('F28: quantity 0 => unknown', () => expect(stagnationScore(10, 0)).toBe('unknown'))
})

describe('abcCategory', () => {
  it('F29: 80% => A', () => expect(abcCategory(80)).toBe('A'))
  it('F30: 50% => B', () => expect(abcCategory(50)).toBe('B'))
  it('F31: 10% => C', () => expect(abcCategory(10)).toBe('C'))
})

describe('blendedVelocity', () => {
  it('F32: كلاهما 1 =>1', () => expect(blendedVelocity(1, 1)).toBeCloseTo(1))
  it('F33: 7d صفر و30d=2 =>1', () => expect(blendedVelocity(0, 2)).toBe(1))
  it('F34: كلاهما صفر =>0', () => expect(blendedVelocity(0, 0)).toBe(0))
  it('F35: 1.4 و1.0 => 1.28', () => expect(blendedVelocity(1.4, 1.0)).toBeCloseTo(1.28))
})

describe('reorderSuggestion', () => {
  it('F36: يجب إعادة طلب عندما qty <= reorderPoint', () => {
    const r = reorderSuggestion({ currentQty: 5, velocity: 2, leadTimeDays: 7, safetyFactor: 0.5 })
    // safety=7, reorderPoint=21, 5<=21 => shouldReorder true, urgency critical? daysLeft=2.5
    expect(r.shouldReorder).toBe(true)
    expect(r.reorderPoint).toBe(21)
    expect(r.safetyStock).toBe(7)
    expect(r.urgency).toBe('critical')
    expect(r.suggestedQty).toBeGreaterThan(0)
  })
  it('F37: لا يطلب عندما مخزون كاف', () => {
    const r = reorderSuggestion({ currentQty: 100, velocity: 1, leadTimeDays: 7, safetyFactor: 0.5 })
    expect(r.shouldReorder).toBe(false)
    expect(r.suggestedQty).toBe(0)
    // daysLeft 100 => overstock
    expect(r.urgency).toBe('overstock')
  })
  it('F38: velocity 0 => لا اقتراح إلا إن نفد', () => {
    const r = reorderSuggestion({ currentQty: 10, velocity: 0, leadTimeDays: 7, safetyFactor: 0.5 })
    expect(r.shouldReorder).toBe(false)
    expect(r.estimatedDaysLeft).toBeNull()
    const r2 = reorderSuggestion({ currentQty: 0, velocity: 0, leadTimeDays: 7, safetyFactor: 0.5 })
    expect(r2.shouldReorder).toBe(true)
    expect(r2.urgency).toBe('critical')
  })
  it('F39: warning عندما 5 أيام', () => {
    const r = reorderSuggestion({ currentQty: 5, velocity: 1, leadTimeDays: 7, safetyFactor: 0.5 })
    // daysLeft 5, reorderPoint 11 (7+4) => shouldReorder true, urgency warning
    expect(r.urgency).toBe('warning')
  })
  it('F40: دقة حسابية', () => {
    const r = reorderSuggestion({ currentQty: 12, velocity: 1.28, leadTimeDays: 7, safetyFactor: 0.5 })
    // المثال في docs/ai-features.md
    expect(r.safetyStock).toBe(5) // ceil(1.28*7*0.5)=5
    expect(r.reorderPoint).toBe(14) // ceil(1.28*7+5)=14
    expect(r.shouldReorder).toBe(true)
  })
})
