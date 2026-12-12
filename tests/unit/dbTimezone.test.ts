import { describe, it, expect, vi } from 'vitest'

/**
 * Regression: كانت الاتصالات تُثبَّت على UTC بينما التطبيق يمرّر تواريخ محلية،
 * فيظهر تاريخ فاتورة الشراء بيوم سابق. يجب أن تبقى إزاحة mysql2 وجلسة MySQL
 * على المنطقة المحلية معاً.
 *
 * ملاحظة: tests/setup.ts يستهزئ بـ knexfile عالمياً، لذا نستورد النسخة الحقيقية.
 */
const actual = await vi.importActual<typeof import('../../src/server/db/knexfile')>(
  '../../src/server/db/knexfile'
)

const fakeDate = (offsetMinutes: number) =>
  ({ getTimezoneOffset: () => offsetMinutes } as unknown as Date)

describe('db timezone — توافق منطقة التوقيت المحلية', () => {
  it('localTimezoneOffset ينسّق الإزاحة المحلية بصيغة MySQL', () => {
    // الجزائر UTC+1 => getTimezoneOffset() === -60
    expect(actual.localTimezoneOffset(fakeDate(-60))).toBe('+01:00')
    expect(actual.localTimezoneOffset(fakeDate(0))).toBe('+00:00')
    expect(actual.localTimezoneOffset(fakeDate(330))).toBe('-05:30')
    expect(actual.localTimezoneOffset(fakeDate(-345))).toBe('+05:45')
  })

  it('اتصال mysql2 يرسل كائنات Date بالتوقيت المحلي (لا UTC)', () => {
    const config = actual.getKnexConfig()
    const connection = config.connection as { timezone?: string }
    expect(connection.timezone).toBe('local')
  })
})
