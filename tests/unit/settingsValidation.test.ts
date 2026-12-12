import { describe, expect, it } from 'vitest'
import {
  testConnectionSchema,
  updateSettingsSchema,
} from '../../src/server/modules/settings/settings.validation'

describe('تحقق إعدادات قاعدة البيانات والاستعادة', () => {
  it('يحافظ على dbPassword ولا يملأ password بقيمة افتراضية', () => {
    const parsed = testConnectionSchema.parse({
      dbHost: '127.0.0.1',
      dbPort: 3306,
      dbUser: 'root',
      dbPassword: 'secret',
      dbName: 'cosmetic_store',
    })

    expect(parsed.password).toBeUndefined()
    expect(parsed.dbPassword).toBe('secret')
  })

  it('يسمح بطلب اختبار بدون حقول (يستخدم الخادم الإعداد الفعلي)', () => {
    expect(testConnectionSchema.parse({})).toEqual({})
  })

  it('يقبل علم حذف كلمة مرور قاعدة البيانات صراحةً', () => {
    const parsed = updateSettingsSchema.parse({ dbPasswordClear: true })
    expect(parsed.dbPasswordClear).toBe(true)
  })
})
