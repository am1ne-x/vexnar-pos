/**
 * Image Fetch Unit Tests — البطاقة السحرية
 * حماية SSRF + تحقق المدخلات (بدون شبكة)
 *
 * المراجع:
 * - src/server/modules/images/images.service.ts (isBlockedHost, fetchImageAsDataUrl)
 * - src/server/modules/images/images.validation.ts (fetchImageSchema)
 */
import { describe, it, expect } from 'vitest'
import { isBlockedHost, fetchImageAsDataUrl } from '../../src/server/modules/images/images.service'
import { fetchImageSchema } from '../../src/server/modules/images/images.validation'

// ═══════════════════════════════════════════════════
// حظر المضيفات الداخلية
// ═══════════════════════════════════════════════════
describe('isBlockedHost', () => {
  it('I1: يحظر localhost', () => {
    expect(isBlockedHost('localhost')).toBe(true)
    expect(isBlockedHost('LOCALHOST')).toBe(true)
    expect(isBlockedHost('')).toBe(true)
  })

  it('I2: يحظر عناوين IPv4 الخاصة', () => {
    expect(isBlockedHost('127.0.0.1')).toBe(true)
    expect(isBlockedHost('10.0.0.5')).toBe(true)
    expect(isBlockedHost('172.16.0.1')).toBe(true)
    expect(isBlockedHost('172.31.255.255')).toBe(true)
    expect(isBlockedHost('192.168.1.100')).toBe(true)
    expect(isBlockedHost('169.254.10.20')).toBe(true)
    expect(isBlockedHost('0.0.0.0')).toBe(true)
  })

  it('I3: يحظر IPv6 المحلية', () => {
    expect(isBlockedHost('::1')).toBe(true)
    expect(isBlockedHost('fe80::1')).toBe(true)
  })

  it('I4: يسمح بالمضيفات العامة', () => {
    expect(isBlockedHost('upload.wikimedia.org')).toBe(false)
    expect(isBlockedHost('live.staticflickr.com')).toBe(false)
    expect(isBlockedHost('api.openverse.org')).toBe(false)
    expect(isBlockedHost('8.8.8.8')).toBe(false)
  })

  it('I5: يحظر المدخلات غير الصالحة', () => {
    expect(isBlockedHost('999.999.999.999')).toBe(true)
    expect(isBlockedHost('not an ip at all!!!')).toBe(false) // اسم نطاق عادي — يُفحص DNS لاحقاً
  })
})

// ═══════════════════════════════════════════════════
// رفض مبكر بدون شبكة
// ═══════════════════════════════════════════════════
describe('fetchImageAsDataUrl guards (offline)', () => {
  it('I6: يرفض الرابط غير الصالح', async () => {
    await expect(fetchImageAsDataUrl('not-a-url')).rejects.toThrow('رابط الصورة غير صالح')
  })

  it('I7: يرفض البروتوكولات غير http/https', async () => {
    await expect(fetchImageAsDataUrl('ftp://example.com/a.jpg')).rejects.toThrow('غير مسموح')
    await expect(fetchImageAsDataUrl('file:///etc/passwd')).rejects.toThrow('غير مسموح')
  })

  it('I8: يرفض المضيف الداخلي قبل أي اتصال', async () => {
    await expect(fetchImageAsDataUrl('http://127.0.0.1:3001/api/health')).rejects.toThrow('غير مسموح')
    await expect(fetchImageAsDataUrl('http://localhost/x.jpg')).rejects.toThrow('غير مسموح')
    await expect(fetchImageAsDataUrl('http://192.168.1.1/x.jpg')).rejects.toThrow('غير مسموح')
  })

  it('I9: يرفض الرابط ببيانات اعتماد', async () => {
    await expect(fetchImageAsDataUrl('http://user:pass@example.com/x.jpg')).rejects.toThrow('غير مسموح')
  })
})

// ═══════════════════════════════════════════════════
// تحقق المدخلات
// ═══════════════════════════════════════════════════
describe('fetchImageSchema validation', () => {
  it('I10: يقبل رابطاً صالحاً', () => {
    const r = fetchImageSchema.parse({ url: 'https://example.com/a.jpg' })
    expect(r.url).toBe('https://example.com/a.jpg')
  })

  it('I11: يرفض الرابط الفارغ والطويل', () => {
    expect(() => fetchImageSchema.parse({ url: '' })).toThrow()
    expect(() => fetchImageSchema.parse({ url: 'https://x.com/' + 'a'.repeat(2000) })).toThrow()
    expect(() => fetchImageSchema.parse({})).toThrow()
  })
})
