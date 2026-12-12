// @vitest-environment jsdom
/**
 * صفحة إعدادات الفاتورة الكاملة
 * - تعرض الحقول الإضافية وإعدادات الطابعة المحفوظة
 * - المعاينة تتضمن الحقول الإضافية
 * - الحفظ يرسل الحقول وإعدادات الطابعة إلى الإعدادات
 */
import React from 'react'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { InvoiceSettings } from '../../src/renderer/pages/InvoiceSettings'
import { api } from '../../src/renderer/api/client'

vi.mock('../../src/renderer/api/client', () => ({
  api: {
    settings: { get: vi.fn(), update: vi.fn() },
    printer: {
      listPrinters: vi.fn(),
      print: vi.fn(),
      openDrawer: vi.fn(),
      config: vi.fn(),
      discoverPrinters: vi.fn(),
      savePrinterSetup: vi.fn(),
      provisionPrinter: vi.fn(),
      testPrint: vi.fn(),
      onPrintersChanged: () => () => undefined,
    },
  },
  isElectron: () => false,
  isWebMode: () => true,
  getApiBase: () => '',
  clearAuthToken: vi.fn(),
}))

if (!window.matchMedia) {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: (query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }),
  })
}
if (!('ResizeObserver' in window)) {
  class ResizeObserverStub {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  }
  ;(window as unknown as { ResizeObserver: typeof ResizeObserverStub }).ResizeObserver = ResizeObserverStub
}

const renderPage = () =>
  render(React.createElement(MemoryRouter, null, React.createElement(InvoiceSettings)))

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(api.settings.get).mockResolvedValue({
    merged: {
      store_name: 'متجر الاختبار',
      store_address: 'حي الأمل',
      store_phone: '0555000000',
      invoice_fields: JSON.stringify([{ label: 'نوع المحل', value: 'مستحضرات تجميل' }]),
      printer_name: 'XP-80',
      printer_label_name: 'XP-80',
      printer_width: '58mm',
      printer_mode: 'escpos',
    },
  } as never)
  vi.mocked(api.printer.listPrinters).mockResolvedValue([{ name: 'XP-80', isDefault: true }] as never)
  vi.mocked(api.printer.config).mockResolvedValue({
    invoiceName: 'XP-80',
    labelName: 'XP-80',
    width: '58mm',
    mode: 'escpos',
    labelMode: 'tspl',
    labelDpi: 203,
    labelGapMm: 2,
  } as never)
  vi.mocked(api.printer.discoverPrinters).mockResolvedValue({ printers: [], suggestion: null } as never)
  vi.mocked(api.settings.update).mockResolvedValue({} as never)
})

describe('صفحة إعدادات الفاتورة', () => {
  it('تعرض الحقل الإضافي المحفوظ داخل القائمة', async () => {
    renderPage()
    expect(await screen.findByDisplayValue('نوع المحل')).toBeTruthy()
    expect(await screen.findByDisplayValue('مستحضرات تجميل')).toBeTruthy()
  })

  it('تعرض قسم باركود الفاتورة مع التحكم في حجمه', async () => {
    renderPage()
    expect(await screen.findByText('باركود الفاتورة (EAN-13)')).toBeTruthy()
    expect(await screen.findByText('عرض الباركود (% من عرض الورق)')).toBeTruthy()
    expect(await screen.findByText('ارتفاع الباركود (مم)')).toBeTruthy()
    expect(await screen.findByText('حجم خط الرقم تحت الباركود (pt)')).toBeTruthy()
  })

  it('يقبل عرض باركود صغيراً (10%) دون إرجاع القيمة', async () => {
    renderPage()
    await screen.findByDisplayValue('نوع المحل')
    const input = screen.getByLabelText('عرض الباركود (% من عرض الورق)') as HTMLInputElement
    fireEvent.change(input, { target: { value: '10' } })
    fireEvent.blur(input)
    await waitFor(() => expect(input.value).toBe('10'))
  })

  it('المعاينة تعرض الحقل الإضافي وبيانات المتجر', async () => {
    const { container } = renderPage()
    await waitFor(() => {
      const iframe = container.querySelector('iframe')
      expect(iframe?.getAttribute('srcdoc')).toContain('نوع المحل: مستحضرات تجميل')
    })
    const srcdoc = container.querySelector('iframe')?.getAttribute('srcdoc') || ''
    expect(srcdoc).toContain('متجر الاختبار')
    expect(srcdoc).toContain('حي الأمل')
  })

  it('الحفظ يرسل الحقول وإعدادات الطابعة', async () => {
    renderPage()
    await screen.findByDisplayValue('نوع المحل')
    fireEvent.click(screen.getByText('حفظ إعدادات الفاتورة'))
    await waitFor(() => expect(api.settings.update).toHaveBeenCalled())
    expect(api.settings.update).toHaveBeenCalledWith({
      invoice_fields: [{ label: 'نوع المحل', value: 'مستحضرات تجميل' }],
      printer_name: 'XP-80',
      printer_width: '58mm',
      printer_mode: 'escpos',
      invoice_template: expect.objectContaining({ paper: expect.objectContaining({ baseFontPt: 9 }) }),
    })
  })

  it('الحفظ يرسل تخصيص الفاتورة المحفوظ كاملاً', async () => {
    vi.mocked(api.settings.get).mockResolvedValueOnce({
      merged: {
        store_name: 'متجر الاختبار',
        invoice_template: JSON.stringify({ header: { title: 'فاتورة بيع', nameFontPt: 16 }, totals: { changeLabel: 'الباقي' } }),
      },
    } as never)
    renderPage()
    await waitFor(() => expect(api.settings.get).toHaveBeenCalled())
    fireEvent.click(screen.getByText('حفظ إعدادات الفاتورة'))
    await waitFor(() => expect(api.settings.update).toHaveBeenCalled())
    const sent = vi.mocked(api.settings.update).mock.calls[0][0] as { invoice_template: { header: { title: string; nameFontPt: number }; totals: { changeLabel: string } } }
    expect(sent.invoice_template.header.title).toBe('فاتورة بيع')
    expect(sent.invoice_template.header.nameFontPt).toBe(16)
    expect(sent.invoice_template.totals.changeLabel).toBe('الباقي')
  })

  it('لا يسمح بالحفظ قبل نجاح تحميل الإعدادات', async () => {
    vi.mocked(api.settings.get).mockRejectedValueOnce(new Error('قاعدة البيانات غير متاحة'))
    renderPage()

    expect(await screen.findByText('تعذر تحميل إعدادات الفاتورة')).toBeTruthy()

    const saveButton = screen.getByText('حفظ إعدادات الفاتورة').closest('button') as HTMLButtonElement | null
    expect(saveButton).toBeTruthy()
    expect(saveButton?.disabled).toBe(true)

    if (saveButton) fireEvent.click(saveButton)
    await waitFor(() => expect(api.settings.update).not.toHaveBeenCalled())
  })

  it('يعرض تبويب إعدادات الملصقات ويحفظ إعداداته', async () => {
    renderPage()
    await screen.findByDisplayValue('نوع المحل')
    fireEvent.click(screen.getByRole('tab', { name: 'إعدادات الملصقات' }))

    const copies = (await screen.findByLabelText('عدد النسخ الافتراضي')) as HTMLInputElement
    fireEvent.change(copies, { target: { value: '5' } })
    fireEvent.blur(copies)
    await waitFor(() => expect(copies.value).toBe('5'))

    fireEvent.click(screen.getByText('حفظ إعدادات الملصقات'))
    await waitFor(() => expect(api.settings.update).toHaveBeenCalled())
    expect(api.settings.update).toHaveBeenCalledWith(
      expect.objectContaining({
        label_copies: 5,
        label_size_key: '40x30',
        label_barcode_format: 'auto',
        printer_label_name: 'XP-80',
        printer_label_mode: 'tspl',
        printer_label_dpi: 203,
        printer_label_gap: 2,
        label_template: expect.objectContaining({
          price: expect.objectContaining({ show: true }),
          barcode: expect.objectContaining({ show: true }),
        }),
      })
    )
  })

  it('يعرض إعدادات طابعة الملصقات كاملة داخل تبويب الملصقات', async () => {
    renderPage()
    await screen.findByDisplayValue('نوع المحل')
    fireEvent.click(screen.getByRole('tab', { name: 'إعدادات الملصقات' }))

    const panel = document.getElementById('rc-tabs-test-panel-labels') as HTMLElement
    expect(await within(panel).findByText('طابعة الملصقات')).toBeTruthy()
    expect(within(panel).getByText('طريقة طباعة الملصقات')).toBeTruthy()
    expect(within(panel).getByText('دقة طابعة الملصقات')).toBeTruthy()
    expect(await within(panel).findByLabelText('الفجوة بين الملصقات (مم)')).toBeTruthy()
  })

  it('يعرض مؤشر تغييرات غير محفوظة ويخفيه بعد الحفظ', async () => {
    renderPage()
    await screen.findByDisplayValue('نوع المحل')
    fireEvent.click(screen.getByRole('tab', { name: 'إعدادات الملصقات' }))

    const copies = (await screen.findByLabelText('عدد النسخ الافتراضي')) as HTMLInputElement
    fireEvent.change(copies, { target: { value: '6' } })
    fireEvent.blur(copies)
    expect(await screen.findByText('تغييرات غير محفوظة')).toBeTruthy()

    fireEvent.click(screen.getByText('حفظ إعدادات الملصقات'))
    await waitFor(() => expect(api.settings.update).toHaveBeenCalled())
    await waitFor(() => expect(screen.queryByText('تغييرات غير محفوظة')).toBeNull())
  })

  it('لا يعرض خيار «المسافة بين الكتل» غير المستخدم', async () => {
    renderPage()
    await screen.findByDisplayValue('نوع المحل')
    fireEvent.click(screen.getByRole('tab', { name: 'إعدادات الملصقات' }))
    expect(screen.queryByText('المسافة بين الكتل (مم)')).toBeNull()
  })

  it('يقرأ قائمة الطابعات عند الفتح بتجاوز الكاش', async () => {
    renderPage()
    await screen.findByDisplayValue('نوع المحل')
    await waitFor(() => expect(api.printer.listPrinters).toHaveBeenCalledWith(true))
  })

  it('زر تحديث القائمة يعيد الفحص الإجباري للطابعات', async () => {
    renderPage()
    await screen.findByDisplayValue('نوع المحل')
    vi.mocked(api.printer.listPrinters).mockClear()
    fireEvent.click(screen.getByText('تحديث القائمة'))
    await waitFor(() => expect(api.printer.listPrinters).toHaveBeenCalledWith(true))
  })

  it('ينبّه إذا كانت طابعة الفاتورة المحفوظة غير موصولة', async () => {
    vi.mocked(api.printer.listPrinters).mockResolvedValue([{ name: 'HP-1010', isDefault: true }] as never)
    renderPage()
    await screen.findByDisplayValue('نوع المحل')
    const panel = document.getElementById('rc-tabs-test-panel-invoice') as HTMLElement
    expect(await within(panel).findByText('الطابعة المحفوظة غير موصولة الآن')).toBeTruthy()
    expect(within(panel).getByText(/XP-80 غير موجودة في قائمة طابعات Windows/)).toBeTruthy()
  })

  it('يعرض خصائص الباركود دون حقول الخط والمحاذاة غير ذات الصلة', async () => {
    renderPage()
    await screen.findByDisplayValue('نوع المحل')
    fireEvent.click(screen.getByRole('tab', { name: 'إعدادات الملصقات' }))

    const labelSpan = Array.from(document.querySelectorAll('.label-block-row span')).find((el) => el.textContent === 'الباركود')
    const row = labelSpan?.closest('.label-block-row') as HTMLElement
    fireEvent.click(within(row).getByText('تحديد'))

    const panel = document.getElementById('rc-tabs-test-panel-labels') as HTMLElement
    expect(await within(panel).findByText('اتجاه الباركود')).toBeTruthy()
    expect(await within(panel).findByText('ارتفاع الباركود (مم)')).toBeTruthy()
    expect(within(panel).queryByText('حجم الخط (مم)')).toBeNull()
    expect(within(panel).queryByText('محاذاة النص')).toBeNull()
    expect(within(panel).queryByText('خط عريض')).toBeNull()
  })

  it('يمنع حفظ هوامش تترك مساحة محتوى غير صالحة', async () => {
    renderPage()
    await screen.findByDisplayValue('نوع المحل')
    fireEvent.click(screen.getByRole('tab', { name: 'إعدادات الملصقات' }))

    const panel = document.getElementById('rc-tabs-test-panel-labels') as HTMLElement
    for (const label of ['هامش علوي (مم)', 'هامش سفلي (مم)', 'هامش أيسر (مم)', 'هامش أيمن (مم)']) {
      const input = (await within(panel).findByLabelText(label)) as HTMLInputElement
      fireEvent.change(input, { target: { value: '15' } })
      fireEvent.blur(input)
    }

    fireEvent.click(screen.getByText('حفظ إعدادات الملصقات'))
    expect(await screen.findByText(/الهوامش أكبر من مساحة الملصق/)).toBeTruthy()
    expect(api.settings.update).not.toHaveBeenCalled()
  })

  it('يعرض حقول خصائص الكتلة بتخطيط عمودي واضح (العنوان فوق الحقل)', async () => {
    renderPage()
    await screen.findByDisplayValue('نوع المحل')
    fireEvent.click(screen.getByRole('tab', { name: 'إعدادات الملصقات' }))

    const label = await screen.findByText('الموضع الأفقي X (%)')
    const item = label.closest('.ant-form-item') as HTMLElement | null
    expect(item).toBeTruthy()
    expect(item?.className).toContain('ant-form-item-vertical')
    expect(item?.closest('.ant-form-vertical')).toBeTruthy()
    expect(screen.getByText(/الموضع الحالي:/)).toBeTruthy()
  })

  it('يقرأ تصميم الملصقات المحفوظ', async () => {
    vi.mocked(api.settings.get).mockResolvedValueOnce({
      merged: {
        store_name: 'متجر النور',
        label_copies: 7,
        label_show_store_name: true,
        label_size_key: '50x30',
      },
    } as never)
    renderPage()
    await waitFor(() => expect(api.settings.get).toHaveBeenCalled())
    fireEvent.click(screen.getByRole('tab', { name: 'إعدادات الملصقات' }))

    const copies = (await screen.findByLabelText('عدد النسخ الافتراضي')) as HTMLInputElement
    expect(copies.value).toBe('7')
    const host = document.querySelector('[data-testid="label-preview"]') as HTMLElement | null
    const srcdoc = host?.shadowRoot?.innerHTML || ''
    expect(srcdoc).toContain('متجر النور')
    expect(srcdoc).toContain('size: 50mm 30mm')
  })
})
