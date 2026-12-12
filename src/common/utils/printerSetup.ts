/**
 * إعداد الطابعات المحلي لكل حاسوب (نقي بلا اعتماد على Electron أو قاعدة البيانات).
 *
 * الفكرة: إعدادات الطابعة تخصّ الجهاز المربوطة به، لا المتجر كله. نقرأ طابعات
 * ويندوز المثبتة، نستنتج نوع كل واحدة (فاتورة أو ملصقات) من اسم التعريف والمنفذ
 * ومقاسات الورق المدعومة، ثم نقترح توزيعًا يحفظه المستخدم محليًا.
 *
 * التصنيف اقتراح لا حكم: الثقة تُعرض للمستخدم ويبقى التعديل بيده.
 */

export type PrinterFamily = 'receipt' | 'label' | 'unknown'
export type PaperWidth = '58mm' | '80mm'
export type InvoicePrintMode = 'escpos' | 'html'
export type LabelPrintMode = 'tspl' | 'html'

export interface PrinterDetail {
  name: string
  isDefault?: boolean
  /** اسم تعريف ويندوز (مثال: Xprinter XP-80C) */
  driverName?: string
  /** منفذ ويندوز (USB001 / IP_...) */
  portName?: string
  /** مقاسات الورق التي يدعمها التعريف */
  paperNames?: string[]
  offline?: boolean
  /** معرّف جهاز PnP الثابت — يبقى صالحًا مهما تغيّر اسم الطابور */
  deviceId?: string
  vid?: string
  pid?: string
  serial?: string
  /** اسم الموديل من قاعدة المعرّفات إن كان معروفًا */
  model?: string
  /** بروتوكول الطباعة المستنتج */
  protocol?: 'escpos' | 'tspl' | 'zpl' | 'unknown'
}

/** جهاز USB من فئة الطابعات كما تعيده أداة التجهيز */
export interface PrinterDevice {
  deviceId: string
  name?: string
  manufacturer?: string
  vid?: string
  pid?: string
  serial?: string
  service?: string
  status?: string
  hasQueue: boolean
  queueName?: string
  portName?: string
  model?: string
  protocol?: 'escpos' | 'tspl' | 'zpl' | 'unknown'
}

export interface PrinterClassification {
  family: PrinterFamily
  confidence: 'high' | 'medium' | 'low'
  suggestedWidth?: PaperWidth
  /** أسباب مختصرة تظهر للمستخدم — تسهّل تصحيح الاقتراح */
  reasons: string[]
}

/** ربط هذا الحاسوب بطابعاته — المصدر الوحيد المعتمد عند الطباعة */
export interface PrinterBinding {
  version: 1
  source: 'seeded' | 'auto' | 'user'
  updatedAt: string
  invoice: { name: string; deviceId?: string; width: PaperWidth; mode: InvoicePrintMode }
  label: { name: string; deviceId?: string; mode: LabelPrintMode; dpi: 203 | 300; gapMm: number }
}

export interface PrinterSetupSuggestion {
  invoiceName: string
  labelName: string
  width: PaperWidth
  invoiceMode: InvoicePrintMode
  labelMode: LabelPrintMode
  /** الاقتراح غير قاطع: طابعتان متشابهتان أو نوع غير معروف */
  ambiguous: boolean
  notes: string[]
}

export interface PrinterConfigLike {
  invoiceName: string
  labelName: string
  invoiceDeviceId?: string
  labelDeviceId?: string
  width: PaperWidth
  mode: InvoicePrintMode
  labelMode: LabelPrintMode
  labelDpi: 203 | 300
  labelGapMm: number
}

// ----------------------------- التصنيف -----------------------------

/** نماذج الملصقات — كلمات تظهر في اسم التعريف أو اسم الطابعة */
const LABEL_KEYWORDS: Array<{ re: RegExp; label: string }> = [
  { re: /\btsc\b/, label: 'تعريف TSC' },
  { re: /\bzebra\b/, label: 'Zebra' },
  { re: /\bgodex\b/, label: 'Godex' },
  { re: /\bargox\b/, label: 'Argox' },
  { re: /\bpostek\b/, label: 'Postek' },
  { re: /\bgprinter\b/, label: 'Gprinter' },
  { re: /\bhprt\b/, label: 'HPRT' },
  { re: /\bxp-[2-6]\d{2}/, label: 'Xprinter ملصقات' },
  { re: /\bzd\d{3}\b|\bzd-?\d{3}/, label: 'Zebra ZD' },
  { re: /\bg[kx]\d{3}\b/, label: 'Zebra GK/GX' },
  { re: /\bdt4\d{2}\b/, label: 'Zebra DT' },
  { re: /\blabel\b|\betiquette\b|\betiq\b|\bsticker\b/, label: 'اسم يدل على الملصقات' },
  { re: /\bbarcode\b|\bbar-?code\b/, label: 'اسم يدل على الباركود' },
  { re: /\bthermal transfer\b/, label: 'طباعة حرارية بالنقل' },
]

/** نماذج الفواتير — كلمات دقيقة لا تتعارض مع «Postek» أو «POS printer» فقط */
const RECEIPT_KEYWORDS: Array<{ re: RegExp; label: string }> = [
  { re: /\breceipt\b|\bticket\b/, label: 'اسم يدل على الفاتورة' },
  { re: /\bcaisse\b|\bfacture\b|\bfatura\b|\bcash register\b/, label: 'اسم يدل على الصندوق' },
  { re: /\bpos\b|\bpos[- _]?printer\b/, label: 'طابعة نقطة بيع' },
  { re: /\bxp-?5\d|\bxp-?8\d|\bxp-?9\d/, label: 'Xprinter فاتورة' },
  { re: /\bxp-[a-z]\d{3}/, label: 'Xprinter فاتورة' },
  { re: /\btm-[tum]|\bepson tm\b/, label: 'Epson TM' },
  { re: /\brp-?5\d|\brp-?8\d|\brongta\b/, label: 'Rongta فاتورة' },
  { re: /\bsrp-?\d{2,3}\b|\bbixolon\b/, label: 'Bixolon' },
  { re: /\bstar (?:tsp|micronics)\b/, label: 'Star' },
  { re: /\bthermal receipt\b/, label: 'فاتورة حرارية' },
]

function normalizeText(value?: string | null): string {
  return String(value ?? '')
    .toLowerCase()
    .replace(/[×*]/g, 'x')
    .replace(/\s+/g, ' ')
    .trim()
}

/** يعيد عرض الورق بالمليمتر إن كان الاسم يحمل مقاسًا مفهومًا */
function parsePaperSize(raw: string): { widthMm: number; heightMm: number } | null {
  const text = normalizeText(raw)
  // «58(48) x 210» و«80 x 297» و«40 x 30» و«100x150»
  const match = text.match(/(\d{2,3})(?:[.,]\d+)?\s*(?:\([^)]*\))?\s*(?:mm)?\s*x\s*(\d{2,4})(?:[.,]\d+)?/)
  if (!match) return null
  const widthMm = Number(match[1])
  const heightMm = Number(match[2])
  if (!Number.isFinite(widthMm) || !Number.isFinite(heightMm) || widthMm <= 0 || heightMm <= 0) {
    return null
  }
  return { widthMm, heightMm }
}

/**
 * تصنيف طابعة واحدة إلى فاتورة أو ملصقات.
 * يعتمد على اسم التعريف أولًا (إشارة قوية)، ثم مقاسات الورق المدعومة.
 */
export function classifyPrinter(printer: PrinterDetail): PrinterClassification {
  const text = normalizeText([printer.name, printer.driverName].filter(Boolean).join(' '))
  const reasons: string[] = []
  let receiptScore = 0
  let labelScore = 0

  for (const kw of LABEL_KEYWORDS) {
    if (kw.re.test(text)) {
      labelScore += 3
      reasons.push(kw.label)
    }
  }
  for (const kw of RECEIPT_KEYWORDS) {
    if (kw.re.test(text)) {
      receiptScore += 3
      reasons.push(kw.label)
    }
  }

  let width: PaperWidth | undefined
  const widths = new Set<PaperWidth>()
  let labelPaper = 0
  let receiptPaper = 0
  for (const paper of printer.paperNames ?? []) {
    const name = normalizeText(paper)
    if (/\blabel\b|\betiquette\b|\bsticker\b/.test(name)) labelPaper += 2
    if (/\breceipt\b|\broll\b|\bticket\b/.test(name)) receiptPaper += 1
    const size = parsePaperSize(name)
    if (!size) continue
    // مقاس ملصق نموذجي: صغير في البعدين
    if (size.widthMm >= 25 && size.widthMm <= 120 && size.heightMm >= 15 && size.heightMm <= 160) {
      labelPaper += 2
    }
    // بكرة فاتورة: عرض 58/76/80 مم وطول كبير
    if (size.widthMm >= 56 && size.widthMm <= 82 && size.heightMm >= 150) {
      receiptPaper += 2
      if (size.widthMm <= 62) widths.add('58mm')
      else widths.add('80mm')
    }
  }

  labelScore += labelPaper
  receiptScore += receiptPaper
  if (labelPaper > 0) reasons.push('مقاسات ورق ملصقات')
  if (receiptPaper > 0) reasons.push('بكرة ورق فاتورة')
  if (widths.size === 1) width = Array.from(widths)[0]
  else if (widths.size > 1) width = '80mm'

  let family: PrinterFamily = 'unknown'
  let confidence: PrinterClassification['confidence'] = 'low'
  const lead = Math.abs(labelScore - receiptScore)
  if (labelScore > receiptScore && labelScore >= 2) {
    family = 'label'
    confidence = lead >= 3 ? 'high' : 'medium'
  } else if (receiptScore > labelScore && receiptScore >= 2) {
    family = 'receipt'
    confidence = lead >= 3 ? 'high' : 'medium'
  } else if (labelScore > 0 || receiptScore > 0) {
    // إشارات متعادلة أو ضعيفة — لا نخمّن
    family = 'unknown'
    confidence = 'low'
  }

  if (reasons.length === 0) reasons.push('لم نجد إشارة واضحة في التعريف أو مقاسات الورق')

  return { family, confidence, suggestedWidth: width, reasons }
}

// ----------------------------- الاقتراح -----------------------------

function isPaperWidth(value: unknown): value is PaperWidth {
  return value === '58mm' || value === '80mm'
}

/** طابعات وهمية لا تصلح للفاتورة ولا للملصقات — تُعرض ولا تُقترح */
function isVirtualPrinter(printer: PrinterDetail): boolean {
  const text = normalizeText(`${printer.name} ${printer.driverName ?? ''} ${printer.portName ?? ''}`)
  return /microsoft (print to pdf|xps|shared fax|software printer)|onenote|portprompt:|shrfax:|\bfax\b/.test(text)
}

/** هل الطابوران يخرجان من المنفذ نفسه؟ عندها غالبًا الجهاز نفسه بوصفين */
function sharesPort(a: PrinterDetail, b: PrinterDetail): boolean {
  const pa = normalizeText(a.portName ?? '')
  const pb = normalizeText(b.portName ?? '')
  return !!pa && !!pb && pa === pb
}

/**
 * يقترح توزيع الطابعات على الدورين.
 * - طابعة واحدة: تخدم الدورين (تنبيه واضح).
 * - طابعتان: الفاتورة لأقرب مرشح فاتورة، والملصقات لأقرب مرشح ملصقات
 *   لا يشارك طابعة الفاتورة منفذها (كي لا يذهب الملصق لطابور الفاتورة نفسه).
 * - عند التعادل أو الغموض: نضع الافتراضية للفاتورة، ونترك الباقي للتأكيد.
 * تُستثنى طابعات PDF/Fax/OneNote الوهمية من الاقتراح.
 */
export function suggestSetup(printers: PrinterDetail[]): PrinterSetupSuggestion | null {
  const physical = (printers ?? []).filter(
    (p) => !!p && !!String(p.name || '').trim() && !isVirtualPrinter(p)
  )
  if (physical.length === 0) return null

  const classified = physical.map((p) => ({ printer: p, cls: classifyPrinter(p) }))
  const notes: string[] = []

  if (physical.length === 1) {
    const only = classified[0]
    const isLabel = only.cls.family === 'label'
    notes.push('طابعة واحدة فقط متصلة — ستُستخدم للفاتورة والملصقات معًا')
    return {
      invoiceName: only.printer.name,
      labelName: only.printer.name,
      width: only.cls.suggestedWidth ?? '80mm',
      invoiceMode: isLabel ? 'html' : 'escpos',
      labelMode: isLabel ? 'tspl' : 'html',
      ambiguous: false,
      notes,
    }
  }

  const receiptCandidates = classified.filter((x) => x.cls.family === 'receipt')
  const labelCandidates = classified.filter((x) => x.cls.family === 'label')
  const defaultPrinter = physical.find((p) => p.isDefault)

  const receiptBest = receiptCandidates[0]?.printer ?? defaultPrinter ?? physical[0]
  // نستبعد أي مرشح ملصقات يشارك طابعة الفاتورة منفذها (جهاز واحد بوصفين)
  const labelBest =
    labelCandidates.find((x) => x.printer.name !== receiptBest.name && !sharesPort(x.printer, receiptBest))?.printer ??
    labelCandidates.find((x) => x.printer.name !== receiptBest.name)?.printer ??
    classified.find((x) => x.printer.name !== receiptBest.name && !sharesPort(x.printer, receiptBest))?.printer ??
    classified.find((x) => x.printer.name !== receiptBest.name)?.printer ??
    receiptBest

  const ambiguous = labelCandidates.length === 0 && receiptCandidates.length === 0
  if (ambiguous) {
    notes.push('لم نتعرف على نوع الطابعتين — راجع التوزيع وعدّله إن لزم')
  } else if (labelCandidates.length === 0) {
    notes.push('لم نجد طابعة ملصقات واضحة — قد تحتاج لاختيارها يدويًا')
  } else if (receiptCandidates.length === 0) {
    notes.push('لم نجد طابعة فاتورة واضحة — قد تحتاج لاختيارها يدويًا')
  }

  const samePrinter = receiptBest.name === labelBest.name
  if (samePrinter) {
    notes.push('الطابعة نفسها ستخدم الفاتورة والملصقات — تأكد من دعمها للمقاسين')
  }

  const receiptCls = classifyPrinter(receiptBest)
  const labelCls = classifyPrinter(labelBest)
  const labelIsReceipt = labelCls.family === 'receipt'

  return {
    invoiceName: receiptBest.name,
    labelName: labelBest.name,
    width: receiptCls.suggestedWidth ?? '80mm',
    // طابعة الملصقات لا تفهم ESC/POS عادة، والعكس صحيح
    invoiceMode: receiptCls.family === 'label' ? 'html' : 'escpos',
    labelMode: labelIsReceipt ? 'html' : 'tspl',
    ambiguous,
    notes,
  }
}

// ----------------------------- الربط المحلي -----------------------------

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  const n = Number(value)
  if (!Number.isFinite(n)) return fallback
  return Math.max(min, Math.min(max, n))
}

function cleanName(value: unknown): string {
  return String(value ?? '').trim().slice(0, 200)
}

/** يتحقق من ملف الربط المحلي ويعيد نسخة مطبّعة، أو null إن كان تالفًا */
export function normalizePrinterBinding(raw: unknown): PrinterBinding | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const invoice = (r.invoice || {}) as Record<string, unknown>
  const label = (r.label || {}) as Record<string, unknown>
  const invoiceName = cleanName(invoice.name)
  const labelName = cleanName(label.name)
  if (!invoiceName && !labelName) return null
  if (Number(r.version) !== 1) return null

  const source = r.source === 'seeded' || r.source === 'auto' || r.source === 'user' ? r.source : 'user'
  const invoiceDeviceId = cleanName(invoice.deviceId)
  const labelDeviceId = cleanName(label.deviceId)
  return {
    version: 1,
    source,
    updatedAt: typeof r.updatedAt === 'string' && r.updatedAt ? r.updatedAt : new Date().toISOString(),
    invoice: {
      name: invoiceName,
      ...(invoiceDeviceId ? { deviceId: invoiceDeviceId } : {}),
      width: isPaperWidth(invoice.width) ? invoice.width : '80mm',
      mode: invoice.mode === 'html' ? 'html' : 'escpos',
    },
    label: {
      name: labelName,
      ...(labelDeviceId ? { deviceId: labelDeviceId } : {}),
      mode: label.mode === 'html' ? 'html' : 'tspl',
      dpi: Number(label.dpi) === 300 ? 300 : 203,
      gapMm: clampNumber(label.gapMm, 0, 10, 2),
    },
  }
}

export function bindingToConfig(binding: PrinterBinding): PrinterConfigLike {
  return {
    invoiceName: binding.invoice.name,
    labelName: binding.label.name,
    ...(binding.invoice.deviceId ? { invoiceDeviceId: binding.invoice.deviceId } : {}),
    ...(binding.label.deviceId ? { labelDeviceId: binding.label.deviceId } : {}),
    width: binding.invoice.width,
    mode: binding.invoice.mode,
    labelMode: binding.label.mode,
    labelDpi: binding.label.dpi,
    labelGapMm: binding.label.gapMm,
  }
}

/** يبني ربطًا محليًا من إعدادات المتجر المشتركة (نسخة أولية عند أول تشغيل) */
export function bindingFromSettings(merged: Record<string, unknown>, source: PrinterBinding['source'] = 'seeded'): PrinterBinding {
  const width = merged.printer_width === '58mm' ? '58mm' : '80mm'
  return {
    version: 1,
    source,
    updatedAt: new Date().toISOString(),
    invoice: {
      name: cleanName(merged.printer_name),
      width,
      mode: merged.printer_mode === 'html' ? 'html' : 'escpos',
    },
    label: {
      name: cleanName(merged.printer_label_name),
      mode: merged.printer_label_mode === 'html' ? 'html' : 'tspl',
      dpi: Number(merged.printer_label_dpi) === 300 ? 300 : 203,
      gapMm: clampNumber(merged.printer_label_gap, 0, 10, 2),
    },
  }
}

/** البحث عن طابعة بالاسم دون حساسية لحالة الأحرف، وإرجاع الاسم الرسمي */
export function findInstalledPrinter(name: string, printers: Array<{ name: string }>): string {
  const wanted = cleanName(name).toLowerCase()
  if (!wanted) return ''
  const found = printers.find((p) => String(p.name || '').trim().toLowerCase() === wanted)
  return found ? found.name : ''
}

/**
 * دمج قائمتَي طابعات من مصدرين مختلفين (أداة الويندوز + كشف النظام).
 * الاسم مفتاح الدمج بلا حساسية لحالة الأحرف؛ الأولوية للقائمة الأساسية
 * لأنها تحمل تفاصيل أدقّ (المنفذ، مقاسات الورق، معرّف الجهاز).
 * الهدف: ألا تختفي طابعة يراها ويندوز لأن أحد المصدرين تعطّل أو تأخر.
 */
export function mergePrinterLists(primary: PrinterDetail[], extra: PrinterDetail[]): PrinterDetail[] {
  const out: PrinterDetail[] = []
  const known = new Set<string>()
  for (const printer of [...(primary ?? []), ...(extra ?? [])]) {
    const key = String(printer?.name ?? '').trim().toLowerCase()
    if (!key || known.has(key)) continue
    known.add(key)
    out.push(printer)
  }
  return out
}

export type RolePrinterSource = 'explicit' | 'binding' | 'settings' | 'suggestion' | 'none'

export interface RolePrinterChoice {
  name: string
  source: RolePrinterSource
}

/** يبحث عن طابعة بمعرّف الجهاز الثابت (أدقّ من الاسم) */
export function findPrinterByDeviceId(
  deviceId: string | undefined,
  printers: Array<{ name: string; deviceId?: string }>
): string {
  const wanted = String(deviceId ?? '').trim().toLowerCase()
  if (!wanted) return ''
  const found = printers.find((p) => String(p.deviceId ?? '').trim().toLowerCase() === wanted)
  return found ? found.name : ''
}

/**
 * اختيار طابعة الدور بترتيب واضح:
 * اختيار صريح من نافذة الطباعة ← الربط المحلي ← الإعدادات المشتركة (توافق خلفي)
 * ← الاقتراح التلقائي.
 * يفضّل معرّف الجهاز الثابت على الاسم لأنه لا ينكسر عند إعادة التسمية،
 * وكل اسم لا يوجد في طابعات الجهاز يُتجاهل فلا تفشل الطباعة باسم جهاز آخر.
 */
export function chooseRolePrinter(
  role: 'invoice' | 'label',
  args: {
    explicitName?: string
    explicitDeviceId?: string
    bindingName?: string
    bindingDeviceId?: string
    settingsName?: string
    printers: Array<{ name: string; deviceId?: string }>
    suggestion?: PrinterSetupSuggestion | null
  }
): RolePrinterChoice {
  const explicitByDevice = findPrinterByDeviceId(args.explicitDeviceId, args.printers)
  if (explicitByDevice) return { name: explicitByDevice, source: 'explicit' }

  const explicit = findInstalledPrinter(args.explicitName ?? '', args.printers)
  if (explicit) return { name: explicit, source: 'explicit' }

  const bindingByDevice = findPrinterByDeviceId(args.bindingDeviceId, args.printers)
  if (bindingByDevice) return { name: bindingByDevice, source: 'binding' }

  const fromBinding = findInstalledPrinter(args.bindingName ?? '', args.printers)
  if (fromBinding) return { name: fromBinding, source: 'binding' }

  const fromSettings = findInstalledPrinter(args.settingsName ?? '', args.printers)
  if (fromSettings) return { name: fromSettings, source: 'settings' }

  const suggested = args.suggestion
    ? findInstalledPrinter(role === 'invoice' ? args.suggestion.invoiceName : args.suggestion.labelName, args.printers)
    : ''
  if (suggested) return { name: suggested, source: 'suggestion' }

  return { name: '', source: 'none' }
}
