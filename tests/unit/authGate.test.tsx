// @vitest-environment jsdom
/**
 * اختبار بوابة الحماية: البرنامج لا يفتح بدون تسجيل دخول
 * 1) غير المسجَّل → يُحوَّل إلى صفحة الدخول
 * 2) المسجَّل → يظهر الهيكل الرئيسي مع زر تسجيل الخروج
 *
 * @file tests/unit/authGate.test.tsx
 * @see src/renderer/routes/index.tsx
 */
import React from 'react'
import { render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi, beforeEach } from 'vitest'

vi.mock('../../src/renderer/api/client', () => ({
  api: {
    system: { health: vi.fn().mockResolvedValue({ ok: true }) },
    auth: { login: vi.fn() },
  },
  isElectron: () => false,
  isWebMode: () => true,
  getApiBase: () => '',
  clearAuthSession: vi.fn(),
  clearAuthToken: vi.fn(),
  saveAuthToken: vi.fn(),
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
window.scrollTo = vi.fn() as unknown as typeof window.scrollTo

// استيراد بعد الـ mock
import { useAuthStore } from '../../src/renderer/stores/authStore'
import { AppRoutes } from '../../src/renderer/routes'

beforeEach(() => {
  vi.clearAllMocks()
  useAuthStore.setState({ user: null, isAuthenticated: false })
  try {
    localStorage.removeItem('cosmetic-auth')
  } catch { /* ignore */ }
})

describe('بوابة الحماية — كلمة السر مطلوبة للدخول', () => {
  it('غير المسجَّل يُحوَّل إلى صفحة الدخول', async () => {
    render(<AppRoutes />)
    await waitFor(() => {
      expect(screen.getByText('تسجيل الدخول')).toBeTruthy()
    })
    expect(screen.getByLabelText('اسم المستخدم')).toBeTruthy()
    expect(screen.getByLabelText('كلمة المرور')).toBeTruthy()
  })

  it('المسجَّل يرى الهيكل الرئيسي مع زر تسجيل الخروج', async () => {
    useAuthStore.setState({
      user: { id: 1, username: 'admin', displayName: 'المدير' },
      isAuthenticated: true,
    })
    render(<AppRoutes />)
    await waitFor(() => {
      expect(screen.getByLabelText('تسجيل الخروج')).toBeTruthy()
    })
    // اسم المستخدم الحالي معروض في الشريط العلوي
    expect(screen.getByText('المدير')).toBeTruthy()
  })
})
