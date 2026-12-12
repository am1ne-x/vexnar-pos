// @vitest-environment jsdom
/**
 * Label HTML Unit Tests
 * اختبارات وحدة مولد ملصقات الباركود وقوالبها
 *
 * المراجع:
 * - src/renderer/utils/labelPrint.ts (barcodeSvg, buildLabelSheetHtml, validateLabelInput)
 * - src/common/utils/labelTemplate.ts (normalizeLabelTemplate, templateFromLegacySettings, resetLabelLayout)
 */
import { describe, it, expect } from 'vitest'
import {
  barcodeSvg,
  barcodeFormatFor,
  resolveBarcodeFormat,
  buildLabelSheetHtml,
  buildSingleLabelDocumentHtml,
  buildMultiLabelSheetHtml,
  validateLabelInput,
  labelBarcodeBoxMm,
  MAX_COPIES,
} from '../../src/renderer/utils/labelPrint'
import {
  DEFAULT_LABEL_TEMPLATE,
  estimateLabelTextWidthMm,
  normalizeLabelTemplate,
  resetLabelLayout,
  templateFromLegacySettings,
} from '../../src/common/utils/labelTemplate'

const tplWith = (patch: (t: ReturnType<typeof normalizeLabelTemplate>) => void): ReturnType<typeof normalizeLabelTemplate> => {
  const tpl = normalizeLabelTemplate(undefined)
  patch(tpl)
  return tpl
}

describe('barcodeFormatFor', () => {
  it('L01: EAN-13 صالح', () => {
    expect(barcodeFormatFor('4006381333931')).toBe('EAN13')
  })

  it('L02: غير رقمي -> CODE128', () => {
    expect(barcodeFormatFor('ABC-123')).toBe('CODE128')
  })
})

describe('barcodeSvg', () => {
  it('L03: SVG حقيقي بخطوط (ليس زخرفة)', () => {
    const svg = barcodeSvg('4006381333931')
    expect(svg).toContain('<svg')
    expect(svg.includes('<rect') || svg.includes('<path') || svg.includes('<g')).toBe(true)
  })

  it('L04: يعمل لرموز داخلية مولدة', () => {
    const svg = barcodeSvg('2555555555553')
    expect(svg).toContain('<svg')
  })
})

describe('buildLabelSheetHtml', () => {
  const data = { name: 'كريم مرطب', barcode: '4006381333931', priceText: '800 دج' }

  it('L05: يحتوي الاسم والرقم والسعر', () => {
    const html = buildLabelSheetHtml(data, { widthMm: 40, heightMm: 30 }, 1)
    expect(html).toContain('كريم مرطب')
    expect(html).toContain('4006381333931')
    expect(html).toContain('800 دج')
  })

  it('L06: أبعاد @page فعلية بالمم', () => {
    const html = buildLabelSheetHtml(data, { widthMm: 30, heightMm: 20 }, 1)
    expect(html).toContain('size: 30mm 20mm')
    expect(html).toContain('width: 30mm')
    expect(html).toContain('height: 20mm')
  })

  it('L07: عدد النسخ = عدد الملصقات', () => {
    const html = buildLabelSheetHtml(data, { widthMm: 40, heightMm: 30 }, 3)
    const count = (html.match(/class="blabel"/g) || []).length
    expect(count).toBe(3)
  })

  it('L08: مقاس مخصص', () => {
    const html = buildLabelSheetHtml(data, { widthMm: 55, heightMm: 25 }, 1)
    expect(html).toContain('size: 55mm 25mm')
  })

  it('L08b: ملصق بلا باركود يُطبع بالاسم والسعر دون كتلة باركود', () => {
    const html = buildLabelSheetHtml({ ...data, barcode: '' }, { widthMm: 40, heightMm: 30 }, 1)
    expect(html).toContain('كريم مرطب')
    expect(html).toContain('800 دج')
    expect(html).not.toContain('class="lblock lbarcode"')
    expect(html).not.toContain('class="lblock bnum"')
  })

  it('L15: إخفاء الاسم والسعر ورقم الباركود من القالب', () => {
    const tpl = tplWith((t) => {
      t.name.show = false
      t.price.show = false
      t.barcodeNumber.show = false
    })
    const html = buildLabelSheetHtml(data, { widthMm: 40, heightMm: 30 }, 1, 'auto', tpl)
    expect(html).not.toContain('class="lblock bname"')
    expect(html).not.toContain('كريم مرطب')
    expect(html).not.toContain('800 دج')
    expect(html).not.toContain('class="lblock bnum"')
    expect(html).toContain('class="lblock lbarcode"')
  })

  it('L16: اسم المتجر يظهر فقط عند تفعيله', () => {
    const hidden = buildLabelSheetHtml(
      { ...data, storeName: 'متجر النور' },
      { widthMm: 40, heightMm: 30 },
      1,
      'auto',
      tplWith((t) => { t.store.show = false })
    )
    expect(hidden).not.toContain('متجر النور')
    const shown = buildLabelSheetHtml(
      { ...data, storeName: 'متجر النور' },
      { widthMm: 40, heightMm: 30 },
      1,
      'auto',
      tplWith((t) => { t.store.show = true })
    )
    expect(shown).toContain('class="lblock bstore"')
    expect(shown).toContain('متجر النور')
  })

  it('L17: أحجام الخطوط المخصصة تُطبَّق على الاسم والسعر', () => {
    const tpl = tplWith((t) => {
      t.name.fontMm = 5
      t.price.fontMm = 4
    })
    const html = buildLabelSheetHtml(data, { widthMm: 40, heightMm: 30 }, 1, 'auto', tpl)
    expect(html).toMatch(/class="lblock bname" style="left:[^"]*font-size:5mm/)
    expect(html).toMatch(/class="lblock bprice" style="left:[^"]*font-size:4mm/)
  })

  it('L18: مواضع الكتل النصية تُطبَّق كنسب مئوية داخل الملصق', () => {
    const tpl = tplWith((t) => {
      t.price.x = 10
      t.price.y = 40
      t.price.w = 80
    })
    const html = buildLabelSheetHtml(data, { widthMm: 40, heightMm: 30 }, 1, 'auto', tpl)
    expect(html).toContain('left:10%;top:40%;width:80%')
  })

  it('L19: الباركود العمودي يستخدم دوران 90 درجة', () => {
    const tpl = tplWith((t) => { t.barcode.rotation = 90 })
    const html = buildLabelSheetHtml(data, { widthMm: 40, heightMm: 30 }, 1, 'auto', tpl)
    expect(html).toContain('rotate(90deg)')
  })

  it('L20: السعر القديم يُطبع مشطوباً مع شارة التخفيض', () => {
    const html = buildLabelSheetHtml(
      { name: 'شامبو', barcode: '4006381333931', price: 75, oldPrice: 100, currency: 'دج' },
      { widthMm: 50, heightMm: 30 },
      1,
      'auto',
      tplWith((t) => { t.oldPrice.show = true })
    )
    expect(html).toContain('class="lold"')
    expect(html).toContain('-25%')
    expect(html).toContain('line-through')
  })

  it('L21: تاريخ الانتهاء ورقم الدفعة يظهران ببادئتهما', () => {
    const tpl = tplWith((t) => {
      t.expiry.show = true
      t.batch.show = true
    })
    const html = buildLabelSheetHtml(
      { ...data, expiryText: '31/12/2027', batchText: 'B-9' },
      { widthMm: 50, heightMm: 30 },
      1,
      'auto',
      tpl
    )
    expect(html).toContain('انتهاء:')
    expect(html).toContain('31/12/2027')
    expect(html).toContain('دفعة:')
    expect(html).toContain('B-9')
  })

  it('L28: الملاءمة التلقائية تقلّص خط السعر الطويل ليتّسع داخل الكتلة', () => {
    const tpl = normalizeLabelTemplate(undefined)
    const priceText = '12345678901234567890'
    const html = buildLabelSheetHtml({ name: 'منتج', barcode: '4006381333931', priceText }, { widthMm: 40, heightMm: 30 }, 1, 'auto', tpl)
    const match = html.match(/class="lblock bprice" style="[^"]*font-size:([\d.]+)mm/)
    expect(match).toBeTruthy()
    const font = Number(match?.[1])
    const contentW = 40 - tpl.canvas.padLeftMm - tpl.canvas.padRightMm
    expect(font).toBeLessThan(4.5)
    expect(estimateLabelTextWidthMm(priceText, font)).toBeLessThanOrEqual((contentW * tpl.price.w) / 100 + 0.01)
  })

  it('L29: الحجم اليدوي للخط لا يُصغَّر تلقائياً', () => {
    const tpl = tplWith((t) => { t.price.fontMm = 6 })
    const html = buildLabelSheetHtml(
      { name: 'منتج', barcode: '4006381333931', priceText: '12345678901234567890' },
      { widthMm: 40, heightMm: 30 },
      1,
      'auto',
      tpl
    )
    expect(html).toMatch(/class="lblock bprice" style="[^"]*font-size:6mm/)
  })

  it('L30: أبعاد الباركود تُحسب أفقياً وعمودياً حسب الاتجاه', () => {
    const tpl = normalizeLabelTemplate(undefined)
    const horizontal = labelBarcodeBoxMm(tpl, { widthMm: 40, heightMm: 30 })
    expect(horizontal.widthMm).toBeCloseTo(((40 - 2.4) * 88) / 100, 1)
    expect(horizontal.heightMm).toBeCloseTo(9, 1)
    const verticalTpl = normalizeLabelTemplate(JSON.stringify({ barcode: { rotation: 90, y: 20 } }))
    const vertical = labelBarcodeBoxMm(verticalTpl, { widthMm: 40, heightMm: 30 })
    expect(vertical.widthMm).toBeCloseTo(9, 1)
    expect(vertical.heightMm).toBeCloseTo(Math.min((30 - 1.6) * 0.88, (30 - 1.6) * 0.8), 1)
  })

  it('L31: الباركود يملأ مساحة الكتلة ويحترم ارتفاعه المحدد', () => {
    const html = buildLabelSheetHtml(data, { widthMm: 40, heightMm: 30 }, 1)
    expect(html).toContain('preserveAspectRatio="none"')
    expect(html).toContain('height:9mm')
  })

  it('L32: الباركود العمودي يأخذ أبعاداً رأسية صحيحة', () => {
    const tpl = normalizeLabelTemplate(JSON.stringify({ barcode: { rotation: 90, y: 20 } }))
    const html = buildLabelSheetHtml(data, { widthMm: 40, heightMm: 30 }, 1, 'auto', tpl)
    expect(html).toContain('transform:rotate(90deg)')
    expect(html).toMatch(/class="lblock lbarcode" style="left:6%;top:20%;width:9mm;height:22\.72mm/)
  })

  it('L22: بناء مستند نسخة واحدة لمهمة TSPL', () => {
    const html = buildSingleLabelDocumentHtml(data, { widthMm: 40, heightMm: 30 }, normalizeLabelTemplate(undefined))
    expect((html.match(/class="blabel"/g) || []).length).toBe(1)
  })

  it('L23: المستند الجماعي يحترم نسخ كل منتج', () => {
    const html = buildMultiLabelSheetHtml(
      [
        { data, copies: 2 },
        { data: { ...data, barcode: '1234567890128' }, copies: 3 },
      ],
      { widthMm: 40, heightMm: 30 },
      'auto',
      normalizeLabelTemplate(undefined)
    )
    expect((html.match(/class="blabel"/g) || []).length).toBe(5)
  })
})

describe('normalizeLabelTemplate', () => {
  it('L24: القالب الفارغ يعطي الافتراضي كاملاً', () => {
    const tpl = normalizeLabelTemplate(undefined)
    expect(tpl.name.show).toBe(DEFAULT_LABEL_TEMPLATE.name.show)
    expect(tpl.price.show).toBe(DEFAULT_LABEL_TEMPLATE.price.show)
    expect(tpl.barcode.show).toBe(DEFAULT_LABEL_TEMPLATE.barcode.show)
  })

  it('L25: يقبل نص JSON ويطبّع القيم الشاذة', () => {
    const tpl = normalizeLabelTemplate(JSON.stringify({ name: { x: 500, y: -20, w: 500, align: 'up' } }))
    expect(tpl.name.x).toBe(100)
    expect(tpl.name.y).toBe(0)
    expect(tpl.name.w).toBe(100)
    expect(tpl.name.align).toBe('center')
  })

  it('L26: التوافق الخلفي مع إعدادات الملصق القديمة', () => {
    const tpl = templateFromLegacySettings({
      label_show_store_name: true,
      label_show_name: false,
      label_show_price: true,
      label_show_barcode_number: false,
      label_name_font_mm: 6,
      label_price_font_mm: 4,
      label_small_font_mm: 2,
    })
    expect(tpl.store.show).toBe(true)
    expect(tpl.name.show).toBe(false)
    expect(tpl.price.show).toBe(true)
    expect(tpl.barcodeNumber.show).toBe(false)
    expect(tpl.name.fontMm).toBe(6)
    expect(tpl.price.fontMm).toBe(4)
    expect(tpl.barcodeNumber.fontMm).toBe(2)
  })

  it('L27: إعادة الترتيب تحفظ الإظهار وتعيد المواضع الافتراضية', () => {
    const tpl = tplWith((t) => {
      t.name.show = false
      t.price.x = 5
      t.price.y = 5
    })
    const reset = resetLabelLayout(tpl)
    expect(reset.name.show).toBe(false)
    expect(reset.price.x).toBe(DEFAULT_LABEL_TEMPLATE.price.x)
    expect(reset.price.y).toBe(DEFAULT_LABEL_TEMPLATE.price.y)
  })
})

describe('resolveBarcodeFormat', () => {
  it('L11: تلقائي يختار حسب القيمة', () => {
    expect(resolveBarcodeFormat('4006381333931', 'auto')).toEqual({ format: 'EAN13', fallback: false })
    expect(resolveBarcodeFormat('ABC-123', 'auto')).toEqual({ format: 'CODE128', fallback: false })
  })

  it('L12: EAN13 يدوي صالح بلا تنبيه', () => {
    expect(resolveBarcodeFormat('4006381333931', 'EAN13')).toEqual({ format: 'EAN13', fallback: false })
  })

  it('L13: EAN13 يدوي غير صالح يسقط لـ CODE128 مع تنبيه', () => {
    expect(resolveBarcodeFormat('ABC-123', 'EAN13')).toEqual({ format: 'CODE128', fallback: true })
  })

  it('L14: CODE128 يدوي دائماً بلا تنبيه', () => {
    expect(resolveBarcodeFormat('4006381333931', 'CODE128')).toEqual({ format: 'CODE128', fallback: false })
  })
})

describe('validateLabelInput', () => {
  it('L09: مدخلات صالحة', () => {
    expect(validateLabelInput({ widthMm: 40, heightMm: 30 }, 1)).toBeNull()
  })

  it('L10: أبعاد ونسخ خاطئة', () => {
    expect(validateLabelInput({ widthMm: 5, heightMm: 30 }, 1)).not.toBeNull()
    expect(validateLabelInput({ widthMm: 40, heightMm: 400 }, 1)).not.toBeNull()
    expect(validateLabelInput({ widthMm: 40, heightMm: 30 }, 0)).not.toBeNull()
    expect(validateLabelInput({ widthMm: 40, heightMm: 30 }, MAX_COPIES + 1)).not.toBeNull()
  })
})
