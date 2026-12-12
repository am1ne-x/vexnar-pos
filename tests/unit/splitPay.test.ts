/**
 * Split payment unit tests
 * تقسيم الدفع نقدي + دين
 *
 * المراجع:
 * - src/common/utils/splitPay.ts:1 (calcSplit)
 */
import { describe, it, expect } from 'vitest'
import { calcSplit } from '../../src/common/utils/splitPay'

describe('calcSplit', () => {
  // SP1: دفع جزئي — الباقي دين (500 إجمالي / 300 نقدي = 200 دين)
  it('SP1: should split partial cash and remainder as debt', () => {
    expect(calcSplit(500, 300)).toEqual({ cashPart: 300, debtPart: 200, change: 0 })
  })

  // SP2: دفع كامل — لا دين ولا باقي
  it('SP2: should handle exact payment', () => {
    expect(calcSplit(500, 500)).toEqual({ cashPart: 500, debtPart: 0, change: 0 })
  })

  // SP3: دفع زائد — الباقي يرجع للزبون (500 إجمالي / 1000 = باقي 500)
  it('SP3: should return change on overpayment', () => {
    expect(calcSplit(500, 1000)).toEqual({ cashPart: 500, debtPart: 0, change: 500 })
  })

  // SP4: صفر — كله دين
  it('SP4: should put full total as debt on zero payment', () => {
    expect(calcSplit(500, 0)).toEqual({ cashPart: 0, debtPart: 500, change: 0 })
  })

  // SP5: قيم سالبة تُعامل كصفر
  it('SP5: should clamp negatives to zero', () => {
    expect(calcSplit(-100, -50)).toEqual({ cashPart: 0, debtPart: 0, change: 0 })
  })

  // SP6: تقريب لرقمين عشريين
  it('SP6: should round to 2 decimals', () => {
    const r = calcSplit(100.456, 30.123)
    expect(r.cashPart).toBe(30.12)
    expect(r.debtPart).toBe(70.33)
  })
})
