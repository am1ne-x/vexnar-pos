import React, { useCallback, useEffect, useRef, useState } from 'react'
import { Table, Button, Input, InputNumber, Select, Space, Typography, Empty, message, Popconfirm, Tag, Badge, Checkbox, Modal } from 'antd'
import { UndoOutlined, SearchOutlined, DeleteOutlined, PlusOutlined, ArrowRightOutlined, FileTextOutlined, ThunderboltOutlined, CalendarOutlined, UserOutlined, ClockCircleOutlined, ReloadOutlined } from '@ant-design/icons'
import { useNavigate } from 'react-router-dom'
import { api, isWebMode } from '../api/client'
import { useCartStore } from '../stores/cartStore'
import { Money } from '../components/common/Money'
import { CameraScanCard } from '../components/common/CameraScanCard'
import { resolveProductByBarcode } from '../utils/barcodeScan'
import { invoiceNumberFromEan13 } from '../../common/utils/barcode'
import { formatDZD } from '../utils/format'
import { playCheckoutSound } from '../utils/sound'
import { getI18nLocale, localeTag, t } from '../../common/i18n'
import dayjs from 'dayjs'
import type { Dayjs } from 'dayjs'
import '../styles/returns.css'
const { Text } = Typography

/** أنواع الفلاتر السريعة */
type QuickFilter = 'all' | 'today' | 'yesterday' | 'week' | 'month' | 'year' | 'custom'

/** منتج قابل للإرجاع: نخزّن المخزون وقت الإضافة ثم نحدّثه بعد النجاح */
interface Pick {
  product_id: number
  name: string
  barcode?: string
  sale_price: number
  onHand: number
  quantity: number
}

interface SearchRow {
  id: number
  name: string
  barcode?: string
  sale_price: number | string
  quantity: number | string
}

/** فاتورة للبيع */
interface SaleRow {
  id: number
  invoice_number: string
  customer_name?: string
  customer_id: number
  total_amount: number | string
  final_amount: number | string
  paid_amount: number | string
  remaining_amount: number | string
  created_at: string
  items: SaleItemRow[]
}

/** بند في فاتورة البيع */
interface SaleItemRow {
  id: number
  product_id: number
  product_name?: string
  barcode?: string
  quantity: number | string
  unit_price: number | string
  total: number | string
  /** مجموع ما أُرجع سابقاً من هذا البند */
  returned_quantity?: number | string
  /** المتبقي القابل للإرجاع = المباع - المرتجع سابقاً */
  returnable_quantity?: number | string
}

/** الكمية القابلة للإرجاع من بند (تراعي المرتجعات السابقة) */
const returnableOf = (item: SaleItemRow): number =>
  Math.max(0, Number(item.returnable_quantity ?? item.quantity ?? 0))

/** استخراج مصفوفة من رد قد يكون: مصفوفة | {rows} | {data:[…]} | {data:{data:[…]}} */
function rowsOf(res: unknown, depth = 0): SearchRow[] {
  if (Array.isArray(res)) return res as SearchRow[]
  if (!res || typeof res !== 'object' || depth > 2) return []
  const o = res as Record<string, unknown>
  if (Array.isArray(o.rows)) return o.rows as SearchRow[]
  if (Array.isArray(o.data)) return o.data as SearchRow[]
  if (o.data && typeof o.data === 'object') return rowsOf(o.data, depth + 1)
  return []
}

/** رقم عادي للكمية (بدون لاحقة «دج») — formatDZD مخصّص للمبالغ */
const fmtQty = (v: number | string): string =>
  new Intl.NumberFormat(localeTag(getI18nLocale()), { minimumFractionDigits: 0, maximumFractionDigits: 3 }).format(Number(v ?? 0))

/**
 * المرتجعات — تبويبان:
 * 1) مرتجع من فاتورة: ابحث عن الفاتورة → اخترها → حدّد المنتجات → أكّد
 * 2) مرتجع سريع بلا فاتورة: اكتب اسم المنتج ⇒ أضفه ⇒ اكتب الكمية ⇒ يرجع للمخزون فوراً
 */
export const Returns: React.FC = () => {
  const navigate = useNavigate()
  const [activeTab, setActiveTab] = useState<'invoice' | 'quick'>('invoice')

  /* ============================================================
   *  تبويب المرتجع السريع
   * ============================================================ */
  const [term, setTerm] = useState('')
  const [options, setOptions] = useState<SearchRow[]>([])
  const [searching, setSearching] = useState(false)
  const [items, setItems] = useState<Pick[]>([])
  const [reason, setReason] = useState('')
  const [saving, setSaving] = useState(false)
  const searchRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const selectRef = useRef<{ focus?: () => void } | null>(null)

  const runSearch = useCallback(async (q: string) => {
    const s = q.trim()
    if (s.length < 1) { setOptions([]); return }
    setSearching(true)
    try {
      const res = await api.products.list({ search: s, limit: 12, sortBy: 'name', sortDir: 'asc' } as unknown as undefined)
      setOptions(rowsOf(res))
    } catch {
      setOptions([])
    } finally {
      setSearching(false)
    }
  }, [])

  const onSearch = useCallback((v: string) => {
    setTerm(v)
    if (searchRef.current) clearTimeout(searchRef.current)
    searchRef.current = setTimeout(() => { void runSearch(v) }, 250)
  }, [runSearch])

  useEffect(() => () => { if (searchRef.current) clearTimeout(searchRef.current) }, [])

  const addProduct = useCallback((row: SearchRow) => {
    const id = Number(row.id)
    const onHand = Number(row.quantity ?? 0)
    setItems((prev) => {
      const existing = prev.find((p) => p.product_id === id)
      if (existing) {
        if (existing.quantity + 1 > existing.onHand) {
          message.warning(t('المتوفر من «{name}» هو {qty} فقط', { name: existing.name, qty: existing.onHand }))
          return prev
        }
        return prev.map((p) => (p.product_id === id ? { ...p, quantity: p.quantity + 1 } : p))
      }
      if (onHand <= 0) {
        message.warning(t('«{name}» غير متوفر في المخزون', { name: row.name }))
        return prev
      }
      return [...prev, { product_id: id, name: String(row.name), barcode: row.barcode, sale_price: Number(row.sale_price ?? 0), onHand, quantity: 1 }]
    })
    setTerm('')
    setOptions([])
  }, [])

  const handleScan = useCallback(async (code: string): Promise<boolean> => {
    const found = await resolveProductByBarcode(code)
    if (!found) {
      message.error(t('المنتج غير موجود بهذا الباركود'))
      return false
    }
    const row = found.product as unknown as SearchRow
    if (Number(row.quantity ?? 0) <= 0) {
      message.warning(t('«{name}» غير متوفر في المخزون', { name: row.name }))
      return false
    }
    addProduct(row)
    return true
  }, [addProduct])

  const setQty = useCallback((id: number, qty: number) => {
    setItems((prev) => prev.map((p) => (p.product_id === id ? { ...p, quantity: qty } : p)))
  }, [])

  const removeItem = useCallback((id: number) => {
    setItems((prev) => prev.filter((p) => p.product_id !== id))
  }, [])

  const totalValue = items.reduce((s, p) => s + p.sale_price * p.quantity, 0)
  const totalQty = items.reduce((s, p) => s + p.quantity, 0)

  const confirm = async () => {
    if (items.length === 0) return message.warning(t('أضف منتجاً واحداً على الأقل'))
    setSaving(true)
    try {
      const res = await api.sales.returnQuick({
        items: items.map((p) => ({ product_id: p.product_id, quantity: p.quantity })),
        reason: reason.trim() || undefined,
      } as unknown as undefined) as { restored?: Array<{ product_name: string; quantity: number }> }
      const list = res?.restored ?? []
      playCheckoutSound()
      if (list.length === 1) message.success(t('تم إرجاع {qty} × {name} إلى المخزون', { qty: list[0].quantity, name: list[0].product_name }))
      else if (list.length > 1) message.success(t('تم إرجاع {n} منتجات إلى المخزون', { n: list.length }))
      else message.success(t('تم تسجيل المرتجع'))
      setItems([])
      setReason('')
      selectRef.current?.focus?.()
    } catch (e: unknown) {
      message.error(e instanceof Error ? e.message : t('فشل تسجيل المرتجع'))
    } finally {
      setSaving(false)
    }
  }

  const clearAll = () => { setItems([]); setReason(''); selectRef.current?.focus?.() }

  /* ============================================================
   *  تبويب المرتجع من فاتورة
   * ============================================================ */
  const [invoiceSearch, setInvoiceSearch] = useState('')
  const [invoiceResults, setInvoiceResults] = useState<SaleRow[]>([])
  const [searchingInvoices, setSearchingInvoices] = useState(false)
  const [selectedSale, setSelectedSale] = useState<SaleRow | null>(null)
  const [selectedItems, setSelectedItems] = useState<Set<number>>(new Set())
  const [returnQtys, setReturnQtys] = useState<Record<number, number>>({})
  const [reasons, setReasons] = useState<Record<number, string>>({})
  const [invoiceReason, setInvoiceReason] = useState('')
  const [savingInvoice, setSavingInvoice] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const invoiceSearchRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  /* فلاتر التاريخ */
  const [quickFilter, setQuickFilter] = useState<QuickFilter>('today')
  const [customRange, setCustomRange] = useState<[Dayjs, Dayjs] | null>(null)
  const [hasLoadedOnce, setHasLoadedOnce] = useState(false)
  
  /* مكونات التاريخ المنفصلة */
  const [selectedDay, setSelectedDay] = useState<Dayjs>(dayjs())
  const [selectedMonth, setSelectedMonth] = useState<Dayjs>(dayjs())
  const [selectedYear, setSelectedYear] = useState<Dayjs>(dayjs())
  const [selectedTime, setSelectedTime] = useState<Dayjs>(dayjs())

  /** حساب نطاق التاريخ حسب الفلتر السريع */
  const getDateRange = useCallback((filter: QuickFilter, custom: [Dayjs, Dayjs] | null): { from?: string; to?: string } => {
    if (filter === 'custom' && custom) {
      return {
        from: custom[0].format('YYYY-MM-DD HH:mm:ss'),
        to: custom[1].format('YYYY-MM-DD HH:mm:ss'),
      }
    }
    const now = dayjs()
    switch (filter) {
      case 'today':
        return { from: now.startOf('day').format('YYYY-MM-DD HH:mm:ss'), to: now.endOf('day').format('YYYY-MM-DD HH:mm:ss') }
      case 'yesterday':
        return { from: now.subtract(1, 'day').startOf('day').format('YYYY-MM-DD HH:mm:ss'), to: now.subtract(1, 'day').endOf('day').format('YYYY-MM-DD HH:mm:ss') }
      case 'week':
        return { from: now.startOf('week').format('YYYY-MM-DD HH:mm:ss'), to: now.endOf('day').format('YYYY-MM-DD HH:mm:ss') }
      case 'month':
        return { from: now.startOf('month').format('YYYY-MM-DD HH:mm:ss'), to: now.endOf('day').format('YYYY-MM-DD HH:mm:ss') }
      case 'year':
        return { from: now.startOf('year').format('YYYY-MM-DD HH:mm:ss'), to: now.endOf('day').format('YYYY-MM-DD HH:mm:ss') }
      case 'all':
      default:
        return {}
    }
  }, [])

  /** البحث عن الفواتير مع فلاتر التاريخ */
  const runInvoiceSearch = useCallback(async (q: string, filter: QuickFilter = quickFilter, custom: [Dayjs, Dayjs] | null = customRange): Promise<SaleRow[]> => {
    setSearchingInvoices(true)
    try {
      const dateRange = getDateRange(filter, custom)
      const params: Record<string, unknown> = { limit: 50, ...dateRange }
      if (q.trim()) params.search = q.trim()
      const res = await api.sales.list(params as unknown as undefined) as { data?: SaleRow[] }
      const data = res?.data || []
      // جلب تفاصيل كل فاتورة (items)
      const detailed = await Promise.all(
        data.map(async (sale) => {
          try {
            const full = await api.sales.get(sale.id) as unknown as SaleRow
            return { ...sale, items: full?.items || [] }
          } catch {
            return { ...sale, items: [] }
          }
        })
      )
      setInvoiceResults(detailed)
      setHasLoadedOnce(true)
      return detailed
    } catch {
      setInvoiceResults([])
      return []
    } finally {
      setSearchingInvoices(false)
    }
  }, [quickFilter, customRange, getDateRange])

  /** تحميل الفواتير عند فتح التبويب أو تغيير الفلتر */
  useEffect(() => {
    if (activeTab === 'invoice') {
      void runInvoiceSearch(invoiceSearch)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab])

  /** تغيير الفلتر السريع */
  const applyQuickFilter = useCallback((filter: QuickFilter) => {
    setQuickFilter(filter)
    if (filter !== 'custom') {
      setCustomRange(null)
      void runInvoiceSearch(invoiceSearch, filter, null)
    }
  }, [invoiceSearch, runInvoiceSearch])

  /** بناء نطاق التاريخ من المكونات المنفصلة */
  const buildCustomRange = useCallback((day: Dayjs, month: Dayjs, year: Dayjs, time: Dayjs): [Dayjs, Dayjs] => {
    const d = day.date()
    const m = month.month()
    const y = year.year()
    const h = time.hour()
    const min = time.minute()
    
    const from = dayjs().year(y).month(m).date(d).startOf('day')
    const to = dayjs().year(y).month(m).date(d).hour(h).minute(min).second(59)
    return [from, to]
  }, [])

  /** تطبيق الفلتر المخصص من البطاقات المنفصلة */
  const applyCustomFromComponents = useCallback((day?: Dayjs, month?: Dayjs, year?: Dayjs, time?: Dayjs) => {
    const range = buildCustomRange(
      day || selectedDay,
      month || selectedMonth,
      year || selectedYear,
      time || selectedTime
    )
    setCustomRange(range)
    setQuickFilter('custom')
    void runInvoiceSearch(invoiceSearch, 'custom', range)
  }, [selectedDay, selectedMonth, selectedYear, selectedTime, invoiceSearch, runInvoiceSearch, buildCustomRange])

  const onInvoiceSearch = useCallback((v: string) => {
    setInvoiceSearch(v)
    if (invoiceSearchRef.current) clearTimeout(invoiceSearchRef.current)
    invoiceSearchRef.current = setTimeout(() => { void runInvoiceSearch(v) }, 300)
  }, [runInvoiceSearch])

  useEffect(() => () => { if (invoiceSearchRef.current) clearTimeout(invoiceSearchRef.current) }, [])

  /** اختيار فاتورة */
  const selectInvoice = useCallback((sale: SaleRow) => {
    setSelectedSale(sale)
    setSelectedItems(new Set())
    setReturnQtys({})
    setReasons({})
    setInvoiceReason('')
  }, [])

  /**
   * فتح الفاتورة في شاشة المبيعات لتعديل بنودها.
   * (اختيار الفاتورة في هذا التبويب ينقل مباشرة إلى المبيعات — كما هو مطلوب)
   */
  const openInvoiceForEdit = useCallback((sale: SaleRow) => {
    const go = () => navigate(`/pos?editSale=${sale.id}`)
    if (useCartStore.getState().items.length > 0) {
      Modal.confirm({
        title: t('فتح الفاتورة للتعديل؟'),
        content: t('سيتم مسح الفاتورة الحالية في شاشة المبيعات، ثم فتح الفاتورة {invoice} للتعديل.', { invoice: sale.invoice_number }),
        okText: t('فتح للتعديل'),
        cancelText: t('إلغاء'),
        onOk: go,
      })
      return
    }
    go()
  }, [navigate])

  /**
   * مسح باركود فاتورة (قارئ USB أو كاميرا الهاتف):
   * نفكّ ترميز EAN-13 إلى رقم الفاتورة، نبحث في كل التواريخ، ونختارها تلقائياً إن كانت وحيدة.
   */
  const handleInvoiceScan = useCallback(async (raw: string): Promise<boolean> => {
    const invoiceNo = invoiceNumberFromEan13(raw)
    if (!invoiceNo) {
      message.error(t('هذا الباركود ليس باركود فاتورة'))
      return false
    }
    if (invoiceSearchRef.current) clearTimeout(invoiceSearchRef.current)
    setInvoiceSearch(invoiceNo)
    setQuickFilter('all')
    setCustomRange(null)
    const results = await runInvoiceSearch(invoiceNo, 'all', null)
    if (results.length === 1) {
      selectInvoice(results[0])
      message.success(t('تم اختيار الفاتورة {invoice}', { invoice: results[0].invoice_number }))
      return true
    }
    if (results.length === 0) {
      message.warning(t('لا توجد فاتورة مطابقة للباركود {barcode}', { barcode: invoiceNo }))
      return false
    }
    message.info(t('تم العثور على {n} فاتورة — اختر الفاتورة المطلوبة', { n: results.length }))
    return true
  }, [runInvoiceSearch, selectInvoice])

  /** التراجع عن اختيار الفاتورة */
  const clearInvoice = useCallback(() => {
    setSelectedSale(null)
    setSelectedItems(new Set())
    setReturnQtys({})
    setReasons({})
    setInvoiceSearch('')
    setInvoiceReason('')
    // إعادة تحميل الفواتير حسب الفلتر الحالي
    setHasLoadedOnce(false)
    void runInvoiceSearch('')
  }, [runInvoiceSearch])

  /** تبديل اختيار بند */
  const toggleItemSelection = useCallback((saleItemId: number, defaultQty: number) => {
    if (!(defaultQty > 0)) return
    setSelectedItems((prev) => {
      const next = new Set(prev)
      if (next.has(saleItemId)) {
        next.delete(saleItemId)
      } else {
        next.add(saleItemId)
        setReturnQtys((q) => ({ ...q, [saleItemId]: defaultQty }))
      }
      return next
    })
  }, [])

  /** تغيير الكمية المرتجعة */
  const setReturnQty = useCallback((saleItemId: number, qty: number) => {
    setReturnQtys((prev) => ({ ...prev, [saleItemId]: qty }))
  }, [])

  /** تحديد كل المنتجات القابلة للإرجاع / إلغاء التحديد */
  const selectAllItems = useCallback(() => {
    if (!selectedSale) return
    const returnable = selectedSale.items.filter((i) => returnableOf(i) > 0)
    const allSelected = returnable.length > 0 && returnable.every((i) => selectedItems.has(i.id))
    if (allSelected) {
      setSelectedItems(new Set())
    } else {
      setSelectedItems(new Set(returnable.map((i) => i.id)))
      const qtys: Record<number, number> = {}
      for (const item of returnable) qtys[item.id] = returnableOf(item)
      setReturnQtys(qtys)
    }
  }, [selectedSale, selectedItems])

  /** زر «إرجاع الفاتورة بالكامل»: يحدد كل الأصناف المتبقية دون تأكيد */
  const selectWholeInvoice = useCallback(() => {
    if (!selectedSale) return
    const returnable = selectedSale.items.filter((i) => returnableOf(i) > 0)
    if (returnable.length === 0) {
      message.info(t('كل أصناف هذه الفاتورة مرتجعة بالفعل'))
      return
    }
    setSelectedItems(new Set(returnable.map((i) => i.id)))
    const qtys: Record<number, number> = {}
    for (const item of returnable) qtys[item.id] = returnableOf(item)
    setReturnQtys(qtys)
    message.success(t('تم تحديد {n} صنفاً — اضغط «تأكيد المرتجع»', { n: returnable.length }))
  }, [selectedSale])

  /** حساب الإجمالي */
  const invoiceReturnTotal = (() => {
    if (!selectedSale) return 0
    return selectedSale.items
      .filter((item) => selectedItems.has(item.id))
      .reduce((sum, item) => {
        const unitPrice = Number(item.total) / Number(item.quantity)
        const qty = returnQtys[item.id] || 0
        return sum + unitPrice * qty
      }, 0)
  })()

  const invoiceReturnQty = (() => {
    if (!selectedSale) return 0
    return selectedSale.items
      .filter((item) => selectedItems.has(item.id))
      .reduce((sum, item) => sum + (returnQtys[item.id] || 0), 0)
  })()

  /** تأكيد مرتجع الفاتورة */
  const confirmInvoiceReturn = async () => {
    if (!selectedSale || selectedItems.size === 0) return message.warning(t('اختر منتجاً واحداً على الأقل'))
    setSavingInvoice(true)
    try {
      const itemsToReturn = selectedSale.items
        .filter((item) => selectedItems.has(item.id))
        .map((item) => ({
          product_id: item.product_id,
          sale_item_id: item.id,
          quantity: returnQtys[item.id] ?? returnableOf(item),
          reason: reasons[item.id]?.trim() || null,
        }))
      
      await api.sales.return(selectedSale.id, {
        items: itemsToReturn,
        reason: invoiceReason.trim() || null,
      } as unknown as undefined)

      playCheckoutSound()
      message.success(t('تم إرجاع {n} منتج من الفاتورة {invoice}', { n: itemsToReturn.length, invoice: selectedSale.invoice_number }))
      clearInvoice()
    } catch (e: unknown) {
      message.error(e instanceof Error ? e.message : t('فشل تسجيل المرتجع'))
    } finally {
      setSavingInvoice(false)
    }
  }

  /* ============================================================
   *  واجهة المستخدم
   * ============================================================ */
  /** زر «تحديث»: يحدّث ما تراه العين حسب التبويب الحالي */
  const refreshCurrentTab = async () => {
    setRefreshing(true)
    try {
      if (activeTab === 'invoice') {
        if (selectedSale) {
          try {
            const full = (await api.sales.get(selectedSale.id)) as unknown as SaleRow
            if (full) {
              setSelectedSale((prev) => (prev ? { ...prev, ...full, items: full.items || prev.items } : prev))
            }
          } catch { /* نكمل تحديث القائمة حتى لو فشل تحديث تفاصيل الفاتورة */ }
        }
        await runInvoiceSearch(invoiceSearch)
      } else {
        if (term.trim()) await runSearch(term)
        // تحديث الكميات المتاحة للمنتجات المضافة (قد تغيّر المخزون من نافذة أخرى)
        if (items.length > 0) {
          const updated = await Promise.all(items.map(async (p) => {
            try {
              const prod = (await api.products.get(p.product_id)) as { quantity?: unknown }
              return { ...p, onHand: Number(prod?.quantity ?? p.onHand) }
            } catch { return p }
          }))
          setItems(updated)
        }
      }
    } finally {
      setRefreshing(false)
    }
  }

  return <div className="ret-page">
    {/* ── الشريط العلوي الداكن ── */}
    <div className="ret-topbar">
      <div className="ret-topbar-title">
        <div className="ret-topbar-icon"><UndoOutlined /></div>
        <div>
          <h1>{t('المرتجعات')}</h1>
          <div className="ret-topbar-sub">
            {activeTab === 'invoice'
              ? t('اضغط على الفاتورة لتعديلها في شاشة المبيعات، أو زر «مرتجع» لتسجيل إرجاع منها')
              : t('اكتب اسم المنتج الذي رجع — سيُعاد إلى المخزون مباشرة')
            }
          </div>
        </div>
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <button className="ret-topbar-back" onClick={() => void refreshCurrentTab()} disabled={refreshing} title={t('تحديث البيانات الحالية')}>
          <ReloadOutlined spin={refreshing} /> {t('تحديث')}
        </button>
        <button className="ret-topbar-back" onClick={() => navigate('/pos')}>
          <ArrowRightOutlined /> {t('رجوع إلى المبيعات')}
        </button>
      </div>
    </div>

    {/* ── التبويبان ── */}
    <div className="ret-tabs-wrap">
      <button
        className={`ret-tab ${activeTab === 'invoice' ? 'active-invoice' : ''}`}
        onClick={() => setActiveTab('invoice')}
      >
        <FileTextOutlined /> {t('مرتجع من فاتورة')}
      </button>
      <button
        className={`ret-tab ${activeTab === 'quick' ? 'active-quick' : ''}`}
        onClick={() => setActiveTab('quick')}
      >
        <ThunderboltOutlined /> {t('مرتجع سريع')}
      </button>
    </div>

    {/* ── محتوى التبويبات ── */}
    {activeTab === 'invoice' && (
      <div>
        {/* فلاتر التاريخ والبحث */}
        {!selectedSale && (
          <>
            {/* أزرار الفلاتر السريعة */}
            <div className="ret-card">
              <div className="ret-card-header">
                <span className="ret-card-header-icon blue"><CalendarOutlined /></span>
                {t('فلترة حسب التاريخ')}
              </div>
              <div className="ret-filter-row">
                {([
                  { key: 'today' as QuickFilter, label: t('اليوم') },
                  { key: 'yesterday' as QuickFilter, label: t('أمس') },
                  { key: 'week' as QuickFilter, label: t('هذا الأسبوع') },
                  { key: 'month' as QuickFilter, label: t('هذا الشهر') },
                  { key: 'year' as QuickFilter, label: t('هذه السنة') },
                  { key: 'all' as QuickFilter, label: t('الكل') },
                ]).map(({ key, label }) => (
                  <button
                    key={key}
                    className={`ret-filter-btn ${quickFilter === key ? 'active' : ''}`}
                    onClick={() => applyQuickFilter(key)}
                  >
                    {label}
                  </button>
                ))}
              </div>
              
              {/* البطاقات المنفصلة لاختيار التاريخ */}
              <div>
                <Text type="secondary" style={{ fontSize: 12, marginBottom: 8, display: 'block' }}>
                  {t('أو اختر بالتفصيل (يُطبق عند تغيير أي قيمة):')}
                </Text>
                <div className="ret-date-cards">
                  {/* بطاقة اليوم */}
                  <div className="ret-date-card">
                    <div className="ret-date-card-label"><CalendarOutlined /> {t('اليوم')}</div>
                    <InputNumber
                      value={selectedDay.date()}
                      onChange={(v) => {
                        if (v != null) {
                          const newDate = selectedDay.date(Math.min(Math.max(1, v), 31))
                          setSelectedDay(newDate)
                          setSelectedMonth(newDate)
                          setSelectedYear(newDate)
                          if (quickFilter === 'custom') void applyCustomFromComponents(newDate, newDate, newDate, undefined)
                        }
                      }}
                      min={1} max={31} precision={0} style={{ width: '100%' }}
                    />
                  </div>
                  {/* بطاقة الشهر */}
                  <div className="ret-date-card">
                    <div className="ret-date-card-label"><CalendarOutlined /> {t('الشهر')}</div>
                    <InputNumber
                      value={selectedMonth.month() + 1}
                      onChange={(v) => {
                        if (v != null) {
                          const newDate = selectedMonth.month(Math.min(Math.max(0, v - 1), 11))
                          setSelectedDay(newDate); setSelectedMonth(newDate); setSelectedYear(newDate)
                          if (quickFilter === 'custom') void applyCustomFromComponents(newDate, newDate, newDate, undefined)
                        }
                      }}
                      min={1} max={12} precision={0} style={{ width: '100%' }}
                    />
                  </div>
                  {/* بطاقة السنة */}
                  <div className="ret-date-card">
                    <div className="ret-date-card-label"><CalendarOutlined /> {t('السنة')}</div>
                    <InputNumber
                      value={selectedYear.year()}
                      onChange={(v) => {
                        if (v != null) {
                          const newDate = selectedYear.year(Math.min(Math.max(2000, v), 2100))
                          setSelectedDay(newDate); setSelectedMonth(newDate); setSelectedYear(newDate)
                          if (quickFilter === 'custom') void applyCustomFromComponents(newDate, newDate, newDate, undefined)
                        }
                      }}
                      min={2000} max={2100} precision={0} style={{ width: '100%' }}
                    />
                  </div>
                  {/* بطاقة الساعة والدقيقة */}
                  <div className="ret-date-card" style={{ minWidth: 180 }}>
                    <div className="ret-date-card-label"><ClockCircleOutlined /> {t('حتى الساعة')}</div>
                    <Space.Compact style={{ width: '100%' }}>
                      <InputNumber
                        value={selectedTime.hour()}
                        onChange={(v) => {
                          if (v != null) {
                            const newDate = selectedTime.hour(Math.min(Math.max(0, v), 23))
                            setSelectedTime(newDate)
                            if (quickFilter === 'custom') void applyCustomFromComponents(undefined, undefined, undefined, newDate)
                          }
                        }}
                        min={0} max={23} precision={0} placeholder={t('ساعة')} style={{ width: '50%' }}
                      />
                      <InputNumber
                        value={selectedTime.minute()}
                        onChange={(v) => {
                          if (v != null) {
                            const newDate = selectedTime.minute(Math.min(Math.max(0, v), 59))
                            setSelectedTime(newDate)
                            if (quickFilter === 'custom') void applyCustomFromComponents(undefined, undefined, undefined, newDate)
                          }
                        }}
                        min={0} max={59} precision={0} placeholder={t('دقيقة')} style={{ width: '50%' }}
                      />
                    </Space.Compact>
                  </div>
                </div>
                <Button className="ret-apply-btn" size="small" onClick={() => applyCustomFromComponents()}>
                  {t('تطبيق الفلتر المخصص')}
                </Button>
              </div>
            </div>

            {/* بحث بالنص أو بباركود الفاتورة */}
            <div className="ret-card">
              <div className="ret-card-header">
                <span className="ret-card-header-icon blue"><SearchOutlined /></span>
                {t('ابحث عن الفاتورة (اختياري)')}
              </div>
              <div className="ret-search-row">
                <Input
                  value={invoiceSearch}
                  onChange={(e) => {
                    const v = e.target.value
                    // قارئ الباركود يكتب 13 رقماً: نحوّلها فوراً إلى رقم الفاتورة
                    if (invoiceNumberFromEan13(v)) {
                      void handleInvoiceScan(v)
                      return
                    }
                    onInvoiceSearch(v)
                  }}
                  onPressEnter={(e) => {
                    const v = (e.target as HTMLInputElement).value.trim()
                    if (!v) return
                    if (invoiceNumberFromEan13(v)) {
                      void handleInvoiceScan(v)
                      return
                    }
                    if (invoiceSearchRef.current) clearTimeout(invoiceSearchRef.current)
                    void runInvoiceSearch(v)
                  }}
                  placeholder={t('ابحث برقم الفاتورة أو امسح باركودها…')}
                  prefix={<SearchOutlined style={{ color: '#94a3b8' }} />}
                  allowClear
                  size="large"
                  autoFocus={!isWebMode()}
                  style={{ flex: 1 }}
                />
                <CameraScanCard
                  onDetected={handleInvoiceScan}
                  label={t('مسح')}
                  title={t('مسح باركود الفاتورة بالكاميرا')}
                  variant="button"
                />
              </div>
            </div>
          </>
        )}

        {/* قائمة نتائج البحث */}
        {selectedSale === null && (
          <div className="ret-card">
            {searchingInvoices ? (
              <div className="ret-empty">{t('جارٍ البحث…')}</div>
            ) : invoiceResults.length === 0 ? (
              <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={hasLoadedOnce ? t('لا توجد فواتير في هذا النطاق') : t('جارٍ التحميل…')} />
            ) : (
              <div className="ret-invoice-table">
                <Table<SaleRow>
                  size="small"
                  rowKey="id"
                  pagination={false}
                  dataSource={invoiceResults}
                  onRow={(record) => ({
                    onClick: () => openInvoiceForEdit(record),
                    style: { cursor: 'pointer' },
                  })}
                  columns={[
                    {
                      title: t('رقم الفاتورة'),
                      dataIndex: 'invoice_number',
                      render: (v: string) => <Tag color="blue" style={{ fontWeight: 700 }}>{v}</Tag>,
                      width: 140,
                    },
                    {
                      title: t('الزبون'),
                      dataIndex: 'customer_name',
                      render: (v: string) => <span><UserOutlined style={{ color: '#94a3b8', marginLeft: 4 }} />{v || t('زبون عام')}</span>,
                      width: 180,
                    },
                    {
                      title: t('التاريخ'),
                      dataIndex: 'created_at',
                      render: (v: string) => <span><CalendarOutlined style={{ color: '#94a3b8', marginLeft: 4 }} />{dayjs(v).format('YYYY/MM/DD HH:mm')}</span>,
                      width: 180,
                    },
                    {
                      title: t('عدد المنتجات'),
                      render: (_: unknown, r: SaleRow) => <Badge count={r.items?.length || 0} style={{ backgroundColor: 'rgb(26, 42, 108)' }} />,
                      align: 'center',
                      width: 120,
                    },
                    {
                      title: t('الإجمالي'),
                      dataIndex: 'final_amount',
                      align: 'center',
                      render: (v: number | string) => <Money value={Number(v)} strong />,
                      width: 140,
                    },
                    {
                      title: t('الحالة'),
                      render: (_: unknown, r: SaleRow) => {
                        const remaining = Number(r.remaining_amount || 0)
                        if (remaining <= 0) return <Tag color="success">{t('مدفوعة')}</Tag>
                        return <Tag color="warning">{t('آجل ({amount})', { amount: formatDZD(remaining) })}</Tag>
                      },
                      width: 120,
                    },
                    {
                      title: '',
                      key: 'actions',
                      width: 110,
                      align: 'center',
                      render: (_: unknown, r: SaleRow) => (
                        <Button
                          size="small"
                          icon={<UndoOutlined />}
                          onClick={(e) => { e.stopPropagation(); selectInvoice(r) }}
                          title={t('تسجيل مرتجع من هذه الفاتورة')}
                        >
                          {t('مرتجع')}
                        </Button>
                      ),
                    },
                  ] as never}
                />
              </div>
            )}
          </div>
        )}

        {/* تفاصيل الفاتورة المختارة */}
        {selectedSale && (
          <div className="ret-card">
            {/* معلومات الفاتورة */}
            <div className="ret-sale-info">
              <div className="ret-sale-info-left">
                <div className="ret-sale-info-row">
                  <Tag className="ret-sale-tag">{selectedSale.invoice_number}</Tag>
                  <Text className="ret-sale-date"><CalendarOutlined /> {dayjs(selectedSale.created_at).format('YYYY/MM/DD HH:mm')}</Text>
                </div>
                <div className="ret-sale-details">
                  <span><UserOutlined /> {selectedSale.customer_name || t('زبون عام')}</span>
                  <span>{t('الإجمالي:')} <Money value={Number(selectedSale.final_amount)} strong /></span>
                </div>
              </div>
              <Space>
                <Button
                  className="ret-apply-btn"
                  onClick={() => openInvoiceForEdit(selectedSale)}
                  title={t('فتح الفاتورة في شاشة المبيعات لتعديل بنودها')}
                >
                  {t('تعديل في المبيعات')}
                </Button>
                <Button className="ret-cancel-btn" onClick={clearInvoice}>{t('تغيير الفاتورة')}</Button>
              </Space>
            </div>

            {/* جدول المنتجات */}
            <div className="ret-items-table">
              <Table<SaleItemRow>
                size="small"
                rowKey="id"
                pagination={false}
                dataSource={selectedSale.items}
                columns={[
                  {
                    title: <Checkbox
                      checked={
                        selectedSale.items.some((i) => returnableOf(i) > 0) &&
                        selectedSale.items.filter((i) => returnableOf(i) > 0).every((i) => selectedItems.has(i.id))
                      }
                      disabled={selectedSale.items.every((i) => returnableOf(i) <= 0)}
                      onChange={selectAllItems}
                    />,
                    width: 50,
                    align: 'center',
                    render: (_: unknown, r: SaleItemRow) => (
                      <Checkbox
                        checked={selectedItems.has(r.id)}
                        disabled={returnableOf(r) <= 0}
                        onChange={() => toggleItemSelection(r.id, returnableOf(r))}
                      />
                    ),
                  },
                  {
                    title: t('المنتج'),
                    dataIndex: 'product_name',
                    render: (v: string, r: SaleItemRow) => (
                      <div>
                        <div style={{ fontWeight: 600 }}>{v || t('منتج #{id}', { id: r.product_id })}</div>
                        {r.barcode ? <div style={{ fontSize: 11, color: '#94a3b8' }}>{r.barcode}</div> : null}
                      </div>
                    ),
                  },
                  {
                    title: t('الكمية المباعة'),
                    dataIndex: 'quantity',
                    align: 'center',
                    width: 130,
                    render: (v: number | string, r: SaleItemRow) => {
                      const returned = Number(r.returned_quantity || 0)
                      return (
                        <div>
                          <span style={{ color: '#64748b' }}>{fmtQty(v)}</span>
                          {returned > 0 && (
                            <div style={{ fontSize: 11, color: '#e11d48' }}>
                              {t('مرتجع: {returned} · متبقٍ: {remaining}', { returned: fmtQty(returned), remaining: fmtQty(returnableOf(r)) })}
                            </div>
                          )}
                        </div>
                      )
                    },
                  },
                  { title: t('سعر الوحدة'), dataIndex: 'unit_price', align: 'center', width: 110, render: (v: number | string) => <Money value={Number(v)} /> },
                  { title: t('الإجمالي'), dataIndex: 'total', align: 'center', width: 120, render: (v: number | string) => <Money value={Number(v)} strong /> },
                  {
                    title: t('الكمية المرتجعة'),
                    width: 140,
                    align: 'center',
                    render: (_: unknown, r: SaleItemRow) => {
                      const maxQty = returnableOf(r)
                      if (maxQty <= 0) return <Tag color="default">{t('مرتجع بالكامل')}</Tag>
                      if (!selectedItems.has(r.id)) return <Text type="secondary">—</Text>
                      return (
                        <InputNumber
                          min={0.001}
                          max={maxQty}
                          precision={3}
                          value={returnQtys[r.id] ?? maxQty}
                          onChange={(nv) => setReturnQty(r.id, Math.max(0.001, Math.min(Number(nv) || 0.001, maxQty)))}
                          style={{ width: '100%' }}
                        />
                      )
                    },
                  },
                  {
                    title: t('السبب'),
                    width: 160,
                    render: (_: unknown, r: SaleItemRow) => {
                      if (!selectedItems.has(r.id)) return null
                      return (
                        <Input
                          size="small"
                          value={reasons[r.id] || ''}
                          onChange={(e) => setReasons((prev) => ({ ...prev, [r.id]: e.target.value }))}
                          placeholder={t('اختياري')}
                          maxLength={255}
                        />
                      )
                    },
                  },
                ] as never}
              />
            </div>

            {/* الإجمالي والتأكيد */}
            <div style={{ marginTop: 12 }}>
              <div style={{ marginBottom: 10 }}>
                <div style={{ fontSize: 12, color: '#64748b', marginBottom: 4 }}>{t('سبب المرتجع العام (اختياري)')}</div>
                <Input
                  value={invoiceReason}
                  onChange={(e) => setInvoiceReason(e.target.value)}
                  placeholder={t('مثال: تالف / خطأ في الإضاءة / تغيير رأي الزبون')}
                  maxLength={255}
                  allowClear
                />
              </div>
              <div className="ret-total-bar">
                <div>
                  <div className="ret-total-value">
                    {t('الإجمالي:')} <Money value={invoiceReturnTotal} strong />
                  </div>
                  <div className="ret-total-meta">
                    {t('{qty} قطعة · {n} منتج محدد', { qty: fmtQty(invoiceReturnQty), n: selectedItems.size })}
                  </div>
                </div>
                <Space>
                  <Button
                    className="ret-apply-btn"
                    onClick={selectWholeInvoice}
                    disabled={selectedSale.items.every((i) => returnableOf(i) <= 0)}
                    title={t('يحدد كل الأصناف بكمياتها المتبقية — ثم اضغط تأكيد المرتجع')}
                  >
                    {t('إرجاع الفاتورة بالكامل')}
                  </Button>
                  <Button className="ret-cancel-btn" onClick={clearInvoice}>{t('إلغاء')}</Button>
                  <Button
                    className="ret-confirm-btn"
                    icon={<UndoOutlined />}
                    loading={savingInvoice}
                    disabled={selectedItems.size === 0}
                    onClick={() => void confirmInvoiceReturn()}
                  >
                    {t('تأكيد المرتجع')}
                  </Button>
                </Space>
              </div>
            </div>
          </div>
        )}
      </div>
    )}

    {activeTab === 'quick' && (
      <div>
        {/* 1) البحث عن المنتج */}
        <div className="ret-card">
          <div className="ret-card-header">
            <span className="ret-card-header-icon orange"><PlusOutlined /></span>
            {t('أضف منتجاً مرتجعاً')}
          </div>
          <div className="ret-search-row">
            <Select
              ref={selectRef as never}
              value={null}
              showSearch
              filterOption={false}
              onSearch={onSearch}
              onChange={(v) => { const row = options.find((o) => String(o.id) === String(v)); if (row) addProduct(row) }}
              placeholder={t('اكتب اسم المنتج أو الباركود…')}
              notFoundContent={searching ? t('جارٍ البحث…') : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t('لا نتائج')} />}
              suffixIcon={<SearchOutlined style={{ color: '#94a3b8' }} />}
              loading={searching}
              style={{ width: '100%' }}
              options={options.map((o) => ({
                value: String(o.id),
                label: (
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, direction: getI18nLocale() === 'ar' ? 'rtl' : 'ltr' }}>
                    <span style={{ fontWeight: 600 }}>{String(o.name)}</span>
                    <span style={{ color: '#64748b', fontSize: 12, whiteSpace: 'nowrap' }}>
                      {o.barcode ? `${o.barcode} · ` : ''}{t('المتاح: {qty} · السعر: {price}', { qty: fmtQty(o.quantity), price: formatDZD(o.sale_price) })}
                    </span>
                  </div>
                ),
              }))}
            />
            <CameraScanCard
              continuous
              onDetected={handleScan}
              label={t('مسح')}
              title={t('مسح باركود المنتج بالكاميرا')}
            />
          </div>
        </div>

        {/* 2) المنتجات المختارة */}
        <div className="ret-card">
          {items.length === 0 ? (
            <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t('لم تُضف منتجات بعد')} />
          ) : (
            <>
              <div className="ret-items-table">
                <Table<Pick>
                  size="small"
                  rowKey="product_id"
                  pagination={false}
                  dataSource={items}
                  columns={[
                    { title: t('المنتج'), dataIndex: 'name', render: (v: string, r: Pick) => (<div><div style={{ fontWeight: 600 }}>{v}</div>{r.barcode ? <div style={{ fontSize: 11, color: '#94a3b8' }}>{r.barcode}</div> : null}</div>) },
                    { title: t('المتاح'), dataIndex: 'onHand', align: 'center', width: 90, render: (v: number) => <span style={{ color: '#64748b' }}>{fmtQty(v)}</span> },
                    {
                      title: t('الكمية المرتجعة'),
                      dataIndex: 'quantity',
                      align: 'center',
                      width: 150,
                      render: (v: number, r: Pick) => (
                        <InputNumber
                          min={1}
                          max={r.onHand}
                          precision={3}
                          value={v}
                          onChange={(nv) => setQty(r.product_id, Math.min(Math.max(1, Number(nv) || 1), r.onHand))}
                          style={{ width: '100%' }}
                        />
                      ),
                    },
                    { title: t('سعر الوحدة'), dataIndex: 'sale_price', align: 'center', width: 110, render: (v: number) => <Money value={v} /> },
                    { title: t('المجموع'), align: 'center', width: 120, render: (_: unknown, r: Pick) => <Money value={r.sale_price * r.quantity} strong /> },
                    {
                      title: '',
                      width: 50,
                      render: (_: unknown, r: Pick) => (
                        <Popconfirm title={t('إزالة من القائمة؟')} onConfirm={() => removeItem(r.product_id)}>
                          <Button size="small" danger type="text" icon={<DeleteOutlined />} />
                        </Popconfirm>
                      ),
                    },
                  ] as never}
                />
              </div>
              <div style={{ marginTop: 12 }}>
                <div style={{ marginBottom: 10 }}>
                  <div style={{ fontSize: 12, color: '#64748b', marginBottom: 4 }}>{t('سبب المرتجع (اختياري)')}</div>
                  <Input
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    placeholder={t('مثال: تالف / خطأ في الإضاءة / تغيير رأي')}
                    maxLength={255}
                    allowClear
                  />
                </div>
                <div className="ret-total-bar">
                  <div>
                    <div className="ret-total-value">
                      {t('الإجمالي:')} <Money value={totalValue} strong />
                    </div>
                    <div className="ret-total-meta">
                      {t('{qty} قطعة', { qty: fmtQty(totalQty) })}
                    </div>
                  </div>
                  <Space>
                    {items.length > 0 && <Button className="ret-cancel-btn" onClick={clearAll}>{t('مسح الكل')}</Button>}
                    <Button
                      className="ret-confirm-btn"
                      icon={<UndoOutlined />}
                      loading={saving}
                      onClick={() => void confirm()}
                    >
                      {t('تأكيد المرتجع')}
                    </Button>
                  </Space>
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    )}
  </div>
}
export default Returns
