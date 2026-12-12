// @vitest-environment jsdom
/**
 * فتح الإعدادات في نافذة مستقلة:
 * - اكتشاف ?standalone=settings
 * - استدعاء IPC عند الضغط في Electron
 * - الرجوع للتنقل الداخلي عند فشل الفتح
 */
import { afterEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  openSettings: vi.fn(),
  openPos: vi.fn(),
  openReports: vi.fn(),
}))

vi.mock('../../src/renderer/api/client', () => ({
  api: {
    window: {
      openSettings: mocks.openSettings,
      openPos: mocks.openPos,
      openReports: mocks.openReports,
    },
  },
  isWebMode: () => false,
  isElectron: () => true,
}))

import { isStandaloneSettings, openSettingsWindow } from '../../src/renderer/utils/posWindow'

afterEach(() => {
  vi.clearAllMocks()
  window.history.replaceState({}, '', '/')
})

describe('نافذة الإعدادات المستقلة', () => {
  it('تكتشف وضع standalone=settings', () => {
    window.history.replaceState({}, '', '/?standalone=settings')
    expect(isStandaloneSettings()).toBe(true)
  })

  it('لا تكتشف الوضع في الصفحة العادية', () => {
    expect(isStandaloneSettings()).toBe(false)
  })

  it('تفتح النافذة عبر IPC', async () => {
    mocks.openSettings.mockResolvedValue(true)
    const navigate = vi.fn()
    const opened = await openSettingsWindow(navigate)
    expect(opened).toBe(true)
    expect(mocks.openSettings).toHaveBeenCalledTimes(1)
    expect(navigate).not.toHaveBeenCalled()
  })

  it('تعود للتنقل الداخلي عند فشل الفتح', async () => {
    mocks.openSettings.mockRejectedValue(new Error('ipc failed'))
    const navigate = vi.fn()
    const opened = await openSettingsWindow(navigate)
    expect(opened).toBe(false)
    expect(navigate).toHaveBeenCalledWith('/settings')
  })
})
