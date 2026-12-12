import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { currencySymbol, readSetting, useSettingsStore } from '../stores/settingsStore'
import { Button, Input, Select, Space, Modal, Form, InputNumber, DatePicker, message, Popconfirm, Typography, Pagination, Spin, Empty, Table, Tabs } from 'antd'
import { lettersOnly, digitsOnly } from '../utils/inputFilter'
import {
  PlusOutlined, DeleteOutlined, ReloadOutlined,
  SaveOutlined, PrinterOutlined,
  CheckOutlined, UndoOutlined, AppstoreOutlined, CloseOutlined, InfoCircleOutlined,
  DollarOutlined, BarcodeOutlined, ArrowRightOutlined,
  InboxOutlined, FundOutlined,
  TagsOutlined, PictureOutlined, UploadOutlined,
} from '@ant-design/icons'
import { api, isWebMode } from '../api/client'
import { CameraScanCard } from '../components/common/CameraScanCard'
import { ExtraBarcodes, MAX_EXTRA_BARCODES } from '../components/common/ExtraBarcodes'
import { productLabel, resolveProductByBarcode } from '../utils/barcodeScan'
import { playSuccessSound } from '../utils/sound'
import { LabelPrintModal } from '../components/products/LabelPrintModal'
import { calcProfit } from '../../common/utils/profit'
import { generateInternalBarcode } from '../../common/utils/barcode'
import { LABEL_SIZES, MAX_COPIES, barcodeSvg } from '../utils/labelPrint'
import type { BarcodeFormatPref } from '../utils/labelPrint'
import { resolveLabelSize, resolveProductLabelConfig, type ProductLabelConfig } from '../../common/utils/labelConfig'
import { savedLabelConfig, printLabelItems } from '../utils/labelSettings'
import { useProducts, useCategories, useSuppliers, toListResult, DEFAULT_PRODUCTS_PARAMS } from '../hooks/useProducts'
import { UNITS } from '../../common/constants/index'
import { formatStockByUnit, isWeightUnit, unitLabel } from '../../common/utils/units'
import dayjs from 'dayjs'
import { useSearchParams } from 'react-router-dom'
import { getI18nLocale, localeTag, t } from '../../common/i18n'

const WAREHOUSE_OPTIONS = ['المخزن الرئيسي', 'المخزن 2', 'المخزن 3', 'المخزن 4']

/**
 * سقف حجم صورة المنتج بعد الضغط (عدد أحرف data URL).
 * يبقي الطلب صغيراً ويمنع فشل الحفظ الغامض، وهو أقل بكثير من حد الخادم (16MB).
 */
const MAX_IMAGE_DATA_URL = 2_000_000

/**
 * MySQL يعيد أعمدة DECIMAL كنصوص ("200.00")، وAnt Design يُبقي القيمة كما هي
 * إن لم يلمسها المستخدم، فيرفضها التحقق الرقمي عند الحفظ. نحوّلها هنا وفي الطلب.
 */
const toNumber = (v: unknown): number | undefined => {
  if (v === null || v === undefined || v === '') return undefined
  const n = Number(v)
  return Number.isFinite(n) ? n : undefined
}
const toNumberOrNull = (v: unknown): number | null => toNumber(v) ?? null

const SELLING_METHODS = [
  { value: 'piece', label: 'بالقطعة' },
  { value: 'weight', label: 'بالوزن (كغ)' },
  { value: 'volume', label: 'بالحجم (مل)' },
] as const

type SellingMethod = (typeof SELLING_METHODS)[number]['value']

const methodFromProduct = (unit: string | undefined): SellingMethod => {
  if (unit === 'kg') return 'weight'
  if (unit === 'mL') return 'volume'
  return 'piece'
}

const productTypeFromMethod = (method: SellingMethod | string): 'simple' | 'weighted' =>
  method === 'weight' || method === 'volume' ? 'weighted' : 'simple'

const methodUnit = (method: SellingMethod | string): string =>
  method === 'weight' ? 'kg' : method === 'volume' ? 'mL' : 'pcs'

const { Title } = Typography

const fmtPrice = (v: unknown): string => {
  const n = Number(v ?? 0)
  const s = new Intl.NumberFormat(localeTag(getI18nLocale()), { maximumFractionDigits: 2 }).format(n)
  return `${s} ${currencySymbol()}`
}

interface ProductRowEx {
  id: number; name: string; barcode?: string; internal_code?: string; category_name?: string;
  unit?: string; purchase_price?: number; sale_price?: number; quantity?: number; min_quantity?: number;
  pack_size?: number; piece_price?: number | null;
  expiry_date?: string; supplier_name?: string; deleted_at?: string; image_path?: string;
  batch_number?: string; old_price?: number | null;
  brand?: string; model?: string; description?: string; notes?: string; location?: string; storage_location?: string;
  extra_barcodes?: string[];
  [k: string]: unknown
}

/** مسودة تعديل سعر صف واحد في تبويب «تعديل الأسعار» */
interface PriceDraft {
  purchase_price: number
  sale_price: number
  piece_price: number | null
}

/** منتج «علبة/حبة»: يُباع بالعلبة وبالحبة أيضاً */
const isPackProduct = (r: ProductRowEx): boolean => String(r.unit || '') === 'pack'

const priceDraftOf = (r: ProductRowEx): PriceDraft => ({
  purchase_price: Number(r.purchase_price ?? 0),
  sale_price: Number(r.sale_price ?? 0),
  piece_price: r.piece_price == null ? null : Number(r.piece_price),
})

export const Products: React.FC = () => {
  const [pagination, setPagination] = useState({ page: DEFAULT_PRODUCTS_PARAMS.page as number, limit: DEFAULT_PRODUCTS_PARAMS.limit as number })
  const [category, setCategory] = useState<number | undefined>()
  const [status, setStatus] = useState<'all' | 'deleted' | 'active'>('active')
  // كاش React Query — الانتقال بين الصفحات يُعرض البيانات فوراً بدون إعادة جلب
  // (نفس مصنع الاستعلام المستخدم في التحميل المسبق داخل App.tsx)
  const productParams = useMemo(
    () => ({ page: pagination.page, limit: pagination.limit, category_id: category, includeDeleted: status === 'deleted' ? true : undefined }),
    [category, status, pagination.page, pagination.limit]
  )
  const productsQuery = useProducts(productParams)
  const categoriesQuery = useCategories()
  const suppliersQuery = useSuppliers()
  // حارس ضد أي شكل غير متوقع في الكاش — يمنع انهيار React (شاشة بيضاء)
  const data = (Array.isArray(productsQuery.rows) ? productsQuery.rows : []) as ProductRowEx[]
  const total = Number(productsQuery.total) || 0
  const loading = productsQuery.isLoading
  const queryError = productsQuery.error
  const categories = (Array.isArray(categoriesQuery.rows) ? categoriesQuery.rows : []) as Array<{ id: number; name: string }>
  const suppliers = (Array.isArray(suppliersQuery.rows) ? suppliersQuery.rows : []) as Array<{ id: number; name: string }>
  const refetchProducts = productsQuery.refetch

  // صور المنتجات: تُجلب فقط للصفوف المعروضة (القوائم لم تعد تحمل Base64)
  const [imageMap, setImageMap] = useState<Record<number, string>>({})
  const imageMapRef = useRef<Record<number, string>>({})
  const requestedImageIds = useRef<Set<number>>(new Set())
  const loadImages = useCallback(async (rows: ProductRowEx[], force = false) => {
    const ids = rows
      .map((r) => Number(r.id))
      .filter((id) => Number.isFinite(id) && id > 0 && (force || (!imageMapRef.current[id] && !requestedImageIds.current.has(id))))
    if (!ids.length) return
    ids.forEach((id) => requestedImageIds.current.add(id))
    try {
      const res = (await api.products.images(ids)) as Record<string, string> | undefined
      if (!res || typeof res !== 'object') return
      imageMapRef.current = { ...imageMapRef.current, ...res }
      setImageMap(imageMapRef.current)
    } catch {
      ids.forEach((id) => requestedImageIds.current.delete(id))
    }
  }, [])
  useEffect(() => { void loadImages(data, true) }, [data, loadImages])
  const imgOf = (r: ProductRowEx): string => imageMap[Number(r.id)] || String(r.image_path || '')

  const [open, setOpen] = useState(false)
  const [editing, setEditing] = useState<ProductRowEx | null>(null)
  /** إعدادات ملصق المنتج المفتوح — null يعني الإعدادات العامة (تُجلب عند فتح البطاقة) */
  const [editingLabelConfig, setEditingLabelConfig] = useState<ProductLabelConfig | null>(null)
  // نية الصورة في البطاقة الحالية: none = بلا تغيير، changed = صورة جديدة اختارها المستخدم،
  // removed = طلب إزالة الصورة. تُستخدم عند بناء بيانات الحفظ حتى نميّز بين
  // «لم أغيّر الصورة» و«أريد مسحها» — الخادم يتجاهل undefined ولا يمسح.
  const imageIntentRef = useRef<'none' | 'changed' | 'removed'>('none')
  // معرّف المنتج المفتوح حالياً — يمنع وصول رد جلب صورة منتج سابق بعد فتح منتج آخر
  const editingIdRef = useRef(0)
  useEffect(() => {
    editingIdRef.current = open && editing ? Number(editing.id) || 0 : 0
  }, [open, editing])
  // بطاقة التفاصيل أسفل النافذة (بدون شريط تبويبات)

  // ── صفحة طباعة الملصق المستقلة (تُفتح يدوياً فقط) ──
  const [printOpen, setPrintOpen] = useState(false)
  const [printData, setPrintData] = useState<{
    productId: number; productName: string; barcode: string; barcodes: string[]; priceText: string; formatPref: BarcodeFormatPref
    price?: number; oldPrice?: number; expiryText?: string; batchText?: string
    imageSet: boolean
    productConfig: ProductLabelConfig | null
  }>({
    productId: 0, productName: '', barcode: '', barcodes: [], priceText: '', formatPref: 'auto', imageSet: false, productConfig: null,
  })
  // الباركودات الإضافية للمنتج (باركود المورد/المصنع...) — تُحفظ في جدول مستقل
  const [extraBarcodes, setExtraBarcodes] = useState<string[]>([])
  const [form] = Form.useForm()
  // ── صفحة اختيار المنتجات للحذف ──
  const [panel, setPanel] = useState<'main' | 'delete'>('main')
  const [panelRows, setPanelRows] = useState<ProductRowEx[]>([])
  const [panelLoading, setPanelLoading] = useState(false)
  const [panelSelected, setPanelSelected] = useState<number[]>([])
  const [panelSearch, setPanelSearch] = useState('')
  const [panelDeleting, setPanelDeleting] = useState(false)
  // ── تبويب تعديل الأسعار السريع ──
  const [activeTab, setActiveTab] = useState<'cards' | 'prices' | 'labels'>('cards')
  const [priceRows, setPriceRows] = useState<ProductRowEx[]>([])
  const [priceLoading, setPriceLoading] = useState(false)
  const [priceSearch, setPriceSearch] = useState('')
  const [priceCategory, setPriceCategory] = useState<number | undefined>()
  const [pricePag, setPricePag] = useState({ page: 1, limit: 20, total: 0 })
  const [priceInit, setPriceInit] = useState(false)
  const [priceDraft, setPriceDraft] = useState<Record<number, PriceDraft>>({})
  const [priceSaving, setPriceSaving] = useState<Record<number, boolean>>({})
  // ── تبويب الباركود والملصقات: تحديد متعدد + طباعة جماعية ──
  const [labelRows, setLabelRows] = useState<ProductRowEx[]>([])
  const [labelLoading, setLabelLoading] = useState(false)
  const [labelSearch, setLabelSearch] = useState('')
  const [labelCategory, setLabelCategory] = useState<number | undefined>()
  const [labelPag, setLabelPag] = useState({ page: 1, limit: 20, total: 0 })
  const [labelInit, setLabelInit] = useState(false)
  const [labelSelected, setLabelSelected] = useState<number[]>([])
  const [labelCopies, setLabelCopies] = useState<Record<number, number>>({})
  /** إعدادات الملصق الخاصة بكل منتج — تُستخدم لضبط النسخ الافتراضية والطباعة */
  const [labelConfigs, setLabelConfigs] = useState<Record<number, ProductLabelConfig>>({})
  // إعدادات بطاقة الملصقات المحفوظة — قيم مبدئية قابلة للتغيير لهذه الجلسة فقط
  const settings = useSettingsStore((s) => s.settings)
  const savedLabel = useMemo(() => savedLabelConfig(settings), [settings])
  const [labelSizeKey, setLabelSizeKey] = useState<string>(savedLabel.sizeKey)
  // إذا غُيّر مقاس الملصق المحفوظ من نافذة الإعدادات نزامن الاختيار هنا فوراً
  useEffect(() => {
    setLabelSizeKey(savedLabel.sizeKey)
  }, [savedLabel.sizeKey])
  const [labelPrinters, setLabelPrinters] = useState<Array<{ name: string; isDefault?: boolean }>>([])
  const [labelPrinter, setLabelPrinter] = useState<string>('')
  const [labelPrinting, setLabelPrinting] = useState(false)
  const [barcodeType, setBarcodeType] = useState<BarcodeFormatPref>('auto')
  const [quickOpen, setQuickOpen] = useState<false | 'famille'>(false)
  const [quickName, setQuickName] = useState('')
  const [quickSaving, setQuickSaving] = useState(false)
  const productName = (Form.useWatch('name', form) as string | undefined) || ''
  const panelFiltered = useMemo(() => {
    const q = panelSearch.trim().toLowerCase()
    if (!q) return panelRows
    return panelRows.filter((r) =>
      [r.name, r.barcode, r.category_name].some((v) => String(v ?? '').toLowerCase().includes(q))
    )
  }, [panelRows, panelSearch])

  /** يرسم الصورة على Canvas بخلفية بيضاء ويعيدها JPEG بحجم مضغوط */
  const renderCompressedImage = (img: HTMLImageElement, maxSide: number, quality: number): string => {
    const scale = Math.min(1, maxSide / Math.max(img.width, img.height))
    const w = Math.max(1, Math.round(img.width * scale))
    const h = Math.max(1, Math.round(img.height * scale))
    const canvas = document.createElement('canvas')
    canvas.width = w
    canvas.height = h
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('canvas')
    // خلفية بيضاء حتى لا تتحول شفافية PNG إلى أسود بعد التحويل إلى JPEG
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, w, h)
    ctx.drawImage(img, 0, 0, w, h)
    return canvas.toDataURL('image/jpeg', quality)
  }

  /**
   * ضغط صورة المنتج ثم حفظها في image_path.
   * نحاول درجات ضغط متدرجة حتى يدخل الناتج تحت السقف المسموح للخادم،
   * وإن تعذّر نرفض الصورة برسالة واضحة بدل فشل حفظ غامض.
   */
  const downscaleAndSet = (srcDataUrl: string) => {
    const img = new Image()
    img.onload = () => {
      try {
        const attempts = [
          { side: 800, quality: 0.82 },
          { side: 700, quality: 0.72 },
          { side: 600, quality: 0.6 },
          { side: 480, quality: 0.5 },
        ]
        let dataUrl = ''
        for (const attempt of attempts) {
          dataUrl = renderCompressedImage(img, attempt.side, attempt.quality)
          if (dataUrl.length <= MAX_IMAGE_DATA_URL) break
        }
        if (!dataUrl || dataUrl.length > MAX_IMAGE_DATA_URL) {
          message.error(t('الصورة كبيرة جدًا — اختر صورة أصغر'))
          return
        }
        form.setFieldsValue({ image_path: dataUrl })
        imageIntentRef.current = 'changed'
        message.success(t('تمت إضافة الصورة ✓'))
      } catch {
        message.error(t('تعذر معالجة الصورة'))
      }
    }
    img.onerror = () => {
      message.error(t('ملف الصورة تالف'))
    }
    img.src = srcDataUrl
  }

  // ── صورة المنتج: رفع صورة من جهاز المستخدم ──
  const imgInputRef = useRef<HTMLInputElement>(null)
  const imageVal = (Form.useWatch('image_path', form) as string | undefined) || ''
  const onPickImageFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0]
    e.target.value = ''
    if (!f) return
    if (!f.type.startsWith('image/')) {
      message.error(t('ملف غير مدعوم — اختر صورة (jpg / png)'))
      return
    }
    const reader = new FileReader()
    reader.onload = () => downscaleAndSet(String(reader.result || ''))
    reader.onerror = () => message.error(t('تعذر قراءة الملف'))
    reader.readAsDataURL(f)
  }
  const removeImage = () => {
    form.setFieldsValue({ image_path: undefined })
    imageIntentRef.current = 'removed'
    message.info(t('تمت إزالة الصورة'))
  }

  /** ضغط الصورة محلياً (حد 800px) ثم حفظها base64 في image_path */
  const openEdit = (r: ProductRowEx) => {
    setEditing(r)
    setEditingLabelConfig(null)
    imageIntentRef.current = 'none'
    const packSize = Math.max(1, Math.round(Number(r.pack_size) || 1))
    const rawQty = Number(r.quantity ?? 0)
    const extras = Array.isArray(r.extra_barcodes)
      ? r.extra_barcodes.map((c) => String(c ?? '').trim()).filter(Boolean).slice(0, MAX_EXTRA_BARCODES)
      : []
    setExtraBarcodes(extras)
    form.setFieldsValue({
      ...r,
      // صف القائمة لا يحمل الصورة (تُجلب منفصلة) — نعرضها من كاش الشبكة إن كانت محمّلة
      image_path: imgOf(r) || undefined,
      // الأسعار وحد التنبيه DECIMAL في MySQL → تصل نصوصاً، فنحوّلها إلى أرقام
      // حتى لا يرفضها التحقق عند الحفظ (Expected number, received string)
      purchase_price: toNumber(r.purchase_price),
      sale_price: toNumber(r.sale_price),
      min_quantity: toNumber(r.min_quantity),
      piece_price: toNumberOrNull(r.piece_price),
      old_price: toNumberOrNull(r.old_price),
      // لمنتج العلبة: نعرض المخزون بالعلب (التخزين الداخلي بالحبة)
      quantity: r.unit === 'pack' ? Math.round((rawQty / packSize) * 1000) / 1000 : rawQty,
      selling_method: methodFromProduct(r.unit ? String(r.unit) : undefined),
      unit: r.unit || 'pcs',
      product_type: String(r.product_type || 'simple'),
      expiry_date: r.expiry_date ? dayjs(r.expiry_date as string) : undefined,
    })
    setOpen(true)
    // جلب المنتج كاملاً يضمن ظهور الصورة الحالية حتى لو لم يكن كاش الصور جاهزاً،
    // ولا يمسّ أي حقل بدأ المستخدم بتعديله قبل وصول الرد.
    const id = Number(r.id)
    if (Number.isFinite(id) && id > 0) {
      void (async () => {
        try {
          const config = (await api.products.getLabelConfig(id)) as ProductLabelConfig | null
          if (editingIdRef.current !== id) return
          setEditingLabelConfig(config ?? null)
        } catch {
          // بلا تخصيص — تبقى الإعدادات العامة
        }
      })()
      void (async () => {
        try {
          const full = (await api.products.get(id)) as ProductRowEx | null
          if (!full || Number(full.id) !== id) return
          if (editingIdRef.current !== id) return
          if (imageIntentRef.current !== 'none') return
          if (String(form.getFieldValue('image_path') || '').trim()) return
          if (full.image_path) form.setFieldsValue({ image_path: String(full.image_path) })
        } catch {
          // نكتفي بصورة الشبكة إن تعذر جلب المنتج
        }
      })()
    }
  }

  const openAdd = () => {
    setEditing(null)
    setEditingLabelConfig(null)
    imageIntentRef.current = 'none'
    form.resetFields()
    setBarcodeType('auto')
    setBarcodeCheck({ status: 'idle' })
    setExtraBarcodes([])
    setOpen(true)
  }

  // فتح بطاقة «إضافة منتج جديد» مباشرة عند الوصول عبر /products?new=1
  // (مثال: زر «إضافة منتج جديد» في بطاقة فاتورة شراء جديدة)
  const [searchParams, setSearchParams] = useSearchParams()
  useEffect(() => {
    if (searchParams.get('new') === '1') {
      setSearchParams({}, { replace: true })
      openAdd()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // فتح بطاقة تعديل منتج محدد عند الوصول عبر /products?edit=123
  // (مثال: زر «تعديل» في شاشة المخزون — يفتح المنتج نفسه لا الصفحة فقط)
  const editParam = searchParams.get('edit')
  useEffect(() => {
    if (!editParam) return
    setSearchParams({}, { replace: true })
    const id = Number(editParam)
    if (!Number.isFinite(id) || id <= 0) return
    void (async () => {
      try {
        const full = (await api.products.get(id)) as ProductRowEx | null
        if (full && Number(full.id) === id) openEdit(full)
        else message.error(t('تعذر العثور على المنتج'))
      } catch (e: unknown) {
        message.error(e instanceof Error ? e.message : t('تعذر فتح المنتج'))
      }
    })()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const handleRestore = async () => {
    if (!editing) return
    try {
      await api.products.restore(Number(editing.id))
      message.success(t('تمت الاستعادة'))
      setOpen(false)
      setEditing(null)
      form.resetFields()
      setExtraBarcodes([])
      load()
    } catch (e: unknown) { if (e instanceof Error) message.error(e.message) }
  }

  const handleDelete = async () => {
    if (!editing) return
    try {
      await api.products.delete(Number(editing.id))
      message.success(t('تم الحذف (أرشفة)'))
      setOpen(false)
      setEditing(null)
      form.resetFields()
      setExtraBarcodes([])
      load()
    } catch (e: unknown) { if (e instanceof Error) message.error(e.message) }
  }

  // ── الباركود: فحص التكرار المباشر + التوليد ──
  const [barcodeCheck, setBarcodeCheck] = useState<{ status: 'idle' | 'checking' | 'free' | 'taken'; holder?: string }>({ status: 'idle' })
  const barcodeVal = (Form.useWatch('barcode', form) as string | undefined) || ''
  const purchaseVal = Number(Form.useWatch('purchase_price', form) ?? 0) || 0
  const saleVal = Number(Form.useWatch('sale_price', form) ?? 0) || 0
  const qtyVal = Number(Form.useWatch('quantity', form) ?? 0) || 0
  const unitVal = String(Form.useWatch('unit', form) || editing?.unit || 'pcs')
  const sellingMethodVal = String(Form.useWatch('selling_method', form) || 'piece') as SellingMethod
  const locationVal = (Form.useWatch('location', form) as string | undefined) || ''
  const isPiece = !isWeightUnit(unitVal)
  const isPack = unitVal === 'pack'
  const packSizeVal = Math.max(1, Math.round(Number(Form.useWatch('pack_size', form) ?? 20) || 20))
  const unitLocked = !!editing && Number(editing.quantity ?? 0) > 0
  const unitShort = unitLabel(unitVal)
  const unitOptions = (() => {
    const allowed = sellingMethodVal === 'weight'
      ? ['kg']
      : sellingMethodVal === 'volume'
        ? ['mL']
        : ['pcs', 'pack']
    return UNITS.filter((u) => allowed.includes(u.value)).map((u) => ({ value: u.value, label: t(u.label) }))
  })()
  const methodHint =
    sellingMethodVal === 'weight'
      ? t('حدّد سعر الكيلوغرام. في نقطة البيع تُدخل الكمية بالكيلوغرام مع الفواصل العشرية (مثال: 0.125 كغ = 125 غ).')
      : sellingMethodVal === 'volume'
        ? t('حدّد سعر الملليلتر. في نقطة البيع تُدخل الكمية بالملليلتر مباشرة (مثال: 250 مل).')
        : t('تُباع القطعة بأعداد صحيحة بدون كسور.')

  const profit = calcProfit({ purchasePrice: purchaseVal, salePrice: saleVal, quantity: qtyVal })
  const warehouseOptions = useMemo(() => {
    const list = Array.from(new Set([...WAREHOUSE_OPTIONS, ...(locationVal ? [locationVal] : [])]))
    return list.map((v) => ({ value: v, label: t(v) }))
  }, [locationVal])
  const unitHint = isPiece
    ? ''
    : unitVal === 'kg'
      ? t('سعر البيع محدد لكل كغ — في نقطة البيع أدخل الكمية بالكيلوغرام مع الفواصل العشرية (مثال: 0.125).')
      : t('سعر البيع محدد لكل مل — يمكن إدخال كسور عشرية في الكمية.')

  // معاينة مباشرة للباركود أسفل الحقل (نفس مولّد الرسم المستخدم في الطباعة)
  const barcodePreviewSrc = useMemo(() => {
    const v = barcodeVal.trim()
    if (!v) return ''
    try {
      return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(barcodeSvg(v, 60, barcodeType))}`
    } catch {
      return ''
    }
  }, [barcodeVal, barcodeType])

  /** اسم مالك الباركود أو null إن متاح — الخلفية هي المرجع النهائي عند الحفظ */
  const checkBarcodeHolder = async (code: string, excludeId?: number): Promise<string | null> => {
    try {
      const r = (await api.products.getByBarcode(code)) as { id?: number; name?: string }
      if (r && (excludeId === undefined || Number(r.id) !== excludeId)) return String(r.name || t('منتج آخر'))
      return null
    } catch {
      return null
    }
  }

  useEffect(() => {
    const v = String(barcodeVal || '').trim()
    if (!v) {
      setBarcodeCheck({ status: 'idle' })
      return
    }
    setBarcodeCheck({ status: 'checking' })
    const timer = setTimeout(async () => {
      const holder = await checkBarcodeHolder(v, editing?.id)
      setBarcodeCheck(holder ? { status: 'taken', holder } : { status: 'free' })
    }, 500)
    return () => clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [barcodeVal, editing?.id])

  /** توليد باركود داخلي فريد (EAN-13 ببادئة 2) مع التحقق المسبق — يصبح إضافياً إذا كان الأساسي معبّأ */
  const handleGenerate = async () => {
    const generatePrimary = !barcodeVal.trim()
    if (!generatePrimary && extraBarcodes.length >= MAX_EXTRA_BARCODES) {
      message.warning(t('الحد الأقصى {max} باركودات إضافية', { max: MAX_EXTRA_BARCODES }))
      return
    }
    for (let i = 0; i < 20; i++) {
      const candidate = generateInternalBarcode()
      const holder = await checkBarcodeHolder(candidate)
      if (!holder) {
        if (generatePrimary) {
          form.setFieldsValue({ barcode: candidate })
          setBarcodeCheck({ status: 'free' })
        } else {
          setExtraBarcodes((prev) => (prev.includes(candidate) ? prev : [...prev, candidate]))
        }
        message.success(t('تم توليد باركود فريد: {barcode}', { barcode: candidate }))
        return
      }
    }
    message.error(t('تعذر توليد باركود فريد — حاول مجدداً'))
  }

  /** إعادة فحص الباركود يدوياً */
  const recheckBarcode = async () => {
    const v = String(barcodeVal || '').trim()
    if (!v) { setBarcodeCheck({ status: 'idle' }); return }
    setBarcodeCheck({ status: 'checking' })
    const holder = await checkBarcodeHolder(v, editing?.id)
    setBarcodeCheck(holder ? { status: 'taken', holder } : { status: 'free' })
  }

  const load = useCallback(async () => {
    try {
      await refetchProducts()
    } catch (e: unknown) { message.error(e instanceof Error ? e.message : t('فشل التحميل')) }
  }, [refetchProducts])

  useEffect(() => { void load() }, [pagination.page, status, category, load])

  /** جلب كل المنتجات النشطة (كل الصفحات) — لصفحة الحذف */
  const fetchAllProducts = useCallback(async (): Promise<ProductRowEx[]> => {
    const out: ProductRowEx[] = []
    const limit = 100
    for (let page = 1; page <= 500; page++) {
      const { rows, total: totalRows } = toListResult(await api.products.list({ page, limit }))
      const list = rows as ProductRowEx[]
      out.push(...list)
      if (list.length < limit || out.length >= Number(totalRows)) break
    }
    return out
  }, [])

  /** فتح صفحة حذف المنتجات مع تحميل المنتجات */
  const openDeletePanel = async () => {
    setPanel('delete')
    setPanelSearch('')
    setPanelSelected([])
    setPanelRows([])
    setPanelLoading(true)
    try {
      const rows = await fetchAllProducts()
      setPanelRows(rows)
      void loadImages(rows, true)
    } catch (e: unknown) {
      message.error(e instanceof Error ? e.message : t('فشل تحميل المنتجات'))
    } finally {
      setPanelLoading(false)
    }
  }

  const closePanel = () => {
    setPanel('main')
    setPanelRows([])
    setPanelSelected([])
    setPanelSearch('')
  }

  const reloadPanel = async () => {
    setPanelLoading(true)
    try {
      const rows = await fetchAllProducts()
      setPanelRows(rows)
      void loadImages(rows, true)
    } catch (e: unknown) {
      message.error(e instanceof Error ? e.message : t('فشل تحميل المنتجات'))
    } finally {
      setPanelLoading(false)
    }
  }

  /** حذف المنتجات المحددة نهائياً */
  const deleteChosenProducts = () => {
    const ids = [...panelSelected]
    if (ids.length === 0) {
      message.warning(t('حدد منتجاً واحداً على الأقل'))
      return
    }
    Modal.confirm({
      title: t('حذف {count} منتج نهائياً؟', { count: ids.length }),
      content: t('سيتم حذف المنتجات المحددة نهائياً ولا يمكن استعادتها. لا يمكن حذف منتج مرتبط بفواتير بيع أو شراء.'),
      okText: t('حذف نهائي'),
      cancelText: t('إلغاء'),
      okButtonProps: { danger: true },
      onOk: async () => {
        setPanelDeleting(true)
        let ok = 0
        let failed = 0
        let firstError = ''
        for (const id of ids) {
          try {
            await api.products.hardDelete(id)
            ok++
          } catch (e: unknown) {
            failed++
            if (!firstError && e instanceof Error) firstError = e.message
          }
        }
        setPanelDeleting(false)
        setPanelSelected([])
        if (ok) message.success(failed
          ? t('تم حذف {ok} منتج نهائياً — فشل {failed}', { ok, failed })
          : t('تم حذف {ok} منتج نهائياً', { ok }))
        else message.error(firstError || t('فشل حذف المنتجات المحددة'))
        await reloadPanel()
        await load()
      },
    })
  }

  /** تحميل صفوف تبويب تعديل الأسعار (بحث + فئة + ترقيم مستقل) */
  const loadPrices = async (page = pricePag.page, searchText = priceSearch, cat = priceCategory, limit = pricePag.limit) => {
    setPriceLoading(true)
    try {
      const { rows, total: totalRows } = toListResult(await api.products.list({ search: searchText || undefined, category_id: cat, page, limit }))
      const list = rows as ProductRowEx[]
      setPriceRows(list)
      void loadImages(list, true)
      setPricePag({ page, limit, total: totalRows })
      const drafts: Record<number, PriceDraft> = {}
      for (const r of list) drafts[Number(r.id)] = priceDraftOf(r)
      setPriceDraft(drafts)
    } catch (e: unknown) { message.error(e instanceof Error ? e.message : t('فشل التحميل')) }
    setPriceLoading(false)
  }

  /** تحميل صفوف تبويب الباركود والملصقات */
  const loadLabels = async (page = labelPag.page, searchText = labelSearch, cat = labelCategory, limit = labelPag.limit) => {
    setLabelLoading(true)
    try {
      const { rows, total: totalRows } = toListResult(await api.products.list({ search: searchText || undefined, category_id: cat, page, limit }))
      const list = rows as ProductRowEx[]
      setLabelRows(list)
      void loadImages(list, true)
      setLabelPag({ page, limit, total: totalRows })
      // إعدادات ملصق كل صف: تحدد النسخ الافتراضية والمقاس والصيغة عند الطباعة
      let configs: Record<number, ProductLabelConfig> = {}
      try {
        configs = (await api.products.labelConfigs(list.map((r) => Number(r.id)))) as Record<number, ProductLabelConfig>
        if (!configs || typeof configs !== 'object') configs = {}
      } catch {
        configs = {}
      }
      // لا نملأ labelCopies هنا: العمود يعرض نسخ المنتج/العامة تلقائياً،
      // ويُخزَّن فيه فقط ما يعدّله المستخدم يدوياً لهذه الجلسة.
      setLabelConfigs(configs)
    } catch (e: unknown) { message.error(e instanceof Error ? e.message : t('فشل التحميل')) }
    setLabelLoading(false)
  }

  // مسح الباركود بالكاميرا (نسخة الهاتف/الويب فقط) — تبويب تعديل الأسعار
  const scanForPrices = async (code: string): Promise<boolean> => {
    const found = await resolveProductByBarcode(code)
    if (!found) {
      message.warning(t('لا يوجد منتج بهذا الباركود'))
      return false
    }
    const term = String(found.product.barcode ?? '').trim() || String(found.product.name ?? '').trim() || found.code
    setPriceCategory(undefined)
    setPriceSearch(term)
    setPricePag((p) => ({ ...p, page: 1 }))
    void loadPrices(1, term, undefined)
    message.success(productLabel(found.product))
    return true
  }

  // مسح الباركود بالكاميرا — تبويب الباركود والملصقات
  const scanForLabels = async (code: string): Promise<boolean> => {
    const found = await resolveProductByBarcode(code)
    if (!found) {
      message.warning(t('لا يوجد منتج بهذا الباركود'))
      return false
    }
    const term = String(found.product.barcode ?? '').trim() || String(found.product.name ?? '').trim() || found.code
    setLabelCategory(undefined)
    setLabelSearch(term)
    setLabelPag((p) => ({ ...p, page: 1 }))
    void loadLabels(1, term, undefined)
    message.success(productLabel(found.product))
    return true
  }

  // مسح الباركود بالكاميرا — بطاقة إضافة/تعديل منتج (نسخة الهاتف/الويب فقط)
  const scanForBarcodeField = async (code: string): Promise<boolean> => {
    const trimmed = String(code || '').trim()
    if (!trimmed) return false
    if (!barcodeVal.trim()) {
      form.setFieldsValue({ barcode: trimmed })
      setBarcodeCheck({ status: 'checking' })
    } else {
      // الأساسي معبّأ → الباركود الممسوح يُضاف كباركود إضافي لنفس المنتج
      if (trimmed === barcodeVal.trim()) {
        message.info(t('هذا هو الباركود الأساسي'))
        return true
      }
      if (extraBarcodes.includes(trimmed)) {
        message.info(t('هذا الباركود مضاف مسبقاً'))
        return true
      }
      if (extraBarcodes.length >= MAX_EXTRA_BARCODES) {
        message.warning(t('الحد الأقصى {max} باركودات إضافية', { max: MAX_EXTRA_BARCODES }))
        return false
      }
      const holder = await checkBarcodeHolder(trimmed, editing?.id)
      if (holder) {
        message.error(t('هذا الباركود مستخدم بالفعل: {holder}', { holder }))
        return false
      }
      setExtraBarcodes((prev) => (prev.includes(trimmed) ? prev : [...prev, trimmed]))
    }
    message.success(t('تم مسح الباركود: {code}', { code: trimmed }))
    return true
  }

  const loadLabelPrinters = async () => {
    try {
      const r = (await api.printer.listPrinters()) as Array<{ name: string; isDefault?: boolean }>
      const arr = Array.isArray(r) ? r : []
      setLabelPrinters(arr)
      let preferredName = ''
      try {
        const cfg = (await api.printer.config()) as { labelName?: string } | undefined
        preferredName = cfg?.labelName || ''
      } catch { /* تجاهل */ }
      const preferred = preferredName && arr.some((p) => p.name === preferredName) ? preferredName : ''
      const def = arr.find((p) => p.isDefault)
      setLabelPrinter((cur) => cur || preferred || (def ? def.name : ''))
    } catch { setLabelPrinters([]) }
  }

  /**
   * زر «تحديث» العلوي: يجب أن يحدّث البيانات المعروضة فعلياً.
   * سابقاً كان يحدّث بيانات تبويب «البطاقات» فقط، فيبدو بلا أثر داخل
   * تبويبي «تعديل الأسعار» و«الباركود والملصقات» أو صفحة الحذف.
   */
  const refreshCurrentView = async () => {
    if (panel !== 'main') {
      await reloadPanel()
      return
    }
    void categoriesQuery.refetch()
    void suppliersQuery.refetch()
    if (activeTab === 'prices') {
      await loadPrices(pricePag.page)
      return
    }
    if (activeTab === 'labels') {
      await loadLabels(labelPag.page)
      void loadLabelPrinters()
      return
    }
    await load()
  }

  /** طباعة دفعة ملصقات باركود — كل منتج بإعداداته الخاصة أو العامة */
  const printLabelBatch = async (
    rows: ProductRowEx[],
    selected: number[],
    copies: Record<number, number>
  ): Promise<boolean> => {
    const items = rows.filter((r) => selected.includes(Number(r.id)) && String(r.barcode || '').trim().length > 0)
    if (items.length === 0) {
      message.warning(t('حدد منتجًا واحدًا على الأقل له باركود'))
      return false
    }
    // مقاس الشريط العلوي هو الافتراضي للمنتجات بلا مقاس خاص
    const fallbackSize = resolveLabelSize(labelSizeKey, savedLabel.widthMm, savedLabel.heightMm)
    const fallbackConfig = {
      ...savedLabel,
      sizeKey: labelSizeKey,
      widthMm: fallbackSize.widthMm,
      heightMm: fallbackSize.heightMm,
      size: fallbackSize,
    }
    setLabelPrinting(true)
    try {
      const s = useSettingsStore.getState().settings
      const storeName = readSetting<string>(s, 'store_name', '')
      const storePhone = readSetting<string>(s, 'store_phone', '')
      const storeAddress = readSetting<string>(s, 'store_address', '')
      // إعدادات المنتجات — طلب واحد فقط، والمنتجات بلا تخصيص ترث الإعدادات العامة
      let productConfigs: Record<number, ProductLabelConfig> = labelConfigs
      try {
        productConfigs = (await api.products.labelConfigs(items.map((r) => Number(r.id)))) as Record<number, ProductLabelConfig>
        if (!productConfigs || typeof productConfigs !== 'object') productConfigs = {}
        setLabelConfigs(productConfigs)
      } catch {
        productConfigs = labelConfigs
      }
      const printItems = items.map((r) => {
        const id = Number(r.id)
        const config = productConfigs[id]
        const effective = resolveProductLabelConfig(config, fallbackConfig)
        return {
          data: {
            name: String(r.name || t('منتج')),
            barcode: String(r.barcode || '').trim(),
            price: Number(r.sale_price),
            oldPrice: r.old_price == null ? undefined : Number(r.old_price),
            currency: currencySymbol(),
            priceText: fmtPrice(r.sale_price),
            expiryText: r.expiry_date ? dayjs(String(r.expiry_date)).format('DD/MM/YYYY') : undefined,
            batchText: String(r.batch_number || '').trim() || undefined,
            storeName,
            storePhone,
            storeAddress,
          },
          copies: Math.max(1, Math.min(MAX_COPIES, Math.floor(copies[id] ?? effective.copies))),
          template: effective.template,
          size: effective.size,
          formatPref: effective.barcodeFormat,
        }
      })
      const totalLabels = printItems.reduce((sum, item) => sum + item.copies, 0)
      const res = (await printLabelItems(printItems, {
        size: fallbackSize,
        formatPref: savedLabel.barcodeFormat,
        template: savedLabel.template,
        printerName: labelPrinter || undefined,
        silent: !!labelPrinter,
      })) as { printed?: boolean; cancelled?: boolean }
      if (res && res.cancelled) return false
      if (res && res.printed === false) return false
      message.success(t('تم إرسال {labels} ملصقًا ({products} منتجات) ✓', { labels: totalLabels, products: items.length }))
      return true
    } catch (e: unknown) {
      message.error(e instanceof Error ? e.message : t('فشلت الطباعة — تحقق من الطابعة والاتصال'))
      return false
    } finally {
      setLabelPrinting(false)
    }
  }

  /** النسخ المعروضة لكل صف: تعديل المستخدم، وإلا نسخ إعدادات المنتج، وإلا النسخ العامة */
  const labelCopiesFor = (r: ProductRowEx): number => {
    const id = Number(r.id)
    const manual = labelCopies[id]
    if (manual !== undefined) return manual
    return resolveProductLabelConfig(labelConfigs[id], savedLabel).copies
  }

  /** طباعة ملصقات المنتجات المحددة في تبويب «الباركود والملصقات» */
  const printSelectedLabels = () => printLabelBatch(labelRows, labelSelected, labelCopies)

  const isPriceDirty = (r: ProductRowEx): boolean => {
    const d = priceDraft[Number(r.id)]
    if (!d) return false
    const base = priceDraftOf(r)
    if (d.purchase_price !== base.purchase_price || d.sale_price !== base.sale_price) return true
    // سعر بيع الحبة يُقارن فقط لمنتجات العلبة (تُباع بالحبة أيضاً)
    return isPackProduct(r) && d.piece_price !== base.piece_price
  }

  /** تعديل جزء من مسودة السعر مع الحفاظ على بقية الحقول */
  const patchPriceDraft = (r: ProductRowEx, patch: Partial<PriceDraft>) => {
    const id = Number(r.id)
    setPriceDraft((prev) => {
      const cur = prev[id] ?? priceDraftOf(r)
      return { ...prev, [id]: { ...cur, ...patch } }
    })
  }

  /** حفظ سعر صف واحد — يرسل الأسعار فقط (سكيمة التحديث جزئية) */
  const savePriceRow = async (r: ProductRowEx) => {
    const id = Number(r.id)
    const d = priceDraft[id]
    if (!d) return
    if (!(d.sale_price > 0)) {
      message.error(t('سعر البيع يجب أن يكون أكبر من صفر'))
      return
    }
    if (!(d.purchase_price >= 0)) {
      message.error(t('سعر الشراء لا يمكن أن يكون سالباً'))
      return
    }
    const isPack = isPackProduct(r)
    if (isPack && d.piece_price !== null) {
      if (!(d.piece_price > 0)) {
        message.error(t('سعر بيع الحبة يجب أن يكون أكبر من صفر'))
        return
      }
      if (d.piece_price > d.sale_price) {
        message.error(t('سعر بيع الحبة لا يمكن أن يكون أكبر من سعر بيع العلبة'))
        return
      }
    }
    const payload: Record<string, unknown> = { purchase_price: d.purchase_price, sale_price: d.sale_price }
    // منتج العلبة: إرسال سعر الحبة أيضاً (null = احتساب تلقائي = سعر العلبة ÷ عدد الحبات)
    if (isPack) payload.piece_price = d.piece_price
    setPriceSaving((s) => ({ ...s, [id]: true }))
    try {
      await api.products.update(id, payload)
      setPriceRows((rows) => rows.map((x) => (Number(x.id) === id
        ? { ...x, purchase_price: d.purchase_price, sale_price: d.sale_price, ...(isPack ? { piece_price: d.piece_price } : {}) }
        : x)))
      message.success(t('تم حفظ سعر {name}', { name: r.name }))
    } catch (e: unknown) { message.error(e instanceof Error ? e.message : t('فشل الحفظ')) }
    setPriceSaving((s) => ({ ...s, [id]: false }))
  }

  const buildPayload = (vals: Record<string, unknown>): Record<string, unknown> => {
    const trim = (v: unknown): string | undefined => {
      const s = String(v ?? '').trim()
      return s || undefined
    }
    const method = String(vals.selling_method || '') as SellingMethod | ''
    const product_type = method ? productTypeFromMethod(method) : undefined
    const unit = method ? (vals.unit || methodUnit(method)) : (vals.unit || editing?.unit || 'pcs')
    return {
      name: vals.name,
      brand: trim(vals.brand),
      model: trim(vals.model),
      description: trim(vals.description),
      location: trim(vals.location),
      storage_location: trim(vals.storage_location),
      internal_code: trim(vals.internal_code),
      barcode: String(vals.barcode || '').trim() || null,
      extra_barcodes: extraBarcodes.filter((code) => code !== String(vals.barcode || '').trim()),
      category_id: vals.category_id,
      unit,
      product_type,
      purchase_price: toNumber(vals.purchase_price) ?? 0,
      sale_price: toNumber(vals.sale_price),
      // منتج العلبة: سعر العلبة في sale_price + عدد الحبات وسعر الحبة
      pack_size: unit === 'pack' ? Math.max(1, Math.round(Number(vals.pack_size) || 20)) : 1,
      piece_price: unit === 'pack' ? toNumberOrNull(vals.piece_price) : null,
      // الكمية تُرسل بالعلبة — الخادم يضربها × pack_size ويخزّنها بالحبة
      quantity: toNumber(vals.quantity) ?? 0,
      min_quantity: toNumber(vals.min_quantity) ?? 0,
      expiry_date: vals.expiry_date ? (vals.expiry_date as { format: (f: string) => string }).format('YYYY-MM-DD') : undefined,
      batch_number: trim(vals.batch_number),
      old_price: toNumberOrNull(vals.old_price),
      supplier_id: vals.supplier_id,
      // null = امسح الصورة، البيانات = صورة جديدة اختارها المستخدم، undefined = لا تغيير
      // (عدم إعادة إرسال الصورة القديمة يقلّل حجم الطلب ويمنع رفضها بلا داعٍ)
      image_path: imageIntentRef.current === 'removed'
        ? null
        : imageIntentRef.current === 'changed'
          ? (vals.image_path || null)
          : undefined,
    }
  }

  /** فتح نافذة الإضافة السريعة (+) — عائلة فقط */
  const openQuick = (target: 'famille') => {
    setQuickName('')
    setQuickOpen(target)
  }

  const saveQuick = async () => {
    const name = quickName.trim()
    if (name.length < 1) { message.warning(t('أدخل قيمة أولاً')); return }
    const target = quickOpen
    if (!target) return
    setQuickSaving(true)
    try {
      const created = (await api.categories.create({ name })) as { id?: number }
      await categoriesQuery.refetch()
      if (created?.id) form.setFieldsValue({ category_id: created.id })
      message.success(t('تمت إضافة العائلة: {name} ✓', { name }))
      setQuickOpen(false)
      setQuickName('')
    } catch (e2: unknown) { if (e2 instanceof Error) message.error(e2.message) }
    setQuickSaving(false)
  }

  const onSave = async () => {
    try {
      const vals = (await form.validateFields()) as Record<string, unknown>
      // صورة جديدة يجب أن تكون تحت السقف — الرسالة واضحة بدل رفض غامض من الخادم
      const pendingImage = typeof vals.image_path === 'string' ? vals.image_path : ''
      if (imageIntentRef.current === 'changed' && pendingImage.length > MAX_IMAGE_DATA_URL) {
        message.error(t('الصورة كبيرة جدًا — اختر صورة أصغر'))
        return
      }
      // فحص التكرار قبل الحفظ (الخلفية + القيد يبقيان المرجع النهائي)
      const bc = String(vals.barcode || '').trim()
      if (bc) {
        const holder = await checkBarcodeHolder(bc, editing?.id)
        if (holder) {
          setBarcodeCheck({ status: 'taken', holder })
          message.error(t('هذا الباركود مستخدم بالفعل لمنتج آخر: {holder}', { holder }))
          return
        }
      }
      // فحص الباركودات الإضافية قبل الحفظ (الخادم يبقى المرجع النهائي)
      for (const code of extraBarcodes) {
        if (!code || code === bc) continue
        const holder = await checkBarcodeHolder(code, editing?.id)
        if (holder) {
          message.error(t('هذا الباركود مستخدم بالفعل لمنتج آخر: {holder}', { holder }))
          return
        }
      }
      const payload = buildPayload(vals)
      const savedId = editing ? Number(editing.id) : 0
      if (editing) await api.products.update(savedId, payload)
      else await api.products.create(payload)
      // صوت نجاح قصير يشير إلى اكتمال عملية الحفظ
      playSuccessSound()
      message.success(editing ? t('تم التحديث') : t('تمت الإضافة'))
      imageIntentRef.current = 'none'
      // إسقاط صورة المنتج من الكاش حتى يظهر البديل/الإزالة فوراً في الشبكة
      if (savedId) {
        delete imageMapRef.current[savedId]
        requestedImageIds.current.delete(savedId)
        setImageMap({ ...imageMapRef.current })
      }
      form.resetFields()
      setExtraBarcodes([])
      load()
      setOpen(false)
      setEditing(null)
    } catch (e: unknown) {
      // فشل التحقق من الحقول يصل كائناً فيه errorFields وليس Error، وكان يُبتلع بلا رسالة
      const invalid = e as { errorFields?: Array<{ name?: Array<string | number>; errors?: string[] }> } | null
      if (invalid && Array.isArray(invalid.errorFields) && invalid.errorFields.length > 0) {
        const first = invalid.errorFields[0]
        if (first?.name) {
          try { form.scrollToField(first.name, { block: 'center' }) } catch { /* تجاهل */ }
        }
        const detail = String(first?.errors?.[0] || '').trim()
        message.warning(detail ? t('أكمل الحقول المطلوبة أولاً: {field}', { field: detail }) : t('أكمل الحقول المطلوبة أولاً'))
        return
      }
      if (e instanceof Error) message.error(e.message)
    }
  }

  /** يجهّز بيانات الملصق — يحفظ المنتج مرة واحدة فقط عند الحاجة، دون طباعة تلقائية */
  const prepareLabelPrint = async (): Promise<{
    productId: number; productName: string; barcode: string; barcodes: string[]; priceText: string
    price?: number; oldPrice?: number; expiryText?: string; batchText?: string
    imageSet: boolean
    productConfig: ProductLabelConfig | null
  } | null> => {
    let vals: Record<string, unknown>
    try {
      vals = (await form.validateFields()) as Record<string, unknown>
    } catch {
      message.warning(t('أكمل البيانات المطلوبة أولاً (الاسم، الفئة، سعر البيع...)'))
      return null
    }
    const primary = String(vals.barcode || '').trim()
    const bc = primary || extraBarcodes[0] || ''
    if (!bc) {
      message.warning(t('لا يوجد باركود صالح — ولّد باركوداً أو أدخله يدوياً أولاً'))
      return null
    }
    const barcodes = [bc, ...extraBarcodes.filter((code) => code !== bc)]
    // نضمن أحدث تخصيص محفوظ للمنتج حتى لو فُتحت البطاقة للتو قبل اكتمال الجلب الخلفي
    let productConfig: ProductLabelConfig | null = editing ? editingLabelConfig : null
    if (editing && Number(editing.id) > 0) {
      try {
        productConfig = (await api.products.getLabelConfig(Number(editing.id))) as ProductLabelConfig | null
        setEditingLabelConfig(productConfig ?? null)
      } catch {
        // نكمل بالتخصيص المتاح في الحالة (قد يكون العام)
      }
    }
    const info = {
      productId: editing ? Number(editing.id) || 0 : 0,
      productName: String(vals.name || productName || t('منتج')),
      barcode: bc,
      barcodes,
      priceText: fmtPrice(vals.sale_price),
      price: Number(vals.sale_price) || undefined,
      oldPrice: vals.old_price == null || vals.old_price === '' ? undefined : Number(vals.old_price),
      expiryText: vals.expiry_date
        ? (vals.expiry_date as { format: (f: string) => string }).format('DD/MM/YYYY')
        : undefined,
      batchText: String(vals.batch_number || '').trim() || undefined,
      imageSet: Boolean(String(vals.image_path || '').trim()),
      productConfig,
    }
    // منتج محفوظ مسبقاً: لا نعيد الحفظ إطلاقاً لمنع التكرار
    if (editing) return info
    const holder = await checkBarcodeHolder(bc)
    if (holder) {
      setBarcodeCheck({ status: 'taken', holder })
      message.error(t('هذا الباركود مستخدم بالفعل لمنتج آخر: {holder}', { holder }))
      return null
    }
    const created = (await api.products.create(buildPayload(vals))) as ProductRowEx
    message.success(t('تم حفظ المنتج'))
    // ننتقل لوضع التعديل حتى لا يُنشئ ضغط الطباعة مرة أخرى منتجاً مكرراً
    setEditing(created && created.id ? created : { id: 0, name: info.productName })
    setEditingLabelConfig(null)
    void load()
    // المنتج الجديد يرث إعدادات الملصق العامة — لا تخصيص بعد
    return { ...info, productId: Number(created?.id) || 0, productConfig: null }
  }

  const handlePrintLabel = async () => {
    try {
      const info = await prepareLabelPrint()
      if (!info) return
      setPrintData({ ...info, formatPref: barcodeType })
      setPrintOpen(true)
    } catch (e: unknown) {
      message.error(e instanceof Error ? e.message : t('تعذر تجهيز الملصق للطباعة'))
    }
  }

  const profitColor = profit.status === 'loss' ? '#c62828' : profit.status === 'zero' ? '#546e7a' : '#1b7a3d'

  // اختصارات: Ctrl+S للحفظ، F7 لتوليد الباركود
  useEffect(() => {
    if (!open) return
    const h = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault()
        void onSave()
      } else if (e.key === 'F7') {
        e.preventDefault()
        void handleGenerate()
      }
    }
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, editing])

  // مؤشر تحديث موحّد: يظهر أيضاً أثناء إعادة الجلب (isFetching) وليس أول تحميل فقط
  const refreshing = productsQuery.isFetching || priceLoading || labelLoading || panelLoading

  // إذا فشل جلب البيانات بعد المحاولات، اعرض رسالة خطأ بدلاً من شاشة بيضاء
  // (يجب أن يكون بعد كل الـ hooks لتفادي خطأ "Rendered fewer hooks")
  if (queryError && !loading && data.length === 0) {
    return (
      <div style={{ padding: 24, textAlign: 'center', color: '#e53935' }}>
        <ReloadOutlined style={{ fontSize: 32, marginBottom: 12 }} />
        <div style={{ fontSize: 16, fontWeight: 800, marginBottom: 8 }}>{t('فشل تحميل المنتجات')}</div>
        <div style={{ fontSize: 13, color: '#666' }}>{String((queryError as Error)?.message ?? t('خطأ غير معروف'))}</div>
        <Button onClick={() => void refetchProducts()} style={{ marginTop: 12, background: '#4169e1', borderColor: '#4169e1', color: '#fff' }}>
          {t('إعادة المحاولة')}
        </Button>
      </div>
    )
  }

  return (
    <div className="page products-page" style={{ padding: 16 }}>
      <div className="page-head" style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 8, flexWrap: 'wrap', gap: 8 }}>
        <Title level={4} style={{ margin: 0 }}>{t('المنتجات')}</Title>
        <Button icon={<ReloadOutlined />} loading={refreshing} onClick={() => void refreshCurrentView()}>{t('تحديث')}</Button>
      </div>

      {panel === 'main' && (
      <Tabs
        activeKey={activeTab}
        renderTabBar={(props) => {
          const bar = props as unknown as {
            items?: Array<{ key?: string | number; label?: React.ReactNode }>
            panes?: Array<{ key?: string | number; props?: { tabKey?: string | number; tab?: React.ReactNode } }>
            activeKey?: string | number
            onTabClick?: (key: string) => void
          }
          const tabItems = bar.items?.length
            ? bar.items
            : (bar.panes ?? []).map((p) => ({ key: p.key ?? p.props?.tabKey, label: p.props?.tab }))
          return (
            <div className="prod-tab-cards">
              <button
                type="button"
                className="prod-tab-card prod-tab-color-add"
                onClick={openAdd}
              >
                <PlusOutlined /><span>{t('إضافة')}</span>
              </button>
              <button
                type="button"
                className="prod-tab-card prod-tab-color-del"
                onClick={() => void openDeletePanel()}
              >
                <DeleteOutlined /><span>{t('حذف')}</span>
              </button>
              {tabItems.map((item) => (
                <button
                  key={String(item.key)}
                  type="button"
                  className={`prod-tab-card prod-tab-color-${String(item.key)}${bar.activeKey === item.key ? ' is-active' : ''}`}
                  onClick={() => bar.onTabClick?.(String(item.key))}
                >
                  {item.label}
                </button>
              ))}
            </div>
          )
        }}
        onChange={(k) => {
          const tab = k as 'cards' | 'prices' | 'labels'
          setActiveTab(tab)
          if (tab === 'prices' && !priceInit) {
            setPriceInit(true)
            void loadPrices(1, priceSearch, priceCategory)
          }
          if (tab === 'labels') {
            // نعيد الجلب عند كل دخول حتى تظهر إعدادات الملصق المحفوظة حديثاً من بطاقة المنتج
            const page = labelInit ? labelPag.page : 1
            if (!labelInit) setLabelInit(true)
            void loadLabels(page, labelSearch, labelCategory)
            void loadLabelPrinters()
          }
        }}
        items={[
          {
            key: 'cards',
            label: <><AppstoreOutlined /><span>{t('البطاقات')}</span></>,
            children: (
              <>
      <Space wrap className="filter-row" style={{ marginBottom: 12, width: '100%' }}>
        <Select placeholder={t('الفئة')} allowClear value={category} onChange={(v) => { setCategory(v); setPagination((p) => ({ ...p, page: 1 })) }} style={{ width: 160 }} options={categories.map((c) => ({ value: c.id, label: c.name }))} />
        <Select value={status} onChange={setStatus} style={{ width: 140 }} options={[{ value: 'active', label: t('نشط') }, { value: 'deleted', label: t('محذوف') }, { value: 'all', label: t('الكل') }]} />
      </Space>

      {/* ── شبكة بطاقات صغيرة: صورة + اسم فقط ── */}
      <Spin spinning={loading}>
        {data.length === 0 && !loading ? (
          <Empty description={t('لا توجد منتجات')} style={{ padding: 40 }} />
        ) : (
          <div className="prod-grid prod-grid-sm">
            {data.map((r) => (
              <button key={r.id} className="prod-card prod-card-sm" onClick={() => openEdit(r)} title={String(r.name || t('اضغط للتعديل'))}>
                <span className="prod-card-img">
                  {imgOf(r) ? (
                    <img src={imgOf(r)} alt={String(r.name || '')} loading="lazy" />
                  ) : (
                    <span className="prod-card-ph">📦</span>
                  )}
                </span>
                <span className="prod-card-name">{String(r.name || '—')}</span>
                {r.unit && r.unit !== 'pcs' && (
                  <span style={{ fontSize: 10, fontWeight: 700, color: '#64748b', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: '100%', display: 'block', textAlign: 'center', padding: '0 4px' }}>{unitLabel(r.unit)}</span>
                )}
              </button>
            ))}
          </div>
        )}
      </Spin>
      <div className="page-pagination" style={{ display: 'flex', justifyContent: 'center', marginTop: 16 }}>
        <Pagination
          current={pagination.page}
          pageSize={pagination.limit}
          total={total}
          showSizeChanger
          showTotal={(total) => t('المجموع: {count}', { count: total })}
          onChange={(p, s) => setPagination({ page: p, limit: s })}
        />
      </div>
              </>
            ),
          },
          {
            key: 'prices',
            label: <><DollarOutlined /><span>{t('تعديل الأسعار')}</span></>,
            children: (
              <>
      <Space wrap className="filter-row" style={{ marginBottom: 8, width: '100%' }}>
        <Input placeholder={t('بحث اسم/باركود')} value={priceSearch} onChange={(e) => setPriceSearch(e.target.value)} onPressEnter={() => { setPricePag((p) => ({ ...p, page: 1 })); void loadPrices(1, priceSearch, priceCategory) }} allowClear style={{ width: 220 }} />
        <CameraScanCard variant="button" onDetected={scanForPrices} label={t('مسح')} title={t('مسح باركود المنتج بالكاميرا')} />
        <Select placeholder={t('الفئة')} allowClear value={priceCategory} onChange={(v) => { setPriceCategory(v); setPricePag((p) => ({ ...p, page: 1 })); void loadPrices(1, priceSearch, v) }} style={{ width: 160 }} options={categories.map((c) => ({ value: c.id, label: c.name }))} />
        <Button onClick={() => { setPricePag((p) => ({ ...p, page: 1 })); void loadPrices(1, priceSearch, priceCategory) }} style={{ background: '#4169e1', borderColor: '#4169e1', color: '#fff', fontWeight: 700 }}>{t('بحث')}</Button>
      </Space>
      <div style={{ fontSize: 12, color: '#8e8e93', marginBottom: 12 }}>{t('تعديل السعر يسري على المبيعات الجديدة فقط — الفواتير السابقة لا تتأثر. تعديل سعر الشراء لا ينشئ دفعة مخزنية. لمنتجات العلبة (تُباع بالعلبة والحبة) يمكن تعديل سعر بيع الحبة؛ اتركه فارغاً ليُحتسب تلقائياً = سعر العلبة ÷ عدد الحبات.')}</div>
      <Table
        rowKey="id"
        loading={priceLoading}
        dataSource={priceRows}
        scroll={{ x: 'max-content' }}
        pagination={{
          current: pricePag.page,
          pageSize: pricePag.limit,
          total: pricePag.total,
          showSizeChanger: true,
          showTotal: (total) => t('المجموع: {count}', { count: total }),
          onChange: (p, s) => { void loadPrices(p, priceSearch, priceCategory, s) },
        }}
        size="small"
        columns={[
          {
            title: <span style={{ color: '#000', fontWeight: 800 }}>{t('المنتج')}</span>,
            key: 'product',
            render: (_: unknown, r: ProductRowEx) => (
              <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span style={{ width: 64, height: 64, borderRadius: 8, overflow: 'hidden', background: '#f5f8fd', flexShrink: 0, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', border: '1px solid #e8edf3' }}>
                  {imgOf(r) ? (
                    <img src={imgOf(r)} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                  ) : (
                    <span style={{ fontSize: 30 }}>📦</span>
                  )}
                </span>
                <span>
                  <b>{String(r.name || '—')}</b>
                  {r.barcode ? <span style={{ display: 'block', fontSize: 11, color: '#8e8e93', direction: 'ltr' }}>{String(r.barcode)}</span> : null}
                </span>
              </span>
            ),
          },
          {
            title: <span style={{ color: '#000', fontWeight: 800 }}>{t('سعر الشراء')}</span>,
            key: 'purchase',
            width: 150,
            render: (_: unknown, r: ProductRowEx) => (
              <InputNumber
                min={0}
                style={{ width: '100%' }}
                addonAfter={currencySymbol()}
                value={priceDraft[Number(r.id)]?.purchase_price}
                onChange={(v) => patchPriceDraft(r, { purchase_price: Number(v) || 0 })}
              />
            ),
          },
          {
            title: (
              <span style={{ color: '#000', fontWeight: 800 }}>
                {t('سعر البيع')}
                <span style={{ display: 'block', fontSize: 11, fontWeight: 400, color: '#8e8e93' }}>{t('سعر الوحدة الأساسية (علبة / قطعة / كغ)')}</span>
              </span>
            ),
            key: 'sale',
            width: 150,
            render: (_: unknown, r: ProductRowEx) => (
              <InputNumber
                min={0}
                style={{ width: '100%' }}
                addonAfter={currencySymbol()}
                value={priceDraft[Number(r.id)]?.sale_price}
                status={(() => { const v = priceDraft[Number(r.id)]?.sale_price; return v !== undefined && !(v > 0) ? 'error' : undefined })()}
                onChange={(v) => patchPriceDraft(r, { sale_price: Number(v) || 0 })}
              />
            ),
          },
          {
            title: (
              <span style={{ color: '#000', fontWeight: 800 }}>
                {t('سعر بيع الحبة')}
                <span style={{ display: 'block', fontSize: 11, fontWeight: 400, color: '#8e8e93' }}>{t('لمنتجات العلبة التي تُباع بالحبة')}</span>
              </span>
            ),
            key: 'piece',
            width: 170,
            render: (_: unknown, r: ProductRowEx) => {
              if (!isPackProduct(r)) return <span style={{ color: '#b0bec5' }}>—</span>
              const id = Number(r.id)
              const d = priceDraft[id]
              const packSize = Math.max(1, Math.round(Number(r.pack_size) || 1))
              const autoPiece = (Number(d?.sale_price ?? r.sale_price ?? 0) || 0) / packSize
              const autoText = String(Math.round(autoPiece * 100) / 100)
              return (
                <div>
                  <InputNumber
                    min={0}
                    style={{ width: '100%' }}
                    addonAfter={currencySymbol()}
                    placeholder={t('تلقائي {price}', { price: autoText })}
                    value={d?.piece_price ?? undefined}
                    status={(() => { const v = d?.piece_price; return v != null && !(v > 0) ? 'error' : undefined })()}
                    onChange={(v) => patchPriceDraft(r, { piece_price: v == null ? null : Number(v) })}
                  />
                  <div style={{ fontSize: 11, color: '#8e8e93', marginTop: 2 }}>
                    {t('العلبة = {count} حبة', { count: packSize })}{autoPiece > 0 ? t(' — التلقائي {price} دج', { price: autoText }) : ''}
                  </div>
                </div>
              )
            },
          },
          {
            title: <span style={{ color: '#000', fontWeight: 800 }}>{t('هامش الربح')}</span>,
            key: 'margin',
            width: 170,
            render: (_: unknown, r: ProductRowEx) => {
              const d = priceDraft[Number(r.id)]
              const m = calcProfit({ purchasePrice: d?.purchase_price ?? 0, salePrice: d?.sale_price ?? 0, quantity: 0 })
              const color = m.status === 'loss' ? '#c62828' : m.status === 'zero' ? '#546e7a' : '#1b7a3d'
              const packSize = Math.max(1, Math.round(Number(r.pack_size) || 1))
              const pieceSale = d?.piece_price != null
                ? Number(d.piece_price)
                : (Number(d?.sale_price ?? r.sale_price ?? 0) || 0) / packSize
              const pm = isPackProduct(r)
                ? calcProfit({ purchasePrice: (Number(d?.purchase_price ?? r.purchase_price ?? 0) || 0) / packSize, salePrice: pieceSale, quantity: 0 })
                : null
              const pmColor = pm ? (pm.status === 'loss' ? '#c62828' : pm.status === 'zero' ? '#546e7a' : '#1b7a3d') : ''
              return (
                <div>
                  <span style={{ fontWeight: 800, color }} dir="ltr">
                    {m.unitProfit.toLocaleString('en-US')} {currencySymbol()}{m.marginPct !== null ? ` (${m.marginPct}%)` : ''}
                  </span>
                  {pm && (
                    <span style={{ display: 'block', fontSize: 11, color: pmColor, marginTop: 2 }} dir="ltr">
                      {t('الحبة:')} {pm.unitProfit.toLocaleString('en-US')} {currencySymbol()}{pm.marginPct !== null ? ` (${pm.marginPct}%)` : ''}
                    </span>
                  )}
                </div>
              )
            },
          },
          {
            title: '',
            key: 'save',
            width: 90,
            render: (_: unknown, r: ProductRowEx) => (
              <Button
                size="small"
                disabled={!isPriceDirty(r) || !!priceSaving[Number(r.id)]}
                loading={!!priceSaving[Number(r.id)]}
                onClick={() => void savePriceRow(r)}
                style={{ background: '#4169e1', borderColor: '#4169e1', color: '#fff', fontWeight: 700 }}
              >
                {t('حفظ')}
              </Button>
            ),
          },
        ]}
      />
              </>
            ),
          },
          {
            key: 'labels',
            label: <><BarcodeOutlined /><span>{t('الباركود والملصقات')}</span></>,
            children: (
              <>
      <Space wrap className="filter-row" style={{ marginBottom: 8, width: '100%' }}>
        <Input placeholder={t('بحث اسم/باركود')} value={labelSearch} onChange={(e) => setLabelSearch(e.target.value)} onPressEnter={() => { setLabelPag((p) => ({ ...p, page: 1 })); void loadLabels(1, labelSearch, labelCategory) }} allowClear style={{ width: 220 }} />
        <CameraScanCard variant="button" onDetected={scanForLabels} label={t('مسح')} title={t('مسح باركود المنتج بالكاميرا')} />
        <Select placeholder={t('الفئة')} allowClear value={labelCategory} onChange={(v) => { setLabelCategory(v); setLabelPag((p) => ({ ...p, page: 1 })); void loadLabels(1, labelSearch, v) }} style={{ width: 160 }} options={categories.map((c) => ({ value: c.id, label: c.name }))} />
        <Button onClick={() => { setLabelPag((p) => ({ ...p, page: 1 })); void loadLabels(1, labelSearch, labelCategory) }} style={{ background: '#4169e1', borderColor: '#4169e1', color: '#fff', fontWeight: 700 }}>{t('بحث')}</Button>
        <Select
          value={labelSizeKey}
          onChange={setLabelSizeKey}
          style={{ width: 220 }}
          title={t('المقاس الافتراضي للمنتجات بلا مقاس خاص')}
          options={LABEL_SIZES.map((s) => ({ value: s.key, label: s.key === 'custom' ? t('مخصص ({width} × {height} مم)', { width: savedLabel.widthMm, height: savedLabel.heightMm }) : t('ملصق {width} × {height} مم (افتراضي)', { width: s.widthMm, height: s.heightMm }) }))}
        />
        <Select value={labelPrinter} onChange={setLabelPrinter} style={{ width: 200 }} placeholder={t('طابعة النظام (حوار الطباعة)')} allowClear options={labelPrinters.map((p) => ({ value: p.name, label: `${p.name}${p.isDefault ? ` ${t('(افتراضية)')}` : ''}` }))} />
      </Space>
      <div style={{ fontSize: 12, color: '#8e8e93', marginBottom: 12 }}>{t('حدد المنتجات بعلامة ✓ ثم اضغط طباعة — المنتجات بلا باركود لا تُحدد. كل منتج ذو إعدادات ملصق خاصة يُطبع بمقاسه وقالبه وصيغته، والمنتجات الأخرى بالمقاس الافتراضي أعلاه. عدد النسخ لكل منتج من عمود «النسخ».')}</div>
      <div style={{ marginBottom: 12 }}>
        <Button
          icon={<PrinterOutlined />}
          loading={labelPrinting}
          disabled={labelSelected.length === 0}
          onClick={() => void printSelectedLabels()}
          style={{ background: '#4169e1', borderColor: '#4169e1', color: '#fff', fontWeight: 700, height: 40, padding: '0 28px' }}
        >
          {t('طباعة ملصقات المحدد ({count})', { count: labelSelected.length })}
        </Button>
      </div>
      <Table
        rowKey="id"
        loading={labelLoading}
        dataSource={labelRows}
        scroll={{ x: 'max-content' }}
        rowSelection={{
          selectedRowKeys: labelSelected,
          onChange: (keys) => setLabelSelected((keys as number[])),
          getCheckboxProps: (r: ProductRowEx) => ({ disabled: !String(r.barcode || '').trim() }),
        }}
        pagination={{
          current: labelPag.page,
          pageSize: labelPag.limit,
          total: labelPag.total,
          showSizeChanger: true,
          showTotal: (total) => t('المجموع: {count}', { count: total }),
          onChange: (p, s) => { void loadLabels(p, labelSearch, labelCategory, s) },
        }}
        size="small"
        columns={[
          {
            title: <span style={{ color: '#000', fontWeight: 800 }}>{t('المنتج')}</span>,
            key: 'product',
            render: (_: unknown, r: ProductRowEx) => (
              <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span style={{ width: 56, height: 56, borderRadius: 6, overflow: 'hidden', background: '#f5f8fd', flexShrink: 0, display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>
                  {imgOf(r) ? (
                    <img src={imgOf(r)} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                  ) : (
                    <span style={{ fontSize: 26 }}>📦</span>
                  )}
                </span>
                <span>
                  <b>{String(r.name || '—')}</b>
                  {r.barcode
                    ? <span style={{ display: 'block', fontSize: 11, color: '#333', direction: 'ltr', fontFamily: 'monospace' }}>{String(r.barcode)}</span>
                    : <span style={{ display: 'block', fontSize: 11, color: '#e53935' }}>{t('بلا باركود')}</span>}
                  <span style={{ display: 'block', fontSize: 11, color: '#8e8e93' }}>{fmtPrice(r.sale_price)}</span>
                  {labelConfigs[Number(r.id)] && (
                    <span style={{ display: 'block', fontSize: 10, fontWeight: 700, color: '#5b21b6' }}>
                      {t('إعدادات ملصق خاصة')}
                    </span>
                  )}
                </span>
              </span>
            ),
          },
          {
            title: <span style={{ color: '#000', fontWeight: 800 }}>{t('النسخ')}</span>,
            key: 'copies',
            width: 130,
            render: (_: unknown, r: ProductRowEx) => (
              <InputNumber
                min={1}
                max={MAX_COPIES}
                style={{ width: '100%' }}
                value={labelCopiesFor(r)}
                onChange={(v) => setLabelCopies((m) => ({ ...m, [Number(r.id)]: Math.max(1, Math.min(MAX_COPIES, Math.floor(Number(v) || 1))) }))}
              />
            ),
          },
        ]}
      />
              </>
            ),
          },
        ]}
      />
      )}

      {/* ── قسم اختيار المنتجات للحذف داخل صفحة المنتجات ── */}
      {panel !== 'main' && (
        <div className="prod-subpage">
          <div className="prod-subpage-head">
            <Button icon={<ArrowRightOutlined />} onClick={closePanel}>{t('رجوع')}</Button>
            <Title level={4} style={{ margin: 0 }}>{t('حذف المنتجات نهائياً')}</Title>
            <Button icon={<ReloadOutlined />} style={{ marginInlineStart: 'auto' }} onClick={() => void reloadPanel()}>
              {t('تحديث')}
            </Button>
          </div>
          <div className="prod-subpage-body">
            <Space wrap style={{ marginBottom: 12 }}>
              <Input
                placeholder={t('بحث بالاسم أو الباركود أو الفئة')}
                value={panelSearch}
                onChange={(e) => setPanelSearch(e.target.value)}
                allowClear
                style={{ width: 260 }}
              />
            </Space>
            <div style={{ fontSize: 12, color: '#8e8e93', marginBottom: 8 }}>
              {t('حدد المنتجات التي تريد حذفها نهائياً ثم اضغط «حذف المحدد». لا يمكن استعادة المنتجات بعد الحذف.')}
            </div>
            <Table
              rowKey="id"
              loading={panelLoading}
              dataSource={panelFiltered}
              rowSelection={{
                selectedRowKeys: panelSelected,
                onChange: (keys) => setPanelSelected(keys as number[]),
              }}
              pagination={{ pageSize: 10, showSizeChanger: true, showTotal: (total) => t('المجموع: {count}', { count: total }) }}
              size="small"
              scroll={{ x: 'max-content' }}
              columns={[
                {
                  title: <span style={{ color: '#000', fontWeight: 800 }}>{t('المنتج')}</span>,
                  key: 'product',
                  render: (_: unknown, r: ProductRowEx) => (
                    <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <span style={{ width: 44, height: 44, borderRadius: 6, overflow: 'hidden', background: '#f5f8fd', flexShrink: 0, display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>
                        {imgOf(r) ? (
                          <img src={imgOf(r)} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                        ) : (
                          <span style={{ fontSize: 22 }}>📦</span>
                        )}
                      </span>
                      <span>
                        <b>{String(r.name || '—')}</b>
                        {r.barcode
                          ? <span style={{ display: 'block', fontSize: 11, color: '#8e8e93', direction: 'ltr' }}>{String(r.barcode)}</span>
                          : <span style={{ display: 'block', fontSize: 11, color: '#b26a00' }}>{t('بلا باركود')}</span>}
                      </span>
                    </span>
                  ),
                },
                { title: t('الفئة'), dataIndex: 'category_name', render: (v: unknown) => String(v || '—') },
                { title: t('الكمية'), dataIndex: 'quantity', width: 120, render: (_: unknown, r: ProductRowEx) => formatStockByUnit(Number(r.quantity ?? 0), r.unit, r.pack_size) },
                { title: t('سعر البيع'), width: 120, render: (_: unknown, r: ProductRowEx) => fmtPrice(r.sale_price) },
              ]}
            />
          </div>
          <div className="prod-subpage-foot">
            <span style={{ fontSize: 13, fontWeight: 700 }}>{t('المحدد: {count}', { count: panelSelected.length })}</span>
            <span style={{ flex: 1 }} />
            <Button onClick={closePanel}>{t('إلغاء')}</Button>
            <Button
              danger
              icon={<DeleteOutlined />}
              loading={panelDeleting}
              disabled={panelSelected.length === 0}
              onClick={deleteChosenProducts}
            >
              {t('حذف المحدد نهائياً ({count})', { count: panelSelected.length })}
            </Button>
          </div>
        </div>
      )}

      <Modal
        open={open}
        onCancel={() => { setOpen(false); setEditing(null); setExtraBarcodes([]) }}
        width="min(1180px, calc(100vw - 32px))"
        centered
        destroyOnHidden
        className="pf-modal"
        footer={null}
        closable={false}
        styles={{
          wrapper: { overflow: 'hidden' },
          content: { height: 'min(780px, calc(100vh - 40px))', maxHeight: 'calc(100vh - 40px)', display: 'flex', flexDirection: 'column', borderRadius: 8, overflow: 'hidden', padding: 0 },
          body: { flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', overflowY: 'auto', overflowX: 'hidden', overscrollBehavior: 'contain', padding: 0 },
        }}
      >
        <Form form={form} layout="vertical" initialValues={{ unit: 'pcs', selling_method: 'piece', product_type: 'simple', min_quantity: 0, quantity: 0, pack_size: 20, location: 'المخزون الرئيسي' }} className="pf-form">

          {/* شريط عنوان النافذة (رمادي كالبرامج المكتبية + إغلاق أحمر) */}
          <div className="pf-titlebar">
            <AppstoreOutlined className="pf-titlebar-ico" />
            <span className="pf-titlebar-text">{editing ? t('تعديل منتج — بطاقة المنتج') : t('إضافة منتج جديد — بطاقة المنتج')}</span>
            <button type="button" className="pf-titlebar-close" onClick={() => { setOpen(false); setEditing(null); setExtraBarcodes([]) }} title={t('إغلاق')}><CloseOutlined /></button>
          </div>

          {/* الاسم الأخضر الكبير + شريط الأزرار الملوّن */}
          <div className="pf-topzone">
            <Form.Item name="name" rules={[{ required: true, message: t('اسم المنتج مطلوب') }, { min: 2, message: t('قصير جداً') }]} className="pf-name-item">
              <Input className="pf-name-input" placeholder={t('اسم المنتج')} autoComplete="off" />
            </Form.Item>
            <div className="pf-actions">
              <Button className="pf-act pf-act-save" icon={<SaveOutlined />} onClick={() => void onSave()} title={t('حفظ المنتج (Ctrl+S)')}>
                <span className="pf-act-save-txt"><b>{t('حفظ')}</b><small>(Ctrl+S)</small></span>
              </Button>
              <Button className="pf-act pf-act-red" icon={<PrinterOutlined />} onClick={() => void handlePrintLabel()} title={t('طباعة ملصق الباركود')} />
              {editing && (editing.deleted_at
                ? <Button key="restore" className="pf-act pf-act-amber" icon={<UndoOutlined />} onClick={() => void handleRestore()} title={t('استعادة المنتج المحذوف')} />
                : <Popconfirm key="delete" title={t('حذف المنتج؟ (أرشفة)')} onConfirm={handleDelete} okText={t('حذف')} cancelText={t('إلغاء')}>
                    <Button className="pf-act pf-act-gray" icon={<DeleteOutlined />} title={t('حذف المنتج (أرشفة)')} />
                  </Popconfirm>)}
              <Button className="pf-act pf-act-close" icon={<CloseOutlined />} onClick={() => { setOpen(false); setEditing(null); setExtraBarcodes([]) }} title={t('إغلاق')} />
            </div>
          </div>

          <Form.Item name="image_path" noStyle><Input type="hidden" /></Form.Item>

          {/* ── الأعمدة الرئيسية (مرآة الشاشة المرجعية): الأسعار | الباركود | المخزون ── */}
          <div className="pf-main">

            {/* 1) الأسعار */}
            <section className="pf-col pf-col-prices">
              <div className="pf-block pf-block-buy">
                <div className="pf-blockhead pf-head-buy"><FundOutlined /><span>{t('سعر الشراء')}{isPack ? ` ${t('(علبة)')}` : ''}</span></div>
                <div className="pf-row">
                  <span className="pf-row-lbl">{t('سعر الشراء')}{isPack ? ` ${t('(علبة)')}` : ''}</span>
                  <Form.Item name="purchase_price" rules={[{ required: true, message: t('مطلوب') }]} className="pf-cell">
                    <InputNumber className="pf-in ttcf" min={0} placeholder="0.00" />
                  </Form.Item>
                </div>
              </div>

              <div className="pf-block pf-block-sell">
                <div className="pf-blockhead pf-head-sell"><TagsOutlined /><span>{t('سعر البيع')}{isPack ? ` ${t('(علبة)')}` : ''}</span></div>
                <div className="pf-row pf-row-sell">
                  <span className="pf-row-lbl">{isPack ? t('سعر البيع (علبة)') : t('تفصيل')}</span>
                  <Form.Item name="sale_price" rules={[{ required: true, message: t('مطلوب') }]} className="pf-cell">
                    <InputNumber className="pf-in yelf" min={0.01} placeholder="0" />
                  </Form.Item>
                  <span className="pf-pct">(%)</span>
                  <span className="pf-sellres">{saleVal.toFixed(2)}</span>
                </div>
                <div className="pf-row">
                  <span className="pf-row-lbl">{t('سعر قديم (يُطبع مشطوباً)')}</span>
                  <Form.Item name="old_price" className="pf-cell">
                    <InputNumber className="pf-in" min={0} placeholder={t('اختياري')} />
                  </Form.Item>
                </div>
                <div className="pf-stats">
                  <div className="pf-stat"><span className="lbl">{t('ربح الوحدة')}</span><b dir="ltr" style={{ color: profitColor }}>{profit.unitProfit.toLocaleString('en-US')} {currencySymbol()}</b></div>
                  <div className="pf-stat"><span className="lbl">{t('نسبة الربح')}</span><b dir="ltr" style={{ color: profitColor }}>{profit.marginPct === null ? '—' : `${profit.marginPct}%`}</b></div>
                  <div className="pf-stat" title={t('قيمة المخزون المتوقعة')}><span className="lbl">{t('قيمة المخزون')}</span><b dir="ltr">{(purchaseVal * qtyVal).toLocaleString('en-US')} {currencySymbol()}</b></div>
                </div>
                {profit.status === 'loss' && (
                  <div className="pf-loss">{t('سعر البيع أقل من الشراء — خسارة {amount} دج للوحدة', { amount: Math.abs(profit.unitProfit).toLocaleString('en-US') })}</div>
                )}
              </div>
            </section>

            {/* 2) الباركود */}
            <section className="pf-col pf-col-barcode">
              <div className="pf-block pf-block-barcode">
                <div className="pf-blockhead pf-head-bc"><BarcodeOutlined /><span>{t('الباركود')}</span></div>

                <div className="pf-bc-type-row">
                  <span>{t('نوع الباركود')}</span>
                  <Select
                    size="small"
                    className="pf-bc-type"
                    value={barcodeType}
                    onChange={setBarcodeType}
                    options={[
                      { value: 'auto', label: t('تلقائي') },
                      { value: 'EAN13', label: 'EAN-13' },
                      { value: 'CODE128', label: 'Code128' },
                    ]}
                  />
                </div>

                <div className="pf-barcode-inputrow">
                  <Form.Item name="barcode" className="pf-cell" normalize={digitsOnly}>
                    <Input dir="ltr" className="pf-in mono" placeholder="123456789" />
                  </Form.Item>
                </div>
                <div className="pf-barcode-actions">
                  <button type="button" className="pf-sq pf-sq-orange" onClick={() => void handleGenerate()} title={t('توليد باركود تلقائي (F7)')}><ReloadOutlined /></button>
                  <CameraScanCard variant="button" onDetected={scanForBarcodeField} label={t('مسح')} title={t('مسح الباركود بالكاميرا')} />
                  <button type="button" className="pf-sq pf-sq-blue" onClick={() => void recheckBarcode()} title={t('تحقق من عدم الاستخدام')}><CheckOutlined /></button>
                </div>

                <div
                  className="pf-barcode-status"
                  style={{ color: barcodeCheck.status === 'taken' ? '#c62828' : barcodeCheck.status === 'free' ? '#1b7a3d' : '#8a91a0' }}
                >
                  {barcodeCheck.status === 'checking' && t('جارٍ التحقق من الباركود...')}
                  {barcodeCheck.status === 'free' && barcodeVal.trim() && t('✓ الباركود متاح')}
                  {barcodeCheck.status === 'taken' && t('هذا الباركود مستخدم بالفعل: {holder}', { holder: barcodeCheck.holder })}
                  {barcodeCheck.status === 'idle' && t('أدخل الباركود يدوياً أو ولّده تلقائياً')}
                </div>

                <div className="pf-barcode-row">
                  <div className="pf-barcode-preview">
                    {barcodePreviewSrc ? <img src={barcodePreviewSrc} alt={t('معاينة الباركود')} /> : <span>{t('معاينة الباركود')}</span>}
                  </div>
                </div>
                {barcodeVal.trim() && <div className="pf-bc-digits" dir="ltr">{barcodeVal}</div>}

                <ExtraBarcodes
                  value={extraBarcodes}
                  onChange={setExtraBarcodes}
                  primary={barcodeVal}
                  checkCode={(code) => checkBarcodeHolder(code, editing?.id)}
                />
              </div>

              {/* صورة المنتج — رفع مباشرة من الجهاز (الكاميرا تفتح مباشرة على الهاتف) */}
              <div className="pf-block pf-block-img">
                <div className="pf-blockhead pf-head-img"><PictureOutlined /><span>{t('صورة المنتج')}</span></div>
                <div
                  className={`pf-img-zone${imageVal ? ' has-img' : ''}`}
                  style={imageVal ? ({ ['--pf-img']: `url("${imageVal}")` } as React.CSSProperties) : undefined}
                >
                  {imageVal
                    ? <img className="pf-img-preview" src={String(imageVal)} alt={t('صورة المنتج')} />
                    : (
                      <span className="pf-img-ph">
                        <PictureOutlined />
                        <small>{t('لا توجد صورة — أضف صورة من جهازك')}</small>
                      </span>
                    )}
                </div>
                <div className="pf-img-actions">
                  <button type="button" className="pf-img-add" onClick={() => imgInputRef.current?.click()} title={t('اختر صورة من جهازك (تُضغط تلقائياً إلى حد 800px)')}>
                    <UploadOutlined /> {t('إضافة صورة')}
                  </button>
                  {imageVal && (
                    <button type="button" className="pf-img-remove" onClick={removeImage} title={t('إزالة الصورة')}>
                      <DeleteOutlined /> {t('إزالة')}
                    </button>
                  )}
                </div>
                <input
                  ref={imgInputRef}
                  type="file"
                  accept="image/*"
                  /* على الهاتف (وضع الويب): الكاميرا الخلفية تفتح مباشرة */
                  capture={isWebMode() ? 'environment' : undefined}
                  style={{ display: 'none' }}
                  onChange={onPickImageFile}
                />
              </div>
            </section>

            {/* 3) المخزون الابتدائي + الوحدات */}
            <section className="pf-col pf-col-stock">
              <div className="pf-block pf-block-stock">
                <div className="pf-blockhead pf-head-stock"><InboxOutlined /><span>{t('المخزون الابتدائي')}</span></div>

                <div className="pf-stockh">
                  <span>{t('المخازن')}</span>
                  <span className="g">{isPack ? t('الكمية (علبة)') : t('الكمية')}</span>
                  <span className="g">{isPack ? t('حد التنبيه (حبة)') : t('حد التنبيه')}</span>
                </div>

                <div className="pf-drow">
                  <span className="pf-drow-label">{t('المخزن الرئيسي')}</span>
                  <Form.Item name="quantity" rules={[{ required: true, message: t('مطلوب') }]} className="pf-cell pf-fid">
                    <InputNumber className="pf-in qty" min={0} step={isPiece ? 1 : 0.001} precision={isPiece ? 0 : 3} placeholder="0" />
                  </Form.Item>
                  <Form.Item name="min_quantity" rules={[{ required: true, message: t('مطلوب') }]} className="pf-cell pf-fid">
                    <InputNumber className="pf-in qty" min={0} step={isPiece ? 1 : 0.001} precision={isPiece ? 0 : 3} placeholder="0" />
                  </Form.Item>
                </div>

                <div className="pf-row pf-row-mid">
                  <span className="pf-row-lbl">{t('طريقة البيع')}</span>
                  <Form.Item name="selling_method" rules={[{ required: true, message: t('مطلوب') }]} className="pf-cell">
                    <Select
                      disabled={unitLocked}
                      options={SELLING_METHODS.map((m) => ({ value: m.value, label: t(m.label) }))}
                      onChange={(m: SellingMethod) => {
                        form.setFieldsValue({
                          selling_method: m,
                          product_type: productTypeFromMethod(m),
                          unit: methodUnit(m),
                        })
                      }}
                    />
                  </Form.Item>
                </div>
                <div className="pf-row pf-row-mid">
                  <span className="pf-row-lbl">{isPiece ? t('وحدة القياس') : t('الوحدة ({unit})', { unit: unitShort })}</span>
                  <Form.Item name="unit" rules={[{ required: true, message: t('مطلوب') }]} className="pf-cell">
                    <Select disabled={unitLocked} options={unitOptions} />
                  </Form.Item>
                </div>
                <div className="pf-unit-hint"><InfoCircleOutlined /> {methodHint}</div>
                {!isPiece && <div className="pf-unit-hint"><InfoCircleOutlined /> {unitHint}</div>}
                {unitLocked && (
                  <div className="pf-lock-hint">{t('لا يمكن تغيير طريقة البيع أو الوحدة لوجود مخزون مسجّل لهذا المنتج.')}</div>
                )}
              </div>

              {/* بطاقة التفاصيل الصغيرة — أسفل المخزون مباشرة */}
              <div className="pf-card-small">
                <div className="pf-blockhead pf-head-stock"><InboxOutlined /><span>{t('التفاصيل')}</span></div>
                <div className="pf-details-min">
                  {isPack && (
                    <>
                      <div className="pf-row">
                        <span className="pf-row-lbl">{t('عدد الحبات داخل العلبة')}</span>
                        <Form.Item name="pack_size" rules={[{ required: true, message: t('مطلوب') }]} className="pf-cell">
                          <InputNumber className="pf-in" min={1} max={10000} step={1} precision={0} placeholder="20" />
                        </Form.Item>
                      </div>
                      <div className="pf-row">
                        <span className="pf-row-lbl">{t('سعر بيع الحبة الواحدة')}</span>
                        {/* اختياري: اتركه فارغاً ليُحتسب تلقائياً = سعر العلبة ÷ عدد الحبات */}
                        <Form.Item name="piece_price" className="pf-cell">
                          <InputNumber className="pf-in" min={0} step={1} precision={2} placeholder={saleVal > 0 ? String(Math.round((saleVal / packSizeVal) * 100) / 100) : ''} />
                        </Form.Item>
                      </div>
                      <div className="pf-packhint">
                        {t('المخزون يُخزَّن بالحبة:')} <b dir="ltr">{Math.round((Number(qtyVal) || 0) * packSizeVal)}</b> {t('حبة ({packs} علبة × {size}).', { packs: Math.floor(Number(qtyVal) || 0), size: packSizeVal })}
                      </div>
                    </>
                  )}
                  <div className="pf-row">
                    <span className="pf-row-lbl">{t('انتهاء الصلاحية')}</span>
                    <Form.Item name="expiry_date" className="pf-cell" style={{ marginBottom: 0 }}>
                      <DatePicker
                        className="pf-date"
                        format="DD/MM/YYYY"
                        placeholder={t('اختر التاريخ')}
                        allowClear
                        inputReadOnly
                        style={{ width: '100%' }}
                      />
                    </Form.Item>
                  </div>
                  <div className="pf-row">
                    <span className="pf-row-lbl">{t('رقم الدفعة')}</span>
                    <Form.Item name="batch_number" className="pf-cell" style={{ marginBottom: 0 }}>
                      <Input className="pf-in" maxLength={50} placeholder={t('اختياري — يظهر على الملصق')} />
                    </Form.Item>
                  </div>
                  <div className="pf-selrow">
                    <div className="pf-selwrap">
                      <Form.Item name="category_id" rules={[{ required: true, message: t('اختر العائلة') }]} style={{ marginBottom: 0 }}>
                        <Select options={categories.map((c) => ({ value: c.id, label: c.name }))} placeholder={t('العائلة *')} showSearch optionFilterProp="label" />
                      </Form.Item>
                    </div>
                    <button type="button" className="pf-plus" onClick={() => openQuick('famille')} title={t('إضافة عائلة جديدة')}><PlusOutlined /></button>
                  </div>
                </div>
              </div>
            </section>
          </div>
        </Form>
      </Modal>

      {/* صفحة طباعة الملصق المستقلة — تُفتح فقط بالضغط على «طباعة ملصق الباركود» */}
      <LabelPrintModal
        open={printOpen}
        productId={printData.productId}
        productName={printData.productName}
        barcode={printData.barcode}
        barcodes={printData.barcodes}
        priceText={printData.priceText}
        price={printData.price}
        oldPrice={printData.oldPrice}
        expiryText={printData.expiryText}
        batchText={printData.batchText}
        imageSet={printData.imageSet}
        formatPref={printData.formatPref}
        productConfig={printData.productConfig}
        onProductConfigSaved={(next) => {
          setEditingLabelConfig(next)
          setPrintData((prev) => ({ ...prev, productConfig: next }))
        }}
        onClose={() => setPrintOpen(false)}
      />

      {/* نافذة الإضافة السريعة (+) الأخضر — عائلة / ماركة / فئة / تصنيف فرعي */}
      <Modal
        open={!!quickOpen}
        onCancel={() => setQuickOpen(false)}
        footer={null}
        width={360}
        centered
        className="pf-quickmodal"
        title={t('إضافة عائلة جديدة')}
      >
        <Input
          autoFocus
          placeholder={t('الاسم')}
          value={quickName}
          onChange={(e) => setQuickName(lettersOnly(e.target.value))}
          onPressEnter={() => void saveQuick()}
          maxLength={60}
        />
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 12 }}>
          <Button onClick={() => setQuickOpen(false)}>{t('إلغاء')}</Button>
          <Button type="primary" loading={quickSaving} onClick={() => void saveQuick()}>{t('إضافة')}</Button>
        </div>
      </Modal>
    </div>
  )
}
export default Products
