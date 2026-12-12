import React, { useEffect, useRef, useState } from 'react'
import { currencySymbol } from '../stores/settingsStore'
import { useNavigate } from 'react-router-dom'
import { Table, Button, Modal, Input, InputNumber, Select, DatePicker, Space, Typography, message, Alert, Tooltip, Form } from 'antd'
import {
  PlusOutlined, UserAddOutlined, ShoppingCartOutlined,
  FileTextOutlined, CalendarOutlined, SearchOutlined, InfoCircleOutlined,
  InboxOutlined, DollarOutlined, TagsOutlined, ShoppingOutlined,
  SaveOutlined, CloseOutlined, EditOutlined,
  DeleteOutlined, FileAddOutlined, CreditCardOutlined,
  PlusSquareOutlined, MoneyCollectOutlined,
  AppstoreOutlined, BarcodeOutlined, FundOutlined,
  PictureOutlined, UploadOutlined,
  ReloadOutlined, CheckOutlined, HistoryOutlined,
  DownOutlined, UpOutlined,
} from '@ant-design/icons'
import { api, isWebMode } from '../api/client'
import { Money } from '../components/common/Money'
import { formatDate } from '../utils/format'
import { playSuccessSound } from '../utils/sound'
import { getI18nLocale, t } from '../../common/i18n'
import { CameraScanCard } from '../components/common/CameraScanCard'
import { ExtraBarcodes, MAX_EXTRA_BARCODES } from '../components/common/ExtraBarcodes'
import { digitsOnly } from '../utils/inputFilter'
import { generateInternalBarcode } from '../../common/utils/barcode'
import { barcodeSvg } from '../utils/labelPrint'
import type { BarcodeFormatPref } from '../utils/labelPrint'
import dayjs from 'dayjs'
import type { Dayjs } from 'dayjs'
import { formatQty, formatStockByUnit, isWeightUnit, unitLabel } from '../../common/utils/units'
import { UNITS } from '../../common/constants/index'
import { calcProfit } from '../../common/utils/profit'
const { Title } = Typography

interface Prod { id: number; name: string; purchase_price: number; sale_price: number; quantity: number; unit: string; barcode?: string | null; pack_size?: number; piece_price?: number | null; brand?: string; image_path?: string }
interface Item {
  /** معرّف البند داخل الفاتورة (يسمح ببندين لنفس المنتج بسعرين مختلفين) */
  line_id: string
  product_id: number
  /** الكمية بالوحدة الصغرى (حبة/كغ/مل) — ما يُرسل للخادم */
  quantity: number
  /** سعر الشراء بالوحدة الصغرى — ما يُرسل للخادم */
  purchase_price: number
  /** سعر البيع بوحدة الإدخال (سعر العلبة عند unit_factor > 1) */
  sale_price: number
  /** الكمية كما أدخلها المستخدم (عدد العبوات أو الوحدات) — للعرض */
  entered_quantity?: number
  /** سعر الشراء كما أدخله المستخدم (سعر العلبة أو الوحدة) — للعرض والحفظ */
  entered_price?: number
  expiry_date?: string
  unit_factor?: number
  unit_name?: string
  piece_price?: number | null // سعر بيع الحبة الواحدة لمنتجات العلبة
}
interface Sup { id: number; name: string; phone?: string | null; debt?: number }

let purchaseLineSeq = 0
/** معرّف فريد لبند الفاتورة — حتى لا يتغيّر سعر بند سابق عند إضافة نفس المنتج بسعر جديد */
const newPurchaseLineId = (): string => `pl-${Date.now().toString(36)}-${(++purchaseLineSeq).toString(36)}`
const round3 = (n: number) => Math.round(Number(n) * 1000) / 1000
const round4 = (n: number) => Math.round(Number(n) * 10000) / 10000
const itemFactor = (it: Item) => Math.max(1, Math.round(Number(it.unit_factor) || 1))
/** الكمية كما أدخلها المستخدم */
const itemEnteredQty = (it: Item) =>
  it.entered_quantity != null ? Number(it.entered_quantity) : itemFactor(it) > 1 ? Number(it.quantity) / itemFactor(it) : Number(it.quantity)
/** سعر الشراء كما أدخله المستخدم (سعر العلبة عند factor > 1) */
const itemEnteredPrice = (it: Item) =>
  it.entered_price != null ? Number(it.entered_price) : itemFactor(it) > 1 ? Number(it.purchase_price) * itemFactor(it) : Number(it.purchase_price)
const itemLineTotal = (it: Item) => Math.round(itemEnteredQty(it) * itemEnteredPrice(it) * 100) / 100
const samePurchaseLine = (x: Item, line: Item): boolean =>
  x.product_id === line.product_id &&
  itemFactor(x) === itemFactor(line) &&
  Math.abs(itemEnteredPrice(x) - itemEnteredPrice(line)) < 1e-9 &&
  (x.expiry_date || '') === (line.expiry_date || '')
/** يدمج فقط البنود المتطابقة في المنتج والوحدة وسعر الشراء — وإلا يُضاف بند مستقل */
const appendPurchaseLine = (prev: Item[], line: Item): Item[] => {
  const idx = prev.findIndex((x) => samePurchaseLine(x, line))
  if (idx < 0) return [...prev, line]
  return prev.map((x, i) => (i === idx
    ? {
        ...x,
        quantity: round3(Number(x.quantity) + Number(line.quantity)),
        entered_quantity: round3(itemEnteredQty(x) + itemEnteredQty(line)),
        sale_price: line.sale_price,
        piece_price: line.piece_price ?? x.piece_price ?? null,
      }
    : x))
}

const UNIT_NAMES: Record<string, string> = { pcs: 'قطعة', pack: 'علبة', kg: 'كغ', mL: 'مل' }
/** أسماء الوحدات تُترجم عند العرض — القاموس يبقى بالنص العربي كمفتاح */
const unitName = (u?: string): string => {
  const known = UNIT_NAMES[u || 'pcs']
  return known ? t(known) : (u || t('قطعة'))
}

const asArr = (r: unknown): Record<string, unknown>[] => {
  if (Array.isArray(r)) return r as Record<string, unknown>[]
  const d = (r as { data?: unknown })?.data
  return Array.isArray(d) ? (d as Record<string, unknown>[]) : []
}

/** مفتاح مسودة الفاتورة (تخزين محلي) */
const DRAFT_KEY = 'purchase_draft_v1'

const SELLING_METHODS = [
  { value: 'piece', label: 'بالقطعة' },
  { value: 'weight', label: 'بالوزن (كغ)' },
  { value: 'volume', label: 'بالحجم (مل)' },
] as const

type SellingMethod = (typeof SELLING_METHODS)[number]['value']

/** فترات تصفية فواتير الشراء */
type PurchasePeriod = 'today' | 'yesterday' | 'month' | 'year' | 'day' | 'all'

const purchasePeriodRange = (period: PurchasePeriod, day?: Dayjs | null): { from?: string; to?: string } => {
  if (period === 'all') return {}
  const now = dayjs()
  if (period === 'day') {
    const d = day && day.isValid() ? day : now
    return { from: d.startOf('day').toISOString(), to: d.endOf('day').toISOString() }
  }
  if (period === 'yesterday') {
    const d = now.subtract(1, 'day')
    return { from: d.startOf('day').toISOString(), to: d.endOf('day').toISOString() }
  }
  const start = period === 'today' ? now.startOf('day') : period === 'month' ? now.startOf('month') : now.startOf('year')
  const end = period === 'today' ? now.endOf('day') : period === 'month' ? now.endOf('month') : now.endOf('year')
  return { from: start.toISOString(), to: end.toISOString() }
}

const methodUnit = (method: SellingMethod | string): string =>
  method === 'weight' ? 'kg' : method === 'volume' ? 'mL' : 'pcs'

export const Purchases: React.FC = () => {
  const navigate = useNavigate()
  const [list, setList] = useState<Record<string, unknown>[]>([])
  const [loading, setLoading] = useState(false)
  // تصفية فواتير الشراء: اليوم / أمس / الشهر / السنة / يوم محدد / كل الفترات + المورد + رقم الفاتورة
  const [period, setPeriod] = useState<PurchasePeriod>('all')
  const [filterDay, setFilterDay] = useState<Dayjs | null>(null)
  const [filterSupplierId, setFilterSupplierId] = useState<number | undefined>()
  const [filterInvoice, setFilterInvoice] = useState('')
  const [filterInvoiceInput, setFilterInvoiceInput] = useState('')
  // عدّاد الفواتير لكل فترة (يظهر داخل بطاقات التبويبات)
  const [periodCounts, setPeriodCounts] = useState<Record<PurchasePeriod, number>>({
    today: 0, yesterday: 0, month: 0, year: 0, day: 0, all: 0,
  })
  const [open, setOpen] = useState(false)
  // عرض الهاتف: تخطيط مضغوط وبطاقات بنود بدل جدول عريض
  const [isPhone, setIsPhone] = useState(() => {
    try {
      return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
        ? window.matchMedia('(max-width: 599px)').matches
        : false
    } catch {
      return false
    }
  })
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return
    const mq = window.matchMedia('(max-width: 599px)')
    const apply = () => setIsPhone(mq.matches)
    apply()
    mq.addEventListener?.('change', apply)
    return () => mq.removeEventListener?.('change', apply)
  }, [])
  const [suppliers, setSuppliers] = useState<Sup[]>([])
  const [products, setProducts] = useState<Prod[]>([])
  // كاش المنتجات: قائمة البحث تُستبدل مع كل بحث، لكن بنود الفاتورة تحتاج
  // اسم/باركود/وحدة المنتج الأصلي حتى بعد البحث عن منتج آخر.
  const [productCache, setProductCache] = useState<Record<number, Prod>>({})
  const [searching, setSearching] = useState(false)

  // حقول الفاتورة
  const [supplierId, setSupplierId] = useState<number | undefined>()
  const [items, setItems] = useState<Item[]>([])
  const [paid, setPaid] = useState<number>(0)
  const [payMode, setPayMode] = useState<'cash' | 'credit'>('credit')

  // سطر الإضافة
  const [prodSel, setProdSel] = useState<number | undefined>()
  const [qty, setQty] = useState<number>(1)
  const [price, setPrice] = useState<number>(0)
  // سعر البيع الجيد — يُثبَّت على بطاقة المنتج عند الحفظ (اختياري)
  const [salePrice, setSalePrice] = useState<number | null>(null)
  // سعر بيع الحبة الواحدة لمنتجات العلبة
  const [piecePrice, setPiecePrice] = useState<number | null>(null)
  const [expiry, setExpiry] = useState<dayjs.Dayjs | null>(null)
  const [barcode, setBarcode] = useState('')
  const qtyRef = useRef<HTMLInputElement>(null)
  // حقول إضافية في سطر الإدخال (صلاحية/عبوة/سعر حبة) — تُطوى على الهاتف حتى لا يزدحم
  const [showEntryMore, setShowEntryMore] = useState(false)
  // وضع العبوة: عدد العبوات × محتوى العبوة + سعر العبوة
  const [packMode, setPackMode] = useState(false)
  const [packs, setPacks] = useState<number | null>(null)
  const [packContent, setPackContent] = useState<number | null>(null)
  const [packPrice, setPackPrice] = useState<number | null>(null)

  // مورد سريع + حفظ
  const [supOpen, setSupOpen] = useState(false)
  const [supName, setSupName] = useState('')
  const [supPhone, setSupPhone] = useState('')
  const [saving, setSaving] = useState(false)

  // إضافة منتج جديد من داخل فاتورة الشراء
  const [newProdOpen, setNewProdOpen] = useState(false)
  const [newProdForm] = Form.useForm()
  const [newProdSaving, setNewProdSaving] = useState(false)
  const [categories, setCategories] = useState<Array<{ id: number; name: string }>>([])
  const [catOpen, setCatOpen] = useState(false)
  const [catName, setCatName] = useState('')
  const [catSaving, setCatSaving] = useState(false)
  const npPurchaseVal = Number(Form.useWatch('purchase_price', newProdForm) ?? 0) || 0
  const npSaleVal = Number(Form.useWatch('sale_price', newProdForm) ?? 0) || 0
  const npQtyVal = Number(Form.useWatch('quantity', newProdForm) ?? 0) || 0
  const npPackSizeVal = Math.max(1, Math.round(Number(Form.useWatch('pack_size', newProdForm) ?? 20) || 20))
  const npSellingMethod = String(Form.useWatch('selling_method', newProdForm) || 'piece') as SellingMethod
  const npUnitVal = String(Form.useWatch('unit', newProdForm) || 'pcs')
  const npIsPiece = !isWeightUnit(npUnitVal)
  const npIsPack = npUnitVal === 'pack'
  const npUnitShort = unitLabel(npUnitVal)
  const npUnitOptions = (() => {
    const allowed = npSellingMethod === 'weight' ? ['kg'] : npSellingMethod === 'volume' ? ['mL'] : ['pcs', 'pack']
    return UNITS.filter((u) => allowed.includes(u.value)).map((u) => ({ value: u.value, label: t(u.label) }))
  })()
  const npMethodHint =
    npSellingMethod === 'weight'
      ? t('حدّد سعر الكيلوغرام. في نقطة البيع تُدخل الكمية بالكيلوغرام مع الفواصل العشرية (مثال: 0.125 كغ = 125 غ).')
      : npSellingMethod === 'volume'
        ? t('حدّد سعر الملليلتر. في نقطة البيع تُدخل الكمية بالملليلتر مباشرة (مثال: 250 مل).')
        : t('تُباع القطعة بأعداد صحيحة بدون كسور.')
  const npUnitHint = npIsPiece
    ? ''
    : npUnitVal === 'kg'
      ? t('سعر البيع محدد لكل كغ — في نقطة البيع أدخل الكمية بالكيلوغرام مع الفواصل العشرية (مثال: 0.125).')
      : t('سعر البيع محدد لكل مل — يمكن إدخال كسور عشرية في الكمية.')
  const npProfit = calcProfit({ purchasePrice: npPurchaseVal, salePrice: npSaleVal, quantity: npQtyVal })
  const npProfitColor = npProfit.status === 'loss' ? '#c62828' : npProfit.status === 'zero' ? '#546e7a' : '#1b7a3d'

  // مسودة محفوظة (استعادة محتملة عند فتح النافذة)
  const [draftInfo, setDraftInfo] = useState<{ savedAt: string; count: number } | null>(null)
  // مرجع جدول البنود للتمرير إليه عند إضافة منتج
  const itemsTableRef = useRef<HTMLDivElement>(null)

  // ── صورة المنتج في بطاقة إضافة منتج جديد ──
  const imgInputRef = useRef<HTMLInputElement>(null)
  const [newProdImage, setNewProdImage] = useState<string>('')
  const downscaleAndSetNewProd = (srcDataUrl: string, mimeHint: string) => {
    const img = new Image()
    img.onload = () => {
      try {
        const MAX = 800
        const scale = Math.min(1, MAX / Math.max(img.width, img.height))
        const w = Math.max(1, Math.round(img.width * scale))
        const h = Math.max(1, Math.round(img.height * scale))
        const canvas = document.createElement('canvas')
        canvas.width = w
        canvas.height = h
        const ctx = canvas.getContext('2d')
        if (!ctx) throw new Error('canvas')
        ctx.drawImage(img, 0, 0, w, h)
        const outType = mimeHint === 'image/png' ? 'image/png' : 'image/jpeg'
        setNewProdImage(canvas.toDataURL(outType, 0.82))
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
  const onPickNewProdImageFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0]
    e.target.value = ''
    if (!f) return
    if (!f.type.startsWith('image/')) {
      message.error(t('ملف غير مدعوم — اختر صورة (jpg / png)'))
      return
    }
    const reader = new FileReader()
    reader.onload = () => downscaleAndSetNewProd(String(reader.result || ''), f.type)
    reader.onerror = () => message.error(t('تعذر قراءة الملف'))
    reader.readAsDataURL(f)
  }
  const removeNewProdImage = () => {
    setNewProdImage('')
    message.info(t('تمت إزالة الصورة'))
  }

  // ── باركود المنتج في بطاقة إضافة منتج جديد (نفس منطق قسم المنتجات) ──
  const [newProdBarcodeType, setNewProdBarcodeType] = useState<BarcodeFormatPref>('auto')
  const [newProdBarcodeCheck, setNewProdBarcodeCheck] = useState<{ status: 'idle' | 'checking' | 'free' | 'taken'; holder?: string }>({ status: 'idle' })
  const [newProdBarcodeInput, setNewProdBarcodeInput] = useState<string>('')
  // باركودات إضافية للمنتج الجديد (باركود المورد/المصنع...)
  const [newProdExtraBarcodes, setNewProdExtraBarcodes] = useState<string[]>([])
  const effectiveNewProdBarcode = (newProdBarcodeInput || '').trim()
  const newProdBarcodePreviewSrc = React.useMemo(() => {
    const v = effectiveNewProdBarcode
    if (!v) return ''
    try {
      return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(barcodeSvg(v, 60, newProdBarcodeType))}`
    } catch {
      return ''
    }
  }, [effectiveNewProdBarcode, newProdBarcodeType])

  const checkNewProdBarcodeHolder = async (code: string): Promise<string | null> => {
    try {
      const r = (await api.products.getByBarcode(code)) as { id?: number; name?: string }
      if (r && r.id) return String(r.name || t('منتج آخر'))
      return null
    } catch {
      return null
    }
  }

  useEffect(() => {
    const v = effectiveNewProdBarcode
    if (!v) {
      setNewProdBarcodeCheck({ status: 'idle' })
      return
    }
    setNewProdBarcodeCheck({ status: 'checking' })
    const barcodeTimer = setTimeout(async () => {
      const holder = await checkNewProdBarcodeHolder(v)
      setNewProdBarcodeCheck(holder ? { status: 'taken', holder } : { status: 'free' })
    }, 500)
    return () => clearTimeout(barcodeTimer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [effectiveNewProdBarcode])

  const handleGenerateNewProdBarcode = async () => {
    const generatePrimary = !effectiveNewProdBarcode
    if (!generatePrimary && newProdExtraBarcodes.length >= MAX_EXTRA_BARCODES) {
      message.warning(t('الحد الأقصى {max} باركودات إضافية', { max: MAX_EXTRA_BARCODES }))
      return
    }
    for (let i = 0; i < 20; i++) {
      const candidate = generateInternalBarcode()
      const holder = await checkNewProdBarcodeHolder(candidate)
      if (!holder) {
        if (generatePrimary) {
          newProdForm.setFieldsValue({ barcode: candidate })
          setNewProdBarcodeInput(candidate)
          setNewProdBarcodeCheck({ status: 'free' })
        } else {
          setNewProdExtraBarcodes((prev) => (prev.includes(candidate) ? prev : [...prev, candidate]))
        }
        message.success(t('تم توليد باركود فريد: {code}', { code: candidate }))
        return
      }
    }
    message.error(t('تعذر توليد باركود فريد — حاول مجدداً'))
  }

  const recheckNewProdBarcode = async () => {
    const v = effectiveNewProdBarcode
    if (!v) { setNewProdBarcodeCheck({ status: 'idle' }); return }
    setNewProdBarcodeCheck({ status: 'checking' })
    const holder = await checkNewProdBarcodeHolder(v)
    setNewProdBarcodeCheck(holder ? { status: 'taken', holder } : { status: 'free' })
  }

  const scanForNewProdBarcode = async (code: string): Promise<boolean> => {
    const trimmed = String(code || '').trim()
    if (!trimmed) return false
    if (!effectiveNewProdBarcode) {
      newProdForm.setFieldsValue({ barcode: trimmed })
      setNewProdBarcodeInput(trimmed)
      setNewProdBarcodeCheck({ status: 'checking' })
    } else {
      if (trimmed === effectiveNewProdBarcode) {
        message.info(t('هذا هو الباركود الأساسي'))
        return true
      }
      if (newProdExtraBarcodes.includes(trimmed)) {
        message.info(t('هذا الباركود مضاف مسبقاً'))
        return true
      }
      if (newProdExtraBarcodes.length >= MAX_EXTRA_BARCODES) {
        message.warning(t('الحد الأقصى {max} باركودات إضافية', { max: MAX_EXTRA_BARCODES }))
        return false
      }
      const holder = await checkNewProdBarcodeHolder(trimmed)
      if (holder) {
        message.error(t('هذا الباركود مستخدم بالفعل: {holder}', { holder }))
        return false
      }
      setNewProdExtraBarcodes((prev) => (prev.includes(trimmed) ? prev : [...prev, trimmed]))
    }
    message.success(t('تم مسح الباركود: {code}', { code: trimmed }))
    return true
  }

  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const loadSeq = useRef(0)
  const load = async () => {
    const seq = ++loadSeq.current
    setLoading(true)
    const range = purchasePeriodRange(period, filterDay)
    const baseQuery = {
      ...range,
      ...(filterSupplierId ? { supplier_id: filterSupplierId } : {}),
      ...(filterInvoice.trim() ? { search: filterInvoice.trim() } : {}),
    }
    try {
      // كل الصفحات لعدادات دقيقة (حد 100 للطلب الواحد)
      const all: Record<string, unknown>[] = []
      let pg = 1
      for (;;) {
        const r = await api.purchases.list({ limit: 100, page: pg, ...baseQuery }) as unknown
        const arr = asArr(r)
        all.push(...arr)
        if (arr.length < 100 || all.length >= 500) break
        pg += 1
      }
      if (seq === loadSeq.current) setList(all as never)
    } catch (e: unknown) {
      if (seq === loadSeq.current) message.error(e instanceof Error ? e.message : t('فشل'))
    } finally {
      if (seq === loadSeq.current) setLoading(false)
    }
  }

  /** عدّاد الفواتير لكل فترة — يظهر داخل بطاقات التبويبات (يحترم فلتر المورد/رقم الفاتورة) */
  const loadPeriodCounts = async () => {
    const periods: PurchasePeriod[] = ['today', 'yesterday', 'month', 'year', 'day', 'all']
    const filters = {
      ...(filterSupplierId ? { supplier_id: filterSupplierId } : {}),
      ...(filterInvoice.trim() ? { search: filterInvoice.trim() } : {}),
    }
    try {
      const entries = await Promise.all(periods.map(async (p) => {
        const r = await api.purchases.list({ limit: 1, page: 1, ...purchasePeriodRange(p, filterDay), ...filters }) as unknown
        const total = Number((r as { pagination?: { total?: unknown } })?.pagination?.total ?? 0)
        return [p, Number.isFinite(total) ? total : 0] as const
      }))
      setPeriodCounts(Object.fromEntries(entries) as Record<PurchasePeriod, number>)
    } catch { /* لا نعطّل الصفحة إن فشل عدّ الفترات */ }
  }

  const loadSuppliers = async () => { try { const r = await api.suppliers.list({ limit: 100 }) as unknown; setSuppliers(asArr(r) as unknown as Sup[]) } catch { } }
  const loadCategories = async () => { try { const r = await api.categories.list() as unknown; setCategories(asArr(r).map((c) => ({ id: Number(c.id), name: String(c.name) })) as Array<{ id: number; name: string }>) } catch { } }

  const mapProduct = (p: Record<string, unknown>): Prod => ({
    id: Number(p.id), name: String(p.name),
    purchase_price: Number(p.purchase_price ?? 0), sale_price: Number(p.sale_price ?? 0),
    quantity: Number(p.quantity ?? 0), unit: String(p.unit || 'pcs'), barcode: (p.barcode as string | null) ?? null,
    pack_size: Number(p.pack_size ?? 1) || 1, piece_price: p.piece_price != null ? Number(p.piece_price) : null,
    brand: String(p.brand || ''), image_path: String(p.image_path || ''),
  })

  /** يدمج منتجات في الكاش دون حذف ما سبق (البنود القديمة تبقى قابلة للعرض) */
  const rememberProducts = (list: Prod[]) => {
    if (!list.length) return
    setProductCache((prev) => {
      const next = { ...prev }
      for (const p of list) next[p.id] = p
      return next
    })
  }

  /** منتج من الكاش أولاً — حتى لا يتحول بند قديم إلى «#id» بعد بحث جديد */
  const productOf = (id: number): Prod | undefined => productCache[id] || products.find((p) => p.id === id)

  /** وصف كمية البند في قائمة الهاتف المضغوطة */
  const itemQtyLabel = (r: Item): string => {
    const pp = productOf(r.product_id)
    if (pp?.unit === 'pack') {
      return itemFactor(r) > 1
        ? `${formatQty(itemEnteredQty(r))} ${t(r.unit_name || 'علبة')}`
        : `${formatQty(Number(r.quantity))} ${t('حبة')}`
    }
    return formatStockByUnit(Number(r.quantity), pp?.unit, pp?.pack_size)
  }

  const fetchProducts = async (search?: string) => {
    setSearching(true)
    try {
      const r = await api.products.list({ search: search || undefined, limit: 20, includeImages: true } as unknown as undefined) as unknown
      const arr = asArr(r).map(mapProduct)
      setProducts(arr)
      rememberProducts(arr)
    } catch { } finally { setSearching(false) }
  }

  /** زر «تحديث»: يعيد جلب الفواتير والموردين والفئات والمنتجات المعروضة */
  const refreshAll = async () => {
    await Promise.all([load(), loadPeriodCounts(), loadSuppliers(), loadCategories(), fetchProducts()])
  }

  /** حذف فاتورة شراء — يعكس المخزون ودين المورد على الخادم */
  const [deletingId, setDeletingId] = useState<number | null>(null)
  const deletePurchase = (r: Record<string, unknown>) => {
    const id = Number(r.id)
    if (!id) return
    Modal.confirm({
      title: t('حذف فاتورة الشراء؟'),
      content: t('سيتم حذف الفاتورة {invoice} وعكس كمياتها من المخزون ودين المورد. لا يمكن الحذف إن بيعت الكمية.', { invoice: String(r.invoice_number ?? id) }),
      okText: t('حذف'), cancelText: t('إلغاء'), okButtonProps: { danger: true },
      onOk: async () => {
        setDeletingId(id)
        try {
          await api.purchases.delete(id)
          message.success(t('تم حذف فاتورة الشراء'))
          await Promise.all([load(), loadPeriodCounts(), loadSuppliers()])
        } catch (e: unknown) {
          message.error(e instanceof Error ? e.message : t('فشل الحذف'))
        } finally {
          setDeletingId(null)
        }
      },
    })
  }

  /** مسح كل عوامل تصفية الفواتير */
  const clearFilters = () => {
    setPeriod('all')
    setFilterDay(null)
    setFilterSupplierId(undefined)
    setFilterInvoiceInput('')
    setFilterInvoice('')
  }

  // إعادة تحميل الفواتير عند تغيير الفترة أو اليوم أو المورد أو رقم الفاتورة
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { void load() }, [period, filterDay, filterSupplierId, filterInvoice])
  // إعادة حساب عدّادات الفترات عند تغيير اليوم/المورد/رقم الفاتورة
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { void loadPeriodCounts() }, [filterDay, filterSupplierId, filterInvoice])
  useEffect(() => { loadSuppliers(); loadCategories(); fetchProducts() }, [])

  // تأخير بسيط لبحث رقم الفاتورة حتى لا نرسل طلباً مع كل حرف
  const invoiceTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => {
    if (invoiceTimer.current) clearTimeout(invoiceTimer.current)
    invoiceTimer.current = setTimeout(() => setFilterInvoice(filterInvoiceInput.trim()), 350)
    return () => { if (invoiceTimer.current) clearTimeout(invoiceTimer.current) }
  }, [filterInvoiceInput])

  const onSearchProduct = (v: string) => {
    if (searchTimer.current) clearTimeout(searchTimer.current)
    searchTimer.current = setTimeout(() => fetchProducts(v.trim() || undefined), 350)
  }

  const pickProduct = (id: number) => {
    setProdSel(id)
    const prod = productOf(id)
    const isPack = prod?.unit === 'pack'
    // عند اختيار منتج جديد: كل الحقول تظهر فارغة (لا تعبئة من بيانات المنتج)
    // منتج «علبة» يبدأ بوضع «علبة» لعرض حقول العبوة، لكنها تبقى فارغة للمستخدم
    setPackMode(isPack)
    setShowEntryMore(isPack)
    setPacks(null)
    setPackContent(null)
    setPackPrice(null)
    setPiecePrice(null)
    setQty(0)
    setPrice(0)
    setSalePrice(null)
    setExpiry(null)
    setTimeout(() => qtyRef.current?.focus(), 50)
  }

  const scanBarcode = async (code: string): Promise<boolean> => {
    if (!code) return false
    try {
      const p = await api.products.getByBarcode(code) as unknown as Record<string, unknown>
      if (!p || !p.id) {
        message.error(t('الباركود غير موجود'))
        return false
      }
      const prod = mapProduct(p)
      rememberProducts([prod])
      if (!products.some((x) => x.id === prod.id)) setProducts((prev) => [prod, ...prev])
      pickProduct(prod.id)
      message.success(prod.name)
      return true
    } catch {
      message.error(t('الباركود غير موجود'))
      return false
    }
    finally { setBarcode('') }
  }

  /** Enter في حقل البحث: إن طابق اسم منتج ظاهر نختاره، وإلا نعتبر النص باركوداً */
  const onSearchEnter = () => {
    const v = barcode.trim()
    if (!v) return
    const match = products.find((p) => String(p.name || '').includes(v))
    if (match) { pickProduct(match.id); return }
    void scanBarcode(v)
  }

  const total = Math.round(items.reduce((s, it) => s + itemLineTotal(it), 0) * 100) / 100
  const totalQty = items.reduce((s, it) => s + Number(it.quantity), 0)
  const remaining = Math.max(0, Math.round((total - paid) * 100) / 100)

  // وحدة المنتج المختار + القيم الفعلية (مباشرة أو محسوبة من العبوة)
  const selProd = prodSel != null ? productOf(prodSel) : undefined
  const isPackProd = selProd?.unit === 'pack'
  // لمنتج العلبة: محتوى العبوة بالحبة، وإلا الوحدة الأساسية العادية
  const baseUnitLabel = isPackProd ? t('حبة') : unitName(selProd?.unit)
  const qtyStep = isPackProd || selProd?.unit === 'pcs' ? 1 : 0.001
  // على الهاتف: حقول العبوة والصلاحية مطويّة حتى لا يزدحم سطر الإدخال
  const showEntryAdvanced = !isPhone || showEntryMore

  const addItem = (force = false) => {
    if (!prodSel) return message.warning(t('اختر المنتج'))
    const prod = prodSel != null ? productOf(prodSel) : undefined
    const packProduct = prod?.unit === 'pack'
    const inPackUnit = packProduct && packMode
    if (inPackUnit && (!(Number(packs) > 0) || !(Number(packContent) > 0))) return message.warning(t('عدد العبوات ومحتواها يجب أن يكونا أكبر من صفر'))
    if (inPackUnit && !(Number(packPrice) >= 0)) return message.warning(t('سعر العبوة لا يمكن أن يكون سالباً'))
    // القيم كما أدخلها المستخدم فعلياً (سعر/كمية العلبة أو الوحدة الصغرى)
    const enteredQty = round3(inPackUnit ? Number(packs) : Number(qty))
    const enteredPrice = round4(inPackUnit ? Number(packPrice) : Number(price))
    if (!(enteredQty > 0)) return message.warning(t('الكمية يجب أن تكون أكبر من صفر'))
    if (!(enteredPrice >= 0)) return message.warning(t('سعر الشراء لا يمكن أن يكون سالباً'))
    if (expiry && expiry.startOf('day').isBefore(dayjs().startOf('day'))) return message.error(t('تاريخ الصلاحية ماضٍ — تحقق من التاريخ'))
    // سعر البيع الجيد حسب وحدة البند:
    // - «علبة»: السعر المُدخل هو سعر العلبة (وإلا سعر بيع المنتج الحالي)
    // - «حبة»: السعر المُدخل هو سعر الحبة (وإلا سعر الحبة ثم سعر بيع المنتج)
    const fallbackSalePrice = packProduct && !inPackUnit
      ? (prod?.piece_price ?? prod?.sale_price ?? 0)
      : (prod?.sale_price ?? 0)
    const effSalePrice = salePrice != null && Number(salePrice) >= 0 ? Number(salePrice) : fallbackSalePrice
    // معامل التحويل للوحدة الصغرى (حبات العلبة) — 1 لبقية الوحدات
    const factor = inPackUnit ? Math.max(1, Math.round(Number(packContent) || 1)) : 1
    // الكمية والسعر بوحدة المخزون الصغرى (لحفظ الباتشات وFIFO) — نشتقّهما من القيم المُدخلة بدقة
    const baseQty = round3(enteredQty * factor)
    const basePrice = factor > 1 ? round4(enteredPrice / factor) : enteredPrice
    // سعر بيع الحبة الواحدة: يُحتسب فقط عند الإدخال بوحدة «علبة» (العلبة تُباع بالحبة أيضاً)
    // أما عند الإدخال بوحدة «حبة» فسعر البيع نفسه هو سعر الحبة.
    const effPiecePrice = packProduct && inPackUnit
      ? (piecePrice != null && Number(piecePrice) > 0 ? Number(piecePrice) : (prod?.piece_price ?? null))
      : null
    if (packProduct && inPackUnit && effPiecePrice != null) {
      if (!(effPiecePrice > 0)) {
        message.error(t('سعر بيع الحبة يجب أن يكون أكبر من صفر'))
        return
      }
      if (effPiecePrice > effSalePrice) {
        message.error(t('سعر بيع الحبة لا يمكن أن يكون أكبر من سعر بيع العلبة'))
        return
      }
    }
    // مقارنة الهامش: في وحدة العلبة نقارن سعر العبوة بسعر بيع العبوة
    const comparePrice = enteredPrice
    if (!force && effSalePrice > 0 && comparePrice > effSalePrice) {
      Modal.confirm({
        title: t('تنبيه: هامش سالب'),
        content: t('سعر الشراء ({buy}) أعلى من سعر البيع ({sell}) للمنتج "{name}" — ستخسر في كل وحدة مباعة. إضافة رغم ذلك؟', { buy: Math.round(comparePrice * 100) / 100, sell: effSalePrice, name: prod?.name }),
        okText: t('إضافة رغم ذلك'), cancelText: t('تراجع'), okType: 'danger',
        onOk: () => addItem(true),
      })
      return
    }
    const expStr = expiry ? expiry.format('YYYY-MM-DD') : undefined
    const line: Item = {
      line_id: newPurchaseLineId(),
      product_id: prodSel,
      quantity: baseQty,
      purchase_price: basePrice,
      sale_price: effSalePrice,
      entered_quantity: enteredQty,
      entered_price: enteredPrice,
      piece_price: effPiecePrice,
      expiry_date: expStr,
      unit_factor: factor,
      unit_name: factor > 1 ? 'علبة' : undefined,
    }
    const willMerge = items.some((x) => samePurchaseLine(x, line))
    setItems((prev) => appendPurchaseLine(prev, line))
    if (willMerge) message.info(t('تمت زيادة كمية المنتج الموجود'))
    else message.success(t('تمت إضافة المنتج إلى الفاتورة'))
    setProdSel(undefined); setQty(1); setPrice(0); setSalePrice(null); setPiecePrice(null); setExpiry(null)
    setPacks(1); setPackContent(1); setPackPrice(0)
    setBarcode('')
    // مرر إلى جدول البنود حتى يرى المستخدم المنتج الذي أضافه مباشرة
    setTimeout(() => itemsTableRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }), 80)
  }

  /** إعادة بند من الجدول إلى سطر الإدخال للتعديل */
  const editItem = (r: Item) => {
    const pp = productOf(r.product_id)
    if (!pp) return
    setProdSel(pp.id)
    const f = itemFactor(r)
    if (f > 1 && pp.unit === 'pack') {
      setPackMode(true)
      setPackContent(f)
      setPacks(Math.max(1, round3(itemEnteredQty(r))))
      setPackPrice(itemEnteredPrice(r))
    } else {
      setPackMode(false)
      setPacks(1); setPackContent(1); setPackPrice(0)
      setQty(Number(r.quantity))
      setPrice(Number(r.purchase_price))
    }
    setSalePrice(r.sale_price > 0 ? r.sale_price : null)
    setPiecePrice(pp.unit === 'pack' && f > 1 ? (r.piece_price ?? null) : null)
    setExpiry(r.expiry_date ? dayjs(r.expiry_date) : null)
    // نزيل البند المحدَّد فقط (قد يكون لنفس المنتج أكثر من بند بسعر مختلف)
    setItems(items.filter((x) => x.line_id !== r.line_id))
    setBarcode('')
    setTimeout(() => qtyRef.current?.focus(), 50)
  }

  const createSupplierFast = async () => {
    if (!supName.trim()) return message.warning(t('اسم المورد مطلوب'))
    try {
      const r = await api.suppliers.create({ name: supName.trim(), phone: supPhone.trim() || undefined }) as unknown as Record<string, unknown>
      const id = Number((r as { id?: number })?.id ?? (r as { data?: { id?: number } })?.data?.id)
      await loadSuppliers()
      if (id) setSupplierId(id)
      setSupOpen(false); setSupName(''); setSupPhone('')
      message.success(t('تمت إضافة المورد'))
    } catch (e: unknown) { message.error(e instanceof Error ? e.message : t('فشل')) }
  }

  const resetAll = () => {
    setSupplierId(undefined); setItems([]); setPaid(0)
    setPayMode('credit')
    setProdSel(undefined); setQty(1); setPrice(0); setSalePrice(null); setPiecePrice(null); setExpiry(null); setBarcode('')
    setPackMode(false); setPacks(1); setPackContent(1); setPackPrice(0)
    setShowEntryMore(false)
  }

  // عند فتح النافذة: فحص مسودة محفوظة
  useEffect(() => {
    if (!open) return
    try {
      const d = JSON.parse(localStorage.getItem(DRAFT_KEY) || 'null') as { items?: unknown; savedAt?: string } | null
      setDraftInfo(d && Array.isArray(d.items) && d.items.length > 0 ? { savedAt: String(d.savedAt || ''), count: d.items.length } : null)
    } catch { setDraftInfo(null) }
  }, [open])

  const saveDraft = () => {
    if (!supplierId && items.length === 0) return message.warning(t('لا يوجد ما يُحفظ — اختر موردًا أو أضف بنوداً أولاً'))
    try {
      localStorage.setItem(DRAFT_KEY, JSON.stringify({
        supplierId, items, paid,
        savedAt: new Date().toISOString(),
      }))
      message.success(t('تم حفظ الفاتورة كمسودة — يمكنك استعادتها لاحقاً'))
      setOpen(false)
    } catch { message.error(t('تعذر حفظ المسودة')) }
  }

  const restoreDraft = async () => {
    type DraftData = { supplierId?: number; items?: Item[]; paid?: number }
    let d: DraftData | null = null
    try { d = JSON.parse(localStorage.getItem(DRAFT_KEY) || 'null') as DraftData | null } catch { d = null }
    if (!d || typeof d !== 'object') return
    setSupplierId(d.supplierId ?? undefined)
    // توافق مع مسودات قديمة لا تحتوي معرّف البند
    const savedItems = (Array.isArray(d.items) ? d.items : []).map((it) => ({
      ...it,
      line_id: it.line_id || newPurchaseLineId(),
    }))
    setItems(savedItems)
    setPaid(Number(d.paid) || 0)
    // جلب تفاصيل منتجات البنود غير الظاهرة (على الأسماء والصور)
    const merged = [...products]
    for (const it of savedItems) {
      const pid = Number(it?.product_id)
      if (pid && !merged.some((p) => p.id === pid)) {
        try {
          const p = await api.products.get(pid) as unknown as Record<string, unknown>
          merged.push(mapProduct(p))
        } catch { /* تجاهل */ }
      }
    }
    setProducts(merged)
    rememberProducts(merged)
    setDraftInfo(null)
    message.success(t('تم استعادة المسودة'))
  }

  const discardDraft = () => {
    localStorage.removeItem(DRAFT_KEY)
    setDraftInfo(null)
    message.info(t('تم تجاهل المسودة'))
  }

  const closeNewProd = () => {
    setNewProdOpen(false)
    newProdForm.resetFields()
    setNewProdImage('')
    setNewProdBarcodeInput('')
    setNewProdExtraBarcodes([])
    setNewProdBarcodeCheck({ status: 'idle' })
    setNewProdBarcodeType('auto')
  }

  const createCategoryFast = async () => {
    const name = catName.trim()
    if (!name) return message.warning(t('اسم العائلة مطلوب'))
    setCatSaving(true)
    try {
      const created = await api.categories.create({ name }) as { id?: number }
      await loadCategories()
      if (created?.id) newProdForm.setFieldsValue({ category_id: Number(created.id) })
      message.success(t('تمت إضافة العائلة: {name} ✓', { name }))
      setCatOpen(false)
      setCatName('')
    } catch (e: unknown) { message.error(e instanceof Error ? e.message : t('فشل')) } finally { setCatSaving(false) }
  }

  const saveNewProduct = async () => {
    try {
      const values = await newProdForm.validateFields()
      setNewProdSaving(true)
      
      const sellingMethod = values.selling_method || 'piece'
      const unit = sellingMethod === 'weight' ? 'kg' : sellingMethod === 'volume' ? 'mL' : (values.unit || 'pcs')
      const productType = sellingMethod === 'weight' || sellingMethod === 'volume' ? 'weighted' : 'simple'
      
      const payload = {
        name: values.name.trim(),
        barcode: values.barcode?.trim() || undefined,
        extra_barcodes: newProdExtraBarcodes.filter((code) => code !== String(values.barcode || '').trim()),
        category_id: values.category_id,
        purchase_price: values.purchase_price || 0,
        sale_price: values.sale_price || 0,
        quantity: values.quantity || 0,
        min_quantity: values.min_quantity || 0,
        unit: unit,
        product_type: productType,
        pack_size: unit === 'pack' ? Math.max(1, Math.round(values.pack_size || 20)) : undefined,
        piece_price: unit === 'pack' ? values.piece_price : undefined,
        expiry_date: values.expiry_date ? values.expiry_date.format('YYYY-MM-DD') : undefined,
        image_path: newProdImage || undefined,
      }
      
      const created = await api.products.create(payload) as { id?: number }
      if (created?.id) {
        const productId = Number(created.id)
        const purchasePrice = round4(values.purchase_price || 0)
        const salePrice = values.sale_price || 0
        const quantity = values.quantity || 0
        const packSize = unit === 'pack' ? Math.max(1, Math.round(values.pack_size || 20)) : 1
        const factor = unit === 'pack' ? packSize : 1
        const piecePriceVal = unit === 'pack' ? (values.piece_price ?? null) : null
        // الكمية المدخلة بالعلبة تُحوَّل إلى حبات (الوحدة الصغرى) كما يفعل الخادم
        const baseQty = round3(Number(quantity) * factor)
        const basePrice = factor > 1 ? round4(purchasePrice / factor) : purchasePrice

        // إضافة المنتج الجديد إلى قائمة المنتجات
        const newProd: Prod = {
          id: productId,
          name: values.name.trim(),
          purchase_price: purchasePrice,
          sale_price: salePrice,
          quantity: baseQty,
          unit: unit,
          barcode: values.barcode?.trim() || null,
          pack_size: unit === 'pack' ? packSize : undefined,
          piece_price: piecePriceVal,
          image_path: newProdImage || undefined,
        }
        setProducts((prev) => [newProd, ...prev])
        rememberProducts([newProd])

        // إضافة المنتج مباشرة لبنود الفاتورة — بنفس سعر/كمية العلبة التي أدخلها المستخدم
        setItems((prev) => appendPurchaseLine(prev, {
          line_id: newPurchaseLineId(),
          product_id: productId,
          quantity: baseQty,
          purchase_price: basePrice,
          sale_price: salePrice,
          entered_quantity: round3(Number(quantity)),
          entered_price: purchasePrice,
          piece_price: piecePriceVal,
          expiry_date: payload.expiry_date,
          unit_factor: factor,
          unit_name: factor > 1 ? 'علبة' : undefined,
        }))

        message.success(t('تمت إضافة المنتج إلى بنود الفاتورة'))
      }
      newProdForm.resetFields()
      setNewProdImage('')
      setNewProdBarcodeInput('')
      setNewProdExtraBarcodes([])
      setNewProdBarcodeCheck({ status: 'idle' })
      setNewProdBarcodeType('auto')
      setNewProdOpen(false)
      fetchProducts()
      // التمرير إلى جدول البنود لرؤية المنتج المضاف
      setTimeout(() => itemsTableRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }), 150)
    } catch (e: unknown) {
      if (e instanceof Error && e.message.includes('Required')) {
        message.warning(t('أكمل الحقول المطلوبة'))
      } else {
        message.error(e instanceof Error ? e.message : t('فشل إضافة المنتج'))
      }
    } finally {
      setNewProdSaving(false)
    }
  }

  const doSave = async () => {
    setSaving(true)
    try {
      await api.purchases.create({
        supplier_id: supplierId,
        items: items.map((it) => {
          const f = itemFactor(it)
          return {
            product_id: it.product_id,
            // نرسل الكمية/السعر بوحدة الإدخال (علبة) كما أدخلها المستخدم — الخادم يحوّلها للوحدة الصغرى
            quantity: it.entered_quantity != null ? round3(itemEnteredQty(it)) : round3(Number(it.quantity) / f),
            purchase_price: it.entered_price != null ? round4(itemEnteredPrice(it)) : round4(Number(it.purchase_price) * f),
            unit_factor: f,
            unit_name: it.unit_name,
            expiry_date: it.expiry_date,
          }
        }),
        paid_amount: paid,
      })
      // تحديث أسعار المنتجات بعد الترحيل:
      // 1) سعر الشراء: الخادم يحدّثه افتراضياً
      // 2) سعر البيع: يُثبَّت حسب وحدة بند الفاتورة
      //    - منتج عادي: سعر البيع = سعر الوحدة
      //    - منتج علبة + بند «علبة»: سعر البيع = سعر العلبة، وسعر الحبة يُحفظ منفصلاً
      //    - منتج علبة + بند «حبة»: سعر البيع المُدخل هو سعر الحبة (لا يُمسّ سعر العلبة)
      const updatedProducts = new Set<number>()
      for (const it of items) {
        const p = productOf(it.product_id)
        if (!p) continue
        const payload: Record<string, unknown> = {}
        const np = Math.round(Number(it.sale_price) * 10000) / 10000
        const f = Math.max(1, Number(it.unit_factor) || 1)
        if (p.unit === 'pack') {
          if (f > 1) {
            if (np > 0 && Math.abs(np - Number(p.sale_price)) > 1e-9) payload.sale_price = np
            if (it.piece_price != null && it.piece_price >= 0) {
              const pp = Math.round(Number(it.piece_price) * 10000) / 10000
              if (Math.abs(pp - Number(p.piece_price || 0)) > 1e-9) payload.piece_price = pp
            }
          } else if (np > 0 && Math.abs(np - Number(p.piece_price || 0)) > 1e-9) {
            payload.piece_price = np
          }
        } else if (np > 0 && Math.abs(np - Number(p.sale_price)) > 1e-9) {
          payload.sale_price = np
        }
        if (Object.keys(payload).length > 0 && !updatedProducts.has(it.product_id)) {
          try { await api.products.update(it.product_id, payload) } catch { /* تجاهل */ }
          updatedProducts.add(it.product_id)
        }
      }
      localStorage.removeItem(DRAFT_KEY)
      setDraftInfo(null)
      // صوت نجاح ناعم يشير إلى اكتمال حفظ الفاتورة وترحيل الكميات إلى المخزون
      playSuccessSound()
      message.success(t('تم إنشاء فاتورة الشراء'))
      setOpen(false); resetAll(); load(); loadPeriodCounts(); loadSuppliers(); fetchProducts()
    } catch (e: unknown) { message.error(e instanceof Error ? e.message : t('فشل')) } finally { setSaving(false) }
  }

  /** فحوص الحفظ + كشف التكرار (نفس المورد + نفس الإجمالي + نفس اليوم) ثم الحفظ */
  const saveInvoice = async () => {
    if (!supplierId) return message.warning(t('اختر المورد'))
    if (items.length === 0) return message.warning(t('أضف منتجاً واحداً على الأقل'))
    if (paid > total) return message.error(t('المبلغ المدفوع أكبر من الإجمالي'))
    setSaving(true)
    let dups: string[] = []
    try {
      const d = dayjs().format('YYYY-MM-DD')
      const r = await api.purchases.list({ supplier_id: supplierId, from: d, to: d, limit: 50 } as unknown as undefined) as unknown
      dups = asArr(r)
        .filter((p) => Math.abs(Number(p.total_amount ?? 0) - total) < 0.005)
        .map((p) => String(p.invoice_number ?? p.id))
    } catch { dups = [] } finally { setSaving(false) }
    if (dups.length > 0) {
      Modal.confirm({
        title: t('فاتورة مشابهة اليوم'),
        content: t('يوجد فاتورة بنفس المورد ونفس الإجمالي اليوم: {invoices} — تأكد أنها ليست إدخالاً مكرراً.', { invoices: dups.join(t('، ')) }),
        okText: t('حفظ رغم ذلك'), okType: 'danger', cancelText: t('تراجع'),
        onOk: () => doSave(),
      })
      return
    }
    void doSave()
  }

  // اختصار: Ctrl+S يحفظ الفاتورة
  useEffect(() => {
    if (!open) return
    const h = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault()
        void saveInvoice()
      }
    }
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, items, supplierId, paid])

  const itemOptions = products.map((p) => ({
    value: p.id,
    label: p.name,
  }))

  /* بطاقة الدفعات — مشتركة بين سطح المكتب (تحت المورد) والهاتف (بعد البنود) */
  const paymentsCard = (
    <div className="pf-block purm-pay">
      <div className="pf-blockhead pf-head-buy"><CreditCardOutlined /><span>{t('الدفعات')}</span></div>
      <div className="pf-row">
        <span className="pf-row-lbl">{t('طريقة الدفع')}</span>
        <div className="pf-cell">
          <Select
            value={payMode}
            onChange={(v: 'cash' | 'credit') => { setPayMode(v); setPaid(v === 'cash' ? total : 0) }}
            options={[{ value: 'cash', label: t('نقدًا') }, { value: 'credit', label: t('آجل') }]}
            style={{ width: '100%' }}
          />
        </div>
      </div>
      <div className="pf-row">
        <span className="pf-row-lbl">{t('المدفوع (دج)')}</span>
        <div className="pf-cell">
          <InputNumber
            className="pf-in"
            value={paid}
            onChange={(v) => {
              const n = Math.min(Math.max(Number(v) || 0, 0), total)
              setPaid(n)
              setPayMode(n > 0 ? 'cash' : 'credit')
            }}
            min={0}
            max={total}
            placeholder="0.00"
            style={{ width: '100%' }}
          />
        </div>
      </div>
      <div className="pf-row">
        <span className="pf-row-lbl">{t('المتبقي (دج)')}</span>
        <div className="pf-cell purm-remain"><Money value={remaining} /></div>
      </div>
    </div>
  )

  return <div style={{ padding: 16 }} className="page pur-page">
    <div className="page-head" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
      <div>
        <Title level={4} style={{ margin: 0 }}>{t('المشتريات')}</Title>
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>{t('فواتير الشراء من الموردين')}</Typography.Text>
      </div>
      <Space>
        <Button icon={<ReloadOutlined />} loading={loading} onClick={() => void refreshAll()}>{t('تحديث')}</Button>
        <Button type="primary" icon={<PlusOutlined />} onClick={() => { resetAll(); setOpen(true) }} style={{ background: '#4169e1', borderColor: '#4169e1' }}>{t('فاتورة شراء جديدة')}</Button>
      </Space>
    </div>

    {/* ── تبويبات فترات التصفية — نفس ستايل تبويبات الموردين/المخزون ── */}
    <div className="stock-tabs pur-period-tabs">
      {([
        { key: 'today', title: t('اليوم'), sub: t('فواتير اليوم'), color: '#1976d2', bg: '#e8f1fd', icon: <CalendarOutlined /> },
        { key: 'yesterday', title: t('أمس'), sub: t('فواتير اليوم السابق'), color: '#6d28d9', bg: '#f1e8fd', icon: <HistoryOutlined /> },
        { key: 'month', title: t('هذا الشهر'), sub: t('فواتير الشهر الحالي'), color: '#2e9e5b', bg: '#e6f6ec', icon: <FundOutlined /> },
        { key: 'year', title: t('هذه السنة'), sub: t('فواتير السنة الحالية'), color: '#e8721d', bg: '#fdf1e7', icon: <CalendarOutlined /> },
        { key: 'day', title: t('يوم محدد'), sub: filterDay ? filterDay.format('YYYY-MM-DD') : t('اختر السنة/الشهر/اليوم'), color: '#0891b2', bg: '#e0f2fe', icon: <CalendarOutlined /> },
        { key: 'all', title: t('كل الفترات'), sub: t('بدون تصفية تاريخية'), color: '#475569', bg: '#eef2f7', icon: <AppstoreOutlined /> },
      ] as const).map((t) => (
        <button
          key={t.key}
          type="button"
          className={`stock-tab${period === t.key ? ' active' : ''}`}
          style={{ '--tc': t.color, '--tbg': t.bg } as React.CSSProperties}
          onClick={() => {
            const next = t.key as PurchasePeriod
            setPeriod(next)
            if (next === 'day' && !filterDay) setFilterDay(dayjs())
          }}
        >
          <span className="stock-tab-bg">{t.icon}</span>
          <span className="stock-tab-row">
            <span className="stock-tab-badge">{t.icon}</span>
            <span>
              <span className="stock-tab-num">
                {t.key === 'day' && !filterDay ? '—' : periodCounts[t.key].toLocaleString('en-US')}
              </span>
              <span className="stock-tab-lbl">{t.title}</span>
            </span>
          </span>
          <span className="stock-tab-sub">{t.sub}</span>
          {period === t.key && <span className="stock-tab-dot" />}
        </button>
      ))}
    </div>

    {/* ── شريط التصفية: التاريخ + المورد + رقم الفاتورة ── */}
    <div className="pur-filter-bar">
      {period === 'day' && (
        <Space size={6}>
          <span className="pur-filter-lbl"><CalendarOutlined /> {t('التاريخ')}</span>
          <DatePicker
            value={filterDay}
            onChange={(d) => { setFilterDay(d); setPeriod('day') }}
            format="YYYY-MM-DD"
            placeholder={t('السنة-الشهر-اليوم')}
            allowClear={false}
            style={{ width: 165 }}
          />
        </Space>
      )}
      <span className="pur-filter-lbl"><UserAddOutlined /> {t('المورد')}</span>
      <Select
        value={filterSupplierId}
        onChange={(v) => setFilterSupplierId(v)}
        placeholder={t('كل الموردين')}
        options={suppliers.map((s) => ({ value: s.id, label: s.name }))}
        allowClear
        showSearch
        optionFilterProp="label"
        style={{ width: 220 }}
      />
      <span className="pur-filter-lbl"><SearchOutlined /> {t('الفاتورة')}</span>
      <Input
        value={filterInvoiceInput}
        onChange={(e) => setFilterInvoiceInput(e.target.value)}
        placeholder={t('رقم الفاتورة')}
        allowClear
        style={{ width: 160 }}
      />
      {(period !== 'all' || filterSupplierId != null || filterInvoiceInput !== '') && (
        <Button size="small" onClick={clearFilters}>{t('مسح التصفية')}</Button>
      )}
      <span className="pur-filter-count">
        {loading ? t('جارٍ تحميل الفواتير…') : t('عدد الفواتير المعروضة: {n}', { n: list.length })}
        {period === 'day' && filterDay ? t(' — يوم {date}', { date: filterDay.format('YYYY-MM-DD') }) : ''}
      </span>
    </div>

    <Table key={`${period}-${filterDay?.format('YYYY-MM-DD') ?? 'none'}-${filterSupplierId ?? 'all'}-${filterInvoice}`} rowKey="id" loading={loading} dataSource={list} columns={[
      { title: t('الرقم'), dataIndex: 'invoice_number' },
      { title: t('المورد'), dataIndex: 'supplier_name', render: (v: string, r: Record<string, unknown>) => v || String(r.supplier_id ?? '-') },
      { title: t('الإجمالي'), render: (_: unknown, r: Record<string, unknown>) => <Money value={r.total_amount as number} /> },
      { title: t('المدفوع'), render: (_: unknown, r: Record<string, unknown>) => <Money value={r.paid_amount as number} /> },
      { title: t('المتبقي'), render: (_: unknown, r: Record<string, unknown>) => <Money value={Number(r.total_amount ?? 0) - Number(r.paid_amount ?? 0)} /> },
      { title: t('التاريخ'), dataIndex: 'created_at', render: (v: string) => formatDate(v) },
      {
        title: t('إجراءات'),
        width: 90,
        align: 'center',
        render: (_: unknown, r: Record<string, unknown>) => (
          <Tooltip title={t('حذف فاتورة الشراء')}>
            <Button
              size="small"
              danger
              icon={<DeleteOutlined />}
              loading={deletingId === Number(r.id)}
              onClick={() => deletePurchase(r)}
            />
          </Tooltip>
        ),
      },
    ] as never} />

    {/* ── نافذة فاتورة شراء جديدة — نفس الهوية البصرية لبطاقة إضافة منتج (WinForm كلاسيكي) ── */}
    <Modal
      open={open}
      onCancel={() => { setOpen(false); resetAll() }}
      className="pur-modal pf-modal"
      width="min(1180px, calc(100vw - 32px))"
      centered
      destroyOnHidden
      footer={null}
      closable={false}
      styles={{
        wrapper: { overflow: 'hidden' },
        content: { height: 'min(800px, calc(100vh - 32px))', maxHeight: 'calc(100vh - 32px)', display: 'flex', flexDirection: 'column', borderRadius: 8, overflow: 'hidden', padding: 0 },
        body: { flex: 1, minHeight: 0, padding: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden' },
      }}
    >
      <div className="purm">
        {/* شريط العنوان الرمادي (كالنوافذ) — نفس هوية بطاقة المنتج */}
        <div className="pf-titlebar">
          <ShoppingCartOutlined className="pf-titlebar-ico purm-ico" />
          <span className="pf-titlebar-text">{t('فاتورة شراء جديدة — بطاقة الفاتورة')}</span>
          <button type="button" className="pf-titlebar-close" onClick={() => { setOpen(false); resetAll() }} title={t('إغلاق')}><CloseOutlined /></button>
        </div>

        <div className="purm-body">
          {/* تنبيه مسودة محفوظة */}
          {draftInfo && (
            <Alert
              type="info"
              showIcon
              className="purm-draft"
              message={t('لديك مسودة فاتورة شراء محفوظة')}
              description={t('محفوظة بتاريخ {date} وتحتوي {n} بند.', { date: draftInfo.savedAt ? dayjs(draftInfo.savedAt).format('YYYY/MM/DD HH:mm') : '—', n: draftInfo.count })}
              action={(
                <Space>
                  <Button size="small" type="primary" onClick={() => void restoreDraft()} style={{ background: '#4169e1', borderColor: '#4169e1' }}>{t('استعادة')}</Button>
                  <Button size="small" onClick={discardDraft}>{t('تجاهل')}</Button>
                </Space>
              )}
            />
          )}

          {/* ── الصف: المورد والدفعات | إضافة منتج إلى الفاتورة ── */}
          <div className="purm-main">
            {/* 1) المورد */}
            <section className="pf-col">
              <div className="pf-block purm-data">
                <div className="pf-blockhead pf-head-stock"><UserAddOutlined /><span>{t('بيانات الفاتورة')}</span></div>
                <div className="purm-blocklbl">{t('المورد')}</div>
                <div className="purm-selrow">
                  <Select
                    value={supplierId}
                    onChange={setSupplierId}
                    placeholder={t('اختر موردًا')}
                    options={suppliers.map((s) => ({ value: s.id, label: s.name }))}
                    showSearch
                    optionFilterProp="label"
                    style={{ flex: 1, minWidth: 0 }}
                  />
                  <button type="button" className="pf-plus" onClick={() => setSupOpen(true)} title={t('إضافة مورد جديد')}><PlusOutlined /></button>
                </div>
                <div className="purm-autodate" title={t('التاريخ والوقت يُسجَّلان تلقائياً من ساعة الحاسوب')}>
                  <CalendarOutlined />
                  <span className="purm-autodate-txt">{t('التاريخ والوقت يُسجَّلان تلقائياً من ساعة الحاسوب')}</span>
                  <b dir="ltr">{dayjs().format('DD/MM/YYYY HH:mm')}</b>
                </div>
              </div>

              {/* الدفعات — سطح المكتب: أسفل المورد. الهاتف: بعد بنود الفاتورة */}
              {!isPhone && paymentsCard}
            </section>

            {/* 2) إضافة منتج إلى الفاتورة */}
            <section className="pf-col purm-col-add">
              <div className="pf-block purm-add-card">
                <div className="pf-blockhead pf-head-stock"><PlusSquareOutlined /><span>{t('إضافة منتج إلى الفاتورة')}</span></div>

                <div className="purm-searchrow">
                  <Input
                    dir={getI18nLocale() === 'ar' ? 'rtl' : 'ltr'}
                    allowClear
                    prefix={<SearchOutlined style={{ color: '#7c3aed' }} />}
                    value={barcode}
                    onChange={(e) => {
                      setBarcode(e.target.value)
                      if (e.target.value.trim()) onSearchProduct(e.target.value)
                    }}
                    onPressEnter={onSearchEnter}
                    placeholder={t('امسح الباركود أو ابحث بالاسم ثم Enter...')}
                  />
                  <CameraScanCard variant="button" onDetected={scanBarcode} label={t('مسح')} title={t('مسح باركود المنتج بالكاميرا (يضيفه إلى الفاتورة)')} />
                  <Tooltip title={t('افتتح بطاقة إضافة منتج جديد مباشرة من قسم المنتجات — تُحفظ فاتورتك الحالية كمسودة تلقائياً')}>
                    <span className="purm-infoico"><InfoCircleOutlined /></span>
                  </Tooltip>
                  <button
                    type="button"
                    className="purm-newprod"
                    onClick={() => setNewProdOpen(true)}
                    title={t('إضافة منتج جديد من داخل فاتورة الشراء')}
                  >
                    <PlusOutlined /> {t('إضافة منتج جديد')}
                  </button>
                </div>
                <div className="purm-addhint"><InfoCircleOutlined /> {t('لإضافة منتج جديد — افتح بطاقته مباشرة من الزر أعلى السطر (تُحفظ فاتورتك كمسودة تلقائياً)')}</div>

                {/* سطر إدخال البند */}
                <div className="purm-entry">
                  <div className="purm-fi purm-fi-prod">
                    <span className="purm-lbl"><ShoppingOutlined /> {t('المنتج')}</span>
                    <Select
                      value={prodSel}
                      onChange={(v) => pickProduct(v)}
                      placeholder={t('اختر المنتج من نتائج البحث...')}
                      options={itemOptions}
                      showSearch
                      filterOption={false}
                      onSearch={onSearchProduct}
                      loading={searching}
                      notFoundContent={searching ? <span style={{ fontSize: 12 }}>{t('جارٍ البحث...')}</span> : null}
                      style={{ width: '100%' }}
                    />
                  </div>
                  <div className="purm-fi">
                    <span className="purm-lbl"><InboxOutlined /> {packMode && isPackProd ? t('عدد العبوات') : t('الكمية')}</span>
                    {!packMode || !isPackProd ? (
                      <InputNumber
                        ref={qtyRef as never}
                        value={qty}
                        onChange={(v) => setQty(Number(v) || 0)}
                        min={0.001}
                        step={qtyStep}
                        precision={qtyStep === 1 ? 0 : 3}
                        placeholder="0"
                        onPressEnter={() => addItem()}
                        style={{ width: '100%' }}
                      />
                    ) : (
                      <InputNumber ref={qtyRef as never} value={packs ?? undefined} onChange={(v) => setPacks(v == null ? null : Number(v))} min={1} step={1} precision={0} placeholder="0" onPressEnter={() => addItem()} style={{ width: '100%' }} />
                    )}
                  </div>
                  <div className="purm-fi">
                    <span className="purm-lbl"><DollarOutlined /> {t('سعر الشراء (دج)')}{isPackProd ? (packMode ? ' / ' + t('عبوة') : ' / ' + t('حبة')) : ''}</span>
                    {!packMode || !isPackProd ? (
                      <InputNumber className="pf-in ttcf" value={price} onChange={(v) => setPrice(Number(v) || 0)} min={0} placeholder="0.00" onPressEnter={() => addItem()} style={{ width: '100%' }} />
                    ) : (
                      <InputNumber className="pf-in ttcf" value={packPrice ?? undefined} onChange={(v) => setPackPrice(v == null ? null : Number(v))} min={0} placeholder="0.00" onPressEnter={() => addItem()} style={{ width: '100%' }} />
                    )}
                  </div>
                  <div className="purm-fi">
                    <span className="purm-lbl"><TagsOutlined /> {t('سعر البيع (دج)')}{isPackProd ? (packMode ? ' / ' + t('عبوة') : ' / ' + t('حبة')) : ''}</span>
                    <InputNumber
                      className="pf-in yelf"
                      value={salePrice ?? undefined}
                      onChange={(v) => setSalePrice(v == null ? null : Number(v))}
                      min={0}
                      placeholder={t('سعر البيع الجيد')}
                      onPressEnter={() => addItem()}
                      style={{ width: '100%' }}
                    />
                  </div>
                  {showEntryAdvanced && packMode && isPackProd && (
                    <div className="purm-fi">
                      <span className="purm-lbl"><InboxOutlined /> {t('محتوى العبوة ({unit})', { unit: baseUnitLabel })}</span>
                      <InputNumber value={packContent ?? undefined} onChange={(v) => setPackContent(v == null ? null : Number(v))} min={0.001} step={qtyStep} precision={qtyStep === 1 ? 0 : 3} onPressEnter={() => addItem()} style={{ width: '100%' }} />
                    </div>
                  )}
                  <div className="purm-fi">
                    <span className="purm-lbl"><TagsOutlined /> {t('الوحدة')}</span>
                    {isPackProd ? (
                      <Select
                        value={packMode ? 'pack' : 'base'}
                        onChange={(v: string) => {
                          if (v === 'pack') {
                            setPackMode(true)
                            setShowEntryMore(true)
                            setPacks(1)
                            setPackContent(Number(selProd?.pack_size) || 1)
                            setPackPrice(selProd?.purchase_price || 0)
                            setPiecePrice(selProd?.piece_price ?? null)
                          } else {
                            setPackMode(false)
                            setPacks(1)
                            setPackContent(1)
                            setPackPrice(0)
                            setPrice(selProd?.purchase_price || 0)
                            // وحدة «حبة»: سعر البيع هو سعر الحبة — لا حقل منفصل
                            setPiecePrice(null)
                          }
                        }}
                        options={[
                          { value: 'base', label: baseUnitLabel },
                          { value: 'pack', label: t('علبة (عبوة)') },
                        ]}
                        style={{ width: '100%' }}
                      />
                    ) : (
                      <Select value={unitName(selProd?.unit)} disabled options={[{ value: unitName(selProd?.unit), label: unitName(selProd?.unit) }]} style={{ width: '100%' }} />
                    )}
                  </div>
                  {showEntryAdvanced && packMode && isPackProd && (
                    <div className="purm-fi">
                      <span className="purm-lbl"><TagsOutlined /> {t('سعر بيع الحبة (دج)')}</span>
                      <InputNumber
                        className="pf-in"
                        value={piecePrice ?? undefined}
                        onChange={(v) => setPiecePrice(v == null ? null : Number(v))}
                        min={0}
                        placeholder={t('سعر الحبة — اختياري')}
                        onPressEnter={() => addItem()}
                        style={{ width: '100%' }}
                      />
                    </div>
                  )}
                  {showEntryAdvanced && (
                    <div className="purm-fi">
                      <span className="purm-lbl"><CalendarOutlined /> {t('تاريخ الصلاحية (اختياري)')}</span>
                      <DatePicker
                        className="purm-date"
                        value={expiry}
                        onChange={setExpiry}
                        placeholder={t('اختر التاريخ')}
                        format="DD/MM/YYYY"
                        disabledDate={(d) => d.isBefore(dayjs(), 'day')}
                        style={{ width: '100%' }}
                      />
                    </div>
                  )}
                  {isPhone && (
                    <button
                      type="button"
                      className="purm-more"
                      onClick={() => setShowEntryMore((v) => !v)}
                      title={t('خيارات إضافية: الصلاحية والعبوة وسعر الحبة')}
                    >
                      {showEntryMore ? <UpOutlined /> : <DownOutlined />}
                      {showEntryMore ? t('إخفاء الخيارات') : t('خيارات إضافية')}
                    </button>
                  )}
                  <button type="button" className="purm-addbtn" onClick={() => addItem()} title={t('إضافة البند إلى الفاتورة (Enter)')}>
                    <PlusOutlined /> {t('إضافة للفاتورة')}
                  </button>
                </div>
              </div>
            </section>
          </div>

          {/* 3) بنود الفاتورة — المنتجات التي اشتراها المستخدم (بطاقة مرنة: تُمرَّر داخلها بالعجلة) */}
          <div className="pf-block purm-items" ref={itemsTableRef}>
            <div className="pf-blockhead pf-head-items"><ShoppingCartOutlined /><span>{t('بنود الفاتورة')} {items.length > 0 ? `(${items.length})` : ''}</span></div>
            <div className="purm-tablewrap">
              {items.length === 0 ? (
                <div className="purm-empty"><InboxOutlined /> {t('لم تضف أي منتج بعد — استخدم «إضافة منتج إلى الفاتورة» بالأعلى')}</div>
              ) : isPhone ? (
                <div className="purm-lines">
                  {items.map((r) => {
                    const pp = productOf(r.product_id)
                    return (
                      <div className="purm-line" key={r.line_id}>
                        <span className="purm-thumb">
                          {pp?.image_path ? <img src={pp.image_path} alt="" /> : <span>📦</span>}
                        </span>
                        <div className="purm-line-main">
                          <b className="purm-line-name">{pp?.name || `#${r.product_id}`}</b>
                          {pp?.brand ? <span className="purm-line-brand">{pp.brand}</span> : null}
                          <span className="purm-line-meta">
                            {itemQtyLabel(r)} × <Money value={itemEnteredPrice(r)} />
                            {' · '}{t('الإجمالي')}: <b><Money value={itemLineTotal(r)} /></b>
                          </span>
                          <span className="purm-line-meta">
                            {t('سعر البيع')}: <Money value={r.sale_price} />
                            {itemFactor(r) > 1 && r.piece_price != null ? <>{' · '}{t('سعر الحبة')}: <Money value={r.piece_price} /></> : null}
                          </span>
                          {r.expiry_date ? (
                            <span className="purm-line-exp"><CalendarOutlined /> <span dir="ltr">{dayjs(r.expiry_date).format('YYYY-MM-DD')}</span></span>
                          ) : null}
                        </div>
                        <div className="purm-line-actions">
                          <button type="button" className="purm-lbtn purm-lbtn-edit" onClick={() => editItem(r)} title={t('تعديل البند')} aria-label={t('تعديل البند')}><EditOutlined /></button>
                          <button type="button" className="purm-lbtn purm-lbtn-del" onClick={() => setItems(items.filter((x) => x.line_id !== r.line_id))} title={t('حذف البند')} aria-label={t('حذف البند')}><DeleteOutlined /></button>
                        </div>
                      </div>
                    )
                  })}
                </div>
              ) : (
                <Table
                  size="small"
                  className="purm-table"
                  dataSource={items}
                  rowKey={(r: Item) => r.line_id}
                  pagination={false}
                  scroll={{ x: 'max-content' }}
                  columns={[
                    {
                      title: t('المنتج'),
                      render: (_: unknown, r: Item) => {
                        const pp = productOf(r.product_id)
                        return (
                          <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                            <span className="purm-thumb">
                              {pp?.image_path ? <img src={pp.image_path} alt="" /> : <span>📦</span>}
                            </span>
                            <span>
                              <b>{pp?.name || `#${r.product_id}`}</b>
                              {pp?.brand ? <span style={{ display: 'block', fontSize: 11, color: '#8e8e93' }}>{pp.brand}</span> : null}
                            </span>
                          </span>
                        )
                      },
                    },
                    { title: t('الباركود'), render: (_: unknown, r: Item) => <span dir="ltr" style={{ fontFamily: 'monospace', fontSize: 12 }}>{productOf(r.product_id)?.barcode || '—'}</span> },
                    {
                      title: t('الكمية'),
                      render: (_: unknown, r: Item) => {
                        const pp = productOf(r.product_id)
                        // منتجات العلبة: نعرض الكمية بوحدة البند نفسها (علبة أو حبة) كي تطابق السعر المعروض
                        if (pp?.unit === 'pack') {
                          return itemFactor(r) > 1
                            ? <b style={{ fontSize: 13 }}>{formatQty(itemEnteredQty(r))} {t(r.unit_name || 'علبة')}</b>
                            : <b style={{ fontSize: 13 }}>{formatQty(Number(r.quantity))} {t('حبة')}</b>
                        }
                        return <b style={{ fontSize: 13 }}>{formatStockByUnit(Number(r.quantity), pp?.unit, pp?.pack_size)}</b>
                      },
                    },
                    {
                      title: t('الوحدة'),
                      render: (_: unknown, r: Item) => {
                        const pp = productOf(r.product_id)
                        return itemFactor(r) > 1 ? t(r.unit_name || 'علبة') : (pp?.unit === 'pack' ? t('حبة') : unitName(pp?.unit))
                      },
                    },
                    {
                      title: t('سعر الشراء (دج)'),
                      // نعرض السعر كما أدخله المستخدم (سعر العلبة عند الشراء بالعلبة) بدل سعر الحبة المحسوب
                      render: (_: unknown, r: Item) => <Money value={itemEnteredPrice(r)} />,
                    },
                    {
                      title: t('سعر البيع (دج)'),
                      render: (_: unknown, r: Item) => (
                        <InputNumber
                          size="small"
                          value={r.sale_price}
                          min={0}
                          controls={false}
                          onPressEnter={(e) => (e.currentTarget as HTMLInputElement).blur()}
                          onBlur={(e) => {
                            const v = Number(e.target.value)
                            if (!(v >= 0) || v === Number(r.sale_price)) return
                            setItems((prev) => prev.map((x) => (x.line_id === r.line_id ? { ...x, sale_price: v } : x)))
                          }}
                          style={{ width: 110 }}
                        />
                      ),
                    },
                    {
                      title: t('سعر الحبة (دج)'),
                      render: (_: unknown, r: Item) => {
                        const pp = productOf(r.product_id)
                        // يظهر فقط للبنود المُدخلة بوحدة «علبة» — أما «حبة» فسعر البيع هو سعر الحبة
                        if (pp?.unit !== 'pack' || itemFactor(r) <= 1) return <span style={{ color: '#b0bec5' }}>—</span>
                        return (
                          <InputNumber
                            size="small"
                            value={r.piece_price ?? undefined}
                            min={0}
                            controls={false}
                            placeholder={t('تلقائي')}
                            onPressEnter={(e) => (e.currentTarget as HTMLInputElement).blur()}
                            onBlur={(e) => {
                              const v = e.target.value === '' ? null : Number(e.target.value)
                              if (v != null) {
                                if (!(v > 0)) {
                                  message.error(t('سعر بيع الحبة يجب أن يكون أكبر من صفر'))
                                  return
                                }
                                if (v > Number(r.sale_price)) {
                                  message.error(t('سعر بيع الحبة لا يمكن أن يكون أكبر من سعر بيع العلبة'))
                                  return
                                }
                              }
                              setItems((prev) => prev.map((x) => (x.line_id === r.line_id ? { ...x, piece_price: v } : x)))
                            }}
                            style={{ width: 110 }}
                          />
                        )
                      },
                    },
                    {
                      title: t('الصلاحية'),
                      dataIndex: 'expiry_date',
                      render: (v: string) => v
                        ? <span><CalendarOutlined style={{ color: '#1e66d0' }} /> <span dir="ltr">{dayjs(v).format('YYYY-MM-DD')}</span></span>
                        : <span style={{ color: '#b0bec5' }}>{t('— (اختياري)')}</span>,
                    },
                    { title: t('الإجمالي'), render: (_: unknown, r: Item) => <Money value={itemLineTotal(r)} /> },
                    {
                      title: t('إجراءات'),
                      width: 96,
                      render: (_: unknown, r: Item) => (
                        <Space size={4}>
                          <Tooltip title={t('تعديل البند')}>
                            <Button size="small" icon={<EditOutlined />} onClick={() => editItem(r)} style={{ background: '#4169e1', borderColor: '#4169e1', color: '#fff' }} />
                          </Tooltip>
                          <Tooltip title={t('حذف البند')}>
                            <Button size="small" danger icon={<DeleteOutlined />} onClick={() => setItems(items.filter((x) => x.line_id !== r.line_id))} />
                          </Tooltip>
                        </Space>
                      ),
                    },
                  ] as never}
                />
              )}
            </div>
          </div>

          {/* الهاتف: الدفعات بعد بنود الفاتورة (ترتيب طبيعي: بنود ثم دفع) */}
          {isPhone && paymentsCard}

          {/* 4) بطاقة سفلية: ملخص الفاتورة */}
          <div className="pf-block purm-summarycard">
            <div className="pf-blockhead pf-head-buy"><FileTextOutlined /><span>{t('ملخص الفاتورة')}</span></div>
            <div className="pf-stats purm-stats">
              <div className="pf-stat"><span className="lbl">{t('عدد الأصناف')}</span><b>{items.length}</b></div>
              <div className="pf-stat"><span className="lbl">{t('إجمالي القطع')}</span><b>{totalQty}</b></div>
              <div className="pf-stat"><span className="lbl">{t('إجمالي الفاتورة')}</span><b><Money value={total} /></b></div>
            </div>
          </div>
        </div>

        {/* أزرار أسفل النافذة — نفس هوية شريط أزرار بطاقة المنتج */}
        <div className="purm-foot">
          {/* ملخص مختصر على الهاتف — يبقى ظاهراً فوق أزرار الحفظ */}
          <div className="purm-footsum">
            <span>{t('عدد الأصناف')}: <b>{items.length}</b></span>
            <span>{t('إجمالي القطع')}: <b>{totalQty}</b></span>
            <span className="purm-footsum-total">{t('إجمالي الفاتورة')}: <b><Money value={total} /></b></span>
          </div>
          <Tooltip title={items.length === 0 ? t('أضف منتجاً واحداً على الأقل للحفظ') : !supplierId ? t('اختر المورد أولاً للحفظ') : t('حفظ الفاتورة وترحيل الكميات إلى المخزون (Ctrl+S)')}>
            <Button className="purm-save" icon={<SaveOutlined />} loading={saving} disabled={saving} onClick={() => void saveInvoice()}>
              <span className="purm-save-txt">{t('حفظ الفاتورة وترحيل الكميات إلى المخزون')}</span>
            </Button>
          </Tooltip>
          <button type="button" className="purm-draftbtn" onClick={saveDraft} title={t('حفظ الفاتورة الحالية كمسودة محلية')}>
            <FileAddOutlined /> {t('حفظ كمسودة')}
          </button>
          <span style={{ flex: 1 }} />
          <button type="button" className="purm-cancelbtn" onClick={() => { setOpen(false); resetAll() }} title={t('إلغاء')}>
            <CloseOutlined /> {t('إلغاء')}
          </button>
        </div>
      </div>
    </Modal>

    <Modal title={t('مورد جديد')} open={supOpen} onCancel={() => setSupOpen(false)} onOk={createSupplierFast} okText={t('إضافة')} cancelText={t('إلغاء')} okButtonProps={{ style: { background: '#4169e1', borderColor: '#4169e1' } }}>
      <Space direction="vertical" style={{ width: '100%' }}>
        <Input value={supName} onChange={(e) => setSupName(e.target.value)} placeholder={t('اسم المورد *')} />
        <Input value={supPhone} onChange={(e) => setSupPhone(e.target.value)} placeholder={t('الهاتف (اختياري)')} />
      </Space>
    </Modal>

    <Modal
      open={catOpen}
      onCancel={() => setCatOpen(false)}
      footer={null}
      width={360}
      centered
      className="pf-quickmodal"
      title={t('إضافة عائلة جديدة')}
    >
      <Input
        autoFocus
        placeholder={t('الاسم')}
        value={catName}
        onChange={(e) => setCatName(e.target.value)}
        onPressEnter={() => void createCategoryFast()}
        maxLength={60}
      />
      <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 12 }}>
        <Button onClick={() => setCatOpen(false)}>{t('إلغاء')}</Button>
        <Button type="primary" loading={catSaving} onClick={() => void createCategoryFast()} style={{ background: '#4169e1', borderColor: '#4169e1' }}>{t('إضافة')}</Button>
      </div>
    </Modal>

    {/* نافذة إضافة منتج جديد من داخل فاتورة الشراء — نفس الهوية البصرية من قسم المنتجات */}
    <Modal
      open={newProdOpen}
      onCancel={closeNewProd}
      footer={null}
      width="min(1180px, calc(100vw - 32px))"
      centered
      destroyOnHidden
      closable={false}
      className="pur-modal pf-modal"
      styles={{
        wrapper: { overflow: 'hidden' },
        content: { height: 'min(820px, calc(100vh - 32px))', maxHeight: 'calc(100vh - 32px)', display: 'flex', flexDirection: 'column', borderRadius: 8, overflow: 'hidden', padding: 0 },
        body: { flex: 1, minHeight: 0, padding: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden' },
      }}
    >
      <div className="purm">
        {/* شريط العنوان الرمادي */}
        <div className="pf-titlebar">
          <AppstoreOutlined className="pf-titlebar-ico" />
          <span className="pf-titlebar-text">{t('إضافة منتج جديد — بطاقة المنتج')}</span>
          <button type="button" className="pf-titlebar-close" onClick={closeNewProd} title={t('إغلاق')}><CloseOutlined /></button>
        </div>

        <Form
          form={newProdForm}
          layout="vertical"
          initialValues={{
            selling_method: 'piece',
            unit: 'pcs',
            purchase_price: 0,
            sale_price: 0,
            quantity: 0,
            min_quantity: 0,
            pack_size: 20,
          }}
          className="pf-form"
          style={{ flex: 1, minHeight: 0, overflow: 'auto' }}
        >
          {/* الاسم الأخضر الكبير + شريط الأزرار الملوّن */}
          <div className="pf-topzone">
            <Form.Item name="name" rules={[{ required: true, message: t('اسم المنتج مطلوب') }, { min: 2, message: t('قصير جداً') }]} className="pf-name-item">
              <Input className="pf-name-input" placeholder={t('اسم المنتج')} autoComplete="off" />
            </Form.Item>
            {!isPhone && (
              <div className="pf-actions">
                <Button className="pf-act pf-act-save" icon={<SaveOutlined />} onClick={() => void saveNewProduct()} loading={newProdSaving} title={t('إضافة المنتج إلى بنود الفاتورة')}>
                  <span className="pf-act-save-txt"><b>{t('إضافة للفاتورة')}</b></span>
                </Button>
                <Button className="pf-act pf-act-close" icon={<CloseOutlined />} onClick={closeNewProd} title={t('إغلاق')} />
              </div>
            )}
          </div>

          {/* الأعمدة الرئيسية: الأسعار | الباركود | المخزون */}
          <div className="pf-main">
            {/* 1) الأسعار */}
            <section className="pf-col pf-col-prices">
              <div className="pf-block pf-block-buy">
                <div className="pf-blockhead pf-head-buy"><FundOutlined /><span>{t('سعر الشراء')}{npIsPack ? ` (${t('علبة')})` : ''}</span></div>
                <div className="pf-row">
                  <span className="pf-row-lbl">{t('سعر الشراء')}{npIsPack ? ` (${t('علبة')})` : ''}</span>
                  <Form.Item name="purchase_price" rules={[{ required: true, message: t('مطلوب') }]} className="pf-cell">
                    <InputNumber className="pf-in ttcf" min={0} placeholder="0.00" style={{ width: '100%' }} />
                  </Form.Item>
                </div>
              </div>

              <div className="pf-block pf-block-sell">
                <div className="pf-blockhead pf-head-sell"><TagsOutlined /><span>{t('سعر البيع')}{npIsPack ? ` (${t('علبة')})` : ''}</span></div>
                <div className="pf-row pf-row-sell">
                  <span className="pf-row-lbl">{npIsPack ? t('سعر البيع (علبة)') : t('تفصيل')}</span>
                  <Form.Item name="sale_price" rules={[{ required: true, message: t('مطلوب') }]} className="pf-cell">
                    <InputNumber className="pf-in yelf" min={0.01} placeholder="0" style={{ width: '100%' }} />
                  </Form.Item>
                  <span className="pf-pct">(%)</span>
                  <span className="pf-sellres">{npSaleVal.toFixed(2)}</span>
                </div>
                <div className="pf-stats">
                  <div className="pf-stat"><span className="lbl">{t('ربح الوحدة')}</span><b dir="ltr" style={{ color: npProfitColor }}>{npProfit.unitProfit.toLocaleString('en-US')} {currencySymbol()}</b></div>
                  <div className="pf-stat"><span className="lbl">{t('نسبة الربح')}</span><b dir="ltr" style={{ color: npProfitColor }}>{npProfit.marginPct === null ? '—' : `${npProfit.marginPct}%`}</b></div>
                  <div className="pf-stat" title={t('قيمة المخزون المتوقعة')}><span className="lbl">{t('قيمة المخزون')}</span><b dir="ltr">{(npPurchaseVal * npQtyVal).toLocaleString('en-US')} {currencySymbol()}</b></div>
                </div>
                {npProfit.status === 'loss' && (
                  <div className="pf-loss">{t('سعر البيع أقل من الشراء — خسارة {amount} دج للوحدة', { amount: Math.abs(npProfit.unitProfit).toLocaleString('en-US') })}</div>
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
                    value={newProdBarcodeType}
                    onChange={setNewProdBarcodeType}
                    options={[
                      { value: 'auto', label: t('تلقائي') },
                      { value: 'EAN13', label: 'EAN-13' },
                      { value: 'CODE128', label: 'Code128' },
                    ]}
                  />
                </div>

                <div className="pf-barcode-inputrow">
                  <Form.Item name="barcode" className="pf-cell" style={{ marginBottom: 0 }}>
                    <Input
                      dir="ltr"
                      className="pf-in mono"
                      placeholder="123456789"
                      onChange={(e) => setNewProdBarcodeInput(e.target.value)}
                    />
                  </Form.Item>
                </div>
                <div className="pf-barcode-actions">
                  <button type="button" className="pf-sq pf-sq-orange" onClick={() => void handleGenerateNewProdBarcode()} title={t('توليد باركود تلقائي')}><ReloadOutlined /></button>
                  <CameraScanCard variant="button" onDetected={scanForNewProdBarcode} label={t('مسح')} title={t('مسح الباركود بالكاميرا')} />
                  <button type="button" className="pf-sq pf-sq-blue" onClick={() => void recheckNewProdBarcode()} title={t('تحقق من عدم الاستخدام')}><CheckOutlined /></button>
                </div>

                {(!isPhone || effectiveNewProdBarcode || newProdBarcodeCheck.status !== 'idle') && (
                  <div
                    className="pf-barcode-status"
                    style={{ color: newProdBarcodeCheck.status === 'taken' ? '#c62828' : newProdBarcodeCheck.status === 'free' ? '#1b7a3d' : '#8a91a0' }}
                  >
                    {newProdBarcodeCheck.status === 'checking' && t('جارٍ التحقق من الباركود...')}
                    {newProdBarcodeCheck.status === 'free' && effectiveNewProdBarcode && t('✓ الباركود متاح')}
                    {newProdBarcodeCheck.status === 'taken' && t('هذا الباركود مستخدم بالفعل: {holder}', { holder: newProdBarcodeCheck.holder })}
                    {newProdBarcodeCheck.status === 'idle' && t('أدخل الباركود يدوياً أو ولّده تلقائياً')}
                  </div>
                )}

                {(!isPhone || effectiveNewProdBarcode) && (
                  <div className="pf-barcode-row">
                    <div className="pf-barcode-preview">
                      {newProdBarcodePreviewSrc ? <img src={newProdBarcodePreviewSrc} alt={t('معاينة الباركود')} /> : <span>{t('معاينة الباركود')}</span>}
                    </div>
                  </div>
                )}
                {effectiveNewProdBarcode && <div className="pf-bc-digits" dir="ltr">{effectiveNewProdBarcode}</div>}

                <ExtraBarcodes
                  value={newProdExtraBarcodes}
                  onChange={setNewProdExtraBarcodes}
                  primary={effectiveNewProdBarcode}
                  checkCode={(code) => checkNewProdBarcodeHolder(code)}
                />
              </div>

              {/* صورة المنتج — رفع مباشرة من الجهاز (الكاميرا تفتح مباشرة على الهاتف) */}
              <div className="pf-block pf-block-img">
                <div className="pf-blockhead pf-head-img"><PictureOutlined /><span>{t('صورة المنتج')}</span></div>
                <div
                  className={`pf-img-zone${newProdImage ? ' has-img' : ''}`}
                  style={newProdImage ? ({ ['--pf-img']: `url("${newProdImage}")` } as React.CSSProperties) : undefined}
                >
                  {newProdImage
                    ? <img className="pf-img-preview" src={newProdImage} alt={t('صورة المنتج')} />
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
                  {newProdImage && (
                    <button type="button" className="pf-img-remove" onClick={removeNewProdImage} title={t('إزالة الصورة')}>
                      <DeleteOutlined /> {t('إزالة')}
                    </button>
                  )}
                </div>
                <input
                  ref={imgInputRef}
                  type="file"
                  accept="image/*"
                  capture={isWebMode() ? 'environment' : undefined}
                  style={{ display: 'none' }}
                  onChange={onPickNewProdImageFile}
                />
              </div>
            </section>

            {/* 3) المخزون + الوحدات (كبطاقة المخزون في قسم المنتجات) */}
            <section className="pf-col pf-col-stock">
              <div className="pf-block pf-block-stock">
                <div className="pf-blockhead pf-head-stock"><InboxOutlined /><span>{t('كمية الشراء')}</span></div>

                <div className="pf-row pf-row-mid">
                  <span className="pf-row-lbl">{t('كمية الشراء')}</span>
                  <Form.Item name="quantity" rules={[{ required: true, message: t('مطلوب') }]} className="pf-cell pf-fid">
                    <InputNumber className="pf-in qty" min={0} step={npIsPiece ? 1 : 0.001} precision={npIsPiece ? 0 : 3} placeholder="0" style={{ width: '100%' }} />
                  </Form.Item>
                </div>

                <div className="pf-row pf-row-mid">
                  <span className="pf-row-lbl">{t('حد التنبيه')}</span>
                  <Form.Item name="min_quantity" rules={[{ required: true, message: t('مطلوب') }]} className="pf-cell pf-fid">
                    <InputNumber className="pf-in qty" min={0} step={npIsPiece ? 1 : 0.001} precision={npIsPiece ? 0 : 3} placeholder="0" style={{ width: '100%' }} />
                  </Form.Item>
                </div>

                <div className="pf-row pf-row-mid">
                  <span className="pf-row-lbl">{t('طريقة البيع')}</span>
                  <Form.Item name="selling_method" rules={[{ required: true, message: t('مطلوب') }]} className="pf-cell">
                    <Select
                      options={SELLING_METHODS.map((m) => ({ value: m.value, label: t(m.label) }))}
                      onChange={(m: SellingMethod) => newProdForm.setFieldsValue({ unit: methodUnit(m) })}
                    />
                  </Form.Item>
                </div>
                <div className="pf-row pf-row-mid">
                  <span className="pf-row-lbl">{npIsPiece ? t('وحدة القياس') : t('الوحدة ({unit})', { unit: npUnitShort })}</span>
                  <Form.Item name="unit" rules={[{ required: true, message: t('مطلوب') }]} className="pf-cell">
                    <Select options={npUnitOptions} />
                  </Form.Item>
                </div>
                <div className="pf-unit-hint"><InfoCircleOutlined /> {npMethodHint}</div>
                {!npIsPiece && !isPhone && <div className="pf-unit-hint"><InfoCircleOutlined /> {npUnitHint}</div>}
              </div>

              {/* بطاقة التفاصيل الصغيرة — أسفل المخزون مباشرة (العلبة، الصلاحية، العائلة) */}
              <div className="pf-card-small">
                <div className="pf-blockhead pf-head-stock"><InboxOutlined /><span>{t('التفاصيل')}</span></div>
                <div className="pf-details-min">
                  {npIsPack && (
                    <>
                      <div className="pf-row">
                        <span className="pf-row-lbl">{t('عدد الحبات داخل العلبة')}</span>
                        <Form.Item name="pack_size" rules={[{ required: true, message: t('مطلوب') }]} className="pf-cell">
                          <InputNumber className="pf-in" min={1} max={10000} step={1} precision={0} placeholder="20" />
                        </Form.Item>
                      </div>
                      <div className="pf-row">
                        <span className="pf-row-lbl">{t('سعر بيع الحبة الواحدة')}</span>
                        <Form.Item name="piece_price" className="pf-cell">
                          <InputNumber className="pf-in" min={0} step={1} precision={2} placeholder={npSaleVal > 0 ? String(Math.round((npSaleVal / npPackSizeVal) * 100) / 100) : t('تلقائي')} />
                        </Form.Item>
                      </div>
                      <div className="pf-packhint">
                        {t('المخزون يُخزَّن بالحبة:')} <b dir="ltr">{Math.round((npQtyVal || 0) * npPackSizeVal)}</b> {t('حبة')}
                        ({Math.floor(npQtyVal || 0)} {t('علبة')} × {npPackSizeVal}).
                      </div>
                    </>
                  )}
                  <div className="pf-row">
                    <span className="pf-row-lbl">{t('انتهاء الصلاحية')}</span>
                    <Form.Item name="expiry_date" className="pf-cell" style={{ marginBottom: 0 }}>
                      <DatePicker
                        className="pf-date"
                        format="DD/MM/YYYY"
                        placeholder={t('اختر التاريخ (اختياري)')}
                        allowClear
                        inputReadOnly
                        style={{ width: '100%' }}
                      />
                    </Form.Item>
                  </div>
                  <div className="pf-selrow">
                    <div className="pf-selwrap">
                      <Form.Item name="category_id" style={{ marginBottom: 0 }}>
                        <Select placeholder={t('العائلة')} options={categories.map((c) => ({ value: c.id, label: c.name }))} allowClear showSearch optionFilterProp="label" />
                      </Form.Item>
                    </div>
                    <button type="button" className="pf-plus" onClick={() => setCatOpen(true)} title={t('إضافة عائلة جديدة')}><PlusOutlined /></button>
                  </div>
                </div>
              </div>
            </section>
          </div>
        </Form>

        {/* شريط إجراءات ثابت أسفل بطاقة المنتج على الهاتف */}
        {isPhone && (
          <div className="purm-prodfoot">
            <Button className="purm-save" icon={<SaveOutlined />} loading={newProdSaving} onClick={() => void saveNewProduct()}>
              <span className="purm-save-txt">{t('إضافة للفاتورة')}</span>
            </Button>
            <button type="button" className="purm-cancelbtn" onClick={closeNewProd} title={t('إغلاق')}>
              <CloseOutlined /> {t('إغلاق')}
            </button>
          </div>
        )}
      </div>
    </Modal>
  </div>
}
export default Purchases
