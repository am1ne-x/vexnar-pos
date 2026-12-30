/**
 * قراءة ملف Excel (.xlsx) أو CSV المصدَّر من البرنامج القديم
 * وتحويل صفوفه إلى المفاتيح القانونية (name, sale_price, stock, ...).
 * يُستخدم في مسار «القاعدة المشفّرة/غير المدعومة» وفي الاستيراد اليدوي من الإعدادات.
 */
import { readFileSync } from 'fs'
import { extname } from 'path'
import { mapHeaderRow, rowsFromHeaderMap } from '../../common/utils/legacyProductMap'

export interface ParsedSpreadsheet {
  ok: boolean
  rows: Array<Record<string, unknown>>
  headers?: string[]
  error?: string
}

function cellPlain(value: unknown): unknown {
  if (value === null || value === undefined) return ''
  if (value instanceof Date) return value
  if (typeof value !== 'object') return value
  const v = value as Record<string, unknown>
  if ('result' in v) return cellPlain(v.result)
  if ('text' in v) return cellPlain(v.text)
  if (Array.isArray(v.richText)) {
    return (v.richText as Array<{ text?: string }>).map((p) => p?.text ?? '').join('')
  }
  if ('error' in v) return ''
  return String(value)
}

function decodeText(buf: Buffer): string {
  let text = buf.toString('utf8')
  if (text.includes('\uFFFD')) {
    try {
      const decoder = new TextDecoder('windows-1256')
      text = decoder.decode(buf)
    } catch {
      /* أبقِ utf8 */
    }
  }
  return text.replace(/^\uFEFF/, '')
}

/** محلّل CSV بسيط يدعم علامات التنصيص والأسطر الجديدة داخل الخلايا */
export function parseCsvText(text: string, delimiter?: string): string[][] {
  const input = text.replace(/^\uFEFF/, '')
  let delim = delimiter || ','
  if (!delimiter) {
    const firstLine = input.split(/\r?\n/).find((l) => l.trim() !== '') || ''
    const candidates = [',', ';', '\t', '|']
    let best = ','
    let bestCount = 0
    for (const c of candidates) {
      const count = firstLine.split(c).length - 1
      if (count > bestCount) {
        best = c
        bestCount = count
      }
    }
    delim = best
  }

  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let inQuotes = false
  for (let i = 0; i < input.length; i++) {
    const ch = input[i]
    if (inQuotes) {
      if (ch === '"') {
        if (input[i + 1] === '"') {
          field += '"'
          i++
        } else {
          inQuotes = false
        }
      } else {
        field += ch
      }
      continue
    }
    if (ch === '"' && field === '') {
      inQuotes = true
    } else if (ch === delim) {
      row.push(field)
      field = ''
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && input[i + 1] === '\n') i++
      row.push(field)
      field = ''
      if (row.some((c) => c.trim() !== '')) rows.push(row)
      row = []
    } else {
      field += ch
    }
  }
  if (field !== '' || row.length > 0) {
    row.push(field)
    if (row.some((c) => c.trim() !== '')) rows.push(row)
  }
  return rows
}

function rowsFromMatrix(matrix: unknown[][]): ParsedSpreadsheet {
  const scanLimit = Math.min(matrix.length, 20)
  for (let r = 0; r < scanLimit; r++) {
    const headerRow = matrix[r] || []
    const headerMap = mapHeaderRow(headerRow)
    if (!headerMap) continue
    const rows = rowsFromHeaderMap(
      headerMap,
      (rowIndex, colIndex) => {
        const line = matrix[rowIndex] || []
        return line[colIndex]
      },
      matrix.length,
      r + 1
    )
    const headers = headerRow.map((h) => String(cellPlain(h) ?? ''))
    if (rows.length === 0) {
      return { ok: false, rows: [], headers, error: 'الملف يحتوي على رؤوس أعمدة لكن بلا صفوف منتجات' }
    }
    return { ok: true, rows, headers }
  }
  return {
    ok: false,
    rows: [],
    error: 'لم أجد أعمدة المنتجات في الملف (يلزم عمود للاسم وعمود لسعر البيع على الأقل)',
  }
}

export async function parseSpreadsheetFile(filePath: string): Promise<ParsedSpreadsheet> {
  try {
    const ext = extname(filePath).toLowerCase()
    if (ext === '.csv' || ext === '.txt' || ext === '.tsv') {
      const text = decodeText(readFileSync(filePath))
      const matrix = parseCsvText(text, ext === '.tsv' ? '\t' : undefined)
      if (matrix.length === 0) return { ok: false, rows: [], error: 'الملف فارغ' }
      return rowsFromMatrix(matrix)
    }
    if (ext === '.xlsx' || ext === '.xlsm') {
      const mod = (await import('exceljs')) as unknown as {
        default?: { Workbook: new () => ExcelWorkbookLike }
        Workbook?: new () => ExcelWorkbookLike
      }
      const ExcelJS = mod?.default?.Workbook ? mod.default : (mod as { Workbook: new () => ExcelWorkbookLike })
      const wb = new ExcelJS.Workbook()
      await wb.xlsx.readFile(filePath)
      const ws = wb.worksheets[0]
      if (!ws) return { ok: false, rows: [], error: 'ملف Excel بلا أوراق عمل' }
      const rowCount = ws.rowCount
      const colCount = Math.min(Math.max(ws.columnCount, 1), 80)
      const matrix: unknown[][] = []
      for (let r = 1; r <= rowCount; r++) {
        const line = ws.getRow(r)
        const cells: unknown[] = []
        for (let c = 1; c <= colCount; c++) {
          cells.push(cellPlain(line.getCell(c).value))
        }
        matrix.push(cells)
      }
      if (matrix.length === 0) return { ok: false, rows: [], error: 'الملف فارغ' }
      return rowsFromMatrix(matrix)
    }
    return { ok: false, rows: [], error: 'صيغة الملف غير مدعومة (المدعوم: .xlsx أو .csv)' }
  } catch (err) {
    return { ok: false, rows: [], error: err instanceof Error ? err.message : String(err) }
  }
}

interface ExcelCellLike {
  value: unknown
}
interface ExcelRowLike {
  getCell(index: number): ExcelCellLike
}
interface ExcelWorksheetLike {
  rowCount: number
  columnCount: number
  getRow(index: number): ExcelRowLike
}
interface ExcelWorkbookLike {
  worksheets: ExcelWorksheetLike[]
  xlsx: { readFile(path: string): Promise<void> }
}
