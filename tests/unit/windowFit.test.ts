import { describe, expect, it } from 'vitest'
import { fitWindowSizeToWorkArea, WINDOW_FIT_MARGIN } from '../../src/common/utils/windowFit'

/**
 * ملاءمة النوافذ مع مساحة عمل الشاشة — تمنع ظهور النافذة مقطوعة أو خارج الشاشة
 * على 1366×768 أو بعد تكبير Windows بنسبة 125%.
 */
describe('fitWindowSizeToWorkArea', () => {
  it('يبقي الحجم الافتراضي كما هو على شاشة كبيرة', () => {
    expect(
      fitWindowSizeToWorkArea(
        { width: 1280, height: 800, minWidth: 1024, minHeight: 600 },
        { width: 1920, height: 1040 }
      )
    ).toEqual({ width: 1280, height: 800, minWidth: 1024, minHeight: 600 })
  })

  it('يقصّ ارتفاع النافذة الرئيسية على 1366×768 (مساحة عمل 728)', () => {
    const result = fitWindowSizeToWorkArea(
      { width: 1280, height: 800, minWidth: 1024, minHeight: 600 },
      { width: 1366, height: 728 }
    )
    expect(result.width).toBe(1280)
    expect(result.height).toBe(728 - WINDOW_FIT_MARGIN)
    expect(result.minHeight).toBe(600)
  })

  it('يُدخل نافذة المبيعات في 1366×768 بتكبير 125%', () => {
    const result = fitWindowSizeToWorkArea(
      { width: 1360, height: 850, minWidth: 1100, minHeight: 650 },
      { width: 1092, height: 582 }
    )
    expect(result.width).toBe(1092 - WINDOW_FIT_MARGIN)
    expect(result.height).toBe(582 - WINDOW_FIT_MARGIN)
    // الحد الأدنى لا يجوز أن يبقى أكبر من مساحة الشاشة
    expect(result.minWidth).toBeLessThanOrEqual(result.width)
    expect(result.minHeight).toBeLessThanOrEqual(result.height)
  })

  it('يخفض الحد الأدنى على شاشة 800×600', () => {
    const result = fitWindowSizeToWorkArea(
      { width: 1280, height: 800, minWidth: 1024, minHeight: 600 },
      { width: 800, height: 600 }
    )
    expect(result.width).toBe(792)
    expect(result.height).toBe(592)
    expect(result.minWidth).toBe(792)
    expect(result.minHeight).toBe(592)
  })

  it('لا ينزل تحت الحد المطلق على مساحة عمل غير معتادة', () => {
    const result = fitWindowSizeToWorkArea(
      { width: 1280, height: 800, minWidth: 1024, minHeight: 600 },
      { width: 100, height: 100 }
    )
    expect(result.width).toBe(320)
    expect(result.height).toBe(240)
    expect(result.minWidth).toBe(320)
    expect(result.minHeight).toBe(240)
  })
})
