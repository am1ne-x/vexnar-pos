/**
 * Barcode Utils Unit Tests
 * اختبارات وحدة الباركود الداخلي EAN-13
 *
 * المراجع:
 * - src/common/utils/barcode.ts (ean13CheckDigit, isValidEAN13, generateInternalBarcode)
 */
import { describe, it, expect } from 'vitest'
import { ean13CheckDigit, isValidEAN13, generateInternalBarcode, invoiceEan13, invoiceNumberFromEan13, ean13Svg } from '../../src/common/utils/barcode'

describe('ean13CheckDigit', () => {
  it('B01: مثال GS1 المعروف 400638133393 -> 1', () => {
    expect(ean13CheckDigit('400638133393')).toBe(1)
  })

  it('B02: يرمي على مدخل غير 12 رقماً', () => {
    expect(() => ean13CheckDigit('123')).toThrow()
    expect(() => ean13CheckDigit('abcdefghijkl')).toThrow()
  })
})

describe('isValidEAN13', () => {
  it('B03: باركود صالح كامل', () => {
    expect(isValidEAN13('4006381333931')).toBe(true)
  })

  it('B04: رقم تحقق خاطئ', () => {
    expect(isValidEAN13('4006381333932')).toBe(false)
  })

  it('B05: طول أو أحرف خاطئة', () => {
    expect(isValidEAN13('123')).toBe(false)
    expect(isValidEAN13('')).toBe(false)
  })
})

describe('generateInternalBarcode', () => {
  it('B06: حتمي مع random ثابت', () => {
    expect(generateInternalBarcode(() => 0.5)).toBe('2555555555553')
  })

  it('B07: يبدأ بـ 2 وطوله 13 وصالح دائماً', () => {
    for (let i = 0; i < 50; i++) {
      const code = generateInternalBarcode()
      expect(code).toMatch(/^2\d{12}$/)
      expect(isValidEAN13(code)).toBe(true)
    }
  })

  it('B08: تنوع كافٍ (لا تكرار جماعي)', () => {
    const set = new Set<string>()
    for (let i = 0; i < 200; i++) set.add(generateInternalBarcode())
    expect(set.size).toBeGreaterThan(190)
  })
})

describe('باركود الفاتورة EAN-13', () => {
  it('B09: يولّد باركوداً صالحاً وقابلاً للعكس إلى رقم الفاتورة', () => {
    const code = invoiceEan13('INV-2026-00001')
    expect(isValidEAN13(code)).toBe(true)
    expect(invoiceNumberFromEan13(code)).toBe('INV-2026-00001')
  })

  it('B10: باركود مختلف لكل فاتورة', () => {
    expect(invoiceEan13('INV-2026-00001')).not.toBe(invoiceEan13('INV-2026-00002'))
    expect(invoiceEan13('INV-2026-00001')).not.toBe(invoiceEan13('INV-2027-00001'))
  })

  it('B11: أرقام الفواتير غير القياسية تبقى باركوداً صالحاً', () => {
    expect(isValidEAN13(invoiceEan13('TEST-0001'))).toBe(true)
    expect(isValidEAN13(invoiceEan13(''))).toBe(true)
  })

  it('B12: يرفض الباركود غير الصالح أو غير التابع للفواتير', () => {
    expect(invoiceNumberFromEan13('123')).toBeNull()
    expect(invoiceNumberFromEan13('4006381333931')).toBeNull()
  })

  it('B13: يرسم SVG بباركود EAN-13', () => {
    const svg = ean13Svg(invoiceEan13('INV-2026-00001'))
    expect(svg).toContain('<svg')
    expect(svg).toContain('data-ean13=')
    expect(svg).toContain('<rect')
  })
})
