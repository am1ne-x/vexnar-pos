import { describe, it, expect } from 'vitest'
import { toLatinDigits } from '../src/renderer/utils/digits'

describe('toLatinDigits', () => {
  it('يحوّل الأرقام العربية إلى لاتينية', () => {
    expect(toLatinDigits('٠١٢٣٤٥٦٧٨٩')).toBe('0123456789')
  })

  it('يحوّل الأرقام الفارسية إلى لاتينية', () => {
    expect(toLatinDigits('۰۱۲۳۴۵۶۷۸۹')).toBe('0123456789')
  })

  it('يحوّل الفاصلة العشرية العربية (٫) إلى نقطة ويحذف فاصل الآلاف (٬)', () => {
    expect(toLatinDigits('١٢٫٥٠٠٬٠٠٠')).toBe('12.500000')
  })

  it('يحافظ على النص العادي والحروف', () => {
    expect(toLatinDigits('بيبسي ٣٣٠ مل')).toBe('بيبسي 330 مل')
  })

  it('لا يغيّر الأرقام اللاتينية', () => {
    expect(toLatinDigits('123.45')).toBe('123.45')
  })

  it('نص فارغ', () => {
    expect(toLatinDigits('')).toBe('')
  })
})
