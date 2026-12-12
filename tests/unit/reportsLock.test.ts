import { describe, it, expect, beforeEach, beforeAll, vi } from 'vitest'

/**
 * اختبارات كلمة مرور قسم التقارير:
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
            ? { key: 'reports_password_hash', value: state.settingsHash }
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
  clearReportsPasswordAttempts,
  hashReportsPassword,
  verifyReportsPassword,
} from '../../src/server/modules/reports/reports.lock'

beforeAll(async () => {
  state.adminHash = await hashReportsPassword('admin-pass-1234')
})

beforeEach(() => {
  state.settingsHash = null
  state.adminActive = true
  clearReportsPasswordAttempts()
})

describe('كلمة مرور قسم التقارير', () => {
  it('تقبل كلمة مرور المدير كافتراضي عند عدم ضبط كلمة خاصة', async () => {
    await expect(verifyReportsPassword('admin-pass-1234', 'fallback')).resolves.toBeUndefined()
  })

  it('ترفض كلمة المرور الخاطئة', async () => {
    await expect(verifyReportsPassword('wrong-pass', 'wrong')).rejects.toMatchObject({
      status: 401,
      message: 'كلمة المرور غير صحيحة',
    })
  })

  it('تستخدم الكلمة الخاصة عند ضبطها وترفض كلمة مرور المدير', async () => {
    state.settingsHash = await hashReportsPassword('reports-pass-9999')

    await expect(verifyReportsPassword('reports-pass-9999', 'dedicated')).resolves.toBeUndefined()
    await expect(verifyReportsPassword('admin-pass-1234', 'dedicated-admin')).rejects.toMatchObject({
      status: 401,
    })
  })

  it('تحظر المحاولات بعد 5 محاولات فاشلة', async () => {
    state.settingsHash = await hashReportsPassword('reports-pass-9999')

    for (let i = 0; i < 5; i += 1) {
      await expect(verifyReportsPassword('bad', 'throttle')).rejects.toMatchObject({ status: 401 })
    }
    await expect(verifyReportsPassword('reports-pass-9999', 'throttle')).rejects.toMatchObject({
      status: 429,
    })
  })
})
