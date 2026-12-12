// @vitest-environment jsdom
/**
 * نافذة تخصيص ملصق المنتج — المصمم الكامل وحده بلا تبويبات المقاس/المفاتيح/القالب العام.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { api } from '../../src/renderer/api/client'
import { ProductLabelDesignerModal } from '../../src/renderer/components/products/ProductLabelDesignerModal'
import { normalizeLabelTemplate } from '../../src/common/utils/labelTemplate'
import type { SavedLabelConfig } from '../../src/renderer/utils/labelSettings'

vi.mock('../../src/renderer/api/client', () => ({
  api: {
    products: { setLabelConfig: vi.fn() },
  },
}))

// مواءمات jsdom لantd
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

const globalConfig: SavedLabelConfig = {
  template: normalizeLabelTemplate(undefined),
  sizeKey: '40x30',
  widthMm: 40,
  heightMm: 30,
  copies: 3,
  barcodeFormat: 'auto',
  formatPref: 'auto',
  size: { widthMm: 40, heightMm: 30 },
}

const renderModal = (overrides: Partial<ComponentProps<typeof ProductLabelDesignerModal>> = {}) =>
  render(
    <ProductLabelDesignerModal
      open
      productId={5}
      productName="عطر الليل"
      labelData={{ name: 'عطر الليل', barcode: '1234567890123', price: 2500, currency: 'دج' }}
      globalConfig={globalConfig}
      productFormatPref="auto"
      currency="دج"
      locale="ar"
      currentConfig={null}
      onClose={vi.fn()}
      onSaved={vi.fn()}
      {...overrides}
    />
  )

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(api.products.setLabelConfig).mockResolvedValue(null as never)
})

afterEach(() => {
  cleanup()
})

describe('ProductLabelDesignerModal', () => {
  it('PLD-01: تعرض المصمم الكامل فقط بلا تبويبات المقاس والمفاتيح والقالب العام', async () => {
    renderModal()

    expect(await screen.findByText('تصميم الملصق')).toBeTruthy()
    expect(screen.getByText('قالب خاص بهذا المنتج')).toBeTruthy()
    expect(screen.getByRole('button', { name: /حفظ قالب المنتج/ })).toBeTruthy()

    expect(screen.queryByText('المقاس والنسخ')).toBeNull()
    expect(screen.queryByText('مفاتيح سريعة')).toBeNull()
    expect(screen.queryByText('قالب الإعدادات (عام)')).toBeNull()
  })

  it('PLD-02: الحفظ يخزّن التصميم فقط ويترك المقاس والنسخ للإعدادات العامة', async () => {
    const onSaved = vi.fn()
    renderModal({ onSaved })

    fireEvent.click(screen.getByRole('button', { name: /حفظ قالب المنتج/ }))

    await waitFor(() => expect(api.products.setLabelConfig).toHaveBeenCalledTimes(1))
    const [id, config] = vi.mocked(api.products.setLabelConfig).mock.calls[0] as [number, Record<string, unknown>]
    expect(id).toBe(5)
    expect(config).toMatchObject({
      sizeKey: null,
      widthMm: null,
      heightMm: null,
      copies: null,
      barcodeFormat: 'auto',
    })
    expect(config.template).toBeTruthy()
    await waitFor(() => expect(onSaved).toHaveBeenCalled())
  })
})
