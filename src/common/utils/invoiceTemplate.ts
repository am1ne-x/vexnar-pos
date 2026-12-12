/**
 * قالب الفاتورة القابل للتخصيص بالكامل — مصدر واحد للمعاينة وطباعة HTML وطباعة ESC/POS الخام
 * يُحفظ في الإعدادات بالمفتاح invoice_template (نص JSON) ويُطبَّع دائماً عبر normalizeInvoiceTemplate
 *
 * الترجمة: القيم الافتراضية العربية تبقى كما هي للتوافق. عند اختيار الفرنسية
 * نبدّل فقط الحقول التي ما زالت مساوية للقيمة الافتراضية، ولا نلمس أي نص
 * خصّصه المستخدم بنفسه.
 */
import { getI18nLocale, type Locale } from '../i18n'

export const INVOICE_LOGO_MAX_CHARS = 120_000
export const INVOICE_FONT_OPTIONS = [
  'Tahoma',
  'Arial',
  'Segoe UI',
  'Verdana',
  'Times New Roman',
  'Georgia',
  'Calibri',
  'Courier New',
  'Consolas',
] as const
export const INVOICE_ALIGN_OPTIONS = ['right', 'center', 'left'] as const
export const INVOICE_SEPARATOR_STYLES = ['dashed', 'solid', 'double', 'dotted', 'none'] as const
export const INVOICE_DATE_FORMATS = ['datetime', 'date', 'time'] as const
export const INVOICE_CURRENCY_POSITIONS = ['after', 'before'] as const

export const DEFAULT_INVOICE_TEMPLATE = {
  paper: {
    marginTopMm: 2,
    marginBottomMm: 3,
    marginLeftMm: 2,
    marginRightMm: 2,
    fontFamily: 'Tahoma',
    baseFontPt: 9,
    lineHeight: 1.25,
    textColor: '#000000',
    feedLines: 2,
    threshold: 170,
    cutPaper: true,
  },
  logo: {
    show: false,
    dataUrl: '',
    widthPct: 60,
    align: 'center',
  },
  header: {
    showName: true,
    name: '',
    nameFontPt: 13,
    nameBold: true,
    nameAlign: 'center',
    showAddress: true,
    addressPrefix: '',
    showPhone: true,
    phonePrefix: 'هاتف:',
    showCustomFields: true,
    infoFontPt: 7,
    infoAlign: 'center',
    title: '',
    titleFontPt: 10,
    titleBold: true,
    titleAlign: 'center',
  },
  details: {
    showInvoiceNumber: true,
    invoiceNumberLabel: 'فاتورة:',
    invoiceNumberBold: true,
    showDate: true,
    dateLabel: 'التاريخ:',
    dateFormat: 'datetime',
    showCustomer: true,
    customerLabel: 'الزبون:',
    fontPt: 8.5,
  },
  items: {
    showHeader: true,
    productLabel: 'المنتج',
    quantityLabel: 'الكمية',
    priceLabel: 'السعر',
    totalLabel: 'الإجمالي',
    showIndex: true,
    showQuantity: true,
    showUnit: true,
    showUnitPrice: true,
    showLineTotal: true,
    showDiscountLines: true,
    discountLabel: 'خصم:',
    fontPt: 8,
    headerBold: true,
    rowSpacingPt: 1,
    columnGapPt: 0,
  },
  totals: {
    showSubtotal: true,
    subtotalLabel: 'الإجمالي:',
    showDiscount: true,
    discountLabel: 'الخصم:',
    showFinal: true,
    finalLabel: 'الصافي:',
    finalFontPt: 10.5,
    finalBold: true,
    showPaid: true,
    paidLabel: 'المدفوع:',
    showChange: true,
    changeLabel: 'الباقي للزبون:',
    showRemaining: true,
    remainingLabel: 'المتبقي:',
    hideRemainingWhenZero: false,
    fontPt: 9,
    currency: 'دج',
    currencyPosition: 'after',
    decimals: 2,
  },
  separators: {
    style: 'dashed',
    thicknessPx: 1,
    spacingPt: 3,
  },
  footer: {
    show: true,
    text: 'شكراً لزيارتكم',
    fontPt: 7,
    bold: false,
    align: 'center',
    barcodeHeightMm: 10,
    barcodeWidthPct: 80,
    barcodeValueFontPt: 7,
  },
  notes: {
    show: true,
    label: 'ملاحظة:',
  },
}

export type InvoiceTemplate = typeof DEFAULT_INVOICE_TEMPLATE
export type InvoiceAlign = (typeof INVOICE_ALIGN_OPTIONS)[number]

/**
 * الحقول النصية التي تُترجم تلقائياً — القيمة العربية الافتراضية مقابل الفرنسية.
 * أي قيمة تختلف عن الافتراضي تُعتبر تخصيصاً يدوياً ويُحتفظ بها.
 */
const LOCALIZED_FIELDS: Array<{ path: string; ar: string; fr: string }> = [
  { path: 'header.phonePrefix', ar: 'هاتف:', fr: 'Tél :' },
  { path: 'details.invoiceNumberLabel', ar: 'فاتورة:', fr: 'Facture :' },
  { path: 'details.dateLabel', ar: 'التاريخ:', fr: 'Date :' },
  { path: 'details.customerLabel', ar: 'الزبون:', fr: 'Client :' },
  { path: 'items.productLabel', ar: 'المنتج', fr: 'Produit' },
  { path: 'items.quantityLabel', ar: 'الكمية', fr: 'Qté' },
  { path: 'items.priceLabel', ar: 'السعر', fr: 'Prix' },
  { path: 'items.totalLabel', ar: 'الإجمالي', fr: 'Total' },
  { path: 'items.discountLabel', ar: 'خصم:', fr: 'Remise :' },
  { path: 'totals.subtotalLabel', ar: 'الإجمالي:', fr: 'Total :' },
  { path: 'totals.discountLabel', ar: 'الخصم:', fr: 'Remise :' },
  { path: 'totals.finalLabel', ar: 'الصافي:', fr: 'Net :' },
  { path: 'totals.paidLabel', ar: 'المدفوع:', fr: 'Payé :' },
  { path: 'totals.changeLabel', ar: 'الباقي للزبون:', fr: 'Rendu :' },
  { path: 'totals.remainingLabel', ar: 'المتبقي:', fr: 'Reste :' },
  { path: 'totals.currency', ar: 'دج', fr: 'DA' },
  { path: 'footer.text', ar: 'شكراً لزيارتكم', fr: 'Merci de votre visite' },
  { path: 'notes.label', ar: 'ملاحظة:', fr: 'Note :' },
]

function readPath(obj: unknown, path: string): unknown {
  let cur: unknown = obj
  for (const part of path.split('.')) {
    if (typeof cur !== 'object' || cur === null) return undefined
    cur = (cur as Record<string, unknown>)[part]
  }
  return cur
}

function writePath(obj: unknown, path: string, value: string): void {
  const parts = path.split('.')
  let cur: Record<string, unknown> | undefined = obj as Record<string, unknown>
  for (let i = 0; i < parts.length - 1; i++) {
    const next = cur?.[parts[i]]
    if (typeof next !== 'object' || next === null) return
    cur = next as Record<string, unknown>
  }
  if (cur) cur[parts[parts.length - 1]] = value
}

/**
 * يترجم الحقول الافتراضية فقط. القيم المخصصة يدوياً لا تُمس.
 * يعمل في الاتجاهين: عربي → فرنسي، وفرنسي → عربي.
 */
export function localizeInvoiceTemplate(template: InvoiceTemplate, locale: Locale): InvoiceTemplate {
  for (const field of LOCALIZED_FIELDS) {
    const current = readPath(template, field.path)
    if (typeof current !== 'string') continue
    if (locale === 'fr' && current === field.ar) writePath(template, field.path, field.fr)
    else if (locale === 'ar' && current === field.fr) writePath(template, field.path, field.ar)
  }
  return template
}

/** القالب الافتراضي حسب اللغة — يُستخدم للمعاينة عند عدم وجود قالب محفوظ */
export function getDefaultInvoiceTemplate(locale: Locale = getI18nLocale()): InvoiceTemplate {
  return localizeInvoiceTemplate(JSON.parse(JSON.stringify(DEFAULT_INVOICE_TEMPLATE)) as InvoiceTemplate, locale)
}

const ENUMS: Record<string, readonly string[]> = {
  'paper.fontFamily': INVOICE_FONT_OPTIONS,
  'logo.align': INVOICE_ALIGN_OPTIONS,
  'header.nameAlign': INVOICE_ALIGN_OPTIONS,
  'header.infoAlign': INVOICE_ALIGN_OPTIONS,
  'header.titleAlign': INVOICE_ALIGN_OPTIONS,
  'footer.align': INVOICE_ALIGN_OPTIONS,
  'details.dateFormat': INVOICE_DATE_FORMATS,
  'totals.currencyPosition': INVOICE_CURRENCY_POSITIONS,
  'separators.style': INVOICE_SEPARATOR_STYLES,
}

const RANGES: Record<string, [number, number]> = {
  'paper.marginTopMm': [0, 30],
  'paper.marginBottomMm': [0, 30],
  'paper.marginLeftMm': [0, 20],
  'paper.marginRightMm': [0, 20],
  'paper.baseFontPt': [5, 20],
  'paper.lineHeight': [1, 2.5],
  'paper.feedLines': [0, 15],
  'paper.threshold': [100, 230],
  'logo.widthPct': [10, 100],
  'header.nameFontPt': [5, 30],
  'header.infoFontPt': [4, 20],
  'header.titleFontPt': [5, 30],
  'details.fontPt': [5, 20],
  'items.fontPt': [5, 20],
  'items.rowSpacingPt': [0, 10],
  'items.columnGapPt': [0, 30],
  'totals.fontPt': [5, 20],
  'totals.finalFontPt': [5, 30],
  'totals.decimals': [0, 2],
  'separators.thicknessPx': [0, 6],
  'separators.spacingPt': [0, 20],
  'footer.fontPt': [4, 20],
  'footer.barcodeHeightMm': [1, 50],
  'footer.barcodeWidthPct': [1, 100],
  'footer.barcodeValueFontPt': [1, 30],
}

const INTEGERS = new Set(['paper.feedLines', 'paper.threshold', 'totals.decimals'])
const TEXT_MAX = 200

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function coerce(def: unknown, raw: unknown, path: string): unknown {
  if (typeof def === 'boolean') return typeof raw === 'boolean' ? raw : def

  if (typeof def === 'number') {
    const n = typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : raw
    if (typeof n !== 'number' || !Number.isFinite(n)) return def
    const [min, max] = RANGES[path] ?? [0, 1000]
    const clamped = Math.min(max, Math.max(min, n))
    return INTEGERS.has(path) ? Math.round(clamped) : Math.round(clamped * 100) / 100
  }

  if (typeof def === 'string') {
    if (typeof raw !== 'string') return def
    const enumValues = ENUMS[path]
    if (enumValues) return enumValues.includes(raw) ? raw : def
    if (path === 'logo.dataUrl') {
      const ok = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(raw)
      return ok && raw.length <= INVOICE_LOGO_MAX_CHARS ? raw : def
    }
    if (path === 'paper.textColor') return /^#[0-9a-fA-F]{6}$/.test(raw) ? raw : def
    return raw.trim().slice(0, path === 'footer.text' ? 500 : TEXT_MAX)
  }

  return def
}

function walk(def: unknown, raw: unknown, path: string): unknown {
  if (isPlainObject(def)) {
    const src = isPlainObject(raw) ? raw : {}
    const out: Record<string, unknown> = {}
    for (const key of Object.keys(def)) {
      out[key] = walk(def[key], src[key], path ? `${path}.${key}` : key)
    }
    return out
  }
  return coerce(def, raw, path)
}

/**
 * يطبّع أي قيمة (كائن أو نص JSON أو undefined) إلى قالب كامل وآمن؛ الحقول الناقصة/الخاطئة تأخذ الافتراضي.
 * عند تمرير اللغة تُترجم أيضاً الحقول التي ما زالت على قيمتها الافتراضية.
 */
export function normalizeInvoiceTemplate(raw: unknown, locale?: Locale): InvoiceTemplate {
  let input: unknown = raw
  if (typeof raw === 'string') {
    try {
      input = JSON.parse(raw)
    } catch {
      input = undefined
    }
  }
  const template = walk(DEFAULT_INVOICE_TEMPLATE, input, '') as InvoiceTemplate
  return localizeInvoiceTemplate(template, locale ?? getI18nLocale())
}
