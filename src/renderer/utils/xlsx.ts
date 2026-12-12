/**
 * كاتب ملفات Excel (xlsx) خفيف يعمل داخل الواجهة بدون أي مكتبة خارجية.
 *
 * السبب: كان تصدير المخزون يُنتج ملف CSV، وعند فتحه في Excel على Windows بلغة
 * فرنسية/عربية يُقرأ بترميز خاطئ وبفاصل أعمدة خاطئ، فتظهر الحروف العربية
 * "رموزاً غريبة" وتُحشر كل البيانات في عمود واحد. ملف xlsx حقيقي يحمل النص
 * بترميز UTF-8 داخل بنية XML، فيظهر عربياً طبيعياً في كل نسخ Excel.
 *
 * المواصفات: ECMA-376 — نستخدم inlineStr للنصوص (بدون sharedStrings)،
 * وأرقاماً حقيقية بمنسّقات مالية/عددية، وورقة RTL عند الحاجة.
 */

export type XlsxColType = 'text' | 'money' | 'int'

export interface XlsxColumn {
  header: string
  type?: XlsxColType
  width?: number
}

export interface XlsxSummaryRow {
  label: string
  value: string | number
  /** نوع قيمة الملخّص: عدد صحيح أو مبلغ (افتراضياً مبلغ) */
  type?: 'int' | 'money' | 'text'
}

export interface XlsxOptions {
  /** اسم ورقة العمل (حد أقصى 31 حرفاً) */
  sheetName?: string
  /** عنوان كبير في أعلى الورقة */
  title?: string
  /** أسطر معلومات تحت العنوان (تاريخ التصدير، عدد الأصناف...) */
  meta?: string[]
  columns: XlsxColumn[]
  rows: Array<Array<string | number | null | undefined>>
  summary?: XlsxSummaryRow[]
  /** اتجاه الورقة — افتراضياً يمين←يسار (عربي) */
  rtl?: boolean
}

/* ─────────────────────────── أدوات نصية ─────────────────────────── */

/** محارف تحكم/اتجاه غير مرئية تُربك العرض داخل Excel */
const INVISIBLE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u200B\u200E\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]/g

/** تنظيف النص من المحارف الخفية وتوحيد الشرطات الطباعية */
export function cleanXlsxText(value: unknown): string {
  return String(value ?? '')
    .replace(INVISIBLE, '')
    .replace(/[\u2010-\u2015\u2212]/g, '-')
    .replace(/\r\n?/g, '\n')
    .trim()
}

const xmlEscape = (value: unknown): string =>
  cleanXlsxText(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')

/** عنوان ورقة صالح: يحذف المحارف الممنوعة ويقصّ إلى 31 حرفاً */
function safeSheetName(name: string | undefined, fallback: string): string {
  const cleaned = cleanXlsxText(name).replace(/[[\]:*?/\\]/g, ' ').trim()
  return (cleaned || fallback).slice(0, 31)
}

function colLetter(index: number): string {
  let n = Math.max(1, index)
  let out = ''
  while (n > 0) {
    const r = (n - 1) % 26
    out = String.fromCharCode(65 + r) + out
    n = Math.floor((n - 1) / 26)
  }
  return out
}

const pad2 = (n: number): string => String(n).padStart(2, '0')

/* ─────────────────────────── ZIP (store) ─────────────────────────── */

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c >>> 0
  }
  return table
})()

function crc32(data: Uint8Array): number {
  let crc = 0xffffffff
  for (let i = 0; i < data.length; i++) crc = CRC_TABLE[(crc ^ data[i]) & 0xff] ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

interface ZipEntry {
  name: string
  data: Uint8Array
}

const encoder = new TextEncoder()

/** يبني أرشيف ZIP بدون ضغط (store) — كافٍ لملفات xlsx الصغيرة وسريع */
function zipStore(entries: ZipEntry[]): Uint8Array {
  const now = new Date()
  const dosTime = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1)
  const dosDate = ((Math.max(1980, now.getFullYear()) - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate()

  const parts: Uint8Array[] = []
  const central: Uint8Array[] = []
  let offset = 0

  for (const entry of entries) {
    const name = encoder.encode(entry.name)
    const crc = crc32(entry.data)
    const size = entry.data.length

    const local = new Uint8Array(30 + name.length)
    const lv = new DataView(local.buffer)
    lv.setUint32(0, 0x04034b50, true) // توقيع الملف المحلي
    lv.setUint16(4, 20, true) // الإصدار المطلوب
    lv.setUint16(6, 0x0800, true) // أسماء بترميز UTF-8
    lv.setUint16(8, 0, true) // بلا ضغط
    lv.setUint16(10, dosTime, true)
    lv.setUint16(12, dosDate, true)
    lv.setUint32(14, crc, true)
    lv.setUint32(18, size, true)
    lv.setUint32(22, size, true)
    lv.setUint16(26, name.length, true)
    lv.setUint16(28, 0, true)
    local.set(name, 30)

    parts.push(local, entry.data)

    const cen = new Uint8Array(46 + name.length)
    const cv = new DataView(cen.buffer)
    cv.setUint32(0, 0x02014b50, true) // توقيع الفهرس المركزي
    cv.setUint16(4, 20, true) // الإصدار الذي أنشأه
    cv.setUint16(6, 20, true) // الإصدار المطلوب
    cv.setUint16(8, 0x0800, true)
    cv.setUint16(10, 0, true)
    cv.setUint16(12, dosTime, true)
    cv.setUint16(14, dosDate, true)
    cv.setUint32(16, crc, true)
    cv.setUint32(20, size, true)
    cv.setUint32(24, size, true)
    cv.setUint16(28, name.length, true)
    cv.setUint16(30, 0, true) // طول الحقل الإضافي
    cv.setUint16(32, 0, true) // طول التعليق
    cv.setUint16(34, 0, true) // رقم القرص
    cv.setUint16(36, 0, true) // سمات داخلية
    cv.setUint32(38, 0, true) // سمات خارجية
    cv.setUint32(42, offset, true)
    cen.set(name, 46)
    central.push(cen)

    offset += local.length + size
  }

  const centralSize = central.reduce((sum, part) => sum + part.length, 0)
  const eocd = new Uint8Array(22)
  const ev = new DataView(eocd.buffer)
  ev.setUint32(0, 0x06054b50, true)
  ev.setUint16(8, entries.length, true)
  ev.setUint16(10, entries.length, true)
  ev.setUint32(12, centralSize, true)
  ev.setUint32(16, offset, true)

  const out = new Uint8Array(offset + centralSize + eocd.length)
  let pos = 0
  for (const part of [...parts, ...central, eocd]) {
    out.set(part, pos)
    pos += part.length
  }
  return out
}

/* ─────────────────────────── أجزاء xlsx ─────────────────────────── */

/*
 * فهارس الأنماط (cellXfs) — يجب أن تطابق ترتيبها في styles.xml:
 * 0 افتراضي · 1 عنوان · 2 معلومات · 3 رأس عمود
 * 4 نص · 5 عدد صحيح · 6 مبلغ
 * 7 نص (تظليل) · 8 عدد صحيح (تظليل) · 9 مبلغ (تظليل)
 * 10 تسمية ملخّص · 11 مبلغ ملخّص · 12 نص ملخّص · 13 عدد صحيح ملخّص
 */
const STYLE_TITLE = 1
const STYLE_META = 2
const STYLE_HEADER = 3
const STYLE_TEXT = 4
const STYLE_INT = 5
const STYLE_MONEY = 6
const STYLE_TEXT_ZEBRA = 7
const STYLE_INT_ZEBRA = 8
const STYLE_MONEY_ZEBRA = 9
const STYLE_SUM_LABEL = 10
const STYLE_SUM_MONEY = 11
const STYLE_SUM_TEXT = 12
const STYLE_SUM_INT = 13

function stylesXml(): string {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<fonts count="6">
<font><sz val="11"/><color theme="1"/><name val="Calibri"/><family val="2"/></font>
<font><b/><sz val="15"/><color rgb="FF1E3A5F"/><name val="Calibri"/></font>
<font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>
<font><sz val="9"/><color rgb="FF475569"/><name val="Calibri"/></font>
<font><b/><sz val="10"/><name val="Calibri"/></font>
<font><b/><sz val="10"/><color rgb="FF1E3A5F"/><name val="Calibri"/></font>
</fonts>
<fills count="4">
<fill><patternFill patternType="none"/></fill>
<fill><patternFill patternType="gray125"/></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FF1E3A5F"/><bgColor indexed="64"/></patternFill></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFF6F9FD"/><bgColor indexed="64"/></patternFill></fill>
</fills>
<borders count="2">
<border><left/><right/><top/><bottom/><diagonal/></border>
<border><left style="thin"><color rgb="FFD7DEE8"/></left><right style="thin"><color rgb="FFD7DEE8"/></right><top style="thin"><color rgb="FFD7DEE8"/></top><bottom style="thin"><color rgb="FFD7DEE8"/></bottom><diagonal/></border>
</borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="14">
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
<xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment horizontal="right" vertical="center" wrapText="1"/></xf>
<xf numFmtId="0" fontId="2" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
<xf numFmtId="49" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
<xf numFmtId="3" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>
<xf numFmtId="4" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>
<xf numFmtId="49" fontId="0" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
<xf numFmtId="3" fontId="0" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>
<xf numFmtId="4" fontId="0" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>
<xf numFmtId="0" fontId="4" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
<xf numFmtId="4" fontId="5" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>
<xf numFmtId="49" fontId="4" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>
<xf numFmtId="3" fontId="5" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>
</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`
}

const cellStyle = (type: XlsxColType | undefined, zebra: boolean): number => {
  if (type === 'int') return zebra ? STYLE_INT_ZEBRA : STYLE_INT
  if (type === 'money') return zebra ? STYLE_MONEY_ZEBRA : STYLE_MONEY
  return zebra ? STYLE_TEXT_ZEBRA : STYLE_TEXT
}

const isNumericType = (type: XlsxColType | undefined): boolean => type === 'int' || type === 'money'

function inlineCell(ref: string, style: number, value: string): string {
  const text = xmlEscape(value)
  if (!text) return `<c r="${ref}" s="${style}"/>`
  return `<c r="${ref}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${text}</t></is></c>`
}

function numberCell(ref: string, style: number, value: number): string {
  return `<c r="${ref}" s="${style}"><v>${value}</v></c>`
}

function sheetXml(options: XlsxOptions, rtl: boolean): string {
  const columns = options.columns.length ? options.columns : [{ header: '' }]
  const nCols = columns.length
  const lastCol = colLetter(nCols)
  const merges: string[] = []
  const rowsXml: string[] = []

  const title = cleanXlsxText(options.title)
  const meta = (options.meta || []).map(cleanXlsxText).filter(Boolean)

  let row = 1
  if (title) {
    rowsXml.push(
      `<row r="${row}" ht="26" customHeight="1">${inlineCell(`A${row}`, STYLE_TITLE, title)}</row>`
    )
    if (nCols > 1) merges.push(`A${row}:${lastCol}${row}`)
    row++
  }

  for (const line of meta) {
    rowsXml.push(`<row r="${row}" ht="15" customHeight="1">${inlineCell(`A${row}`, STYLE_META, line)}</row>`)
    if (nCols > 1) merges.push(`A${row}:${lastCol}${row}`)
    row++
  }

  const headerRow = row
  const headers = columns
    .map((c, i) => inlineCell(`${colLetter(i + 1)}${headerRow}`, STYLE_HEADER, c.header))
    .join('')
  rowsXml.push(`<row r="${headerRow}" ht="24" customHeight="1">${headers}</row>`)
  row++

  const firstDataRow = row
  options.rows.forEach((values, r) => {
    const zebra = r % 2 === 1
    const cells = columns
      .map((c, i) => {
        const ref = `${colLetter(i + 1)}${row}`
        const style = cellStyle(c.type, zebra)
        const value = values[i]
        if (isNumericType(c.type)) {
          const n = Number(value)
          if (value === null || value === undefined || value === '' || !Number.isFinite(n)) {
            return `<c r="${ref}" s="${style}"/>`
          }
          return numberCell(ref, style, n)
        }
        return inlineCell(ref, style, value === null || value === undefined ? '' : String(value))
      })
      .join('')
    rowsXml.push(`<row r="${row}">${cells}</row>`)
    row++
  })

  if (options.summary?.length) {
    row++ // سطر فارغ يفصل الملخّص
    for (const item of options.summary) {
      const labelRef = `A${row}`
      const valueRef = `${colLetter(nCols > 1 ? nCols : 2)}${row}`
      const labelCellText = inlineCell(labelRef, STYLE_SUM_LABEL, item.label)
      const isNumber = typeof item.value === 'number' && Number.isFinite(item.value)
      const summaryType = item.type ?? (isNumber ? 'money' : 'text')
      const valueCell = isNumber && summaryType === 'int'
        ? numberCell(valueRef, STYLE_SUM_INT, item.value as number)
        : isNumber && summaryType === 'money'
          ? numberCell(valueRef, STYLE_SUM_MONEY, item.value as number)
          : inlineCell(valueRef, STYLE_SUM_TEXT, String(item.value ?? ''))
      const cells = `${labelCellText}${valueCell}`
      rowsXml.push(`<row r="${row}">${cells}</row>`)
      if (nCols > 2) merges.push(`A${row}:${colLetter(nCols - 1)}${row}`)
      row++
    }
  }

  const lastRow = Math.max(1, row - 1)
  const dimensionLastCol = nCols === 1 && options.summary?.length ? 'B' : lastCol
  const colsXml = columns
    .map((c, i) => {
      const fallback = c.type === 'money' ? 16 : c.type === 'int' ? 13 : 24
      const width = Math.max(8, c.width ?? fallback)
      const n = i + 1
      return `<col min="${n}" max="${n}" width="${width}" customWidth="1"/>`
    })
    .join('')

  const pane = headerRow > 1
    ? `<pane ySplit="${headerRow}" topLeftCell="A${firstDataRow}" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A${firstDataRow}" sqref="A${firstDataRow}"/>`
    : ''

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>
<dimension ref="A1:${dimensionLastCol}${lastRow}"/>
<sheetViews><sheetView${rtl ? ' rightToLeft="1"' : ''} workbookViewId="0">${pane}</sheetView></sheetViews>
<sheetFormatPr defaultRowHeight="15"/>
<cols>${colsXml}</cols>
<sheetData>${rowsXml.join('')}</sheetData>
${merges.length ? `<mergeCells count="${merges.length}">${merges.map((m) => `<mergeCell ref="${m}"/>`).join('')}</mergeCells>` : ''}
<pageMargins left="0.5" right="0.5" top="0.6" bottom="0.6" header="0.3" footer="0.3"/>
<pageSetup paperSize="9" orientation="${nCols > 5 ? 'landscape' : 'portrait'}" fitToWidth="1" fitToHeight="0"/>
</worksheet>`
}

function workbookXml(sheetName: string): string {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<sheets><sheet name="${xmlEscape(sheetName)}" sheetId="1" r:id="rId1"/></sheets>
</workbook>`
}

/** يبني ملف xlsx كاملاً (بايتات) من جدول بسيط */
export function buildXlsx(options: XlsxOptions): Uint8Array {
  const rtl = options.rtl !== false
  const sheetName = safeSheetName(options.sheetName, rtl ? 'تقرير' : 'Rapport')

  const parts: ZipEntry[] = [
    {
      name: '[Content_Types].xml',
      data: encoder.encode(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
</Types>`),
    },
    {
      name: '_rels/.rels',
      data: encoder.encode(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`),
    },
    { name: 'xl/workbook.xml', data: encoder.encode(workbookXml(sheetName)) },
    {
      name: 'xl/_rels/workbook.xml.rels',
      data: encoder.encode(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`),
    },
    { name: 'xl/styles.xml', data: encoder.encode(stylesXml()) },
    { name: 'xl/worksheets/sheet1.xml', data: encoder.encode(sheetXml(options, rtl)) },
  ]

  return zipStore(parts)
}

export const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

/** يبني الملف ويعيده كـ Blob جاهز للتنزيل */
export function xlsxBlob(options: XlsxOptions): Blob {
  return new Blob([buildXlsx(options)], { type: XLSX_MIME })
}

/** ينزّل جدولاً كملف Excel حقيقي (يعمل في Electron والويب) */
export function downloadXlsx(options: XlsxOptions, filename: string): void {
  const url = URL.createObjectURL(xlsxBlob(options))
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 5000)
}

/** تاريخ ملف آمن: YYYY-MM-DD */
export function fileDateStamp(date = new Date()): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`
}
