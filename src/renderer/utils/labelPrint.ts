import JsBarcode from 'jsbarcode'
import { isValidEAN13 } from '../../common/utils/barcode'
import { getI18nLocale, localeTag, t } from '../../common/i18n'
import {
  DEFAULT_LABEL_TEMPLATE,
  labelBarcodeHeightMm,
  labelBlockFontMm,
  labelTextFontMm,
  type LabelTemplate,
} from '../../common/utils/labelTemplate'
import { LABEL_SIZES, MAX_COPIES, type BarcodeFormatPref } from '../../common/utils/labelConfig'

/**
 * ملصقات الباركود — HTML بأبعاد مادية حقيقية (mm) للطابعات الحرارية.
 * الباركود مرسوم بـ JsBarcode (قابل للمسح فعلياً: EAN-13 للمولد داخلياً، CODE128 لغيره).
 * التخطيط يأتي كاملاً من قالب الملصق (label_template)، والمواضع نِسَب مئوية من مساحة الملصق.
 */

// المقاسات وحدود النسخ وصيغة الباركود صارت مشتركة مع الخادم لتُطبَّع في مكان واحد.
export { LABEL_SIZES, MAX_COPIES }
export type { BarcodeFormatPref, LabelSize } from '../../common/utils/labelConfig'

export interface LabelData {
  name: string
  barcode: string
  /** سعر رقمي — عند توفره يُنسَّق حسب القالب (الكسور ورمز العملة) */
  price?: number
  oldPrice?: number
  currency?: string
  /** نص جاهز بديل عند غياب السعر الرقمي */
  priceText?: string
  expiryText?: string
  batchText?: string
  storeName?: string
  storePhone?: string
  storeAddress?: string
}

/** صيغة الرسم حسب القيمة: EAN-13 إن صالح، وإلا CODE128 */
export function barcodeFormatFor(value: string): 'EAN13' | 'CODE128' {
  return isValidEAN13(value) ? 'EAN13' : 'CODE128'
}

/** حل الصيغة النهائية مع تفضيل المستخدم — EAN13 اليدوي يسقط لـ CODE128 إن كانت القيمة غير صالحة */
export function resolveBarcodeFormat(value: string, pref: BarcodeFormatPref = 'auto'): { format: 'EAN13' | 'CODE128'; fallback: boolean } {
  if (pref === 'auto') return { format: barcodeFormatFor(value), fallback: false }
  if (pref === 'EAN13' && isValidEAN13(value)) return { format: 'EAN13', fallback: false }
  if (pref === 'EAN13') return { format: 'CODE128', fallback: true }
  return { format: 'CODE128', fallback: false }
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

/** رسم الباركود كـ SVG (قابل للمسح — خطوط حقيقية لا صورة زخرفية) */
export function barcodeSvg(value: string, heightPx = 44, formatPref: BarcodeFormatPref = 'auto'): string {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  JsBarcode(svg, value, {
    format: resolveBarcodeFormat(value, formatPref).format,
    height: heightPx,
    displayValue: false,
    margin: 0,
    background: '#ffffff',
  })
  // نملأ مساحة الكتلة بالكامل: التمدد الرأسي فقط لا يؤثر على قابلية المسح،
  // بينما يضمن أن خيار «ارتفاع الباركود» يُطبَّق فعلياً بدل حجزه بالحفاظ على النسبة.
  svg.setAttribute('preserveAspectRatio', 'none')
  return new XMLSerializer().serializeToString(svg)
}

/** التحقق من مدخلات الملصق قبل الطباعة */
export function validateLabelInput(size: { widthMm: number; heightMm: number }, copies: number): string | null {
  const { widthMm, heightMm } = size
  if (!Number.isFinite(widthMm) || widthMm < 15 || widthMm > 210) return t('عرض الملصق يجب أن يكون بين 15 و 210 مم')
  if (!Number.isFinite(heightMm) || heightMm < 10 || heightMm > 297) return t('ارتفاع الملصق يجب أن يكون بين 10 و 297 مم')
  if (!Number.isInteger(copies) || copies < 1 || copies > MAX_COPIES) return t('عدد النسخ يجب أن يكون بين 1 و {max}', { max: MAX_COPIES })
  return null
}

/** تنسيق مبلغ حسب إعدادات قالب الملصق */
export function formatLabelMoney(
  value: number,
  opts: { decimals?: number; currency?: string; currencyPosition?: 'after' | 'before' }
): string {
  const decimals = Math.min(2, Math.max(0, Number(opts.decimals) || 0))
  const num = new Intl.NumberFormat(localeTag(getI18nLocale()), {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(Number.isFinite(value) ? value : 0)
  const cur = String(opts.currency || '').trim()
  if (!cur) return num
  return opts.currencyPosition === 'before' ? `${cur} ${num}` : `${num} ${cur}`
}

function moneyText(data: LabelData, template: LabelTemplate): string {
  const currency = template.price.currency || data.currency || ''
  if (typeof data.price === 'number' && Number.isFinite(data.price)) {
    const body = formatLabelMoney(data.price, {
      decimals: template.price.decimals,
      currency,
      currencyPosition: template.price.currencyPosition,
    })
    return template.price.prefix ? `${template.price.prefix} ${body}` : body
  }
  const text = String(data.priceText ?? '').trim()
  return text && template.price.prefix ? `${template.price.prefix} ${text}` : text
}

function oldPriceText(data: LabelData, template: LabelTemplate): string {
  if (typeof data.oldPrice !== 'number' || !Number.isFinite(data.oldPrice)) return ''
  if (typeof data.price === 'number' && Number.isFinite(data.price) && data.oldPrice <= data.price) return ''
  return formatLabelMoney(data.oldPrice, {
    decimals: template.price.decimals,
    currency: template.price.currency || data.currency || '',
    currencyPosition: template.price.currencyPosition,
  })
}

function discountBadge(data: LabelData): string {
  if (typeof data.oldPrice !== 'number' || typeof data.price !== 'number') return ''
  if (!Number.isFinite(data.oldPrice) || !Number.isFinite(data.price) || data.oldPrice <= data.price || data.oldPrice <= 0) return ''
  const pct = Math.round((1 - data.price / data.oldPrice) * 100)
  return pct > 0 ? `-${pct}%` : ''
}

function alignCss(align: string): string {
  return align === 'left' ? 'left' : align === 'right' ? 'right' : 'center'
}

function justifyCss(align: string): string {
  return align === 'left' ? 'flex-start' : align === 'right' ? 'flex-end' : 'center'
}

function blockBox(block: { x: number; y: number; w: number }): string {
  return `left:${block.x}%;top:${block.y}%;width:${block.w}%;`
}

/**
 * أبعاد كتلة الباركود الفعلية بالمليمتر (بعد احتساب الاتجاه والهامش المتبقي).
 * تدعم الاتجاه العمودي (الدوران 90°) حيث يمتد الباركود رأسياً على ارتفاع الملصق.
 */
export function labelBarcodeBoxMm(
  template: LabelTemplate,
  size: { widthMm: number; heightMm: number }
): { widthMm: number; heightMm: number } {
  const round2 = (n: number) => Math.round(n * 100) / 100
  const contentW = Math.max(1, size.widthMm - template.canvas.padLeftMm - template.canvas.padRightMm)
  const contentH = Math.max(1, size.heightMm - template.canvas.padTopMm - template.canvas.padBottomMm)
  const barH = labelBarcodeHeightMm(template, size.heightMm)
  const wPct = Math.min(100, Math.max(2, Number(template.barcode.w) || 2))
  const x = Math.min(99, Math.max(0, Number(template.barcode.x) || 0))
  const y = Math.min(99, Math.max(0, Number(template.barcode.y) || 0))
  if (Number(template.barcode.rotation) === 90) {
    const wanted = (contentH * wPct) / 100
    const remaining = Math.max(4, (contentH * (100 - y)) / 100)
    return { widthMm: round2(Math.max(4, Math.min(barH, contentW))), heightMm: round2(Math.max(4, Math.min(wanted, remaining))) }
  }
  const wanted = (contentW * wPct) / 100
  const remaining = Math.max(4, (contentW * (100 - x)) / 100)
  return { widthMm: round2(Math.max(4, Math.min(wanted, remaining))), heightMm: round2(Math.max(4, Math.min(barH, contentH))) }
}

/** نص كتلة مع بادئة اختيارية */
function withPrefix(prefix: string, text: string): string {
  const value = escapeHtml(String(text || '').trim())
  const head = escapeHtml(String(prefix || '').trim())
  if (!value) return ''
  return head ? `${head} ${value}` : value
}

/**
 * رسم كتل الملصق الواحد داخل حاوية .blabel — يُستخدم في المعاينة والطباعة معاً
 * حتى يكون ما يراه المستخدم هو نفسه ما يخرج من الطابعة.
 */
export function renderLabelInnerHtml(
  data: LabelData,
  size: { widthMm: number; heightMm: number },
  template: LabelTemplate = DEFAULT_LABEL_TEMPLATE,
  formatPref: BarcodeFormatPref = 'auto'
): string {
  const { widthMm, heightMm } = size
  const contentW = Math.max(1, widthMm - template.canvas.padLeftMm - template.canvas.padRightMm)
  const esc = escapeHtml
  const store = String(data.storeName ?? '').trim()
  const storeInfo = [String(data.storePhone ?? '').trim(), String(data.storeAddress ?? '').trim()].filter(Boolean).join(' • ')
  const name = String(data.name ?? '').trim() || t('منتج')
  const code = String(data.barcode ?? '').trim()
  const price = moneyText(data, template)
  const oldPrice = oldPriceText(data, template)
  const badge = discountBadge(data)
  const expiry = withPrefix(template.expiry.prefix, String(data.expiryText ?? ''))
  const batch = withPrefix(template.batch.prefix, String(data.batchText ?? ''))
  const custom = withPrefix(template.custom.prefix, template.custom.text)

  const parts: string[] = []

  if (template.store.show && store) {
    parts.push(
      `<div class="lblock bstore" style="${blockBox(template.store)}font-size:${labelTextFontMm(template, 'store', heightMm, store, contentW)}mm;` +
        `font-weight:${template.store.bold ? 700 : 400};text-align:${alignCss(template.store.align)}" dir="auto">${esc(store)}</div>`
    )
  }

  if (template.storeInfo.show && storeInfo) {
    parts.push(
      `<div class="lblock bstoreinfo" style="${blockBox(template.storeInfo)}font-size:${labelTextFontMm(template, 'storeInfo', heightMm, storeInfo, contentW)}mm;` +
        `font-weight:${template.storeInfo.bold ? 700 : 400};text-align:${alignCss(template.storeInfo.align)}" dir="auto">${esc(storeInfo)}</div>`
    )
  }

  if (template.name.show && name) {
    const oneLine = template.name.maxLines <= 1
    const clampCss = oneLine
      ? 'white-space:nowrap;text-overflow:ellipsis;'
      : `white-space:normal;word-break:break-word;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:${template.name.maxLines};`
    const nameFont = oneLine
      ? labelTextFontMm(template, 'name', heightMm, name, contentW)
      : labelBlockFontMm(template, 'name', heightMm)
    parts.push(
      `<div class="lblock bname" style="${blockBox(template.name)}font-size:${nameFont}mm;` +
        `font-weight:${template.name.bold ? 700 : 400};text-align:${alignCss(template.name.align)};${clampCss}" dir="auto">${esc(name)}</div>`
    )
  }

  if (template.barcode.show && code) {
    const box = labelBarcodeBoxMm(template, size)
    const quiet = Math.max(0, Number(template.barcode.quietMm) || 0)
    const rotated = Number(template.barcode.rotation) === 90
    const svg = barcodeSvg(code, 46, formatPref)
    // الهامش الأبيض (quiet zone) يُقتطع من طول الباركود لا من ارتفاعه،
    // وفي الوضع العمودي يدور العنصر 90° ليمتد على ارتفاع الملصق فعلياً.
    const innerLength = Math.max(1, Math.round(((rotated ? box.heightMm : box.widthMm) - quiet * 2) * 100) / 100)
    const innerHeight = Math.max(1, Math.round((rotated ? box.widthMm : box.heightMm) * 100) / 100)
    const inner =
      `<div class="bcode" style="width:${innerLength}mm;height:${innerHeight}mm;flex:0 0 auto;` +
      `${rotated ? 'transform:rotate(90deg);' : ''}">${svg}</div>`
    parts.push(
      `<div class="lblock lbarcode" style="left:${template.barcode.x}%;top:${template.barcode.y}%;` +
        `width:${box.widthMm}mm;height:${box.heightMm}mm;justify-content:center">${inner}</div>`
    )
  }

  if (template.barcodeNumber.show && code) {
    parts.push(
      `<div class="lblock bnum" style="${blockBox(template.barcodeNumber)}font-size:${labelTextFontMm(template, 'barcodeNumber', heightMm, code, contentW)}mm;` +
        `font-weight:${template.barcodeNumber.bold ? 700 : 400};text-align:${alignCss(template.barcodeNumber.align)}">${esc(code)}</div>`
    )
  }

  if (template.oldPrice.show && oldPrice) {
    const badgeHtml = template.oldPrice.showBadge && badge ? `<span class="lbadge">${esc(badge)}</span>` : ''
    const textFactor = badgeHtml ? 0.74 : 1
    parts.push(
      `<div class="lblock loldprice" style="${blockBox(template.oldPrice)}font-size:${labelTextFontMm(template, 'oldPrice', heightMm, oldPrice, contentW, textFactor)}mm;` +
        `font-weight:${template.oldPrice.bold ? 700 : 400};justify-content:${justifyCss(template.oldPrice.align)}">` +
        `<span class="lold">${esc(oldPrice)}</span>${badgeHtml}</div>`
    )
  }

  if (template.price.show && price) {
    parts.push(
      `<div class="lblock bprice" style="${blockBox(template.price)}font-size:${labelTextFontMm(template, 'price', heightMm, price, contentW)}mm;` +
        `font-weight:${template.price.bold ? 700 : 400};text-align:${alignCss(template.price.align)}" dir="auto">${esc(price)}</div>`
    )
  }

  if (template.expiry.show && expiry) {
    parts.push(
      `<div class="lblock bexpiry" style="${blockBox(template.expiry)}font-size:${labelTextFontMm(template, 'expiry', heightMm, expiry, contentW)}mm;` +
        `font-weight:${template.expiry.bold ? 700 : 400};text-align:${alignCss(template.expiry.align)}" dir="auto">${expiry}</div>`
    )
  }

  if (template.batch.show && batch) {
    parts.push(
      `<div class="lblock bbatch" style="${blockBox(template.batch)}font-size:${labelTextFontMm(template, 'batch', heightMm, batch, contentW)}mm;` +
        `font-weight:${template.batch.bold ? 700 : 400};text-align:${alignCss(template.batch.align)}" dir="auto">${batch}</div>`
    )
  }

  if (template.custom.show && custom) {
    parts.push(
      `<div class="lblock bcustom" style="${blockBox(template.custom)}font-size:${labelTextFontMm(template, 'custom', heightMm, custom, contentW)}mm;` +
        `font-weight:${template.custom.bold ? 700 : 400};text-align:${alignCss(template.custom.align)}" dir="auto">${custom}</div>`
    )
  }

  if (template.divider.show) {
    parts.push(
      `<div class="lblock ldivider" style="${blockBox(template.divider)}border-top:${template.divider.thicknessMm}mm ${template.divider.style} ${template.canvas.textColor}"></div>`
    )
  }

  const border = template.canvas.border
    ? `border:${template.canvas.borderThicknessMm}mm solid ${template.canvas.textColor};`
    : ''

  return `<div class="blabel"><div class="blabel-inner" style="${border}">${parts.join('')}</div></div>`
}

/** CSS مشترك بين مستند الطباعة والمعاينة داخل الإعدادات */
export function labelDocumentCss(size: { widthMm: number; heightMm: number }, template: LabelTemplate): string {
  const { widthMm, heightMm } = size
  const c = template.canvas
  const locale = getI18nLocale()
  return `
@page { size: ${widthMm}mm ${heightMm}mm; margin: 0; }
* { box-sizing: border-box; margin: 0; padding: 0; }
html, body { width: ${widthMm}mm; height: ${heightMm}mm; }
body { font-family: ${c.fontFamily}, Tahoma, Arial, sans-serif; color: ${c.textColor}; direction: ${locale === 'ar' ? 'rtl' : 'ltr'}; }
.blabel {
  width: ${widthMm}mm; height: ${heightMm}mm; overflow: hidden;
  padding: ${c.padTopMm}mm ${c.padRightMm}mm ${c.padBottomMm}mm ${c.padLeftMm}mm;
  page-break-after: always; break-after: page;
}
.blabel:last-child { page-break-after: auto; break-after: auto; }
.blabel-inner { position: relative; width: 100%; height: 100%; overflow: hidden; }
.lblock { position: absolute; line-height: 1.12; overflow: hidden; }
.bstore, .bstoreinfo { opacity: 0.92; }
.bnum, .bprice, .bexpiry, .bbatch, .bcustom { white-space: nowrap; text-overflow: ellipsis; }
.lbarcode { display: flex; align-items: center; }
.lbarcode svg { width: 100%; height: 100%; }
.loldprice { display: flex; align-items: center; gap: 1mm; }
.lold { text-decoration: line-through; white-space: nowrap; }
.lbadge { border: 0.2mm solid ${c.textColor}; border-radius: 0.8mm; padding: 0 0.6mm; font-size: 0.9em; font-weight: 700; white-space: nowrap; }
.ldivider { height: 0; }
`
}

function wrapDocument(labels: string, size: { widthMm: number; heightMm: number }, template: LabelTemplate, title: string): string {
  const locale = getI18nLocale()
  return `<!DOCTYPE html><html lang="${locale}" dir="${locale === 'ar' ? 'rtl' : 'ltr'}"><head><meta charset="UTF-8"><title>${escapeHtml(title)}</title>
<style>${labelDocumentCss(size, template)}</style></head><body>${labels}</body></html>`
}

/** مستند ملصق واحد (يُستخدم في وضع TSPL: كل نسخة مستند مستقل) */
export function buildSingleLabelDocumentHtml(
  data: LabelData,
  size: { widthMm: number; heightMm: number },
  template: LabelTemplate = DEFAULT_LABEL_TEMPLATE,
  formatPref: BarcodeFormatPref = 'auto'
): string {
  return wrapDocument(renderLabelInnerHtml(data, size, template, formatPref), size, template, t('ملصق باركود'))
}

/** مستند طباعة بعدد النسخ — كل ملصق على صفحة مستقلة بأبعادها الفعلية */
export function buildLabelSheetHtml(
  data: LabelData,
  size: { widthMm: number; heightMm: number },
  copies: number,
  formatPref: BarcodeFormatPref = 'auto',
  template: LabelTemplate = DEFAULT_LABEL_TEMPLATE
): string {
  const n = Math.min(MAX_COPIES, Math.max(1, Math.floor(copies)))
  const markup = Array.from({ length: n }, () => renderLabelInnerHtml(data, size, template, formatPref)).join('')
  return wrapDocument(markup, size, template, t('ملصق باركود'))
}

/**
 * مستند طباعة جماعي: عدة منتجات مختلفة (كل منتج بعدد نسخه الخاص)
 * يُستخدم في تبويب «الباركود والملصقات» — تحديد متعدد ثم طباعة دفعة واحدة
 */
export function buildMultiLabelSheetHtml(
  items: Array<{ data: LabelData; copies: number }>,
  size: { widthMm: number; heightMm: number },
  formatPref: BarcodeFormatPref = 'auto',
  template: LabelTemplate = DEFAULT_LABEL_TEMPLATE
): string {
  const labels = items
    .map((it) => {
      const n = Math.min(MAX_COPIES, Math.max(1, Math.floor(it.copies)))
      return Array.from({ length: n }, () => renderLabelInnerHtml(it.data, size, template, formatPref)).join('')
    })
    .join('')
  return wrapDocument(labels, size, template, t('ملصقات باركود'))
}
