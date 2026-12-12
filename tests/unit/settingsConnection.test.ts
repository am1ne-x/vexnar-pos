import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * اختبار اتصال قاعدة البيانات:
 * - الصيغة camelCase (dbPassword) يجب أن تُستخدم فعلاً.
 * - عند عدم إرسال كلمة مرور تُستخدم الكلمة الفعلية المحفوظة/البيئية (بدون كشفها للواجهة).
 */
const knexMock = vi.hoisted(() => {
  const raw = vi.fn().mockResolvedValue([{ ping: 1 }])
  const destroy = vi.fn().mockResolvedValue(undefined)
  const factory = vi.fn((_config?: unknown) => ({ raw, destroy }))
  return { factory, raw, destroy }
})

const dbConfig = vi.hoisted(() => ({
  effective: {
    host: '127.0.0.1',
    port: 3306,
    user: 'root',
    password: 'effective-secret',
    database: 'cosmetic_store',
  },
}))

vi.mock('knex', () => ({ default: knexMock.factory }))
vi.mock('../../src/server/db/knexfile', () => ({
  default: {},
  getConnectionInfo: () => ({
    host: dbConfig.effective.host,
    port: dbConfig.effective.port,
    user: dbConfig.effective.user,
    database: dbConfig.effective.database,
  }),
  getDbEnvManaged: () => ({
    host: false,
    port: false,
    name: false,
    user: false,
    password: false,
  }),
  getEffectiveDbConfig: () => dbConfig.effective,
}))

import { testConnection } from '../../src/server/modules/settings/settings.service'

const connectionOf = (callIndex = 0): Record<string, unknown> => {
  const config = knexMock.factory.mock.calls[callIndex]?.[0] as
    | { connection?: Record<string, unknown> }
    | undefined
  return config?.connection ?? {}
}

describe('اختبار اتصال قاعدة البيانات', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    dbConfig.effective = {
      host: '127.0.0.1',
      port: 3306,
      user: 'root',
      password: 'effective-secret',
      database: 'cosmetic_store',
    }
  })

  it('يستخدم كلمة المرور بصيغة dbPassword بدل تجاهلها', async () => {
    await testConnection({
      dbHost: 'db.local',
      dbPort: 3307,
      dbUser: 'app',
      dbPassword: 'alias-secret',
      dbName: 'shop',
    })

    expect(knexMock.factory).toHaveBeenCalledTimes(1)
    expect(connectionOf()).toMatchObject({
      host: 'db.local',
      port: 3307,
      user: 'app',
      password: 'alias-secret',
      database: 'shop',
    })
  })

  it('يستخدم كلمة المرور الفعلية عند عدم إرسال أي كلمة', async () => {
    await testConnection({})

    expect(connectionOf()).toMatchObject({
      host: '127.0.0.1',
      port: 3306,
      user: 'root',
      password: 'effective-secret',
      database: 'cosmetic_store',
    })
  })

  it('يستخدم الحقول الفعلية للحقول غير المُرسلة ويحترم الحقول المُرسلة', async () => {
    await testConnection({ host: 'other.host', database: 'other_db' })

    expect(connectionOf()).toMatchObject({
      host: 'other.host',
      port: 3306,
      user: 'root',
      password: 'effective-secret',
      database: 'other_db',
    })
  })
})
