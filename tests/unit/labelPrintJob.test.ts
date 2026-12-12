// @vitest-environment jsdom
/**
 * مهمة طباعة الملصقات — تختبر إصلاح النسخ المتعددة في وضع TSPL الخام:
 * كل نسخة تُرسل كمستند ملصق مستقل، بينما وضع HTML يُرسل مستنداً واحداً يحوي كل النسخ.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '../../src/renderer/api/client'
import { groupLabelItems, groupLabelItemsByTemplate, printLabelItems } from '../../src/renderer/utils/labelSettings'
import { normalizeLabelTemplate } from '../../src/common/utils/labelTemplate'

vi.mock('../../src/renderer/api/client', () => ({
  api: {
    printer: { config: vi.fn(), printLabel: vi.fn() },
    settings: { getPublic: vi.fn() },
  },
}))

const data = { name: 'شامبو', barcode: '4006381333931', price: 100, currency: 'دج' }
const size = { widthMm: 40, heightMm: 30 }
const template = normalizeLabelTemplate(undefined)

describe('printLabelItems', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(api.printer.printLabel).mockResolvedValue({ printed: true } as never)
  })

  it('P01: وضع TSPL يرسل مستنداً لكل نسخة (لا مستند واحد)', async () => {
    vi.mocked(api.printer.config).mockResolvedValue({ labelMode: 'tspl' } as never)
    await printLabelItems([{ data, copies: 3 }], { size, template, printerName: 'XP-365B', silent: true })
    const payload = vi.mocked(api.printer.printLabel).mock.calls[0][0] as {
      labels?: Array<{ html: string; copies: number }>
      html?: string
      pageWidthMm: number
      pageHeightMm: number
    }
    expect(payload.labels).toHaveLength(1)
    expect(payload.labels?.[0].copies).toBe(3)
    expect((payload.labels?.[0].html.match(/class="blabel"/g) || []).length).toBe(1)
    expect(payload.html).toBeUndefined()
    expect(payload.pageWidthMm).toBe(40)
    expect(payload.pageHeightMm).toBe(30)
  })

  it('P02: وضع HTML يرسل مستنداً واحداً يحوي كل النسخ', async () => {
    vi.mocked(api.printer.config).mockResolvedValue({ labelMode: 'html' } as never)
    await printLabelItems([{ data, copies: 2 }], { size, template, printerName: 'XP-365B', silent: true })
    const payload = vi.mocked(api.printer.printLabel).mock.calls[0][0] as { html?: string; labels?: unknown }
    expect(payload.labels).toBeUndefined()
    expect((payload.html?.match(/class="blabel"/g) || []).length).toBe(2)
  })

  it('P03: عدة منتجات في TSPL — كل منتج بعدد نسخه', async () => {
    vi.mocked(api.printer.config).mockResolvedValue({ labelMode: 'tspl' } as never)
    await printLabelItems(
      [
        { data, copies: 2 },
        { data: { ...data, barcode: '1234567890128' }, copies: 1 },
      ],
      { size, template, printerName: 'XP-365B', silent: true }
    )
    const payload = vi.mocked(api.printer.printLabel).mock.calls[0][0] as { labels: Array<{ copies: number }> }
    expect(payload.labels.map((l) => l.copies)).toEqual([2, 1])
  })

  it('P04: يطبع ملصقاً بلا باركود بالاسم والسعر فقط', async () => {
    vi.mocked(api.printer.config).mockResolvedValue({ labelMode: 'tspl' } as never)
    await printLabelItems([{ data: { ...data, barcode: '   ' }, copies: 1 }], { size, template, printerName: 'XP-365B', silent: true })
    const payload = vi.mocked(api.printer.printLabel).mock.calls[0][0] as { labels?: Array<{ html: string; copies: number }> }
    expect(payload.labels).toHaveLength(1)
    const html = payload.labels?.[0].html || ''
    expect(html).toContain('شامبو')
    expect(html).not.toContain('class="lblock lbarcode"')
    expect(html).not.toContain('class="lblock bnum"')
  })

  it('P05: TSPL يستخدم قالب كل منتج على حدة', async () => {
    vi.mocked(api.printer.config).mockResolvedValue({ labelMode: 'tspl' } as never)
    const custom = normalizeLabelTemplate(undefined)
    custom.name.show = false
    custom.store.show = false
    await printLabelItems(
      [
        { data, copies: 1, template: custom },
        { data: { ...data, barcode: '1234567890128' }, copies: 1 },
      ],
      { size, template, printerName: 'XP-365B', silent: true }
    )
    const payload = vi.mocked(api.printer.printLabel).mock.calls[0][0] as { labels: Array<{ html: string }> }
    expect(payload.labels).toHaveLength(2)
    expect(payload.labels[0].html).not.toContain('class="lblock bname"')
    expect(payload.labels[0].html).toContain('class="lblock bprice"')
    expect(payload.labels[1].html).toContain('class="lblock bname"')
  })

  it('P06: HTML يفصل القوالب المختلفة في مهام مستقلة عند الطباعة الصامتة', async () => {
    vi.mocked(api.printer.config).mockResolvedValue({ labelMode: 'html' } as never)
    const custom = normalizeLabelTemplate(undefined)
    custom.name.show = false
    await printLabelItems(
      [
        { data, copies: 1, template: custom },
        { data: { ...data, barcode: '1234567890128' }, copies: 1 },
        { data: { ...data, barcode: '2234567890123' }, copies: 1, template: custom },
      ],
      { size, template, printerName: 'XP-365B', silent: true }
    )
    expect(vi.mocked(api.printer.printLabel).mock.calls).toHaveLength(2)
    const first = vi.mocked(api.printer.printLabel).mock.calls[0][0] as { html?: string }
    const second = vi.mocked(api.printer.printLabel).mock.calls[1][0] as { html?: string }
    expect((first.html?.match(/class="blabel"/g) || []).length).toBe(2)
    expect((second.html?.match(/class="blabel"/g) || []).length).toBe(1)
    expect(first.html).not.toContain('class="lblock bname"')
    expect(second.html).toContain('class="lblock bname"')
  })

  it('P07: HTML يرفض خلط القوالب بلا طابعة محددة بدل فتح عدة حوارات', async () => {
    vi.mocked(api.printer.config).mockResolvedValue({ labelMode: 'html' } as never)
    const custom = normalizeLabelTemplate(undefined)
    custom.name.show = false
    await expect(
      printLabelItems(
        [
          { data, copies: 1, template: custom },
          { data: { ...data, barcode: '1234567890128' }, copies: 1 },
        ],
        { size, template, silent: false }
      )
    ).rejects.toThrow('قوالب ملصقات مختلفة')
  })

  it('P08: تجميع الملصقات حسب القالب يحفظ الترتيب', () => {
    const a = normalizeLabelTemplate(undefined)
    const b = normalizeLabelTemplate(undefined)
    b.name.show = false
    const groups = groupLabelItemsByTemplate(
      [
        { data, copies: 1, template: a },
        { data: { ...data, barcode: '1' }, copies: 1, template: b },
        { data: { ...data, barcode: '2' }, copies: 1 },
        { data: { ...data, barcode: '3' }, copies: 1, template: a },
      ],
      template
    )
    expect(groups).toHaveLength(2)
    expect(groups[0].items.map((it) => it.data.barcode)).toEqual(['4006381333931', '2', '3'])
    expect(groups[1].items.map((it) => it.data.barcode)).toEqual(['1'])
  })

  it('P09: TSPL يفصل المقاسات المختلفة في مهام مستقلة', async () => {
    vi.mocked(api.printer.config).mockResolvedValue({ labelMode: 'tspl' } as never)
    const small = { widthMm: 40, heightMm: 30 }
    const large = { widthMm: 60, heightMm: 40 }
    await printLabelItems(
      [
        { data, copies: 1, size: small },
        { data: { ...data, barcode: '1234567890128' }, copies: 2, size: large },
      ],
      { size, template, printerName: 'XP-365B', silent: true }
    )
    const calls = vi.mocked(api.printer.printLabel).mock.calls
    expect(calls).toHaveLength(2)
    const first = calls[0][0] as { pageWidthMm: number; pageHeightMm: number; labels: unknown[] }
    const second = calls[1][0] as { pageWidthMm: number; pageHeightMm: number; labels: unknown[] }
    expect([first.pageWidthMm, first.pageHeightMm]).toEqual([40, 30])
    expect([second.pageWidthMm, second.pageHeightMm]).toEqual([60, 40])
    expect(first.labels).toHaveLength(1)
    expect(second.labels).toHaveLength(1)
  })

  it('P10: HTML يفصل المقاسات المختلفة في مهام مستقلة عند الطباعة الصامتة', async () => {
    vi.mocked(api.printer.config).mockResolvedValue({ labelMode: 'html' } as never)
    await printLabelItems(
      [
        { data, copies: 1, size: { widthMm: 40, heightMm: 30 } },
        { data: { ...data, barcode: '1234567890128' }, copies: 1, size: { widthMm: 60, heightMm: 40 } },
      ],
      { size, template, printerName: 'XP-365B', silent: true }
    )
    const calls = vi.mocked(api.printer.printLabel).mock.calls
    expect(calls).toHaveLength(2)
    expect((calls[0][0] as { pageWidthMm: number }).pageWidthMm).toBe(40)
    expect((calls[1][0] as { pageWidthMm: number }).pageWidthMm).toBe(60)
  })

  it('P11: تجميع الملصقات يميّز المقاس وصيغة الباركود أيضاً', () => {
    const groups = groupLabelItems(
      [
        { data, copies: 1, size: { widthMm: 40, heightMm: 30 }, formatPref: 'auto' },
        { data: { ...data, barcode: '1' }, copies: 1, size: { widthMm: 60, heightMm: 40 }, formatPref: 'auto' },
        { data: { ...data, barcode: '2' }, copies: 1, size: { widthMm: 40, heightMm: 30 }, formatPref: 'CODE128' },
        { data: { ...data, barcode: '3' }, copies: 1, size: { widthMm: 40, heightMm: 30 }, formatPref: 'auto' },
      ],
      { template, size, formatPref: 'auto' }
    )
    expect(groups).toHaveLength(3)
    expect(groups[0].items.map((it) => it.data.barcode)).toEqual(['4006381333931', '3'])
    expect(groups[0].size).toEqual({ widthMm: 40, heightMm: 30 })
    expect(groups[1].size).toEqual({ widthMm: 60, heightMm: 40 })
    expect(groups[2].formatPref).toBe('CODE128')
  })
})
