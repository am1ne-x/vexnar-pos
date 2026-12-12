import React, { useEffect, useMemo, useRef, useState } from 'react'
import { Alert, Button, Card, Col, Collapse, Form, Input, InputNumber, Modal, Popconfirm, Radio, Row, Select, Space, Switch, Tabs, Tag, Typography, message } from 'antd'
import { ArrowRightOutlined, DeleteOutlined, PictureOutlined, PlusOutlined, PrinterOutlined, ReloadOutlined, SaveOutlined, TagsOutlined, UndoOutlined } from '@ant-design/icons'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { api } from '../api/client'
import { paperWidthCssPx, renderInvoiceHtml, type PrintInvoiceData } from '../../common/utils/invoiceRender'
import { INVOICE_FONT_OPTIONS, INVOICE_LOGO_MAX_CHARS, normalizeInvoiceTemplate } from '../../common/utils/invoiceTemplate'
import { parseInvoiceHeaderFields } from '../../common/utils/invoiceFields'
import { provisionErrorText } from '../../common/utils/printerProvision'
import { LabelSettingsTab } from '../components/settings/LabelSettingsTab'
import { useLocaleStore } from '../stores/localeStore'
import { useSettingsStore, readSetting } from '../stores/settingsStore'
import { isStandaloneSettings } from '../utils/posWindow'
import { getI18nLocale, t } from '../../common/i18n'
import '../styles/settings.css'

const { Text } = Typography

/** اللون الأزرق الموحد لأزرار الحفظ في الإعدادات */
const ROYAL = '#1f5fbf'

interface PrinterOption {
  name: string
  isDefault?: boolean
  driverName?: string
  portName?: string
  paperNames?: string[]
  offline?: boolean
  deviceId?: string
  vid?: string
  pid?: string
  model?: string
  protocol?: 'escpos' | 'tspl' | 'zpl' | 'unknown'
  classification?: {
    family: 'receipt' | 'label' | 'unknown'
    confidence: 'high' | 'medium' | 'low'
    suggestedWidth?: '58mm' | '80mm'
    reasons: string[]
  }
}

interface DevicePrinterConfig {
  invoiceName: string
  labelName: string
  width: '58mm' | '80mm'
  mode: 'escpos' | 'html'
  labelMode: 'tspl' | 'html'
  labelDpi: 203 | 300
  labelGapMm: number
}

interface PrinterDeviceInfo {
  deviceId: string
  name?: string
  manufacturer?: string
  vid?: string
  pid?: string
  serial?: string
  status?: string
  hasQueue: boolean
  queueName?: string
  portName?: string
  model?: string
  protocol?: 'escpos' | 'tspl' | 'zpl' | 'unknown'
}

interface PrinterDiscovery {
  printers?: PrinterOption[]
  devices?: PrinterDeviceInfo[]
  needsSetup?: PrinterDeviceInfo[]
  agentAvailable?: boolean
  suggestion?: {
    invoiceName: string
    labelName: string
    width: '58mm' | '80mm'
    invoiceMode: 'escpos' | 'html'
    labelMode: 'tspl' | 'html'
    ambiguous: boolean
    notes: string[]
  } | null
  config?: DevicePrinterConfig | null
}

interface InvoiceFormValues {
  invoiceFields?: unknown
  printerName?: string
  printerWidth?: string
  printerMode?: string
  tpl?: unknown
}

const ALIGN_OPTIONS = [
  { value: 'right', label: 'يمين' },
  { value: 'center', label: 'وسط' },
  { value: 'left', label: 'يسار' },
]
const SEPARATOR_OPTIONS = [
  { value: 'dashed', label: 'متقطع ---' },
  { value: 'solid', label: 'متصل ———' },
  { value: 'double', label: 'مزدوج ═══' },
  { value: 'dotted', label: 'منقط ···' },
  { value: 'none', label: 'بدون فاصل' },
]
const DATE_OPTIONS = [
  { value: 'datetime', label: 'التاريخ والوقت (2026/11/01 06:30 ص)' },
  { value: 'date', label: 'التاريخ فقط (2026/11/01)' },
  { value: 'time', label: 'الوقت فقط (06:30 ص)' },
]
const CURRENCY_POSITION_OPTIONS = [
  { value: 'after', label: 'بعد الرقم (100.00 دج)' },
  { value: 'before', label: 'قبل الرقم (دج 100.00)' },
]
const DECIMAL_OPTIONS = [
  { value: 0, label: 'بدون كسور (100)' },
  { value: 1, label: 'رقم عشري واحد (100.5)' },
  { value: 2, label: 'رقمان عشريان (100.50)' },
]
const FONT_OPTIONS = INVOICE_FONT_OPTIONS.map((f) => ({ value: f, label: f }))

/** القيمة المنطقية قد تصل نصاً من قاعدة البيانات أو ملف إعدادات قديم */
function asBool(value: unknown, fallback: boolean): boolean {
  if (value === undefined || value === null || value === '') return fallback
  if (typeof value === 'boolean') return value
  if (typeof value === 'number') return value !== 0
  return value === 'true' || value === '1'
}

const tp = (path: string): string[] => ['tpl', ...path.split('.')]

/** حقل في شبكة التخصيص — مسار الحقل داخل القالب (مثل header.nameFontPt) */
const Field: React.FC<{ path: string; label: string; extra?: string; valuePropName?: string; children: React.ReactNode }> = ({
  path,
  label,
  extra,
  valuePropName,
  children,
}) => (
  <Col xs={24} md={12}>
    <Form.Item name={tp(path)} label={label} extra={extra} valuePropName={valuePropName} style={{ marginBottom: 12 }}>
      {children}
    </Form.Item>
  </Col>
)

const num = (min: number, max: number, step = 1) => <InputNumber min={min} max={max} step={step} style={{ width: '100%' }} />
const txt = (maxLength = 200) => <Input maxLength={maxLength} />
const toggle = <Switch />
const sel = (options: Array<{ value: string | number; label: string }>) => <Select options={options.map((option) => ({ ...option, label: t(option.label) }))} />

/** ضغط الشعار إلى عرض مناسب للطابعة الحرارية (أبيض وأسود تقريباً) مع الحفاظ على الحجم ضمن الحد */
function compressLogo(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(new Error(t('تعذر قراءة الملف')))
    reader.onload = () => {
      const img = new Image()
      img.onerror = () => reject(new Error(t('تعذر فتح الصورة')))
      img.onload = () => {
        const srcW = img.naturalWidth || 384
        const w = Math.min(384, srcW)
        const h = Math.max(1, Math.round(((img.naturalHeight || w) * w) / srcW))
        const canvas = document.createElement('canvas')
        canvas.width = w
        canvas.height = h
        const ctx = canvas.getContext('2d')
        if (!ctx) return reject(new Error(t('المتصفح لا يدعم معالجة الصور')))
        ctx.fillStyle = '#fff'
        ctx.fillRect(0, 0, w, h)
        ctx.drawImage(img, 0, 0, w, h)
        let out = canvas.toDataURL('image/png')
        if (out.length > INVOICE_LOGO_MAX_CHARS) out = canvas.toDataURL('image/jpeg', 0.85)
        if (out.length > INVOICE_LOGO_MAX_CHARS) return reject(new Error(t('الشعار كبير جداً حتى بعد التصغير — جرّب صورة أبسط')))
        resolve(out)
      }
      img.src = String(reader.result)
    }
    reader.readAsDataURL(file)
  })
}

/** صفحة إعدادات الفاتورة الكاملة — تُفتح من تبويب "الفاتورة" في الإعدادات */
export const InvoiceSettings: React.FC = () => {
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const locale = useLocaleStore((s) => s.locale)
  const [form] = Form.useForm<InvoiceFormValues>()
  const values = Form.useWatch([], form) as InvoiceFormValues | undefined
  const [store, setStore] = useState({ storeName: '', storeAddress: '', storePhone: '' })
  const [rawSettings, setRawSettings] = useState<Record<string, unknown>>({})
  const [printers, setPrinters] = useState<PrinterOption[]>([])
  const [printersLoading, setPrintersLoading] = useState(false)
  const [printersRefreshedAt, setPrintersRefreshedAt] = useState<number | null>(null)
  const [discovery, setDiscovery] = useState<PrinterDiscovery | null>(null)
  const [discovering, setDiscovering] = useState(false)
  const [applyingSetup, setApplyingSetup] = useState(false)
  const [provisioningId, setProvisioningId] = useState('')
  const [diagnosing, setDiagnosing] = useState(false)
  const [testingPrinter, setTestingPrinter] = useState('')
  const [saving, setSaving] = useState(false)
  const [printingTest, setPrintingTest] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [previewMode, setPreviewMode] = useState<'paid' | 'debt'>('paid')
  const [activeTab, setActiveTab] = useState<string>(searchParams.get('tab') === 'labels' ? 'labels' : 'invoice')
  const [labelDirty, setLabelDirty] = useState(false)
  const [labelPrinter, setLabelPrinter] = useState('')
  const confirmLeaveLabels = (action: () => void) => {
    if (activeTab !== 'labels' || !labelDirty) {
      action()
      return
    }
    Modal.confirm({
      title: t('لديك تغييرات غير محفوظة في إعدادات الملصقات'),
      content: t('هل تريد المغادرة دون حفظها؟'),
      okText: t('مغادرة دون حفظ'),
      cancelText: t('البقاء'),
      okButtonProps: { danger: true },
      onOk: action,
    })
  }
  const changeTab = (key: string) => {
    if (key === activeTab) return
    confirmLeaveLabels(() => {
      setActiveTab(key)
      navigate(`/settings/invoice${key === 'labels' ? '?tab=labels' : ''}`, { replace: true })
    })
  }
  const goBack = () => {
    confirmLeaveLabels(() => navigate('/settings'))
  }
  const logoInput = useRef<HTMLInputElement>(null)

  const loadPrinters = async (force = false, notify = false) => {
    setPrintersLoading(true)
    try {
      const r = (await api.printer.listPrinters(force)) as PrinterOption[]
      const arr = Array.isArray(r) ? r : []
      setPrinters(arr)
      setPrintersRefreshedAt(Date.now())
      if (notify && arr.length === 0) message.info(t('لا توجد طابعات مثبتة على هذا الجهاز — ثبّت تعريف الطابعة أولاً'))
    } catch (e: unknown) {
      setPrinters([])
      message.error(e instanceof Error ? e.message : t('تعذر جلب قائمة الطابعات'))
    } finally {
      setPrintersLoading(false)
    }
  }

  const load = async () => {
    try {
      const raw = (await api.settings.get()) as { merged?: Record<string, unknown> } & Record<string, unknown>
      const s = (raw.merged || raw) as Record<string, unknown>
      // إعداد الطابعات محلي لهذا الجهاز — أولوية على الإعدادات المشتركة
      let device: DevicePrinterConfig | null = null
      try {
        device = (await api.printer.config()) as DevicePrinterConfig
      } catch {
        device = null
      }
      setStore({
        storeName: String(s.store_name ?? ''),
        storeAddress: String(s.store_address ?? ''),
        storePhone: String(s.store_phone ?? ''),
      })
      form.setFieldsValue({
        invoiceFields: parseInvoiceHeaderFields(s.invoice_fields),
        printerName: (device?.invoiceName || (s.printer_name ? String(s.printer_name) : '')) || undefined,
        printerWidth: device?.width || String(s.printer_width || '80mm'),
        printerMode: device?.mode || String(s.printer_mode || 'escpos'),
        tpl: normalizeInvoiceTemplate(s.invoice_template, locale),
      })
      setRawSettings(s)
      setLabelPrinter(String(device?.labelName || s.printer_label_name || ''))
      setLoaded(true)
      setLoadError('')
    } catch (e: unknown) {
      setLoaded(false)
      const text = e instanceof Error ? e.message : t('تعذر تحميل إعدادات الفاتورة')
      setLoadError(text)
      message.error(text)
    }
  }

  /** كشف طابعات هذا الجهاز ونوعها — لا يُستدعى في الفحص الدوري كل 8 ثوانٍ */
  const loadDiscovery = async (notify = false) => {
    setDiscovering(true)
    try {
      const result = (await api.printer.discoverPrinters()) as PrinterDiscovery | undefined
      setDiscovery(result || null)
      if (notify && !(result?.printers || []).length) {
        message.info(t('لم نجد طابعات مثبتة — ثبّت تعريف الطابعة ثم أعد الكشف'))
      }
    } catch (e: unknown) {
      setDiscovery(null)
      if (notify) message.error(e instanceof Error ? e.message : t('تعذر كشف الطابعات'))
    } finally {
      setDiscovering(false)
    }
  }

  /** اعتماد التوزيع المقترح على هذا الجهاز فقط (لا يغيّر إعدادات جهاز آخر) */
  const applyDiscovery = async () => {
    const suggestion = discovery?.suggestion
    if (!suggestion) {
      message.info(t('لا يوجد اقتراح لتوزيع الطابعات'))
      return
    }
    setApplyingSetup(true)
    try {
      const cfg = (await api.printer.savePrinterSetup({
        invoiceName: suggestion.invoiceName,
        labelName: suggestion.labelName,
        width: suggestion.width,
        invoiceMode: suggestion.invoiceMode,
        labelMode: suggestion.labelMode,
      })) as DevicePrinterConfig
      form.setFieldsValue({
        printerName: cfg.invoiceName || undefined,
        printerWidth: cfg.width,
        printerMode: cfg.mode,
      })
      setLabelPrinter(cfg.labelName || '')
      setDiscovery((prev) => (prev ? { ...prev, config: cfg } : prev))
      message.success(t('اعتُمد توزيع الطابعات على هذا الجهاز — راجع الاختيار ثم احفظ'))
    } catch (e: unknown) {
      message.error(e instanceof Error ? e.message : t('تعذر اعتماد إعداد الطابعات'))
    } finally {
      setApplyingSetup(false)
    }
  }

  useEffect(() => {
    void load()
    void loadPrinters(true)
    void loadDiscovery()
  }, [])

  /** وصل/فصل طابعة USB: نحدّث القائمة والكشف دون تدخل المستخدم */
  useEffect(() => {
    const unsubscribe = api.printer.onPrintersChanged?.(() => {
      void loadPrinters(true)
      void loadDiscovery()
    })
    return typeof unsubscribe === 'function' ? unsubscribe : undefined
  }, [])

  /** تقرير تشخيص يُحفظ على سطح المكتب — بديل عن أوامر PowerShell للدعم */
  const runDiagnose = async () => {
    setDiagnosing(true)
    try {
      const r = (await api.printer.diagnosePrinters()) as { path?: string; text?: string; agentAvailable?: boolean }
      if (r?.path) {
        Modal.success({
          title: t('تم إنشاء تقرير تشخيص الطابعات'),
          content: t('حُفظ الملف على سطح المكتب: {path}', { path: r.path }),
        })
      } else {
        Modal.info({
          title: t('تقرير تشخيص الطابعات'),
          width: 800,
          content: (
            <pre style={{ maxHeight: 420, overflow: 'auto', whiteSpace: 'pre-wrap', direction: 'ltr', fontSize: 12 }}>
              {String(r?.text || '')}
            </pre>
          ),
        })
      }
    } catch (e: unknown) {
      message.error(e instanceof Error ? e.message : t('تعذر إنشاء تقرير التشخيص'))
    } finally {
      setDiagnosing(false)
    }
  }

  /** تجهيز طابعة USB موصولة بلا طابور — قد تظهر نافذة صلاحيات Windows مرة واحدة */
  const provisionDevice = async (deviceId: string) => {
    setProvisioningId(deviceId)
    try {
      const result = (await api.printer.provisionPrinter(deviceId)) as {
        ok?: boolean
        error?: string
        queueName?: string
        message?: string
        detail?: string
        logPath?: string
        autoAssigned?: 'invoice' | 'label' | null
      }
      if (result?.ok) {
        if (result.autoAssigned === 'invoice') {
          form.setFieldsValue({ printerName: result.queueName })
          message.success(t('تم تجهيز الطابعة وتعيينها طابعةً للفاتورة تلقائيًا: {name}', { name: result.queueName || '' }))
        } else if (result.autoAssigned === 'label') {
          setLabelPrinter(result.queueName || '')
          message.success(t('تم تجهيز الطابعة وتعيينها لملصقات الباركود تلقائيًا: {name}', { name: result.queueName || '' }))
        } else {
          message.success(t('تم تجهيز الطابعة: {name}', { name: result.queueName || '' }))
        }
      } else if (
        result?.error === 'agent_failed' ||
        result?.error === 'exception' ||
        result?.error === 'agent_crashed'
      ) {
        Modal.error({
          title: t('تعذر تجهيز الطابعة'),
          width: 640,
          content: (
            <div>
              <p>{provisionErrorText(result?.error, result?.message)}</p>
              {result.detail ? (
                <pre style={{ maxHeight: 220, overflow: 'auto', whiteSpace: 'pre-wrap', direction: 'ltr', fontSize: 12 }}>
                  {result.detail}
                </pre>
              ) : null}
              {result.logPath ? (
                <p style={{ fontSize: 12, opacity: 0.75 }}>{t('سجل الأداة: {path}', { path: result.logPath })}</p>
              ) : null}
              <p style={{ fontSize: 12 }}>
                {t('يمكنك إضافة الطابعة من ويندوز نفسه الآن، ثم الضغط على «إعادة الكشف» — البرنامج سيعرضها ويسمح باختيارها.')}
              </p>
              <Button
                size="small"
                icon={<PrinterOutlined />}
                onClick={() => {
                  void api.printer.openWindowsPrinterSettings()
                }}
              >
                {t('أضف الطابعة من إعدادات ويندوز')}
              </Button>
              <p style={{ fontSize: 12, marginTop: 10 }}>{t('وإن تكرّر الفشل: اضغط «تشخيص الطابعات» وأرسل الملف للدعم.')}</p>
            </div>
          ),
        })
      } else {
        message.error(provisionErrorText(result?.error, result?.message))
      }
      await loadPrinters(true)
      await loadDiscovery()
    } catch (e: unknown) {
      message.error(e instanceof Error ? e.message : t('تعذر تجهيز الطابعة'))
    } finally {
      setProvisioningId('')
    }
  }

  /** تعيين طابعة لدور على هذا الجهاز فقط (لا يغيّر أجهزة المحل الأخرى) */
  const assignPrinter = async (role: 'invoice' | 'label', name: string, deviceId?: string) => {
    try {
      if (role === 'invoice') form.setFieldsValue({ printerName: name })
      else setLabelPrinter(name)
      await api.printer.savePrinterSetup(
        role === 'invoice'
          ? { invoiceName: name, ...(deviceId ? { invoiceDeviceId: deviceId } : {}) }
          : { labelName: name, ...(deviceId ? { labelDeviceId: deviceId } : {}) }
      )
      message.success(
        role === 'invoice'
          ? t('صارت «{name}» طابعة الفاتورة على هذا الجهاز', { name })
          : t('صارت «{name}» طابعة الملصقات على هذا الجهاز', { name })
      )
      await loadDiscovery()
    } catch (e: unknown) {
      message.error(e instanceof Error ? e.message : t('تعذر حفظ تعيين الطابعة'))
    }
  }

  /** طباعة تجريبية مباشرة على الطابعة المختارة */
  const testPrinter = async (name: string, kind: 'receipt' | 'label') => {
    setTestingPrinter(name)
    try {
      await api.printer.testPrint(name, kind)
      message.success(t('تم إرسال الطباعة التجريبية إلى {name}', { name }))
    } catch (e: unknown) {
      message.error(e instanceof Error ? e.message : t('تعذرت الطباعة التجريبية'))
    } finally {
      setTestingPrinter('')
    }
  }

  /**
   * كشف الطابعات المربوطة حديثاً أثناء بقاء الصفحة مفتوحة:
   * - عند رجوع التركيز إلى النافذة
   * - فحص دوري خفيف كل 8 ثوانٍ (يتوقف عند إخفاء النافذة)
   */
  useEffect(() => {
    let timer: number | undefined
    const refresh = () => {
      if (document.hidden) return
      void loadPrinters(true)
    }
    const start = () => {
      if (timer === undefined) timer = window.setInterval(refresh, 8000)
    }
    const stop = () => {
      if (timer !== undefined) {
        window.clearInterval(timer)
        timer = undefined
      }
    }
    const onVisibility = () => (document.hidden ? stop() : start())
    start()
    window.addEventListener('focus', refresh)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      stop()
      window.removeEventListener('focus', refresh)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [])

  const previewWidth: '58mm' | '80mm' = values?.printerWidth === '58mm' ? '58mm' : '80mm'
  /** طابعات وهمية لا تُعرض في بطاقة التعيين (PDF/XPS/OneNote/Fax) */
  const assignablePrinters = (discovery?.printers || []).filter(
    (p) => !/print to pdf|microsoft xps|onenote|shared fax|\bfax\b/i.test(`${p.name} ${p.driverName ?? ''}`)
  )
  /** الطابعة المحفوظة قد تكون فُصلت من USB — ننبّه بدل إفراغ الحقل بصمت */
  const selectedPrinterName = String(values?.printerName || '')
  const savedPrinterMissing =
    !!selectedPrinterName && printers.length > 0 && !printers.some((p) => p.name === selectedPrinterName)
  const tpl = useMemo(() => normalizeInvoiceTemplate(values?.tpl, locale), [values?.tpl, locale])
  const logoSet = !!tpl.logo.dataUrl

  const previewHtml = useMemo(() => {
    const settings = useSettingsStore.getState().settings
    const paid = previewMode === 'debt' ? 2000 : 4000
    const finalAmount = 3750
    const taxEnabled = readSetting<boolean>(settings, 'invoice_tax_enabled', false)
    const taxRate = readSetting<number>(settings, 'invoice_tax_rate', 19)
    const taxLabel = readSetting<string>(settings, 'invoice_tax_label', 'TVA')
    const globalCurrency = readSetting<string>(settings, 'currency', 'دج')
    const previewTemplate = JSON.parse(JSON.stringify(tpl)) as typeof tpl
    const defaultCurrency = locale === 'fr' ? 'DA' : 'دج'
    if (globalCurrency && (!previewTemplate.totals.currency || previewTemplate.totals.currency === defaultCurrency)) {
      previewTemplate.totals.currency = globalCurrency === 'دج' ? defaultCurrency : globalCurrency
    }
    const sample: PrintInvoiceData = {
      storeName: store.storeName,
      storeAddress: store.storeAddress,
      storePhone: store.storePhone,
      headerFields: parseInvoiceHeaderFields(values?.invoiceFields),
      invoiceNumber: 'INV-2026-00001',
      createdAt: '2026-11-01T10:30:00.000Z',
      customerName: previewMode === 'debt' ? t('سارة بن علي') : t('زبون عام'),
      items: [
        { name: t('كريم مرطب'), quantity: 2, unitPrice: 1500, total: 3000 },
        { name: t('شامبو'), quantity: 1, unitPrice: 800, discountAmount: 50, total: 750 },
      ],
      totalAmount: 3800,
      discountAmount: 0,
      finalAmount,
      paidAmount: paid,
      remainingAmount: Math.max(0, finalAmount - paid),
      changeAmount: Math.max(0, paid - finalAmount),
      width: previewWidth,
      template: previewTemplate,
      locale,
      tax: { enabled: taxEnabled, rate: taxRate, label: taxLabel },
    }
    return renderInvoiceHtml(sample)
  }, [store, values?.invoiceFields, tpl, previewWidth, previewMode, locale])

  /** كل القيم من الفورم (بما فيها الأقسام المطوية) — لا نعتمد على validateFields التي تُرجع الحقول المرئية فقط */
  const collectPayload = (v: InvoiceFormValues) => ({
    invoice_fields: parseInvoiceHeaderFields(v.invoiceFields),
    printer_name: v.printerName || '',
    printer_width: v.printerWidth || '80mm',
    printer_mode: v.printerMode || 'escpos',
    invoice_template: normalizeInvoiceTemplate(v.tpl),
  })

  const save = async () => {
    if (!loaded) {
      message.warning(t('انتظر تحميل إعدادات الفاتورة أولاً'))
      return
    }
    await form.validateFields()
    setSaving(true)
    try {
      await api.settings.update(collectPayload(form.getFieldsValue(true)))
      message.success(t('تم حفظ إعدادات الفاتورة'))
    } catch (e: unknown) {
      message.error(e instanceof Error ? e.message : t('فشل الحفظ'))
    } finally {
      setSaving(false)
    }
  }

  /** طباعة فاتورة تجريبية على طابعة الفاتورة (بدون نافذة) — تحفظ الإعدادات الحالية أولاً */
  const testPrint = async () => {
    if (!loaded) {
      message.warning(t('انتظر تحميل إعدادات الفاتورة أولاً'))
      return
    }
    const v = form.getFieldsValue(true) as InvoiceFormValues
    if (!v.printerName) return message.warning(t('اختر طابعة الفاتورة أولاً ثم احفظ'))
    setPrintingTest(true)
    try {
      await api.settings.update(collectPayload(v))
      const res = (await api.printer.print({
        invoiceNumber: 'TEST-0001',
        createdAt: new Date().toISOString(),
        customerName: t('اختبار الطباعة'),
        items: [
          { name: t('سطر تجريبي 1'), quantity: 2, unitPrice: 150, total: 300 },
          { name: t('سطر تجريبي 2'), quantity: 1, unitPrice: 200, total: 200 },
        ],
        totalAmount: 500,
        discountAmount: 0,
        finalAmount: 500,
        paidAmount: 600,
        remainingAmount: 0,
        changeAmount: 100,
        width: v.printerWidth || '80mm',
        locale: getI18nLocale(),
        silent: true,
      })) as { printed?: boolean } | undefined
      if (res && res.printed === false) message.warning(t('لم تتم الطباعة'))
      else message.success(t('تم إرسال فاتورة الاختبار إلى طابعة الفاتورة'))
    } catch (e: unknown) {
      message.error(e instanceof Error ? e.message : t('فشلت الطباعة'))
    } finally {
      setPrintingTest(false)
    }
  }

  const testDrawer = async () => {
    try {
      await api.printer.openDrawer()
      message.success(t('تم إرسال أمر فتح الدرج'))
    } catch (e: unknown) {
      message.error(e instanceof Error ? e.message : t('تعذر فتح الدرج'))
    }
  }

  const onLogoFile = async (file: File) => {
    if (!file.type.startsWith('image/')) return message.error(t('اختر ملف صورة (PNG أو JPG أو WEBP)'))
    try {
      const dataUrl = await compressLogo(file)
      form.setFieldValue(tp('logo.dataUrl'), dataUrl)
      form.setFieldValue(tp('logo.show'), true)
      message.success(t('تم تحميل الشعار — اضغط حفظ لتطبيقه على الطباعة'))
    } catch (e: unknown) {
      message.error(e instanceof Error ? e.message : t('تعذر تحميل الشعار'))
    }
  }

  const removeLogo = () => {
    form.setFieldValue(tp('logo.dataUrl'), '')
    form.setFieldValue(tp('logo.show'), false)
  }

  const sections = [
    {
      key: 'paper',
      label: t('الورق والخط والألوان'),
      children: (
        <Row gutter={12}>
          <Field path="paper.fontFamily" label={t('نوع الخط')}>{sel(FONT_OPTIONS)}</Field>
          <Field path="paper.baseFontPt" label={t('حجم الخط الأساسي (pt)')} extra={t('يؤثر على كل النصوص التي لا تحدد حجماً خاصاً')}>{num(5, 20, 0.5)}</Field>
          <Field path="paper.lineHeight" label={t('تباعد الأسطر')}>{num(1, 2.5, 0.05)}</Field>
          <Field path="paper.textColor" label={t('لون النص')}><Input type="color" style={{ width: 90 }} /></Field>
          <Field path="paper.marginTopMm" label={t('هامش علوي (مم)')}>{num(0, 30, 0.5)}</Field>
          <Field path="paper.marginBottomMm" label={t('هامش سفلي (مم)')}>{num(0, 30, 0.5)}</Field>
          <Field path="paper.marginRightMm" label={t('هامش أيمن (مم)')}>{num(0, 20, 0.5)}</Field>
          <Field path="paper.marginLeftMm" label={t('هامش أيسر (مم)')}>{num(0, 20, 0.5)}</Field>
          <Field path="paper.feedLines" label={t('أسطر فارغة في نهاية الفاتورة')}>{num(0, 15)}</Field>
          <Field path="paper.threshold" label={t('حساسية التسويد الحراري (الأعلى = أغمق)')} extra={t('للطباعة الخام ESC/POS فقط — 170 هو الافتراضي')}>{num(100, 230, 5)}</Field>
          <Field path="paper.cutPaper" label={t('قص الورق بعد الطباعة')} valuePropName="checked">{toggle}</Field>
        </Row>
      ),
    },
    {
      key: 'barcode',
      label: t('باركود الفاتورة (EAN-13)'),
      children: (
        <>
          <Text type="secondary" style={{ display: 'block', marginBottom: 12 }}>
            {t('يُطبع الباركود تلقائياً أسفل التذييل في كل فاتورة، ويُولَّد من رقم الفاتورة. تحكّم هنا في حجمه.')}
          </Text>
          <Row gutter={12}>
            <Field path="footer.barcodeWidthPct" label={t('عرض الباركود (% من عرض الورق)')} extra={t('من 1% إلى 100% — أقل من 30% قد يصعّب مسح الباركود')}>{num(1, 100, 1)}</Field>
            <Field path="footer.barcodeHeightMm" label={t('ارتفاع الباركود (مم)')} extra={t('من 1 إلى 50 مم')}>{num(1, 50, 0.5)}</Field>
            <Field path="footer.barcodeValueFontPt" label={t('حجم خط الرقم تحت الباركود (pt)')} extra={t('من 1 إلى 30')}>{num(1, 30, 0.5)}</Field>
          </Row>
        </>
      ),
    },
    {
      key: 'logo',
      label: t('الشعار'),
      children: (
        <>
          <Row gutter={12}>
            <Field path="logo.show" label={t('إظهار الشعار في أعلى الفاتورة')} valuePropName="checked">{toggle}</Field>
            <Field path="logo.widthPct" label={t('عرض الشعار (% من عرض الورق)')}>{num(10, 100)}</Field>
            <Field path="logo.align" label={t('محاذاة الشعار')}>{sel(ALIGN_OPTIONS)}</Field>
          </Row>
          <input
            ref={logoInput}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            style={{ display: 'none' }}
            onChange={(e) => {
              const file = e.target.files?.[0]
              if (file) void onLogoFile(file)
              e.target.value = ''
            }}
          />
          <Space wrap>
            <Button icon={<PictureOutlined />} onClick={() => logoInput.current?.click()}>{t('اختيار شعار')}</Button>
            <Button danger icon={<DeleteOutlined />} disabled={!logoSet} onClick={removeLogo}>{t('حذف الشعار')}</Button>
            <Text type="secondary">{logoSet ? t('الشعار محمّل — يُصغّر تلقائياً ليناسب الطابعة') : t('لا يوجد شعار')}</Text>
          </Space>
        </>
      ),
    },
    {
      key: 'header',
      label: t('رأس الفاتورة (اسم المتجر والعنوان والهاتف)'),
      children: (
        <Row gutter={12}>
          <Field path="header.showName" label={t('إظهار اسم المتجر')} valuePropName="checked">{toggle}</Field>
          <Field path="header.name" label={t('اسم مخصص للفاتورة (فارغ = اسم المتجر)')}>{txt()}</Field>
          <Field path="header.nameFontPt" label={t('حجم خط الاسم (pt)')}>{num(5, 30, 0.5)}</Field>
          <Field path="header.nameBold" label={t('الاسم بخط عريض')} valuePropName="checked">{toggle}</Field>
          <Field path="header.nameAlign" label={t('محاذاة الاسم')}>{sel(ALIGN_OPTIONS)}</Field>
          <Field path="header.title" label={t('عنوان تحت الاسم (مثال: فاتورة بيع) — فارغ = بدون')}>{txt()}</Field>
          <Field path="header.titleFontPt" label={t('حجم خط العنوان (pt)')}>{num(5, 30, 0.5)}</Field>
          <Field path="header.titleBold" label={t('العنوان بخط عريض')} valuePropName="checked">{toggle}</Field>
          <Field path="header.titleAlign" label={t('محاذاة العنوان')}>{sel(ALIGN_OPTIONS)}</Field>
          <Field path="header.showAddress" label={t('إظهار عنوان المتجر')} valuePropName="checked">{toggle}</Field>
          <Field path="header.addressPrefix" label={t('بادئة قبل العنوان (اختياري)')}>{txt(40)}</Field>
          <Field path="header.showPhone" label={t('إظهار هاتف المتجر')} valuePropName="checked">{toggle}</Field>
          <Field path="header.phonePrefix" label={t('بادئة قبل الهاتف')}>{txt(40)}</Field>
          <Field path="header.showCustomFields" label={t('إظهار الحقول الإضافية')} valuePropName="checked">{toggle}</Field>
          <Field path="header.infoFontPt" label={t('حجم خط العنوان والهاتف والحقول (pt)')}>{num(4, 20, 0.5)}</Field>
          <Field path="header.infoAlign" label={t('محاذاة سطور المعلومات')}>{sel(ALIGN_OPTIONS)}</Field>
        </Row>
      ),
    },
    {
      key: 'details',
      label: t('بيانات الفاتورة (رقم، تاريخ، زبون)'),
      children: (
        <Row gutter={12}>
          <Field path="details.showInvoiceNumber" label={t('إظهار رقم الفاتورة')} valuePropName="checked">{toggle}</Field>
          <Field path="details.invoiceNumberLabel" label={t('عنوان رقم الفاتورة')}>{txt(40)}</Field>
          <Field path="details.invoiceNumberBold" label={t('رقم الفاتورة بخط عريض')} valuePropName="checked">{toggle}</Field>
          <Field path="details.showDate" label={t('إظهار التاريخ')} valuePropName="checked">{toggle}</Field>
          <Field path="details.dateLabel" label={t('عنوان التاريخ')}>{txt(40)}</Field>
          <Field path="details.dateFormat" label={t('صيغة التاريخ')}>{sel(DATE_OPTIONS)}</Field>
          <Field path="details.showCustomer" label={t('إظهار اسم الزبون')} valuePropName="checked">{toggle}</Field>
          <Field path="details.customerLabel" label={t('عنوان الزبون')}>{txt(40)}</Field>
          <Field path="details.fontPt" label={t('حجم خط بيانات الفاتورة (pt)')}>{num(5, 20, 0.5)}</Field>
        </Row>
      ),
    },
    {
      key: 'items',
      label: t('جدول الأصناف'),
      children: (
        <Row gutter={12}>
          <Field path="items.showHeader" label={t('إظهار عناوين الأعمدة')} valuePropName="checked">{toggle}</Field>
          <Field path="items.productLabel" label={t('عنوان عمود المنتج')}>{txt(40)}</Field>
          <Field path="items.quantityLabel" label={t('عنوان عمود الكمية')}>{txt(40)}</Field>
          <Field path="items.priceLabel" label={t('عنوان عمود السعر')}>{txt(40)}</Field>
          <Field path="items.totalLabel" label={t('عنوان عمود الإجمالي')}>{txt(40)}</Field>
          <Field path="items.showIndex" label={t('ترقيم الأصناف (1. 2. 3.)')} valuePropName="checked">{toggle}</Field>
          <Field path="items.showQuantity" label={t('عمود الكمية')} valuePropName="checked">{toggle}</Field>
          <Field path="items.showUnit" label={t('إظهار وحدة البيع بجانب الكمية')} valuePropName="checked">{toggle}</Field>
          <Field path="items.showUnitPrice" label={t('عمود السعر')} valuePropName="checked">{toggle}</Field>
          <Field path="items.showLineTotal" label={t('عمود الإجمالي للسطر')} valuePropName="checked">{toggle}</Field>
          <Field path="items.showDiscountLines" label={t('إظهار خصم كل منتج')} valuePropName="checked">{toggle}</Field>
          <Field path="items.discountLabel" label={t('عنوان خصم المنتج')}>{txt(40)}</Field>
          <Field path="items.fontPt" label={t('حجم خط الأصناف (pt)')}>{num(5, 20, 0.5)}</Field>
          <Field path="items.headerBold" label={t('عناوين الأعمدة بخط عريض')} valuePropName="checked">{toggle}</Field>
          <Field path="items.rowSpacingPt" label={t('مسافة بين الأصناف (pt)')}>{num(0, 10, 0.5)}</Field>
          <Field path="items.columnGapPt" label={t('المسافة بين الكمية والسعر والإجمالي (pt)')} extra={t('من 0 إلى 30 — كل زيادة توسّع التباعد الأفقي بين أعمدة الأرقام')}>{num(0, 30, 0.5)}</Field>
        </Row>
      ),
    },
    {
      key: 'totals',
      label: t('الإجماليات والمبالغ'),
      children: (
        <Row gutter={12}>
          <Field path="totals.showSubtotal" label={t('إظهار الإجمالي قبل الخصم')} valuePropName="checked">{toggle}</Field>
          <Field path="totals.subtotalLabel" label={t('عنوان الإجمالي')}>{txt(40)}</Field>
          <Field path="totals.showDiscount" label={t('إظهار خصم الفاتورة (عند وجوده)')} valuePropName="checked">{toggle}</Field>
          <Field path="totals.discountLabel" label={t('عنوان خصم الفاتورة')}>{txt(40)}</Field>
          <Field path="totals.showFinal" label={t('إظهار الصافي')} valuePropName="checked">{toggle}</Field>
          <Field path="totals.finalLabel" label={t('عنوان الصافي')}>{txt(40)}</Field>
          <Field path="totals.finalFontPt" label={t('حجم خط الصافي (pt)')}>{num(5, 30, 0.5)}</Field>
          <Field path="totals.finalBold" label={t('الصافي بخط عريض')} valuePropName="checked">{toggle}</Field>
          <Field path="totals.showPaid" label={t('إظهار المدفوع')} valuePropName="checked">{toggle}</Field>
          <Field path="totals.paidLabel" label={t('عنوان المدفوع')}>{txt(40)}</Field>
          <Field path="totals.showChange" label={t('إظهار الباقي للزبون (عند الدفع الزائد)')} valuePropName="checked">{toggle}</Field>
          <Field path="totals.changeLabel" label={t('عنوان الباقي للزبون')}>{txt(40)}</Field>
          <Field path="totals.showRemaining" label={t('إظهار المتبقي (الدين)')} valuePropName="checked">{toggle}</Field>
          <Field path="totals.remainingLabel" label={t('عنوان المتبقي')}>{txt(40)}</Field>
          <Field path="totals.hideRemainingWhenZero" label={t('إخفاء المتبقي عندما يكون صفراً')} valuePropName="checked">{toggle}</Field>
          <Field path="totals.fontPt" label={t('حجم خط الإجماليات (pt)')}>{num(5, 20, 0.5)}</Field>
          <Field path="totals.currency" label={t('رمز العملة (فارغ = بدون)')}>{txt(10)}</Field>
          <Field path="totals.currencyPosition" label={t('موضع العملة')}>{sel(CURRENCY_POSITION_OPTIONS)}</Field>
          <Field path="totals.decimals" label={t('الكسور العشرية')}>{sel(DECIMAL_OPTIONS)}</Field>
        </Row>
      ),
    },
    {
      key: 'footer',
      label: t('الفواصل والتذييل والملاحظات'),
      children: (
        <Row gutter={12}>
          <Field path="separators.style" label={t('نمط الفواصل')}>{sel(SEPARATOR_OPTIONS)}</Field>
          <Field path="separators.thicknessPx" label={t('سماكة الفواصل (px)')}>{num(0, 6, 0.5)}</Field>
          <Field path="separators.spacingPt" label={t('المسافة حول الفواصل (pt)')}>{num(0, 20, 0.5)}</Field>
          <Field path="footer.show" label={t('إظهار التذييل')} valuePropName="checked">{toggle}</Field>
          <Field path="footer.text" label={t('نص التذييل')}>{txt(500)}</Field>
          <Field path="footer.fontPt" label={t('حجم خط التذييل (pt)')}>{num(4, 20, 0.5)}</Field>
          <Field path="footer.bold" label={t('التذييل بخط عريض')} valuePropName="checked">{toggle}</Field>
          <Field path="footer.align" label={t('محاذاة التذييل')}>{sel(ALIGN_OPTIONS)}</Field>
          <Field path="notes.show" label={t('إظهار ملاحظة الفاتورة')} valuePropName="checked">{toggle}</Field>
          <Field path="notes.label" label={t('عنوان الملاحظة')}>{txt(40)}</Field>
        </Row>
      ),
    },
  ]

  return (
    <div className={`page settings-page invoice-settings-page${isStandaloneSettings() ? ' is-standalone-window' : ''}`}>
      <div className="invoice-settings-head">
        <div>
          <h1>{t('الفاتورة والطباعة')}</h1>
          <p>{t('تخصيص كامل للفاتورة وإعدادات الملصقات: الخطوط والأحجام والمواضع والبيانات الظاهرة، مع معاينة مباشرة واختبار طباعة')}</p>
        </div>
        <Button icon={<ArrowRightOutlined />} onClick={goBack}>{t('رجوع إلى الإعدادات')}</Button>
      </div>
      {loadError && (
        <Alert
          type="error"
          showIcon
          style={{ marginBottom: 16 }}
          message={t('تعذر تحميل إعدادات الفاتورة')}
          description={loadError}
          action={
            <Button size="small" onClick={() => void load()}>
              {t('إعادة المحاولة')}
            </Button>
          }
        />
      )}
      <Tabs
        className="invoice-settings-tabs"
        activeKey={activeTab}
        onChange={changeTab}
        items={[
          {
            key: 'invoice',
            label: t('الفاتورة'),
            forceRender: true,
            children: (
      <Form form={form} layout="vertical" initialValues={{ tpl: normalizeInvoiceTemplate(undefined) }}>
        <Row gutter={16}>
          <Col xs={24} lg={14}>
            <Card title={t('الحقول الإضافية في رأس الفاتورة')} style={{ marginBottom: 16 }}>
              <Form.Item extra={t('تظهر تحت بيانات المتجر في الفاتورة المطبوعة — مثال: نوع المحل، السجل التجاري، هاتف ثانٍ')} style={{ marginBottom: 0 }}>
                <Form.List name="invoiceFields">
                  {(fields, { add, remove }) => (
                    <Space direction="vertical" style={{ width: '100%' }}>
                      {fields.map(({ key, name, ...restField }) => (
                        <Space key={key} align="baseline" wrap>
                          <Form.Item {...restField} name={[name, 'label']} rules={[{ required: true, message: t('أدخل الاسم') }]} style={{ marginBottom: 0 }}>
                            <Input placeholder={t('الاسم (مثال: نوع المحل)')} style={{ width: 220 }} maxLength={40} />
                          </Form.Item>
                          <Form.Item {...restField} name={[name, 'value']} rules={[{ required: true, message: t('أدخل القيمة') }]} style={{ marginBottom: 0 }}>
                            <Input placeholder={t('القيمة (مثال: مستحضرات تجميل)')} style={{ width: 280 }} maxLength={200} />
                          </Form.Item>
                          <Button danger icon={<DeleteOutlined />} onClick={() => remove(name)} />
                        </Space>
                      ))}
                      <Button type="dashed" icon={<PlusOutlined />} onClick={() => add({ label: '', value: '' })} block>{t('إضافة حقل')}</Button>
                    </Space>
                  )}
                </Form.List>
              </Form.Item>
            </Card>

            <Card
              size="small"
              title={t('الطابعات المتصلة بهذا الجهاز')}
              style={{ marginBottom: 16 }}
              extra={
                <Space size={6}>
                  <Button size="small" loading={diagnosing} onClick={() => void runDiagnose()}>
                    {t('تشخيص الطابعات')}
                  </Button>
                  <Button size="small" icon={<ReloadOutlined />} loading={discovering} onClick={() => void loadDiscovery(true)}>
                    {t('إعادة الكشف')}
                  </Button>
                </Space>
              }
            >
              {(discovery?.needsSetup?.length ?? 0) > 0 && (
                <Alert
                  type="warning"
                  showIcon
                  style={{ marginBottom: 10 }}
                  message={t('طابعة موصولة لكن ويندوز لم يجهّزها بعد')}
                  description={
                    <Space direction="vertical" size={6} style={{ width: '100%' }}>
                      {(discovery?.needsSetup || []).map((d) => (
                        <Space key={d.deviceId} wrap size={6}>
                          <Text>{d.model || d.name || d.deviceId}</Text>
                          {d.vid && <Text type="secondary" style={{ fontSize: 12 }}>VID {d.vid}{d.pid ? ` / PID ${d.pid}` : ''}</Text>}
                          <Button
                            size="small"
                            type="primary"
                            loading={provisioningId === d.deviceId}
                            disabled={!!provisioningId}
                            onClick={() => void provisionDevice(d.deviceId)}
                          >
                            {t('تجهيز الطابعة')}
                          </Button>
                        </Space>
                      ))}
                      <Text type="secondary" style={{ fontSize: 12 }}>
                        {t('قد تظهر نافذة صلاحيات Windows مرة واحدة فقط لإنشاء الطابعة.')}
                      </Text>
                    </Space>
                  }
                />
              )}

              {discovering && !discovery ? (
                <Text type="secondary">{t('جارٍ فحص طابعات ويندوز…')}</Text>
              ) : assignablePrinters.length ? (
                <Space direction="vertical" size={10} style={{ width: '100%' }}>
                  {assignablePrinters.map((p) => {
                    const family = p.classification?.family || 'unknown'
                    const isInvoice = values?.printerName === p.name
                    const isLabel = labelPrinter === p.name
                    return (
                      <Space key={p.name} direction="vertical" size={4} style={{ width: '100%' }}>
                        <Space wrap size={6}>
                          <Text strong>{p.name}</Text>
                          {p.isDefault && <Tag>{t('الافتراضية')}</Tag>}
                          <Tag color={family === 'receipt' ? 'blue' : family === 'label' ? 'green' : undefined}>
                            {family === 'receipt' ? t('فاتورة') : family === 'label' ? t('ملصقات') : t('غير معروفة')}
                          </Tag>
                          {isInvoice && <Tag color="blue">{t('الفاتورة')}</Tag>}
                          {isLabel && <Tag color="green">{t('الملصقات')}</Tag>}
                          {p.driverName && <Text type="secondary" style={{ fontSize: 12 }}>{p.driverName}</Text>}
                          {p.portName && <Text type="secondary" style={{ fontSize: 12 }}>{p.portName}</Text>}
                        </Space>
                        <Space wrap size={6}>
                          <Button size="small" type={isInvoice ? 'primary' : 'default'} onClick={() => void assignPrinter('invoice', p.name, p.deviceId)}>
                            {t('اجعلها طابعة الفاتورة')}
                          </Button>
                          <Button size="small" type={isLabel ? 'primary' : 'default'} onClick={() => void assignPrinter('label', p.name, p.deviceId)}>
                            {t('اجعلها طابعة الملصقات')}
                          </Button>
                          <Button
                            size="small"
                            loading={testingPrinter === p.name}
                            onClick={() => void testPrinter(p.name, family === 'label' ? 'label' : 'receipt')}
                          >
                            {t('طباعة تجريبية')}
                          </Button>
                        </Space>
                      </Space>
                    )
                  })}
                  {discovery?.suggestion && (
                    <Space wrap>
                      <Button type="primary" ghost loading={applyingSetup} onClick={() => void applyDiscovery()}>
                        {t('اعتماد التوزيع المقترح')}
                      </Button>
                      <Text type="secondary" style={{ fontSize: 12 }}>
                        {t('الفاتورة: {invoice} — الملصقات: {label}', {
                          invoice: discovery.suggestion.invoiceName || t('غير محددة'),
                          label: discovery.suggestion.labelName || t('غير محددة'),
                        })}
                      </Text>
                    </Space>
                  )}
                  {(discovery?.suggestion?.notes || []).map((note) => (
                    <Text key={note} type="secondary" style={{ fontSize: 12 }}>{note}</Text>
                  ))}
                </Space>
              ) : (
                <Text type="secondary">
                  {discovery?.agentAvailable === false
                    ? t('لم نجد طابعات مثبتة — ثبّت تعريف الطابعة ثم أعد الكشف')
                    : t('لم نجد طابعات مثبتة أو موصولة — وصّل كابل USB ثم أعد الكشف')}
                </Text>
              )}
            </Card>

            <Card title={t('طابعة الفاتورة')} style={{ marginBottom: 16 }}>
              <Form.Item
                name="printerName"
                label={t('طابعة الفاتورة')}
                extra={t('الطباعة مباشرة بدون نافذة. اختر طابعة الفاتورة الحرارية (Xprinter XP-80TS).')}
              >
                <Select
                  placeholder={printers.length ? t('اختر طابعة الفاتورة') : t('لا توجد طابعات مثبتة — ثبّت تعريف الطابعة أولاً')}
                  options={printers.map((p) => ({ value: p.name, label: p.isDefault ? t('{name} (الافتراضية)', { name: p.name }) : p.name }))}
                  allowClear
                  showSearch
                />
              </Form.Item>
              <Form.Item name="printerWidth" label={t('عرض ورق الفاتورة')}>
                <Select options={[{ value: '80mm', label: '80mm (XP-80TS)' }, { value: '58mm', label: '58mm' }]} />
              </Form.Item>
              {savedPrinterMissing && (
                <Alert
                  type="warning"
                  showIcon
                  style={{ marginBottom: 12 }}
                  message={t('الطابعة المحفوظة غير موصولة الآن')}
                  description={t('{name} غير موجودة في قائمة طابعات Windows — أعد توصيلها أو اختر طابعة أخرى.', { name: selectedPrinterName })}
                />
              )}
              <Form.Item
                name="printerMode"
                label={t('طريقة طباعة الفاتورة')}
                extra={t('ESC/POS خام: يعمل بدون تعريف Xprinter (موصى به لحالتك). HTML: يتطلب تعريفاً صحيحاً للطابعة.')}
                style={{ marginBottom: 12 }}
              >
                <Select options={[
                  { value: 'escpos', label: t('ESC/POS خام (بدون تعريف)') },
                  { value: 'html', label: t('HTML عبر تعريف Windows') },
                ]} />
              </Form.Item>
              <Space wrap>
                <Button icon={<PrinterOutlined />} loading={printingTest} disabled={!loaded} onClick={testPrint}>{t('اختبار طابعة الفاتورة')}</Button>
                <Button onClick={testDrawer}>{t('فتح درج النقود')}</Button>
                <Button icon={<ReloadOutlined />} loading={printersLoading} onClick={() => void loadPrinters(true, true)}>{t('تحديث القائمة')}</Button>
                {printersRefreshedAt && (
                  <Text type="secondary" style={{ fontSize: 12 }}>
                    {t('آخر تحديث: {time}', { time: new Date(printersRefreshedAt).toLocaleTimeString(getI18nLocale()) })}
                  </Text>
                )}
              </Space>
            </Card>

            <Card
              title={t('تخصيص شكل الفاتورة بالكامل')}
              style={{ marginBottom: 16 }}
              extra={
                <Popconfirm
                  title={t('إعادة كل تخصيص الفاتورة إلى الافتراضي؟ (يشمل الشعار)')}
                  okText={t('نعم، أعد الضبط')}
                  cancelText={t('إلغاء')}
                  onConfirm={() => form.setFieldValue('tpl', normalizeInvoiceTemplate(undefined))}
                >
                  <Button icon={<UndoOutlined />} size="small">{t('إعادة الضبط الافتراضي')}</Button>
                </Popconfirm>
              }
            >
              <Text type="secondary" style={{ display: 'block', marginBottom: 12 }}>
                {t('كل تغيير يظهر فوراً في المعاينة على اليمين. اضغط «حفظ» لتطبيقه على الطباعة.')}
              </Text>
              <Collapse
                accordion={false}
                defaultActiveKey={['paper', 'barcode']}
                items={sections.map((s) => ({ key: s.key, label: s.label, children: s.children }))}
              />
            </Card>

            <Button
              type="primary"
              size="large"
              icon={<SaveOutlined />}
              loading={saving}
              disabled={!loaded}
              onClick={save}
              block
              style={{ background: ROYAL, borderColor: ROYAL }}
            >
              {t('حفظ إعدادات الفاتورة')}
            </Button>
          </Col>

          <Col xs={24} lg={10}>
            <Card title={t('معاينة الفاتورة')} style={{ position: 'sticky', top: 16 }}>
              <Radio.Group
                className="invoice-preview-toggle"
                value={previewMode}
                onChange={(e) => setPreviewMode(e.target.value)}
                optionType="button"
                buttonStyle="solid"
                style={{ display: 'flex', justifyContent: 'center', marginBottom: 12 }}
                options={[
                  { value: 'paid', label: t('دفع زائد (باقٍ للزبون)') },
                  { value: 'debt', label: t('دين (متبقٍ)') },
                ]}
              />
              <Text type="secondary" style={{ display: 'block', marginBottom: 12, textAlign: 'center' }}>
                {t('المعاينة تتحدّث مباشرة — اضغط حفظ لتطبيقها على الطباعة')}
              </Text>
              <div style={{ display: 'flex', justifyContent: 'center' }}>
                <iframe
                  title={t('معاينة الفاتورة')}
                  srcDoc={previewHtml}
                  style={{ width: paperWidthCssPx(previewWidth) + 24, height: 700, border: '1px dashed #cfd6dd', background: '#fff' }}
                />
              </div>
            </Card>
          </Col>
        </Row>
      </Form>
            ),
          },
          {
            key: 'labels',
            label: t('إعدادات الملصقات'),
            forceRender: true,
            children: (
              <LabelSettingsTab
                rawSettings={rawSettings}
                loaded={loaded}
                labelPrinter={labelPrinter}
                active={activeTab === 'labels'}
                onSaved={(printerName) => setLabelPrinter(printerName)}
                onDirtyChange={setLabelDirty}
              />
            ),
          },
        ]}
      />
    </div>
  )
}

export default InvoiceSettings
