import { describe, it, expect, beforeAll } from 'vitest'
import { buildXlsx } from '../../src/renderer/utils/xlsx'
import { buildExcelFile } from '../../src/server/modules/reports/reports.exporter'
import { buildReportTable } from '../../src/common/utils/reportTable'
import { setI18nLocale } from '../../src/common/i18n'

const BIDI_OR_EM_DASH = /[\u200B\u200E\u200F\u202A-\u202E\u2060\u2066-\u2069\uFEFF\u2013\u2014]/

async function loadWorkbook(bytes: Uint8Array): Promise<any> {
  const mod: any = await import('exceljs')
  const ExcelJS = mod?.default?.Workbook ? mod.default : mod
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.load(Buffer.from(bytes))
  return wb
}

function allCellText(ws: any): string[] {
  const out: string[] = []
  ws.eachRow((row: any) => {
    row.eachCell((cell: any) => {
      if (typeof cell.value === 'string') out.push(cell.value)
    })
  })
  return out
}

describe('تصدير Excel — نصوص طبيعية بلا رموز غريبة', () => {
  beforeAll(() => {
    setI18nLocale('ar')
  })

  it('يولّد xlsx قابلاً للقراءة بعربية سليمة وأرقام حقيقية', async () => {
    const bytes = buildXlsx({
      sheetName: 'قائمة المخزون',
      title: 'قائمة المخزون',
      meta: ['عدد الأصناف: 2', 'تاريخ التصدير: 10/11/2026 05:30'],
      columns: [
        { header: 'المنتج', type: 'text', width: 30 },
        { header: 'الكمية', type: 'int' },
        { header: 'سعر البيع (DZD)', type: 'money' },
        { header: 'تاريخ الانتهاء', type: 'text' },
      ],
      rows: [
        ['أحمر شفاه', 12, 1500.5, '31/12/2026'],
        ['كريم مرطب', 5, 900, ''],
      ],
      summary: [
        { label: 'عدد الأصناف', value: 2 },
        { label: 'إجمالي الكميات', value: 17 },
      ],
    })

    expect(bytes[0]).toBe(0x50) // PK
    expect(bytes[1]).toBe(0x4b)

    const wb = await loadWorkbook(bytes)
    const ws = wb.worksheets[0]
    expect(ws.name).toBe('قائمة المخزون')
    expect(ws.views?.[0]?.rightToLeft).toBe(true)
    expect(ws.getCell('A1').value).toBe('قائمة المخزون')
    expect(ws.getCell('A2').value).toBe('عدد الأصناف: 2')
    expect(ws.getCell('A4').value).toBe('المنتج')
    expect(ws.getCell('A5').value).toBe('أحمر شفاه')
    expect(ws.getCell('B5').value).toBe(12)
    expect(ws.getCell('C5').value).toBe(1500.5)
    expect(ws.getCell('D6').value).toBeNull()
    expect(ws.getCell('A8').value).toBe('عدد الأصناف')
    expect(ws.getCell('A9').value).toBe('إجمالي الكميات')

    for (const text of allCellText(ws)) {
      expect(text).not.toMatch(BIDI_OR_EM_DASH)
    }
  })

  it('تصدير تقرير المبيعات يحمل تاريخ تصدير طبيعياً بلا شرطات طباعية', async () => {
    const data = {
      topProducts: [
        { product_name: 'أحمر شفاه', totalQty: 12, invoiceCount: 3, totalRevenue: 3600.5, totalProfit: 1200.25 },
      ],
      totals: { netAmount: 3600.5, returnsAmount: 0, totalProfit: 1200.25 },
    }
    const { buffer } = await buildExcelFile('sales', data, {
      from: '2026-10-11',
      to: '2026-11-10',
      locale: 'ar',
      store: 'متجر الاختبار',
    })
    const wb = await loadWorkbook(new Uint8Array(buffer))
    const ws = wb.worksheets[0]
    const meta = String(ws.getCell('A2').value ?? '')

    expect(meta).toContain('متجر الاختبار')
    expect(meta).toContain('الفترة من 11/10/2026 إلى 10/11/2026')
    expect(meta).toContain('تم التصدير بتاريخ')
    expect(meta).not.toMatch(BIDI_OR_EM_DASH)
    expect(ws.getCell('A3').value).toBe('المنتج')
    expect(ws.getCell('A4').value).toBe('أحمر شفاه')
    expect(ws.getCell('D4').value).toBe(3600.5)

    for (const text of allCellText(ws)) {
      expect(text).not.toMatch(BIDI_OR_EM_DASH)
    }
  })

  it('ينظّف أسماء المنتجات من المحارف الخفية والشرطات الطباعية', () => {
    const table = buildReportTable(
      'sales',
      {
        topProducts: [
          { product_name: 'أحمر\u200f شفاه — كبير', totalQty: 1, invoiceCount: 1, totalRevenue: 10, totalProfit: 5 },
        ],
        totals: {},
      },
      'ar',
      'DZD'
    )
    expect(table.rows[0].product_name).toBe('أحمر شفاه - كبير')
    expect(table.columns[3].header).toBe('الإيرادات (DZD)')
  })
})
