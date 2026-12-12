import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Input, InputNumber, Modal, Select, Form, Button, message } from 'antd'
import { lettersOnly, digitsOnly } from '../utils/inputFilter'
import type { InputRef } from 'antd'
import {
  SearchOutlined,
  CloseOutlined,
  PlusOutlined,
  UserOutlined,
  UndoOutlined,
  PercentageOutlined,
  DollarOutlined,
  PauseCircleOutlined,
  PrinterOutlined,
  FullscreenOutlined,
  SettingOutlined,
} from '@ant-design/icons'
import '../styles/pos-classic.css'
import { useNavigate, useLocation } from 'react-router-dom'
import { api, isWebMode } from '../api/client'
import { useCart } from '../hooks/useCart'
import { CameraScanCard } from '../components/common/CameraScanCard'
import { ScaleDialog } from '../components/pos/ScaleDialog'
import type { ScaleProduct } from '../components/pos/ScaleDialog'
import { resolveProductByBarcode } from '../utils/barcodeScan'
import { useConnectionStore } from '../stores/connectionStore'
import { useCartStore, type CartItem } from '../stores/cartStore'
import { DEFAULT_CUSTOMER_ID } from '../../common/constants/index'
import { calcDiscount } from '../../common/utils/discount'
import { calcSplit } from '../../common/utils/splitPay'
import { isMassUnit, isVolumeUnit, isWeightUnit, isPackProduct, formatPackStock, formatStockByUnit, unitLabel } from '../../common/utils/units'
import { makeLineKey } from '../stores/cartStore'
import { isStandalonePos, openSettingsWindow } from '../utils/posWindow'
import { ZoomControl } from '../components/common/ZoomControl'
import { useSettingsStore, readSetting, getSetting } from '../stores/settingsStore'
import { playSuccessSound } from '../utils/sound'
import { getI18nLocale, localeTag, t } from '../../common/i18n'

interface ProductRow {
  id: number
  name: string
  image_path?: string
  sale_price: number
  quantity: number
  min_quantity?: number
  barcode?: string
  extra_barcodes?: string[]
  internal_code?: string
  purchase_price?: number
  location?: string
  storage_location?: string
  expiry_date?: string
  unit?: string
  pack_size?: number
  piece_price?: number | null
  category_id?: number
  product_type?: string
}

interface HeldSaleRow {
  id: number
  total_amount: number
  created_at?: string
  discount_type?: 'percent' | 'amount' | null
  discount_value?: number | null
  items?: Array<{
    product_id: number
    quantity: number
    unit_price: number
    entered_quantity?: number | null
    entered_unit_price?: number | null
    unit_factor?: number | null
    unit_name?: string | null
    product_name?: string
    discount_type?: 'percent' | 'amount' | null
    discount_value?: number | null
  }>
}

type PayMethod = 'cash' | 'debt'

/** فاتورة قائمة تُفتح للتعديل من صفحة المرتجعات */
interface EditSaleRow {
  id: number
  invoice_number: string
  customer_id: number
  discount_type?: 'percent' | 'amount' | null
  discount_value?: number | string | null
  extra_label?: string | null
  extra_amount?: number | string | null
  paid_amount: number | string
  notes?: string | null
  items: Array<{
    id: number
    product_id: number
    quantity: number | string
    unit_price: number | string
    purchase_price?: number | string | null
    profit?: number | string | null
    entered_quantity?: number | string | null
    entered_unit_price?: number | string | null
    unit_factor?: number | string | null
    unit_name?: string | null
    discount_type?: 'percent' | 'amount' | null
    discount_value?: number | string | null
    product_name?: string
    barcode?: string
  }>
}

function useDebouncedValue<T>(value: T, delay = 300): T {
  const [debounced, setDebounced] = useState(value)
  useEffect(() => {
    const t = setTimeout(() => setDebounced(value), delay)
    return () => clearTimeout(t)
  }, [value, delay])
  return debounced
}

const fmt = (n: number): string =>
  new Intl.NumberFormat(localeTag(getI18nLocale()), { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(n) || 0)

const fmtQty = (n: number): string =>
  new Intl.NumberFormat(localeTag(getI18nLocale()), { maximumFractionDigits: 3 }).format(Number(n) || 0)

export const POS: React.FC = () => {
  const webMode = isWebMode()
  const cart = useCart()
  const updateQty = useCartStore((s) => s.updateQty)
  const updatePrice = useCartStore((s) => s.updatePrice)
  const updateDiscount = useCartStore((s) => s.updateDiscount)
  const { isConnected } = useConnectionStore()
  const navigate = useNavigate()
  const location = useLocation()
  const searchRef = useRef<InputRef>(null)

  /* تعديل فاتورة قائمة: تُفتح من صفحة المرتجعات عبر /pos?editSale=<id> */
  const editSaleId = useMemo(() => {
    const raw = new URLSearchParams(location.search).get('editSale')
    const n = Number(raw)
    return Number.isFinite(n) && n > 0 ? n : null
  }, [location.search])
  const [editingSale, setEditingSale] = useState<EditSaleRow | null>(null)
  const [editLoading, setEditLoading] = useState(false)
  const editLoadedRef = useRef<number | null>(null)

  const [search, setSearch] = useState('')
  const debouncedSearch = useDebouncedValue(search, 300)
  const [products, setProducts] = useState<ProductRow[]>([])
  // فهرس خفيف لكل المنتجات — البحث والاقتراحات تصبح فورية بدون أي طلب للخادم
  const [productIndex, setProductIndex] = useState<ProductRow[]>([])
  const indexRef = useRef<ProductRow[]>([])
  const lastIndexRefreshRef = useRef(0)
  const [indexReady, setIndexReady] = useState(false)
  const [suggActive, setSuggActive] = useState(-1)
  // صور المنتجات: الفهرس لا يحمل الصور (قد تكون Base64 كبيرة) — نجلب صورة المنتج عند إضافته فقط
  const productsRef = useRef<ProductRow[]>([])
  const imageRequestedRef = useRef<Set<number>>(new Set())
  const [customers, setCustomers] = useState<Array<{ id: number; name: string; debt?: number }>>([])
  /* إضافة زبون جديد من شاشة المبيعات (نفس نموذج قسم الزبائن) — للبيع بالدين دون مغادرة الشاشة */
  const [custOpen, setCustOpen] = useState(false)
  const [custSaving, setCustSaving] = useState(false)
  const [custForm] = Form.useForm()
  const [held, setHeld] = useState<HeldSaleRow[]>([])
  const defaultPayMethod = useSettingsStore((s) =>
    readSetting<string>(s.settings, 'sales_default_payment', 'cash') === 'credit' ? 'debt' : 'cash'
  ) as PayMethod
  const [payMethod, setPayMethod] = useState<PayMethod>(() => {
    const saved = getSetting('sales_default_payment', 'cash')
    return saved === 'credit' ? 'debt' : 'cash'
  })
  useEffect(() => {
    setPayMethod(defaultPayMethod)
  }, [defaultPayMethod])
  const [paidAmount, setPaidAmount] = useState<number>(0)
  // هل عدّل الكاشير مبلغ «المستلم» يدوياً؟ عندها لا نعيد ضبطه تلقائياً إلى إجمالي الفاتورة
  const paidTouchedRef = useRef(false)
  const [invoiceDiscountType, setInvoiceDiscountType] = useState<'percent' | 'amount' | undefined>(undefined)
  const [invoiceDiscountVal, setInvoiceDiscountVal] = useState<number | undefined>(undefined)
  const [discountTab, setDiscountTab] = useState<'invoice' | 'product'>('invoice')
  const [invoiceNo, setInvoiceNo] = useState<string>('')
  const [selectedKey, setSelectedKey] = useState<string | null>(null)
  const [showDiscount, setShowDiscount] = useState(false)
  const [showCustomer, setShowCustomer] = useState(false)
  // هل فُتح اختيار الزبون من زر «دين» (تحويل كامل للدين) أم لتحديد زبون الدفع الجزئي؟
  const [customerModalForDebt, setCustomerModalForDebt] = useState(false)
  const [scaleOpen, setScaleOpen] = useState(false)
  const [scaleInitial, setScaleInitial] = useState<ProductRow | null>(null)
  const [scaleProducts, setScaleProducts] = useState<ProductRow[]>([])
  const [scaleLoading, setScaleLoading] = useState(false)
  const [perfumeOpen, setPerfumeOpen] = useState(false)
  const [perfumeInitial, setPerfumeInitial] = useState<ProductRow | null>(null)
  const [perfumeProducts, setPerfumeProducts] = useState<ProductRow[]>([])
  const [perfumeBottles, setPerfumeBottles] = useState<ProductRow[]>([])
  const [perfumeLoading, setPerfumeLoading] = useState(false)
  // منتج «علبة/حبة»: نافذة اختيار وحدة البيع + الكمية المطلوبة من كل وحدة
  const [packPick, setPackPick] = useState<ProductRow | null>(null)
  const [packQty, setPackQty] = useState(1)
  const [pieceQty, setPieceQty] = useState(1)
  // سطر الفاتورة الذي فُتحت نافذة الوحدة من أجله (F1) — نستبدل وحدته بدل تكرار السطر
  const [packFromLine, setPackFromLine] = useState<string | null>(null)
  // بطاقة الدخان (F1): قائمة منتجات قسم السجائر ثم نافذة اختيار الوحدة
  const [smokeOpen, setSmokeOpen] = useState(false)
  const [smokeQuery, setSmokeQuery] = useState('')
  const [smokeProducts, setSmokeProducts] = useState<ProductRow[]>([])
  const [smokeLoading, setSmokeLoading] = useState(false)
  // معرفات أقسام «السجائر» — بطاقة اختيار وحدة البيع (علبة/حبة) تُفتح لمنتجاتها فقط
  const [smokeCatIds, setSmokeCatIds] = useState<Set<number>>(new Set())
  // تقسيم الدفع: جزء نقدي + الباقي دين على الزبون
  const [splitPay, setSplitPay] = useState(false)

  // ── مراجع للتركيز التلقائي على حقول الإدخال بعد فتح النوافذ ──
  const pieceQtyInputRef = useRef<any>(null)
  const invoiceDiscountInputRef = useRef<any>(null)
  const paidInputRef = useRef<any>(null)
  const customerSelectRef = useRef<any>(null)
  // مراجع حقول الكمية في جدول الفاتورة — للنقر على سطر ثم كتابة الكمية مباشرة
  const qtyRefs = useRef<Map<string, any>>(new Map())
  // حالة الإتمام (منع النقر المزدوج) + نافذة الفواتير المعلقة + المساعدة
  const [paying, setPaying] = useState(false)
  const payingRef = useRef(false)
  const [heldOpen, setHeldOpen] = useState(false)
  const [helpOpen, setHelpOpen] = useState(false)
  // الطباعة التلقائية بعد إتمام البيع — تُضبط من إعدادات المبيعات
  const autoPrint = useSettingsStore((s) => readSetting<boolean>(s.settings, 'sales_auto_print', false))
  // F1: التركيز التلقائي على حقل عدد الحبات بعد فتح نافذة packPick
  useEffect(() => {
    if (packPick) {
      const timer = setTimeout(() => {
        const input = document.querySelector('.psc-packpick .psc-unitcard-num input') as HTMLInputElement
        if (input) {
          input.focus()
          input.select()
        }
      }, 150)
      return () => clearTimeout(timer)
    }
  }, [packPick])

  // F3: التركيز التلقائي على حقل قيمة الخصم بالمبلغ بعد فتح نافذة الخصم
  useEffect(() => {
    if (showDiscount && discountTab === 'invoice') {
      const timer = setTimeout(() => {
        const inputs = document.querySelectorAll('.ant-modal input[type="number"], .ant-modal .ant-input-number-input') as NodeListOf<HTMLInputElement>
        if (inputs.length > 0) {
          inputs[0].focus()
          inputs[0].select()
        }
      }, 150)
      return () => clearTimeout(timer)
    }
  }, [showDiscount, discountTab])

  // ── تحميل أساسي ──
  const refreshProducts = useCallback(async (q?: string) => {
    try {
      const params = { search: q || undefined, limit: 60 }
      const res = (await api.products.list(params as unknown as undefined)) as { data?: unknown[] } | unknown[]
      const arr = Array.isArray(res) ? res : res.data || []
      setProducts(arr as ProductRow[])
    } catch {
      setProducts([])
    }
  }, [])

  const refreshHeld = useCallback(async () => {
    try {
      const h = (await api.sales.heldList()) as unknown[]
      setHeld(Array.isArray(h) ? (h as HeldSaleRow[]) : [])
    } catch {
      setHeld([])
    }
  }, [])

  /** تحميل فهرس المنتجات الخفيف (مرة واحدة + تحديث دوري هادئ) */
  const refreshIndex = useCallback(async () => {
    try {
      const res = (await api.products.index()) as unknown
      const arr = Array.isArray(res) ? res : ((res as { data?: unknown[] })?.data || [])
      const rows = arr as ProductRow[]
      indexRef.current = rows
      setProductIndex(rows)
      setIndexReady(true)
      lastIndexRefreshRef.current = Date.now()
    } catch {
      setIndexReady(false)
    }
  }, [])

  /** تحديث الفهرس بعد البيع فقط عند مرور وقت طويل — الخصم المحلي يكفي */
  const refreshIndexIfStale = useCallback(() => {
    if (Date.now() - lastIndexRefreshRef.current < 5 * 60_000) return
    void refreshIndex()
  }, [refreshIndex])

  /** جلب صورة المنتج في الخلفية (الفهرس الخفيف لا يحمل الصور) */
  const ensureProductImage = useCallback((p: ProductRow) => {
    const id = Number(p.id)
    if (!id || p.image_path) return
    if (productsRef.current.some((x) => Number(x.id) === id && x.image_path)) return
    if (imageRequestedRef.current.has(id)) return
    imageRequestedRef.current.add(id)
    void api.products
      .get(id)
      .then((full) => {
        const row = full as ProductRow
        if (!row?.image_path) return
        setProducts((prev) => {
          const exists = prev.some((x) => Number(x.id) === id)
          const next = exists
            ? prev.map((x) => (Number(x.id) === id ? { ...x, image_path: row.image_path } : x))
            : [row, ...prev]
          productsRef.current = next
          return next
        })
      })
      .catch(() => { imageRequestedRef.current.delete(id) })
  }, [])

  /** إرفاق صور لمجموعة صفوف عند الحاجة (الفهرس الخفيف لا يحمل صوراً) */
  const withImages = useCallback(async (rows: ProductRow[]): Promise<ProductRow[]> => {
    const need = Array.from(new Set(rows.filter((p) => !p.image_path).map((p) => Number(p.id)).filter((id) => id > 0)))
    if (!need.length) return rows
    try {
      const map = (await api.products.images(need)) as Record<string, string> | undefined
      if (!map || typeof map !== 'object') return rows
      return rows.map((p) => (map[String(p.id)] ? { ...p, image_path: map[String(p.id)] } : p))
    } catch {
      return rows
    }
  }, [])

  /** خصم الكميات محلياً بعد البيع — بدل إعادة جلب القائمة من الخادم */
  const applySoldToLocal = useCallback((sold: Array<{ productId: number; quantity: number; unitFactor?: number }>) => {
    if (!sold.length) return
    const soldByProduct = new Map<number, number>()
    for (const it of sold) {
      const base = Number(it.quantity || 0) * Number(it.unitFactor || 1)
      soldByProduct.set(it.productId, (soldByProduct.get(it.productId) || 0) + base)
    }
    const patch = <T extends { id: number; quantity?: number }>(row: T): T => {
      const amount = soldByProduct.get(Number(row.id))
      if (!amount) return row
      return { ...row, quantity: Math.max(0, Number(row.quantity || 0) - amount) }
    }
    const nextIndex = indexRef.current.map(patch)
    indexRef.current = nextIndex
    setProductIndex(nextIndex)
    setProducts((prev) => prev.map(patch))
  }, [])

  useEffect(() => {
    api.customers
      /* حدّ الخادم الافتراضي 20 — كان يُخفي بقية الزبائن فلا يمكن اختيارهم للبيع بالدين */
      .list({ limit: 100, page: 1 } as unknown as undefined)
      .then((r: unknown) => {
        // IPC يُرجع {data, total} بينما HTTP يُرجع مصفوفة — ندعم الصيغتين
        const arr = Array.isArray(r) ? (r as Array<{ id: number; name: string; debt?: number }>) : ((r as { data?: Array<{ id: number; name: string; debt?: number }> })?.data || [])
        setCustomers(arr.length ? arr : [{ id: DEFAULT_CUSTOMER_ID, name: t('زبون عام') }])
      })
      .catch(() => setCustomers([{ id: DEFAULT_CUSTOMER_ID, name: t('زبون عام') }]))
    refreshIndex()
    refreshHeld()
    // رقم فاتورة تقديري: التالي بعد آخر فاتورة — لا معنى له أثناء تعديل فاتورة قائمة
    if (!editSaleId) {
      api.sales
        .list({ limit: 1 } as unknown as undefined)
        .then((r: unknown) => {
          const arr = Array.isArray(r) ? r : (r as { data?: unknown[] })?.data || []
          const last = arr[0] as { invoice_number?: string } | undefined
          const m = last?.invoice_number?.match(/(\d+)\s*$/)
          const next = m ? parseInt(m[1], 10) + 1 : 123
          setInvoiceNo(`INV-${new Date().getFullYear()}-${String(next).padStart(6, '0')}`)
        })
        .catch(() => setInvoiceNo(`INV-${new Date().getFullYear()}-000123`))
    }
  }, [refreshProducts, refreshHeld, refreshIndex, editSaleId])

  // تحديث الفهرس عند العودة إلى النافذة (تغيّرات من نافذة/جهاز آخر).
  // مهم لأسعار الحبة: تعديل السعر في شاشة المنتجات ثم العودة للمبيعات يجب أن
  // يظهر فوراً؛ لذا نسمح بالتحديث بعد ثانيتين فقط بدل حجبه 30 ثانية.
  useEffect(() => {
    const refreshOnReturn = () => {
      if (Date.now() - lastIndexRefreshRef.current < 2_000) return
      void refreshIndex()
    }
    const onVisible = () => {
      if (document.visibilityState === 'visible') refreshOnReturn()
    }
    window.addEventListener('focus', refreshOnReturn)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      window.removeEventListener('focus', refreshOnReturn)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [refreshIndex])

  // مزامنة مرجع قائمة المنتجات (للبحث عن الصور دون إعادة إنشاء الدوال)
  useEffect(() => { productsRef.current = products }, [products])

  /**
   * فتح فاتورة قائمة للتعديل (من صفحة المرتجعات):
   * نحمل بنودها إلى السلة مع وحدات الإدخال الأصلية، وتبقى أرقام الفاتورة كما هي.
   */
  useEffect(() => {
    if (!editSaleId) return
    // لا نعتمد على ref لمنع إعادة التحميل: React.StrictMode في التطوير ينفّذ
    // الـ effect ثم cleanup ثم يعيده، فيبقى ref «محملًا» بينما الطلب الأول أُلغي
    // → تبقى الشاشة على «جارٍ تحميل الفاتورة» للأبد. إعادة التحميل عند كل mount آمنة.
    editLoadedRef.current = editSaleId
    let alive = true
    setEditLoading(true)
    void (async () => {
      try {
        const sale = (await api.sales.get(editSaleId)) as unknown as EditSaleRow
        if (!alive) return
        const details = await Promise.all(
          (sale.items || []).map(async (it) => {
            try {
              const p = (await api.products.get(Number(it.product_id))) as ProductRow
              return { it, p }
            } catch {
              return { it, p: null as unknown as ProductRow }
            }
          })
        )
        if (!alive) return

        const store = useCartStore.getState()
        store.clear()
        setImgOnlyIds([])

        for (const { it, p } of details) {
          const factor = Math.max(1, Number(it.unit_factor) || 1)
          const baseQty = Number(it.quantity)
          const enteredQty = it.entered_quantity != null
            ? Number(it.entered_quantity)
            : Math.round((baseQty / factor) * 1000) / 1000
          const enteredPrice = it.entered_unit_price != null
            ? Number(it.entered_unit_price)
            : Number(it.unit_price) * factor
          const savedCost = it.purchase_price != null ? Number(it.purchase_price) : null
          const productCost = Number(p?.purchase_price ?? 0) || 0
          const packSize = Math.max(1, Number(p?.pack_size) || 1)
          const fallbackCost = String(p?.unit || '') === 'pack'
            ? (factor > 1 ? productCost : productCost / packSize)
            : productCost
          const lineUnitCost = savedCost != null ? savedCost * factor : fallbackCost
          const unitName = factor > 1
            ? String(it.unit_name || 'علبة')
            : (String(p?.unit || '') === 'pack' ? 'حبة' : unitLabel(p?.unit))
          store.addItem({
            lineKey: makeLineKey(Number(it.product_id), null, unitName),
            productId: Number(it.product_id),
            name: String(p?.name ?? it.product_name ?? t('منتج')),
            barcode: it.barcode,
            quantity: enteredQty,
            unitPrice: enteredPrice,
            unitCost: lineUnitCost,
            // الكمية المباعة تعود للمخزون عند حفظ التعديل، لذا تُحتسب متاحة
            available: Number(p?.quantity ?? 0) + baseQty,
            unit: String(p?.unit ?? 'pcs'),
            unitId: null,
            unitName,
            unitFactor: factor,
            isWeighted: p?.product_type === 'weighted' || isWeightUnit(p?.unit),
            discountType: it.discount_type || undefined,
            discountValue: it.discount_value != null ? Number(it.discount_value) : undefined,
          })
        }

        setEditingSale(sale)
        setInvoiceNo(sale.invoice_number)
        store.setCustomer(Number(sale.customer_id))
        store.setExtra(sale.extra_label || undefined, Number(sale.extra_amount) || 0)
        setInvoiceDiscountType(sale.discount_type || undefined)
        setInvoiceDiscountVal(sale.discount_value != null ? Number(sale.discount_value) : undefined)
        setPaidAmount(Number(sale.paid_amount) || 0)
        paidTouchedRef.current = true
        setPayMethod('cash')
        setSplitPay(false)
      } catch (e: unknown) {
        if (!alive) return
        message.error(e instanceof Error ? e.message : t('تعذّر فتح الفاتورة للتعديل'))
        editLoadedRef.current = null
        navigate('/returns')
      } finally {
        if (alive) setEditLoading(false)
      }
    })()
    return () => { alive = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editSaleId])

  // بحث تلقائي احتياطي فقط إذا تعذّر تحميل الفهرس — البحث الفوري يتم محلياً
  useEffect(() => {
    if (indexRef.current.length > 0) return
    const v = debouncedSearch.trim()
    // لا نطلب القائمة الأساسية عند الفراغ — الفهرس سيتكفّل بها عند وصوله
    if (!v) return
    if (/^[0-9]{4,20}$/.test(v)) return
    refreshProducts(v)
  }, [debouncedSearch, refreshProducts])

  // اقتراحات فورية: منتجات تبدأ بما يُكتب (اسم أو باركود) مع الكمية
  const [suggOpen, setSuggOpen] = useState(false)
  // منتجات أُضيفت بالباركود: بطاقتها صورة فقط (بدون اسم ولا سعر)
  const [imgOnlyIds, setImgOnlyIds] = useState<number[]>([])
  const UNIT_NAMES: Record<string, string> = { pcs: 'قطعة', pack: 'علبة', kg: 'كغ', mL: 'مل' }
  const unitName = (u?: string): string => t(UNIT_NAMES[u || 'pcs'] || (u || 'قطعة'))
  /** فهرس بحث جاهز (أحرف صغيرة) — يمنع إعادة تحويل كل منتج في كل ضغطة */
  const searchIndex = useMemo(() => {
    const source = productIndex.length ? productIndex : products
    return source.map((p) => {
      // كل باركودات المنتج (الأساسي + الإضافية) قابلة للبحث والمسح
      const codes = [p.barcode, ...(Array.isArray(p.extra_barcodes) ? p.extra_barcodes : [])]
        .map((b) => String(b || '').toLowerCase())
        .filter(Boolean)
      return {
        p,
        name: String(p.name || '').toLowerCase(),
        barcodes: codes,
        internal: String(p.internal_code || '').toLowerCase(),
      }
    })
  }, [productIndex, products])

  /** البحث الفوري: الفهرس المحلي أولاً، ثم نتائج الخادم كاحتياط */
  const suggestions = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return []
    const scored: Array<{ p: ProductRow; score: number }> = []
    for (const entry of searchIndex) {
      const { p, name, barcodes, internal } = entry
      let score = -1
      if (barcodes.includes(q) || internal === q || name === q) score = 0
      else if (name.startsWith(q)) score = 1
      else if (barcodes.some((b) => b.startsWith(q)) || internal.startsWith(q)) score = 2
      else if (name.includes(q)) score = 3
      if (score >= 0) scored.push({ p, score })
    }
    // المصدر مرتّب أبجدياً من الخادم — الترتيب بالدرجة فقط يحافظ على الترتيب الأبجدي داخل كل درجة
    scored.sort((a, b) => a.score - b.score)
    return scored.slice(0, 8).map((x) => x.p)
  }, [search, searchIndex])

  /** فهرس باركود جاهز للبحث الفوري */
  const indexByBarcode = useMemo(() => {
    const map = new Map<string, ProductRow>()
    const source = productIndex.length ? productIndex : products
    for (const p of source) {
      if (p.barcode) map.set(String(p.barcode).toLowerCase(), p)
      for (const code of (Array.isArray(p.extra_barcodes) ? p.extra_barcodes : [])) {
        const c = String(code || '').trim().toLowerCase()
        if (c) map.set(c, p)
      }
      if (p.internal_code) map.set(String(p.internal_code).toLowerCase(), p)
    }
    return map
  }, [productIndex, products])

  /** البحث عن منتج بباركود محلياً (مع دعم صيغ UPC/EAN) */
  const findLocalByBarcode = useCallback((raw: string): ProductRow | null => {
    const code = String(raw || '').trim().toLowerCase()
    if (!code) return null
    const variants = [code]
    if (/^\d{13}$/.test(code) && code.startsWith('0')) variants.push(code.slice(1))
    if (/^\d{12}$/.test(code)) variants.push(`0${code}`)
    for (const v of variants) {
      const hit = indexByBarcode.get(v)
      if (hit) return hit
    }
    return null
  }, [indexByBarcode])

  /** جلب المنتج الكامل عند الحاجة للصورة (الفهرس الخفيف لا يحمل صوراً) */
  const fetchFullProduct = useCallback(async (p: ProductRow): Promise<ProductRow> => {
    if (p.image_path) return p
    try {
      return (await api.products.get(Number(p.id))) as ProductRow
    } catch {
      return p
    }
  }, [])

  const pickProduct = useCallback(async (p: ProductRow) => {
    // اختيار منتج جديد ليس من سطر فاتورة — لا نستبدل أي سطر قديم
    setPackFromLine(null)
    if (isVolumeUnit(p.unit)) {
      const full = await fetchFullProduct(p)
      setPerfumeInitial(full)
      setPerfumeOpen(true)
      return
    }
    if (isMassUnit(p.unit)) {
      const full = await fetchFullProduct(p)
      setScaleInitial(full)
      setScaleOpen(true)
      return
    }
    // منتج «علبة/حبة»: يُضاف مباشرة بالحبة (الوحدة الصغرى) — ليس بالعلبة
    // تغيير الوحدة إلى علبة يتم عبر F11، وتعديل كمية الحبات عبر F1
    if (isPackProduct(p.unit, p.pack_size, p.piece_price)) {
      setSmokeOpen(false)
      const ok = cart.addPack(p as unknown as Record<string, unknown>, 'piece', 1)
      if (ok) {
        setSelectedKey(makeLineKey(Number(p.id), null, 'حبة'))
        ensureProductImage(p)
        message.success(t('تمت إضافة 1 حبة من {name}', { name: p.name }))
      }
      return
    }
    // احتياط: قد تكون صفوف بعض الشاشات ناقصة الحقول — نتحقق من بيانات المنتج الكاملة
    // حتى لا يُضاف منتج علبة بسعر خاطئ — يُضاف بالحبة أيضاً.
    let full: ProductRow | null = null
    if (p.id && p.pack_size == null && p.piece_price == null) {
      full = indexRef.current.find((x) => Number(x.id) === Number(p.id)) || null
      if (!full) {
        try {
          full = (await api.products.get(Number(p.id))) as ProductRow
        } catch {
          full = null
        }
      }
    }
    if (full && isPackProduct(full.unit, full.pack_size, full.piece_price)) {
      const ok = cart.addPack(full as unknown as Record<string, unknown>, 'piece', 1)
      if (ok) {
        setSelectedKey(makeLineKey(Number(full.id), null, 'حبة'))
        ensureProductImage(full)
        message.success(t('تمت إضافة 1 حبة من {name}', { name: full.name }))
      }
      return
    }
    const ok = cart.addProduct(p as unknown as Record<string, unknown>)
    if (ok) {
      const baseUnit = String(p.unit ?? 'pcs')
      const uName = baseUnit === 'pack' ? 'علبة' : unitLabel(baseUnit)
      setSelectedKey(makeLineKey(Number(p.id), null, uName))
      ensureProductImage(p)
    }
  }, [cart, fetchFullProduct, ensureProductImage])

  /** تأكيد بيع منتج العلبة: حبة مفردة بالكمية المحددة (F1) */
  const confirmPack = useCallback((mode: 'pack' | 'piece') => {
    const p = packPick
    if (!p) return
    const qty = mode === 'pack' ? packQty : pieceQty
    const newUnitName = mode === 'pack' ? 'علبة' : 'حبة'
    const oldLine = packFromLine ? cart.items.find((x) => x.lineKey === packFromLine) : undefined
    // عند فتح النافذة من سطر موجود (F1): نُعدّل كمية السطر نفسه إلى القيمة المختارة
    // بدل إضافتها فوق الكمية القديمة (سطر فيه 1 حبة ثم اختيار 15 كان يصبح 16).
    const editingSameUnit = !!oldLine && oldLine.unitName === newUnitName
    let ok = false
    if (editingSameUnit && oldLine) {
      ok = cart.updateQty(oldLine.lineKey, qty)
    } else {
      ok = cart.addPack(p as unknown as Record<string, unknown>, mode, qty)
      if (ok) {
        // نحوّل السطر من العلبة إلى الحبة فقط (F1 على سطر علبة ثم اختيار الحبة):
        // السطر نفسه يتحول للوحدة الجديدة بكمية الحبات وسعر الحبة — لا يبقى سطر علبة قديم.
        // أما إضافة العلبة (على سطر حبات أو سطر علبة) فتُدمج في سطر الوحدة الخاصة بها
        // (سطر حبات موجود يبقى كما هو دون حذف — الحبات لا تختفي عند إضافة علبة).
        const isConversion = mode === 'piece' && oldLine && oldLine.unitName === 'علبة'
        if (isConversion) cart.removeItem(oldLine.lineKey)
      }
    }
    if (ok) {
      // تحديد سطر الوحدة المُضافة المُحدَّثة دائماً
      setSelectedKey(makeLineKey(Number(p.id), null, newUnitName))
      ensureProductImage(p)
      const unitWord = t(mode === 'pack' ? 'علبة' : 'حبة')
      message.success(
        oldLine
          ? t('تم تعديل الكمية إلى {qty} {unit} من {name}', { qty, unit: unitWord, name: p.name })
          : t('تمت إضافة {qty} {unit} من {name}', { qty, unit: unitWord, name: p.name })
      )
      setSearch('')
      setSuggOpen(false)
    } else if (editingSameUnit) {
      // updateQty لا يعرض رسالة بنفسه (بخلاف addPack)
      message.error(t('الكمية غير كافية'))
    }
    setPackFromLine(null)
    setPackPick(null)
    setTimeout(() => searchRef.current?.focus(), 50)
  }, [packPick, packQty, pieceQty, cart, packFromLine, ensureProductImage])

  // إعادة ضبط/تهيئة الكميات عند فتح نافذة وحدة البيع لكل منتج
  useEffect(() => {
    if (!packPick) return
    setPackQty(1)
    // عند التعديل من سطر موجود نبدأ بالكمية الحالية بدل 1 (حتى لا تتغير الكمية بلا قصد)
    const line = packFromLine
      ? useCartStore.getState().items.find((x) => x.lineKey === packFromLine)
      : undefined
    const currentPieces = line
      ? line.unitName === 'علبة'
        ? line.quantity * (line.unitFactor || 1)
        : line.quantity
      : 1
    setPieceQty(Math.max(1, Math.round(currentPieces)))
  }, [packPick, packFromLine])

  const pickSuggestion = useCallback((p: ProductRow) => {
    void pickProduct(p)
    setSearch('')
    setSuggOpen(false)
    setSuggActive(-1)
    setTimeout(() => searchRef.current?.focus(), 50)
  }, [pickProduct])

  const selectedItem = useMemo(
    () => cart.items.find((x) => x.lineKey === selectedKey) || cart.items[cart.items.length - 1],
    [cart.items, selectedKey]
  )

  /** إضافة منتج فوراً من البيانات المحلية (بدون طلب للخادم) */
  const addLocalProduct = useCallback((p: ProductRow, fromBarcode = false): boolean => {
    if (isPackProduct(p.unit, p.pack_size, p.piece_price)) {
      const ok = cart.addPack(p as unknown as Record<string, unknown>, 'piece', 1)
      if (ok) {
        setSelectedKey(makeLineKey(Number(p.id), null, 'حبة'))
        ensureProductImage(p)
        message.success(t('تمت إضافة 1 حبة من {name}', { name: p.name }))
      }
      return ok
    }
    const ok = cart.addProduct(p as unknown as Record<string, unknown>)
    if (ok) {
      const baseUnit = String(p.unit ?? 'pcs')
      const uName = baseUnit === 'pack' ? 'علبة' : unitLabel(baseUnit)
      setSelectedKey(makeLineKey(Number(p.id), null, uName))
      ensureProductImage(p)
      if (fromBarcode) {
        setImgOnlyIds((prev) => (prev.includes(Number(p.id)) ? prev : [...prev, Number(p.id)]))
      }
    }
    return ok
  }, [cart, ensureProductImage])

  const handleSearchEnter = useCallback(
    async (val: string) => {
      const v = val.trim()
      if (!v) {
        setSuggActive(-1)
        return
      }
      setSuggActive(-1)
      // 1) بحث محلي فوري عن الباركود (رقمي أو أبجدي) — لا ينتظر الخادم
      const local = findLocalByBarcode(v)
      if (local) {
        addLocalProduct(local, true)
        setSearch('')
        return
      }
      if (/^[0-9]{4,20}$/.test(v)) {
        // احتياط: قد لا يكون الفهرس محمّلاً بعد أو المنتج جديداً
        const found = await resolveProductByBarcode(v)
        if (found) {
          addLocalProduct(found.product as unknown as ProductRow, true)
          setSearch('')
          return
        }
        message.warning(t('لم يتم العثور على منتج بالباركود «{code}»', { code: v }))
        setSearch('')
        return
      }
      // 2) البحث بالاسم أو الباركود (يشمل الباركود الأبجدي والقصير): نطابق البداية ثم أي جزء
      const q = v.toLowerCase()
      const codesOf = (p: ProductRow) => [p.barcode, ...(Array.isArray(p.extra_barcodes) ? p.extra_barcodes : [])]
        .map((b) => String(b || '').toLowerCase())
        .filter(Boolean)
      const internalOf = (p: ProductRow) => String(p.internal_code || '').toLowerCase()
      const match = (list: ProductRow[]) =>
        list.find((p) => p.name.toLowerCase() === q || codesOf(p).includes(q) || internalOf(p) === q) ||
        list.find((p) => p.name.toLowerCase().startsWith(q) || codesOf(p).some((c) => c.startsWith(q))) ||
        list.find((p) => p.name.toLowerCase().includes(q)) ||
        null
      // الفهرس المحلي كافٍ — لا نطلب من الخادم إلا إذا لم يُحمّل بعد
      let first = match(productIndex.length ? productIndex : products)
      if (!first && !productIndex.length) {
        try {
          const res = (await api.products.list({ search: v, limit: 50 } as unknown as undefined)) as
            | { data?: unknown[] }
            | unknown[]
          const arr = (Array.isArray(res) ? res : res.data || []) as ProductRow[]
          first = match(arr)
        } catch {
          first = null
        }
      }
      if (first) {
        pickSuggestion(first)
        return
      }
      message.warning(t('لم يتم العثور على منتج بالاسم «{name}»', { name: v }))
    },
    [products, productIndex, findLocalByBarcode, addLocalProduct, pickSuggestion]
  )
  // المرجع التالي يوصل أصطياد نسخة جديدة عند تغيره — يستهلكه مستمع القارئ العام أدناه
  const searchEnterRef = useRef(handleSearchEnter)
  useEffect(() => { searchEnterRef.current = handleSearchEnter }, [handleSearchEnter])

  // ── مسح الباركود بالكاميرا (نسخة الهاتف/الويب فقط) ──
  const handleCameraScan = useCallback(
    async (code: string): Promise<boolean> => {
      // البحث المحلي أولاً — إضافة فورية بدون أي طلب
      const local = findLocalByBarcode(code)
      if (local) return addLocalProduct(local, true)
      const found = await resolveProductByBarcode(code)
      if (!found) {
        message.error(t('المنتج غير موجود بهذا الباركود'))
        return false
      }
      return addLocalProduct(found.product as unknown as ProductRow, true)
    },
    [findLocalByBarcode, addLocalProduct]
  )

  // ── حسابات (تتحدث فورًا عند أي تعديل — وضع التطوير/البيع) ──
  // مزامنة فورية لخصم الفاتورة مع مخزن السلة حتى تنعكس على الإجماليات مباشرة
  useEffect(() => {
    useCartStore.getState().setInvoiceDiscount(invoiceDiscountType, invoiceDiscountVal)
  }, [invoiceDiscountType, invoiceDiscountVal])

  const total = cart.getTotal()
  // مجموع خصومات المنتجات (للعرض الفوري)
  const productDiscountTotal = useMemo(
    () => cart.items.reduce((s, it) => s + calcDiscount(it.quantity * it.unitPrice, it.discountType, it.discountValue), 0),
    [cart.items]
  )
  const invDisc = calcDiscount(total, invoiceDiscountType, invoiceDiscountVal)
  // مبلغ إضافي محفوظ في فاتورة قائمة (توصيل/خدمات) — يظهر فقط أثناء التعديل
  const extraAmount = Math.max(0, Number(cart.extraAmount) || 0)
  // فاتورة تُباع بالكيلوغرام → الصافي لأقرب دينار جزائري صحيح؛ بقيّة الطرق بدقة السنتيم
  const hasKgItems = cart.items.some((it) => it.unit === 'kg')
  const rawFinal = Math.max(0, total - invDisc + extraAmount)
  const final = hasKgItems ? Math.round(rawFinal) : Math.round(rawFinal * 100) / 100
  const grand = final
  const remaining = Math.max(0, grand - paidAmount)
  // الباقي النقدي للزبون: يظهر مباشرة عند دفع زيادة (مثال: إجمالي 500 + مستلم 1000 = باقي 500)
  const change = Math.max(0, paidAmount - grand)
  // أثناء التعديل: إن نقص الإجمالي عن المدفوع الأصلي (أو قلّل الكاشير المبلغ المستلم) فالفرق يُرجَع للزبون
  const editRefund = editingSale
    ? Math.max(0, Math.round((Number(editingSale.paid_amount) - Math.min(paidAmount, grand)) * 100) / 100)
    : 0

  // عند تغيير طريقة الدفع: نقدي = دفع كامل، دين = صفر
  const choosePayMethod = (m: PayMethod) => {
    setPayMethod(m)
    if (m === 'debt') {
      paidTouchedRef.current = false
      setPaidAmount(0)
      setSplitPay(false)
    } else {
      paidTouchedRef.current = false
      setPaidAmount(Math.round(grand * 100) / 100)
      // تركيز حقل المستلم وتحديد المبلغ — يكتب الكاشير المبلغ فوراً فوقه
      setTimeout(() => {
        const el = paidInputRef.current
        el?.focus?.()
        el?.nativeElement?.select?.()
      }, 60)
    }
  }

  /** فتح نموذج إضافة زبون (نفس حقول قسم الزبائن: الاسم/الهاتف/العنوان) */
  const openAddCustomer = useCallback(() => {
    custForm.resetFields()
    setCustOpen(true)
  }, [custForm])

  /** إنشاء الزبون ثم اختياره تلقائياً لالفاتورة الحالية — لا حاجة للمغادرة إلى قسم الزبائن */
  const saveCustomer = useCallback(async () => {
    let v: { name?: string; phone?: string; address?: string }
    try {
      v = await custForm.validateFields()
    } catch {
      return // التحقق أظهر أخطاء الحقول
    }
    setCustSaving(true)
    try {
      const created = (await api.customers.create({
        name: String(v.name || '').trim(),
        phone: v.phone ? String(v.phone).trim() : undefined,
        address: v.address ? String(v.address).trim() : undefined,
      } as unknown as undefined)) as { id?: number; name?: string; debt?: number } | undefined
      const id = Number(created?.id)
      const name = String(created?.name ?? v.name ?? '').trim()
      if (!Number.isFinite(id) || id <= 0) throw new Error(t('تعذّر إنشاء الزبون'))
      // نضيفه للقائمة محلياً ونختاره — حتى لو كانت القائمة ممتلئة لن يختفي
      setCustomers((prev) => (prev.some((c) => c.id === id) ? prev : [...prev, { id, name, debt: Number(created?.debt ?? 0) }]))
      cart.setCustomer(id)
      // صوت نجاح عند حفظ الزبون الجديد من شاشة المبيعات
      playSuccessSound()
      message.success(t('تمت إضافة «{name}» وتم اختياره لفاتورتك', { name }))
      setCustOpen(false)
      custForm.resetFields()
    } catch (e: unknown) {
      message.error(e instanceof Error ? e.message : t('فشل إضافة الزبون'))
    } finally {
      setCustSaving(false)
    }
  }, [cart, custForm])

  useEffect(() => {
    // أثناء تعديل فاتورة: نُبقي «المستلم» كما حمّلناه من الفاتورة (أو كما عدّله الكاشير)
    // ولا نعيد ضبطه تلقائياً عند إضافة/حذف صنف — الكاشير هو من يحدّد المبلغ المستلم.
    if (editingSale) return
    // تعبئة تلقائية بالإجمالي فقط ما دام الكاشير لم يعدّل المبلغ يدوياً.
    // بعد كتابة مبلغ أقل (دفع جزئي/دين) نحترم قيمة الكاشير ولا نرفعها إلى الإجمالي.
    if (payMethod !== 'debt' && !splitPay && !paidTouchedRef.current) {
      const g = Math.round(grand * 100) / 100
      setPaidAmount(Number(g) || 0)
    }
  }, [grand, splitPay, editingSale, payMethod])

  // ── عمليات ──
  const handleHold = useCallback(
    async (draft = false) => {
      if (cart.items.length === 0) return message.warning(t('الفاتورة فارغة'))
      try {
        await api.sales.hold({
          customer_id: cart.customerId,
          items: cart.items.map((it) => ({
            product_id: it.productId,
            quantity: it.quantity,
            unit_price: it.unitPrice,
            unit_factor: it.unitFactor || 1,
            unit_name: it.unitName,
            discount_type: it.discountType,
            discount_value: it.discountValue,
          })),
          discount_type: invoiceDiscountType,
          discount_value: invoiceDiscountVal,
          notes: draft ? 'مسودة' : 'معلقة',
        })
        message.success(draft ? t('تم حفظ المسودة') : t('تم تعليق البيع'))
        cart.clear(); setImgOnlyIds([])
        setPaidAmount(0)
        paidTouchedRef.current = false
        setPayMethod('cash')
        setSplitPay(false)
        refreshHeld()
      } catch (e: unknown) {
        message.error(e instanceof Error ? e.message : t('فشل الحفظ'))
      }
    },
    [cart, invoiceDiscountType, invoiceDiscountVal, refreshHeld]
  )

  /** طباعة فاتورة من نسخة أصناف محفوظة (قبل مسح السلة أو بعد البيع) */
  const printSnapshot = useCallback(
    async (
      items: CartItem[],
      meta: {
        invoiceNumber: string
        customerName: string
        totalAmount: number
        discountAmount: number
        finalAmount: number
        paidAmount: number
        remainingAmount: number
        changeAmount: number
      }
    ) => {
      try {
        const res = (await api.printer.print({
          storeName: '',
          invoiceNumber: meta.invoiceNumber,
          createdAt: new Date().toISOString(),
          customerName: meta.customerName,
          items: items.map((it) => {
            const lineBase = it.quantity * it.unitPrice
            const lineDisc = calcDiscount(lineBase, it.discountType, it.discountValue)
            return {
              name: it.name,
              quantity: it.quantity,
              unitName: it.unitName,
              unitPrice: it.unitPrice,
              discountAmount: lineDisc,
              total: Math.max(0, lineBase - lineDisc),
            }
          }),
          totalAmount: meta.totalAmount,
          discountAmount: meta.discountAmount,
          finalAmount: meta.finalAmount,
          paidAmount: meta.paidAmount,
          remainingAmount: meta.remainingAmount,
          changeAmount: meta.changeAmount,
          // لغة الفاتورة تتبع لغة الواجهة الحالية (وليس ملف الجذر أو إعداد قديم)
          locale: getI18nLocale(),
          // طباعة مباشرة صامتة على طابعة الفاتورة المحددة في الإعدادات
          silent: true,
          copies: readSetting<number>(useSettingsStore.getState().settings, 'sales_print_copies', 1),
        })) as { printed?: boolean; cancelled?: boolean } | undefined
        if (res && res.cancelled) return message.info(t('تم إلغاء الطباعة'))
        if (res && res.printed === false) return message.warning(t('لم تتم الطباعة'))
        message.success(t('تم إرسال الفاتورة للطابعة'))
      } catch (e: unknown) {
        message.error(e instanceof Error ? e.message : t('فشلت الطباعة'))
      }
    },
    []
  )

  /**
   * إتمام البيع (أو حفظ تعديل فاتورة قائمة).
   * @param printAfter طباعة الفاتورة بعد نجاح الحفظ (زر الطباعة F12)
   */
  const completeSale = useCallback(async (printAfter = false) => {
    if (payingRef.current) return
    if (!isConnected) return message.error(t('غير متصل - لا يمكن إتمام البيع'))
    /* فاتورة بلا أصناف غير مسموحة — إلا أثناء تعديل فاتورة (إرجاع كامل/إفراغ) */
    if (cart.items.length === 0 && !editingSale) return message.warning(t('الفاتورة فارغة'))
    if (payMethod === 'debt' && cart.customerId === DEFAULT_CUSTOMER_ID)
      return message.warning(t('البيع بالدين يتطلب اختيار عميل'))
    // تقسيم الدفع: جزء نقدي + الباقي دين — أي مبلغ متبقٍ يتطلب زبونًا مسمى
    const split = calcSplit(grand, paidAmount)
    if (!editingSale && split.debtPart > 0 && cart.customerId === DEFAULT_CUSTOMER_ID)
      return message.warning(t('المبلغ المتبقي (دين) يتطلب اختيار زبون'))
    cart.setInvoiceDiscount(invoiceDiscountType, invoiceDiscountVal)
    // الخادم يرفض المدفوع الأكبر من الصافي — نسجل الجزء النقدي فقط والباقي دين/نقد بيد الكاشير
    // أثناء التعديل: نحفظ المبلغ المستلم الذي كتبه الكاشير (مقيّداً بالصافي الجديد)
    const paid = split.cashPart
    cart.setPaidAmount(paid)
    // نسخة من الأصناف قبل أن يمسحها checkout — للطباعة التلقائية ولخصم المخزون محلياً
    const soldItems = cart.items.map((it) => ({ ...it }))
    const soldCustomerName =
      cart.customerId === DEFAULT_CUSTOMER_ID
        ? t('زبون عام')
        : customers.find((c) => c.id === cart.customerId)?.name || t('عميل عام')
    const soldTotals = {
      totalAmount: total,
      discountAmount: invDisc,
      finalAmount: grand,
      // في الفاتورة المطبوعة: «المدفوع» = المبلغ المستلم فعلياً من الزبون (قد يتضمن الباقي)
      // بينما يُسجَّل في قاعدة البيانات صافي المدفوع بعد خصم الباقي (paid)
      paidAmount: Math.max(0, paidAmount),
      remainingAmount: Math.max(0, grand - paidAmount),
      changeAmount: Math.max(0, paidAmount - grand),
    }
    payingRef.current = true
    setPaying(true)
    try {
      const res = (await cart.checkout(paid, editingSale?.id)) as { invoice_number?: string } | null
      if (!res) return
      if (res.invoice_number) setInvoiceNo(res.invoice_number)
      // خصم المخزون محلياً فوراً — لا ننتظر إعادة جلب القائمة
      if (!editingSale) applySoldToLocal(soldItems)
      setImgOnlyIds([])
      setPaidAmount(0)
      paidTouchedRef.current = false
      setPayMethod(defaultPayMethod)
      setSplitPay(false)
      setInvoiceDiscountType(undefined)
      setInvoiceDiscountVal(undefined)
      refreshHeld()
      // مزامنة هادئة مع بقية النوافذ/الأجهزة — الخصم محلي بالفعل،
      // فلا نعيد جلب كل المنتجات بعد كل بيع (يكفي كل 5 دقائق أو عند تركيز النافذة)
      setTimeout(() => { refreshIndexIfStale() }, 1500)
      // طباعة الفاتورة بعد حفظها: إما بطلب مباشر (زر الطباعة) أو تلقائياً حسب الإعداد
      if (!editingSale && soldItems.length && (printAfter || autoPrint)) {
        void printSnapshot(soldItems, {
          ...soldTotals,
          invoiceNumber: res.invoice_number || invoiceNo,
          customerName: soldCustomerName,
        })
      }
      if (!editingSale && readSetting<boolean>(useSettingsStore.getState().settings, 'sales_open_drawer', false)) {
        void api.printer.openDrawer().catch(() => {})
      }
      if (editingSale) {
        setEditingSale(null)
        editLoadedRef.current = null
        navigate('/returns')
      }
    } finally {
      payingRef.current = false
      setPaying(false)
    }
  }, [isConnected, cart, payMethod, splitPay, invoiceDiscountType, invoiceDiscountVal, paidAmount, grand, customers, total, invDisc, autoPrint, printSnapshot, invoiceNo, applySoldToLocal, refreshIndexIfStale, refreshHeld, editingSale, navigate, defaultPayMethod])

  const handlePay = useCallback(async () => {
    await completeSale(false)
  }, [completeSale])

  /**
   * زر الطباعة (F12): يُتمّ البيع ثم يطبع فاتورته المحفوظة.
   * أثناء تعديل فاتورة قائمة يبقى زر الطباعة للطباعة فقط دون حفظ التعديل.
   */
  const handlePrint = useCallback(async () => {
    if (cart.items.length === 0) return message.warning(t('الفاتورة فارغة'))
    if (!editingSale) {
      const hide = message.loading(t('جاري إتمام البيع وطباعة الفاتورة...'), 0)
      try {
        await completeSale(true)
      } finally {
        hide()
      }
      return
    }
    const hide = message.loading(t('جاري تحضير الفاتورة للطباعة...'), 0)
    try {
      await printSnapshot([...cart.items], {
        invoiceNumber: invoiceNo,
        customerName:
          cart.customerId === DEFAULT_CUSTOMER_ID
            ? t('زبون عام')
            : customers.find((c) => c.id === cart.customerId)?.name || t('عميل عام'),
        totalAmount: total,
        discountAmount: invDisc,
        finalAmount: grand,
        paidAmount,
        remainingAmount: remaining,
        changeAmount: change,
      })
    } finally {
      hide()
    }
  }, [cart.items, cart.customerId, editingSale, completeSale, customers, invoiceNo, total, invDisc, grand, paidAmount, remaining, change, printSnapshot])

  const handleCancel = useCallback(() => {
    if (cart.items.length === 0) {
      if (editingSale) {
        setEditingSale(null)
        editLoadedRef.current = null
        navigate('/returns')
      }
      return
    }
    Modal.confirm({
      title: editingSale ? t('إلغاء تعديل الفاتورة؟') : t('إلغاء البيع؟'),
      content: editingSale
        ? t('سيتم إغلاق تعديل الفاتورة {invoice} دون حفظ التغييرات', { invoice: editingSale.invoice_number })
        : t('سيتم مسح جميع الأصناف من الفاتورة الحالية'),
      okText: editingSale ? t('نعم، إلغاء التعديل') : t('نعم، إلغاء'),
      cancelText: t('تراجع'),
      okButtonProps: { danger: true },
      onOk: () => {
        cart.clear(); setImgOnlyIds([])
        setPaidAmount(0)
        paidTouchedRef.current = false
        setPayMethod('cash')
        setSplitPay(false)
        setInvoiceDiscountType(undefined)
        setInvoiceDiscountVal(undefined)
        if (editingSale) {
          setEditingSale(null)
          editLoadedRef.current = null
          navigate('/returns')
          return
        }
        message.info(t('تم إلغاء البيع'))
      },
    })
  }, [cart, editingSale, navigate])

  const handleOpenDrawer = useCallback(async () => {
    try {
      await api.printer.openDrawer()
      message.success(t('تم إرسال أمر فتح الدرج'))
    } catch (e: unknown) {
      message.error(e instanceof Error ? e.message : t('تعذر فتح الدرج'))
    }
  }, [])

  // F11: تفعيل / إلغاء وضع ملء الشاشة (Electron عبر IPC + fallback للمتصفح)
  const toggleFullscreen = useCallback(async () => {
    try {
      await api.window.toggleFullscreen()
    } catch {
      // تجاهل — زر العرض فقط
    }
  }, [])

  const resumeHeld = useCallback(
    async (h: HeldSaleRow) => {
      try {
        const items = h.items || []
        cart.clear(); setImgOnlyIds([])
        setPaidAmount(0)
        paidTouchedRef.current = false
        setPayMethod('cash')
        setSplitPay(false)
        const details = await Promise.all(
          items.map(async (it) => {
            try {
              const p = (await api.products.get(Number(it.product_id))) as ProductRow
              return { it, p }
            } catch {
              return { it, p: null as unknown as ProductRow }
            }
          })
        )
        for (const { it, p } of details) {
          // استعادة وحدة الإدخال الأصلية (علبة/حبة) إن كانت محفوظة
          const factor = Math.max(1, Number(it.unit_factor) || 1)
          const enteredQty = it.entered_quantity != null ? Number(it.entered_quantity) : Number(it.quantity)
          const enteredPrice = it.entered_unit_price != null
            ? Number(it.entered_unit_price)
            : Number(it.unit_price ?? p?.sale_price ?? 0)
          const itemUnitName = factor > 1
            ? String(it.unit_name || 'علبة')
            : (String(p?.unit || '') === 'pack' ? 'حبة' : unitLabel(p?.unit))
          const heldCost = Number(p?.purchase_price ?? 0) || 0
          const heldPackSize = Math.max(1, Number(p?.pack_size) || 1)
          const heldUnitCost = String(p?.unit || '') === 'pack'
            ? (factor > 1 ? heldCost : heldCost / heldPackSize)
            : heldCost
          cart.addItem({
            lineKey: makeLineKey(Number(it.product_id), null, itemUnitName),
            productId: Number(it.product_id),
            name: String(p?.name ?? it.product_name ?? t('منتج')),
            quantity: enteredQty,
            unitPrice: enteredPrice,
            unitCost: heldUnitCost,
            available: Number(p?.quantity ?? 9999),
            unit: String(p?.unit ?? 'pcs'),
            unitId: null,
            unitName: itemUnitName,
            unitFactor: factor,
            isWeighted: p?.product_type === 'weighted' || isWeightUnit(p?.unit),
            discountType: (it.discount_type as 'percent' | 'amount' | undefined) || undefined,
            discountValue: it.discount_value != null ? Number(it.discount_value) : undefined,
          })
        }
        // استرجاع خصم الفاتورة المعلقة فورًا
        if (h.discount_type) {
          setInvoiceDiscountType(h.discount_type as 'percent' | 'amount')
          setInvoiceDiscountVal(h.discount_value != null ? Number(h.discount_value) : undefined)
        } else {
          setInvoiceDiscountType(undefined)
          setInvoiceDiscountVal(undefined)
        }
        await api.sales.heldDelete(Number(h.id))
        refreshHeld()
        message.success(t('تم استرجاع الفاتورة المعلقة'))
      } catch (e: unknown) {
        message.error(e instanceof Error ? e.message : t('فشل الاسترجاع'))
      }
    },
    [cart, refreshHeld]
  )

  // اختصارات مطابقة للصورة
  const openPerfume = useCallback(() => {
    setPerfumeInitial(null)
    setPerfumeOpen(true)
  }, [])

  // ── أقسام «السجائر»: أي فئة يحتوي اسمها على كلمة سجائر ──
  const refreshSmokeCatIds = useCallback(async (): Promise<Set<number>> => {
    try {
      const catsRaw = (await api.categories.list().catch(() => [])) as unknown
      const cats = Array.isArray(catsRaw)
        ? catsRaw
        : ((catsRaw as { data?: unknown[] }).data || [])
      const ids = new Set(
        (cats as Array<{ id?: number; name?: string }>)
          .filter((c) => /سجائر/.test(String(c.name || '')))
          .map((c) => Number(c.id))
      )
      setSmokeCatIds(ids)
      return ids
    } catch {
      setSmokeCatIds(new Set())
      return new Set()
    }
  }, [])

  /** هل المنتج من قسم السجائر؟ — بطاقة اختيار الوحدة (علبة/حبة) لهذا القسم فقط */
  const isSmokeCategory = useCallback(
    (p: { category_id?: number }) => p.category_id != null && smokeCatIds.has(Number(p.category_id)),
    [smokeCatIds]
  )
  // تحميل معرفات الأقسام مبكراً حتى يكون الفحص جاهزاً عند أول ضغطة F1
  useEffect(() => { void refreshSmokeCatIds() }, [refreshSmokeCatIds])

  // بطاقة الدخان 🚬 (F1): تفتح اختيار وحدة البيع مباشرة لمنتج علبة مطابق للبحث،
  // وإلا تفتح قائمة منتجات الدخان (تعمل أيضاً والفاتورة فارغة وفي وضع الويب).
  const openSmoke = useCallback(async () => {
    const q = search.trim()
    const ql = q.toLowerCase()
    const matchPack = (list: ProductRow[]): ProductRow | null => {
      // بطاقة اختيار الوحدة (علبة/حبة) تُفتح لمنتجات قسم السجائر فقط
      const packs = list.filter((p) => isPackProduct(p.unit, p.pack_size, p.piece_price) && isSmokeCategory(p))
      return (
        packs.find((p) => p.name.toLowerCase() === ql || String(p.barcode || '').toLowerCase() === ql) ||
        packs.find((p) => p.name.toLowerCase().startsWith(ql)) ||
        packs.find((p) => p.name.toLowerCase().includes(ql)) ||
        null
      )
    }
    if (q) {
      let direct = matchPack(productIndex.length ? productIndex : products)
      if (!direct && !productIndex.length) {
        // احتياط فقط إذا لم يُحمّل الفهرس بعد
        try {
          const res = (await api.products.list({ search: q, limit: 50 } as unknown as undefined)) as
            | { data?: unknown[] }
            | unknown[]
          const arr = (Array.isArray(res) ? res : res.data || []) as ProductRow[]
          direct = matchPack(arr)
        } catch {
          direct = null
        }
      }
      if (direct) {
        setSearch('')
        setSuggOpen(false)
        setSmokeOpen(false)
        // إن كان السطر المحدد في الفاتورة هو نفس المنتج المطابق للبحث:
        // F1 يفتح بطاقة الوحدة للتحويل (علبة ↔ حبة) بدل تكرار السطر
        if (selectedKey && selectedItem && Number(selectedItem.productId) === Number(direct.id)) {
          setPackFromLine(selectedKey)
        } else {
          setPackFromLine(null)
        }
        setPackPick(direct)
        return
      }
    }
    // منتج علبة محدد في الفاتورة (جميع منتجات العلبة): F1 يفتح تعديل كمية الحبات
    if (selectedKey && selectedItem) {
      try {
        const full =
          indexRef.current.find((p) => Number(p.id) === Number(selectedItem.productId)) ||
          ((await api.products.get(selectedItem.productId)) as ProductRow)
        if (full && isPackProduct(full.unit, full.pack_size, full.piece_price)) {
          setSearch('')
          setSuggOpen(false)
          setSmokeOpen(false)
          // نستبدل هذا السطر عند تأكيد الكمية الجديدة
          setPackFromLine(selectedKey)
          setPackPick(full)
          return
        }
      } catch {
        /* نكمل إلى قائمة الدخان */
      }
    }
    setSmokeQuery(q)
    setSmokeOpen(true)
  }, [products, productIndex, search, selectedItem, selectedKey, isSmokeCategory])
  const holdRef = useRef(handleHold)
  const payRef = useRef(handlePay)
  const printRef = useRef(handlePrint)
  const fullscreenRef = useRef(toggleFullscreen)
  useEffect(() => {
    holdRef.current = handleHold
    payRef.current = handlePay
    printRef.current = handlePrint
    fullscreenRef.current = toggleFullscreen
  }, [handleHold, handlePay, handlePrint, toggleFullscreen])

  // تثبيت قسم المبيعات: منع التمرير بعجلة الفأرة خارج مناطق القوائم
  // (يسمح داخل الحقول والنوافذ ومناطق التمرير الداخلي: الجدول والشبكة والعمليات)
  useEffect(() => {
    const onWheel = (e: WheelEvent) => {
      const t = e.target as HTMLElement | null
      if (t && t.closest && t.closest('input, textarea, .ant-modal, .ant-select-dropdown, .ant-picker-dropdown, .psc-table-wrap, .psc-grid, .psc-ops')) return
      e.preventDefault()
    }
    window.addEventListener('wheel', onWheel, { passive: false })
    return () => window.removeEventListener('wheel', onWheel)
  }, [])

  const customerName =
    cart.customerId === DEFAULT_CUSTOMER_ID
      ? t('زبون عام')
      : customers.find((c) => c.id === cart.customerId)?.name || t('عميل عام')
  const customerDebt = customers.find((c) => c.id === cart.customerId)?.debt ?? 0

  const loadAllProducts = useCallback(async (): Promise<ProductRow[]> => {
    // الفهرس المحلي يحوي كل المنتجات — لا داعي لصفحات الخادم
    if (indexRef.current.length) return indexRef.current
    const acc: ProductRow[] = []
    for (let page = 1; page <= 20; page++) {
      const res = (await api.products.list({ page, limit: 100 } as unknown as undefined)) as { data?: unknown[]; total?: number } | unknown[]
      const arr = Array.isArray(res) ? res : res.data || []
      acc.push(...(arr as ProductRow[]))
      const total = Array.isArray(res) ? acc.length : Number(res.total ?? 0)
      if (arr.length < 100 || (total > 0 && acc.length >= total)) break
    }
    return acc
  }, [])

  // ── بطاقة الدخان (F1): منتجات قسم «السجائر» فقط ──
  const loadSmokeProducts = useCallback(async () => {
    setSmokeLoading(true)
    try {
      const all = await loadAllProducts()
      const catIds = await refreshSmokeCatIds()
      const filtered = catIds.size > 0
        ? all.filter((p) => p.category_id != null && catIds.has(Number(p.category_id)))
        : []
      setSmokeProducts(await withImages(filtered))
    } catch {
      setSmokeProducts([])
      message.error(t('تعذر تحميل منتجات الدخان'))
    } finally {
      setSmokeLoading(false)
    }
  }, [loadAllProducts, refreshSmokeCatIds, withImages])

  useEffect(() => {
    if (smokeOpen) void loadSmokeProducts()
  }, [smokeOpen, loadSmokeProducts])

  const smokeFiltered = useMemo(() => {
    const q = smokeQuery.trim().toLowerCase()
    if (!q) return smokeProducts
    return smokeProducts.filter(
      (p) => p.name.toLowerCase().includes(q) || String(p.barcode || '').toLowerCase().includes(q)
    )
  }, [smokeProducts, smokeQuery])

  const chooseSmoke = useCallback((p: ProductRow) => {
    setSmokeOpen(false)
    if (isPackProduct(p.unit, p.pack_size, p.piece_price)) {
      setPackFromLine(null)
      setPackPick(p)
      return
    }
    // احتياط: لا توجد منتجات علبة — أضف المنتج المختار مباشرة
    const ok = cart.addProduct(p as unknown as Record<string, unknown>)
    if (ok) {
      ensureProductImage(p)
    }
  }, [cart, ensureProductImage])

  const loadWeightedProducts = useCallback(async () => {
    setScaleLoading(true)
    try {
      const all = await loadAllProducts()
      setScaleProducts(await withImages(all.filter((p) => isMassUnit(p.unit))))
    } catch {
      setScaleProducts([])
      message.error(t('تعذر تحميل منتجات الميزان'))
    } finally {
      setScaleLoading(false)
    }
  }, [loadAllProducts, withImages])

  const loadPerfumeProducts = useCallback(async () => {
    setPerfumeLoading(true)
    try {
      const all = await loadAllProducts()
      setPerfumeProducts(await withImages(all.filter((p) => isVolumeUnit(p.unit))))
      // قسم الزجاجات: منتجات الفئة المسماة "الزجاجات" (أو أي فئة تحتوي كلمة زجاج)
      const catsRaw = (await api.categories.list().catch(() => [])) as unknown
      const cats = Array.isArray(catsRaw)
        ? catsRaw
        : ((catsRaw as { data?: unknown[] }).data || [])
      const bottleCatIds = new Set(
        (cats as Array<{ id?: number; name?: string }>)
          .filter((c) => /زجاج/.test(String(c.name || '')))
          .map((c) => Number(c.id))
      )
      setPerfumeBottles(
        bottleCatIds.size > 0
          ? await withImages(all.filter((p) => p.category_id != null && bottleCatIds.has(Number(p.category_id))))
          : []
      )
    } catch {
      setPerfumeProducts([])
      setPerfumeBottles([])
      message.error(t('تعذر تحميل منتجات العطور'))
    } finally {
      setPerfumeLoading(false)
    }
  }, [loadAllProducts, withImages])

  useEffect(() => {
    if (scaleOpen) void loadWeightedProducts()
  }, [scaleOpen, loadWeightedProducts])

  useEffect(() => {
    if (perfumeOpen) void loadPerfumeProducts()
  }, [perfumeOpen, loadPerfumeProducts])

  const openScale = useCallback(() => {
    setScaleInitial(null)
    setScaleOpen(true)
  }, [])

  const closeScale = useCallback(() => {
    setScaleOpen(false)
    setScaleInitial(null)
    setTimeout(() => searchRef.current?.focus(), 50)
  }, [])

  const closePerfume = useCallback(() => {
    setPerfumeOpen(false)
    setPerfumeInitial(null)
    setTimeout(() => searchRef.current?.focus(), 50)
  }, [])

  // ── فتح بطاقة الخصم — عبر البطاقة البنفسجية أو F3 ──
  const openInvoiceDiscount = useCallback(() => {
    setDiscountTab('invoice')
    setShowDiscount(true)
  }, [])

  // ── F11: تحويل المنتج المحدد من حبة إلى علبة مباشرة ──
  const toggleToBox = useCallback(async () => {
    if (!selectedKey || !selectedItem) return message.warning(t('اختر منتجاً أولاً'))
    if (selectedItem.unitName !== 'حبة') return message.info(t('المنتج ليس بحدة - لا يمكن التحويل'))
    
    try {
      const full =
        indexRef.current.find((p) => Number(p.id) === Number(selectedItem.productId)) ||
        ((await api.products.get(selectedItem.productId)) as ProductRow)
      if (!isPackProduct(full.unit, full.pack_size, full.piece_price)) {
        return message.info(t('المنتج ليس من نوع علبة/حبة'))
      }
      
      // إزالة سطر الحبات القديم
      cart.removeItem(selectedItem.lineKey)
      
      // إضافة كعلبة (1 علبة مباشرة بسعر العلبة)
      const ok = cart.addPack(full as unknown as Record<string, unknown>, 'pack', 1)
      if (ok) {
        // تحديد المنتج بعد التحويل إلى علبة
        setSelectedKey(makeLineKey(Number(full.id), null, 'علبة'))
        ensureProductImage(full)
        message.success(t('تم التحويل إلى 1 علبة'))
      }
    } catch {
      message.error(t('تعذر التحويل إلى علبة'))
    }
  }, [selectedKey, selectedItem, cart, ensureProductImage])

  // اختصارات لوحة المفاتيح:
  // F1 دخان • F2 ميزان • F3 خصم • F4 إتمام • F5 عطور • F6 الزبون • F7 تعليق • F8 المعلقة
  // F9 مسودة • F10 إلغاء • F11 علبة • F12 إتمام وطباعة • Ctrl+K البحث • Ctrl+/ المساعدة
  useEffect(() => {
    const isModalOpen = () => {
      const wraps = Array.from(document.querySelectorAll<HTMLElement>('.ant-modal-wrap'))
      return wraps.some((w) => {
        const style = window.getComputedStyle(w)
        return style.display !== 'none' && style.visibility !== 'hidden' && w.getBoundingClientRect().width > 0
      })
    }
    const isEditable = (target: EventTarget | null) => {
      const t = target as HTMLElement | null
      if (!t) return false
      const tag = t.tagName
      return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || t.isContentEditable
    }
    const isQtyFocused = () => {
      const active = document.activeElement as HTMLElement | null
      if (!active) return false
      for (const r of qtyRefs.current.values()) {
        const el = r?.nativeElement as HTMLElement | undefined
        if (el && (el === active || el.contains(active))) return true
      }
      return false
    }
    const handler = (e: KeyboardEvent) => {
      // Ctrl+K: تركيز حقل البحث من أي مكان
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        searchRef.current?.focus()
        return
      }
      // Ctrl+/: إظهار/إخفاء لوحة المساعدة
      if ((e.ctrlKey || e.metaKey) && (e.key === '/' || e.key === '?')) {
        e.preventDefault()
        setHelpOpen((v) => !v)
        return
      }
      // لا تعليق/مسودة أثناء تعديل فاتورة قائمة
      if (editingSale && (e.key === 'F7' || e.key === 'F9')) return
      if (!webMode && e.key === 'F7') {
        e.preventDefault()
        holdRef.current(false)
      } else if (e.key === 'F2') {
        // F2: الميزان
        e.preventDefault()
        openScale()
      } else if (e.key === 'F1') {
        // F1: الدخان أو تعديل كمية الحبات للمنتج المحدد
        e.preventDefault()
        void openSmoke()
      } else if (e.key === 'F3') {
        // F3: الخصم
        e.preventDefault()
        openInvoiceDiscount()
      } else if (e.key === 'F4') {
        // F4: إتمام البيع (بيع مباشرة)
        e.preventDefault()
        payRef.current()
      } else if (e.key === 'F5') {
        // F5: العطور
        e.preventDefault()
        openPerfume()
      } else if (e.key === 'F6') {
        // F6: تركيز منتقي الزبون
        e.preventDefault()
        customerSelectRef.current?.focus?.()
      } else if (e.key === 'F8') {
        // F8: الفواتير المعلقة
        e.preventDefault()
        setHeldOpen(true)
      } else if (e.key === 'F9') {
        e.preventDefault()
        holdRef.current(true)
      } else if (e.key === 'F10') {
        // F10: إلغاء البيع
        e.preventDefault()
        handleCancel()
      } else if (e.key === 'F11') {
        // F11: تحويل المنتج المحدد من حبة إلى علبة مباشرة
        e.preventDefault()
        void toggleToBox()
      } else if (!webMode && e.key === 'F12') {
        // F12: إتمام البيع وطباعة الفاتورة (أثناء التعديل: طباعة فقط)
        e.preventDefault()
        printRef.current()
      } else if (e.key === 'Escape') {
        if (isModalOpen()) return // AntD يتولى إغلاق النافذة
        if (isEditable(e.target)) return // دع الحقل النشط يتعامل مع Escape
        e.preventDefault()
        if (heldOpen) { setHeldOpen(false); return }
        if (helpOpen) { setHelpOpen(false); return }
        handleCancel()
      } else if (!isEditable(e.target) && selectedItem) {
        // تعديل سريع للسطر المحدد دون تركيز أي حقل
        if (e.key === '+' || e.key === '=') {
          e.preventDefault()
          const step = selectedItem.isWeighted ? 0.05 : 1
          updateQty(selectedItem.lineKey, Number((selectedItem.quantity + step).toFixed(3)))
        } else if (e.key === '-' || e.key === '_') {
          e.preventDefault()
          const step = selectedItem.isWeighted ? 0.05 : 1
          const min = selectedItem.isWeighted ? 0.001 : 1
          updateQty(selectedItem.lineKey, Math.max(min, Number((selectedItem.quantity - step).toFixed(3))))
        } else if (e.key === 'Delete' || e.key === 'Backspace') {
          e.preventDefault()
          cart.removeItem(selectedItem.lineKey)
        }
      } else if (isQtyFocused() && selectedItem && (e.key === '+' || e.key === '=' || e.key === '-' || e.key === '_')) {
        // داخل حقل كمية السطر: + و - يعدّلان الكمية بدل كتابة رمز غير صالح
        e.preventDefault()
        const step = selectedItem.isWeighted ? 0.05 : 1
        const min = selectedItem.isWeighted ? 0.001 : 1
        const next = e.key === '+' || e.key === '=' ? selectedItem.quantity + step : selectedItem.quantity - step
        updateQty(selectedItem.lineKey, Math.max(min, Number(next.toFixed(3))))
      }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [handleCancel, webMode, openPerfume, openSmoke, openScale, openInvoiceDiscount, toggleToBox, editingSale, heldOpen, helpOpen, selectedItem, updateQty, cart])

  // ── قارئ الباركود يعمل من أي مكان في الشاشة بدون الحاجة للوقوف على حقل البحث ──
  // القارئ يكتب أحرف الباركود بسرعة عالية (أقل من ~60 مللي ثانية بين حرفين) ثم يرسل Enter.
  // نتعقب فقط التسلسلات السريعة (نمط القارئ)، نمنع وصولها لأي حقل آخر حتى لا تُشوّه قيمه،
  // وعند Enter نعالج الكود بنفس منطق حقل البحث: إضافة مباشرة للفاتورة.
  useEffect(() => {
    const GAP_MS = 60
    const MIN_LEN = 4
    const buf = { txt: '', t: 0 }
    const inSearchField = () => {
      const active = document.activeElement as HTMLElement | null
      const el = searchRef.current
      if (!active || !el) return false
      const inner = (el as unknown as { input?: HTMLElement }).input
      return active === (inner as HTMLElement) || (inner as HTMLElement)?.contains?.(active) || active === (el as unknown as HTMLElement)
    }
    const handler = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.altKey || e.metaKey) return
      const now = performance.now()
      if (e.key === 'Enter') {
        const code = buf.txt
        const isScan = buf.t > 0 && now - buf.t <= GAP_MS * 4 && code.length >= MIN_LEN
        buf.txt = ''
        buf.t = 0
        if (!isScan || inSearchField()) return
        e.preventDefault()
        void searchEnterRef.current(code)
        return
      }
      if (e.key.length !== 1) return
      const gap = buf.t ? now - buf.t : Number.POSITIVE_INFINITY
      buf.txt = gap > GAP_MS ? e.key : buf.txt + e.key
      buf.t = now
      // من الحرف الثاني في التسلسل السريع: لا تسمح له بالوصول إلى الحقل النشط
      if (buf.txt.length >= 2 && !inSearchField()) e.preventDefault()
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [])

  const confirmScale = useCallback((
    p: ScaleProduct,
    quantity: number,
    price: number,
    bottle?: ScaleProduct | null
  ): boolean => {
    const baseUnit = String(p.unit || 'kg')
    // الكمية تُدخل بالوحدة الأساسية مباشرة: كغ بفواصل عشرية (0.125 = 125 غ) أو مل
    const entry = quantity
    const ok = cart.addWeighted(p as unknown as Record<string, unknown>, entry)
    if (!ok) return false
    const lineKey = makeLineKey(Number(p.id), null, unitLabel(baseUnit))
    // تحديد المنتج الموزون المضاف
    setSelectedKey(lineKey)
    if (Math.abs(price - Number(p.sale_price ?? 0)) > 1e-9) updatePrice(lineKey, price)
    let bottleAdded = false
    if (bottle) {
      bottleAdded = cart.addProduct(bottle as unknown as Record<string, unknown>)
      if (!bottleAdded) message.error(t('تعذر إضافة الزجاجة «{name}»', { name: bottle.name }))
    }
    ensureProductImage(p as unknown as ProductRow)
    if (bottleAdded && bottle) ensureProductImage(bottle as unknown as ProductRow)
    message.success(
      bottleAdded
        ? t('تمت إضافة {product} + {bottle} إلى الفاتورة', { product: p.name, bottle: bottle?.name ?? '' })
        : t('تمت إضافة {product} إلى الفاتورة', { product: p.name })
    )
    setTimeout(() => searchRef.current?.focus(), 50)
    return true
  }, [cart, updatePrice, ensureProductImage])

  const selectedLineBase = selectedItem ? selectedItem.quantity * selectedItem.unitPrice : 0
  const selectedLineDisc = selectedItem ? calcDiscount(selectedLineBase, selectedItem.discountType, selectedItem.discountValue) : 0

  return (
    /*
     * اتجاه صفحة المبيعات ثابت دائماً RTL مهما كانت لغة الواجهة.
     * السبب: تخطيط الشاشة (لوحة العمليات يميناً، الفاتورة وسطاً، صور المنتجات يساراً)
     * مبني على الشبكة بترتيب عربي. تغيير اللغة إلى الفرنسية يجب أن يغيّر النصوص فقط
     * دون قلب الأعمدة أو الأشرطة — لذلك لا نربط dir بلغة البرنامج هنا.
     */
    <div className="psc" dir="rtl">
      {/* ── شريط تعديل فاتورة قائمة ── */}
      {editSaleId && (
        <div className="psc-editbar">
          <span className="psc-editbar-text">
            <UndoOutlined />
            {editingSale
              ? <> {t('تعديل الفاتورة')} <b>{editingSale.invoice_number}</b> — {t('غيّر الكميات (اكتب 0 لحذف صنف) ثم اضغط «حفظ التعديل»')}</>
              : ` ${t('جارٍ تحميل الفاتورة للتعديل…')}`}
          </span>
          <button
            className="psc-editbar-cancel"
            onClick={handleCancel}
            disabled={editLoading}
            title={t('إغلاق دون حفظ')}
          >
            {t('إلغاء التعديل')}
          </button>
        </div>
      )}

      {/* ── الشريط العلوي الداكن ── */}
      <header className="psc-top">
        <div className="psc-cust">
          <div className="psc-cust-row">
            <label>{t('زبون الفاتورة')}</label>
            <Select
              ref={customerSelectRef}
              value={cart.customerId}
              onChange={(v) => cart.setCustomer(v)}
              options={customers.map((c) => ({ value: c.id, label: c.name }))}
              showSearch
              optionFilterProp="label"
              size="small"
              className="psc-cust-select"
              suffixIcon={<UserOutlined />}
            />
            <button
              className="psc-cust-add"
              type="button"
              title={t('إضافة زبون جديد')}
              onClick={openAddCustomer}
            >
              <PlusOutlined />
            </button>
          </div>
          <div className="psc-cust-row">
            <label>{t('دين الزبون')}</label>
            <b className="psc-cust-debt">{fmt(Number(customerDebt))} {t('د.ج')}</b>
          </div>
        </div>
        <div className="psc-grand" dir="ltr">{fmt(grand)} <small>{t('د.ج')}</small></div>
        <div className="psc-topbtns">
          {isStandalonePos() && <ZoomControl tone="dark" />}
          <span className={`psc-conn ${isConnected ? 'on' : 'off'}`} title={isConnected ? t('متصل') : t('غير متصل')} />
          {!isStandalonePos() && !webMode && <button className="psc-topbtn" title={t('الإعدادات')} onClick={() => void openSettingsWindow(navigate)}><SettingOutlined /></button>}
        </div>
      </header>

      {/* ── شريط البحث: تعليق/إتمام/طباعة فوق الجانبي اليمين — دخان/ميزان/خصم/عطور على اليسار ── */}
      <div className="psc-fkeys">
        <div className="psc-fkeys-pair psc-fkeys-quad">
          <button className="psc-fkey" onClick={() => handleHold(false)} disabled={!!editingSale} title={editingSale ? t('لا يمكن تعليق فاتورة قيد التعديل') : t('تعليق الفاتورة الحالية')}>{!webMode && <b>F7</b>} {t('تعليق')}</button>
          <button className="psc-fkey go" onClick={handlePay} disabled={paying} title={editingSale ? t('حفظ تعديل الفاتورة') : t('إتمام البيع')}>{!webMode && <b>F4</b>} {paying ? t('جارٍ الحفظ…') : editingSale ? t('حفظ التعديل') : t('إتمام')}</button>
          <button className="psc-fkey" onClick={handlePrint} title={editingSale ? t('طباعة الفاتورة') : t('إتمام البيع وطباعة الفاتورة')}>{!webMode && <b>F12</b>} <PrinterOutlined className="psc-fkey-ico" /></button>
          <button className="psc-fkey" onClick={() => void toggleToBox()} title={t('بيع بالعلبة (F11)')}>{!webMode && <b>F11</b>} <span className="psc-fkey-ico" role="img" aria-label={t('علبة')}>📦</span></button>
        </div>
        <div className="psc-sugg-wrap">
          <div className="psc-scan-row">
            <Input
              ref={searchRef}
              value={search}
              onChange={(e) => { setSearch(e.target.value); setSuggOpen(true); setSuggActive(-1) }}
              onPressEnter={() => {
                const active = suggActive >= 0 ? suggestions[suggActive] : undefined
                if (active) pickSuggestion(active)
                else void handleSearchEnter(search)
              }}
              onKeyDown={(e) => {
                if (e.key === 'ArrowDown') {
                  if (!suggestions.length) return
                  e.preventDefault()
                  setSuggOpen(true)
                  setSuggActive((i) => (i + 1) % suggestions.length)
                } else if (e.key === 'ArrowUp') {
                  if (!suggestions.length) return
                  e.preventDefault()
                  setSuggOpen(true)
                  setSuggActive((i) => (i <= 0 ? suggestions.length - 1 : i - 1))
                } else if (e.key === 'Escape') {
                  e.stopPropagation()
                  setSuggOpen(false)
                  setSuggActive(-1)
                }
              }}
              onFocus={() => setSuggOpen(true)}
              onBlur={() => setTimeout(() => setSuggOpen(false), 150)}
              placeholder={indexReady ? t('بحث فوري باسم المنتج أو الباركود...') : t('بحث باسم المنتج أو الباركود...')}
              title={indexReady ? t('البحث فوري من الذاكرة — بدون انتظار') : t('جارٍ تجهيز الفهرس للبحث الفوري…')}
              suffix={<SearchOutlined style={{ color: 'rgb(154, 165, 177)' }} />}
              allowClear
              className="psc-search"
            />
            <CameraScanCard
              continuous
              onDetected={handleCameraScan}
              label={t('مسح')}
              title={t('مسح باركود المنتج بالكاميرا')}
            />
          </div>
          {suggOpen && suggestions.length > 0 && (
            <div className="psc-sugg-list">
              {suggestions.map((p, idx) => (
                <button
                  key={p.id}
                  className={`psc-sugg-item${suggActive === idx ? ' active' : ''}`}
                  onMouseEnter={() => setSuggActive(idx)}
                  onMouseDown={(e) => { e.preventDefault(); pickSuggestion(p) }}
                >
                  <span className="psc-sugg-name">{p.name}</span>
                  <span className="psc-sugg-qty">{t('الكمية: {qty}', { qty: formatStockByUnit(Number(p.quantity ?? 0), p.unit, p.pack_size) })}</span>
                  <b className="psc-sugg-price">{fmt(Number(p.sale_price ?? 0))}</b>
                </button>
              ))}
            </div>
          )}
        </div>
        <div className="psc-fkeys-pair psc-fkeys-quad">
          <button className="psc-fkey" onClick={openSmoke} aria-label={t('الدخان')}>{!webMode && <b>F1</b>} <span className="psc-fkey-ico" role="img" aria-hidden="true">🚬</span></button>
          <button className="psc-fkey" onClick={openScale} title={t('الميزان')}>{!webMode && <b>F2</b>} <span className="psc-fkey-ico" role="img" aria-label={t('ميزان')}>⚖️</span></button>
          <button className="psc-fkey" onClick={openInvoiceDiscount} title={t('الخصم')}>{!webMode && <b>F3</b>} <PercentageOutlined className="psc-fkey-ico" /></button>
          <button className="psc-fkey" onClick={openPerfume} title={t('العطور')} aria-label={t('العطور')}>{!webMode && <b>F5</b>} <span className="psc-fkey-ico" role="img" aria-label={t('عطور')}>🧴</span></button>
        </div>
      </div>

      <div className="psc-main">
        {/* ── لوحة العمليات ── */}
        <aside className="psc-ops">
          <div className="psc-op-duo">
            <button className="psc-op violet" onClick={openInvoiceDiscount} title={t('اختصار: F3')}>
              <PercentageOutlined /> {t('الخصم')}
            </button>
            <button className="psc-op orange deep" onClick={() => (editingSale ? handleCancel() : navigate('/returns'))}>
              <UndoOutlined /> {t('مرتجع')} ( )
            </button>
          </div>
          <button className="psc-op red" onClick={handleCancel}>
            <CloseOutlined /> {editingSale ? t('إلغاء التعديل') : t('إلغاء البيع')}
          </button>

          {held.length > 0 && (
            <div className="psc-held">
              {held.slice(0, 4).map((h) => (
                <button key={h.id} className="psc-held-chip" onClick={() => resumeHeld(h)}>
                  <span>{fmt(h.total_amount)}</span>
                  <small>#{h.id}</small>
                </button>
              ))}
            </div>
          )}

          <div className="psc-sumbox">
            <div className="psc-sumrow disc">
              <span>{t('خصم المنتجات')}</span><b>{fmt(productDiscountTotal)}</b>
            </div>
            <div className="psc-sumrow disc">
              <span>{t('خصم الفاتورة')}</span><b>{fmt(invDisc)}</b>
            </div>
            {extraAmount > 0 && (
              <div className="psc-sumrow">
                <span>{cart.extraLabel || t('مبلغ إضافي')}</span><b>{fmt(extraAmount)}</b>
              </div>
            )}
            <div className="psc-sumrow grand"><span>{t('إجمالي الفاتورة')}</span><b dir="ltr">{fmt(grand)} <small>{t('د.ج')}</small></b></div>
          </div>

          <div className="psc-paybox">
            <div className="psc-paymethods">
              <button className={payMethod === 'cash' ? 'active-cash' : ''} onClick={() => choosePayMethod('cash')} disabled={!!editingSale}>
                <DollarOutlined /> {t('نقداً')}
              </button>
              <button className={payMethod === 'debt' ? 'active-debt' : ''} onClick={() => { setCustomerModalForDebt(true); setShowCustomer(true) }} disabled={!!editingSale}>
                <UserOutlined /> {t('دين')}
              </button>
            </div>
            {payMethod === 'debt' && <div className="psc-paycust">{customerName}</div>}
            {payMethod !== 'debt' && (
              <>
                <div className="psc-payrow">
                  <label>{t('المستلم')}</label>
                  <InputNumber
                    ref={paidInputRef}
                    value={paidAmount}
                    onChange={(v) => {
                      paidTouchedRef.current = true
                      setPaidAmount(Math.max(0, Number(v) || 0))
                    }}
                    min={0}
                    size="small"
                    style={{ width: '100%' }}
                    disabled={grand <= 0}
                    title={editingSale ? t('عدّل المبلغ المستلم بعد التعديل — يُحفظ مع الفاتورة') : undefined}
                  />
                </div>
                {change > 0 && grand > 0 && (
                  <div className="psc-payrow change" title={t('المبلغ الذي يرجعه الكاشير للزبون نقدًا')}>
                    <label>{t('الباقي للزبون')}</label>
                    <b>{fmt(change)}</b>
                  </div>
                )}
                {editRefund > 0 && (
                  <div className="psc-payrow change" title={t('يُرجَع للزبون نقداً لأن إجمالي الفاتورة نقص بعد التعديل')}>
                    <label>{t('سيُرجع للزبون')}</label>
                    <b>{fmt(editRefund)}</b>
                  </div>
                )}
                <button
                  className={`psc-split-toggle${splitPay ? ' on' : ''}`}
                  onClick={() => setSplitPay((v) => !v)}
                  title={t('جزء نقدي والباقي دين على الزبون')}
                  disabled={!!editingSale}
                >
                  🧾 {t('تقسيم الدفع')} {splitPay ? t('(مفعّل)') : ''}
                </button>
                {remaining > 0 && grand > 0 && (
                  <>
                    <div className="psc-payrow split-debt" title={t('يُسجل دينًا على الزبون عند الإتمام')}>
                      <label>{t('على الحساب (دين)')}</label>
                      <b>{fmt(remaining)}</b>
                    </div>
                    <button className="psc-split-cust" onClick={() => { setCustomerModalForDebt(false); setShowCustomer(true) }} title={t('اختيار الزبون للدين')}>
                      <UserOutlined /> {cart.customerId === DEFAULT_CUSTOMER_ID ? t('اختر الزبون للدين') : customerName}
                    </button>
                  </>
                )}
              </>
            )}
          </div>
        </aside>

        {/* ── الوسط: الفاتورة ── */}
        <section className="psc-inv">
          <div className="psc-table-wrap">
          <table className="psc-table">
            <thead>
              <tr>
                <th style={{ width: 34 }}></th>
                <th>{t('المنتج')}</th>
                <th style={{ width: 52 }}>{t('الوحدة')}</th>
                <th style={{ width: 84 }}>{t('الكمية')}</th>
                <th style={{ width: 92 }}>{t('سعر البيع')}</th>
                <th style={{ width: 84 }}>{t('الخصم')}</th>
                <th style={{ width: 92 }}>{t('الإجمالي')}</th>
              </tr>
            </thead>
            <tbody>
              {cart.items.length === 0 ? (
                <tr>
                  <td colSpan={7} className="psc-empty">
                    {editingSale
                      ? t('كل الأصناف محذوفة — اضغط «حفظ التعديل» لإرجاع الفاتورة بالكامل')
                      : t('الفاتورة فارغة — ابحث وأضف منتجات')}
                  </td>
                </tr>
              ) : (
                cart.items.map((it) => {
                  const base = it.quantity * it.unitPrice
                  const lineDisc = calcDiscount(base, it.discountType, it.discountValue)
                  const lineTotal = Math.max(0, base - lineDisc)
                  return (
                  <tr
                    key={it.lineKey}
                    className={selectedKey === it.lineKey ? 'selected' : ''}
                    onClick={() => {
                      setSelectedKey(it.lineKey)
                      // تركيز حقل الكمية مباشرة: اكتب الرقم فيُستبدل بالكامل
                      setTimeout(() => {
                        const el = qtyRefs.current.get(it.lineKey)
                        el?.focus?.()
                        el?.nativeElement?.select?.()
                      }, 0)
                    }}
                  >
                    <td>
                      <button
                        className="psc-del"
                        title={t('حذف')}
                        onClick={(e) => {
                          e.stopPropagation()
                          cart.removeItem(it.lineKey)
                        }}
                      >
                        <CloseOutlined />
                      </button>
                    </td>
                    <td className="psc-pname">
                      <span>{it.name}</span>
                      {it.isWeighted && <small style={{ color: '#64748b' }}> {t('(وزني)')}</small>}
                    </td>
                    <td className="psc-num">{t(it.unitName) || unitName(it.unit)}</td>
                    <td onClick={(e) => e.stopPropagation()}>
                      <InputNumber
                        ref={(r) => {
                          if (r) qtyRefs.current.set(it.lineKey, r)
                          else qtyRefs.current.delete(it.lineKey)
                        }}
                        value={it.quantity}
                        min={editingSale ? 0 : (it.isWeighted ? 0.001 : 1)}
                        step={it.isWeighted ? 0.05 : 1}
                        precision={it.isWeighted ? 3 : 0}
                        size="small"
                        style={{ width: '100%' }}
                        title={editingSale ? t('اكتب 0 لحذف الصنف من الفاتورة (إرجاعه بالكامل)') : undefined}
                        onPressEnter={() => searchRef.current?.focus()}
                        onChange={(v) => {
                          const q = Number(v)
                          // أثناء التعديل: الكمية 0 تعني حذف الصنف/إرجاعه بالكامل
                          if (q === 0) {
                            if (editingSale) cart.removeItem(it.lineKey)
                            return
                          }
                          if (q > 0) updateQty(it.lineKey, q)
                        }}
                      />
                    </td>
                    <td className="psc-num bold">{fmt(Number(it.unitPrice) || 0)}</td>
                    <td className="psc-num">
                      {fmt(lineDisc)}
                    </td>
                    <td className="psc-num bold">{fmt(lineTotal)}</td>
                  </tr>
                  )
                })
              )}
            </tbody>
          </table>
          </div>

          <div className="psc-mcart-list">
            {cart.items.length === 0 ? (
              <div className="psc-mcart-empty">
                {editingSale
                  ? t('كل الأصناف محذوفة — اضغط «حفظ التعديل» لإرجاع الفاتورة بالكامل')
                  : t('الفاتورة فارغة — ابحث وأضف منتجات')}
              </div>
            ) : (
              cart.items.map((it) => {
                const base = it.quantity * it.unitPrice
                const lineDisc = calcDiscount(base, it.discountType, it.discountValue)
                const lineTotal = Math.max(0, base - lineDisc)
                const step = it.isWeighted ? 0.05 : 1
                const min = it.isWeighted ? 0.001 : 1
                return (
                  <div
                    key={it.lineKey}
                    className={`psc-mcart${selectedKey === it.lineKey ? ' sel' : ''}`}
                    onClick={() => setSelectedKey(it.lineKey)}
                  >
                    <div className="psc-mcart-top">
                      <button
                        className="psc-mcart-del"
                        aria-label={t('حذف الصنف')}
                        onClick={(e) => { e.stopPropagation(); cart.removeItem(it.lineKey) }}
                      >
                        <CloseOutlined />
                      </button>
                      <span className="psc-mcart-name">
                        {it.name}
                        {it.isWeighted && <small> {t('(وزني)')}</small>}
                      </span>
                    </div>
                    <div className="psc-mcart-bottom">
                      <div className="psc-mcart-meta">
                        <span>{t(it.unitName) || unitName(it.unit)}</span>
                        <span>{fmt(Number(it.unitPrice) || 0)} {t('د.ج')}</span>
                        {lineDisc > 0 && <span className="psc-mcart-disc">{t('خصم {amount}', { amount: fmt(lineDisc) })}</span>}
                      </div>
                      <div className="psc-mcart-side">
                        <div className="psc-mcart-qty" onClick={(e) => e.stopPropagation()}>
                          <button
                            type="button"
                            aria-label={t('تقليل الكمية')}
                            onClick={() => updateQty(it.lineKey, Math.max(min, Number((it.quantity - step).toFixed(3))))}
                          >
                            −
                          </button>
                          <b>{fmtQty(it.quantity)}</b>
                          <button
                            type="button"
                            aria-label={t('زيادة الكمية')}
                            onClick={() => updateQty(it.lineKey, Number((it.quantity + step).toFixed(3)))}
                          >
                            +
                          </button>
                        </div>
                        <b className="psc-mcart-total">{fmt(lineTotal)}</b>
                      </div>
                    </div>
                  </div>
                )
              })
            )}
          </div>
        </section>

        {/* ── العمود: صور منتجات الفاتورة فقط (صورة + اسم + سعر) ── */}
        <aside className="psc-prods">
          <div className="psc-grid">
            {cart.items.length === 0 ? (
              <div className="psc-grid-empty">{t('لا أصناف في الفاتورة — أضف بالبحث أو الباركود')}</div>
            ) : (
              cart.items.map((it) => {
                const pRow = products.find((p) => p.id === it.productId)
                const img = it.imagePath || pRow?.image_path
                const imgOnly = imgOnlyIds.includes(it.productId)
                const qty = Number(it.quantity) || 0
                // المنتجات الموزونة/الحجمية (ميزان/عطور): الصورة فقط بدون شارة الكمية
                const weighty = pRow ? isWeightUnit(pRow.unit) : false
                // بطاقة واحدة لكل صنف مهما كانت الكمية — الكمية تظهر كشارة على الصورة
                return (
                  <button key={it.lineKey} className={`psc-card${selectedKey === it.lineKey ? ' sel' : ''}`} onClick={() => setSelectedKey(it.lineKey)} title={t('تحديد السطر في الفاتورة')}>
                    <span className="psc-card-img">
                      {img ? (
                        <img src={img} alt={it.name} />
                      ) : (
                        <span className="psc-card-emoji">🛍️</span>
                      )}
                      {!weighty && <span className="psc-card-qty" dir="ltr">×{fmtQty(qty)}</span>}
                    </span>
                    {!imgOnly && <span className="psc-card-name">{it.name} — {t(it.unitName)}</span>}
                    {!imgOnly && <span className="psc-card-price">{t('د.ج')} {fmt(Number(it.unitPrice) || 0)}</span>}
                  </button>
                )
              })
            )}
          </div>
        </aside>
      </div>

      {/* ── بطاقة الإجراءات في الأسفل: تعليق + طباعة + الدرج ── */}
      <div className="psc-actionsbar">
        <span className="psc-actions-title">{t('إجراءات')}</span>
        <div className="psc-actions-group">
          <button className="psc-abtn" onClick={() => void toggleFullscreen()} title={t('تفعيل / إلغاء ملء الشاشة')}><FullscreenOutlined /> {t('ملء الشاشة')}</button>
          {!webMode && <button className="psc-abtn" onClick={handleOpenDrawer}><PlusOutlined /> {t('الدرج')}</button>}
          <button className="psc-abtn" onClick={() => setHelpOpen(true)} title={t('اختصارات لوحة المفاتيح (Ctrl+/)')}>
            ⌨️ {t('الاختصارات')}
          </button>
        </div>
      </div>

      {/* ── شريط الدفع السفلي للهاتف ── */}
      <div className="psc-mobilebar">
        <div className="psc-mobilebar-total">
          <small>{t('الإجمالي')}</small>
          <b dir="ltr">{fmt(grand)} <small>{t('د.ج')}</small></b>
        </div>
        <button type="button" className="psc-mobilebar-hold" onClick={() => handleHold(false)}>
          <PauseCircleOutlined /> {t('تعليق')}
        </button>
        <button type="button" className="psc-mobilebar-pay" onClick={handlePay} disabled={paying}>
          <DollarOutlined /> {paying ? t('جارٍ الحفظ…') : t('إتمام')}
        </button>
      </div>

      {/* ── نوافذ منبثقة ── */}
      <Modal
        title={t('الخصم — الفاتورة والمنتج')}
        open={showDiscount}
        onOk={() => {
          // صوت نجاح عند تطبيق الخصم على الفاتورة
          playSuccessSound()
          setShowDiscount(false)
        }}
        onCancel={() => setShowDiscount(false)}
        okText={t('تطبيق')}
        cancelText={t('إغلاق')}
        okButtonProps={{ style: { background: '#4169e1', borderColor: '#4169e1' } }}
        width={480}
      >
        <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
          <button
            onClick={() => setDiscountTab('invoice')}
            style={{
              flex: 1, padding: '6px 0', borderRadius: 6, cursor: 'pointer',
              border: '1px solid #d9d9d9',
              background: discountTab === 'invoice' ? '#4169e1' : '#fff',
              color: discountTab === 'invoice' ? '#fff' : '#000',
            }}
          >
            {t('خصم الفاتورة')}
          </button>
          <button
            onClick={() => setDiscountTab('product')}
            style={{
              flex: 1, padding: '6px 0', borderRadius: 6, cursor: 'pointer',
              border: '1px solid #d9d9d9',
              background: discountTab === 'product' ? '#4169e1' : '#fff',
              color: discountTab === 'product' ? '#fff' : '#000',
            }}
          >
            {t('خصم المنتج')}
          </button>
        </div>

        {discountTab === 'invoice' ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ fontWeight: 700, fontSize: 13 }}>{t('مبلغ ثابت (د.ج)')}</div>
            <InputNumber
              autoFocus
              value={invoiceDiscountVal}
              onChange={(v) => { setInvoiceDiscountVal(v ?? undefined); setInvoiceDiscountType('amount') }}
              onPressEnter={() => {
                playSuccessSound()
                setShowDiscount(false)
              }}
              style={{ width: '100%' }}
              placeholder={t('قيمة الخصم بالمبلغ')}
              min={0}
              addonAfter={t('د.ج')}
            />
            <div style={{ background: '#f5f5f5', padding: 8, borderRadius: 6 }}>
              <div>{t('المجموع بعد خصم المنتجات:')} <b>{fmt(total)}</b> {t('د.ج')}</div>
              <div>{t('خصم الفاتورة:')} <b>-{fmt(invDisc)}</b> {t('د.ج')}</div>
              <div>{t('الصافي بعد الخصم:')} <b>{fmt(final)}</b> {t('د.ج')}</div>
            </div>
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {!selectedItem ? (
              <div>{t('اختر منتجاً من الفاتورة أولاً — اضغط على سطر المنتج ثم أعد فتح الخصم.')}</div>
            ) : (
              <>
                <div style={{ fontWeight: 700 }}>{selectedItem.name} — {t('الأساس:')} {fmt(selectedLineBase)} {t('د.ج')}</div>
                <div style={{ fontWeight: 700, fontSize: 13 }}>{t('مبلغ ثابت (د.ج)')}</div>
                <InputNumber
                  autoFocus
                  value={selectedItem.discountValue}
                  onChange={(v) => updateDiscount(selectedItem.lineKey, 'amount', v ?? undefined)}
                  onPressEnter={() => {
                    playSuccessSound()
                    setShowDiscount(false)
                  }}
                  style={{ width: '100%' }}
                  placeholder={t('قيمة خصم المنتج بالمبلغ')}
                  min={0}
                  addonAfter={t('د.ج')}
                />
                <div style={{ background: '#f5f5f5', padding: 8, borderRadius: 6 }}>
                  <div>{t('خصم هذا المنتج:')} <b>-{fmt(selectedLineDisc)}</b> {t('د.ج')}</div>
                  <div>{t('إجمالي السطر بعد الخصم:')} <b>{fmt(Math.max(0, selectedLineBase - selectedLineDisc))}</b> {t('د.ج')}</div>
                  <div>{t('إجمالي الفاتورة الصافي:')} <b>{fmt(final)}</b> {t('د.ج')}</div>
                </div>
                <button
                  onClick={() => updateDiscount(selectedItem.lineKey, undefined, undefined)}
                  style={{ padding: '4px 0', borderRadius: 6, border: '1px solid #d9d9d9', background: '#fff', cursor: 'pointer' }}
                >
                  {t('مسح خصم المنتج')}
                </button>
              </>
            )}
          </div>
        )}
      </Modal>

      <Modal
        title={customerModalForDebt ? t('اختيار الزبون للدين') : t('اختيار زبون للدفع الجزئي')}
        open={showCustomer}
        onOk={() => {
          if (cart.customerId === DEFAULT_CUSTOMER_ID) {
            message.warning(t('اختر الزبون أولاً'))
            return
          }
          if (customerModalForDebt) {
            // إن كان الكاشير قد كتب مبلغاً جزئياً بالفعل: نحتفظ به ونضع الباقي ديناً.
            // وإلا (المبلغ كامل أو لم يُعدَّل) فالزر يعني «دين كامل».
            const isPartial = paidTouchedRef.current && paidAmount > 0 && paidAmount < grand
            if (isPartial) setPayMethod('cash')
            else choosePayMethod('debt')
          }
          setShowCustomer(false)
        }}
        onCancel={() => setShowCustomer(false)}
        okText={t('تأكيد الدين')}
        cancelText={t('إلغاء')}
        okButtonProps={{ style: { background: '#4169e1', borderColor: '#4169e1' } }}
      >
        <Select
          value={cart.customerId}
          onChange={(v) => cart.setCustomer(v)}
          options={customers.map((c) => ({ value: c.id, label: c.name }))}
          style={{ width: '100%' }}
          showSearch
          optionFilterProp="label"
          size="large"
          placeholder={t('ابحث عن الزبون...')}
        />
        <div style={{ marginTop: 12, paddingTop: 12, borderTop: '1px solid #eef2f7' }}>
          <div style={{ fontSize: 12, color: '#64748b', marginBottom: 8 }}>{t('الزبون جديد وليس مسجّلاً؟ أضفه هنا مباشرة:')}</div>
          <Button block size="large" icon={<PlusOutlined />} onClick={openAddCustomer} style={{ borderStyle: 'dashed' }}>
            {t('إضافة زبون جديد')}
          </Button>
        </div>
      </Modal>

      {/* نموذج إضافة زبون — مطابق لقسم الزبائن (الاسم/الهاتف/العنوان) */}
      <Modal
        title={t('إضافة زبون')}
        open={custOpen}
        onOk={() => void saveCustomer()}
        onCancel={() => { setCustOpen(false); custForm.resetFields() }}
        okText={t('حفظ')}
        cancelText={t('إلغاء')}
        confirmLoading={custSaving}
        okButtonProps={{ style: { background: '#4169e1', borderColor: '#4169e1' } }}
      >
        <Form form={custForm} layout="vertical" preserve={false}>
          <Form.Item name="name" label={t('الاسم')} rules={[{ required: true, message: t('اسم الزبون مطلوب') }]} normalize={lettersOnly}>
            <Input placeholder={t('اسم الزبون')} autoFocus />
          </Form.Item>
          <Form.Item name="phone" label={t('الهاتف')} normalize={digitsOnly}>
            <Input placeholder={t('اختياري')} dir="ltr" />
          </Form.Item>
          <Form.Item name="address" label={t('العنوان')}>
            <Input placeholder={t('اختياري')} />
          </Form.Item>
        </Form>
      </Modal>

      {/* تعديل عدد الحبات لمنتجات العلبة — F1 */}
      <Modal
        title={t('تعديل عدد الحبات')}
        open={!!packPick}
        onCancel={() => { setPackPick(null); setPackFromLine(null) }}
        footer={null}
        width={480}
        centered
        className="psc-packpick"
        destroyOnClose
      >
        {packPick && (() => {
          const size = Math.max(1, Math.round(Number(packPick.pack_size) || 1))
          const packPrice = Number(packPick.sale_price ?? 0)
          const piecePrice = Number(packPick.piece_price ?? 0) || packPrice / size
          const stock = Number(packPick.quantity ?? 0)
          const maxPieces = Math.max(0, Math.floor(stock))
          const pieceDisabled = maxPieces < 1
          return (
            <div className="psc-packpick-body">
              {/* بطاقة المنتج: الصورة + الاسم + المخزون المتاح */}
              <div className="psc-packpick-product">
                <div className="psc-packpick-thumb">
                  {packPick.image_path ? (
                    <img src={packPick.image_path} alt={packPick.name} />
                  ) : (
                    <span className="psc-packpick-thumb-emoji">🛍️</span>
                  )}
                </div>
                <div className="psc-packpick-product-main">
                  <div className="psc-packpick-name">{packPick.name}</div>
                  <div className="psc-packpick-stock">
                    <span className="psc-packpick-stock-ico">📦</span>
                    <span>{t('المخزون المتاح:')} <b>{formatPackStock(stock, size)}</b></span>
                  </div>
                </div>
              </div>

              {/* تعديل عدد الحبات فقط */}
              <div
                className={`psc-unitcard piece${pieceDisabled ? ' disabled' : ''}`}
                role="button"
                tabIndex={pieceDisabled ? -1 : 0}
                aria-disabled={pieceDisabled}
                onClick={() => { if (!pieceDisabled) confirmPack('piece') }}
                onKeyDown={(e) => {
                  // لا نكرر التأكيد عند الضغط على Enter داخل حقل العدد (له معالجه الخاص)
                  if (e.target !== e.currentTarget) return
                  if (!pieceDisabled && (e.key === 'Enter' || e.key === ' ')) {
                    e.preventDefault()
                    confirmPack('piece')
                  }
                }}
              >
                <div className="psc-unitcard-price">
                  <b>{fmt(piecePrice)} {t('د.ج')}</b>
                  <span>{t('سعر الحبة الواحدة')}</span>
                </div>
                <div className="psc-unitcard-main">
                  <div className="psc-unitcard-title">{t('تعديل عدد الحبات')}</div>
                  <div className="psc-unitcard-sub">{t('اختر عدد الحبات ثم اضغط للتأكيد')}</div>
                </div>
                <div className="psc-unitcard-ico">🚬</div>
                <div className="psc-unitcard-qtyrow">
                  <span className="psc-unitcard-qtylbl">
                    {t('عدد الحبات')} <span className="psc-unitcard-qtylbl-ico">🚬</span>
                  </span>
                  <div className="psc-unitcard-qty" onClick={(e) => e.stopPropagation()}>
                    <button
                      type="button"
                      className="psc-unitcard-step"
                      aria-label={t('إنقاص عدد الحبات')}
                      disabled={pieceQty <= 1}
                      onClick={() => setPieceQty((q) => Math.max(1, q - 1))}
                    >
                      −
                    </button>
                    <InputNumber
                      autoFocus
                      className="psc-unitcard-num"
                      min={1}
                      max={Math.max(1, maxPieces)}
                      precision={0}
                      controls={false}
                      value={pieceQty}
                      onChange={(v) => setPieceQty(Math.min(Math.max(1, Math.floor(Number(v) || 1)), Math.max(1, maxPieces)))}
                      onPressEnter={(e) => {
                        e.stopPropagation()
                        confirmPack('piece')
                      }}
                    />
                    <button
                      type="button"
                      className="psc-unitcard-step"
                      aria-label={t('زيادة عدد الحبات')}
                      disabled={pieceQty >= Math.max(1, maxPieces)}
                      onClick={() => setPieceQty((q) => Math.min(Math.max(1, maxPieces), q + 1))}
                    >
                      +
                    </button>
                  </div>
                </div>
              </div>

              <div className="psc-packpick-hint">💡 {t('للتحويل إلى علبة: اضغط F11 على المنتج في الفاتورة')}</div>
            </div>
          )
        })()}
      </Modal>

      {/* بطاقة الدخان F1: اختيار منتج العلبة ثم فتح نافذة اختيار الوحدة */}
      <Modal
        title={`🚬 ${t('الدخان')}`}
        open={smokeOpen}
        onCancel={() => setSmokeOpen(false)}
        footer={null}
        width={640}
        centered
        className="psc-packpick psc-smoke"
        destroyOnClose
      >
        <div className="psc-smoke-body">
          <Input
            autoFocus
            value={smokeQuery}
            onChange={(e) => setSmokeQuery(e.target.value)}
            onPressEnter={() => {
              if (smokeFiltered.length === 1) chooseSmoke(smokeFiltered[0])
            }}
            placeholder={t('ابحث باسم المنتج أو الباركود...')}
            allowClear
            className="psc-smoke-search"
          />
          {smokeLoading ? (
            <div className="psc-smoke-empty">{t('جارٍ تحميل منتجات الدخان…')}</div>
          ) : smokeProducts.length === 0 ? (
            <div className="psc-smoke-empty">{t('لا توجد منتجات في قسم السجائر')}</div>
          ) : smokeFiltered.length === 0 ? (
            <div className="psc-smoke-empty">{t('لا توجد منتجات مطابقة للبحث')}</div>
          ) : (
            <>
              <div className="psc-smoke-list">
                {smokeFiltered.map((p) => {
                  const size = Math.max(1, Math.round(Number(p.pack_size) || 1))
                  const isPack = isPackProduct(p.unit, p.pack_size, p.piece_price)
                  return (
                    <button
                      key={p.id}
                      type="button"
                      className="psc-smoke-item"
                      onClick={() => chooseSmoke(p)}
                    >
                      <span className="psc-smoke-thumb">
                        {p.image_path ? <img src={p.image_path} alt={p.name} /> : <span>🚬</span>}
                      </span>
                      <span className="psc-smoke-main">
                        <b>{p.name}</b>
                        <small>
                          {t('المخزون:')} {isPack ? formatPackStock(Number(p.quantity ?? 0), size) : fmtQty(Number(p.quantity ?? 0))}
                        </small>
                      </span>
                      <span className="psc-smoke-price">
                        <b>{fmt(Number(p.sale_price ?? 0))} {t('د.ج')}</b>
                        <small>{isPack ? t('سعر العلبة') : t('سعر البيع')}</small>
                      </span>
                    </button>
                  )
                })}
              </div>
            </>
          )}
        </div>
      </Modal>

      <ScaleDialog
        open={scaleOpen}
        products={scaleProducts}
        loading={scaleLoading}
        initialProduct={scaleInitial}
        mode="scale"
        onClose={closeScale}
        onConfirm={confirmScale}
      />

      <ScaleDialog
        open={perfumeOpen}
        products={perfumeProducts}
        loading={perfumeLoading}
        initialProduct={perfumeInitial}
        mode="perfume"
        bottleProducts={perfumeBottles}
        onClose={closePerfume}
        onConfirm={confirmScale}
      />

      {/* الفواتير المعلقة — F8 */}
      <Modal
        title={t('الفواتير المعلقة (F8)')}
        open={heldOpen}
        onCancel={() => setHeldOpen(false)}
        footer={null}
        width={520}
      >
        {held.length === 0 ? (
          <div style={{ textAlign: 'center', color: '#64748b', padding: 20 }}>{t('لا توجد فواتير معلقة')}</div>
        ) : (
          <div className="psc-held-modal-list">
            {held.map((h) => (
              <button
                key={h.id}
                type="button"
                className="psc-held-modal-row"
                onClick={() => { setHeldOpen(false); void resumeHeld(h) }}
              >
                <span className="psc-held-modal-id">#{h.id}</span>
                <b className="psc-held-modal-total">{fmt(Number(h.total_amount) || 0)} {t('د.ج')}</b>
                <small className="psc-held-modal-date">
                  {h.created_at ? new Date(h.created_at).toLocaleString('ar-DZ') : ''}
                </small>
              </button>
            ))}
          </div>
        )}
      </Modal>

      {/* لوحة الاختصارات — Ctrl+/ */}
      <Modal
        title={t('اختصارات لوحة المفاتيح')}
        open={helpOpen}
        onCancel={() => setHelpOpen(false)}
        footer={null}
        width={620}
      >
        <div className="psc-help-grid">
          {[
            ['F1', t('الدخان / تعديل كمية الحبات')],
            ['F2', t('الميزان')],
            ['F3', t('الخصم')],
            ['F4', t('إتمام البيع')],
            ['F5', t('العطور')],
            ['F6', t('اختيار الزبون')],
            ['F7', t('تعليق الفاتورة')],
            ['F8', t('الفواتير المعلقة')],
            ['F9', t('حفظ كمسودة')],
            ['F10', t('إلغاء البيع')],
            ['F11', t('تحويل الحبة إلى علبة')],
            ['F12', t('إتمام البيع وطباعة الفاتورة')],
            ['Ctrl+K', t('تركيز حقل البحث')],
            ['Ctrl+/', t('هذه القائمة')],
            ['↑ / ↓', t('التنقل بين نتائج البحث')],
            ['Enter', t('إضافة النتيجة المحددة')],
            ['+ / -', t('زيادة/إنقاص كمية السطر المحدد')],
            ['Delete', t('حذف السطر المحدد')],
          ].map(([key, label]) => (
            <div key={key} className="psc-help-row">
              <kbd>{key}</kbd>
              <span>{label}</span>
            </div>
          ))}
        </div>
        <div className="psc-help-hint">💡 {t('انقر على أي سطر في الفاتورة ثم اكتب الرقم مباشرة لتغيير الكمية.')}</div>
      </Modal>

    </div>
  )
}

export default POS
