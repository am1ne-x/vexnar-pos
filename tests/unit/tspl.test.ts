/**
 * قطبية TSPL — البت 0 = أسود (يُطبع)، والبت 1 = أبيض (لا يُطبع)، عكس ESC/POS.
 * عكسها كان يطبع الملصق كاملًا أسود بباركود ونصوص بيضاء.
 */
import { describe, expect, it } from 'vitest'
import { buildTsplJob, labelBitmapSize, packMonochrome } from '../../src/common/utils/tspl'

type Pixel = [number, number, number, number?]

/** بيانات BGRA لعدد نقاط بلون واحد (افتراضيًا أبيض) */
function row(count: number, color: Pixel = [255, 255, 255]): Uint8Array {
  const out: number[] = []
  for (let i = 0; i < count; i++) {
    const [r, g, b, a = 255] = color
    out.push(b, g, r, a)
  }
  return Uint8Array.from(out)
}

const WHITE: Pixel = [255, 255, 255]
const BLACK: Pixel = [0, 0, 0]

describe('packMonochrome (TSPL)', () => {
  it('T01: الأبيض يُرسل 1 والأسود يُرسل 0', () => {
    // بكسلان أفقيان: الأول أبيض، الثاني أسود
    const pixels = Uint8Array.from([255, 255, 255, 255, 0, 0, 0, 255])
    const out = packMonochrome(pixels, 2, 1)
    expect(out.length).toBe(1)
    // البكسل الأول أبيض (0x80 باقٍ)، الثاني أسود (0x40 ممسوح)
    expect(out[0]).toBe(0b10111111)
  })

  it('T02: أول بكسل أسود يمسح أهم بت (MSB) في البايت', () => {
    const pixels = row(8, WHITE)
    // النقطة الأولى سوداء
    pixels.set([0, 0, 0, 255], 0)
    const out = packMonochrome(pixels, 8, 1)
    expect(out[0]).toBe(0b01111111)
  })

  it('T03: صف أسود بالكامل = 0x00، وصف أبيض بالكامل = 0xFF', () => {
    expect(packMonochrome(row(8, BLACK), 8, 1)[0]).toBe(0x00)
    expect(packMonochrome(row(8, WHITE), 8, 1)[0]).toBe(0xff)
  })

  it('T04: الخلفية الشفافة تُعتبر بيضاء (لا تُطبع)', () => {
    const out = packMonochrome(row(8, [0, 0, 0, 0]), 8, 1)
    expect(out[0]).toBe(0xff)
  })

  it('T05: بتات الحشو في آخر بايت تبقى بيضاء (عرض 9 نقاط)', () => {
    const out = packMonochrome(row(9, BLACK), 9, 1)
    expect(out.length).toBe(2)
    expect(out[0]).toBe(0x00) // 8 نقاط سوداء
    expect(out[1]).toBe(0x7f) // النقطة التاسعة سوداء، والحشو أبيض
  })

  it('T06: عتبة السطوع تفصل الرمادي عن الأسود والأبيض', () => {
    // 100 رمادي داكن < 170 => يُطبع (0)، و200 فاتح => لا يُطبع (1)
    const pixels = row(2, [100, 100, 100])
    pixels.set([200, 200, 200, 255], 4)
    expect(packMonochrome(pixels, 2, 1)[0]).toBe(0b01111111)
  })

  it('T07: يرفض الأبعاد غير الصالحة وبيانات ناقصة', () => {
    expect(() => packMonochrome(new Uint8Array(4), 0, 1)).toThrow()
    expect(() => packMonochrome(new Uint8Array(3), 1, 1)).toThrow()
    expect(() => packMonochrome(new Uint8Array(7), 2, 1)).toThrow()
  })
})

describe('labelBitmapSize', () => {
  it('T08: 40×30 مم عند 203dpi = 320×240 نقطة و40 بايت', () => {
    expect(labelBitmapSize(40, 30, 203)).toEqual({ widthDots: 320, heightDots: 240, widthBytes: 40 })
  })

  it('T09: عند 300dpi يزيد عدد النقاط والبايتات', () => {
    expect(labelBitmapSize(40, 30, 300)).toEqual({ widthDots: 472, heightDots: 354, widthBytes: 59 })
  })
})

describe('buildTsplJob', () => {
  it('T10: يبني الرأس ثم BITMAP لكل ملصق ثم PRINT', () => {
    const bitmap = packMonochrome(row(8, WHITE), 8, 1)
    const job = buildTsplJob([{ widthBytes: 1, height: 1, data: bitmap }], { widthMm: 40, heightMm: 30, gapMm: 2 })
    const text = job.toString('latin1')

    expect(text).toContain('SIZE 40 mm,30 mm\r\n')
    expect(text).toContain('GAP 2 mm,0 mm\r\n')
    expect(text).toContain('DIRECTION 1\r\n')
    expect(text).toContain('CLS\r\n')

    const header = 'BITMAP 0,0,1,1,0,'
    const headerAt = text.indexOf(header)
    expect(headerAt).toBeGreaterThan(-1)
    // بعد الفاصلة يأتي بايت الصورة مباشرة (أبيض) ثم سطر جديد وأمر الطباعة
    expect(job[headerAt + header.length]).toBe(0xff)
    expect(text.slice(headerAt)).toContain('\r\nPRINT 1,1\r\n')
  })

  it('T11: يكرر BITMAP/PRINT بعدد الملصقات', () => {
    const bitmap = packMonochrome(row(8, BLACK), 8, 1)
    const job = buildTsplJob(
      [
        { widthBytes: 1, height: 1, data: bitmap },
        { widthBytes: 1, height: 1, data: bitmap },
      ],
      { widthMm: 40, heightMm: 30 }
    )
    const text = job.toString('latin1')
    expect(text.match(/BITMAP /g)).toHaveLength(2)
    expect(text.match(/PRINT 1,1/g)).toHaveLength(2)
  })

  it('T12: يرفض مهمة فارغة أو بيانات ناقصة', () => {
    expect(() => buildTsplJob([], { widthMm: 40, heightMm: 30 })).toThrow()
    expect(() =>
      buildTsplJob([{ widthBytes: 2, height: 2, data: new Uint8Array(1) }], { widthMm: 40, heightMm: 30 })
    ).toThrow()
  })
})
