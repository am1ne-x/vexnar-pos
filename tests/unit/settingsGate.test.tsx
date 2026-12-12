// @vitest-environment jsdom
/**
 * اختبار صفحة قفل قسم الإعدادات:
 * 1) تظهر قبل أي إعدادات.
 * 2) كلمة مرور خاطئة تُظهر رسالة خطأ.
 * 3) كلمة صحيحة تستدعي onUnlock.
 */
import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'

const mocks = vi.hoisted(() => ({
  unlock: vi.fn(),
  onLock: vi.fn(() => () => {}),
  closeSettings: vi.fn(),
}))

vi.mock('../../src/renderer/api/client', () => ({
  api: {
    settings: {
      unlock: mocks.unlock,
      onLock: mocks.onLock,
    },
    window: {
      closeSettings: mocks.closeSettings,
    },
  },
  isWebMode: () => false,
  isElectron: () => false,
  getApiBase: () => '',
}))

// مواءمات jsdom لـ antd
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

import { SettingsGate } from '../../src/renderer/components/settings/SettingsGate'

const renderGate = (onUnlock = vi.fn()) => {
  render(
    <MemoryRouter>
      <SettingsGate onUnlock={onUnlock} />
    </MemoryRouter>
  )
  return onUnlock
}

const submitPassword = (value: string) => {
  fireEvent.change(screen.getByPlaceholderText('أدخل كلمة المرور'), { target: { value } })
  fireEvent.click(screen.getByRole('button', { name: /دخول إلى الإعدادات/ }))
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.onLock.mockReturnValue(() => {})
})

afterEach(() => {
  cleanup()
})

describe('صفحة قفل قسم الإعدادات', () => {
  it('تعرض عنوان القسم وحقل كلمة المرور', () => {
    renderGate()
    expect(screen.getByText('قسم الإعدادات')).toBeTruthy()
    expect(screen.getByPlaceholderText('أدخل كلمة المرور')).toBeTruthy()
    expect(screen.getByText('منطقة محمية')).toBeTruthy()
  })

  it('تُظهر خطأ عند كلمة مرور خاطئة', async () => {
    mocks.unlock.mockRejectedValueOnce(new Error('كلمة مرور الإعدادات غير صحيحة'))
    renderGate()

    submitPassword('wrong')

    await waitFor(() => {
      expect(screen.getByText('كلمة مرور الإعدادات غير صحيحة')).toBeTruthy()
    })
    expect(mocks.unlock).toHaveBeenCalledWith('wrong')
  })

  it('تستدعي onUnlock عند كلمة مرور صحيحة', async () => {
    mocks.unlock.mockResolvedValueOnce({ unlocked: true })
    const onUnlock = renderGate()

    submitPassword('correct')

    await waitFor(() => {
      expect(onUnlock).toHaveBeenCalledTimes(1)
    })
    expect(mocks.unlock).toHaveBeenCalledWith('correct')
  })

  it('لا ترسل طلباً عندما يكون الحقل فارغاً', async () => {
    renderGate()

    fireEvent.click(screen.getByRole('button', { name: /دخول إلى الإعدادات/ }))

    await waitFor(() => {
      expect(screen.getByText('أدخل كلمة المرور')).toBeTruthy()
    })
    expect(mocks.unlock).not.toHaveBeenCalled()
  })
})
