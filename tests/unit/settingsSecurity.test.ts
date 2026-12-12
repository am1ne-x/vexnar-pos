import { describe, it, expect, vi } from 'vitest'

/**
 * اختبار أمني: يجب ألا يُعيد settings:get أبداً hash كلمة مرور التقارير.
 */

const state = vi.hoisted(() => ({
  rows: [] as Array<{ key: string; value: string }>,
}))

vi.mock('../../src/server/db/connection', () => ({
  getDb: () => (table: string) => ({
    select: async () => (table === 'settings' ? state.rows : []),
  }),
  checkConnection: vi.fn().mockResolvedValue({ isConnected: true }),
  getConnectionStatus: vi.fn().mockReturnValue({ isConnected: true }),
  recreatePool: vi.fn().mockResolvedValue(undefined),
  destroyPool: vi.fn().mockResolvedValue(undefined),
}))

import { getSettings } from '../../src/server/modules/settings/settings.service'

describe('أمان إعدادات التقارير والإعدادات', () => {
  it('لا يكشف reports_password_hash/settings_password_hash ويعيد أعلاماً فقط', async () => {
    state.rows = [
      { key: 'store_name', value: 'متجر الاختبار' },
      { key: 'reports_password_hash', value: '$2a$10$very-secret-hash' },
      { key: 'settings_password_hash', value: '$2a$10$settings-secret-hash' },
    ]

    const settings = await getSettings()

    expect(settings.merged.reports_password_hash).toBeUndefined()
    expect(settings.db.reports_password_hash).toBeUndefined()
    expect(settings.merged.settings_password_hash).toBeUndefined()
    expect(settings.db.settings_password_hash).toBeUndefined()
    expect(settings.merged.reports_password_set).toBe('true')
    expect(settings.merged.settings_password_set).toBe('true')
    expect(settings.merged.store_name).toBe('متجر الاختبار')
  })

  it('يعيد reports_password_set=false و settings_password_set=false عند عدم ضبط كلمات خاصة', async () => {
    state.rows = [{ key: 'store_name', value: 'متجر الاختبار' }]

    const settings = await getSettings()

    expect(settings.merged.reports_password_set).toBe('false')
    expect(settings.merged.settings_password_set).toBe('false')
  })

  it('لا يكشف كلمة مرور قاعدة البيانات ويعيد أعلام مصدر الاتصال', async () => {
    state.rows = [{ key: 'store_name', value: 'متجر الاختبار' }]

    const settings = await getSettings()

    expect(settings.merged.dbPassword).toBeUndefined()
    expect(settings.file.dbPassword).toBeUndefined()
    expect(settings.merged.dbManagedByEnv).toBeDefined()
    expect(settings.merged.dbPasswordSet).toBeDefined()
  })
})
