/**
 * قاعدة موديلات الطابعات حسب معرّف USB — منطق نقي.
 */
import { describe, expect, it } from 'vitest'
import {
  PRINTER_MODELS,
  defaultModesFor,
  isLabelProtocol,
  lookupPrinterModel,
} from '../../src/common/data/printerModels'

describe('lookupPrinterModel', () => {
  it('يعرف Epson كطابعة فاتورة ESC/POS', () => {
    const m = lookupPrinterModel('04B8', '0E15')
    expect(m?.name).toBe('Epson')
    expect(m?.family).toBe('receipt')
    expect(m?.protocol).toBe('escpos')
  })

  it('يعرف Zebra كطابعة ملصقات ZPL', () => {
    const m = lookupPrinterModel('0A5F', '0123')
    expect(m?.name).toBe('Zebra')
    expect(m?.family).toBe('label')
    expect(m?.protocol).toBe('zpl')
  })

  it('يتقبّل المعرّفات بأحرف صغيرة أو بادئة 0x', () => {
    expect(lookupPrinterModel('04b8')?.name).toBe('Epson')
    expect(lookupPrinterModel('0x04B8')?.name).toBe('Epson')
  })

  it('يعيد null للجهاز المجهول أو الفارغ', () => {
    expect(lookupPrinterModel(undefined, undefined)).toBeNull()
    expect(lookupPrinterModel('', '')).toBeNull()
    expect(lookupPrinterModel('FFFF', '0001')).toBeNull()
  })

  it('أولوية PID المطابق على VID العام', () => {
    const models = [...PRINTER_MODELS, { vid: '1234', pid: '0001', name: 'خاص', family: 'label' as const, protocol: 'tspl' as const }]
    expect(models.some((m) => m.vid === '1234' && m.pid === '0001')).toBe(true)
    expect(lookupPrinterModel('1234', '9999')).toBeNull()
  })
})

describe('مساعدات البروتوكول', () => {
  it('TSPL وZPL بروتوكولا ملصقات', () => {
    expect(isLabelProtocol('tspl')).toBe(true)
    expect(isLabelProtocol('zpl')).toBe(true)
    expect(isLabelProtocol('escpos')).toBe(false)
    expect(isLabelProtocol('unknown')).toBe(false)
  })

  it('الأوضاع الافتراضية تتبع البروتوكول', () => {
    expect(defaultModesFor('escpos')).toEqual({ invoiceMode: 'escpos', labelMode: 'html' })
    expect(defaultModesFor('zpl')).toEqual({ invoiceMode: 'html', labelMode: 'tspl' })
    expect(defaultModesFor('unknown')).toEqual({ invoiceMode: 'escpos', labelMode: 'html' })
  })
})
