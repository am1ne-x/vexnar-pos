/**
 * Printing Unit Tests
 * اختبارات وحدة الطباعة الحرارية
 *
 * المراجع:
 * - src/server/utils/printing.ts:52 (generateInvoiceHtml)
 * - src/server/utils/printing.ts:143 (buildPrintPayload)
 */
import { describe, it, expect } from 'vitest'
import { generateInvoiceHtml, buildPrintPayload } from '../../src/server/utils/printing'
import type { PrintInvoiceData } from '../../src/server/utils/printing'

const sampleData: PrintInvoiceData = {
  storeName: 'متجر الاختبار',
  storeAddress: 'شارع الحبيب بورقيبة',
  storePhone: '0555555555',
  invoiceNumber: 'INV-2026-00001',
  createdAt: '2026-09-02T10:30:00Z',
  customerName: 'سارة بن علي',
  items: [
    { name: 'كريم مرطب', quantity: 2, unitPrice: 1500, total: 3000 },
    { name: 'شامبو', quantity: 1, unitPrice: 800, total: 800, discountAmount: 50 },
  ],
  totalAmount: 3800,
  discountAmount: 0,
  finalAmount: 3800,
  paidAmount: 2000,
  remainingAmount: 1800,
  notes: 'شكراً ل購物ك',
  width: '80mm',
}

describe('generateInvoiceHtml', () => {
  // S81: يجب أن يتضمن اسم المتجر
  it('S81: should contain store name', () => {
    const html = generateInvoiceHtml(sampleData)
    expect(html).toContain('متجر الاختبار')
  })

  // اسم الشركة يظهر في أعلى يسار الفاتورة بخط أسود، واسم المتجر هو العنوان الرئيسي
  it('S81b: should show the Vexnar brand line top-left above the store name', () => {
    const html = generateInvoiceHtml(sampleData)
    expect(html).toContain('Vexnar')
    expect(html.indexOf('Vexnar')).toBeLessThan(html.indexOf('متجر الاختبار'))
    const brandLine = html.match(/<div class="brandline"[^>]*>/)?.[0] ?? ''
    expect(brandLine).toContain('text-align:left')
    expect(brandLine).toContain('color:#000000')
    expect(brandLine).toContain('font-size:10.67px') // 8pt
  })

  // اسم متجر فارغ لا يُستبدل باسم العلامة ولا بعنوان الفاتورة
  it('S81c: should hide the store heading when the store name is empty', () => {
    const html = generateInvoiceHtml({ ...sampleData, storeName: '' })
    expect(html).not.toContain('class="brand"')
    expect(html).toContain('Vexnar')
  })

  // S82: يجب أن يتضمن رقم الفاتورة
  it('S82: should contain invoice number', () => {
    const html = generateInvoiceHtml(sampleData)
    expect(html).toContain('INV-2026-00001')
  })

  // S83: يجب أن يتضمن أسماء المنتجات
  it('S83: should contain product names', () => {
    const html = generateInvoiceHtml(sampleData)
    expect(html).toContain('كريم مرطب')
    expect(html).toContain('شامبو')
  })

  // S84: يجب أن يتضمن المبالغ
  it('S84: should contain amounts in DZD', () => {
    const html = generateInvoiceHtml(sampleData)
    expect(html).toContain('دج')
  })

  // S85: يجب أن يتضمن علامة RTL
  it('S85: should be RTL direction', () => {
    const html = generateInvoiceHtml(sampleData)
    expect(html).toContain('dir="rtl"')
    expect(html).toContain('lang="ar"')
  })

  // S86: يجب أن يتضمن المدفوع والمتبقي
  it('S86: should show paid and remaining', () => {
    const html = generateInvoiceHtml(sampleData)
    expect(html).toContain('المدفوع')
    expect(html).toContain('المتبقي')
  })

  // S87: خصم منتج يجب أن يظهر
  it('S87: should show item discount when present', () => {
    const html = generateInvoiceHtml(sampleData)
    expect(html).toContain('خصم')
  })

  // S88: عرض 58mm أصغر خط
  it('S88: should handle 58mm width', () => {
    const html = generateInvoiceHtml({ ...sampleData, width: '58mm' })
    expect(html).toContain('58mm')
  })

  // S89: XSS protection -不应包含 raw script
  it('S89: should escape HTML in store name (XSS protection)', () => {
    const xssData = { ...sampleData, storeName: '<script>alert("xss")</script>' }
    const html = generateInvoiceHtml(xssData)
    expect(html).not.toContain('<script>')
    expect(html).toContain('&lt;script&gt;')
  })

  // S90: بدون اسم عميل
  it('S90: should work without customer name', () => {
    const dataWithoutCustomer = { ...sampleData, customerName: undefined }
    const html = generateInvoiceHtml(dataWithoutCustomer)
    expect(html).not.toContain('الزبون')
  })

  // S91: بدون عنوان أو هاتف
  it('S91: should work without address or phone', () => {
    const minimalData = { ...sampleData, storeAddress: undefined, storePhone: undefined }
    const html = generateInvoiceHtml(minimalData)
    expect(html).toContain('متجر الاختبار')
  })
})

describe('buildPrintPayload', () => {
  // S92: يجب أن يُرجع payload بصيغة صحيحة
  it('S92: should return correct payload structure', () => {
    const payload = buildPrintPayload(sampleData)
    expect(payload.html).toContain('متجر الاختبار')
    expect(payload.width).toBe('80mm')
    expect(payload.copies).toBe(1)
  })

  // S93: يجب أن يدعم options مخصصة
  it('S93: should support custom options', () => {
    const payload = buildPrintPayload(sampleData, { width: '58mm', copies: 3, printerName: 'TSP' })
    expect(payload.width).toBe('58mm')
    expect(payload.copies).toBe(3)
    expect(payload.printerName).toBe('TSP')
  })
})