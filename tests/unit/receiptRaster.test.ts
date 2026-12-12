import { describe, it, expect } from 'vitest'
import { buildReceiptRasterHtml, rasterWidthFor } from '../../src/main/services/escapos.service'
import type { PrintInvoiceData } from '../../src/server/utils/printing'

const data: PrintInvoiceData = {
  storeName: 'متجر',
  invoiceNumber: 'INV-1',
  createdAt: '2026-09-02T10:30:00Z',
  items: [{ name: 'صابون', quantity: 1, unitPrice: 100, total: 100 }],
  totalAmount: 100,
  discountAmount: 0,
  finalAmount: 100,
  paidAmount: 100,
  remainingAmount: 0,
}

describe('عرض الطباعة الخام حسب عرض الورق', () => {
  it('80mm يستخدم 576 نقطة و58mm يستخدم 384 نقطة', () => {
    expect(rasterWidthFor('80mm')).toBe(576)
    expect(rasterWidthFor('58mm')).toBe(384)
    expect(rasterWidthFor(undefined)).toBe(576)
  })

  it('HTML الفاتورة يتبع عرض الورق المختار', () => {
    expect(buildReceiptRasterHtml({ ...data, width: '58mm' })).toContain('body { width:384px;')
    expect(buildReceiptRasterHtml({ ...data, width: '80mm' })).toContain('body { width:576px;')
  })
})
