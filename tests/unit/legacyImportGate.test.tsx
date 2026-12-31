// @vitest-environment jsdom
/**
 * اختبار بوابة الاستيراد التلقائي عند أول تشغيل:
 *  - لا تحجب التطبيق عندما تكون الحالة idle/done
 *  - تحجب الدخول أثناء البحث/الاستيراد وتعرض التقدّم
 *  - في الحالة الاستثنائية (قاعدة محمية) تعرض نافذة كلمة السر ومسار Excel/CSV
 */
import React from 'react'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi, beforeEach } from 'vitest'
import type { LegacyImportState } from '../../src/common/legacyImport'
import { LegacyImportGate } from '../../src/renderer/components/legacyImport/LegacyImportGate'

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

type Bridge = {
  status: ReturnType<typeof vi.fn>
  onStatus: ReturnType<typeof vi.fn>
  submitPassword: ReturnType<typeof vi.fn>
  importFromFile: ReturnType<typeof vi.fn>
  retry: ReturnType<typeof vi.fn>
  skip: ReturnType<typeof vi.fn>
}

function installBridge(initial: LegacyImportState, overrides: Partial<Bridge> = {}): { bridge: Bridge; push: (s: LegacyImportState) => void } {
  let listener: ((s: LegacyImportState) => void) | null = null
  const bridge = {
    status: vi.fn().mockResolvedValue(initial),
    onStatus: vi.fn((cb: (s: LegacyImportState) => void) => {
      listener = cb
      return () => {
        listener = null
      }
    }),
    submitPassword: vi.fn().mockResolvedValue({ ok: false, error: 'تعذّر الفتح' }),
    importFromFile: vi.fn().mockResolvedValue({ ok: false, canceled: true }),
    retry: vi.fn().mockResolvedValue(true),
    skip: vi.fn().mockResolvedValue(true),
    ...overrides,
  } as unknown as Bridge
  ;(window as unknown as { api: { legacyImport: Bridge } }).api = { legacyImport: bridge }
  return { bridge, push: (s) => listener?.(s) }
}

beforeEach(() => {
  vi.clearAllMocks()
  delete (window as unknown as { api?: unknown }).api
})

describe('بوابة الاستيراد التلقائي', () => {
  it('تعرض التطبيق مباشرة عندما لا يوجد جسر (الويب/الهاتف)', async () => {
    render(
      <LegacyImportGate>
        <div>APP</div>
      </LegacyImportGate>
    )
    await waitFor(() => expect(screen.getByText('APP')).toBeTruthy())
  })

  it('تعرض التطبيق عندما تكون الحالة idle', async () => {
    installBridge({ phase: 'idle' })
    render(
      <LegacyImportGate>
        <div>APP</div>
      </LegacyImportGate>
    )
    await waitFor(() => expect(screen.getByText('APP')).toBeTruthy())
  })

  it('تحجب الدخول أثناء البحث وتعرض التقدّم ثم تفتح التطبيق عند الانتهاء', async () => {
    const { push } = installBridge({ phase: 'scanning', step: 'البحث عن قاعدة البيانات...' })
    render(
      <LegacyImportGate>
        <div>APP</div>
      </LegacyImportGate>
    )
    await waitFor(() => expect(screen.getByText('البحث عن قاعدة البيانات...')).toBeTruthy())
    expect(screen.queryByText('APP')).toBeNull()
    push({ phase: 'importing', step: 'إدخال المنتجات...' })
    await waitFor(() => expect(screen.getByText('إدخال المنتجات...')).toBeTruthy())
    push({ phase: 'done' })
    await waitFor(() => expect(screen.getByText('APP')).toBeTruthy())
  })

  it('تعرض ملخص الكميات بعد نجاح النقل ثم تفتح البرنامج بزر', async () => {
    const { push } = installBridge({ phase: 'importing', step: 'إدخال المنتجات...' })
    render(
      <LegacyImportGate>
        <div>APP</div>
      </LegacyImportGate>
    )
    await waitFor(() => expect(screen.getByText('إدخال المنتجات...')).toBeTruthy())
    push({
      phase: 'done',
      sourceName: 'MySQL — magasin',
      counts: { products: 5, skipped: 1, categories: 2, stockUnits: 123 },
    })
    await waitFor(() => expect(screen.getByText('تم نقل بيانات المحل بنجاح')).toBeTruthy())
    expect(screen.getByText('123')).toBeTruthy()
    expect(screen.getByText('5')).toBeTruthy()
    expect(screen.queryByText('APP')).toBeNull()
    fireEvent.click(screen.getByText('فتح البرنامج'))
    await waitFor(() => expect(screen.getByText('APP')).toBeTruthy())
  })

  it('تعرض نافذة كلمة السر الاستثنائية وتتصل بـsubmitPassword', async () => {
    const { bridge } = installBridge(
      { phase: 'needs-password', lockedKind: 'sqlite-encrypted', sourceName: 'shop.db', step: 'قاعدة مشفّرة' },
    )
    render(
      <LegacyImportGate>
        <div>APP</div>
      </LegacyImportGate>
    )
    await waitFor(() => expect(screen.getByText('قاعدة بيانات البرنامج القديم محمية')).toBeTruthy())
    const input = document.querySelector('#legacy-import-password') as HTMLInputElement
    expect(input).toBeTruthy()
    fireEvent.change(input, { target: { value: 'secret' } })
    fireEvent.click(screen.getByText('محاولة الفتح'))
    await waitFor(() => expect(bridge.submitPassword).toHaveBeenCalledWith('secret'))
    await waitFor(() => expect(screen.getByText('تعذّر الفتح')).toBeTruthy())
    expect(screen.queryByText('APP')).toBeNull()
  })

  it('عند فشل الاستيراد تعرض شاشة فشل واضحة مع إعادة المحاولة وفتح ملف وتخطي', async () => {
    const { bridge, push } = installBridge({
      phase: 'failed',
      sourceName: 'MySQL — منفذ 3306',
      error: 'تعذّر نقل بيانات البرنامج القديم.',
    })
    render(
      <LegacyImportGate>
        <div>APP</div>
      </LegacyImportGate>
    )
    await waitFor(() => expect(screen.getByText('تعذّر نقل بيانات المحل القديم')).toBeTruthy())
    expect(screen.getByText('تعذّر نقل بيانات البرنامج القديم.')).toBeTruthy()
    expect(screen.queryByText('APP')).toBeNull()
    fireEvent.click(screen.getByText('إعادة المحاولة'))
    await waitFor(() => expect(bridge.retry).toHaveBeenCalled())
    push({ phase: 'scanning', step: 'إعادة البحث...' })
    await waitFor(() => expect(screen.getByText('إعادة البحث...')).toBeTruthy())
    expect(screen.queryByText('APP')).toBeNull()
  })

  it('تتيح التخطي في الحالة الاستثنائية', async () => {
    const { bridge, push } = installBridge({ phase: 'needs-file', lockedKind: 'sqlserver', step: 'قاعدة غير مدعومة' })
    render(
      <LegacyImportGate>
        <div>APP</div>
      </LegacyImportGate>
    )
    await waitFor(() => expect(screen.getByText('استيراد المنتجات من ملف')).toBeTruthy())
    fireEvent.click(screen.getByText('تخطي الآن وفتح البرنامج'))
    await waitFor(() => expect(bridge.skip).toHaveBeenCalled())
    push({ phase: 'done' })
    await waitFor(() => expect(screen.getByText('APP')).toBeTruthy())
  })
})
