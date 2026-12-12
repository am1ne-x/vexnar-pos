import { describe, it, expect } from 'vitest'
import { parseStartOfDay, parseEndOfDay, startOfLocalDay, endOfLocalDay, localDateOnly } from '../../src/server/utils/dateRange'

describe('dateRange — حدود اليوم المحلي', () => {
  it('يفسّر YYYY-MM-DD كبداية اليوم المحلي لا منتصف ليل UTC', () => {
    const start = parseStartOfDay('2026-01-15')!
    expect(start.getFullYear()).toBe(2026)
    expect(start.getMonth()).toBe(0)
    expect(start.getDate()).toBe(15)
    expect(start.getHours()).toBe(0)
    expect(start.getMinutes()).toBe(0)
    expect(start.getSeconds()).toBe(0)
    expect(start.getMilliseconds()).toBe(0)
  })

  it('يفسّر نهاية اليوم المحلي إلى 23:59:59.999', () => {
    const end = parseEndOfDay('2026-01-15')!
    expect(end.getFullYear()).toBe(2026)
    expect(end.getMonth()).toBe(0)
    expect(end.getDate()).toBe(15)
    expect(end.getHours()).toBe(23)
    expect(end.getMinutes()).toBe(59)
    expect(end.getSeconds()).toBe(59)
    expect(end.getMilliseconds()).toBe(999)
  })

  it('يغطي الساعة الأولى من اليوم المحلي (00:30) داخل النطاق', () => {
    const at0030 = new Date(2026, 0, 15, 0, 30, 0, 0)
    const start = parseStartOfDay('2026-01-15')!
    const end = parseEndOfDay('2026-01-15')!
    expect(at0030.getTime()).toBeGreaterThanOrEqual(start.getTime())
    expect(at0030.getTime()).toBeLessThanOrEqual(end.getTime())
  })

  it('يحافظ على القيم التي تحمل وقتاً كما هي', () => {
    const raw = '2026-01-15T10:20:30.000Z'
    expect(parseStartOfDay(raw)!.toISOString()).toBe(new Date(raw).toISOString())
    expect(parseEndOfDay(raw)!.toISOString()).toBe(new Date(raw).toISOString())
  })

  it('يعيد undefined للقيم الفارغة', () => {
    expect(parseStartOfDay(undefined)).toBeUndefined()
    expect(parseEndOfDay('')).toBeUndefined()
  })

  it('startOfLocalDay/endOfLocalDay/localDateOnly متسقة', () => {
    const d = new Date(2026, 10, 4, 12, 34, 56)
    expect(startOfLocalDay(d).getHours()).toBe(0)
    expect(endOfLocalDay(d).getHours()).toBe(23)
    expect(localDateOnly(d)).toBe('2026-11-04')
  })
})
