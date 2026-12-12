/**
 * Products Unit Tests
 * اختبارات وحدة المنتجات - validation + pagination + format
 *
 * المراجع:
 * - src/server/modules/products/products.validation.ts:5 (createProductSchema)
 * - src/server/utils/pagination.ts:23 (parsePagination)
 * - src/renderer/utils/format.ts:1 (formatDZD)
 */
import { describe, it, expect } from 'vitest'
import { createProductSchema, updateProductSchema } from '../../src/server/modules/products/products.validation'
import { parsePagination, buildPaginationResult } from '../../src/server/utils/pagination'
import { formatDZD, isExpired, isNearExpiry } from '../../src/renderer/utils/format'

// ═══════════════════════════════════════════════════════════
// اختبارات Validation للمنتجات
// ═══════════════════════════════════════════════════════════
describe('createProductSchema validation', () => {
  // S26: منتج صحيح
  it('S26: should accept a valid product', () => {
    const result = createProductSchema.parse({
      name: 'شامبو',
      barcode: '123456789',
      unit: 'pcs',
      purchase_price: 100,
      sale_price: 150,
      min_quantity: 5,
    })
    expect(result.name).toBe('شامبو')
    expect(result.unit).toBe('pcs')
    expect(result.sale_price).toBe(150)
  })

  // S27: اسم فارغ مرفوض
  it('S27: should reject empty name', () => {
    expect(() => createProductSchema.parse({ name: '', sale_price: 100 })).toThrow()
  })

  // S28: سعر بيع سالب مرفوض
  it('S28: should reject negative sale price', () => {
    expect(() => createProductSchema.parse({ name: 'منتج', sale_price: -5 })).toThrow()
  })

  // S29: سعر بيع صفر مرفوض (يجب أن يكون موجباً)
  it('S29: should reject zero sale price', () => {
    expect(() => createProductSchema.parse({ name: 'منتج', sale_price: 0 })).toThrow()
  })

  // S30: سعر شراء سالب مرفوض
  it('S30: should reject negative purchase price', () => {
    expect(() => createProductSchema.parse({ name: 'منتج', sale_price: 100, purchase_price: -10 })).toThrow()
  })

  // S31: وحدة غير صالحة مرفوضة
  it('S31: should reject invalid unit', () => {
    expect(() => createProductSchema.parse({ name: 'منتج', sale_price: 100, unit: 'box' })).toThrow()
  })

  // S32: barcode فارغ يُحوّل إلى null
  it('S32: should convert empty barcode to null', () => {
    const result = createProductSchema.parse({ name: 'منتج', sale_price: 100, barcode: '' })
    expect(result.barcode).toBeNull()
  })

  // S33: تاريخ صلاحية غير صالح مرفوض
  it('S33: should reject invalid expiry date', () => {
    expect(() => createProductSchema.parse({ name: 'منتج', sale_price: 100, expiry_date: 'not-a-date' })).toThrow()
  })

  // S34: تاريخ صلاحية صالح مقبول
  it('S34: should accept valid expiry date', () => {
    const result = createProductSchema.parse({ name: 'منتج', sale_price: 100, expiry_date: '2027-01-01' })
    expect(result.expiry_date).toBe('2027-01-01')
  })

  // S35: update schema partial - يمكن تحديث حقل واحد فقط
  it('S35: updateProductSchema should allow partial updates', () => {
    const result = updateProductSchema.parse({ sale_price: 200 })
    expect(result.sale_price).toBe(200)
    expect(result.name).toBeUndefined()
  })

  // S36: update schema مع حقل واحد فقط
  it('S36: updateProductSchema should allow empty object', () => {
    const result = updateProductSchema.parse({})
    expect(result).toEqual({})
  })

  // S36b: حقول التفاصيل الجديدة اختيارية وتُقبل
  it('S36b: should accept new detail fields (brand/model/description/notes/location)', () => {
    const result = createProductSchema.parse({
      name: 'شوكولاتة سنكرز',
      sale_price: 100,
      brand: 'Mars',
      model: 'سنكرز',
      description: 'شوكولاتة لذيذة',
      notes: 'ملاحظة',
      location: 'الرف A1',
    })
    expect(result.brand).toBe('Mars')
    expect(result.model).toBe('سنكرز')
    expect(result.location).toBe('الرف A1')
  })

  // S36c: القيم الفارغة تتحول إلى null
  it('S36c: should convert empty detail fields to null', () => {
    const result = createProductSchema.parse({ name: 'منتج', sale_price: 100, brand: '', location: '  ' })
    expect(result.brand).toBeNull()
    expect(result.location).toBeNull()
  })

  // S36d: الطول الزائد مرفوض
  it('S36d: should reject overlong brand', () => {
    expect(() => createProductSchema.parse({ name: 'منتج', sale_price: 100, brand: 'x'.repeat(101) })).toThrow()
  })

  // S36e: MySQL يعيد DECIMAL كنص — يجب قبولها وتحويلها إلى أرقام (سبب فشل حفظ صورة المنتج)
  it('S36e: يقبل أسعاراً عشرية نصية من MySQL ويحوّلها أرقاماً', () => {
    const result = updateProductSchema.parse({
      purchase_price: '100.0000',
      sale_price: '200.00',
      min_quantity: '0.000',
      quantity: '100.000',
      piece_price: null,
      old_price: null,
    })
    expect(result.purchase_price).toBe(100)
    expect(result.sale_price).toBe(200)
    expect(result.min_quantity).toBe(0)
    expect(result.quantity).toBe(100)
    // القيم الفارغة تبقى null ولا تتحول إلى صفر
    expect(result.piece_price).toBeNull()
    expect(result.old_price).toBeNull()
  })

  // S36f: النص الفارغ في حقل اختياري يُعامل كـ null، والنص غير الرقمي يُرفض
  it('S36f: الحقل الاختياري الفارغ null والنص غير الرقمي مرفوض', () => {
    expect(updateProductSchema.parse({ piece_price: '' }).piece_price).toBeNull()
    expect(() => updateProductSchema.parse({ sale_price: 'abc' })).toThrow()
  })
})

// ═══════════════════════════════════════════════════════════
// اختبارات Pagination
// ═══════════════════════════════════════════════════════════
describe('parsePagination', () => {
  it('S37: should parse valid pagination', () => {
    const result = parsePagination({ page: '2', limit: '10' })
    expect(result.page).toBe(2)
    expect(result.limit).toBe(10)
    expect(result.offset).toBe(10)
  })

  it('S38: should default to page 1 limit 20', () => {
    const result = parsePagination({})
    expect(result.page).toBe(1)
    expect(result.limit).toBe(20)
    expect(result.offset).toBe(0)
  })

  it('S39: should clamp limit to max 100', () => {
    const result = parsePagination({ limit: '500' })
    expect(result.limit).toBe(100)
  })

  it('S40: should handle invalid page as 1', () => {
    const result = parsePagination({ page: 'abc' })
    expect(result.page).toBe(1)
  })

  it('S41: should handle negative page as 1', () => {
    const result = parsePagination({ page: '-5' })
    expect(result.page).toBe(1)
  })

  it('S42: should handle zero limit as 20', () => {
    const result = parsePagination({ limit: '0' })
    expect(result.limit).toBe(20)
  })
})

describe('buildPaginationResult', () => {
  it('S43: should build pagination result correctly', () => {
    const result = buildPaginationResult([1, 2, 3], 25, { page: 1, limit: 10, offset: 0 })
    expect(result.data).toHaveLength(3)
    expect(result.pagination.total).toBe(25)
    expect(result.pagination.totalPages).toBe(3)
    expect(result.pagination.hasNext).toBe(true)
    expect(result.pagination.hasPrev).toBe(false)
  })

  it('S44: should handle last page', () => {
    const result = buildPaginationResult([1], 21, { page: 3, limit: 10, offset: 20 })
    expect(result.pagination.hasNext).toBe(false)
    expect(result.pagination.hasPrev).toBe(true)
  })

  it('S45: should handle empty data', () => {
    const result = buildPaginationResult([], 0, { page: 1, limit: 10, offset: 0 })
    expect(result.pagination.totalPages).toBe(1)
    expect(result.pagination.hasNext).toBe(false)
  })
})

// ═══════════════════════════════════════════════════════════
// اختبارات Formatting
// ═══════════════════════════════════════════════════════════
describe('formatDZD', () => {
  it('S46: should format number with DZD suffix', () => {
    expect(formatDZD(100)).toContain('دج')
  })

  it('S47: should handle null/undefined as 0', () => {
    expect(formatDZD(null)).toContain('دج')
    expect(formatDZD(undefined)).toContain('دج')
  })

  it('S48: should handle string numbers', () => {
    expect(formatDZD('150.5')).toContain('دج')
  })

  it('S49: should handle NaN as 0 دج', () => {
    expect(formatDZD('abc')).toBe('0 دج')
  })
})

describe('isExpired / isNearExpiry', () => {
  it('S50: should detect expired product', () => {
    expect(isExpired('2020-01-01')).toBe(true)
  })

  it('S51: should detect non-expired product', () => {
    const future = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString()
    expect(isExpired(future)).toBe(false)
  })

  it('S52: should handle null expiry', () => {
    expect(isExpired(null)).toBe(false)
    expect(isExpired(undefined)).toBe(false)
  })

  it('S53: should detect near expiry within 7 days', () => {
    const near = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString()
    expect(isNearExpiry(near)).toBe(true)
  })

  it('S54: should not flag far expiry', () => {
    const far = new Date(Date.now() + 90 * 24 * 60 * 60 * 1000).toISOString()
    expect(isNearExpiry(far)).toBe(false)
  })

  it('S55: should handle null near expiry', () => {
    expect(isNearExpiry(null)).toBe(false)
  })
})