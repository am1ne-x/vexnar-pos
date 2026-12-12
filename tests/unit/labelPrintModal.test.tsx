// @vitest-environment jsdom
/**
 * نافذة طباعة ملصق الباركود — ترتيب الإعدادات والمعاينة والمعلومات.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { LabelPrintModal } from '../../src/renderer/components/products/LabelPrintModal'
import { api } from '../../src/renderer/api/client'

const mocks = vi.hoisted(() => ({
  printLabelItems: vi.fn(),
}))

vi.mock('../../src/renderer/utils/labelSettings', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/renderer/utils/labelSettings')>()
  return { ...actual, printLabelItems: mocks.printLabelItems }
})

vi.mock('../../src/renderer/api/client', () => ({
  api: {
    printer: {
      listPrinters: vi.fn(),
      config: vi.fn(),
      printLabel: vi.fn(),
    },
    window: { openSettings: vi.fn() },
    products: { setLabelConfig: vi.fn() },
  },
}))

// مواءمات jsdom لـantd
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

const renderModal = () =>
  render(
    <LabelPrintModal
      open
      productName="حليب طبيعي"
      barcode="6130000000012"
      priceText="200 دج"
      price={200}
      imageSet
      formatPref="auto"
      productId={7}
      onClose={vi.fn()}
    />
  )

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(api.printer.listPrinters).mockResolvedValue([{ name: '2120TU(U-Label)', isDefault: true }] as never)
  vi.mocked(api.printer.config).mockResolvedValue({ labelName: '2120TU(U-Label)' } as never)
  vi.mocked(api.window.openSettings).mockResolvedValue(true as never)
  mocks.printLabelItems.mockResolvedValue({ printed: true })
})

afterEach(() => {
  cleanup()
})

describe('LabelPrintModal', () => {
  it('LP-01: تعرض الإعدادات الثلاثة والمعاينة والمعلومات في ترتيب واضح', async () => {
    renderModal()

    expect(screen.getByText('طباعة ملصق الباركود')).toBeTruthy()
    expect(screen.getByText('حجم الملصق')).toBeTruthy()
    expect(screen.getByText('الطابعة المتاحة')).toBeTruthy()
    expect(screen.getByText('عدد النسخ')).toBeTruthy()
    expect(screen.getByText('معلومات الملصق')).toBeTruthy()
    expect(screen.getByText('معاينة حقيقية')).toBeTruthy()
    expect(screen.getByTitle('معاينة الملصق')).toBeTruthy()

    await waitFor(() => expect(document.querySelector('.lp-stepper-value')?.textContent).toBe('3'))
  })

  it('LP-02: زيادة النسخ تُمرَّر إلى الطباعة لهذه العملية فقط', async () => {
    renderModal()

    fireEvent.click(screen.getByLabelText('زيادة النسخ'))
    fireEvent.click(screen.getByRole('button', { name: /طباعة الملصق/ }))

    await waitFor(() => expect(mocks.printLabelItems).toHaveBeenCalledTimes(1))
    const [items] = mocks.printLabelItems.mock.calls[0] as [Array<{ copies: number }>]
    expect(items[0].copies).toBe(4)
  })

  it('LP-03: زر إعدادات الطباعة يفتح نافذة الإعدادات الكاملة', async () => {
    renderModal()

    fireEvent.click(screen.getByRole('button', { name: /إعدادات الطباعة/ }))

    await waitFor(() => expect(api.window.openSettings).toHaveBeenCalledTimes(1))
  })

  it('LP-04: صورة المنتج معلومة فقط ولا تُطبع على الملصق', () => {
    renderModal()

    expect(screen.getByText('صورة المنتج')).toBeTruthy()
    expect(screen.getByText('الصورة لا تُطبع على الملصق — للمعلومة فقط.')).toBeTruthy()
  })
})
