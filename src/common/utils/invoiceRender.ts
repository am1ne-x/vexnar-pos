/**
 * محرك رسم الفاتورة الواحد — يستخدمه: المعاينة، الطباعة HTML، والطباعة الخام ESC/POS (عبر تكبير مناسب)
 * كل الأبعاد داخل القالب (pt للخطوط، mm للهوامش) تُحوَّل إلى بكسل بمعامل scale
 */
import { normalizeInvoiceTemplate } from './invoiceTemplate'
import { ean13Svg, invoiceEan13 } from './barcode'
import type { InvoiceHeaderField } from './invoiceFields'
import { getI18nLocale, translate, type Locale } from '../i18n'

export interface PrintInvoiceData {
  storeName: string
  storeAddress?: string
  storePhone?: string
  headerFields?: InvoiceHeaderField[]
  invoiceNumber: string
  createdAt: string // ISO
  customerName?: string
  items: Array<{
    name: string
    quantity: number
    unitName?: string
    unitPrice: number
    discountAmount?: number
    total: number
  }>
  totalAmount: number
  discountAmount: number
  finalAmount: number
  paidAmount: number
  remainingAmount: number
  /** الباقي للزبون (المدفوع أكبر من الصافي) */
  changeAmount?: number
  notes?: string
  width?: '58mm' | '80mm'
  /** ضريبة للعرض فقط (لا تدخل في حساب الصافي) */
  tax?: { enabled: boolean; rate: number; label: string }
  /** قالب الفاتورة (كائن أو نص JSON) — يُطبَّع تلقائياً؛ الغائب يأخذ الافتراضي */
  template?: unknown
  /** لغة الفاتورة — عربي (RTL) أو فرنسي (LTR) */
  locale?: Locale
}

export interface InvoiceRenderOptions {
  /** معامل تكبير لكل الأبعاد (الطباعة الخام تستخدم دقة الطابعة الحرارية) */
  scale?: number
  /** عرض جسم المستند بالبكسل؛ يُحسب من عرض الورق إن غاب */
  bodyWidthPx?: number
  /** لغة الفاتورة — تُستخدم إن لم تكن محددة داخل البيانات */
  locale?: Locale
}

const PX_PER_MM = 96 / 25.4

/** اسم الشركة الذي يظهر أعلى يسار كل فاتورة بخط أسود — ثابت لا يُخصَّص من الإعدادات */
export const INVOICE_BRAND_NAME = 'Vexnar'

export function paperWidthMm(width?: string): number {
  return width === '58mm' ? 58 : 80
}

export function paperWidthCssPx(width?: string): number {
  return paperWidthMm(width) * PX_PER_MM
}

function round(v: number): number {
  return Math.round(v * 100) / 100
}

function escapeHtml(s: string): string {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    .replace(/`/g, '&#96;')
}

function formatDate(iso: string, format: string, locale: Locale = 'ar'): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  const pad = (n: number): string => String(n).padStart(2, '0')
  const date = locale === 'fr'
    ? `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`
    : `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())}`
  if (format === 'date') return date
  const hour24 = d.getHours()
  const time = locale === 'fr'
    ? `${pad(hour24)}:${pad(d.getMinutes())}`
    : `${pad(hour24 % 12 || 12)}:${pad(d.getMinutes())} ${hour24 < 12 ? 'ص' : 'م'}`
  return format === 'time' ? time : `${date} ${time}`
}

export function renderInvoiceHtml(data: PrintInvoiceData, opts: InvoiceRenderOptions = {}): string {
  const locale = data.locale ?? opts.locale ?? getI18nLocale()
  const isRtl = locale === 'ar'
  const startAlign = isRtl ? 'right' : 'left'
  const endAlign = isRtl ? 'left' : 'right'
  const t = normalizeInvoiceTemplate(data.template, locale)
  const S = opts.scale ?? 1
  const px = (v: number) => `${round(v * S)}px`
  const pt = (v: number) => `${round(v * (4 / 3) * S)}px`
  const mm = (v: number) => `${round(v * PX_PER_MM * S)}px`
  const bodyWidth = round(opts.bodyWidthPx ?? paperWidthCssPx(data.width) * S)
  const paperMm = paperWidthMm(data.width)
  const color = t.paper.textColor
  const font = t.paper.fontFamily

  const cur = t.totals.currency
  const dec = t.totals.decimals
  const money = (n: number): string => {
    const s = (Number(n) || 0).toFixed(dec)
    if (!cur) return s
    return t.totals.currencyPosition === 'before' ? `${cur} ${s}` : `${s} ${cur}`
  }
  const st = (size: number, bold: boolean, align: string) =>
    `font-size:${pt(size)};font-weight:${bold ? 700 : 400};text-align:${align}`

  const sepStyle = t.separators.style
  const sepBorder = `${px(t.separators.thicknessPx)} ${sepStyle} ${color}`
  const sepHtml = sepStyle === 'none' ? '' : `<div class="sep"></div>`
  const sepSpacing = pt(t.separators.spacingPt)

  const rowHtml = (label: string, valueHtml: string, valueCls = 'val', valueStyle = '', rowCls = '') =>
    `<div class="row${rowCls ? ` ${rowCls}` : ''}">${label ? `<span class="lbl">${escapeHtml(label)}</span>` : ''}<span class="${valueCls}"${valueStyle ? ` style="${valueStyle}"` : ''}>${valueHtml}</span></div>`

  // ---- الرأس: العلامة (Vexnar)، الشعار، اسم المتجر، العنوان، الهاتف، الحقول الإضافية
  const h = t.header
  const headerParts: string[] = []
  // اسم الشركة في أعلى يسار الورقة — ليس العنوان الرئيسي؛ العنوان الرئيسي اسم متجر الزبون
  headerParts.push(
    `<div class="brandline" style="font-size:${pt(8)};line-height:1.1;color:#000000;text-align:left;font-weight:600;letter-spacing:.4px;margin-bottom:${px(2)}">${escapeHtml(INVOICE_BRAND_NAME)}</div>`
  )
  if (t.logo.show && t.logo.dataUrl) {
    headerParts.push(
      `<div class="logo" style="text-align:${t.logo.align}"><img src="${escapeHtml(t.logo.dataUrl)}" style="width:${t.logo.widthPct}%" /></div>`
    )
  }
  const storeHeading = h.name || data.storeName
  if (h.showName && storeHeading) {
    headerParts.push(
      `<div class="brand" style="${st(h.nameFontPt, h.nameBold, h.nameAlign)}">${escapeHtml(storeHeading)}</div>`
    )
  }
  if (h.title) {
    headerParts.push(`<div class="title" style="${st(h.titleFontPt, h.titleBold, h.titleAlign)}">${escapeHtml(h.title)}</div>`)
  }
  const infoLine = (text: string) =>
    `<div class="info" style="${st(h.infoFontPt, false, h.infoAlign)}">${escapeHtml(text)}</div>`
  if (h.showAddress && data.storeAddress) {
    headerParts.push(infoLine(`${h.addressPrefix ? `${h.addressPrefix} ` : ''}${data.storeAddress}`))
  }
  if (h.showPhone && data.storePhone) {
    headerParts.push(infoLine(`${h.phonePrefix ? `${h.phonePrefix} ` : ''}${data.storePhone}`))
  }
  if (h.showCustomFields) {
    for (const f of data.headerFields || []) headerParts.push(infoLine(`${f.label}: ${f.value}`))
  }
  const headerHtml = headerParts.length ? `${headerParts.join('')}${sepHtml}` : ''

  // ---- بيانات الفاتورة
  const d = t.details
  const detailRows: string[] = []
  if (d.showInvoiceNumber) {
    detailRows.push(
      rowHtml(d.invoiceNumberLabel, escapeHtml(data.invoiceNumber || '-'), 'val', `font-weight:${d.invoiceNumberBold ? 700 : 400}`)
    )
  }
  if (d.showDate) detailRows.push(rowHtml(d.dateLabel, escapeHtml(formatDate(data.createdAt, d.dateFormat, locale))))
  if (d.showCustomer && data.customerName) {
    detailRows.push(rowHtml(d.customerLabel, escapeHtml(data.customerName), 'txt'))
  }
  const detailsHtml = detailRows.length
    ? `<div class="details" style="font-size:${pt(d.fontPt)}">${detailRows.join('')}</div>${sepHtml}`
    : ''

  // ---- جدول الأصناف
  const it = t.items
  const colCount = 1 + [it.showQuantity, it.showUnitPrice, it.showLineTotal].filter(Boolean).length
  const th = (label: string, cls: string) => `<th class="${cls}">${escapeHtml(label)}</th>`
  const theadHtml = it.showHeader
    ? `<thead><tr>${th(it.productLabel, 'nm')}${it.showQuantity ? th(it.quantityLabel, 'qty') : ''}${
        it.showUnitPrice ? th(it.priceLabel, 'pr') : ''
      }${it.showLineTotal ? th(it.totalLabel, 'tt') : ''}</tr></thead>`
    : ''
  const itemRows = (data.items || [])
    .map((item, i) => {
      const qty = Number(item.quantity) || 0
      const unit = it.showUnit && item.unitName ? ` ${escapeHtml(translate(locale, item.unitName))}` : ''
      const cells = [`<td class="nm">${it.showIndex ? `${i + 1}. ` : ''}${escapeHtml(String(item.name ?? ''))}</td>`]
      if (it.showQuantity) cells.push(`<td class="qty">${qty}${unit}</td>`)
      if (it.showUnitPrice) cells.push(`<td class="pr">${escapeHtml(money(item.unitPrice))}</td>`)
      if (it.showLineTotal) cells.push(`<td class="tt">${escapeHtml(money(item.total))}</td>`)
      const discount =
        it.showDiscountLines && item.discountAmount && item.discountAmount > 0
          ? `<tr><td colspan="${colCount}" class="disc">${escapeHtml(it.discountLabel)} -${escapeHtml(money(item.discountAmount))}</td></tr>`
          : ''
      return `<tr>${cells.join('')}</tr>${discount}`
    })
    .join('')
  const itemsHtml = `<div class="items" style="font-size:${pt(it.fontPt)}"><table>${theadHtml}<tbody>${itemRows}</tbody></table></div>${sepHtml}`

  // ---- الإجماليات
  const tt = t.totals
  const totalRows: string[] = []
  if (tt.showSubtotal) totalRows.push(rowHtml(tt.subtotalLabel, escapeHtml(money(data.totalAmount))))
  if (tt.showDiscount && data.discountAmount > 0) {
    totalRows.push(rowHtml(tt.discountLabel, escapeHtml(`-${money(data.discountAmount)}`)))
  }
  if (tt.showFinal) {
    totalRows.push(
      rowHtml(
        tt.finalLabel,
        escapeHtml(money(data.finalAmount)),
        'val',
        `font-size:${pt(tt.finalFontPt)};font-weight:${tt.finalBold ? 700 : 400}`,
        'grand'
      )
    )
  }
  // الضريبة: سطر عرض فقط — تُحتسب كجزء من الصافي (السعر شامل الضريبة)
  if (data.tax?.enabled && Number(data.tax.rate) > 0) {
    const rate = Number(data.tax.rate)
    const taxAmount = round((Number(data.finalAmount) || 0) * rate / (100 + rate))
    const label = `${data.tax.label || 'TVA'} (${rate}%)`
    totalRows.push(rowHtml(label, escapeHtml(money(taxAmount))))
  }
  if (tt.showPaid) totalRows.push(rowHtml(tt.paidLabel, escapeHtml(money(data.paidAmount))))
  const change = data.changeAmount ?? Math.max(0, (data.paidAmount || 0) - (data.finalAmount || 0))
  if (tt.showChange && change > 0) totalRows.push(rowHtml(tt.changeLabel, escapeHtml(money(change))))
  const remaining = Math.max(0, data.remainingAmount || 0)
  if (tt.showRemaining && (!tt.hideRemainingWhenZero || remaining > 0)) {
    totalRows.push(rowHtml(tt.remainingLabel, escapeHtml(money(remaining))))
  }
  const totalsHtml = totalRows.length
    ? `<div class="totals" style="font-size:${pt(tt.fontPt)}">${totalRows.join('')}</div>${sepHtml}`
    : ''

  // ---- ملاحظات وتذييل وتغذية أخيرة
  const notesHtml =
    t.notes.show && data.notes
      ? `<div class="notes" style="font-size:${pt(d.fontPt)}">${escapeHtml(t.notes.label ? `${t.notes.label} ` : '')}${escapeHtml(data.notes)}</div>${sepHtml}`
      : ''
  const f = t.footer
  const barcodeValue = invoiceEan13(data.invoiceNumber)
  const footerParts: string[] = []
  if (f.show && f.text) {
    footerParts.push(`<div class="foot" style="${st(f.fontPt, f.bold, f.align)}">${escapeHtml(f.text)}</div>`)
  }
  footerParts.push(
    `<div class="bc" style="margin-top:${sepSpacing}"><div class="ean13" style="width:${f.barcodeWidthPct}%;height:${mm(f.barcodeHeightMm)}">${ean13Svg(barcodeValue)}</div><div class="ean13-num" style="font-size:${pt(f.barcodeValueFontPt)}">${barcodeValue}</div></div>`
  )
  const footerHtml = footerParts.join('')
  const feedHtml =
    t.paper.feedLines > 0
      ? `<div style="height:${pt(t.paper.baseFontPt * t.paper.lineHeight * t.paper.feedLines)}"></div>`
      : ''

  const grandBorder = sepStyle === 'none' ? '' : `border-top:${sepBorder};padding-top:${sepSpacing};margin-top:${sepSpacing};`
  // المسافة بين أعمدة الكمية والسعر والإجمالي: تُضاف إلى عرض كل عمود رقمي (الافتراضي 11mm بلا زيادة)
  const numColWidth = (it.columnGapPt > 0 ? `calc(${mm(11)} + ${pt(it.columnGapPt)})` : mm(11))
  const numCell = `th.qty, th.pr, th.tt, td.qty, td.pr, td.tt { width:${numColWidth}; text-align:left; white-space:nowrap; }`

  return `<!DOCTYPE html>
<html dir="${isRtl ? 'rtl' : 'ltr'}" lang="${isRtl ? 'ar' : 'fr'}"><head><meta charset="utf-8" />
<style>
  @page { margin:0; size:${paperMm}mm auto; }
  * { margin:0; padding:0; box-sizing:border-box; }
  html, body { background:#fff; max-width:100%; overflow-x:hidden; }
  body { width:${bodyWidth}px; max-width:100%; padding:${mm(t.paper.marginTopMm)} ${mm(t.paper.marginRightMm)} ${mm(t.paper.marginBottomMm)} ${mm(t.paper.marginLeftMm)}; font-family:'${font}', Tahoma, Arial, sans-serif; font-size:${pt(t.paper.baseFontPt)}; line-height:${t.paper.lineHeight}; color:${color}; direction:${isRtl ? 'rtl' : 'ltr'}; }
  img { max-width:100%; display:inline-block; }
  .logo { margin-bottom:${sepSpacing}; }
  .brand, .title, .info { line-height:1.2; word-wrap:break-word; }
  .sep { border-top:${sepBorder}; margin:${sepSpacing} 0; }
  .row { display:flex; justify-content:space-between; align-items:baseline; gap:${px(6)}; padding:${pt(0.5)} 0; min-width:0; }
  .row .lbl { flex:1 1 auto; min-width:0; overflow-wrap:anywhere; }
  .val { flex:0 1 auto; max-width:100%; direction:ltr; unicode-bidi:isolate; white-space:nowrap; }
  .txt { flex:0 1 auto; min-width:0; text-align:${endAlign}; word-wrap:break-word; }
  .grand { ${grandBorder} }
  table { width:100%; max-width:100%; border-collapse:collapse; table-layout:fixed; }
  th, td { min-width:0; overflow-wrap:anywhere; }
  th { font-weight:${it.headerBold ? 700 : 400}; border-bottom:${px(1)} solid ${color}; padding:${pt(1)} 2px; text-align:${startAlign}; }
  td { padding:${pt(it.rowSpacingPt)} 2px; vertical-align:top; word-wrap:break-word; }
  ${numCell}
  td.disc { font-size:${pt(it.fontPt * 0.9)}; text-align:${endAlign}; padding-bottom:${pt(1)}; }
  .foot { margin-top:${sepSpacing}; }
  .bc { text-align:center; page-break-inside:avoid; break-inside:avoid; }
  .ean13 { margin:0 auto; }
  .ean13 svg { width:100%; height:100%; display:block; }
  .ean13-num { direction:ltr; text-align:center; font-family:'Courier New', Consolas, monospace; letter-spacing:1px; color:#000000; margin-top:${pt(0.5)}; }
</style></head>
<body>
  ${headerHtml}
  ${detailsHtml}
  ${itemsHtml}
  ${totalsHtml}
  ${notesHtml}
  ${footerHtml}
  ${feedHtml}
</body></html>`
}
