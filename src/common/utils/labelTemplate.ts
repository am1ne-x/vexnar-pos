/**
 * قالب الملصق القابل للتخصيص بالكامل — مصدر واحد لمعاينة الإعدادات وطباعة HTML وطباعة TSPL الخام.
 * يُحفظ في الإعدادات بالمفتاح label_template (نص JSON) ويُطبَّع دائماً عبر normalizeLabelTemplate.
 *
 * المواضع نِسَب مئوية من مساحة الملصق (بعد الهوامش) حتى يتكيّف التخطيط مع تغيير المقاس،
 * وأحجام الخطوط بالمليمتر — القيمة 0 تعني حساب تلقائي من ارتفاع الملصق.
 */

import { getI18nLocale, type Locale } from '../i18n'
import { INVOICE_FONT_OPTIONS } from './invoiceTemplate'

export const LABEL_FONT_OPTIONS = INVOICE_FONT_OPTIONS
export const LABEL_ALIGN_OPTIONS = ['right', 'center', 'left'] as const
export const LABEL_CURRENCY_POSITIONS = ['after', 'before'] as const
export const LABEL_DIVIDER_STYLES = ['solid', 'dashed', 'dotted'] as const

export type LabelAlign = (typeof LABEL_ALIGN_OPTIONS)[number]
export type LabelCurrencyPosition = (typeof LABEL_CURRENCY_POSITIONS)[number]
export type LabelDividerStyle = (typeof LABEL_DIVIDER_STYLES)[number]

/** معرّفات كتل الملصق القابلة للتحريك — بنفس ترتيب العرض الافتراضي */
export const LABEL_BLOCK_IDS = [
  'store',
  'storeInfo',
  'name',
  'barcode',
  'barcodeNumber',
  'oldPrice',
  'price',
  'expiry',
  'batch',
  'custom',
  'divider',
] as const
export type LabelBlockId = (typeof LABEL_BLOCK_IDS)[number]

export interface LabelBlock {
  show: boolean
  /** بداية الكتلة أفقياً — نسبة من عرض مساحة الملصق */
  x: number
  /** بداية الكتلة رأسياً — نسبة من ارتفاع مساحة الملصق */
  y: number
  /** عرض الكتلة — نسبة من عرض مساحة الملصق */
  w: number
  /** حجم الخط بالمليمتر، 0 = تلقائي حسب ارتفاع الملصق */
  fontMm: number
  bold: boolean
  align: LabelAlign
}

export interface LabelNameBlock extends LabelBlock {
  /** 1 = سطر واحد بقصّ، 2+ = أسطر متعددة */
  maxLines: number
}

export interface LabelBarcodeBlock extends LabelBlock {
  /** ارتفاع الباركود بالمليمتر، 0 = تلقائي */
  heightMm: number
  /** هامش أبيض حول الباركود بالمليمتر (مهم للمسح) */
  quietMm: number
  /** 0 = أفقي، 90 = عمودي */
  rotation: number
}

export interface LabelPriceBlock extends LabelBlock {
  prefix: string
  decimals: number
  /** رمز العملة المخصص — فارغ = عملة البرنامج */
  currency: string
  currencyPosition: LabelCurrencyPosition
}

export interface LabelOldPriceBlock extends LabelBlock {
  /** إظهار شارة نسبة التخفيض بجانب السعر القديم */
  showBadge: boolean
}

export interface LabelPrefixBlock extends LabelBlock {
  prefix: string
}

export interface LabelCustomBlock extends LabelBlock {
  text: string
  prefix: string
}

export interface LabelDividerBlock extends LabelBlock {
  style: LabelDividerStyle
  thicknessMm: number
}

export interface LabelCanvas {
  fontFamily: string
  textColor: string
  padTopMm: number
  padBottomMm: number
  padLeftMm: number
  padRightMm: number
  border: boolean
  borderThicknessMm: number
}

export interface LabelTemplate {
  canvas: LabelCanvas
  store: LabelBlock
  storeInfo: LabelBlock
  name: LabelNameBlock
  barcode: LabelBarcodeBlock
  barcodeNumber: LabelBlock
  price: LabelPriceBlock
  oldPrice: LabelOldPriceBlock
  expiry: LabelPrefixBlock
  batch: LabelPrefixBlock
  custom: LabelCustomBlock
  divider: LabelDividerBlock
}

export const DEFAULT_LABEL_TEMPLATE: LabelTemplate = {
  canvas: {
    fontFamily: 'Tahoma',
    textColor: '#000000',
    padTopMm: 0.8,
    padBottomMm: 0.8,
    padLeftMm: 1.2,
    padRightMm: 1.2,
    border: false,
    borderThicknessMm: 0.2,
  },
  store: { show: true, x: 0, y: 0, w: 100, fontMm: 0, bold: true, align: 'center' },
  storeInfo: { show: false, x: 0, y: 86, w: 100, fontMm: 0, bold: false, align: 'center' },
  name: { show: true, x: 0, y: 13, w: 100, fontMm: 0, bold: true, align: 'center', maxLines: 2 },
  barcode: { show: true, x: 6, y: 44, w: 88, fontMm: 0, bold: false, align: 'center', heightMm: 0, quietMm: 0.4, rotation: 0 },
  barcodeNumber: { show: true, x: 0, y: 77, w: 46, fontMm: 0, bold: false, align: 'left' },
  oldPrice: { show: false, x: 54, y: 88, w: 46, fontMm: 0, bold: false, align: 'right', showBadge: true },
  price: {
    show: true,
    x: 54,
    y: 77,
    w: 46,
    fontMm: 0,
    bold: true,
    align: 'right',
    prefix: '',
    decimals: 2,
    currency: '',
    currencyPosition: 'after',
  },
  expiry: { show: false, x: 0, y: 90, w: 50, fontMm: 0, bold: false, align: 'left', prefix: 'انتهاء:' },
  batch: { show: false, x: 50, y: 90, w: 50, fontMm: 0, bold: false, align: 'right', prefix: 'دفعة:' },
  custom: { show: false, x: 0, y: 82, w: 100, fontMm: 0, bold: false, align: 'center', text: 'شكراً لزيارتكم', prefix: '' },
  divider: { show: false, x: 4, y: 66, w: 92, fontMm: 0, bold: false, align: 'center', style: 'dashed', thicknessMm: 0.2 },
}

/** الحقول النصية الافتراضية التي تُترجم تلقائياً (تُترك كما هي إذا خصّصها المستخدم) */
const LOCALIZED_FIELDS: Array<{ path: string; ar: string; fr: string }> = [
  { path: 'expiry.prefix', ar: 'انتهاء:', fr: 'Exp. :' },
  { path: 'batch.prefix', ar: 'دفعة:', fr: 'Lot :' },
  { path: 'custom.text', ar: 'شكراً لزيارتكم', fr: 'Merci de votre visite' },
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

export function localizeLabelTemplate(template: LabelTemplate, locale: Locale): LabelTemplate {
  for (const field of LOCALIZED_FIELDS) {
    const current = readPath(template, field.path)
    if (typeof current !== 'string') continue
    if (locale === 'fr' && current === field.ar) writePath(template, field.path, field.fr)
    else if (locale === 'ar' && current === field.fr) writePath(template, field.path, field.ar)
  }
  return template
}

export function getDefaultLabelTemplate(locale: Locale = getI18nLocale()): LabelTemplate {
  return localizeLabelTemplate(JSON.parse(JSON.stringify(DEFAULT_LABEL_TEMPLATE)) as LabelTemplate, locale)
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function num(v: unknown): number | undefined {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v
  return typeof n === 'number' && Number.isFinite(n) ? n : undefined
}

function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n))
}

function pickNum(v: unknown, def: number, min: number, max: number, round = 2): number {
  const n = num(v)
  if (n === undefined) return def
  const f = Math.pow(10, round)
  return Math.round(clamp(n, min, max) * f) / f
}

function pickBool(v: unknown, def: boolean): boolean {
  if (typeof v === 'boolean') return v
  if (v === 'true' || v === 1 || v === '1') return true
  if (v === 'false' || v === 0 || v === '0') return false
  return def
}

function pickEnum<T extends string>(v: unknown, def: T, options: readonly T[]): T {
  return typeof v === 'string' && (options as readonly string[]).includes(v) ? (v as T) : def
}

function pickText(v: unknown, def: string, maxLength: number): string {
  if (typeof v !== 'string') return def
  return v.trim().slice(0, maxLength)
}

function pickColor(v: unknown, def: string): string {
  return typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v) ? v.toLowerCase() : def
}

function normBlock(raw: unknown, def: LabelBlock): LabelBlock {
  const src = isPlainObject(raw) ? raw : {}
  return {
    show: pickBool(src.show, def.show),
    x: pickNum(src.x, def.x, 0, 100),
    y: pickNum(src.y, def.y, 0, 100),
    w: pickNum(src.w, def.w, 2, 100),
    fontMm: pickNum(src.fontMm, def.fontMm, 0, 20),
    bold: pickBool(src.bold, def.bold),
    align: pickEnum(src.align, def.align, LABEL_ALIGN_OPTIONS),
  }
}

/**
 * يطبّع أي قيمة (كائن أو نص JSON أو undefined) إلى قالب كامل وآمن؛ الحقول الناقصة/الخاطئة تأخذ الافتراضي.
 * عند تمرير اللغة تُترجم أيضاً الحقول التي ما زالت على قيمتها الافتراضية.
 */
export function normalizeLabelTemplate(raw: unknown, locale?: Locale): LabelTemplate {
  let input: unknown = raw
  if (typeof raw === 'string') {
    try {
      input = JSON.parse(raw)
    } catch {
      input = undefined
    }
  }
  const src = isPlainObject(input) ? input : {}
  const def = DEFAULT_LABEL_TEMPLATE
  const canvasSrc = isPlainObject(src.canvas) ? src.canvas : {}
  const canvas: LabelCanvas = {
    fontFamily: pickEnum(canvasSrc.fontFamily, def.canvas.fontFamily, LABEL_FONT_OPTIONS),
    textColor: pickColor(canvasSrc.textColor, def.canvas.textColor),
    padTopMm: pickNum(canvasSrc.padTopMm, def.canvas.padTopMm, 0, 15),
    padBottomMm: pickNum(canvasSrc.padBottomMm, def.canvas.padBottomMm, 0, 15),
    padLeftMm: pickNum(canvasSrc.padLeftMm, def.canvas.padLeftMm, 0, 15),
    padRightMm: pickNum(canvasSrc.padRightMm, def.canvas.padRightMm, 0, 15),
    border: pickBool(canvasSrc.border, def.canvas.border),
    borderThicknessMm: pickNum(canvasSrc.borderThicknessMm, def.canvas.borderThicknessMm, 0, 2),
  }

  const nameSrc = isPlainObject(src.name) ? src.name : {}
  const barcodeSrc = isPlainObject(src.barcode) ? src.barcode : {}
  const priceSrc = isPlainObject(src.price) ? src.price : {}
  const oldPriceSrc = isPlainObject(src.oldPrice) ? src.oldPrice : {}
  const expirySrc = isPlainObject(src.expiry) ? src.expiry : {}
  const batchSrc = isPlainObject(src.batch) ? src.batch : {}
  const customSrc = isPlainObject(src.custom) ? src.custom : {}
  const dividerSrc = isPlainObject(src.divider) ? src.divider : {}

  const template: LabelTemplate = {
    canvas,
    store: normBlock(src.store, def.store),
    storeInfo: normBlock(src.storeInfo, def.storeInfo),
    name: { ...normBlock(src.name, def.name), maxLines: pickNum(nameSrc.maxLines, def.name.maxLines, 1, 4, 0) },
    barcode: {
      ...normBlock(src.barcode, def.barcode),
      heightMm: pickNum(barcodeSrc.heightMm, def.barcode.heightMm, 0, 100),
      quietMm: pickNum(barcodeSrc.quietMm, def.barcode.quietMm, 0, 5),
      rotation: pickNum(barcodeSrc.rotation, def.barcode.rotation, 0, 90, 0) >= 45 ? 90 : 0,
    },
    barcodeNumber: normBlock(src.barcodeNumber, def.barcodeNumber),
    price: {
      ...normBlock(src.price, def.price),
      prefix: pickText(priceSrc.prefix, def.price.prefix, 40),
      decimals: pickNum(priceSrc.decimals, def.price.decimals, 0, 2, 0),
      currency: pickText(priceSrc.currency, def.price.currency, 10),
      currencyPosition: pickEnum(priceSrc.currencyPosition, def.price.currencyPosition, LABEL_CURRENCY_POSITIONS),
    },
    oldPrice: { ...normBlock(src.oldPrice, def.oldPrice), showBadge: pickBool(oldPriceSrc.showBadge, def.oldPrice.showBadge) },
    expiry: { ...normBlock(src.expiry, def.expiry), prefix: pickText(expirySrc.prefix, def.expiry.prefix, 40) },
    batch: { ...normBlock(src.batch, def.batch), prefix: pickText(batchSrc.prefix, def.batch.prefix, 40) },
    custom: {
      ...normBlock(src.custom, def.custom),
      text: pickText(customSrc.text, def.custom.text, 120),
      prefix: pickText(customSrc.prefix, def.custom.prefix, 40),
    },
    divider: {
      ...normBlock(src.divider, def.divider),
      style: pickEnum(dividerSrc.style, def.divider.style, LABEL_DIVIDER_STYLES),
      thicknessMm: pickNum(dividerSrc.thicknessMm, def.divider.thicknessMm, 0.05, 3),
    },
  }
  return localizeLabelTemplate(template, locale ?? getI18nLocale())
}

/**
 * تحويل قيم الإعدادات القديمة (label_show_* / label_*_font_mm) إلى قالب ملصق،
 * حتى لا يتغيّر شكل الملصقات عند الترقية قبل أن يحفظ المستخدم قالبه.
 */
export function templateFromLegacySettings(settings: Record<string, unknown> | undefined): LabelTemplate {
  const tpl = getDefaultLabelTemplate()
  if (!settings) return tpl
  const bool = (key: string, def: boolean): boolean => {
    const v = settings[key]
    if (v === undefined || v === null || v === '') return def
    if (typeof v === 'boolean') return v
    if (typeof v === 'number') return v !== 0
    return v === 'true' || v === '1'
  }
  const mm = (key: string): number => {
    const n = Number(settings[key])
    return Number.isFinite(n) && n > 0 ? n : 0
  }
  tpl.store.show = bool('label_show_store_name', false)
  tpl.name.show = bool('label_show_name', true)
  tpl.price.show = bool('label_show_price', true)
  tpl.barcodeNumber.show = bool('label_show_barcode_number', true)
  tpl.name.fontMm = mm('label_name_font_mm')
  tpl.price.fontMm = mm('label_price_font_mm')
  tpl.barcodeNumber.fontMm = mm('label_small_font_mm')
  tpl.store.fontMm = mm('label_small_font_mm')
  tpl.expiry.fontMm = mm('label_small_font_mm')
  tpl.batch.fontMm = mm('label_small_font_mm')
  return tpl
}

/** معامل الحجم التلقائي لكل كتلة (نسبة من ارتفاع الملصق) */
const AUTO_FONT_FACTORS: Record<LabelBlockId, number> = {
  store: 0.085,
  storeInfo: 0.075,
  name: 0.125,
  barcode: 0,
  barcodeNumber: 0.085,
  oldPrice: 0.08,
  price: 0.15,
  expiry: 0.075,
  batch: 0.075,
  custom: 0.09,
  divider: 0,
}

/** حجم خط الكتلة بالمليمتر — القيمة المحفوظة أو حساب تلقائي حسب ارتفاع الملصق */
export function labelBlockFontMm(template: LabelTemplate, id: LabelBlockId, heightMm: number): number {
  const block = template[id]
  const n = Number(block.fontMm)
  if (Number.isFinite(n) && n > 0) return n
  return Math.max(1.5, Math.round(heightMm * AUTO_FONT_FACTORS[id] * 100) / 100)
}

/**
 * تقدير عرض نص أحادي السطر بالمليمتر لحجم خط معيّن.
 * متوسط عرض الحرف ≈ 0.6em — تقدير متحفظ (أكبر من الواقع غالباً) حتى لا يُقصّ النص،
 * ويُستخدم في الملاءمة التلقائية بين حجم الخط وعرض الكتلة.
 */
export function estimateLabelTextWidthMm(text: string, fontMm: number): number {
  const chars = Array.from(String(text ?? '')).length
  const size = Number(fontMm)
  if (chars === 0 || !Number.isFinite(size) || size <= 0) return 0
  return chars * size * 0.6
}

/**
 * حجم الخط الفعلي لكتلة نصية: الحجم اليدوي إن حُدّد، وإلا الحجم التلقائي مع تقليصه
 * عند الحاجة حتى يتّسع النص داخل عرض الكتلة بدل أن يُقصّ.
 */
export function labelTextFontMm(
  template: LabelTemplate,
  id: LabelBlockId,
  heightMm: number,
  text: string,
  contentWmm: number,
  widthFactor = 1
): number {
  const block = template[id]
  const base = labelBlockFontMm(template, id, heightMm)
  if (Number(block.fontMm) > 0) return base
  const available = Math.max(1, (contentWmm * block.w) / 100) * Math.max(0.1, widthFactor)
  const estimated = estimateLabelTextWidthMm(text, base)
  if (estimated <= available || estimated === 0) return base
  const fitted = (available / estimated) * base
  return Math.max(1.4, Math.round(fitted * 100) / 100)
}

/** ارتفاع الباركود بالمليمتر — القيمة المحفوظة أو 34% من ارتفاع الملصق */
export function labelBarcodeHeightMm(template: LabelTemplate, heightMm: number): number {
  const n = Number(template.barcode.heightMm)
  if (Number.isFinite(n) && n > 0) return Math.min(heightMm, n)
  return Math.max(4, Math.round(heightMm * 0.3 * 10) / 10)
}

/** إعادة مواضع الكتل إلى التخطيط الافتراضي مع الحفاظ على الإظهار والخطوط والخيارات */
export function resetLabelLayout(template: LabelTemplate): LabelTemplate {
  const def = DEFAULT_LABEL_TEMPLATE
  const out = JSON.parse(JSON.stringify(template)) as LabelTemplate
  for (const id of LABEL_BLOCK_IDS) {
    const block = out[id] as LabelBlock
    block.x = def[id].x
    block.y = def[id].y
    block.w = def[id].w
    block.align = def[id].align
  }
  return out
}
