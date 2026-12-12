import { describe, it, expect, vi, beforeEach } from 'vitest'

const { getByBarcode } = vi.hoisted(() => ({ getByBarcode: vi.fn() }))

vi.mock('../../src/renderer/api/client', () => ({
  api: { products: { getByBarcode } },
  isWebMode: () => true,
}))

import {
  barcodeVariants,
  sanitizeScannedCode,
  resolveProductByBarcode,
  productLabel,
} from '../../src/renderer/utils/barcodeScan'

describe('sanitizeScannedCode', () => {
  it('يزيل محارف التحكم ويجمع المسافات', () => {
    expect(sanitizeScannedCode(' 12345 \n\t 678 ')).toBe('12345 678')
    expect(sanitizeScannedCode('\u0000 4006381333931 \u001f')).toBe('4006381333931')
  })

  it('يتعامل مع القيم الفارغة', () => {
    expect(sanitizeScannedCode('')).toBe('')
    expect(sanitizeScannedCode('   ')).toBe('')
  })
})

describe('barcodeVariants', () => {
  it('يحافظ على الباركود العادي', () => {
    expect(barcodeVariants('4006381333931')).toEqual(['4006381333931'])
  })

  it('يضيف صيغة 12 رقماً لباركود EAN-13 الذي يبدأ بصفر', () => {
    expect(barcodeVariants('0123456789012')).toEqual(['0123456789012', '123456789012'])
  })

  it('يضيف صفراً لباركود UPC-A المكوّن من 12 رقماً', () => {
    expect(barcodeVariants('123456789012')).toEqual(['123456789012', '0123456789012'])
  })

  it('ينظف المدخل قبل توليد الصيغ ويرجع مصفوفة فارغة للفراغ', () => {
    expect(barcodeVariants('  ABC-123  ')).toEqual(['ABC-123'])
    expect(barcodeVariants('')).toEqual([])
  })
})

describe('resolveProductByBarcode', () => {
  beforeEach(() => getByBarcode.mockReset())

  it('يبحث بالصيغة الأصلية ثم بالصيغة البديلة ويرجع المنتج', async () => {
    getByBarcode
      .mockRejectedValueOnce(new Error('not found'))
      .mockResolvedValueOnce({ id: 7, name: 'منتج', barcode: '0123456789012' })

    const result = await resolveProductByBarcode('123456789012')

    expect(getByBarcode).toHaveBeenNthCalledWith(1, '123456789012')
    expect(getByBarcode).toHaveBeenNthCalledWith(2, '0123456789012')
    expect(result?.code).toBe('0123456789012')
    expect(result?.product.id).toBe(7)
  })

  it('يرجع null إذا لم يوجد المنتج', async () => {
    getByBarcode.mockResolvedValue(null)
    await expect(resolveProductByBarcode('ABC-123')).resolves.toBeNull()
  })
})

describe('productLabel', () => {
  it('يرجع الاسم وحده', () => {
    expect(productLabel({ name: 'أحمر شفاه' })).toBe('أحمر شفاه')
  })

  it('يرجع تسمية افتراضية عند غياب الاسم', () => {
    expect(productLabel({})).toBe('المنتج')
  })
})
