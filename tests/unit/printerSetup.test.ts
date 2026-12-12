/**
 * إعداد الطابعات المحلي — تصنيف الطابعات، الاقتراح، والربط المحلي.
 * منطق نقي لا يحتاج Electron ولا قاعدة بيانات.
 */
import { describe, expect, it } from 'vitest'
import {
  bindingFromSettings,
  bindingToConfig,
  chooseRolePrinter,
  classifyPrinter,
  findInstalledPrinter,
  findPrinterByDeviceId,
  mergePrinterLists,
  normalizePrinterBinding,
  suggestSetup,
  type PrinterBinding,
  type PrinterDetail,
} from '../../src/common/utils/printerSetup'

const receipt: PrinterDetail = {
  name: 'XP-80C',
  driverName: 'Xprinter XP-80C',
  paperNames: ['80(72) x 297 mm', '58(48) x 210 mm'],
  isDefault: true,
}

const label: PrinterDetail = {
  name: 'TSC TE200',
  driverName: 'TSC TE200',
  paperNames: ['40 x 30 mm', '50 x 30 mm'],
}

const unknown: PrinterDetail = {
  name: 'Generic Printer',
  driverName: 'Generic / Text Only',
}

describe('classifyPrinter', () => {
  it('يتعرّف على طابعة الفاتورة من التعريف وعرض الورق', () => {
    const cls = classifyPrinter(receipt)
    expect(cls.family).toBe('receipt')
    expect(cls.confidence).toBe('high')
    expect(cls.suggestedWidth).toBe('80mm')
  })

  it('يتعرّف على طابعة الملصقات من التعريف ومقاس الورق', () => {
    const cls = classifyPrinter(label)
    expect(cls.family).toBe('label')
    expect(cls.confidence).toBe('high')
  })

  it('يتعرّف على Xprinter ملصقات من رقم الطراز (XP-365B)', () => {
    const cls = classifyPrinter({ name: 'XP-365B', driverName: 'Xprinter XP-365B' })
    expect(cls.family).toBe('label')
  })

  it('يتعرّف على Xprinter فاتورة من رقم الطراز (XP-58IIH)', () => {
    const cls = classifyPrinter({ name: 'XP-58IIH', driverName: 'Xprinter XP-58IIH' })
    expect(cls.family).toBe('receipt')
  })

  it('لا يخمّن عند غياب الإشارات', () => {
    const cls = classifyPrinter(unknown)
    expect(cls.family).toBe('unknown')
    expect(cls.confidence).toBe('low')
  })

  it('يستنتج عرض 58 مم من مقاسات الورق', () => {
    const cls = classifyPrinter({ name: 'RP58', driverName: 'Rongta RP58', paperNames: ['58(48) x 210 mm'] })
    expect(cls.family).toBe('receipt')
    expect(cls.suggestedWidth).toBe('58mm')
  })
})

describe('suggestSetup', () => {
  it('يعيد null إن لم توجد طابعات', () => {
    expect(suggestSetup([])).toBeNull()
  })

  it('طابعة واحدة تخدم الدورين مع تنبيه', () => {
    const s = suggestSetup([receipt])
    expect(s).not.toBeNull()
    expect(s?.invoiceName).toBe('XP-80C')
    expect(s?.labelName).toBe('XP-80C')
    expect(s?.invoiceMode).toBe('escpos')
    expect(s?.labelMode).toBe('html')
    expect(s?.notes.join(' ')).toContain('طابعة واحدة')
  })

  it('طابعتان واضحتان تُوزَّعان على الدورين', () => {
    const s = suggestSetup([receipt, label])
    expect(s?.invoiceName).toBe('XP-80C')
    expect(s?.labelName).toBe('TSC TE200')
    expect(s?.invoiceMode).toBe('escpos')
    expect(s?.labelMode).toBe('tspl')
    expect(s?.ambiguous).toBe(false)
  })

  it('طابعتان غير معروفتين: الافتراضية للفاتورة والأخرى للملصقات مع تنبيه', () => {
    const a = { ...unknown, name: 'Unknown A', isDefault: true }
    const b = { ...unknown, name: 'Unknown B' }
    const s = suggestSetup([a, b])
    expect(s?.invoiceName).toBe('Unknown A')
    expect(s?.labelName).toBe('Unknown B')
    expect(s?.ambiguous).toBe(true)
    expect(s?.notes.length).toBeGreaterThan(0)
  })

  it('طابعة ملصقات فقط: الفاتورة عليها بوضع HTML', () => {
    const s = suggestSetup([label])
    expect(s?.invoiceName).toBe('TSC TE200')
    expect(s?.invoiceMode).toBe('html')
    expect(s?.labelMode).toBe('tspl')
  })

  it('يستثني طابعات PDF وOneNote الوهمية من الاقتراح', () => {
    const s = suggestSetup([
      { name: 'Microsoft Print to PDF', driverName: 'Microsoft Print To PDF', portName: 'PORTPROMPT:' },
      { name: 'OneNote for Windows 10', driverName: 'Microsoft Software Printer Driver' },
    ])
    expect(s).toBeNull()
  })

  it('لا يوجّه الملصقات إلى طابور يشارك منفذ طابعة الفاتورة', () => {
    const s = suggestSetup([
      {
        name: 'XP80-FATURA',
        driverName: 'Generic / Text Only',
        portName: 'USB003',
        paperNames: ['Gprinter 58(48) x 210 mm'],
      },
      { name: 'MS1-ETIQ', driverName: 'Generic / Text Only', portName: 'USB003' },
      { name: '2120TU(Label)', driverName: '2120TF(Label)', portName: 'USB002', isDefault: true },
    ])
    expect(s?.invoiceName).toBe('XP80-FATURA')
    expect(s?.labelName).toBe('2120TU(Label)')
    expect(s?.width).toBe('58mm')
  })
})

describe('chooseRolePrinter', () => {
  const printers = [{ name: 'XP-80C' }, { name: 'TSC TE200' }]

  it('الاختيار الصريح المثبّت يتقدّم على الكل', () => {
    const c = chooseRolePrinter('invoice', {
      explicitName: 'TSC TE200',
      bindingName: 'XP-80C',
      printers,
    })
    expect(c).toEqual({ name: 'TSC TE200', source: 'explicit' })
  })

  it('يتجاهل الاسم غير المثبّت ويرجع للربط المحلي', () => {
    const c = chooseRolePrinter('invoice', {
      explicitName: 'طابعة قديمة',
      bindingName: 'XP-80C',
      printers,
    })
    expect(c).toEqual({ name: 'XP-80C', source: 'binding' })
  })

  it('يرجع للإعدادات المشتركة إن غاب الربط', () => {
    const c = chooseRolePrinter('label', { settingsName: 'tsc te200', printers })
    expect(c).toEqual({ name: 'TSC TE200', source: 'settings' })
  })

  it('يستخدم الاقتراح عند غياب كل الأسماء', () => {
    const c = chooseRolePrinter('label', {
      printers,
      suggestion: {
        invoiceName: 'XP-80C',
        labelName: 'TSC TE200',
        width: '80mm',
        invoiceMode: 'escpos',
        labelMode: 'tspl',
        ambiguous: false,
        notes: [],
      },
    })
    expect(c).toEqual({ name: 'TSC TE200', source: 'suggestion' })
  })

  it('يعيد none إن لم يجد أي طابعة صالحة', () => {
    const c = chooseRolePrinter('invoice', { bindingName: 'غائبة', printers: [] })
    expect(c).toEqual({ name: '', source: 'none' })
  })
})

describe('الربط المحلي', () => {
  it('ينسخ الإعدادات المشتركة عند أول تشغيل', () => {
    const b = bindingFromSettings({
      printer_name: 'XP-80C',
      printer_width: '58mm',
      printer_mode: 'html',
      printer_label_name: 'TSC TE200',
      printer_label_mode: 'html',
      printer_label_dpi: 300,
      printer_label_gap: 3,
    })
    expect(b.source).toBe('seeded')
    expect(b.invoice).toEqual({ name: 'XP-80C', width: '58mm', mode: 'html' })
    expect(b.label).toEqual({ name: 'TSC TE200', mode: 'html', dpi: 300, gapMm: 3 })
  })

  it('يرفض ملف ربط تالفًا أو بلا أسماء', () => {
    expect(normalizePrinterBinding(null)).toBeNull()
    expect(normalizePrinterBinding({ version: 1 })).toBeNull()
    expect(normalizePrinterBinding({ version: 1, invoice: { name: '' }, label: { name: '' } })).toBeNull()
  })

  it('يطبّع القيم الشاذة ويقيّد الفجوة', () => {
    const b = normalizePrinterBinding({
      version: 1,
      source: 'user',
      invoice: { name: '  XP-80C  ', width: '100mm', mode: 'pdf' },
      label: { name: 'TSC', mode: 'tspl', dpi: 999, gapMm: 50 },
    })
    expect(b).not.toBeNull()
    expect(b?.invoice.name).toBe('XP-80C')
    expect(b?.invoice.width).toBe('80mm')
    expect(b?.invoice.mode).toBe('escpos')
    expect(b?.label.dpi).toBe(203)
    expect(b?.label.gapMm).toBe(10)
  })

  it('يحوّل الربط إلى إعداد الطباعة الفعّال', () => {
    const binding: PrinterBinding = {
      version: 1,
      source: 'user',
      updatedAt: '2026-11-29T00:00:00.000Z',
      invoice: { name: 'XP-80C', width: '80mm', mode: 'escpos' },
      label: { name: 'TSC', mode: 'tspl', dpi: 203, gapMm: 2 },
    }
    expect(bindingToConfig(binding)).toEqual({
      invoiceName: 'XP-80C',
      labelName: 'TSC',
      width: '80mm',
      mode: 'escpos',
      labelMode: 'tspl',
      labelDpi: 203,
      labelGapMm: 2,
    })
  })

  it('مطابقة الاسم بلا حساسية لحالة الأحرف', () => {
    expect(findInstalledPrinter('tsc te200', [{ name: 'TSC TE200' }])).toBe('TSC TE200')
    expect(findInstalledPrinter('غائبة', [{ name: 'TSC TE200' }])).toBe('')
    expect(findInstalledPrinter('', [{ name: 'TSC TE200' }])).toBe('')
  })
})

describe('هوية الجهاز الثابتة', () => {
  const devices = [
    { name: 'XP80-OLD', deviceId: 'USB\\VID_04B8&PID_0E15\\A1' },
    { name: 'XP80-COPY 1', deviceId: 'USB\\VID_04B8&PID_0E15\\A1' },
    { name: 'TSC', deviceId: 'USB\\VID_0A5F&PID_0123\\B2' },
  ]

  it('يبحث عن الطابعة بمعرّف الجهاز لا بالاسم', () => {
    expect(findPrinterByDeviceId('USB\\VID_0A5F&PID_0123\\B2', devices)).toBe('TSC')
    expect(findPrinterByDeviceId('usb\\vid_04b8&pid_0e15\\a1', devices)).toBe('XP80-OLD')
    expect(findPrinterByDeviceId('', devices)).toBe('')
    expect(findPrinterByDeviceId('USB\\غائب', devices)).toBe('')
  })

  it('يفضّل معرّف الجهاز على الاسم عند تغيّر اسم الطابور', () => {
    const c = chooseRolePrinter('invoice', {
      bindingName: 'XP80-OLD',
      bindingDeviceId: 'USB\\VID_04B8&PID_0E15\\A1',
      printers: devices,
    })
    expect(c).toEqual({ name: 'XP80-OLD', source: 'binding' })
  })

  it('يرجع للاسم إن غاب معرّف الجهاز عن القائمة', () => {
    const c = chooseRolePrinter('label', {
      bindingName: 'TSC',
      bindingDeviceId: 'USB\\غائب',
      printers: devices,
    })
    expect(c).toEqual({ name: 'TSC', source: 'binding' })
  })

  it('يحفظ معرّف الجهاز ويقرأه بعد التطبيع', () => {
    const b = normalizePrinterBinding({
      version: 1,
      invoice: { name: 'XP80-FATURA', deviceId: 'USB\\VID_04B8&PID_0E15\\A1', width: '80mm' },
      label: { name: 'MS1-ETIQ', deviceId: 'USB\\VID_0A5F&PID_0123\\B2' },
    })
    expect(b?.invoice.deviceId).toBe('USB\\VID_04B8&PID_0E15\\A1')
    expect(b?.label.deviceId).toBe('USB\\VID_0A5F&PID_0123\\B2')
    const cfg = bindingToConfig(b!)
    expect(cfg.invoiceDeviceId).toBe('USB\\VID_04B8&PID_0E15\\A1')
    expect(cfg.labelDeviceId).toBe('USB\\VID_0A5F&PID_0123\\B2')
  })

  it('لا يضيف معرّف جهاز فارغًا فيبقى الملف القديم متوافقًا', () => {
    const b = normalizePrinterBinding({
      version: 1,
      invoice: { name: 'XP-80C', deviceId: '   ' },
      label: { name: 'TSC' },
    })
    expect(b?.invoice).not.toHaveProperty('deviceId')
    expect(b?.label).not.toHaveProperty('deviceId')
  })
})

describe('mergePrinterLists', () => {
  it('يضيف طابعة يراها ويندوز ولم تُرجعها الأداة', () => {
    const merged = mergePrinterLists(
      [{ name: 'XP80-FATURA', driverName: 'Generic / Text Only', portName: 'USB003' }],
      [{ name: 'Pine POS-80', driverName: 'Pine POS-80' }]
    )
    expect(merged.map((p) => p.name)).toEqual(['XP80-FATURA', 'Pine POS-80'])
  })

  it('لا يكرر الاسم نفسه باختلاف حالة الأحرف أو المسافات', () => {
    const merged = mergePrinterLists(
      [{ name: 'XP80-FATURA', portName: 'USB003' }],
      [{ name: '  xp80-fatura  ' }, { name: 'MS1-ETIQ' }]
    )
    expect(merged).toHaveLength(2)
    expect(merged[0].portName).toBe('USB003')
    expect(merged[1].name).toBe('MS1-ETIQ')
  })

  it('يتجاهل العناصر بلا اسم', () => {
    const merged = mergePrinterLists([], [{ name: '   ' }, { name: 'Fax' }])
    expect(merged.map((p) => p.name)).toEqual(['Fax'])
  })
})
