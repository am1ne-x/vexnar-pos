import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { Modal, Select, InputNumber, Button, message, Checkbox, Tooltip } from 'antd'
import {
  PrinterOutlined,
  SettingOutlined,
  MinusOutlined,
  PlusOutlined,
  CheckCircleOutlined,
  CloseCircleOutlined,
  InfoCircleOutlined,
  BgColorsOutlined,
  BulbOutlined,
  CloseOutlined,
} from '@ant-design/icons'
import { api } from '../../api/client'
import {
  LABEL_SIZES,
  MAX_COPIES,
  buildLabelSheetHtml,
  validateLabelInput,
  resolveBarcodeFormat,
  type BarcodeFormatPref,
  type LabelData,
} from '../../utils/labelPrint'
import { t } from '../../../common/i18n'
import { savedLabelConfig, printLabelItems } from '../../utils/labelSettings'
import { readSetting, useSettingsStore, currencySymbol } from '../../stores/settingsStore'
import { useLocaleStore } from '../../stores/localeStore'
import { resolveProductLabelConfig, type ProductLabelConfig } from '../../../common/utils/labelConfig'
import { ProductLabelDesignerModal } from './ProductLabelDesignerModal'
import '../../styles/label-print.css'

interface PrinterInfo {
  name: string
  isDefault?: boolean
}

export interface LabelPrintPanelProps {
  productName: string
  barcode: string
  /** كل باركودات المنتج (الأساسي + الإضافية) لاختيار أيها يُطبع */
  barcodes?: string[]
  /** نص السعر الجاهز (يُستخدم عند غياب السعر الرقمي) */
  priceText: string
  /** سعر رقمي — يسمح بتطبيق الكسور ورمز العملة من قالب الملصق */
  price?: number
  /** سعر قديم اختياري لطبعه مشطوباً مع شارة التخفيض */
  oldPrice?: number
  expiryText?: string
  batchText?: string
  /** هل للمنتج صورة؟ الصورة معلومة فقط ولا تُطبع على الملصق */
  imageSet: boolean
  formatPref: BarcodeFormatPref
  /** فعّال عندما تكون نافذة المنتج مفتوحة — يُحمّل قائمة الطابعات */
  active: boolean
  /** معرّف المنتج المحفوظ — لازم لتخصيص الملصق (0 = غير محفوظ) */
  productId?: number
  /** إعدادات ملصق خاصة بالمنتج — null/undefined يعني الإعدادات العامة */
  productConfig?: ProductLabelConfig | null
  /** يُبلّغ الصفحة بعد حفظ/مسح تخصيص المنتج */
  onProductConfigSaved?: (config: ProductLabelConfig | null) => void
  /** إغلاق النافذة — زر «إغلاق» في تذييل اللوحة */
  onClose?: () => void
}

/** لوحة طباعة ملصق الباركود — ترتيب واضح: تخصيص وإعدادات ثم معاينة ومعلومات ثم أزرار */
export const LabelPrintPanel: React.FC<LabelPrintPanelProps> = ({
  productName,
  barcode,
  barcodes,
  priceText,
  price,
  oldPrice,
  expiryText,
  batchText,
  imageSet,
  formatPref,
  active,
  productId = 0,
  productConfig,
  onProductConfigSaved,
  onClose,
}) => {
  const settings = useSettingsStore((s) => s.settings)
  const locale = useLocaleStore((s) => s.locale)
  const initialConfig = useMemo(() => savedLabelConfig(settings), [settings])
  const [designerOpen, setDesignerOpen] = useState(false)
  const [localConfig, setLocalConfig] = useState<ProductLabelConfig | null>(productConfig ?? null)
  useEffect(() => {
    setLocalConfig(productConfig ?? null)
  }, [productConfig])
  const effective = useMemo(() => resolveProductLabelConfig(localConfig, initialConfig), [localConfig, initialConfig])
  const [sizeKey, setSizeKey] = useState<string>(effective.sizeKey)
  const [customW, setCustomW] = useState<number>(effective.widthMm)
  const [customH, setCustomH] = useState<number>(effective.heightMm)
  const [copies, setCopies] = useState<number>(effective.copies)
  // مزامنة النموذج عند فتح منتج آخر أو تغيّر تخصيصه المحفوظ
  useEffect(() => {
    setSizeKey(effective.sizeKey)
    setCustomW(effective.widthMm)
    setCustomH(effective.heightMm)
    setCopies(effective.copies)
  }, [effective.sizeKey, effective.widthMm, effective.heightMm, effective.copies])
  const [printers, setPrinters] = useState<PrinterInfo[]>([])
  const [printerName, setPrinterName] = useState<string>('')
  const [printing, setPrinting] = useState(false)
  const [printersLoading, setPrintersLoading] = useState(false)

  const loadPrinters = useCallback(async (notify = false) => {
    setPrintersLoading(true)
    try {
      const r = (await api.printer.listPrinters()) as unknown
      const arr = Array.isArray(r) ? (r as PrinterInfo[]) : []
      setPrinters(arr)
      if (notify && arr.length === 0) {
        message.info(t('لا توجد طابعات مثبتة على هذا الجهاز — ثبّت تعريف الطابعة أولاً'))
      }
      // الأولوية لطابعة الملصقات المحفوظة في الإعدادات، ثم الافتراضية في Windows
      let preferredName = ''
      try {
        const cfg = (await api.printer.config()) as { labelName?: string } | undefined
        preferredName = cfg?.labelName || ''
      } catch { /* تجاهل */ }
      const preferred = preferredName && arr.some((p) => p.name === preferredName) ? preferredName : ''
      const def = arr.find((p) => p.isDefault)
      setPrinterName((cur) => cur || preferred || (def ? def.name : ''))
    } catch (e: unknown) {
      setPrinters([])
      if (notify) message.error(e instanceof Error ? e.message : t('تعذر جلب قائمة الطابعات'))
    } finally {
      setPrintersLoading(false)
    }
  }, [])

  // قائمة طابعات Windows المثبتة فعلياً
  useEffect(() => {
    if (active) loadPrinters()
  }, [active, loadPrinters])

  const size = useMemo(() => {
    if (sizeKey === 'custom') return { widthMm: Number(customW) || 0, heightMm: Number(customH) || 0 }
    const s = LABEL_SIZES.find((x) => x.key === sizeKey) || LABEL_SIZES.find((x) => x.key === '40x30') || LABEL_SIZES[0]
    return { widthMm: s.widthMm, heightMm: s.heightMm }
  }, [sizeKey, customW, customH])

  // كل باركودات المنتج — يمكن اختيار أيها يُطبع، أو طباعة ملصق لكل واحد
  const barcodeOptions = useMemo(() => {
    const all = [barcode, ...(barcodes ?? [])]
    return Array.from(new Set(all.map((b) => String(b ?? '').trim()).filter(Boolean)))
  }, [barcode, barcodes])
  const [selectedBarcode, setSelectedBarcode] = useState<string>(barcode)
  const [printAll, setPrintAll] = useState(false)
  useEffect(() => {
    setSelectedBarcode(barcode)
    setPrintAll(false)
  }, [barcode])
  useEffect(() => {
    if (selectedBarcode && !barcodeOptions.includes(selectedBarcode)) setSelectedBarcode(barcodeOptions[0] || barcode)
  }, [barcodeOptions, selectedBarcode, barcode])

  const bc = (selectedBarcode || barcode).trim()
  // التخصيص الخاص بالمنتج يتقدّم على الإعدادات العامة؛ غيابه يعني الوراثة الكاملة.
  // داخل التخصيص تُحترم صيغة الباركود المحفوظة فيه حتى لو كانت «تلقائي».
  const effectiveFormat: BarcodeFormatPref = localConfig
    ? (localConfig.barcodeFormat === 'auto' && formatPref !== 'auto' ? formatPref : effective.barcodeFormat)
    : formatPref === 'auto'
      ? initialConfig.formatPref
      : formatPref
  const template = effective.template
  const hasCustomConfig = localConfig !== null
  const resolved = useMemo(() => resolveBarcodeFormat(bc, effectiveFormat), [bc, effectiveFormat])

  const storeName = readSetting<string>(settings, 'store_name', '')
  const storePhone = readSetting<string>(settings, 'store_phone', '')
  const storeAddress = readSetting<string>(settings, 'store_address', '')

  const labelData = useMemo<LabelData>(
    () => ({
      name: productName,
      barcode: bc,
      price: typeof price === 'number' && Number.isFinite(price) ? price : undefined,
      oldPrice: typeof oldPrice === 'number' && Number.isFinite(oldPrice) ? oldPrice : undefined,
      currency: currencySymbol(),
      priceText,
      expiryText,
      batchText,
      storeName,
      storePhone,
      storeAddress,
    }),
    [productName, bc, price, oldPrice, priceText, expiryText, batchText, storeName, storePhone, storeAddress]
  )

  // معاينة حقيقية بمقياس — نفس HTML الطباعة (ملصق واحد)
  const previewHtml = useMemo(() => {
    try {
      return buildLabelSheetHtml({ ...labelData, barcode: bc }, size, 1, effectiveFormat, template)
    } catch {
      return ''
    }
  }, [labelData, bc, size, effectiveFormat, template])

  // مقياس المعاينة: يبدأ من أبعاد الملصق المادية ويُقصّ ليدخل في مساحة اللوحة
  const previewScale = useMemo(() => {
    const wPx = Math.max(1, size.widthMm * 3.78)
    const hPx = Math.max(1, size.heightMm * 3.78)
    return Math.max(0.12, Math.min(2.2, 320 / wPx, 220 / hPx))
  }, [size.widthMm, size.heightMm])

  const checks = [
    { ok: productName.trim().length > 0, label: t('اسم المنتج'), required: true },
    { ok: priceText.trim().length > 0, label: t('سعر البيع'), required: true },
    { ok: imageSet, label: t('صورة المنتج'), required: false },
  ]

  const handlePrint = async () => {
    const err = validateLabelInput(size, copies)
    if (err) return message.error(err)
    const codes = printAll && barcodeOptions.length > 0 ? barcodeOptions : [bc]
    const total = codes.length * copies
    setPrinting(true)
    try {
      const items = codes.map((code) => ({ data: { ...labelData, barcode: code }, copies }))
      const res = (await printLabelItems(items, {
        size,
        formatPref: effectiveFormat,
        template,
        printerName,
        silent: !!printerName,
      })) as { printed?: boolean; printerUsed?: string; cancelled?: boolean } | undefined
      if (res && res.cancelled) return message.info(t('تم إلغاء الطباعة'))
      if (res && res.printed === false) return
      message.success(printerName ? t('تمت طباعة {count} ملصق على {printer} ✓', { count: total, printer: printerName }) : t('تم إرسال الملصقات للطابعة ✓'))
    } catch (e: unknown) {
      message.error(e instanceof Error ? e.message : t('فشلت الطباعة — تحقق من الطابعة والاتصال'))
    }
    setPrinting(false)
  }

  const openFullSettings = async () => {
    try {
      await api.window.openSettings()
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : ''
      message.info(msg === 'WEB_MODE_POPUP' ? t('إعدادات الطابعات متاحة في نسخة سطح المكتب فقط') : t('تعذر فتح إعدادات الطابعات'))
    }
  }

  const stepCopies = (delta: number) => setCopies((v) => Math.max(1, Math.min(MAX_COPIES, v + delta)))

  return (
    <div className="lp-body">
      {/* شريط التخصيص والتلميح */}
      <div className="lp-hint">
        <Button
          className="lp-customize"
          icon={<BgColorsOutlined />}
          onClick={() => setDesignerOpen(true)}
          disabled={!productId}
        >
          {t('تخصيص الملصق')}
        </Button>
        <div className="lp-hint-text">
          {t('يمكنك تحديد حجم الملصق وعدد النسخ وطريقة الطباعة المناسبة.')}
        </div>
        <Tooltip
          title={
            hasCustomConfig
              ? t('هذا المنتج يستخدم قالباً خاصاً به، بينما المقاس والنسخ وصيغة الباركود تتبع الإعدادات العامة.')
              : t('يستخدم هذا المنتج إعدادات الملصق العامة المحفوظة في الإعدادات.')
          }
        >
          <BulbOutlined className="lp-hint-icon" />
        </Tooltip>
      </div>

      {/* إعدادات الطباعة الأساسية */}
      <div className="lp-settings">
        <div className="lp-field">
          <span>{t('حجم الملصق')}</span>
          <Select
            value={sizeKey}
            onChange={setSizeKey}
            style={{ width: '100%' }}
            options={LABEL_SIZES.map((s) => ({ value: s.key, label: s.key === 'custom' ? t('مخصص...') : t('{width} × {height} مم', { width: s.widthMm, height: s.heightMm }) }))}
          />
        </div>
        <div className="lp-field">
          <span>{t('الطابعة المتاحة')}</span>
          <Select
            value={printerName}
            onChange={setPrinterName}
            style={{ width: '100%' }}
            placeholder={printers.length ? t('اختر الطابعة') : t('طابعة النظام (حوار الطباعة)')}
            allowClear
            loading={printersLoading}
            options={printers.map((p) => ({ value: p.name, label: `${p.name}${p.isDefault ? ` ${t('(افتراضية)')}` : ''}` }))}
          />
        </div>
        <div className="lp-field lp-field-copies">
          <span>{t('عدد النسخ')}</span>
          <div className="lp-stepper">
            <Button
              type="text"
              size="small"
              aria-label={t('إنقاص النسخ')}
              icon={<MinusOutlined />}
              onClick={() => stepCopies(-1)}
              disabled={copies <= 1}
            />
            <div className="lp-stepper-value">{copies}</div>
            <Button
              type="text"
              size="small"
              aria-label={t('زيادة النسخ')}
              icon={<PlusOutlined />}
              onClick={() => stepCopies(1)}
              disabled={copies >= MAX_COPIES}
            />
          </div>
        </div>
      </div>

      {sizeKey === 'custom' && (
        <div className="lp-custom-size">
          <div className="lp-field">
            <span>{t('العرض (مم)')}</span>
            <InputNumber min={15} max={210} value={customW} onChange={(v) => setCustomW(Number(v) || 0)} style={{ width: '100%' }} />
          </div>
          <div className="lp-field">
            <span>{t('الارتفاع (مم)')}</span>
            <InputNumber min={10} max={297} value={customH} onChange={(v) => setCustomH(Number(v) || 0)} style={{ width: '100%' }} />
          </div>
        </div>
      )}

      {barcodeOptions.length > 1 && (
        <div className="lp-barcode-row">
          <div className="lp-field lp-barcode-field">
            <span>{t('الباركود المراد طباعته')}</span>
            <Select
              value={bc}
              onChange={(v) => { setSelectedBarcode(String(v)); setPrintAll(false) }}
              style={{ width: '100%' }}
              options={barcodeOptions.map((code) => ({ value: code, label: code }))}
              disabled={printAll}
            />
          </div>
          <Checkbox checked={printAll} onChange={(e) => setPrintAll(e.target.checked)}>
            {t('طباعة ملصق لكل باركود ({count})', { count: barcodeOptions.length })}
          </Checkbox>
        </div>
      )}

      {printers.length === 0 && (
        <div className="lp-printer-note">{t('لم تُكتشف طابعات — ستُفتح نافذة طباعة النظام عند الضغط على طباعة')}</div>
      )}

      {/* المعاينة ومعلومات الملصق */}
      <div className="lp-panels">
        <section className="lp-panel lp-preview">
          <div className="lp-preview-head">
            <span>{t('معاينة حقيقية')}</span>
            <span className="lp-dims">{t('{width} × {height} مم', { width: size.widthMm, height: size.heightMm })}</span>
          </div>
          <div className="lp-preview-stage">
            {previewHtml ? (
              <iframe
                title={t('معاينة الملصق')}
                srcDoc={previewHtml}
                style={{
                  width: `${size.widthMm * 3.78 * previewScale + 2}px`,
                  height: `${size.heightMm * 3.78 * previewScale + 2}px`,
                }}
              />
            ) : (
              <div className="lp-preview-empty">{t('تعذرت معاينة الملصق — تحقق من المقاس والقالب')}</div>
            )}
          </div>
        </section>

        <section className="lp-panel lp-info">
          <div className="lp-info-head">
            <span>{t('معلومات الملصق')}</span>
            <SettingOutlined />
          </div>
          <div className="lp-info-body">
            {checks.map((c) => (
              <div key={c.label} className="lp-check-row">
                <span>{c.label}</span>
                {c.ok ? (
                  <CheckCircleOutlined className="lp-ok" />
                ) : c.required ? (
                  <CloseCircleOutlined className="lp-bad" />
                ) : (
                  <InfoCircleOutlined className="lp-neutral" />
                )}
              </div>
            ))}
            <div className="lp-check-note">{t('الصورة لا تُطبع على الملصق — للمعلومة فقط.')}</div>
            <div className="lp-check-row">
              <span>{bc ? t('الباركود') : t('بدون باركود (اختياري)')}</span>
              {bc ? <CheckCircleOutlined className="lp-ok" /> : <InfoCircleOutlined className="lp-neutral" />}
            </div>
            {!bc && (
              <div className="lp-check-note">{t('المنتج بلا باركود — سيُطبع الملصق بالاسم والسعر فقط.')}</div>
            )}
            {resolved.fallback && (
              <div className="lp-check-note lp-warn">{t('القيمة لا تصلح لـ EAN-13 — ستُطبع CODE128')}</div>
            )}
          </div>
        </section>
      </div>

      {/* أزرار الإجراءات */}
      <div className="lp-footer">
        <Button
          type="primary"
          icon={<PrinterOutlined />}
          loading={printing}
          onClick={handlePrint}
          className="lp-print"
        >
          {t('طباعة الملصق')}
        </Button>
        <Button icon={<SettingOutlined />} onClick={() => void openFullSettings()} className="lp-settings-btn">
          {t('إعدادات الطباعة')}
        </Button>
        {onClose && (
          <Button icon={<CloseOutlined />} onClick={onClose} className="lp-close">
            {t('إغلاق')}
          </Button>
        )}
      </div>

      <ProductLabelDesignerModal
        open={designerOpen}
        productId={productId}
        productName={productName || t('منتج')}
        labelData={labelData}
        globalConfig={initialConfig}
        productFormatPref={effectiveFormat}
        currency={labelData.currency || currencySymbol()}
        locale={locale}
        currentConfig={localConfig}
        onClose={() => setDesignerOpen(false)}
        onSaved={(next) => {
          setLocalConfig(next)
          onProductConfigSaved?.(next)
        }}
      />
    </div>
  )
}

interface ModalProps {
  open: boolean
  productName: string
  barcode: string
  /** كل باركودات المنتج (الأساسي + الإضافية) */
  barcodes?: string[]
  priceText: string
  price?: number
  oldPrice?: number
  expiryText?: string
  batchText?: string
  /** هل للمنتج صورة؟ معلومة فقط — لا تُطبع على الملصق */
  imageSet?: boolean
  formatPref?: BarcodeFormatPref
  onClose: () => void
  productId?: number
  productConfig?: ProductLabelConfig | null
  onProductConfigSaved?: (config: ProductLabelConfig | null) => void
}

/** نافذة طباعة مستقلة — تُفتح فقط عند طلب الطباعة، وتعيد استخدام لوحة المعاينة والإعدادات */
export const LabelPrintModal: React.FC<ModalProps> = ({
  open,
  productName,
  barcode,
  barcodes,
  priceText,
  price,
  oldPrice,
  expiryText,
  batchText,
  imageSet = true,
  formatPref = 'auto',
  onClose,
  productId = 0,
  productConfig = null,
  onProductConfigSaved,
}) => {
  return (
    <Modal
      className="lp-modal"
      title={<span className="lp-title"><PrinterOutlined />{t('طباعة ملصق الباركود')}</span>}
      open={open}
      onCancel={onClose}
      width={760}
      centered
      destroyOnClose
      footer={null}
      styles={{ body: { padding: 0 } }}
    >
      <LabelPrintPanel
        productName={productName}
        barcode={barcode}
        barcodes={barcodes}
        priceText={priceText}
        price={price}
        oldPrice={oldPrice}
        expiryText={expiryText}
        batchText={batchText}
        imageSet={imageSet}
        formatPref={formatPref}
        active={open}
        productId={productId}
        productConfig={productConfig}
        onProductConfigSaved={onProductConfigSaved}
        onClose={onClose}
      />
    </Modal>
  )
}

export default LabelPrintModal
