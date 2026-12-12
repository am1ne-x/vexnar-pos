import { describe, it, expect, beforeEach, beforeAll, vi } from 'vitest'

/**
 * اختبارات كلمة مرور قسم الإعدادات:
 * - الاحتياطي: كلمة مرور حساب المدير عند عدم ضبط كلمة خاصة.
 * - الكلمة الخاصة تتجاوز كلمة مرور المدير.
 * - الحظر بعد 5 محاولات فاشلة.
 */

const state = vi.hoisted(() => ({
  settingsHash: null as string | null,
  adminHash: '',
  adminActive: true,
}))

vi.mock('../../src/server/db/connection', () => ({
  getDb: () => (table: string) => ({
    where: () => ({
      first: async () => {
        if (table === 'settings') {
          return state.settingsHash
            ? { key: 'settings_password_hash', value: state.settingsHash }
            : null
        }
        return {
          password_hash: state.adminHash,
          is_active: state.adminActive ? 1 : 0,
        }
      },
    }),
  }),
}))

import {
  clearSettingsPasswordAttempts,
  hashSettingsPassword,
  verifySettingsPassword,
} from '../../src/server/modules/settings/settings.lock'

beforeAll(async () => {
  state.adminHash = await hashSettingsPassword('admin-pass-1234')
})

beforeEach(() => {
  state.settingsHash = null
  state.adminActive = true
  clearSettingsPasswordAttempts()
})

describe('كلمة مرور قسم الإعدادات', () => {
  it('تقبل كلمة مرور المدير كافتراضي عند عدم ضبط كلمة خاصة', async () => {
    await expect(verifySettingsPassword('admin-pass-1234', 'fallback')).resolves.toBeUndefined()
  })

  it('ترفض كلمة المرور الخاطئة', async () => {
    await expect(verifySettingsPassword('wrong-pass', 'wrong')).rejects.toMatchObject({
      status: 401,
      message: 'كلمة مرور الإعدادات غير صحيحة',
    })
  })

  it('تستخدم الكلمة الخاصة عند ضبطها وترفض كلمة مرور المدير', async () => {
    state.settingsHash = await hashSettingsPassword('settings-pass-9999')

    await expect(verifySettingsPassword('settings-pass-9999', 'dedicated')).resolves.toBeUndefined()
    await expect(verifySettingsPassword('admin-pass-1234', 'dedicated-admin')).rejects.toMatchObject({
      status: 401,
    })
  })

  it('تحظر المحاولات بعد 5 محاولات فاشلة', async () => {
    state.settingsHash = await hashSettingsPassword('settings-pass-9999')

    for (let i = 0; i < 5; i += 1) {
      await expect(verifySettingsPassword('bad', 'throttle')).rejects.toMatchObject({ status: 401 })
    }
    await expect(verifySettingsPassword('settings-pass-9999', 'throttle')).rejects.toMatchObject({
      status: 429,
    })
  })
})
