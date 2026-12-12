/**
 * إعدادات ملصق خاصة بكل منتج — اختبارات خدمة المنتجات.
 *
 * القاعدة: label_template = NULL يعني وراثة إعدادات الملصق العامة من الإعدادات.
 * القيمة الجديدة حزمة JSON (version=1) تحوي القالب والمقاس والنسخ وصيغة الباركود،
 * أما القيمة القديمة (قالب خام) فتُقرأ كتخصيص تصميم فقط مع وراثة بقية الإعدادات.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createMockDb } from '../__mocks__/dbMock'

vi.mock('../../src/server/db/connection', () => ({
  getDb: vi.fn(),
  db: {},
}))

import { getDb } from '../../src/server/db/connection'
const mockGetDb = vi.mocked(getDb)

function seedProducts() {
  return createMockDb({
    products: [
      { id: 1, name: 'بيبسي', barcode: 'PEP-1', deleted_at: null, label_template: null },
      { id: 2, name: 'شامبو', barcode: 'SHA-2', deleted_at: null, label_template: null },
    ],
    categories: [],
    suppliers: [],
  })
}

const sampleConfig = {
  version: 1,
  template: { name: { show: false }, store: { show: false } },
  sizeKey: '50x30',
  widthMm: 50,
  heightMm: 30,
  copies: 5,
  barcodeFormat: 'CODE128',
}

describe('Product label config', () => {
  let mockDb: ReturnType<typeof seedProducts>

  beforeEach(() => {
    vi.clearAllMocks()
    mockDb = seedProducts()
    mockGetDb.mockReturnValue(mockDb.db as never)
  })

  it('LT-01: منتج بلا تخصيص يعيد null (وراثة الإعدادات العامة)', async () => {
    const { getProductLabelConfig } = await import('../../src/server/modules/products/products.service')
    await expect(getProductLabelConfig(1)).resolves.toBeNull()
  })

  it('LT-02: حفظ إعدادات يطبّعها ويقرأها مرة أخرى', async () => {
    const { setProductLabelConfig, getProductLabelConfig } = await import('../../src/server/modules/products/products.service')
    const saved = await setProductLabelConfig(1, sampleConfig)
    expect(saved).not.toBeNull()
    expect(saved?.version).toBe(1)
    expect(saved?.template.name.show).toBe(false)
    expect(saved?.template.store.show).toBe(false)
    expect(saved?.template.price.show).toBe(true)
    expect(saved?.sizeKey).toBe('50x30')
    expect(saved?.copies).toBe(5)
    expect(saved?.barcodeFormat).toBe('CODE128')

    const read = await getProductLabelConfig(1)
    expect(read?.template.name.show).toBe(false)
    expect(read?.sizeKey).toBe('50x30')
    expect(read?.copies).toBe(5)
    expect(read?.barcodeFormat).toBe('CODE128')
  })

  it('LT-03: التخصيص المحفوظ لا يمسّ منتجاً آخر', async () => {
    const { setProductLabelConfig, getProductLabelConfig } = await import('../../src/server/modules/products/products.service')
    await setProductLabelConfig(1, sampleConfig)
    await expect(getProductLabelConfig(2)).resolves.toBeNull()
    await expect(getProductLabelConfig(1)).resolves.toMatchObject({ sizeKey: '50x30' })
  })

  it('LT-04: null يعيد المنتج للوراثة ويمسح التخصيص', async () => {
    const { setProductLabelConfig, getProductLabelConfig } = await import('../../src/server/modules/products/products.service')
    await setProductLabelConfig(1, sampleConfig)
    await expect(setProductLabelConfig(1, null)).resolves.toBeNull()
    await expect(getProductLabelConfig(1)).resolves.toBeNull()
    expect(mockDb.getTable('products').find((r) => r.id === 1)?.label_template).toBeNull()
  })

  it('LT-05: الجلب الجماعي يعيد المنتجات ذات التخصيص فقط', async () => {
    const { setProductLabelConfig, getProductLabelConfigs } = await import('../../src/server/modules/products/products.service')
    await setProductLabelConfig(2, sampleConfig)
    const map = await getProductLabelConfigs([1, 2, 999])
    expect(Object.keys(map)).toEqual(['2'])
    expect(map[2].copies).toBe(5)
  })

  it('LT-06: منتج غير موجود يعطي 404', async () => {
    const { getProductLabelConfig, setProductLabelConfig } = await import('../../src/server/modules/products/products.service')
    await expect(getProductLabelConfig(99)).rejects.toThrow('المنتج غير موجود')
    await expect(setProductLabelConfig(99, sampleConfig)).rejects.toThrow('المنتج غير موجود')
  })

  it('LT-07: تخصيص تالف محفوظ في القاعدة لا يعطّل القراءة', async () => {
    mockDb.getTable('products').find((r) => r.id === 1)!.label_template = '{not-json'
    const { getProductLabelConfig } = await import('../../src/server/modules/products/products.service')
    await expect(getProductLabelConfig(1)).resolves.toBeNull()
  })

  it('LT-08: القالب الخام القديم يُقرأ كتخصيص تصميم مع وراثة المقاس والنسخ', async () => {
    mockDb.getTable('products').find((r) => r.id === 1)!.label_template = JSON.stringify({ name: { show: false } })
    const { getProductLabelConfig } = await import('../../src/server/modules/products/products.service')
    const read = await getProductLabelConfig(1)
    expect(read?.version).toBe(1)
    expect(read?.template.name.show).toBe(false)
    // null = يتبع الإعدادات العامة عند الدمج
    expect(read?.sizeKey).toBeNull()
    expect(read?.widthMm).toBeNull()
    expect(read?.copies).toBeNull()
    expect(read?.barcodeFormat).toBeNull()
  })

  it('LT-09: القيم الخارجة عن الحدود تُقيَّد بدل رفض الحفظ', async () => {
    const { setProductLabelConfig } = await import('../../src/server/modules/products/products.service')
    const saved = await setProductLabelConfig(1, {
      ...sampleConfig,
      widthMm: 999,
      heightMm: 1,
      copies: 9999,
      sizeKey: 'unknown',
      barcodeFormat: 'QR',
    })
    expect(saved?.widthMm).toBe(210)
    expect(saved?.heightMm).toBe(10)
    expect(saved?.copies).toBe(100)
    expect(saved?.sizeKey).toBeNull()
    expect(saved?.barcodeFormat).toBeNull()
  })
})
