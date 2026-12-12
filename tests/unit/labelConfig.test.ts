/**
 * إعدادات ملصق المنتج — التطبيع والدمج مع الإعدادات العامة.
 */
import { describe, expect, it } from 'vitest'
import {
  normalizeProductLabelConfig,
  productLabelConfigFrom,
  resolveLabelSize,
  resolveProductLabelConfig,
  type ProductLabelConfig,
} from '../../src/common/utils/labelConfig'
import { normalizeLabelTemplate } from '../../src/common/utils/labelTemplate'

const fallback = {
  template: normalizeLabelTemplate(undefined),
  sizeKey: '40x30',
  widthMm: 40,
  heightMm: 30,
  copies: 3,
  barcodeFormat: 'auto' as const,
}

describe('labelConfig', () => {
  it('LC-01: null/فراغ/JSON تالف = لا تخصيص', () => {
    expect(normalizeProductLabelConfig(null)).toBeNull()
    expect(normalizeProductLabelConfig(undefined)).toBeNull()
    expect(normalizeProductLabelConfig('')).toBeNull()
    expect(normalizeProductLabelConfig('{bad-json')).toBeNull()
  })

  it('LC-02: الحزمة الجديدة تُطبّع وتُقيّد في الحدود', () => {
    const config = normalizeProductLabelConfig({
      version: 1,
      template: { name: { show: false } },
      sizeKey: 'custom',
      widthMm: 999,
      heightMm: 3,
      copies: 9999,
      barcodeFormat: 'CODE128',
    })
    expect(config?.template.name.show).toBe(false)
    expect(config?.sizeKey).toBe('custom')
    expect(config?.widthMm).toBe(210)
    expect(config?.heightMm).toBe(10)
    expect(config?.copies).toBe(100)
    expect(config?.barcodeFormat).toBe('CODE128')
  })

  it('LC-03: القالب الخام القديم يُحفظ كقالب مع وراثة بقية القيم', () => {
    const config = normalizeProductLabelConfig({ price: { show: false } })
    expect(config?.template.price.show).toBe(false)
    expect(config?.sizeKey).toBeNull()
    expect(config?.widthMm).toBeNull()
    expect(config?.heightMm).toBeNull()
    expect(config?.copies).toBeNull()
    expect(config?.barcodeFormat).toBeNull()
  })

  it('LC-04: الدمج يورّث الحقول غير المخصصة من الإعدادات العامة', () => {
    const config = normalizeProductLabelConfig({
      version: 1,
      template: { name: { show: false } },
      sizeKey: 'custom',
      widthMm: 60,
      heightMm: null,
      copies: null,
      barcodeFormat: null,
    }) as ProductLabelConfig
    const effective = resolveProductLabelConfig(config, fallback)
    expect(effective.template.name.show).toBe(false)
    expect(effective.sizeKey).toBe('custom')
    expect(effective.size.widthMm).toBe(60)
    expect(effective.size.heightMm).toBe(30)
    expect(effective.copies).toBe(3)
    expect(effective.barcodeFormat).toBe('auto')
  })

  it('LC-05: التخصيص الكامل لا يتأثر بتغيّر الإعدادات العامة', () => {
    const config = productLabelConfigFrom({
      template: normalizeLabelTemplate(undefined),
      sizeKey: '50x25',
      widthMm: 50,
      heightMm: 25,
      copies: 7,
      barcodeFormat: 'EAN13',
    })
    const effective = resolveProductLabelConfig(config, { ...fallback, sizeKey: '60x40', widthMm: 60, heightMm: 40, copies: 1 })
    expect(effective.size).toEqual({ widthMm: 50, heightMm: 25 })
    expect(effective.copies).toBe(7)
    expect(effective.barcodeFormat).toBe('EAN13')
  })

  it('LC-06: المقاس الجاهز يتقدّم على القيم المخزنة، والمخصص يستخدمها', () => {
    expect(resolveLabelSize('40x30', 99, 99)).toEqual({ widthMm: 40, heightMm: 30 })
    expect(resolveLabelSize('custom', 55, 35)).toEqual({ widthMm: 55, heightMm: 35 })
  })
})
