import { describe, expect, it } from 'vitest'
import { formatDateLocale, formatTimeLocale, parseLocalDate } from '../../src/common/i18n/format'

/**
 * Regression: أعمدة DATE تُرجع 'YYYY-MM-DD'، وكان `new Date` يفسّرها كمنتصف
 * ليل UTC فيظهر التاريخ بيوم سابق (أو بساعة مزاحة) حسب منطقة الحاسوب.
 * يجب أن تُفسَّر كتاريخ محلي وأن تُعرض كيوم فقط.
 */
describe('تنسيق تواريخ الأعمدة DATE — توقيت الحاسوب المحلي', () => {
  it('parseLocalDate يبني اليوم المحلي لا منتصف ليل UTC', () => {
    const d = parseLocalDate('2026-11-09')
    expect(d.getFullYear()).toBe(2026)
    expect(d.getMonth()).toBe(10) // نوفمبر
    expect(d.getDate()).toBe(9)
    expect(d.getHours()).toBe(0)
    expect(d.getMinutes()).toBe(0)
  })

  it('formatDateLocale يعرض اليوم نفسه المكتوب في القاعدة', () => {
    const expected = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'short' }).format(
      new Date(2026, 10, 9)
    )
    expect(formatDateLocale('2026-11-09', 'fr', true)).toBe(expected)
  })

  it('التاريخ المجرد لا يعرض ساعة حتى مع طلب الوقت', () => {
    expect(formatDateLocale('2026-11-09', 'fr', true)).not.toContain(':')
  })

  it('التواريخ التي تحمل وقتاً تبقى كما هي', () => {
    expect(formatDateLocale('2026-11-09 14:30:00', 'fr', true)).toContain(':')
  })

  it('formatTimeLocale يعرض وقت الإدخال بالتوقيت المحلي', () => {
    const expected = new Intl.DateTimeFormat('fr-FR', { timeStyle: 'short' }).format(
      new Date(2026, 10, 9, 14, 30, 0)
    )
    expect(formatTimeLocale('2026-11-09 14:30:00', 'fr')).toBe(expected)
  })
})
