/**
 * بناء جداول التقارير — Shared report table builder
 * Common بين Main/Renderer/Server: يوحّد تعريف الأعمدة والصفوف لكل تقرير
 * يُستخدم في: تصدير Excel (server/exceljs) وتصدير PDF (Chromium printToPDF)
 */

import { getI18nLocale, translate, type Locale } from '../i18n'

export type ColType = 'text' | 'money' | 'int' | 'date'

export interface ReportColumn {
  header: string
  key: string
  type: ColType
  width?: number
}

export interface ReportRow {
  [key: string]: string | number | null
}

export interface ReportTable {
  report: string
  title: string
  columns: ReportColumn[]
  rows: ReportRow[]
  /** صفوف ملخّص تُعرض بعد الجدول */
  summary: { label: string; value: string | number }[]
}

const num = (v: unknown): number => {
  const n = Number(v ?? 0)
  return Number.isFinite(n) ? n : 0
}

const money = (v: unknown): number => Math.round(num(v) * 100) / 100

/**
 * محارف تحكم/اتجاه غير مرئية تُربك العرض داخل Excel و PDF.
 * ملاحظة: لا نحذف ZWNJ/ZWJ (U+200C/U+200D) لأنهما قد يكونان جزءاً من اسم منتج.
 */
const INVISIBLE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u200B\u200E\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]/g

/**
 * ينظّف نصَّ التقرير قبل كتابته في Excel/PDF:
 * يحذف الرموز الخفية ويحوّل الشرطات الطباعية (— –) إلى شرطة عادية
 * حتى لا تظهر «رموز غريبة» في الملف.
 */
export function cleanReportText(value: unknown): string {
  return String(value ?? '')
    .replace(INVISIBLE, '')
    .replace(/[\u2010-\u2015\u2212]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
}

const MONEY = '#,##0.00'
const INT = '#,##0'

/** أسماء التقارير بالعربية (تُستخدم كعنوان في الملف وفي ورقة Excel) */
export const REPORT_TITLES: Record<string, string> = {
  sales: 'تقرير المبيعات',
  purchases: 'تقرير المشتريات',
  inventory: 'تقرير المخزون',
  profit: 'تقرير الأرباح',
  expenses: 'تقرير المصاريف',
  debts: 'تقرير الديون',
  returns: 'تقرير المرتجعات',
  expiryAlert: 'تنبيه انتهاء الصلاحية',
  overview: 'نظرة عامة على الأداء',
}

/** أعمدة كل تقرير — القيم تُكتب كأرقام حقيقية (وليست نصوصاً) لتفادي رموز غريبة وخلط الأرقام في Excel */
const COLUMNS: Record<string, ReportColumn[]> = {
  sales: [
    { header: 'المنتج', key: 'product_name', type: 'text', width: 32 },
    { header: 'الكمية المباعة', key: 'totalQty', type: 'int', width: 16 },
    { header: 'رقم المبيعات', key: 'invoiceCount', type: 'int', width: 14 },
    { header: 'الإيرادات (دج)', key: 'totalRevenue', type: 'money', width: 20 },
    { header: 'الربح (دج)', key: 'totalProfit', type: 'money', width: 20 },
  ],
  purchases: [
    { header: 'المورد', key: 'supplier_name', type: 'text', width: 30 },
    { header: 'عدد الفواتير', key: 'invoiceCount', type: 'int', width: 14 },
    { header: 'الإجمالي (دج)', key: 'totalAmount', type: 'money', width: 20 },
    { header: 'المدفوع (دج)', key: 'paidAmount', type: 'money', width: 20 },
    { header: 'المتبقي (دج)', key: 'remainingAmount', type: 'money', width: 20 },
  ],
  inventory: [
    { header: 'المنتج', key: 'product_name', type: 'text', width: 34 },
    { header: 'الكمية المتبقية', key: 'remainingQty', type: 'int', width: 18 },
    { header: 'قيمة المخزون (دج)', key: 'totalValue', type: 'money', width: 22 },
  ],
  profit: [
    { header: 'البند', key: 'label', type: 'text', width: 34 },
    { header: 'القيمة', key: 'value', type: 'money', width: 22 },
  ],
  expenses: [
    { header: 'الصنف', key: 'category_name', type: 'text', width: 30 },
    { header: 'عدد المصاريف', key: 'count', type: 'int', width: 14 },
    { header: 'المبلغ (دج)', key: 'amount', type: 'money', width: 20 },
  ],
  debts: [
    { header: 'الطرف', key: 'name', type: 'text', width: 30 },
    { header: 'النوع', key: 'kind', type: 'text', width: 14 },
    { header: 'المبلغ (دج)', key: 'debt', type: 'money', width: 20 },
  ],
  returns: [
    { header: 'نوع المرتجع', key: 'type', type: 'text', width: 20 },
    { header: 'المرتجع من طرف', key: 'party', type: 'text', width: 26 },
    { header: 'المبلغ (دج)', key: 'amount', type: 'money', width: 20 },
  ],
  expiryAlert: [
    { header: 'المنتج', key: 'product_name', type: 'text', width: 30 },
    { header: 'تاريخ الانتهاء', key: 'expiry_date', type: 'date', width: 18 },
    { header: 'الكمية المتبقية', key: 'totalRemaining', type: 'int', width: 16 },
    { header: 'سعر الشراء (دج)', key: 'purchase_price', type: 'money', width: 18 },
  ],
}

function isoDate(v: unknown): string {
  if (!v) return ''
  const d = new Date(String(v))
  if (Number.isNaN(d.getTime())) return String(v)
  const p = (x: number) => String(x).padStart(2, '0')
  return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()}`
}

/**
 * يبني جدولاً موحّداً من بيانات أي تقرير.
 * الأرقام تبقى numbers — لا نستخدم formatDZD هنا لأن Excel/pdfkit يقرآن الأرقام ويعرضانها بأنفسهما.
 */
export function buildReportTable(report: string, data: any, locale: Locale = getI18nLocale(), currency?: string): ReportTable {
  const d = data || {}
  const rows: ReportRow[] = []
  const summary: { label: string; value: string | number }[] = []
  const tr = (value: string): string => cleanReportText(translate(locale, value))
  const cur = cleanReportText(currency?.trim() || translate(locale, 'دج'))
  const withCurrency = (value: string): string =>
    cleanReportText(value.replace(/\(دج\)/g, `(${cur})`).replace(/\(DA\)/g, `(${cur})`))

  switch (report) {
    case 'sales': {
      for (const p of d.topProducts || []) {
        rows.push({
          product_name: p.product_name ?? '-',
          totalQty: num(p.totalQty),
          invoiceCount: num(p.invoiceCount),
          totalRevenue: money(p.totalRevenue),
          totalProfit: money(p.totalProfit),
        })
      }
      const t = d.totals || {}
      summary.push(
        { label: 'إجمالي المبيعات (دج)', value: money(t.netAmount ?? t.finalAmount) },
        { label: 'قيمة المرتجعات (دج)', value: money(t.returnsAmount) },
        { label: 'إجمالي الربح (دج)', value: money(t.totalProfit ?? t.profit) },
      )
      break
    }
    case 'purchases': {
      for (const g of d.bySupplier || d.grouped || []) {
        rows.push({
          supplier_name: g.supplier_name ?? '-',
          invoiceCount: num(g.invoiceCount),
          totalAmount: money(g.totalAmount),
          paidAmount: money(g.paidAmount),
          remainingAmount: money(g.remainingAmount),
        })
      }
      const t = d.totals || {}
      summary.push(
        { label: 'إجمالي المشتريات (دج)', value: money(t.totalAmount ?? t.total) },
        { label: 'المدفوع (دج)', value: money(t.paidAmount) },
        { label: 'المتبقي (دج)', value: money(t.remainingAmount) },
      )
      break
    }
    case 'inventory': {
      for (const p of d.byProduct || []) {
        rows.push({
          product_name: p.product_name ?? '-',
          remainingQty: num(p.remainingQty),
          totalValue: money(p.totalValue),
        })
      }
      const v = d.valuation || {}
      summary.push(
        { label: 'عدد المنتجات', value: num(d.productsCount) },
        { label: 'إجمالي الكميات', value: num(v.totalQty) },
        { label: 'قيمة المخزون بالتكلفة (دج)', value: money(v.totalValue) },
        { label: 'قيمة المخزون بالبيع (دج)', value: money(d.retailValue) },
      )
      break
    }
    case 'profit': {
      const push = (label: string, value: number, moneyCol = true) => {
        rows.push({ label, value: moneyCol ? money(value) : num(value) })
      }
      push('الإيرادات', d.revenue)
      push('تكلفة البضاعة المباعة', d.cogs)
      push('الربح الإجمالي', d.grossProfit)
      push('إجمالي المصاريف', d.totalExpenses)
      push('صافي الربح', d.netProfit)
      rows.push({ label: 'هامش الربح الإجمالي %', value: money(d.grossMargin) })
      rows.push({ label: 'هامش صافي الربح %', value: money(d.netMargin) })
      break
    }
    case 'expenses': {
      for (const g of d.byCategory || []) {
        rows.push({
          category_name: g.category_name ?? '-',
          count: num(g.count),
          amount: money(g.total ?? g.amount),
        })
      }
      summary.push({ label: 'إجمالي المصاريف (دج)', value: money(d.totals?.total ?? d.total) })
      break
    }
    case 'debts': {
      for (const s of d.supplierDebts || []) {
        rows.push({ name: s.name ?? '-', kind: 'مورد', debt: money(s.debt) })
      }
      for (const c of d.customerDebts || []) {
        rows.push({ name: c.name ?? '-', kind: 'زبون', debt: money(c.debt) })
      }
      const t = d.totals || {}
      summary.push(
        { label: 'ديون الموردين (دج)', value: money(t.supplierTotal) },
        { label: 'ديون الزبائن (دج)', value: money(t.customerTotal) },
      )
      break
    }
    case 'returns': {
      for (const r of d.list || []) {
        rows.push({
          type: r.type === 'sale' ? 'مرتجع بيع' : 'مرتجع شراء',
          party: r.party ?? '-',
          amount: money(r.total_amount ?? r.totalAmount),
        })
      }
      const t = d.totals || {}
      summary.push(
        { label: 'عدد المرتجعات', value: num(t.count) },
        { label: 'قيمة المرتجعات (دج)', value: money(t.totalAmount) },
      )
      break
    }
    case 'expiryAlert': {
      for (const a of d.alerts || []) {
        rows.push({
          product_name: a.product_name ?? '-',
          expiry_date: isoDate(a.expiry_date),
          totalRemaining: num(a.totalRemaining),
          purchase_price: money(a.purchase_price),
        })
      }
      break
    }
    default:
      break
  }

  return {
    report,
    title: tr(REPORT_TITLES[report] || 'تقرير'),
    columns: (COLUMNS[report] || [{ header: 'البند', key: 'label', type: 'text', width: 34 }]).map((c) => ({
      ...c,
      header: withCurrency(tr(c.header)),
    })),
    rows: rows.map((row) => {
      const out: ReportRow = {}
      for (const [key, value] of Object.entries(row)) {
        out[key] = typeof value === 'string' ? cleanReportText(value) : value
      }
      return {
        ...out,
        ...(typeof out.label === 'string' ? { label: tr(out.label) } : {}),
        ...(typeof out.kind === 'string' ? { kind: tr(out.kind) } : {}),
        ...(typeof out.type === 'string' ? { type: tr(out.type) } : {}),
        ...(out.category_name === 'بدون قسم' || out.category_name === 'بدون فئة'
          ? { category_name: tr(String(out.category_name)) }
          : {}),
      }
    }),
    summary: summary.map((s) => ({ ...s, label: withCurrency(tr(s.label)) })),
  }
}

export const COLUMN_NUMFMT: Record<ColType, string> = {
  text: '@',
  money: MONEY,
  int: INT,
  date: '@',
}

export function columnWidth(c: ReportColumn, fallback: number): number {
  return c.width ?? fallback
}

/** يحوّل قيمة خلية إلى نص للعرض في HTML/PDF */
export function cellText(c: ReportColumn, v: string | number | null, locale: Locale = getI18nLocale()): string {
  if (v === null || v === undefined || v === '') return ''
  if (typeof v === 'number') {
    return new Intl.NumberFormat(locale === 'ar' ? 'ar-DZ' : 'fr-FR', {
      minimumFractionDigits: c.type === 'money' ? 2 : 0,
      maximumFractionDigits: c.type === 'money' ? 2 : 0,
    }).format(v)
  }
  return String(v)
}

const esc = (s: string): string =>
  String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

export interface ReportMeta {
  from?: string
  to?: string
  store?: string
  locale?: Locale
  /** رمز العملة المخصص — يُستبدل به (دج)/(DA) في العناوين */
  currency?: string
}

/**
 * يبني مستند HTML للطباعة/تصدير PDF.
 * Chromium (printToPDF / window.print) يتكفّل بتشكيل الحروف العربية واتجاه النص — لذلك نستخدمه بدل pdfkit.
 */
export function renderReportHtml(table: ReportTable, meta: ReportMeta = {}): string {
  const locale = meta.locale ?? getI18nLocale()
  const isRtl = locale === 'ar'
  const startAlign = isRtl ? 'right' : 'left'
  const endAlign = isRtl ? 'left' : 'right'
  const tr = (value: string): string => translate(locale, value)
  const head = table.columns.map((c) => `<th style="width:${columnWidth(c, 18)}mm">${esc(c.header)}</th>`).join('')
  const body = table.rows.length
    ? table.rows
        .map(
          (r) =>
            `<tr>${table.columns
              .map((c) => {
                const isNum = c.type !== 'text'
                return `<td style="text-align:${isNum ? endAlign : startAlign}">${esc(cellText(c, r[c.key] ?? null, locale))}</td>`
              })
              .join('')}</tr>`
        )
        .join('')
    : `<tr><td colspan="${Math.max(1, table.columns.length)}" style="text-align:center;padding:14px;color:#64748b">${esc(tr('لا توجد بيانات في هذه الفترة'))}</td></tr>`

  const summary = table.summary.length
    ? `<table class="sum"><tbody>${table.summary
        .map(
          (s) =>
            `<tr><td>${esc(s.label)}</td><td>${esc(
              typeof s.value === 'number'
                ? new Intl.NumberFormat(isRtl ? 'ar-DZ' : 'fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(s.value)
                : s.value
            )}</td></tr>`
        )
        .join('')}</tbody></table>`
    : ''

  /* نطبع التاريخ بصيغة صريحة (يوم/شهر/سنة) بدل toLocaleString区内 حتى لا تختلط التواريخ */
  const stamp = (d: Date): string => {
    const p = (x: number) => String(x).padStart(2, '0')
    return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()} — ${p(d.getHours())}:${p(d.getMinutes())}`
  }
  const period =
    meta.from || meta.to
      ? tr('الفترة: {from} إلى {to}').replace('{from}', meta.from || '—').replace('{to}', meta.to || '—')
      : tr('كل الفترات')

  return `<!DOCTYPE html>
<html lang="${isRtl ? 'ar' : 'fr'}" dir="${isRtl ? 'rtl' : 'ltr'}"><head><meta charset="utf-8">
<title>Vexnar - ${esc(table.title)}</title>
<style>
  @page { size: A4; margin: 14mm 12mm; }
  * { box-sizing: border-box; }
  body { font-family: "Segoe UI","Tahoma","Arial",sans-serif; color:#0f172a; margin:0; font-size:11px; }
  header { display:flex; justify-content:space-between; align-items:flex-end;
           border-bottom:2px solid #1e3a5f; padding-bottom:8px; margin-bottom:14px; }
  h1 { font-size:17px; margin:0; color:#1e3a5f; }
  .meta { color:#475569; font-size:10px; text-align:${endAlign}; }
  table { width:100%; border-collapse:collapse; }
  th { background:#1e3a5f; color:#fff; font-weight:700; padding:7px 6px; text-align:${startAlign};
       border:1px solid #1e3a5f; font-size:10px; }
  td { padding:5px 6px; border:1px solid #d7dee8; text-align:${startAlign}; }
  tbody tr:nth-child(even) { background:#f6f9fd; }
  tfoot, .sum { margin-top:12px; }
  .sum { width:auto; min-width:56%; ${isRtl ? 'margin-right:0; margin-left:auto;' : 'margin-left:0; margin-right:auto;'} }
  .sum td { font-weight:600; }
  .sum td:last-child { color:#1e3a5f; font-weight:700; }
  footer { margin-top:16px; border-top:1px solid #d7dee8; padding-top:6px; color:#64748b; font-size:9px; }
</style></head>
<body>
  <header>
    <h1>${esc(table.title)}</h1>
    <div class="meta">${esc(cleanReportText(meta.store || 'Vexnar'))}<br>${esc(period)}<br>${stamp(new Date())}</div>
  </header>
  <table>
    <thead><tr>${head}</tr></thead>
    <tbody>${body}</tbody>
  </table>
  ${summary}
  <footer>${esc(table.title)} — ${esc(tr('تم إنشاؤه آلياً'))}</footer>
</body></html>`
}

/** اسم ملف آمن للتقرير */
export function reportFilename(report: string, meta: ReportMeta = {}, ext = 'xlsx'): string {
  const d = (v?: string) => (v ? String(v).replace(/[^\w-]/g, '') : '')
  const range = d(meta.from) || d(meta.to) ? `-${d(meta.from)}_${d(meta.to)}` : ''
  return `Vexnar-report-${report}${range}.${ext}`
}

/** مستند HTML جاهز للطباعة من بيانات التقرير الخام */
export function renderReportDocument(report: string, data: any, meta: ReportMeta = {}): { html: string; landscape: boolean } {
  const table = buildReportTable(report, data, meta.locale ?? getI18nLocale(), meta.currency)
  return { html: renderReportHtml(table, meta), landscape: table.columns.length > 4 }
}
