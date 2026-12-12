import { app, ipcMain, shell } from 'electron'
import { writeFileSync } from 'fs'
import { join } from 'path'
import {
  getPrinters,
  getPrinterSnapshot,
  printInvoice,
  printLabelHtml,
} from '../services/printer.service'
import { openCashDrawer, printReceiptRaw, sendRawToPrinter } from '../services/escapos.service'
import { printLabelsTspl, type LabelJobItem } from '../services/labelRaw.service'
import {
  getEffectivePrinterConfig,
  resolveRolePrinter,
  savePrinterSetup,
} from '../services/printerBinding.service'
import { devicesNeedingSetup } from '../../common/utils/printerProvision'
import { provisionDevice } from '../services/printerProvision.service'
import { diagnosePrinters, isPrinterAgentAvailable } from '../services/printerAgent.service'
import { classifyPrinter, findInstalledPrinter, suggestSetup, type PrinterConfigLike } from '../../common/utils/printerSetup'
import * as settingsService from '../../server/modules/settings/settings.service'
import type { PrintInvoiceData } from '../../server/utils/printing'
import { parseInvoiceHeaderFields, type InvoiceHeaderField } from '../../common/utils/invoiceFields'
import { normalizeInvoiceTemplate } from '../../common/utils/invoiceTemplate'
import { normalizeLocale, type Locale } from '../../common/i18n'

/**
 * قنوات الطباعة الفعلية (طابعات Windows المثبتة)
 * - الطابعة تُحل من ربط هذا الجهاز المحلي أولًا، لا من اسم محفوظ في قاعدة مشتركة.
 *   فحاسوبان في محل واحد قد تكون لهما طابعات مختلفة.
 * - الفاتورة: طابعة الدور «invoice» — خام ESC/POS أو HTML حسب الإعداد
 * - الملصقات: طابعة الدور «label» — TSPL خام أو HTML
 * @see src/main/services/printerBinding.service.ts
 * @see src/main/services/printer.service.ts
 * @see src/main/services/escapos.service.ts
 */

export type PrinterConfig = PrinterConfigLike


function toPositiveNumber(v: unknown, max = 1000): number | undefined {
  const n = Number(v)
  return Number.isFinite(n) && n > 0 && n <= max ? n : undefined
}

function str(v: unknown): string {
  return typeof v === 'string' ? v.trim() : ''
}

async function readMergedSettings(): Promise<Record<string, unknown>> {
  try {
    const s = (await settingsService.getSettings()) as { merged?: Record<string, unknown> }
    return (s?.merged || {}) as Record<string, unknown>
  } catch {
    return {}
  }
}

/** بايتات اختبار ESC/POS: نص إنجليزي فقط حتى لا يعتمد على صفحة ترميز عربية */
function buildReceiptTestBytes(): Buffer {
  const stamp = new Date().toISOString().replace('T', ' ').slice(0, 19)
  const text = ['VEXNAR TEST', 'RECEIPT PRINTER', 'OK', stamp, ''].join('\n')
  return Buffer.concat([
    Buffer.from([0x1b, 0x40]), // ESC @
    Buffer.from(text, 'ascii'),
    Buffer.from([0x1b, 0x64, 0x04]), // تغذية
    Buffer.from([0x1d, 0x56, 0x42, 0x00]), // قص جزئي
  ])
}

/** بايتات اختبار TSPL: ملصق صغير 50×30mm */
function buildLabelTestBytes(): Buffer {
  const stamp = new Date().toISOString().replace('T', ' ').slice(0, 16)
  const tspl = [
    'SIZE 50 mm,30 mm',
    'GAP 2 mm,0',
    'CLS',
    'TEXT 20,20,"3",0,1,1,"VEXNAR TEST"',
    'TEXT 20,60,"2",0,1,1,"LABEL PRINTER OK"',
    `TEXT 20,90,"1",0,1,1,"${stamp}"`,
    'PRINT 1,1',
    '',
  ].join('\r\n')
  return Buffer.from(tspl, 'ascii')
}

/**
 * يحل طابعة الدور على هذا الجهاز أو يشرح السبب.
 * الاسم الصريح يُقبل فقط إن كان مثبتًا فعلًا؛ وإلا نرجع لربط الجهاز
 * بدل الفشل باسم طابعة محفوظ من جهاز آخر.
 */
async function resolvePrinterOrThrow(
  role: 'invoice' | 'label',
  explicitName: string,
  merged: Record<string, unknown>
): Promise<string> {
  const { name } = await resolveRolePrinter(role, explicitName, merged)
  if (name) return name
  const printers = await getPrinters().catch(() => [])
  if (printers.length === 0) throw new Error('لا توجد طابعات مثبتة في Windows — ثبّت الطابعة أولاً')
  throw new Error(
    role === 'invoice'
      ? 'لم نجد طابعة فاتورة على هذا الجهاز — اخترها من الإعدادات ← الفاتورة والطباعة'
      : 'لم نجد طابعة ملصقات على هذا الجهاز — اخترها من الإعدادات ← الفاتورة والطباعة'
  )
}

export function registerPrinterIpc(): void {
  /** force=true يتجاوز كاش الخدمة — تستخدمه واجهة الإعدادات عند التحديث اليدوي/الدوري */
  ipcMain.handle('printer:list', async (_e, force?: unknown) => getPrinters(force === true))

  /**
   * إعدادات الطابعات المحفوظة — تقرأها الواجهة لتحديد الطابعة المناسبة.
   * إن كان الدور المحفوظ غير موجود على هذا الجهاز نحلّه تلقائيًا هنا،
   * حتى تبني الواجهة مهمة الملصق بالوضع الصحيح (TSPL أو HTML) قبل الطباعة.
   */
  ipcMain.handle('printer:config', async () => {
    const merged = await readMergedSettings()
    let cfg = getEffectivePrinterConfig(merged)
    const installed = await getPrinters().catch(() => [])
    if (installed.length > 0) {
      const invoiceMissing = !findInstalledPrinter(cfg.invoiceName, installed)
      const labelMissing = !findInstalledPrinter(cfg.labelName, installed)
      if (invoiceMissing) {
        await resolveRolePrinter('invoice', '', merged)
        cfg = getEffectivePrinterConfig(merged, true)
      }
      if (labelMissing) {
        await resolveRolePrinter('label', '', merged)
        cfg = getEffectivePrinterConfig(merged, true)
      }
    }
    return cfg
  })

  /**
   * كشف الطابعات المتصلة بهذا الجهاز مع نوع كل واحدة والاقتراح.
   * يعيد أيضًا أجهزة USB التي لم يُنشأ لها طابور بعد (تحتاج تجهيزًا).
   * يُستدعى من بطاقة الإعدادات فقط، لا من مسار الطباعة الساخن.
   */
  ipcMain.handle('printer:discover', async () => {
    const merged = await readMergedSettings()
    const snapshot = await getPrinterSnapshot(true).catch(() => ({
      printers: [],
      devices: [],
      agentAvailable: false,
    }))
    const printers = snapshot.printers
    return {
      printers: printers.map((p) => ({ ...p, classification: classifyPrinter(p) })),
      devices: snapshot.devices,
      needsSetup: devicesNeedingSetup(snapshot.devices),
      agentAvailable: snapshot.agentAvailable ?? isPrinterAgentAvailable(),
      suggestion: suggestSetup(printers),
      config: getEffectivePrinterConfig(merged, true),
    }
  })

  /** تجهيز طابعة USB موصولة بلا طابور ويندوز (نافذة صلاحيات مرة واحدة) */
  ipcMain.handle('printer:provision', async (_e, payload: unknown) => {
    const p = (payload || {}) as Record<string, unknown>
    const deviceId = str(p.deviceId)
    if (!deviceId) throw new Error('لم يُحدَّد جهاز الطابعة')
    const result = await provisionDevice(deviceId)
    // نعيد الكشف بعد التجهيز حتى يظهر الطابور الجديد في نفس النافذة
    const snapshot = await getPrinterSnapshot(true).catch(() => ({
      printers: [],
      devices: [],
      agentAvailable: false,
    }))

    // تعيين الدور تلقائيًا بعد التجًهيز: ESC/POS فاتورة، TSPL/ZPL ملصقات
    let autoAssigned: 'invoice' | 'label' | null = null
    if (result.ok) {
      const merged = await readMergedSettings()
      const cfg = getEffectivePrinterConfig(merged, true)
      const target = snapshot.printers.find((x) => x.name === (result.queueName || ''))
      if (target) {
        const cls = classifyPrinter(target)
        let role: 'invoice' | 'label' | null = null
        if (target.protocol === 'escpos') role = 'invoice'
        else if (target.protocol === 'tspl' || target.protocol === 'zpl') role = 'label'
        else if (cls.family === 'receipt') role = 'invoice'
        else if (cls.family === 'label') role = 'label'

        if (role === 'invoice' && !cfg.invoiceName) {
          savePrinterSetup({ invoiceName: target.name, invoiceDeviceId: target.deviceId }, merged)
          autoAssigned = 'invoice'
        } else if (role === 'label' && !cfg.labelName) {
          savePrinterSetup({ labelName: target.name, labelDeviceId: target.deviceId }, merged)
          autoAssigned = 'label'
        }
      }
    }

    return {
      ...result,
      autoAssigned,
      printers: snapshot.printers.map((x) => ({ ...x, classification: classifyPrinter(x) })),
      devices: snapshot.devices,
      needsSetup: devicesNeedingSetup(snapshot.devices),
    }
  })

  /**
   * فتح إعدادات الطابعات في ويندوز — ملاذ أخير إن فشل التجهيز التلقائي.
   * بعد إضافة الطابعة من ويندوز يضغط المستخدم «إعادة الكشف» فيراها البرنامج.
   */
  ipcMain.handle('printer:open-windows-settings', async () => {
    try {
      await shell.openExternal('ms-settings:printers')
      return { ok: true }
    } catch (e: unknown) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) }
    }
  })

  /**
   * تقرير تشخيص كامل يُكتب على سطح المكتب — يُستخدم من زر «تشخيص الطابعات».
   * يجمع ما تراه أداة التجهيز، وما يراه كشف البرنامج، وآخر نتيجة، والسجل.
   */
  ipcMain.handle('printer:diagnose', async () => {
    const diag = await diagnosePrinters().catch(() => null)
    const snapshot = await getPrinterSnapshot(true).catch(() => null)
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
    const lines: string[] = [
      'Vexnar — تقرير تشخيص الطابعات',
      `التاريخ: ${new Date().toISOString()}`,
      `إصدار البرنامج: ${app.getVersion()}`,
      `أداة التجهيز: ${isPrinterAgentAvailable() ? 'موجودة' : 'مفقودة'}`,
      '',
      '--- تقرير الأداة (diag) ---',
      JSON.stringify(diag?.agent ?? null, null, 2),
      '',
      '--- كشف البرنامج (printers/devices) ---',
      JSON.stringify(snapshot, null, 2),
      '',
      '--- آخر نتيجة تجهيز ---',
      JSON.stringify(diag?.lastResult ?? null, null, 2),
      '',
      `--- السجل: ${diag?.logPath ?? ''} ---`,
      diag?.log || '(فارغ)',
    ]
    const text = lines.join('\r\n')
    let path = ''
    try {
      path = join(app.getPath('desktop'), `vexnar-printer-report-${stamp}.txt`)
      writeFileSync(path, text, 'utf8')
    } catch {
      path = ''
    }
    return { text, path, logPath: diag?.logPath ?? '', agentAvailable: isPrinterAgentAvailable() }
  })

  /**
   * طباعة تجريبية مباشرة على طابور محدّد بغض النظر عن الدور المحفوظ.
   * تساعد الزبون على التأكد من الطابعة قبل التعيين.
   */
  ipcMain.handle('printer:testPrint', async (_e, payload: unknown) => {
    const p = (payload || {}) as Record<string, unknown>
    const printerName = str(p.printerName)
    if (!printerName) throw new Error('اختر الطابعة أولاً')

    const installed = await getPrinters(true).catch(() => [])
    if (!installed.some((x) => x.name === printerName)) {
      throw new Error(`الطابعة «${printerName}» غير موصولة الآن`)
    }

    const kind = str(p.kind) === 'label' ? 'label' : 'receipt'
    const bytes = kind === 'label' ? buildLabelTestBytes() : buildReceiptTestBytes()
    await sendRawToPrinter(printerName, bytes)
    return { printed: true, printerUsed: printerName, kind }
  })

  /** اعتماد توزيع الطابعات الذي أكّده المستخدم على هذا الجهاز */
  ipcMain.handle('printer:saveSetup', async (_e, payload: unknown) => {
    const p = (payload || {}) as Record<string, unknown>
    const merged = await readMergedSettings()
    const dpi = Number(p.labelDpi)
    const gap = Number(p.labelGapMm)
    return savePrinterSetup(
      {
        invoiceName: typeof p.invoiceName === 'string' ? p.invoiceName : undefined,
        invoiceDeviceId: typeof p.invoiceDeviceId === 'string' ? p.invoiceDeviceId : undefined,
        labelName: typeof p.labelName === 'string' ? p.labelName : undefined,
        labelDeviceId: typeof p.labelDeviceId === 'string' ? p.labelDeviceId : undefined,
        width: p.width === '58mm' || p.width === '80mm' ? p.width : undefined,
        invoiceMode: p.invoiceMode === 'html' || p.invoiceMode === 'escpos' ? p.invoiceMode : undefined,
        labelMode: p.labelMode === 'html' || p.labelMode === 'tspl' ? p.labelMode : undefined,
        labelDpi: dpi === 203 || dpi === 300 ? dpi : undefined,
        labelGapMm: Number.isFinite(gap) && gap >= 0 && gap <= 10 ? gap : undefined,
      },
      merged
    )
  })

  /** طباعة الفاتورة على طابعة الفاتورة المحددة (بدون نافذة) */
  ipcMain.handle('printer:print', async (_e, payload: unknown) => {
    const data = (payload || {}) as Record<string, unknown>
    if (!Array.isArray(data.items)) throw new Error('بيانات الفاتورة غير صالحة')

    const merged = await readMergedSettings()
    const printerName = await resolvePrinterOrThrow('invoice', str(data.printerName), merged)
    // نعيد القراءة بعد الحل حتى يأخذ الحفظ التلقائي للدور الجديد مفعوله
    const cfg = getEffectivePrinterConfig(merged, true)

    // إكمال بيانات المتجر من الإعدادات إن لم ترسلها الواجهة
    let storeName = str(data.storeName)
    let storeAddress = str(data.storeAddress)
    let storePhone = str(data.storePhone)
    let headerFields: InvoiceHeaderField[] = []
    let locale: Locale = normalizeLocale((data as { locale?: unknown }).locale)
    let template = normalizeInvoiceTemplate(undefined, locale)
    let tax: { enabled: boolean; rate: number; label: string } | undefined
    let defaultCopies = 1
    {
      const m = merged
      storeName = storeName || str(m.store_name)
      storeAddress = storeAddress || str(m.store_address)
      storePhone = storePhone || str(m.store_phone)
      headerFields = parseInvoiceHeaderFields(m.invoice_fields)
      const legalFields = [
        { label: 'NIF', value: str(m.store_tax_id) },
        { label: 'RC', value: str(m.store_commercial_reg) },
      ]
      for (const field of legalFields) {
        if (field.value && !headerFields.some((f) => f.label === field.label)) headerFields.push(field)
      }
      locale = normalizeLocale((data as { locale?: unknown }).locale ?? m.language ?? m.app_language)
      template = normalizeInvoiceTemplate(m.invoice_template, locale)
      // رمز العملة من الإعدادات العامة — يُطبَّق إن لم يخصّص المستخدم رمزاً في قالب الفاتورة
      const currency = str(m.currency)
      if (currency) {
        const defaultCurrency = locale === 'fr' ? 'DA' : 'دج'
        if (!template.totals.currency || template.totals.currency === defaultCurrency) {
          template.totals.currency = currency === 'دج' ? defaultCurrency : currency
        }
      }
      tax = {
        enabled: m.invoice_tax_enabled === true,
        rate: Number(m.invoice_tax_rate) || 0,
        label: str(m.invoice_tax_label) || 'TVA',
      }
      defaultCopies = Math.max(1, Math.min(50, Math.round(Number(m.sales_print_copies) || 1)))
    }

    const width = data.width === '58mm' || data.width === '80mm' ? (data.width as '58mm' | '80mm') : cfg.width
    const invoice: PrintInvoiceData = {
      ...(data as unknown as PrintInvoiceData),
      storeName,
      storeAddress,
      storePhone,
      headerFields,
      width,
      template,
      locale,
      tax,
    }

    const mode = data.mode === 'html' || data.mode === 'escpos' ? data.mode : cfg.mode
    if (mode === 'html') {
      return printInvoice(invoice, {
        silent: true,
        printerName,
        copies: toPositiveNumber(data.copies, 50) ?? defaultCopies,
      })
    }

    try {
      await printReceiptRaw(invoice, printerName, toPositiveNumber(data.copies, 50) ?? defaultCopies)
      return { printed: true, printerUsed: printerName, mode: 'escpos' }
    } catch (err) {
      throw err
    }
  })

  /** فتح درج النقود عبر طابعة الفاتورة */
  ipcMain.handle('printer:openDrawer', async () => {
    const merged = await readMergedSettings()
    const printerName = await resolvePrinterOrThrow('invoice', '', merged)
    await openCashDrawer(printerName)
    return { opened: true, printerUsed: printerName }
  })

  ipcMain.handle('printer:printLabel', async (_e, payload: unknown) => {
    const p = (payload || {}) as {
      html?: unknown
      labels?: unknown
      printerName?: unknown
      silent?: unknown
      copies?: unknown
      pageWidthMm?: unknown
      pageHeightMm?: unknown
    }
    if (p.printerName !== undefined && typeof p.printerName !== 'string') {
      throw new Error('اسم الطابعة غير صالح')
    }

    const merged = await readMergedSettings()
    const printerName = await resolvePrinterOrThrow('label', str(p.printerName), merged)
    // بعد الحل التلقائي: الوضع والدقة والفجوة تأتي من الربط المحلي المحدّث
    const cfg = getEffectivePrinterConfig(merged, true)

    const pageWidthMm = toPositiveNumber(p.pageWidthMm)
    const pageHeightMm = toPositiveNumber(p.pageHeightMm)

    // الوضع القديم: HTML عبر تعريف Windows (قد يتجاهل اسم الطابعة على بعض التعريفات)
    if (cfg.labelMode === 'html') {
      if (typeof p.html !== 'string' || p.html.length < 50 || p.html.length > 2_000_000) {
        throw new Error('مستند الطباعة غير صالح')
      }
      return printLabelHtml(p.html, {
        printerName,
        silent: p.silent === true || !!printerName,
        copies: toPositiveNumber(p.copies, 50),
        pageWidthMm,
        pageHeightMm,
      })
    }

    // الوضع الافتراضي: TSPL خام إلى طابور الملصقات مباشرة
    if (!pageWidthMm || !pageHeightMm) {
      throw new Error('مقاس الملصق غير محدد — أعد فتح نافذة الطباعة واختر المقاس')
    }

    const rawItems: LabelJobItem[] = []
    if (Array.isArray(p.labels)) {
      for (const item of p.labels) {
        const it = (item || {}) as { html?: unknown; copies?: unknown }
        if (typeof it.html !== 'string' || it.html.length < 50 || it.html.length > 2_000_000) {
          throw new Error('مستند الطباعة غير صالح')
        }
        rawItems.push({ html: it.html, copies: toPositiveNumber(it.copies, 1000) ?? 1 })
      }
    } else if (typeof p.html === 'string' && p.html.length >= 50 && p.html.length <= 2_000_000) {
      // توافق خلفي: مستند واحد (ملصق واحد)
      rawItems.push({ html: p.html, copies: toPositiveNumber(p.copies, 1000) ?? 1 })
    }
    if (rawItems.length === 0) throw new Error('مستند الطباعة غير صالح')

    const result = await printLabelsTspl(printerName, rawItems, {
      widthMm: pageWidthMm,
      heightMm: pageHeightMm,
      dpi: cfg.labelDpi,
      gapMm: cfg.labelGapMm,
    })
    return { printed: true, printerUsed: printerName, mode: 'tspl', ...result }
  })
}
