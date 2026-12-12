import type { ReportColumn, ReportMeta, ReportTable } from '@common/utils/reportTable'
import { COLUMN_NUMFMT, buildReportTable, cleanReportText, reportFilename } from '@common/utils/reportTable'
import { getI18nLocale } from '@common/i18n'

/**
 * توليد ملف Excel (xlsx) من جدول التقرير.
 * ملاحظات مهمة:
 *  - ExcelJS حزمة CommonJS؛ عند الاستيراد الديناميكي في حزمة ESM تصبح `mod.default` هي الصنف الفعلي.
 *    لذلك نحلّ الكائن أولاً ثم نقرأ `Workbook` منه (وإلا ظهر الخطأ: ExcelJS.Workbook is not a constructor).
 *  - الأرقام تُكتب كأرقام حقيقية مع numFmt إنجليزي، لا كنصوص عربية — هذا يمنع رموزاً غريبة
 *    ويجعل المجاميع تعمل داخل Excel.
 *  - الورقة تُضبط RTL حتى تظهر الأعمدة العربية من اليمين.
 */

const HEADER_BG = 'FF1E3A5F'
const TITLE_COLOR = 'FF1E3A5F'
const ZEBRA = 'FFF6F9FD'

async function loadExcelJS(): Promise<any> {
  const mod: any = await import('exceljs')
  return mod?.default?.Workbook ? mod.default : mod
}

export interface ExportFile {
  filename: string
  buffer: Buffer
}

/** يبني ملف xlsx للتقرير المعطى */
export async function buildExcelFile(report: string, data: any, meta: ReportMeta = {}): Promise<ExportFile> {
  const locale = meta.locale ?? getI18nLocale()
  const table: ReportTable = buildReportTable(report, data, locale, meta.currency)
  const ExcelJS = await loadExcelJS()
  const wb = new ExcelJS.Workbook()
  wb.creator = 'Vexnar'
  wb.created = new Date()

  const ws = wb.addWorksheet(table.title.slice(0, 30) || (locale === 'ar' ? 'تقرير' : 'Rapport'), {
    views: [{ rightToLeft: locale === 'ar', state: 'frozen', ySplit: 3 }],
    pageSetup: { paperSize: 9, orientation: table.columns.length > 4 ? 'landscape' : 'portrait', fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
  })

  const nCols = Math.max(1, table.columns.length)
  const lastCol = ws.getColumn(nCols).letter

  /* 1) العنوان */
  ws.mergeCells(`A1:${lastCol}1`)
  const titleCell = ws.getCell('A1')
  titleCell.value = table.title
  titleCell.font = { bold: true, size: 15, color: { argb: TITLE_COLOR } }
  titleCell.alignment = { horizontal: locale === 'ar' ? 'right' : 'left', vertical: 'middle' }
  ws.getRow(1).height = 26

  /* 2) معلومات الفترة — أسطر طبيعية بلا شرطات طباعية أو رموز غريبة */
  ws.mergeCells(`A2:${lastCol}2`)
  const metaCell = ws.getCell('A2')
  const pad = (x: number): string => String(x).padStart(2, '0')
  const asDay = (v?: string): string => {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(v || ''))
    return m ? `${m[3]}/${m[2]}/${m[1]}` : String(v || '')
  }
  const now = new Date()
  const dateText = `${pad(now.getDate())}/${pad(now.getMonth() + 1)}/${now.getFullYear()}`
  const timeText = `${pad(now.getHours())}:${pad(now.getMinutes())}`
  const storeName = cleanReportText(meta.store || 'Vexnar')
  const metaLines = locale === 'ar'
    ? [
        storeName,
        meta.from || meta.to
          ? `الفترة من ${asDay(meta.from) || 'البداية'} إلى ${asDay(meta.to) || 'اليوم'}`
          : 'كل الفترات',
        `تم التصدير بتاريخ ${dateText} على الساعة ${timeText}`,
      ]
    : [
        storeName,
        meta.from || meta.to
          ? `Période du ${asDay(meta.from) || 'début'} au ${asDay(meta.to) || "aujourd'hui"}`
          : 'Toutes les périodes',
        `Exporté le ${dateText} à ${timeText}`,
      ]
  metaCell.value = metaLines.join('\n')
  metaCell.font = { size: 9, color: { argb: 'FF475569' } }
  metaCell.alignment = { horizontal: locale === 'ar' ? 'right' : 'left', vertical: 'middle', wrapText: true }
  ws.getRow(2).height = 15 * metaLines.length

  /* 3) رؤوس الأعمدة — بخلفية داكنة ونص أبيض (الكود القديم كان يضع أبيض على أبيض) */
  const headerRow = ws.getRow(3)
  table.columns.forEach((c: ReportColumn, i: number) => {
    const cell = headerRow.getCell(i + 1)
    cell.value = c.header
    cell.font = { bold: true, size: 10, color: { argb: 'FFFFFFFF' } }
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: HEADER_BG } }
    cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true }
    cell.border = {
      top: { style: 'thin', color: { argb: HEADER_BG } },
      left: { style: 'thin', color: { argb: HEADER_BG } },
      bottom: { style: 'thin', color: { argb: HEADER_BG } },
      right: { style: 'thin', color: { argb: HEADER_BG } },
    }
    ws.getColumn(i + 1).width = Math.max(12, c.width ?? 18)
  })
  headerRow.height = 22

  /* 4) صفوف البيانات */
  table.rows.forEach((row, r) => {
    const excelRow = ws.getRow(4 + r)
    table.columns.forEach((c, i) => {
      const cell = excelRow.getCell(i + 1)
      const v = row[c.key]
      cell.value = v === null || v === undefined ? null : v
      cell.numFmt = COLUMN_NUMFMT[c.type] ?? '@'
      cell.font = { size: 10 }
      cell.alignment = { horizontal: c.type === 'text' ? (locale === 'ar' ? 'right' : 'left') : (locale === 'ar' ? 'left' : 'right'), vertical: 'middle' }
      cell.border = {
        top: { style: 'hair', color: { argb: 'FFD7DEE8' } },
        left: { style: 'hair', color: { argb: 'FFD7DEE8' } },
        bottom: { style: 'hair', color: { argb: 'FFD7DEE8' } },
        right: { style: 'hair', color: { argb: 'FFD7DEE8' } },
      }
      if (r % 2 === 1) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: ZEBRA } }
    })
  })

  /* 5) الملخّص */
  if (table.summary.length) {
    const startRow = 5 + table.rows.length
    table.summary.forEach((s, i) => {
      const r = ws.getRow(startRow + i)
      ws.mergeCells(r.number, 1, r.number, Math.max(1, nCols - 1))
      const labelCell = r.getCell(1)
      labelCell.value = s.label
      labelCell.font = { bold: true, size: 10 }
      labelCell.alignment = { horizontal: locale === 'ar' ? 'right' : 'left' }
      const valCell = r.getCell(nCols)
      valCell.value = typeof s.value === 'number' ? s.value : String(s.value)
      valCell.numFmt = typeof s.value === 'number' ? '#,##0.00' : '@'
      valCell.font = { bold: true, size: 10, color: { argb: TITLE_COLOR } }
      valCell.alignment = { horizontal: locale === 'ar' ? 'left' : 'right' }
    })
  }

  ws.autoFilter = { from: { row: 3, column: 1 }, to: { row: 3, column: nCols } }

  const out = await wb.xlsx.writeBuffer()
  return { filename: reportFilename(report, meta, 'xlsx'), buffer: Buffer.from(out) }
}
