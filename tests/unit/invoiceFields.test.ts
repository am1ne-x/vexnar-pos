import { describe, it, expect } from 'vitest'
import { parseInvoiceHeaderFields } from '../../src/common/utils/invoiceFields'
import { generateInvoiceHtml } from '../../src/server/utils/printing'
import type { PrintInvoiceData } from '../../src/server/utils/printing'

const base: PrintInvoiceData = {
  storeName: 'متجر تجريبي',
  invoiceNumber: 'INV-1',
  createdAt: '2026-09-02T10:30:00Z',
  items: [{ name: 'صابون', quantity: 1, unitPrice: 100, total: 100 }],
  totalAmount: 100,
  discountAmount: 0,
  finalAmount: 100,
  paidAmount: 100,
  remainingAmount: 0,
}

describe('parseInvoiceHeaderFields', () => {
  it('يقرأ مصفوفة JSON ويتجاهل الحقول الفارغة', () => {
    const raw = JSON.stringify([
      { label: 'نوع المحل', value: 'مستحضرات تجميل' },
      { label: '', value: 'بدون اسم' },
      { label: 'بدون قيمة', value: '   ' },
    ])
    expect(parseInvoiceHeaderFields(raw)).toEqual([{ label: 'نوع المحل', value: 'مستحضرات تجميل' }])
  })

  it('يعيد قائمة فارغة لأي إدخال غير صالح', () => {
    expect(parseInvoiceHeaderFields('{not json')).toEqual([])
    expect(parseInvoiceHeaderFields(undefined)).toEqual([])
    expect(parseInvoiceHeaderFields({ label: 'x', value: 'y' })).toEqual([])
  })

  it('يقص الطول ويحدّ العدد بعشرين حقلاً', () => {
    const many = Array.from({ length: 30 }, (_, i) => ({ label: `حقل ${i}`, value: 'v' }))
    expect(parseInvoiceHeaderFields(many)).toHaveLength(20)
    const long = parseInvoiceHeaderFields([{ label: 'a'.repeat(60), value: 'b'.repeat(300) }])
    expect(long[0].label).toHaveLength(40)
    expect(long[0].value).toHaveLength(200)
  })
})

describe('الحقول الإضافية في الفاتورة', () => {
  it('تظهر في HTML الفاتورة تحت بيانات المتجر', () => {
    const html = generateInvoiceHtml({ ...base, headerFields: [{ label: 'نوع المحل', value: 'مستحضرات تجميل' }] })
    expect(html).toContain('نوع المحل: مستحضرات تجميل')
  })

  it('تُهرّب المحتوى الخطر', () => {
    const html = generateInvoiceHtml({ ...base, headerFields: [{ label: '<b>x</b>', value: '<img>' }] })
    expect(html).not.toContain('<b>x</b>')
    expect(html).toContain('&lt;img&gt;')
  })
})
