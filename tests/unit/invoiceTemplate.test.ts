import { describe, it, expect } from 'vitest'
import { DEFAULT_INVOICE_TEMPLATE, normalizeInvoiceTemplate, INVOICE_LOGO_MAX_CHARS } from '../../src/common/utils/invoiceTemplate'
import { renderInvoiceHtml, type PrintInvoiceData } from '../../src/common/utils/invoiceRender'
import { generateInvoiceHtml } from '../../src/server/utils/printing'

const base: PrintInvoiceData = {
  storeName: 'متجر تجريبي',
  storeAddress: 'حي الأمل',
  storePhone: '0555000000',
  invoiceNumber: 'INV-1',
  createdAt: '2026-09-02T10:30:00Z',
  customerName: 'سارة',
  items: [{ name: 'صابون', quantity: 1, unitPrice: 100, total: 100 }],
  totalAmount: 100,
  discountAmount: 0,
  finalAmount: 100,
  paidAmount: 100,
  remainingAmount: 0,
}

describe('normalizeInvoiceTemplate', () => {
  it('بدون إدخال يعيد الافتراضي كاملاً', () => {
    expect(normalizeInvoiceTemplate(undefined)).toEqual(DEFAULT_INVOICE_TEMPLATE)
    expect(normalizeInvoiceTemplate('{not json')).toEqual(DEFAULT_INVOICE_TEMPLATE)
  })

  it('يقبل نص JSON ويدمج الحقول الجزئية مع الافتراضي', () => {
    const t = normalizeInvoiceTemplate(JSON.stringify({ header: { title: 'فاتورة بيع' } }))
    expect(t.header.title).toBe('فاتورة بيع')
    expect(t.header.nameBold).toBe(DEFAULT_INVOICE_TEMPLATE.header.nameBold)
    expect(t.paper).toEqual(DEFAULT_INVOICE_TEMPLATE.paper)
  })

  it('يقص الأرقام إلى نطاقها ويرفض القيم الخاطئة', () => {
    const t = normalizeInvoiceTemplate({
      paper: { baseFontPt: 999, marginTopMm: -4, feedLines: 2.7, fontFamily: 'Comic Sans', textColor: 'red' },
      totals: { decimals: 7, currencyPosition: 'middle' },
      header: { nameBold: 'yes' },
    })
    expect(t.paper.baseFontPt).toBe(20)
    expect(t.paper.marginTopMm).toBe(0)
    expect(t.paper.feedLines).toBe(3)
    expect(t.paper.fontFamily).toBe(DEFAULT_INVOICE_TEMPLATE.paper.fontFamily)
    expect(t.paper.textColor).toBe(DEFAULT_INVOICE_TEMPLATE.paper.textColor)
    expect(t.totals.decimals).toBe(2)
    expect(t.totals.currencyPosition).toBe(DEFAULT_INVOICE_TEMPLATE.totals.currencyPosition)
    expect(t.header.nameBold).toBe(DEFAULT_INVOICE_TEMPLATE.header.nameBold)
  })

  it('يرفض الشعار غير الصالح أو الكبير جداً', () => {
    expect(normalizeInvoiceTemplate({ logo: { dataUrl: '<script>x</script>' } }).logo.dataUrl).toBe('')
    const big = `data:image/png;base64,${'A'.repeat(INVOICE_LOGO_MAX_CHARS)}`
    expect(normalizeInvoiceTemplate({ logo: { dataUrl: big } }).logo.dataUrl).toBe('')
    const ok = 'data:image/png;base64,iVBORw0KGgo='
    expect(normalizeInvoiceTemplate({ logo: { dataUrl: ok } }).logo.dataUrl).toBe(ok)
  })
})

describe('renderInvoiceHtml — إظهار وإخفاء الأسطر', () => {
  it('يُظهر الباقي للزبون عند الدفع الزائد', () => {
    const html = renderInvoiceHtml({ ...base, paidAmount: 500, finalAmount: 100, changeAmount: 400 })
    expect(html).toContain('الباقي للزبون:')
    expect(html).toContain('400.00 دج')
  })

  it('يحسب الباقي من المدفوع والصافي إن لم يُرسل changeAmount', () => {
    const html = renderInvoiceHtml({ ...base, paidAmount: 150, finalAmount: 100, remainingAmount: 0 })
    expect(html).toContain('الباقي للزبون:')
    expect(html).toContain('50.00 دج')
  })

  it('لا يُظهر الباقي للزبون عند الدفع الكامل', () => {
    expect(renderInvoiceHtml(base)).not.toContain('الباقي للزبون:')
  })

  it('يُظهر المتبقي (الدين) عند الدفع الجزئي', () => {
    const html = renderInvoiceHtml({ ...base, paidAmount: 40, remainingAmount: 60 })
    expect(html).toContain('المتبقي:')
    expect(html).toContain('60.00 دج')
  })

  it('المفاتيح تتحكم في الأسطر والعناوين والحقول', () => {
    const html = generateInvoiceHtml({
      ...base,
      paidAmount: 150,
      changeAmount: 50,
      template: {
        header: { showName: false, showAddress: false, showPhone: false },
        details: { showCustomer: false, showDate: false },
        items: { showIndex: false, showUnitPrice: false, showLineTotal: false },
        totals: { showPaid: false, showChange: false, changeLabel: 'رصيد' },
        footer: { show: false },
      },
    })
    expect(html).not.toContain('متجر تجريبي')
    expect(html).not.toContain('حي الأمل')
    expect(html).not.toContain('الزبون:')
    expect(html).not.toContain('المدفوع:')
    expect(html).not.toContain('شكراً لزيارتكم')
    expect(html).not.toContain('رصيد')
    expect(html).toContain('صابون')
    expect(html).not.toContain('1. صابون')
  })

  it('العناوين المخصصة تظهر بدل الافتراضية', () => {
    const html = generateInvoiceHtml({
      ...base,
      template: { totals: { finalLabel: 'المجموع النهائي' }, footer: { text: 'شكراً جزيلاً' } },
    })
    expect(html).toContain('المجموع النهائي')
    expect(html).not.toContain('الصافي:')
    expect(html).toContain('شكراً جزيلاً')
  })

  it('يُهرّب نصوص القالب الخطرة', () => {
    const html = generateInvoiceHtml({ ...base, template: { header: { title: '<img src=x>' } } })
    expect(html).not.toContain('<img src=x>')
    expect(html).toContain('&lt;img src=x&gt;')
  })

  it('المقياس يكبّر الأبعاد ويُثبّت عرض الجسم للطباعة الخام', () => {
    const html = renderInvoiceHtml(base, { scale: 2, bodyWidthPx: 576 })
    expect(html).toContain('body { width:576px;')
  })

  it('المسافة بين أعمدة الكمية والسعر والإجمالي تُوسّع الأعمدة الرقمية', () => {
    const html = renderInvoiceHtml({ ...base, template: { items: { columnGapPt: 6 } } })
    expect(html).toContain('width:calc(')
    expect(normalizeInvoiceTemplate({ items: { columnGapPt: 999 } }).items.columnGapPt).toBe(30)
  })

  it('كل فاتورة تحمل باركود EAN-13 تحت التذييل', () => {
    const html = renderInvoiceHtml(base)
    expect(html).toContain('data-ean13=')
    expect(html).toContain('class="ean13-num"')
    expect(html.indexOf('شكراً لزيارتكم')).toBeLessThan(html.indexOf('data-ean13='))
  })

  it('الباركود يبقى إجبارياً حتى عند إخفاء نص التذييل، ويختلف باختلاف الفاتورة', () => {
    const a = renderInvoiceHtml({ ...base, template: { footer: { show: false } } })
    const b = renderInvoiceHtml({ ...base, invoiceNumber: 'INV-2026-00002' })
    expect(a).toContain('data-ean13=')
    expect(a).not.toContain('شكراً لزيارتكم')
    const code = (html: string): string => html.match(/data-ean13="(\d{13})"/)?.[1] || ''
    expect(code(a)).toHaveLength(13)
    expect(code(b)).not.toBe(code(a))
  })

  it('التحكم في حجم الباركود يغيّر العرض والارتفاع وحجم الرقم', () => {
    const html = renderInvoiceHtml({
      ...base,
      template: { footer: { barcodeWidthPct: 50, barcodeHeightMm: 20, barcodeValueFontPt: 12 } },
    })
    expect(html).toContain('width:50%')
    expect(html).toContain('height:75.59px')
    expect(html).toContain('class="ean13-num" style="font-size:16px"')
    const t = normalizeInvoiceTemplate({
      footer: { barcodeWidthPct: 999, barcodeHeightMm: 0, barcodeValueFontPt: 999 },
    })
    expect(t.footer.barcodeWidthPct).toBe(100)
    expect(t.footer.barcodeHeightMm).toBe(1)
    expect(t.footer.barcodeValueFontPt).toBe(30)
  })

  it('تاريخ الفاتورة يظهر بصيغة 2026/11/01 06:30 ص', () => {
    const local = new Date(2026, 10, 1, 6, 30)
    const html = renderInvoiceHtml({
      ...base,
      createdAt: local.toISOString(),
      template: { details: { dateFormat: 'datetime' } },
    })
    expect(html).toContain('2026/11/01 06:30 ص')
  })

  it('يدعم التاريخ فقط والوقت فقط بنفس الصيغة', () => {
    const local = new Date(2026, 10, 1, 18, 5)
    const dateHtml = renderInvoiceHtml({
      ...base,
      createdAt: local.toISOString(),
      template: { details: { dateFormat: 'date' } },
    })
    expect(dateHtml).toContain('2026/11/01')
    expect(dateHtml).not.toContain('06:05 م')
    const timeHtml = renderInvoiceHtml({
      ...base,
      createdAt: local.toISOString(),
      template: { details: { dateFormat: 'time' } },
    })
    expect(timeHtml).toContain('06:05 م')
  })
})
