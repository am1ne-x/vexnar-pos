import { buildLabelSheetHtml, buildMultiLabelSheetHtml, buildSingleLabelDocumentHtml, validateLabelInput, type BarcodeFormatPref, type LabelData } from './labelPrint'
import { normalizeLabelTemplate, templateFromLegacySettings, type LabelTemplate } from '../../common/utils/labelTemplate'
import { resolveLabelSize, resolveProductLabelConfig, type LabelConfigValues, type ProductLabelConfig } from '../../common/utils/labelConfig'
import { readSetting, useSettingsStore } from '../stores/settingsStore'
import { api } from '../api/client'
import { t } from '../../common/i18n'

/**
 * إعدادات بطاقة الملصقات المحفوظة في صفحة إعدادات الفاتورة،
 * تُستخدم كقيم مبدئية في كل نوافذ الطباعة مع إمكانية تعديلها لتلك الطبعة فقط.
 */
export interface SavedLabelConfig extends LabelConfigValues {
  /** اسم قديم لصيغة الباركود — يبقى للتوافق مع بقية الشاشات */
  formatPref: BarcodeFormatPref
  size: { widthMm: number; heightMm: number }
}

export function savedLabelConfig(settings?: Record<string, unknown>): SavedLabelConfig {
  const s = settings ?? useSettingsStore.getState().settings
  const sizeKey = readSetting<string>(s, 'label_size_key', '40x30')
  const rawWidth = readSetting<number>(s, 'label_width_mm', 40)
  const rawHeight = readSetting<number>(s, 'label_height_mm', 30)
  const size = resolveLabelSize(sizeKey, rawWidth, rawHeight)
  const barcodeFormat = readSetting<BarcodeFormatPref>(s, 'label_barcode_format', 'auto')
  const saved = s.label_template
  return {
    sizeKey,
    widthMm: size.widthMm,
    heightMm: size.heightMm,
    copies: readSetting<number>(s, 'label_copies', 3),
    barcodeFormat,
    formatPref: barcodeFormat,
    size,
    // قالب محفوظ؟ وإلا نعود لإعدادات الإظهار/الخطوط القديمة حتى لا يتغيّر شكل الملصق عند الترقية
    template: saved !== undefined && saved !== null && saved !== ''
      ? normalizeLabelTemplate(saved)
      : templateFromLegacySettings(s),
  }
}

export interface LabelPrintItem {
  data: LabelData
  copies: number
  /** قالب خاص بهذا المنتج — وإلا يُستخدم القالب العام الممرَّر في الخيارات */
  template?: LabelTemplate
  /** مقاس خاص بهذا المنتج — وإلا يُستخدم مقاس الخيارات */
  size?: { widthMm: number; heightMm: number }
  /** صيغة باركود خاصة بهذا المنتج — وإلا تُستخدم صيغة الخيارات */
  formatPref?: BarcodeFormatPref
}

export interface LabelPrintOptions {
  size: { widthMm: number; heightMm: number }
  formatPref?: BarcodeFormatPref
  template?: LabelTemplate
  printerName?: string
  /** طباعة صامتة بدون نافذة نظام */
  silent?: boolean
}

interface LabelGroupFallback {
  template: LabelTemplate
  size: { widthMm: number; heightMm: number }
  formatPref: BarcodeFormatPref
}

export interface LabelGroup {
  template: LabelTemplate
  size: { widthMm: number; heightMm: number }
  formatPref: BarcodeFormatPref
  items: LabelPrintItem[]
}

/**
 * يجمع الملصقات حسب قالبها — لأن مستند HTML الواحد يحمل خصائص قالب واحد
 * (الخط واللون والهوامش والإطار). ترتيب المجموعات يحفظ ترتيب الاختيار.
 */
export function groupLabelItemsByTemplate(
  items: LabelPrintItem[],
  fallback: LabelTemplate
): Array<{ template: LabelTemplate; items: LabelPrintItem[] }> {
  const groups = new Map<string, { template: LabelTemplate; items: LabelPrintItem[] }>()
  for (const item of items) {
    const tpl = item.template ?? fallback
    const key = JSON.stringify(tpl)
    const existing = groups.get(key)
    if (existing) existing.items.push(item)
    else groups.set(key, { template: tpl, items: [item] })
  }
  return Array.from(groups.values())
}

/** يجمع حسب القالب والمقاس وصيغة الباركود — كل مجموعة تُطبع كمهمة مستقلة عند الاختلاط */
export function groupLabelItems(items: LabelPrintItem[], fallback: LabelGroupFallback): LabelGroup[] {
  const groups = new Map<string, LabelGroup>()
  for (const item of items) {
    const template = item.template ?? fallback.template
    const size = item.size ?? fallback.size
    const formatPref = item.formatPref ?? fallback.formatPref
    const key = JSON.stringify({ template, size, formatPref })
    const existing = groups.get(key)
    if (existing) existing.items.push(item)
    else groups.set(key, { template, size, formatPref, items: [item] })
  }
  return Array.from(groups.values())
}

/** مجموعة مقاس واحدة لوضع TSPL — القوالب تُرسم داخل مستند كل ملصق مستقل */
function groupLabelItemsBySize(items: LabelPrintItem[], fallbackSize: { widthMm: number; heightMm: number }): Array<{ size: { widthMm: number; heightMm: number }; items: LabelPrintItem[] }> {
  const groups = new Map<string, { size: { widthMm: number; heightMm: number }; items: LabelPrintItem[] }>()
  for (const item of items) {
    const size = item.size ?? fallbackSize
    const key = JSON.stringify(size)
    const existing = groups.get(key)
    if (existing) existing.items.push(item)
    else groups.set(key, { size, items: [item] })
  }
  return Array.from(groups.values())
}

function htmlForGroup(group: LabelGroup): string {
  if (group.items.length === 1) {
    const item = group.items[0]
    return buildLabelSheetHtml(item.data, group.size, item.copies, group.formatPref, group.template)
  }
  return buildMultiLabelSheetHtml(group.items, group.size, group.formatPref, group.template)
}

/**
 * يرسل مهمة طباعة ملصقات بالمسار الصحيح حسب وضع الطابعة المحفوظ:
 * - TSPL الخام: مستند مستقل لكل نسخة، ومهمة لكل مقاس مختلف.
 * - HTML عبر تعريف Windows: مستند واحد يحوي كل النسخ، ويُقسَّم إلى مهمة لكل قالب/مقاس/صيغة.
 */
export async function printLabelItems(items: LabelPrintItem[], opts: LabelPrintOptions): Promise<unknown> {
  // الباركود اختياري: الملصق بلا باركود يُطبع بالاسم والسعر فقط
  const list = (items || []).filter((it) => !!it && !!it.data)
  if (!list.length) throw new Error('لا توجد ملصقات للطباعة')

  let mode: 'tspl' | 'html' = 'tspl'
  try {
    const cfg = (await api.printer.config()) as { labelMode?: string } | undefined
    if (cfg?.labelMode === 'html') mode = 'html'
  } catch {
    // تعذّر قراءة الإعدادات — نستمر بالوضع الافتراضي TSPL
  }

  const fallback: LabelGroupFallback = {
    template: opts.template ?? savedLabelConfig().template,
    size: opts.size,
    formatPref: opts.formatPref ?? 'auto',
  }
  const silent = opts.silent ?? !!opts.printerName

  if (mode === 'html') {
    const groups = groupLabelItems(list, fallback)
    if (groups.length === 1) {
      const group = groups[0]
      return api.printer.printLabel({
        printerName: opts.printerName || undefined,
        silent,
        pageWidthMm: group.size.widthMm,
        pageHeightMm: group.size.heightMm,
        html: htmlForGroup(group),
      })
    }
    // مستند HTML يحمل خط/ألوان/هوامش قالب واحد ومقاساً واحداً، فلا يمكن خلطها في مهمة صامتة واحدة.
    // الطباعة الصامتة على طابعة محددة تسمح بإرسال مهمة لكل مجموعة؛ أما حوار النظام فلا.
    if (!silent) {
      throw new Error(t('المنتجات المحددة تستخدم قوالب ملصقات مختلفة أو مقاسات مختلفة — اختر طابعة ملصقات أولاً لطباعة الدفعة في مهام منفصلة'))
    }
    let last: unknown = undefined
    for (const group of groups) {
      last = await api.printer.printLabel({
        printerName: opts.printerName || undefined,
        silent,
        pageWidthMm: group.size.widthMm,
        pageHeightMm: group.size.heightMm,
        html: htmlForGroup(group),
      })
    }
    return last
  }

  // TSPL: كل مهمة تحمل مقاساً واحداً، لذلك نجمع حسب المقاس ونرسل مهمة لكل مقاس.
  let last: unknown = undefined
  for (const group of groupLabelItemsBySize(list, fallback.size)) {
    last = await api.printer.printLabel({
      printerName: opts.printerName || undefined,
      silent,
      pageWidthMm: group.size.widthMm,
      pageHeightMm: group.size.heightMm,
      labels: group.items.map((it) => ({
        html: buildSingleLabelDocumentHtml(
          it.data,
          group.size,
          it.template ?? fallback.template,
          it.formatPref ?? fallback.formatPref
        ),
        copies: Math.max(1, Math.floor(Number(it.copies) || 1)),
      })),
    })
  }
  return last
}

export interface DirectLabelPrintResult {
  printerUsed: string
  copies: number
  productConfig: ProductLabelConfig | null
}

/**
 * طباعة ملصق مباشرة بلا فتح نافذة إعدادات:
 * تستخدم قالب المنتج إن وُجد وإلا القالب العام، وتطبع صامتة على طابعة الملصقات
 * المحلية. المقاس والنسخ وصيغة الباركود تأتي من إعدادات الملصقات العامة.
 */
export async function printProductLabelDirect(options: {
  productId?: number
  data: LabelData
}): Promise<DirectLabelPrintResult> {
  const settings = useSettingsStore.getState().settings
  const globalConfig = savedLabelConfig(settings)

  let productConfig: ProductLabelConfig | null = null
  const id = Number(options.productId)
  if (Number.isFinite(id) && id > 0) {
    try {
      productConfig = ((await api.products.getLabelConfig(id)) as ProductLabelConfig | null) ?? null
    } catch {
      // القالب التالف أو تعذر قراءته لا يمنع الطباعة — نرجع للقالب العام
      productConfig = null
    }
  }

  const effective = resolveProductLabelConfig(productConfig, globalConfig)
  const invalid = validateLabelInput(effective.size, effective.copies)
  if (invalid) throw new Error(invalid)

  let printerName = ''
  try {
    const cfg = (await api.printer.config()) as { labelName?: string } | undefined
    printerName = String(cfg?.labelName || '')
  } catch {
    // الطباعة تحلّ طابعة الملصقات تلقائياً في العملية الرئيسية
    printerName = ''
  }

  const data: LabelData = {
    ...options.data,
    storeName: options.data.storeName ?? readSetting<string>(settings, 'store_name', ''),
    storePhone: options.data.storePhone ?? readSetting<string>(settings, 'store_phone', ''),
    storeAddress: options.data.storeAddress ?? readSetting<string>(settings, 'store_address', ''),
    currency: options.data.currency ?? readSetting<string>(settings, 'currency', 'دج'),
  }

  await printLabelItems(
    [{
      data,
      copies: effective.copies,
      template: effective.template,
      size: effective.size,
      formatPref: effective.barcodeFormat,
    }],
    {
      size: effective.size,
      formatPref: effective.barcodeFormat,
      template: effective.template,
      printerName,
      silent: true,
    }
  )

  return { printerUsed: printerName, copies: effective.copies, productConfig }
}
