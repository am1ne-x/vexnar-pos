// @vitest-environment jsdom
/**
 * الطباعة المباشرة لملصق منتج — تستخدمها بطاقة العطور:
 * تضغط زر الطباعة فيُطبع الملصق فوراً بلا نافذة إعدادات.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '../../src/renderer/api/client'
import { printProductLabelDirect } from '../../src/renderer/utils/labelSettings'
import { useSettingsStore } from '../../src/renderer/stores/settingsStore'
import { normalizeLabelTemplate } from '../../src/common/utils/labelTemplate'

vi.mock('../../src/renderer/api/client', () => ({
  api: {
    printer: { config: vi.fn(), printLabel: vi.fn() },
    products: { getLabelConfig: vi.fn() },
    settings: { getPublic: vi.fn() },
  },
}))

const data = { name: 'عطر الليل', barcode: '1234567890123', price: 2500 }

type PrintPayload = {
  silent: boolean
  printerName?: string
  pageWidthMm: number
  pageHeightMm: number
  labels: Array<{ html: string; copies: number }>
}

beforeEach(() => {
  vi.clearAllMocks()
  useSettingsStore.getState().setSettings({
    store_name: 'متجر Vexnar',
    store_phone: '0555000000',
    store_address: 'الجزائر',
    currency: 'دج',
    label_size_key: '50x25',
    label_width_mm: 50,
    label_height_mm: 25,
    label_copies: 2,
    label_barcode_format: 'auto',
    label_show_store_name: 'true',
    label_template: '',
  })
  vi.mocked(api.printer.config).mockResolvedValue({ labelName: 'XP-365B', labelMode: 'tspl' } as never)
  vi.mocked(api.printer.printLabel).mockResolvedValue({ printed: true } as never)
  vi.mocked(api.products.getLabelConfig).mockResolvedValue(null as never)
})

describe('printProductLabelDirect', () => {
  it('DP-01: تطبع بقالب المنتج ومقاس الإعدادات العامة صامتة على طابعة الملصقات', async () => {
    vi.mocked(api.products.getLabelConfig).mockResolvedValue({
      version: 1,
      template: normalizeLabelTemplate({ price: { show: false } }),
      sizeKey: null,
      widthMm: null,
      heightMm: null,
      copies: 5,
      barcodeFormat: 'CODE128',
    } as never)

    const result = await printProductLabelDirect({ productId: 7, data })

    expect(result.printerUsed).toBe('XP-365B')
    expect(result.copies).toBe(5)

    const payload = vi.mocked(api.printer.printLabel).mock.calls[0][0] as PrintPayload
    expect(payload.silent).toBe(true)
    expect(payload.pageWidthMm).toBe(50)
    expect(payload.pageHeightMm).toBe(25)
    expect(payload.labels).toHaveLength(1)
    expect(payload.labels[0].copies).toBe(5)
    expect(payload.labels[0].html).toContain('عطر الليل')
    expect(payload.labels[0].html).toContain('class="lblock bname"')
    expect(payload.labels[0].html).not.toContain('class="lblock bprice"')
  })

  it('DP-02: بلا تخصيص للمنتج تستخدم القالب العام ونسخه', async () => {
    const result = await printProductLabelDirect({ productId: 9, data })

    expect(result.productConfig).toBeNull()
    expect(result.copies).toBe(2)

    const payload = vi.mocked(api.printer.printLabel).mock.calls[0][0] as PrintPayload
    expect(payload.pageWidthMm).toBe(50)
    expect(payload.pageHeightMm).toBe(25)
    expect(payload.labels[0].copies).toBe(2)
    expect(payload.labels[0].html).toContain('متجر Vexnar')
    expect(payload.labels[0].html).toContain('class="lblock bprice"')
  })
})
