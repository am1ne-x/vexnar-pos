// @vitest-environment jsdom
/**
 * اختبار فرض صفحة تسجيل الدخول عند كل تشغيل للبرنامج.
 *
 * - الديسكتوب: تشغيل جديد (معرّف إقلاع مختلف) ⇒ مسح الجلسة، ونفس التشغيل ⇒ الإبقاء.
 * - الويب/الهاتف: فتح جديد (بلا علامة تبويب) ⇒ مسح الجلسة، وتحديث الصفحة ⇒ الإبقاء.
 * - انتهاء صلاحية التوكن ⇒ مسح الجلسة حتى داخل نفس الفتح.
 * - نوافذ الأقسام المستقلة ⇒ لا تمسح الجلسة.
 *
 * @file tests/unit/appLaunch.test.ts
 * @see src/renderer/utils/appLaunch.ts
 */
import { describe, expect, it, vi, beforeEach } from 'vitest'

vi.mock('../../src/renderer/api/client', () => ({
  clearAuthSession: vi.fn(),
  getAuthToken: vi.fn(() => 'valid-token'),
  isAuthTokenExpired: vi.fn(() => false),
}))

import { clearAuthSession, getAuthToken, isAuthTokenExpired } from '../../src/renderer/api/client'
import { useAuthStore } from '../../src/renderer/stores/authStore'
import { ensureLoginRequired } from '../../src/renderer/utils/appLaunch'

type TestWindow = { api?: { app?: { launchId?: () => Promise<string> } } }

const WEB_SESSION_KEY = 'app-web-session-open'

const setDesktopBridge = (launchId: string): void => {
  ;(window as unknown as TestWindow).api = { app: { launchId: () => Promise.resolve(launchId) } }
}

describe('تسجيل الدخول عند كل تشغيل', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    sessionStorage.clear()
    window.history.replaceState({}, '', '/')
    vi.mocked(getAuthToken).mockReturnValue('valid-token')
    vi.mocked(isAuthTokenExpired).mockReturnValue(false)
    useAuthStore.setState({
      user: { id: 1, username: 'admin', displayName: 'المدير' },
      isAuthenticated: true,
    })
    delete (window as unknown as TestWindow).api
  })

  it('الديسكتوب: يمسح الجلسة عند تغيّر معرّف الإقلاع', async () => {
    localStorage.setItem('app-launch-id', 'launch-old')
    setDesktopBridge('launch-new')

    await ensureLoginRequired()

    expect(useAuthStore.getState().isAuthenticated).toBe(false)
    expect(useAuthStore.getState().user).toBeNull()
    expect(clearAuthSession).toHaveBeenCalledTimes(1)
    expect(localStorage.getItem('app-launch-id')).toBe('launch-new')
  })

  it('الديسكتوب: يبقي الجلسة داخل نفس التشغيل (تحديث صفحة أو نافذة مستقلة)', async () => {
    localStorage.setItem('app-launch-id', 'launch-current')
    setDesktopBridge('launch-current')

    await ensureLoginRequired()

    expect(useAuthStore.getState().isAuthenticated).toBe(true)
    expect(clearAuthSession).not.toHaveBeenCalled()
  })

  it('الهاتف: فتح جديد (لا علامة تبويب) يمسح الجلسة ويطلب الدخول', async () => {
    await ensureLoginRequired()

    expect(useAuthStore.getState().isAuthenticated).toBe(false)
    expect(useAuthStore.getState().user).toBeNull()
    expect(clearAuthSession).toHaveBeenCalledTimes(1)
    expect(sessionStorage.getItem(WEB_SESSION_KEY)).toBe('1')
  })

  it('الهاتف: تحديث الصفحة داخل نفس الفتح يُبقي الجلسة', async () => {
    sessionStorage.setItem(WEB_SESSION_KEY, '1')

    await ensureLoginRequired()

    expect(useAuthStore.getState().isAuthenticated).toBe(true)
    expect(clearAuthSession).not.toHaveBeenCalled()
  })

  it('الهاتف: التوكن المنتهي يمسح الجلسة حتى داخل نفس الفتح', async () => {
    sessionStorage.setItem(WEB_SESSION_KEY, '1')
    vi.mocked(isAuthTokenExpired).mockReturnValue(true)

    await ensureLoginRequired()

    expect(useAuthStore.getState().isAuthenticated).toBe(false)
    expect(clearAuthSession).toHaveBeenCalledTimes(1)
    expect(getAuthToken).toHaveBeenCalled()
  })

  it('الهاتف: نافذة قسم مستقلة لا تمسح الجلسة', async () => {
    window.history.replaceState({}, '', '/?standalone=pos')

    await ensureLoginRequired()

    expect(useAuthStore.getState().isAuthenticated).toBe(true)
    expect(clearAuthSession).not.toHaveBeenCalled()
    expect(sessionStorage.getItem(WEB_SESSION_KEY)).toBeNull()
  })
})
