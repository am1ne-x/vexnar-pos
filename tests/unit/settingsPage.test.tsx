// @vitest-environment jsdom
/**
 * صفحة الإعدادات الجديدة:
 * 1) تعرض بيانات المتجر القادمة من الخادم.
 * 2) تحفظ بيانات المتجر بالصيغة الصحيحة.
 * 3) تعرض النسخ الاحتياطية القادمة كصفوف كائنات (وليس نصوصاً).
 * 4) تحفظ كلمة مرور التقارير.
 */
import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { Settings } from '../../src/renderer/pages/Settings'

// صفحة الإعدادات ثقيلة (antd + نماذج متعددة) — نمنح الاختبارات وقتاً كافياً
vi.setConfig({ testTimeout: 120_000 })

const mocks = vi.hoisted(() => ({
  settingsGet: vi.fn(),
  settingsUpdate: vi.fn(),
  testConnection: vi.fn(),
  health: vi.fn(),
  listPrinters: vi.fn(),
  printLabel: vi.fn(),
}))

vi.mock('../../src/renderer/api/client', () => ({
  api: {
    settings: {
      get: mocks.settingsGet,
      update: mocks.settingsUpdate,
      testConnection: mocks.testConnection,
    },
    system: { health: mocks.health },
    printer: {
      listPrinters: mocks.listPrinters,
      printLabel: mocks.printLabel,
      onPrintersChanged: () => () => undefined,
    },
  },
  isElectron: () => false,
  isWebMode: () => false,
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
  render(
    React.createElement(
      MemoryRouter,
      null,
      React.createElement(Settings)
    )
  )

beforeEach(() => {
  vi.clearAllMocks()
  window.history.replaceState({}, '', '/')
  mocks.settingsGet.mockResolvedValue({
    merged: {
      store_name: 'متجر الاختبار',
      store_address: 'حي الأمل',
      store_phone: '0555000000',
      printer_label_name: 'XP-365B',
      printer_label_mode: 'tspl',
      printer_label_dpi: '203',
      printer_label_gap: '2',
      printer_name: 'XP-80',
      printer_width: '80mm',
      printer_mode: 'escpos',
      reports_password_set: 'true',
      expiry_alert_days: '10',
      db_host: '127.0.0.1',
      db_port: '3306',
      db_name: 'cosmetic_store',
      db_user: 'root',
    },
  } as never)
  mocks.health.mockResolvedValue({
    ok: true,
    latencyMs: 12,
    info: { host: '127.0.0.1', port: 3306, database: 'cosmetic_store', user: 'root' },
  } as never)
  mocks.listPrinters.mockResolvedValue([{ name: 'XP-365B', isDefault: true }] as never)
  mocks.settingsUpdate.mockResolvedValue({} as never)
  mocks.testConnection.mockResolvedValue({ success: true } as never)
  mocks.printLabel.mockResolvedValue({} as never)
})

afterEach(() => {
  cleanup()
})

describe('صفحة الإعدادات الاحترافية', () => {
  it('تعرض بيانات المتجر المحفوظة', async () => {
    renderPage()
    expect(await screen.findByDisplayValue('متجر الاختبار', {}, { timeout: 5000 })).toBeTruthy()
    expect(screen.getByDisplayValue('0555000000')).toBeTruthy()
  })

  it('تحفظ بيانات المتجر بالصيغة الصحيحة', async () => {
    renderPage()
    const input = (await screen.findByDisplayValue('متجر الاختبار', {}, { timeout: 5000 })) as HTMLInputElement
    fireEvent.change(input, { target: { value: 'متجر جديد' } })
    fireEvent.click(screen.getByRole('button', { name: /حفظ التغييرات/ }))
    await waitFor(() => expect(mocks.settingsUpdate).toHaveBeenCalled())
    expect(mocks.settingsUpdate).toHaveBeenCalledWith({
      store_name: 'متجر جديد',
      store_address: 'حي الأمل',
      store_phone: '0555000000',
      store_tax_id: '',
      store_commercial_reg: '',
    })
  })

  it('يربط حقول مجموعات السجل بالنموذج ويحفظ تعديلها', async () => {
    renderPage()
    await screen.findByDisplayValue('متجر الاختبار', {}, { timeout: 5000 })
    fireEvent.click(screen.getByRole('button', { name: /العملة/ }))
    // القيمة المحفوظة/الافتراضية يجب أن تظهر في الحقل (كانت تُعرض فارغة قبل الإصلاح)
    const input = (await screen.findByDisplayValue('دج', {}, { timeout: 5000 })) as HTMLInputElement
    fireEvent.change(input, { target: { value: '€' } })
    fireEvent.click(screen.getByRole('button', { name: /حفظ التغييرات/ }))
    await waitFor(() =>
      expect(mocks.settingsUpdate).toHaveBeenCalledWith(expect.objectContaining({ currency: '€' }))
    )
  })

  it('تعرض بطاقة إعدادات الملصقات في تبويب الفاتورة والطباعة', async () => {
    renderPage()
    await screen.findByDisplayValue('متجر الاختبار', {}, { timeout: 5000 })
    fireEvent.click(screen.getByRole('button', { name: /الفاتورة والطباعة/ }))
    expect(await screen.findByText('إعدادات الملصقات')).toBeTruthy()
    expect(await screen.findByText('تصميم الملصق والمقاس والنسخ')).toBeTruthy()
    // الطابعة تظهر كملخص فقط، وتُضبط من تبويب إعدادات الملصقات
    expect(screen.queryByText('طابعة الملصقات (الباركود)')).toBeNull()
    expect(screen.getAllByText(/XP-365B/).length).toBeGreaterThan(0)
  })

  it('يعرض عنوان مجموعة الضريبة ومجموعات المبيعات ويفصل الصيانة عن السلوك', async () => {
    renderPage()
    await screen.findByDisplayValue('متجر الاختبار', {}, { timeout: 5000 })

    fireEvent.click(screen.getByRole('button', { name: /الفاتورة والطباعة/ }))
    expect(await screen.findByText('الضريبة')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: /المبيعات/ }))
    expect(await screen.findByText('الدفع والزبون')).toBeTruthy()
    expect(screen.getByText('الطباعة والدرج')).toBeTruthy()
    expect(screen.getByText('قواعد البيع')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: /السلوك والنظام/ }))
    expect(await screen.findByText('السلوك')).toBeTruthy()
    expect(screen.getByText('الصيانة')).toBeTruthy()
    expect(screen.getByText('حفظ البيانات')).toBeTruthy()
    expect(screen.getByText('حفظ تغييرات السلوك والنظام')).toBeTruthy()
    expect(screen.getByRole('button', { name: /حفظ التغييرات/ })).toBeTruthy()
  })

  it('تحفظ بطاقة «حفظ البيانات» تعديلات تبويب السلوك والنظام', async () => {
    renderPage()
    await screen.findByDisplayValue('متجر الاختبار', {}, { timeout: 5000 })

    fireEvent.click(screen.getByRole('button', { name: /السلوك والنظام/ }))
    expect(await screen.findByText('حفظ البيانات')).toBeTruthy()

    const idle = document.getElementById('app_idle_lock_minutes') as HTMLInputElement | null
    expect(idle).toBeTruthy()
    fireEvent.change(idle as HTMLInputElement, { target: { value: '15' } })

    const saveBtn = screen.getByRole('button', { name: /حفظ التغييرات/ }) as HTMLButtonElement
    await waitFor(() => expect(saveBtn.disabled).toBe(false))
    fireEvent.click(saveBtn)

    await waitFor(() =>
      expect(mocks.settingsUpdate).toHaveBeenCalledWith(
        expect.objectContaining({ app_idle_lock_minutes: 15 })
      )
    )
  })

  it('يعطّل الحقول التابعة عند إيقاف مفتاحها', async () => {
    mocks.settingsGet.mockResolvedValueOnce({
      merged: {
        store_name: 'متجر الاختبار',
        inventory_auto_barcode: 'false',
        alerts_debt: 'false',
      },
    } as never)

    renderPage()
    await screen.findByDisplayValue('متجر الاختبار', {}, { timeout: 5000 })

    fireEvent.click(screen.getByRole('button', { name: /المخزون/ }))
    const prefix = document.getElementById('inventory_barcode_prefix') as HTMLInputElement | null
    expect(prefix).toBeTruthy()
    await waitFor(() => expect(prefix?.disabled).toBe(true))

    fireEvent.click(screen.getByRole('button', { name: /التنبيهات/ }))
    const threshold = document.getElementById('alerts_debt_threshold') as HTMLInputElement | null
    expect(threshold).toBeTruthy()
    await waitFor(() => expect(threshold?.disabled).toBe(true))
  })

  it('يميّز قاعدة البيانات في القائمة عند فشل تحميل الإعدادات', async () => {
    mocks.settingsGet.mockRejectedValueOnce(new Error('قاعدة البيانات غير متاحة'))
    mocks.health.mockResolvedValueOnce({ ok: false, isConnected: false } as never)

    renderPage()

    expect(await screen.findByText('تعذر تحميل الإعدادات')).toBeTruthy()
    expect(screen.getByRole('button', { name: /قاعدة البيانات/ }).className).toContain('is-active')
  })

  it('يعرض نقطة تغييرات غير محفوظة على تبويب الأمان', async () => {
    const { container } = renderPage()
    await screen.findByDisplayValue('متجر الاختبار', {}, { timeout: 5000 })

    fireEvent.click(screen.getByRole('button', { name: /الأمان/ }))
    fireEvent.click(await screen.findByRole('tab', { name: 'سياسة الأمان' }))

    const input = document.getElementById('security_password_min_length') as HTMLInputElement | null
    expect(input).toBeTruthy()
    if (input) {
      fireEvent.change(input, { target: { value: '10' } })
      fireEvent.blur(input)
    }

    await waitFor(() => expect(container.querySelectorAll('.settings-tab-dirty').length).toBeGreaterThan(0))
  })

  it('تحفظ كلمة مرور التقارير', async () => {
    renderPage()
    await screen.findByDisplayValue('متجر الاختبار', {}, { timeout: 5000 })
    fireEvent.click(screen.getByRole('button', { name: /الأمان/ }))
    fireEvent.click(await screen.findByRole('tab', { name: 'كلمة مرور التقارير' }))
    fireEvent.change(await screen.findByPlaceholderText('أدخل كلمة المرور', {}, { timeout: 5000 }), { target: { value: '1234' } })
    fireEvent.change(screen.getByPlaceholderText('أعد إدخال كلمة المرور'), { target: { value: '1234' } })
    fireEvent.click(screen.getByRole('button', { name: /حفظ كلمة المرور/ }))
    await waitFor(() => expect(mocks.settingsUpdate).toHaveBeenCalledWith({ reports_password: '1234' }))
  })

  it('يجمع حساب الدخول وكلمات مرور الأقسام وسياسة الأمان في صفحة الأمان', async () => {
    renderPage()
    await screen.findByDisplayValue('متجر الاختبار', {}, { timeout: 5000 })

    // لم تعد الصفحات مستقلة في الشريط الجانبي
    expect(screen.queryByRole('button', { name: /حساب الدخول/ })).toBeNull()
    expect(screen.queryByRole('button', { name: /كلمة مرور الإعدادات/ })).toBeNull()
    expect(screen.queryByRole('button', { name: /كلمة مرور التقارير/ })).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: /الأمان/ }))

    expect(await screen.findByRole('tab', { name: 'حساب الدخول' })).toBeTruthy()
    expect(screen.getByRole('tab', { name: 'كلمة مرور الإعدادات' })).toBeTruthy()
    expect(screen.getByRole('tab', { name: 'كلمة مرور التقارير' })).toBeTruthy()
    expect(screen.getByRole('tab', { name: 'سياسة الأمان' })).toBeTruthy()

    expect(await screen.findByPlaceholderText('اسم المستخدم للدخول', {}, { timeout: 5000 })).toBeTruthy()

    fireEvent.click(screen.getByRole('tab', { name: 'كلمة مرور الإعدادات' }))
    expect(await screen.findByPlaceholderText('كلمة مرور الإعدادات الجديدة', {}, { timeout: 5000 })).toBeTruthy()
  })

  it('يعطّل حقول الاتصال المُدارة من .env', async () => {
    mocks.settingsGet.mockResolvedValueOnce({
      merged: {
        store_name: 'متجر الاختبار',
        dbHost: '127.0.0.1',
        dbPort: 3306,
        dbName: 'cosmetic_store',
        dbUser: 'root',
        dbManagedByEnv: { host: true, port: true, name: true, user: true, password: true },
        dbPasswordSet: 'false',
      },
    } as never)

    renderPage()
    await screen.findByDisplayValue('متجر الاختبار', {}, { timeout: 5000 })
    fireEvent.click(screen.getByRole('button', { name: /قاعدة البيانات/ }))

    const host = (await screen.findByPlaceholderText('127.0.0.1', {}, { timeout: 5000 })) as HTMLInputElement
    expect(host.disabled).toBe(true)
  })

  it('يعرض نموذج قاعدة البيانات كشاشة إنقاذ عند فشل تحميل الإعدادات', async () => {
    mocks.settingsGet.mockRejectedValueOnce(new Error('قاعدة البيانات غير متاحة'))
    mocks.health.mockResolvedValueOnce({
      ok: false,
      isConnected: false,
      error: 'connection refused',
      info: { host: '10.0.0.5', port: 3307, database: 'store', user: 'root' },
      dbManagedByEnv: { host: false, port: false, name: false, user: false, password: false },
      dbPasswordSet: 'false',
    } as never)

    renderPage()

    expect(await screen.findByText('تعذر تحميل الإعدادات')).toBeTruthy()
    expect(await screen.findByText(/يمكنك تعديل اتصال قاعدة البيانات من هنا/)).toBeTruthy()
    expect(screen.getByDisplayValue('10.0.0.5')).toBeTruthy()
    expect(screen.getByRole('button', { name: /اختبار الاتصال/ })).toBeTruthy()
  })
})
