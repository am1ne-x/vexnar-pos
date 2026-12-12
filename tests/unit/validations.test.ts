/**
 * Expenses & Other Validations Unit Tests
 * اختبارات وحدة التحقق للمصاريف والموردين والزبائن والمخزون
 *
 * المراجع:
 * - src/server/modules/expenses/expenses.validation.ts:3 (createExpenseSchema)
 * - src/server/modules/suppliers/suppliers.validation.ts:3 (createSupplierSchema)
 * - src/server/modules/customers/customers.validation.ts:3 (createCustomerSchema)
 * - src/server/modules/inventory/inventory.validation.ts:12 (adjustmentSchema)
 * - src/server/modules/reports/reports.validation.ts:3 (reportQuerySchema)
 */
import { describe, it, expect } from 'vitest'
import { createExpenseSchema, createCategorySchema } from '../../src/server/modules/expenses/expenses.validation'
import { createSupplierSchema } from '../../src/server/modules/suppliers/suppliers.validation'
import { createCustomerSchema } from '../../src/server/modules/customers/customers.validation'
import { adjustmentSchema, countCreateSchema } from '../../src/server/modules/inventory/inventory.validation'
import { reportQuerySchema, exportQuerySchema } from '../../src/server/modules/reports/reports.validation'
import { createProductSchema, sanitizeExtraBarcodes, MAX_EXTRA_BARCODES } from '../../src/server/modules/products/products.validation'

// ═══════════════════════════════════════════════════════════
// اختبارات Validation للمصاريف
// ═══════════════════════════════════════════════════════════
describe('createExpenseSchema validation', () => {
  it('S94: should accept valid expense', () => {
    const result = createExpenseSchema.parse({
      amount: 5000,
      description: 'إيجار محل',
      expense_date: '2026-09-01',
    })
    expect(result.amount).toBe(5000)
    expect(result.description).toBe('إيجار محل')
  })

  it('S95: should reject zero amount', () => {
    expect(() => createExpenseSchema.parse({
      amount: 0,
      description: 'test',
      expense_date: '2026-09-01',
    })).toThrow()
  })

  it('S96: should reject negative amount', () => {
    expect(() => createExpenseSchema.parse({
      amount: -100,
      description: 'test',
      expense_date: '2026-09-01',
    })).toThrow()
  })

  it('S97: should reject empty description', () => {
    expect(() => createExpenseSchema.parse({
      amount: 100,
      description: '',
      expense_date: '2026-09-01',
    })).toThrow()
  })

  it('S98: should reject invalid date', () => {
    expect(() => createExpenseSchema.parse({
      amount: 100,
      description: 'test',
      expense_date: 'not-date',
    })).toThrow()
  })

  it('S99: should accept optional notes', () => {
    const result = createExpenseSchema.parse({
      amount: 100,
      description: 'test',
      expense_date: '2026-09-01',
      notes: 'ملاحظة',
    })
    expect(result.notes).toBe('ملاحظة')
  })
})

describe('createCategorySchema validation', () => {
  it('S100: should accept valid category', () => {
    const result = createCategorySchema.parse({ name: 'إيجار' })
    expect(result.name).toBe('إيجار')
  })

  it('S101: should trim whitespace', () => {
    const result = createCategorySchema.parse({ name: '  إيجار  ' })
    expect(result.name).toBe('إيجار')
  })
})

// ═══════════════════════════════════════════════════════════
// اختبارات Validation للموردين
// ═══════════════════════════════════════════════════════════
describe('createSupplierSchema validation', () => {
  it('S102: should accept valid supplier', () => {
    const result = createSupplierSchema.parse({
      name: 'مورد التجميل',
      phone: '0555555555',
    })
    expect(result.name).toBe('مورد التجميل')
  })

  it('S103: should reject empty name', () => {
    expect(() => createSupplierSchema.parse({ name: '' })).toThrow()
  })

  it('S104: should trim name', () => {
    const result = createSupplierSchema.parse({ name: '  مورد  ' })
    expect(result.name).toBe('مورد')
  })

  it('should accept an optional opening debt for a supplier', () => {
    const result = createSupplierSchema.parse({ name: 'مورد قديم', opening_debt: 4500 })
    expect(result.opening_debt).toBe(4500)
    expect(createSupplierSchema.parse({ name: 'مورد جديد' }).opening_debt).toBeUndefined()
  })

  it('should reject a negative opening debt for a supplier', () => {
    expect(() => createSupplierSchema.parse({ name: 'مورد', opening_debt: -1 })).toThrow()
  })
})

// ═══════════════════════════════════════════════════════════
// اختبارات Validation للزبائن
// ═══════════════════════════════════════════════════════════
describe('createCustomerSchema validation', () => {
  it('S105: should accept valid customer', () => {
    const result = createCustomerSchema.parse({ name: 'سارة' })
    expect(result.name).toBe('سارة')
  })

  it('S106: should reject empty name', () => {
    expect(() => createCustomerSchema.parse({ name: '' })).toThrow()
  })

  it('S107: should accept optional phone', () => {
    const result = createCustomerSchema.parse({ name: 'أحمد', phone: '0661234567' })
    expect(result.phone).toBe('0661234567')
  })

  it('should accept an optional opening debt for a customer', () => {
    const result = createCustomerSchema.parse({ name: 'زبون قديم', opening_debt: 5000 })
    expect(result.opening_debt).toBe(5000)
    expect(createCustomerSchema.parse({ name: 'زبون جديد' }).opening_debt).toBeUndefined()
  })

  it('should reject a negative opening debt for a customer', () => {
    expect(() => createCustomerSchema.parse({ name: 'زبون', opening_debt: -1 })).toThrow()
  })
})

// ═══════════════════════════════════════════════════════════
// اختبارات Validation للمخزون (adjustment)
// ═══════════════════════════════════════════════════════════
describe('adjustmentSchema validation', () => {
  it('S108: should accept valid adjustment (out)', () => {
    const result = adjustmentSchema.parse({
      product_id: 1,
      type: 'damage',
      quantity: 5,
      direction: 'out',
    })
    expect(result.direction).toBe('out')
  })

  it('S109: should accept valid adjustment (in)', () => {
    const result = adjustmentSchema.parse({
      product_id: 1,
      type: 'adjustment',
      quantity: 10,
      direction: 'in',
    })
    expect(result.direction).toBe('in')
  })

  it('S110: should reject invalid direction', () => {
    expect(() => adjustmentSchema.parse({
      product_id: 1,
      type: 'damage',
      quantity: 5,
      direction: 'invalid',
    })).toThrow()
  })

  it('S111: should default direction to out', () => {
    const result = adjustmentSchema.parse({
      product_id: 1,
      type: 'damage',
      quantity: 5,
    })
    expect(result.direction).toBe('out')
  })

  it('S112: should reject zero quantity', () => {
    expect(() => adjustmentSchema.parse({
      product_id: 1,
      type: 'damage',
      quantity: 0,
    })).toThrow()
  })
})

describe('countCreateSchema validation', () => {
  it('S113: should accept valid inventory count', () => {
    const result = countCreateSchema.parse({
      notes: 'جرد شهري',
      items: [
        { product_id: 1, system_quantity: 10, counted_quantity: 9 },
      ],
    })
    expect(result.items).toHaveLength(1)
  })

  it('S114: should accept empty items', () => {
    const result = countCreateSchema.parse({ notes: 'test' })
    expect(result.items).toBeUndefined()
  })

  it('S114b: should accept negative system quantity (allowed negative stock)', () => {
    const result = countCreateSchema.parse({
      items: [{ product_id: 1, system_quantity: -5, counted_quantity: 0 }],
    })
    expect(result.items?.[0].system_quantity).toBe(-5)
  })
})

// ═══════════════════════════════════════════════════════════
// اختبارات Validation للتقارير
// ═══════════════════════════════════════════════════════════
describe('reportQuerySchema validation', () => {
  it('S115: should accept empty query', () => {
    const result = reportQuerySchema.parse({})
    expect(result.groupBy).toBe('day')
  })

  it('S116: should accept valid date range', () => {
    const result = reportQuerySchema.parse({
      from: '2026-01-01',
      to: '2026-12-31',
    })
    expect(result.from).toBe('2026-01-01')
  })

  it('S117: should reject invalid date', () => {
    expect(() => reportQuerySchema.parse({ from: 'bad-date' })).toThrow()
  })
})

describe('exportQuerySchema validation', () => {
  it('S118: should accept valid export query', () => {
    const result = exportQuerySchema.parse({ report: 'sales', format: 'pdf' })
    expect(result.report).toBe('sales')
    expect(result.format).toBe('pdf')
  })

  it('S119: should default format to json', () => {
    const result = exportQuerySchema.parse({ report: 'sales' })
    expect(result.format).toBe('json')
  })

  it('S120: should reject invalid report type', () => {
    expect(() => exportQuerySchema.parse({ report: 'invalid' })).toThrow()
  })
})

// ═══════════════════════════════════════════════════════════
// اختبارات التحقق من الباركودات الإضافية للمنتج
// ═══════════════════════════════════════════════════════════
describe('product extra barcodes validation', () => {
  const baseProduct = {
    name: 'منتج اختبار',
    sale_price: 100,
  }

  it('S121: ينظّف الباركودات الإضافية من الفراغات والمكرر', () => {
    const result = createProductSchema.parse({
      ...baseProduct,
      extra_barcodes: [' 111 ', '222', '111', '', '  '],
    })
    expect(result.extra_barcodes).toEqual(['111', '222'])
  })

  it('S122: يقبل الحد الأقصى من الباركودات الإضافية', () => {
    const codes = Array.from({ length: MAX_EXTRA_BARCODES }, (_, i) => `CODE-${i + 1}`)
    const result = createProductSchema.parse({ ...baseProduct, extra_barcodes: codes })
    expect(result.extra_barcodes).toHaveLength(MAX_EXTRA_BARCODES)
  })

  it('S123: يرفض أكثر من الحد الأقصى', () => {
    const codes = Array.from({ length: MAX_EXTRA_BARCODES + 1 }, (_, i) => `CODE-${i + 1}`)
    expect(() => createProductSchema.parse({ ...baseProduct, extra_barcodes: codes })).toThrow()
  })

  it('S124: sanitizeExtraBarcodes يتجاهل القيم غير الصالحة', () => {
    expect(sanitizeExtraBarcodes(null)).toEqual([])
    expect(sanitizeExtraBarcodes(['', '  '])).toEqual([])
    expect(sanitizeExtraBarcodes(['777', '777', '888'])).toEqual(['777', '888'])
  })
})