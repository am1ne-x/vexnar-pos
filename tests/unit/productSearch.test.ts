import { describe, it, expect } from 'vitest'
import { productMatchesQuery } from '../../src/renderer/utils/productSearch'

const product = {
  name: 'Chocolat Noir 100g',
  barcode: '6130000001234',
  extra_barcodes: ['6130000005678', '6130000009999'],
}

describe('productMatchesQuery', () => {
  it('يطابق كل المنتجات عند البحث الفارغ', () => {
    expect(productMatchesQuery(product, '')).toBe(true)
    expect(productMatchesQuery(product, '   ')).toBe(true)
  })

  it('يطابق الاسم دون حساسية لحالة الأحرف', () => {
    expect(productMatchesQuery(product, 'chocolat')).toBe(true)
    expect(productMatchesQuery(product, 'CHOCOLAT NOIR')).toBe(true)
  })

  it('يطابق الاسم العربي ويقبل المسافات الطرفية', () => {
    expect(productMatchesQuery({ name: 'شوكولاتة سوداء' }, '  شوكولاتة ')).toBe(true)
  })

  it('يطابق الباركود الأساسي كاملاً أو جزئياً', () => {
    expect(productMatchesQuery(product, '6130000001234')).toBe(true)
    expect(productMatchesQuery(product, '0001234')).toBe(true)
  })

  it('يطابق الباركودات الإضافية (مصفوفة)', () => {
    expect(productMatchesQuery(product, '6130000005678')).toBe(true)
    expect(productMatchesQuery(product, '0009999')).toBe(true)
  })

  it('يتعامل مع الباركودات الإضافية القادمة كنص JSON', () => {
    expect(productMatchesQuery({ name: 'منتج', extra_barcodes: '["111222"]' }, '111222')).toBe(true)
    expect(productMatchesQuery({ name: 'منتج', extra_barcodes: '[نص غير صالح]' }, '111222')).toBe(false)
  })

  it('لا يطابق نصاً غير موجود', () => {
    expect(productMatchesQuery(product, 'سكر')).toBe(false)
    expect(productMatchesQuery(product, '999888777')).toBe(false)
  })

  it('يتعامل مع الحقول الغائبة بأمان', () => {
    expect(productMatchesQuery({}, 'abc')).toBe(false)
    expect(productMatchesQuery({}, '')).toBe(true)
  })
})
