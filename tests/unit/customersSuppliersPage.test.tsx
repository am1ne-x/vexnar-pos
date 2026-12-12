// @vitest-environment jsdom
/**
 * شاشات الزبائن والموردين — رصيد الدين الابتدائي عند الإضافة
 * - إنشاء زبون/مورد برصيد ابتدائي يرسل opening_debt
 */
import React from 'react'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  customersList: vi.fn(),
  customersCreate: vi.fn(),
  customersUpdate: vi.fn(),
  customersDelete: vi.fn(),
  customersStatement: vi.fn(),
  customersPay: vi.fn(),
  suppliersList: vi.fn(),
  suppliersCreate: vi.fn(),
  suppliersUpdate: vi.fn(),
  suppliersDelete: vi.fn(),
  suppliersStatement: vi.fn(),
  suppliersPay: vi.fn(),
}))

vi.mock('../../src/renderer/api/client', () => ({
  api: {
    customers: {
      list: mocks.customersList,
      create: mocks.customersCreate,
      update: mocks.customersUpdate,
      delete: mocks.customersDelete,
      statement: mocks.customersStatement,
      pay: mocks.customersPay,
    },
    suppliers: {
      list: mocks.suppliersList,
      create: mocks.suppliersCreate,
      update: mocks.suppliersUpdate,
      delete: mocks.suppliersDelete,
      statement: mocks.suppliersStatement,
      pay: mocks.suppliersPay,
    },
  },
  isElectron: () => false,
  isWebMode: () => true,
  getApiBase: () => '',
  clearAuthToken: vi.fn(),
}))

import { Customers } from '../../src/renderer/pages/Customers'
import { Suppliers } from '../../src/renderer/pages/Suppliers'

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
window.scrollTo = vi.fn() as unknown as typeof window.scrollTo

const renderCustomers = () => render(React.createElement(MemoryRouter, null, React.createElement(Customers)))
const renderSuppliers = () => render(React.createElement(MemoryRouter, null, React.createElement(Suppliers)))

beforeEach(() => {
  vi.clearAllMocks()
  mocks.customersList.mockResolvedValue({ data: [{ id: 2, name: 'سارة', phone: '0666', address: null, debt: 3000, last_deal: null }] })
  mocks.suppliersList.mockResolvedValue({ data: [{ id: 1, name: 'مورد أ', phone: '0555', address: null, debt: 1000, last_deal: null }] })
  mocks.customersCreate.mockResolvedValue({ id: 9 })
  mocks.suppliersCreate.mockResolvedValue({ id: 9 })
})

describe('شاشة الزبائن', () => {
  it('تضيف زبونًا جديدًا برصيد دين ابتدائي', async () => {
    renderCustomers()
    await screen.findByText('سارة')

    fireEvent.click(screen.getByRole('button', { name: /إضافة زبون/ }))
    fireEvent.change(screen.getByLabelText('الاسم'), { target: { value: 'زبون جديد' } })
    fireEvent.change(screen.getByLabelText('رصيد دين ابتدائي'), { target: { value: '2500' } })
    fireEvent.click(screen.getByRole('button', { name: 'حفظ' }))

    await waitFor(() => expect(mocks.customersCreate).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'زبون جديد', opening_debt: 2500 })
    ))
  })
})

describe('شاشة الموردين', () => {
  it('تضيف موردًا جديدًا برصيد دين ابتدائي', async () => {
    renderSuppliers()
    await screen.findByText('مورد أ')

    fireEvent.click(screen.getByRole('button', { name: /إضافة مورد/ }))
    fireEvent.change(screen.getByLabelText('الاسم'), { target: { value: 'مورد جديد' } })
    fireEvent.change(screen.getByLabelText('رصيد دين ابتدائي'), { target: { value: '7000' } })
    fireEvent.click(screen.getByRole('button', { name: 'حفظ' }))

    await waitFor(() => expect(mocks.suppliersCreate).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'مورد جديد', opening_debt: 7000 })
    ))
  })
})
