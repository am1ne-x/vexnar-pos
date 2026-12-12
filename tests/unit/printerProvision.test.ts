/**
 * قرار تجهيز الطابعات — منطق نقي بلا Electron.
 * يحدد متى نعرض دعوة «تجهيز الطابعة» ومتى لا نفعل.
 */
import { describe, expect, it } from 'vitest'
import {
  canAutoProvision,
  describeAgentExit,
  describeDevice,
  describeProvisionStep,
  devicesNeedingSetup,
  formatAgentExit,
  provisionErrorText,
} from '../../src/common/utils/printerProvision'
import type { PrinterDevice } from '../../src/common/utils/printerSetup'

const pending: PrinterDevice = {
  deviceId: 'USB\\VID_04B8&PID_0E15\\A1',
  name: 'EPSON TM-T20III',
  vid: '04B8',
  pid: '0E15',
  hasQueue: false,
}

const ready: PrinterDevice = {
  deviceId: 'USB\\VID_0A5F&PID_0123\\B2',
  name: 'Zebra ZD230',
  vid: '0A5F',
  pid: '0123',
  hasQueue: true,
  queueName: 'Zebra ZD230',
}

describe('devicesNeedingSetup', () => {
  it('يعيد الأجهزة الموصولة بلا طابور فقط', () => {
    expect(devicesNeedingSetup([pending, ready])).toEqual([pending])
  })

  it('يتجاهل العناصر الناقصة', () => {
    expect(devicesNeedingSetup([])).toEqual([])
    expect(devicesNeedingSetup([{ ...pending, deviceId: '' }])).toEqual([])
  })

  it('لا يفشل مع قائمة غير صالحة', () => {
    expect(devicesNeedingSetup(undefined as unknown as PrinterDevice[])).toEqual([])
  })
})

describe('canAutoProvision', () => {
  it('يسمح بالجهاز الموصول بلا طابور', () => {
    expect(canAutoProvision(pending)).toBe(true)
  })

  it('يمنع الجهاز الجاهز أو الفارغ', () => {
    expect(canAutoProvision(ready)).toBe(false)
    expect(canAutoProvision(null)).toBe(false)
  })
})

describe('describeDevice', () => {
  it('يضم الاسم والمعرّفات', () => {
    expect(describeDevice(pending)).toBe('EPSON TM-T20III (VID 04B8 / PID 0E15)')
  })

  it('يعمل بلا معرّفات', () => {
    expect(describeDevice({ deviceId: 'X', hasQueue: false })).toBe('طابعة USB')
  })
})

describe('provisionErrorText', () => {
  it('يشرح إلغاء الصلاحيات', () => {
    expect(provisionErrorText('elevation_cancelled')).toContain('أُلغيت نافذة صلاحيات')
  })

  it('يشرح غياب المنفذ', () => {
    expect(provisionErrorText('no_port')).toContain('تعريف الشركة')
  })

  it('يشرح تعدد المنافذ', () => {
    expect(provisionErrorText('port_ambiguous')).toContain('أكثر من منفذ')
  })

  it('يمرّر تفصيل فشل الإنشاء', () => {
    expect(provisionErrorText('add_printer_failed', 'رمز Windows 1793')).toBe('رمز Windows 1793')
  })

  it('يعيد نصًا افتراضيًا عند المجهول', () => {
    expect(provisionErrorText(undefined)).toBe('تعذر تجهيز الطابعة.')
    expect(provisionErrorText('unknown', 'سبب')).toBe('سبب')
  })

  it('يشرح عدم وصول نتيجة من الأداة', () => {
    expect(provisionErrorText('agent_failed')).toContain('لم تُرجع نتيجة')
  })

  it('يشرح غياب تعريف النص العام', () => {
    expect(provisionErrorText('no_driver')).toContain('تعريف الشركة')
  })

  it('يشرح توقف خدمة الطباعة', () => {
    expect(provisionErrorText('spooler_off')).toContain('خدمة الطباعة')
  })

  it('يمرّر تفصيل انهيار الأداة', () => {
    expect(provisionErrorText('exception', 'Object reference not set')).toBe('Object reference not set')
  })

  it('يشرح انهيار أداة الإنشاء', () => {
    expect(provisionErrorText('agent_crashed')).toContain('انهارت')
  })
})

describe('رموز خروج أداة التجهيز', () => {
  it('يفكّ رمز انتهاك الوصول ويطبعه ست عشريًا', () => {
    expect(describeAgentExit(-1073741819)).toContain('انتهاك وصول')
    expect(formatAgentExit(-1073741819)).toBe('0xC0000005 (-1073741819)')
  })

  it('يعرف استثناء .NET غير المعالج', () => {
    expect(describeAgentExit(0xe0434352)).toContain('.NET')
    expect(formatAgentExit(0xe0434352)).toBe('0xE0434352 (3762504530)')
  })

  it('لا يخترع معنى لرمز مجهول', () => {
    expect(describeAgentExit(1)).toBe('')
    expect(describeAgentExit(undefined)).toBe('')
    expect(formatAgentExit(undefined)).toBe('')
  })
})

describe('describeProvisionStep', () => {
  it('يسمّي الخطوة بالعربية', () => {
    expect(describeProvisionStep('create')).toContain('إنشاء الطابور')
    expect(describeProvisionStep('spooler')).toContain('خدمة الطباعة')
  })

  it('يستخدم اسم الخطوة الخام إن كانت مجهولة', () => {
    expect(describeProvisionStep(undefined)).toBe('بدء التجهيز')
    expect(describeProvisionStep('custom')).toBe('custom')
  })
})
