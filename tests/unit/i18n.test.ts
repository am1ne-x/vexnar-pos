import { describe, expect, it } from 'vitest'
import {
  getI18nLocale,
  normalizeLocale,
  setI18nLocale,
  t,
  tCount,
  translate,
  hasTranslation,
} from '../../src/common/i18n'
import { getDefaultInvoiceTemplate, normalizeInvoiceTemplate } from '../../src/common/utils/invoiceTemplate'
import { renderInvoiceHtml } from '../../src/common/utils/invoiceRender'

describe('نظام اللغة العربية/الفرنسية', () => {
  it('يعيد العربية كما هي في الوضع العربي', () => {
    setI18nLocale('ar')
    expect(getI18nLocale()).toBe('ar')
    expect(t('المبيعات')).toBe('المبيعات')
    expect(translate('ar', 'المبيعات')).toBe('المبيعات')
  })

  it('يترجم إلى الفرنسية عند اختيار fr', () => {
    setI18nLocale('fr')
    expect(t('المبيعات')).toBe('Ventes')
    expect(t('المنتجات')).toBe('Produits')
    expect(t('الإعدادات')).toBe('Paramètres')
    expect(getI18nLocale()).toBe('fr')
  })

  it('يعوّض المتغيرات داخل النص', () => {
    expect(translate('fr', 'تمت إضافة {name}', { name: 'شامبو' })).toContain('شامبو')
    expect(translate('fr', 'تمت إضافة {name}', { name: 'شامبو' })).toContain('ajouté')
  })

  it('يدعم صيغة الجمع البسيطة', () => {
    expect(translate('fr', tCount('منتج', 'منتجات', 1))).toBe('Produit')
    expect(translate('fr', tCount('منتج', 'منتجات', 3))).toBe('Produits')
  })

  it('يعود للنص العربي عند غياب الترجمة', () => {
    expect(translate('fr', 'نص غير مترجم تماماً')).toBe('نص غير مترجم تماماً')
    expect(hasTranslation('المبيعات')).toBe(true)
  })

  it('يترجم نصوص إعدادات الاتصال والنسخ الاحتياطي الناقصة', () => {
    for (const key of [
      '58 مم',
      '80 مم',
      'ESC/POS خام',
      'وقت النسخ التلقائي',
      'الرمز الذي يظهر بجانب كل مبلغ في البرنامج والفاتورة والتقارير.',
      'عدد الأرقام بعد الفاصلة في المبالغ المعروضة.',
      'بعض إعدادات الاتصال مُدارة من متغيرات البيئة .env',
      'حذف كلمة المرور (الاتصال بدون كلمة مرور)',
    ]) {
      expect(hasTranslation(key), key).toBe(true)
    }
  })

  it('يترجم الرسائل الديناميكية ذات المتغيرات', () => {
    expect(translate('fr', 'الطابعة غير موجودة: XP-80 — اخترها من الإعدادات')).toContain('Imprimante introuvable')
    expect(translate('fr', 'الطابعة غير موجودة: XP-80 — اخترها من الإعدادات')).toContain('XP-80')
  })

  it('يطبّع أي قيمة لغة غير معروفة إلى العربية', () => {
    expect(normalizeLocale('de')).toBe('ar')
    expect(normalizeLocale(undefined)).toBe('ar')
    expect(normalizeLocale('fr')).toBe('fr')
  })

  it('يترجم قالب الفاتورة الافتراضي ويحافظ على التخصيص اليدوي', () => {
    const fr = getDefaultInvoiceTemplate('fr')
    expect(fr.details.invoiceNumberLabel).toBe('Facture :')
    expect(fr.totals.finalLabel).toBe('Net :')
    expect(fr.footer.text).toBe('Merci de votre visite')

    const custom = normalizeInvoiceTemplate(
      { details: { invoiceNumberLabel: 'رقم خاص:' } },
      'fr'
    )
    expect(custom.details.invoiceNumberLabel).toBe('رقم خاص:')
    expect(custom.details.customerLabel).toBe('Client :')
  })

  it('يرسم الفاتورة الفرنسية LTR وبعناوين فرنسية', () => {
    const html = renderInvoiceHtml({
      storeName: 'Boutique',
      invoiceNumber: 'INV-1',
      createdAt: '2026-11-01T10:30:00.000Z',
      customerName: 'Sara',
      items: [{ name: 'Crème', quantity: 1, unitPrice: 100, total: 100 }],
      totalAmount: 100,
      discountAmount: 0,
      finalAmount: 100,
      paidAmount: 100,
      remainingAmount: 0,
      template: getDefaultInvoiceTemplate('fr'),
      locale: 'fr',
    })
    expect(html).toContain('dir="ltr"')
    expect(html).toContain('lang="fr"')
    expect(html).toContain('Facture')
    expect(html).toContain('Merci de votre visite')
    expect(html).not.toContain('شكراً لزيارتكم')
  })

  it('يرسم الفاتورة العربية RTL كما كانت', () => {
    const html = renderInvoiceHtml({
      storeName: 'متجر',
      invoiceNumber: 'INV-1',
      createdAt: '2026-11-01T10:30:00.000Z',
      items: [{ name: 'منتج', quantity: 1, unitPrice: 100, total: 100 }],
      totalAmount: 100,
      discountAmount: 0,
      finalAmount: 100,
      paidAmount: 100,
      remainingAmount: 0,
      locale: 'ar',
    })
    expect(html).toContain('dir="rtl"')
    expect(html).toContain('فاتورة')
    expect(html).toContain('شكراً لزيارتكم')
  })
})
