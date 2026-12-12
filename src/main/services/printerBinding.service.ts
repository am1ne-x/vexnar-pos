import { app } from 'electron'
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'fs'
import { dirname, join } from 'path'
import {
  bindingFromSettings,
  bindingToConfig,
  chooseRolePrinter,
  findInstalledPrinter,
  normalizePrinterBinding,
  suggestSetup,
  type PrinterBinding,
  type PrinterConfigLike,
  type PrinterDetail,
  type RolePrinterChoice,
} from '../../common/utils/printerSetup'
import { getPrinterDetails, getPrinters } from './printer.service'

/**
 * ربط الطابعات بالجهاز — المصدر الوحيد المعتمد عند الطباعة.
 *
 * - يُحفظ محليًا في ملف داخل بيانات المستخدم، لا في قاعدة البيانات المشتركة،
 *   لأن جهازي المحل قد تكون لهما طابعات مختلفة.
 * - عند أول تشغيل تُنسخ الإعدادات المشتركة القديمة مرة واحدة (نسخة أولية).
 * - أي حفظ للإعدادات من الواجهة يُعكس على الملف المحلي للجهاز الحالي فقط.
 */

const CONFIG_TTL_MS = 5000
let configCache: { at: number; cfg: PrinterConfigLike } | null = null

const EMPTY_CONFIG: PrinterConfigLike = {
  invoiceName: '',
  labelName: '',
  width: '80mm',
  mode: 'escpos',
  labelMode: 'tspl',
  labelDpi: 203,
  labelGapMm: 2,
}

function bindingFile(): string {
  return join(app.getPath('userData'), 'printers.local.json')
}

export function invalidatePrinterConfigCache(): void {
  configCache = null
}

/** قراءة الملف المحلي كما هو — لا يُنشأ إن لم يوجد */
export function readPrinterBinding(): PrinterBinding | null {
  try {
    const file = bindingFile()
    if (!existsSync(file)) return null
    const raw = JSON.parse(readFileSync(file, 'utf-8')) as unknown
    return normalizePrinterBinding(raw)
  } catch {
    return null
  }
}

function writePrinterBinding(binding: PrinterBinding): void {
  try {
    const file = bindingFile()
    mkdirSync(dirname(file), { recursive: true })
    const tmp = `${file}.tmp`
    writeFileSync(tmp, JSON.stringify(binding, null, 2), 'utf-8')
    renameSync(tmp, file)
  } catch {
    /* فشل الكتابة لا يجب أن يمنع الطباعة — نكمل بالنسخة في الذاكرة */
  } finally {
    invalidatePrinterConfigCache()
  }
}

function removePrinterBinding(): void {
  try {
    const file = bindingFile()
    if (existsSync(file)) unlinkSync(file)
  } catch {
    /* تجاهل */
  } finally {
    invalidatePrinterConfigCache()
  }
}

/** يقرأ ربط الجهاز، وينسخ الإعدادات المشتركة مرة واحدة عند أول استخدام */
export function ensurePrinterBinding(merged: Record<string, unknown>): PrinterBinding {
  const existing = readPrinterBinding()
  if (existing) return existing
  const seeded = bindingFromSettings(merged, 'seeded')
  if (seeded.invoice.name || seeded.label.name) writePrinterBinding(seeded)
  return seeded
}

/** الإعداد الفعّال للطابعات على هذا الجهاز (محلي أولًا، ثم نسخة أولية من الإعدادات) */
export function getEffectivePrinterConfig(merged: Record<string, unknown>, force = false): PrinterConfigLike {
  if (!force && configCache && Date.now() - configCache.at < CONFIG_TTL_MS) return configCache.cfg
  const cfg = bindingToConfig(ensurePrinterBinding(merged))
  configCache = { at: Date.now(), cfg }
  return cfg
}

function patchValue(data: Record<string, unknown>, snake: string, camel: string): unknown {
  if (data[snake] !== undefined) return data[snake]
  if (data[camel] !== undefined) return data[camel]
  return undefined
}

/**
 * يعكس حقول الطابعة المحفوظة من الواجهة إلى الملف المحلي.
 * يُستدعى بعد نجاح حفظ الإعدادات، فلا يغيّر أجهزة المحل الأخرى.
 */
export function mirrorPrinterSettings(data: Record<string, unknown>, merged: Record<string, unknown>): void {
  const touched =
    data.printer_name !== undefined ||
    data.printerName !== undefined ||
    data.printer_width !== undefined ||
    data.printerWidth !== undefined ||
    data.printer_mode !== undefined ||
    data.printerMode !== undefined ||
    data.printer_label_name !== undefined ||
    data.printerLabelName !== undefined ||
    data.printer_label_mode !== undefined ||
    data.printerLabelMode !== undefined ||
    data.printer_label_dpi !== undefined ||
    data.printerLabelDpi !== undefined ||
    data.printer_label_gap !== undefined ||
    data.printerLabelGap !== undefined
  if (!touched) return

  const current = readPrinterBinding() ?? bindingFromSettings(merged)
  const next: Record<string, unknown> = {
    version: 1,
    source: 'user',
    updatedAt: new Date().toISOString(),
    invoice: { ...current.invoice },
    label: { ...current.label },
  }
  const invoice = next.invoice as Record<string, unknown>
  const label = next.label as Record<string, unknown>

  const name = patchValue(data, 'printer_name', 'printerName')
  const width = patchValue(data, 'printer_width', 'printerWidth')
  const mode = patchValue(data, 'printer_mode', 'printerMode')
  if (name !== undefined) {
    const changed = String(name ?? '').trim().toLowerCase() !== String(invoice.name ?? '').trim().toLowerCase()
    invoice.name = name
    if (changed) delete invoice.deviceId
  }
  if (width !== undefined) invoice.width = width
  if (mode !== undefined) invoice.mode = mode

  const labelName = patchValue(data, 'printer_label_name', 'printerLabelName')
  const labelMode = patchValue(data, 'printer_label_mode', 'printerLabelMode')
  const labelDpi = patchValue(data, 'printer_label_dpi', 'printerLabelDpi')
  const labelGap = patchValue(data, 'printer_label_gap', 'printerLabelGap')
  if (labelName !== undefined) {
    const changed = String(labelName ?? '').trim().toLowerCase() !== String(label.name ?? '').trim().toLowerCase()
    label.name = labelName
    if (changed) delete label.deviceId
  }
  if (labelMode !== undefined) label.mode = labelMode
  if (labelDpi !== undefined) label.dpi = labelDpi
  if (labelGap !== undefined) label.gapMm = labelGap

  const normalized = normalizePrinterBinding(next)
  if (!normalized) {
    removePrinterBinding()
    return
  }
  writePrinterBinding(normalized)
}

/**
 * حفظ إعداد الطابعات المعتمد من بطاقة الكشف (تأكيد المستخدم).
 * يقبل حقولًا جزئية ويترك الباقي كما هو.
 */
export function savePrinterSetup(
  patch: {
    invoiceName?: string
    invoiceDeviceId?: string
    labelName?: string
    labelDeviceId?: string
    width?: string
    invoiceMode?: string
    labelMode?: string
    labelDpi?: number
    labelGapMm?: number
  },
  merged: Record<string, unknown>
): PrinterConfigLike {
  const current = readPrinterBinding() ?? bindingFromSettings(merged)
  const next: Record<string, unknown> = {
    version: 1,
    source: 'user',
    updatedAt: new Date().toISOString(),
    invoice: { ...current.invoice },
    label: { ...current.label },
  }
  const invoice = next.invoice as Record<string, unknown>
  const label = next.label as Record<string, unknown>
  if (patch.invoiceName !== undefined) {
    const changed = String(patch.invoiceName).trim().toLowerCase() !== String(invoice.name ?? '').trim().toLowerCase()
    invoice.name = patch.invoiceName
    // اسم جديد بلا معرّف جهاز يُبطل الربط القديم حتى لا يُحلّ جهاز سابق
    if (!patch.invoiceDeviceId && changed) delete invoice.deviceId
  }
  if (patch.invoiceDeviceId) invoice.deviceId = patch.invoiceDeviceId
  if (patch.labelName !== undefined) {
    const changed = String(patch.labelName).trim().toLowerCase() !== String(label.name ?? '').trim().toLowerCase()
    label.name = patch.labelName
    if (!patch.labelDeviceId && changed) delete label.deviceId
  }
  if (patch.labelDeviceId) label.deviceId = patch.labelDeviceId
  if (patch.width !== undefined) invoice.width = patch.width
  if (patch.invoiceMode !== undefined) invoice.mode = patch.invoiceMode
  if (patch.labelMode !== undefined) label.mode = patch.labelMode
  if (patch.labelDpi !== undefined) label.dpi = patch.labelDpi
  if (patch.labelGapMm !== undefined) label.gapMm = patch.labelGapMm

  const normalized = normalizePrinterBinding(next)
  if (!normalized) {
    removePrinterBinding()
    return EMPTY_CONFIG
  }
  writePrinterBinding(normalized)
  return bindingToConfig(normalized)
}

/** يُثبّت اسمًا حُلّ من كشف أو إعدادات مشتركة في الملف المحلي */
function rememberResolved(
  role: 'invoice' | 'label',
  name: string,
  suggestion: ReturnType<typeof suggestSetup>,
  merged: Record<string, unknown>
): PrinterBinding {
  const current = ensurePrinterBinding(merged)
  const next: PrinterBinding = {
    version: 1,
    source: 'auto',
    updatedAt: new Date().toISOString(),
    invoice: { ...current.invoice },
    label: { ...current.label },
  }
  if (role === 'invoice') {
    next.invoice.name = name
    if (suggestion) {
      next.invoice.width = suggestion.width
      next.invoice.mode = suggestion.invoiceMode
    }
  } else {
    next.label.name = name
    if (suggestion) next.label.mode = suggestion.labelMode
  }
  writePrinterBinding(next)
  return next
}

/**
 * يحل طابعة الدور فعليًا على هذا الجهاز:
 * صريح ← محلي ← مشترك ← كشف تلقائي (ويُحفظ لتفادي التكرار).
 * لا يفشل إن كان الاسم المحفوظ يخص جهازًا آخر.
 */
export async function resolveRolePrinter(
  role: 'invoice' | 'label',
  explicitName: string,
  merged: Record<string, unknown>
): Promise<{ name: string; source: RolePrinterChoice['source']; binding: PrinterBinding }> {
  const binding = ensurePrinterBinding(merged)
  // التفاصيل تحمل معرّف الجهاز الثابت، فيُحلّ الربط حتى لو تغيّر اسم الطابور
  const installed = await getPrinterDetails().catch(() => [] as PrinterDetail[])

  const base = chooseRolePrinter(role, {
    explicitName,
    bindingName: role === 'invoice' ? binding.invoice.name : binding.label.name,
    bindingDeviceId: role === 'invoice' ? binding.invoice.deviceId : binding.label.deviceId,
    settingsName: String((role === 'invoice' ? merged.printer_name : merged.printer_label_name) ?? ''),
    printers: installed,
  })
  if (base.name) {
    if (base.source === 'settings') {
      const updated = rememberResolved(role, base.name, null, merged)
      return { name: base.name, source: base.source, binding: updated }
    }
    return { name: base.name, source: base.source, binding }
  }

  // الاسم المحفوظ غير موجود على هذا الجهاز — نكشف الطابعات المتصلة ونقترح
  const details: PrinterDetail[] = await getPrinterDetails().catch(() => [])
  const suggestion = suggestSetup(details)
  const choice = chooseRolePrinter(role, {
    explicitName,
    bindingName: '',
    settingsName: '',
    printers: details,
    suggestion,
  })
  if (choice.name) {
    const updated = rememberResolved(role, choice.name, suggestion, merged)
    return { name: choice.name, source: choice.source, binding: updated }
  }
  return { name: '', source: 'none', binding }
}

/** لأغراض الاختبار والتشخيص: هل الاسم موجود على هذا الجهاز؟ */
export function isPrinterInstalled(name: string, printers: Array<{ name: string }>): boolean {
  return !!findInstalledPrinter(name, printers)
}
