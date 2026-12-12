import React, { useEffect, useMemo, useState } from 'react'
import { Alert, Button, Col, Divider, Form, Input, InputNumber, Row, Space, Tag, Typography, message } from 'antd'
import { PrinterOutlined, SaveOutlined } from '@ant-design/icons'
import { api } from '../../api/client'
import { MAX_COPIES, formatLabelMoney, validateLabelInput, type BarcodeFormatPref, type LabelData } from '../../utils/labelPrint'
import { resolveLabelSize } from '../../../common/utils/labelConfig'
import { normalizeLabelTemplate, templateFromLegacySettings, type LabelTemplate } from '../../../common/utils/labelTemplate'
import { printLabelItems } from '../../utils/labelSettings'
import { readSetting, useSettingsStore, currencySymbol } from '../../stores/settingsStore'
import { useLocaleStore } from '../../stores/localeStore'
import { t } from '../../../common/i18n'
import type { Locale } from '../../../common/i18n'
import { LabelDesigner } from '../labels/LabelDesigner'
import {
  LabelField as Field,
  LabelPrintSettingsFields,
  clampLabelNumber,
  type LabelPrintSettingsValue,
  type PrinterOption,
} from '../labels/LabelPrintSettingsFields'
import '../../styles/settings.css'

const { Text } = Typography
const ROYAL = '#1f5fbf'

interface SampleData {
  name: string
  barcode: string
  price: number
  oldPrice: number | null
  expiryText: string
  batchText: string
}

interface Props {
  /** الإعدادات الخام القادمة من صفحة إعدادات الفاتورة (تحتوي label_template) */
  rawSettings: Record<string, unknown>
  loaded: boolean
  labelPrinter: string
  /** يُبلّغ الصفحة بطابعة الملصقات بعد الحفظ */
  onSaved?: (printerName: string) => void
  /** يُبلّغ الصفحة بوجود تغييرات محفوظة أو لا — لمنع مغادرة التبويب دون تنبيه */
  onDirtyChange?: (dirty: boolean) => void
  /** التبويب ظاهر حالياً — يُحدّث قائمة الطابعات دورياً عند توصيل/فصل طابعة */
  active?: boolean
}

/** بصمة حالة التبويب — لمقارنة التغييرات غير المحفوظة */
function tabSnapshot(
  template: LabelTemplate,
  sizeKey: string,
  customW: number,
  customH: number,
  copies: number,
  formatPref: BarcodeFormatPref,
  printer: string,
  labelMode: 'tspl' | 'html',
  labelDpi: 203 | 300,
  labelGap: number
): string {
  return JSON.stringify({ template, sizeKey, customW, customH, copies, formatPref, printer, labelMode, labelDpi, labelGap })
}

function savedTemplate(raw: Record<string, unknown>, locale: Locale): LabelTemplate {
  const value = raw.label_template
  if (value === undefined || value === null || value === '') return templateFromLegacySettings(raw)
  return normalizeLabelTemplate(value, locale)
}

/** إعدادات الملصقات الكاملة — المقاس والطابعة، ويُعرض المصمّم المشترك للقالب العام */
export const LabelSettingsTab: React.FC<Props> = ({ rawSettings, loaded, labelPrinter, onSaved, onDirtyChange, active }) => {
  const locale = useLocaleStore((s) => s.locale)
  const currency = currencySymbol()

  const [template, setTemplate] = useState<LabelTemplate>(() => savedTemplate(rawSettings, locale))
  const [sizeKey, setSizeKey] = useState(String(rawSettings.label_size_key || '40x30'))
  const [customW, setCustomW] = useState(Number(rawSettings.label_width_mm) || 40)
  const [customH, setCustomH] = useState(Number(rawSettings.label_height_mm) || 30)
  const [copies, setCopies] = useState(Number(rawSettings.label_copies) || 3)
  const [formatPref, setFormatPref] = useState<BarcodeFormatPref>(String(rawSettings.label_barcode_format || 'auto') as BarcodeFormatPref)
  const [printer, setPrinter] = useState(String(rawSettings.printer_label_name || labelPrinter || ''))
  const [labelMode, setLabelMode] = useState<'tspl' | 'html'>(
    String(rawSettings.printer_label_mode || 'tspl') === 'html' ? 'html' : 'tspl'
  )
  const [labelDpi, setLabelDpi] = useState<203 | 300>(Number(rawSettings.printer_label_dpi) === 300 ? 300 : 203)
  const [labelGap, setLabelGap] = useState(
    Number.isFinite(Number(rawSettings.printer_label_gap)) ? Number(rawSettings.printer_label_gap) : 2
  )
  const [printers, setPrinters] = useState<PrinterOption[]>([])
  const [printersLoading, setPrintersLoading] = useState(false)
  /** إعداد الطابعات المحلي لهذا الجهاز — أولوية على الإعدادات المشتركة */
  const [deviceCfg, setDeviceCfg] = useState<{
    labelName: string
    labelMode: 'tspl' | 'html'
    labelDpi: 203 | 300
    labelGapMm: number
  } | null>(null)
  const [baseline, setBaseline] = useState('')
  const [saving, setSaving] = useState(false)
  const [printing, setPrinting] = useState(false)
  const [sample, setSample] = useState<SampleData>({
    name: t('كريم مرطب'),
    barcode: '1234567890128',
    price: 150,
    oldPrice: 200,
    expiryText: '31/12/2027',
    batchText: 'B-1024',
  })

  const loadPrinters = async (force = false) => {
    setPrintersLoading(true)
    try {
      const r = await api.printer.listPrinters(force)
      setPrinters(Array.isArray(r) ? (r as PrinterOption[]) : [])
    } catch {
      setPrinters([])
    } finally {
      setPrintersLoading(false)
    }
  }

  useEffect(() => {
    void loadPrinters(true)
  }, [])

  // نقرأ ربط الطابعات المحلي للجهاز؛ يتحدّث عند تغيير طابعة الملصقات من الأعلى
  useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        const cfg = (await api.printer.config()) as
          | { labelName?: string; labelMode?: string; labelDpi?: number; labelGapMm?: number }
          | undefined
        if (!cancelled && cfg) {
          setDeviceCfg({
            labelName: String(cfg.labelName || ''),
            labelMode: cfg.labelMode === 'html' ? 'html' : 'tspl',
            labelDpi: Number(cfg.labelDpi) === 300 ? 300 : 203,
            labelGapMm: Number.isFinite(Number(cfg.labelGapMm)) ? Number(cfg.labelGapMm) : 2,
          })
        }
      } catch {
        /* نكمل بالإعدادات المشتركة */
      }
    })()
    return () => {
      cancelled = true
    }
  }, [labelPrinter])

  /** تحديث تلقائي عند رجوع التركيز للنافذة — وفحص دوري فقط أثناء ظهور تبويب الملصقات */
  useEffect(() => {
    let timer: number | undefined
    const refresh = () => {
      if (document.hidden) return
      void loadPrinters(true)
    }
    const start = () => {
      if (timer === undefined) timer = window.setInterval(refresh, 10000)
    }
    const stop = () => {
      if (timer !== undefined) {
        window.clearInterval(timer)
        timer = undefined
      }
    }
    const onVisibility = () => {
      if (document.hidden) stop()
      else if (active) start()
    }
    if (active && !document.hidden) start()
    window.addEventListener('focus', refresh)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      stop()
      window.removeEventListener('focus', refresh)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [active])

  const savedLabelPrinterMissing =
    !!printer && printers.length > 0 && !printers.some((p) => p.name === printer)

  // مزامنة الحالة عند وصول الإعدادات المحفوظة
  useEffect(() => {
    if (!loaded) return
    const nextTemplate = savedTemplate(rawSettings, locale)
    const nextSizeKey = String(rawSettings.label_size_key || '40x30')
    const nextW = Number(rawSettings.label_width_mm) || 40
    const nextH = Number(rawSettings.label_height_mm) || 30
    const nextCopies = Number(rawSettings.label_copies) || 3
    const nextFormat = String(rawSettings.label_barcode_format || 'auto') as BarcodeFormatPref
    const nextPrinter = deviceCfg?.labelName || String(rawSettings.printer_label_name || labelPrinter || '')
    const nextMode = deviceCfg?.labelMode ?? (String(rawSettings.printer_label_mode || 'tspl') === 'html' ? 'html' : 'tspl')
    const nextDpi: 203 | 300 = deviceCfg?.labelDpi ?? (Number(rawSettings.printer_label_dpi) === 300 ? 300 : 203)
    const nextGap = deviceCfg?.labelGapMm ?? (Number.isFinite(Number(rawSettings.printer_label_gap)) ? Number(rawSettings.printer_label_gap) : 2)
    setTemplate(nextTemplate)
    setSizeKey(nextSizeKey)
    setCustomW(nextW)
    setCustomH(nextH)
    setCopies(nextCopies)
    setFormatPref(nextFormat)
    setPrinter(nextPrinter)
    setLabelMode(nextMode)
    setLabelDpi(nextDpi)
    setLabelGap(nextGap)
    setBaseline(tabSnapshot(nextTemplate, nextSizeKey, nextW, nextH, nextCopies, nextFormat, nextPrinter, nextMode, nextDpi, nextGap))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, deviceCfg])

  const size = useMemo(() => resolveLabelSize(sizeKey, customW, customH), [sizeKey, customW, customH])
  const contentWmm = Math.max(1, size.widthMm - template.canvas.padLeftMm - template.canvas.padRightMm)
  const contentHmm = Math.max(1, size.heightMm - template.canvas.padTopMm - template.canvas.padBottomMm)

  const currentSnapshot = tabSnapshot(template, sizeKey, customW, customH, copies, formatPref, printer, labelMode, labelDpi, labelGap)
  const dirty = baseline !== '' && currentSnapshot !== baseline
  useEffect(() => {
    onDirtyChange?.(dirty)
  }, [dirty, onDirtyChange])

  const storeName = readSetting<string>(rawSettings, 'store_name', '')
  const storePhone = readSetting<string>(rawSettings, 'store_phone', '')
  const storeAddress = readSetting<string>(rawSettings, 'store_address', '')

  const labelData = useMemo<LabelData>(
    () => ({
      name: sample.name,
      barcode: sample.barcode,
      price: Number.isFinite(sample.price) ? sample.price : undefined,
      oldPrice: sample.oldPrice == null ? undefined : Number(sample.oldPrice),
      currency,
      expiryText: sample.expiryText,
      batchText: sample.batchText,
      storeName,
      storePhone,
      storeAddress,
    }),
    [sample, currency, storeName, storePhone, storeAddress]
  )

  const save = async () => {
    const finalW = Math.round(clampLabelNumber(customW, 15, 210, 40))
    const finalH = Math.round(clampLabelNumber(customH, 10, 297, 30))
    const finalCopies = Math.round(clampLabelNumber(copies, 1, MAX_COPIES, 3))
    if (sizeKey === 'custom') {
      const invalid = validateLabelInput({ widthMm: finalW, heightMm: finalH }, finalCopies)
      if (invalid) {
        message.error(invalid)
        return
      }
    }
    if (contentWmm < 5 || contentHmm < 5) {
      message.error(t('الهوامش أكبر من مساحة الملصق — قلّل الهوامش أو كبّر المقاس'))
      return
    }
    setSaving(true)
    try {
      await api.settings.update({
        label_size_key: sizeKey,
        label_width_mm: finalW,
        label_height_mm: finalH,
        label_copies: finalCopies,
        label_barcode_format: formatPref,
        label_template: template,
        printer_label_name: printer,
        printer_label_mode: labelMode,
        printer_label_dpi: labelDpi,
        printer_label_gap: labelGap,
      })
      await useSettingsStore.getState().refresh().catch(() => {})
      setCustomW(finalW)
      setCustomH(finalH)
      setCopies(finalCopies)
      setBaseline(tabSnapshot(template, sizeKey, finalW, finalH, finalCopies, formatPref, printer, labelMode, labelDpi, labelGap))
      message.success(t('تم حفظ إعدادات الملصقات'))
      onSaved?.(printer)
    } catch (e: unknown) {
      message.error(e instanceof Error ? e.message : t('فشل الحفظ'))
    } finally {
      setSaving(false)
    }
  }

  const testPrint = async () => {
    if (!printer) {
      message.warning(t('اختر طابعة الملصقات أولاً ثم احفظ'))
      return
    }
    setPrinting(true)
    try {
      // مسار الطباعة يقرأ الطريقة والدقة والفجوة من الإعدادات المحفوظة،
      // فنحفظ إعدادات الطابعة أولاً ليطابق الاختبار ما تراه في النموذج.
      await api.settings.update({
        printer_label_name: printer,
        printer_label_mode: labelMode,
        printer_label_dpi: labelDpi,
        printer_label_gap: labelGap,
      })
      await useSettingsStore.getState().refresh().catch(() => {})
      setBaseline((prev) => {
        if (!prev) return prev
        try {
          const base = JSON.parse(prev) as Record<string, unknown>
          return JSON.stringify({ ...base, printer, labelMode, labelDpi, labelGap })
        } catch {
          return prev
        }
      })
      await printLabelItems([{ data: { ...labelData, barcode: sample.barcode || '1234567890128' }, copies: 1 }], {
        size,
        formatPref,
        template,
        printerName: printer,
        silent: true,
      })
      message.success(t('تم إرسال الملصق التجريبي إلى {printer}', { printer }))
    } catch (e: unknown) {
      message.error(e instanceof Error ? e.message : t('فشلت طباعة الملصق'))
    } finally {
      setPrinting(false)
    }
  }

  const previewFooter = (
    <>
      <Text type="secondary" style={{ display: 'block', marginTop: 10 }}>
        {t('طابعة الملصقات: {printer}', { printer: printer || t('غير مضبوطة') })}
      </Text>

      <Divider style={{ margin: '10px 0' }} />

      <Text strong style={{ display: 'block', marginBottom: 8 }}>{t('بيانات المعاينة (لا تُحفظ)')}</Text>
      <Row gutter={8}>
        <Col xs={24} sm={12}>
          <Field label={t('اسم المنتج')} style={{ marginBottom: 8 }}>
            <Input value={sample.name} onChange={(e) => setSample((s) => ({ ...s, name: e.target.value }))} maxLength={80} />
          </Field>
        </Col>
        <Col xs={24} sm={12}>
          <Field label={t('الباركود')} style={{ marginBottom: 8 }}>
            <Input dir="ltr" value={sample.barcode} onChange={(e) => setSample((s) => ({ ...s, barcode: e.target.value }))} maxLength={50} />
          </Field>
        </Col>
        <Col xs={12} sm={8}>
          <Field label={t('السعر')} style={{ marginBottom: 8 }}>
            <InputNumber min={0} step={1} value={sample.price} onChange={(v) => setSample((s) => ({ ...s, price: Number(v) || 0 }))} style={{ width: '100%' }} />
          </Field>
        </Col>
        <Col xs={12} sm={8}>
          <Field label={t('السعر القديم')} style={{ marginBottom: 8 }}>
            <InputNumber min={0} step={1} value={sample.oldPrice ?? undefined} onChange={(v) => setSample((s) => ({ ...s, oldPrice: v == null ? null : Number(v) }))} style={{ width: '100%' }} />
          </Field>
        </Col>
        <Col xs={12} sm={8}>
          <Field label={t('تاريخ الانتهاء')} style={{ marginBottom: 8 }}>
            <Input value={sample.expiryText} onChange={(e) => setSample((s) => ({ ...s, expiryText: e.target.value }))} maxLength={20} />
          </Field>
        </Col>
        <Col xs={12} sm={12}>
          <Field label={t('رقم الدفعة')} style={{ marginBottom: 8 }}>
            <Input value={sample.batchText} onChange={(e) => setSample((s) => ({ ...s, batchText: e.target.value }))} maxLength={30} />
          </Field>
        </Col>
        <Col xs={12} sm={12}>
          <Field label={t('السعر المعروض')} style={{ marginBottom: 8 }}>
            <Text type="secondary">{formatLabelMoney(sample.price, { decimals: template.price.decimals, currency: template.price.currency || currency, currencyPosition: template.price.currencyPosition })}</Text>
          </Field>
        </Col>
      </Row>

      <Space wrap style={{ marginTop: 4 }}>
        <Button icon={<PrinterOutlined />} loading={printing} disabled={!loaded} onClick={() => void testPrint()}>
          {t('اختبار طباعة الملصق')}
        </Button>
      </Space>
    </>
  )

  return (
    <Form layout="vertical" component="div" requiredMark={false}>
      <LabelPrintSettingsFields
        value={{
          sizeKey,
          customW,
          customH,
          copies,
          formatPref,
          printer,
          labelMode,
          labelDpi,
          labelGap,
        }}
        onChange={(patch: Partial<LabelPrintSettingsValue>) => {
          if (patch.sizeKey !== undefined) setSizeKey(patch.sizeKey)
          if (patch.customW !== undefined) setCustomW(patch.customW)
          if (patch.customH !== undefined) setCustomH(patch.customH)
          if (patch.copies !== undefined) setCopies(patch.copies)
          if (patch.formatPref !== undefined) setFormatPref(patch.formatPref)
          if (patch.printer !== undefined) setPrinter(patch.printer)
          if (patch.labelMode !== undefined) setLabelMode(patch.labelMode)
          if (patch.labelDpi !== undefined) setLabelDpi(patch.labelDpi)
          if (patch.labelGap !== undefined) setLabelGap(patch.labelGap)
        }}
        printers={printers}
        printersLoading={printersLoading}
        onReloadPrinters={() => void loadPrinters(true)}
        savedPrinterMissing={savedLabelPrinterMissing}
      />

      <LabelDesigner
        template={template}
        onChange={setTemplate}
        size={size}
        data={labelData}
        locale={locale}
        currency={currency}
        formatPref={formatPref}
        designExtra={dirty ? <Tag color="orange">{t('تغييرات غير محفوظة')}</Tag> : undefined}
        previewFooter={previewFooter}
      />

      <Alert
        type="info"
        showIcon
        style={{ marginBottom: 16 }}
        message={t('التصميم هنا معاينة حقيقية: كل ما تراه يُطبع بنفس الشكل.')}
        description={t('الباركود يحتاج عرضاً كافياً للمسح — إن ضيّقته كثيراً اختبره بالمسح الضوئي قبل توزيع الملصقات.')}
      />

      <Button
        type="primary"
        size="large"
        icon={<SaveOutlined />}
        loading={saving}
        disabled={!loaded}
        onClick={() => void save()}
        block
        style={{ background: ROYAL, borderColor: ROYAL }}
      >
        {t('حفظ إعدادات الملصقات')}
      </Button>
    </Form>
  )
}

export default LabelSettingsTab
