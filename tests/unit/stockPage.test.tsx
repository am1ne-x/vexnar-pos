// @vitest-environment jsdom
/**
 * شاشة المخزون — تغيير فئة المنتج:
 * - النقر على شارة الفئة يفتح قائمة الفئات ويحفظ الاختيار مباشرة
 * - تحديد عدة أصناف وتغيير فئتها دفعة واحدة
 * - دعم «بدون فئة» بإفراغ الفئة
 */
import React from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  images: vi.fn(),
  update: vi.fn(),
  categoriesList: vi.fn(),
  alerts: vi.fn(),
}))

vi.mock('../../src/renderer/api/client', () => ({
  api: {
    products: {
      list: mocks.list,
      images: mocks.images,
      update: mocks.update,
      delete: vi.fn(),
    },
    categories: { list: mocks.categoriesList },
    inventory: { alerts: mocks.alerts, batches: vi.fn() },
  },
  isElectron: () => false,
  isWebMode: () => true,
  getApiBase: () => '',
}))

import { Stock } from '../../src/renderer/pages/Stock'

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

const ROWS = [
  { id: 1, name: 'مياه معدنية', barcode: '111', category_id: 1, category_name: 'مشروبات', quantity: 10, min_quantity: 2, purchase_price: 20, sale_price: 30, unit: 'pcs' },
  { id: 2, name: 'أرز', barcode: '222', category_id: 2, category_name: 'غذائية', quantity: 5, min_quantity: 1, purchase_price: 100, sale_price: 130, unit: 'pcs' },
]

const renderStock = () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    React.createElement(
      QueryClientProvider,
      { client },
      React.createElement(MemoryRouter, null, React.createElement(Stock))
    )
  )
}

/** انتظار اكتمال تحميل الفئات (تظهر في البطاقة الجانبية) */
const waitForCategories = () =>
  waitFor(() => expect(document.body.textContent).toContain('تنظيف'), { timeout: 5000 })

/** اختيار خيار من قائمة antd المفتوحة */
const pickOption = async (label: string) => {
  await waitFor(() => {
    const opt = Array.from(document.querySelectorAll('.ant-select-item-option')).find(
      (o) => (o.textContent || '').trim() === label
    )
    expect(opt).toBeTruthy()
  })
  const option = Array.from(document.querySelectorAll('.ant-select-item-option')).find(
    (o) => (o.textContent || '').trim() === label
  ) as HTMLElement
  fireEvent.click(option)
}

/** محرّر الفئة داخل صف واحد */
const cellSelectOf = async () => {
  return waitFor(() => {
    const el = document.querySelector('.ant-table-tbody .ant-select') as HTMLElement | null
    expect(el).toBeTruthy()
    return el as HTMLElement
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.list.mockResolvedValue({ rows: ROWS, total: ROWS.length })
  mocks.images.mockResolvedValue({})
  mocks.update.mockResolvedValue({})
  mocks.categoriesList.mockResolvedValue({
    rows: [
      { id: 1, name: 'مشروبات' },
      { id: 2, name: 'غذائية' },
      { id: 3, name: 'تنظيف' },
    ],
    total: 3,
  })
  mocks.alerts.mockResolvedValue({ lowStock: [], expiryAlerts: [] })
})

describe('شاشة المخزون — الفئة', () => {
  it('تغيير فئة صنف من شارة الفئة داخل الجدول', async () => {
    renderStock()
    await waitForCategories()

    fireEvent.click(await screen.findByTestId('stock-cat-1'))
    const cellSelect = await cellSelectOf()
    fireEvent.mouseDown(cellSelect.querySelector('.ant-select-selector') as HTMLElement)
    await pickOption('تنظيف')

    await waitFor(() => expect(mocks.update).toHaveBeenCalledWith(1, { category_id: 3 }))
  })

  it('تحديد عدة أصناف وتغيير فئتها دفعة واحدة', async () => {
    renderStock()
    await waitForCategories()
    await screen.findByTestId('stock-cat-1')

    const rowCheckboxes = document.querySelectorAll('.ant-table-tbody tr.ant-table-row input[type="checkbox"]')
    expect(rowCheckboxes.length).toBe(2)
    rowCheckboxes.forEach((box) => fireEvent.click(box))

    const bulkBar = await screen.findByTestId('stock-bulk-bar')
    expect(within(bulkBar).getByText('محدد: 2')).toBeTruthy()

    const bulkCombobox = bulkBar.querySelector('input[role="combobox"]') as HTMLElement
    expect(bulkCombobox).toBeTruthy()
    fireEvent.mouseDown(bulkCombobox)
    await pickOption('تنظيف')

    fireEvent.click(within(bulkBar).getByText('تغيير فئة المحدد'))
    await waitFor(() => expect(mocks.update).toHaveBeenCalledWith(1, { category_id: 3 }))
    await waitFor(() => expect(mocks.update).toHaveBeenCalledWith(2, { category_id: 3 }))
    expect(mocks.update).toHaveBeenCalledTimes(2)
  })

  it('يدعم «بدون فئة» عند إفراغ فئة الصنف', async () => {
    renderStock()
    await waitForCategories()

    fireEvent.click(await screen.findByTestId('stock-cat-1'))
    const cellSelect = await cellSelectOf()
    fireEvent.mouseDown(cellSelect.querySelector('.ant-select-selector') as HTMLElement)
    await pickOption('بدون فئة')

    await waitFor(() => expect(mocks.update).toHaveBeenCalledWith(1, { category_id: null }))
  })

  it('زر التعديل ينقل إلى صفحة المنتجات مع فتح الصنف نفسه', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const Probe: React.FC = () => {
      const location = useLocation()
      return React.createElement('div', { 'data-testid': 'products-probe' }, location.search)
    }
    render(
      React.createElement(
        QueryClientProvider,
        { client },
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/stock'] },
          React.createElement(
            Routes,
            null,
            React.createElement(Route, { path: '/stock', element: React.createElement(Stock) }),
            React.createElement(Route, { path: '/products', element: React.createElement(Probe) })
          )
        )
      )
    )

    const row = await waitFor(() => {
      const tr = document.querySelector('.ant-table-tbody tr.ant-table-row') as HTMLElement | null
      expect(tr).toBeTruthy()
      return tr as HTMLElement
    })
    const editButton = within(row).getAllByRole('button').find((b) => b.getAttribute('title') === 'تعديل')
    expect(editButton).toBeTruthy()
    fireEvent.click(editButton as HTMLElement)

    const probe = await screen.findByTestId('products-probe')
    expect(probe.textContent).toBe('?edit=1')
  })
})
