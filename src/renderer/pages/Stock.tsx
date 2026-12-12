import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Table, Tag, Typography, Card, Space, Input, Select, Button, message, Modal, InputNumber, Pagination } from 'antd'
import {
  PlusOutlined, DownloadOutlined, ReloadOutlined, SearchOutlined,
  AppstoreOutlined, FilterOutlined, EditOutlined, DeleteOutlined,
  CheckCircleOutlined, WarningOutlined, CloseCircleOutlined, CalendarOutlined,
  CoffeeOutlined, ShoppingOutlined, GiftOutlined, HeartOutlined, TagsOutlined,
  DatabaseOutlined, AuditOutlined, LoadingOutlined,
} from '@ant-design/icons'
import { useNavigate } from 'react-router-dom'
import { api } from '../api/client'
import { CameraScanCard } from '../components/common/CameraScanCard'
import { productLabel, resolveProductByBarcode } from '../utils/barcodeScan'
import { formatDate, formatDateOnly } from '../utils/format'
import { fileDateStamp, downloadXlsx } from '../utils/xlsx'
import { currencySymbol } from '../stores/settingsStore'
import { formatStockByUnit } from '../../common/utils/units'
import { useAllProducts, useCategories } from '../hooks/useProducts'
import { productMatchesQuery } from '../utils/productSearch'
import { getI18nLocale, localeTag, t } from '../../common/i18n'
const { Title, Text } = Typography

type P = Record<string, unknown>

const CAT_COLORS = ['#1976d2', '#2e9e5b', '#e8721d', '#7e57c2', '#1497a8', '#d81b60', '#00838f', '#ef6c00']
const catColor = (name: string) => {
  let h = 0
  for (const c of name) h = (h * 31 + c.charCodeAt(0)) % 997
  return CAT_COLORS[h % CAT_COLORS.length]
}

function catIcon(name: string) {
  const n = name || ''
  if (/مشروب|عصير|قهوة|شاي|ماء|حليب/.test(n)) return <CoffeeOutlined />
  if (/غذ|مطبخ|أرز|زيت|سكر|دقيق/.test(n)) return <ShoppingOutlined />
  if (/حلويات|شوكولاتة|سكاكر|حلو/.test(n)) return <GiftOutlined />
  if (/بشرة|شعر|تجميل|عطر|مكياج|عناية/.test(n)) return <HeartOutlined />
  return <TagsOutlined />
}

const num = (v: unknown): number => Number(v ?? 0)
const ROYAL = '#4169e1'
const royalActive = (isActive: boolean): React.CSSProperties | undefined =>
  isActive ? { background: ROYAL, borderColor: ROYAL } : undefined
const fmt = (v: unknown): string =>
  new Intl.NumberFormat(localeTag(getI18nLocale()), { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(num(v))

type StatusKey = 'all' | 'ok' | 'low' | 'out' | 'expired'

const isExpiredDate = (d: string): boolean => !!d && new Date(d) < new Date(new Date().toDateString())
function rowStatus(r: P): 'ok' | 'low' | 'out' {
  const q = num(r.quantity)
  const min = num(r.min_quantity)
  if (q <= 0) return 'out'
  if (min > 0 && q <= min) return 'low'
  return 'ok'
}

export const Stock: React.FC = () => {
  const navigate = useNavigate()
  // كل المنتجات النشطة على صفحات متتابعة — لا سقف لعدد الأصناف.
  // الصور لا تُجلب مع القائمة كلها، بل تُطلب للصفوف المعروضة فقط (loadImages).
  const productsQuery = useAllProducts()
  const categoriesQuery = useCategories()
  const alertsQuery = useQuery({
    queryKey: ['inventory/alerts'],
    queryFn: async () => {
      // أسماء الحقول من الخادم: expiryAlerts / debtSuppliers / debtCustomers
      const r = await api.inventory.alerts() as {
        lowStock?: P[]
        expiryAlerts?: P[]
        expiry?: P[]
        expiring?: P[]
        debtSuppliers?: P[]
        debtCustomers?: P[]
      }
      return {
        lowStock: r.lowStock || [],
        expiry: r.expiryAlerts || r.expiry || r.expiring || [],
        debtSuppliers: r.debtSuppliers || [],
        debtCustomers: r.debtCustomers || [],
      }
    },
  })
  const overview = (Array.isArray(productsQuery.rows) ? productsQuery.rows : []) as P[]
  const categories = (Array.isArray(categoriesQuery.rows) ? categoriesQuery.rows : []) as Array<{ id: number; name: string }>
  const alerts = alertsQuery.data ?? { lowStock: [], expiry: [], debtSuppliers: [], debtCustomers: [] }
  // isFetching يغطي إعادة الجلب عند الضغط على «تحديث» — isLoading يعمل مرة واحدة فقط
  const loading =
    productsQuery.isLoading || alertsQuery.isLoading || categoriesQuery.isLoading ||
    productsQuery.isFetching || alertsQuery.isFetching || categoriesQuery.isFetching
  const [search, setSearch] = useState('')
  const [catFilter, setCatFilter] = useState<number | 'all'>('all')
  const [statusFilter, setStatusFilter] = useState<StatusKey>('all')
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(10)

  /* ─────────── تغيير فئة المنتج (فردي/متعدد) ─────────── */
  const queryClient = useQueryClient()
  const [editingCatId, setEditingCatId] = useState<number | null>(null)
  const [catSavingId, setCatSavingId] = useState<number | null>(null)
  const [selectedRowKeys, setSelectedRowKeys] = useState<React.Key[]>([])
  const [bulkCategory, setBulkCategory] = useState<number | 'none' | undefined>(undefined)
  const [bulkSaving, setBulkSaving] = useState(false)

  const changeCategory = async (id: number, categoryId: number | null) => {
    setCatSavingId(id)
    try {
      await api.products.update(id, { category_id: categoryId })
      message.success(t('تم تحديث فئة المنتج'))
      await queryClient.invalidateQueries({ queryKey: ['products'] })
    } catch (e: unknown) {
      message.error(e instanceof Error ? e.message : t('فشل تحديث الفئة'))
    } finally {
      setCatSavingId(null)
    }
  }

  const applyBulkCategory = async () => {
    const ids = selectedRowKeys.map(Number).filter((id) => Number.isFinite(id) && id > 0)
    if (!ids.length) return message.warning(t('حدّد منتجاً واحداً على الأقل'))
    if (bulkCategory === undefined) return message.warning(t('اختر الفئة أولاً'))
    const categoryId = bulkCategory === 'none' ? null : bulkCategory
    setBulkSaving(true)
    let ok = 0
    let firstError = ''
    // دفعات صغيرة حتى لا يُغرق الخادم المحلي بمئات الطلبات في وقت واحد
    for (let i = 0; i < ids.length; i += 8) {
      const chunk = ids.slice(i, i + 8)
      const results = await Promise.allSettled(chunk.map((id) => api.products.update(id, { category_id: categoryId })))
      for (const r of results) {
        if (r.status === 'fulfilled') ok++
        else if (!firstError) firstError = r.reason instanceof Error ? r.reason.message : String(r.reason)
      }
    }
    setBulkSaving(false)
    const failed = ids.length - ok
    if (ok) {
      message.success(
        failed
          ? t('تم تحديث فئة {ok} صنفاً — فشل {failed}', { ok, failed })
          : t('تم تحديث فئة {count} صنف', { count: ok })
      )
    } else {
      message.error(firstError || t('فشل تحديث الفئة'))
    }
    setSelectedRowKeys([])
    setBulkCategory(undefined)
    await queryClient.invalidateQueries({ queryKey: ['products'] })
  }

  const closeCategoryEditor = () => setEditingCatId(null)

  const reloadAll = () => { void productsQuery.refetch(); void alertsQuery.refetch(); void categoriesQuery.refetch() }

  const expiringIds = useMemo(() => {
    const s = new Set<number>()
    for (const e of alerts.expiry) {
      const id = Number(e.product_id ?? e.id)
      if (id) s.add(id)
    }
    return s
  }, [alerts])

  const rowExpiry = (r: P): string => {
    const hit = alerts.expiry.find((e) => Number(e.product_id ?? e.id) === Number(r.id))
    const d = String(hit?.expiry_date ?? hit?.expiryDate ?? r.expiry_date ?? '')
    return d
  }

  const isRowExpired = (r: P): boolean => isExpiredDate(rowExpiry(r))

  const kpis = useMemo(() => {
    const total = overview.length
    const ok = overview.filter((r) => rowStatus(r) === 'ok').length
    const low = overview.filter((r) => rowStatus(r) === 'low').length
    const out = overview.filter((r) => rowStatus(r) === 'out').length
    const exp = expiringIds.size
    const expired = overview.filter((r) => isRowExpired(r)).length
    const pct = (n: number) => (total ? Math.round((n / total) * 100) : 0)
    return { total, ok, low, out, exp, expired, pctOk: pct(ok), pctOut: pct(out), pctExpired: pct(expired) }
  }, [overview, expiringIds])

  const filtered = useMemo(() => {
    const q = search.trim()
    return overview.filter((r) => {
      if (catFilter !== 'all' && Number(r.category_id) !== Number(catFilter)) return false
      const st = rowStatus(r)
      if (statusFilter === 'ok' && st !== 'ok') return false
      if (statusFilter === 'low' && st !== 'low') return false
      if (statusFilter === 'out' && st !== 'out') return false
      if (statusFilter === 'expired' && !isRowExpired(r)) return false
      if (!productMatchesQuery(r, q)) return false
      return true
    })
  }, [overview, search, catFilter, statusFilter])

  useEffect(() => { setPage(1); setSelectedRowKeys([]) }, [search, catFilter, statusFilter])

  const pageRows = useMemo(() => filtered.slice((page - 1) * pageSize, page * pageSize), [filtered, page, pageSize])

  // لا تترك الصفحة الحالية خارج النطاق بعد تغيير الفلاتر أو حجم الصفحة
  useEffect(() => {
    const lastPage = Math.max(1, Math.ceil(filtered.length / pageSize))
    if (page > lastPage) setPage(lastPage)
  }, [filtered.length, pageSize, page])

  // صور المنتجات: تُجلب فقط للصفوف المعروضة (القائمة الكاملة لا تحمل Base64)
  const [imageMap, setImageMap] = useState<Record<number, string>>({})
  const imageMapRef = useRef<Record<number, string>>({})
  const requestedImageIds = useRef<Set<number>>(new Set())
  const loadImages = useCallback(async (rows: P[]) => {
    const ids = rows
      .map((r) => Number(r.id))
      .filter((id) => Number.isFinite(id) && id > 0 && !imageMapRef.current[id] && !requestedImageIds.current.has(id))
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
  useEffect(() => { void loadImages(pageRows) }, [pageRows, loadImages])
  const imageOf = (r: P): string => imageMap[Number(r.id)] || String(r.image_path || '')

  // مسح الباركود بالكاميرا (نسخة الهاتف/الويب فقط): تصفية الجدول على الصنف
  const handleCameraScan = useCallback(
    async (code: string): Promise<boolean> => {
      const found = await resolveProductByBarcode(code)
      if (!found) {
        message.warning(t('لا يوجد صنف بهذا الباركود'))
        return false
      }
      const product = found.product
      const nextSearch = String(product.barcode ?? '').trim() || String(product.name ?? '').trim() || found.code
      setStatusFilter('all')
      setCatFilter('all')
      setSearch(nextSearch)
      setPage(1)
      message.success(productLabel(product))
      return true
    },
    []
  )

  const doDelete = (r: P) => {
    Modal.confirm({
      title: t('حذف المنتج؟'),
      content: t('سيتم حذف "{name}" من المخزون', { name: String(r.name) }),
      okText: t('حذف'), cancelText: t('إلغاء'), okButtonProps: { danger: true },
      onOk: async () => {
        try {
          await api.products.delete(Number(r.id))
          message.success(t('تم الحذف'))
          reloadAll()
        } catch (e: unknown) { message.error(e instanceof Error ? e.message : t('فشل الحذف')) }
      },
    })
  }

  /* ─────────── دفعات المخزون (FIFO) لصنف ─────────── */
  const [batchProduct, setBatchProduct] = useState<P | null>(null)
  const [batchRows, setBatchRows] = useState<P[]>([])
  const [batchLoading, setBatchLoading] = useState(false)
  const openBatches = async (r: P) => {
    setBatchProduct(r)
    setBatchRows([])
    setBatchLoading(true)
    try {
      const res = await api.inventory.batches(Number(r.id)) as unknown
      const rows = Array.isArray(res) ? res : ((res as { data?: unknown[] })?.data || [])
      setBatchRows(rows as P[])
    } catch (e: unknown) {
      message.error(e instanceof Error ? e.message : t('تعذّر تحميل الدفعات'))
    } finally {
      setBatchLoading(false)
    }
  }

  /* ─────────── الجرد: إنشاء مسودة ثم إكمال ─────────── */
  type CountRow = {
    product_id: number
    name: string
    barcode: string
    extra_barcodes: string[]
    unit: string
    system: number
    counted: number
  }
  const [countOpen, setCountOpen] = useState(false)
  const [countRows, setCountRows] = useState<CountRow[]>([])
  const [countId, setCountId] = useState<number | null>(null)
  const [countSaving, setCountSaving] = useState(false)
  const [countSearch, setCountSearch] = useState('')
  const [countPage, setCountPage] = useState(1)
  const openCount = () => {
    setCountId(null)
    setCountSearch('')
    setCountPage(1)
    setCountRows(overview.map((p) => ({
      product_id: Number(p.id),
      name: String(p.name ?? ''),
      barcode: String(p.barcode ?? ''),
      extra_barcodes: Array.isArray(p.extra_barcodes) ? (p.extra_barcodes as unknown[]).map(String) : [],
      unit: String(p.unit || 'pcs'),
      system: num(p.quantity),
      counted: num(p.quantity),
    })))
    setCountOpen(true)
  }
  // التصفية للعرض فقط — الحفظ يستخدم countRows كاملة
  const filteredCountRows = useMemo(
    () => countRows.filter((r) => productMatchesQuery(r, countSearch)),
    [countRows, countSearch]
  )
  // مسح الباركود داخل بطاقة الجرد: يصفّي الجدول على الصنف تمهيداً لإدخال كميته
  const handleCountScan = useCallback(async (code: string): Promise<boolean> => {
    const found = await resolveProductByBarcode(code)
    if (!found) {
      message.warning(t('لا يوجد صنف بهذا الباركود'))
      return false
    }
    let product = found.product
    const pid = Number(product.id)
    if (!Number.isFinite(pid) || pid <= 0) return false
    if (!countRows.some((r) => r.product_id === pid)) {
      if (countId != null) {
        message.warning(t('الصنف غير موجود في المسودة المحفوظة — أعد فتح بطاقة الجرد لتشمل كل الأصناف'))
        return false
      }
      // الصنف أُنشئ بعد تحميل الصفحة: نجلب تفاصيله الكاملة ليشمل البحث باركوداته الإضافية
      try {
        const full = (await api.products.get(pid)) as Record<string, unknown> | null
        if (full && Number(full.id) === pid) product = full
      } catch {
        // نكمل بالبيانات المتاحة من البحث بالباركود
      }
      const system = num(product.quantity)
      setCountRows((prev) => prev.some((r) => r.product_id === pid) ? prev : [...prev, {
        product_id: pid,
        name: String(product.name ?? ''),
        barcode: String(product.barcode ?? ''),
        extra_barcodes: Array.isArray(product.extra_barcodes) ? (product.extra_barcodes as unknown[]).map(String) : [],
        unit: String(product.unit || 'pcs'),
        system,
        counted: system,
      }])
    }
    setCountSearch(String(product.barcode ?? found.code ?? product.name ?? ''))
    setCountPage(1)
    message.success(productLabel(product))
    return true
  }, [countRows, countId])
  const saveCount = async (complete: boolean) => {
    if (countRows.length === 0) return message.warning(t('لا توجد أصناف للجرد'))
    setCountSaving(true)
    try {
      let id = countId
      if (id == null) {
        const created = await api.inventory.countsCreate({
          items: countRows.map((r) => ({
            product_id: r.product_id,
            // الخادم يعيد احتساب الكمية الدفترية بنفسه — نرسلها للتوافق فقط
            system_quantity: r.system,
            counted_quantity: Number(r.counted) || 0,
          })),
        }) as { id?: number }
        id = Number(created?.id)
        if (!id) throw new Error(t('تعذّر إنشاء الجرد'))
        setCountId(id)
      }
      if (complete) {
        await api.inventory.countsComplete(id)
        message.success(t('تم اعتماد الجرد وتحديث المخزون'))
        setCountOpen(false)
        reloadAll()
      } else {
        message.success(t('تم حفظ الجرد كمسودة — يمكنك اعتماده الآن'))
      }
    } catch (e: unknown) {
      message.error(e instanceof Error ? e.message : t('فشل الجرد'))
    } finally {
      setCountSaving(false)
    }
  }

  /**
   * تصدير المخزون إلى ملف Excel حقيقي (xlsx) لا CSV.
   * ملف CSV كان يظهر في Excel على Windows بأحرف مشوّهة (ترميز/فاصل أعمدة)،
   * أما xlsx فيحفظ العربية كاملة ويعرض الأرقام كأرقام طبيعية.
   */
  const doExport = () => {
    const stName = (r: P) => ({ ok: t('متوفر'), low: t('قليل'), out: t('نافذ') } as const)[rowStatus(r)]
    const currency = currencySymbol()
    const columns = [
      { header: t('المنتج'), type: 'text' as const, width: 34 },
      { header: t('الباركود'), type: 'text' as const, width: 18 },
      { header: t('الفئة'), type: 'text' as const, width: 20 },
      { header: t('الحالة'), type: 'text' as const, width: 12 },
      { header: t('الكمية'), type: 'int' as const, width: 12 },
      { header: t('الحد الأدنى'), type: 'int' as const, width: 12 },
      { header: `${t('سعر الشراء')} (${currency})`, type: 'money' as const, width: 18 },
      { header: `${t('سعر البيع')} (${currency})`, type: 'money' as const, width: 18 },
      { header: t('تاريخ الانتهاء'), type: 'text' as const, width: 16 },
    ]
    const rows = filtered.map((r) => {
      const expiry = rowExpiry(r)
      return [
        String(r.name ?? ''),
        String(r.barcode ?? ''),
        String(r.category_name ?? ''),
        stName(r),
        num(r.quantity),
        num(r.min_quantity),
        num(r.purchase_price),
        num(r.sale_price),
        expiry ? formatDateOnly(expiry) : '',
      ]
    })
    const totalQty = filtered.reduce((sum, r) => sum + num(r.quantity), 0)

    downloadXlsx(
      {
        sheetName: t('قائمة المخزون'),
        title: t('قائمة المخزون'),
        meta: [
          t('عدد الأصناف: {count}', { count: filtered.length }),
          t('تاريخ التصدير: {date}', { date: formatDate(new Date().toISOString()) }),
        ],
        columns,
        rows,
        summary: [
          { label: t('عدد الأصناف'), value: filtered.length, type: 'int' as const },
          { label: t('إجمالي الكميات'), value: totalQty },
        ],
      },
      `stock-${fileDateStamp()}.xlsx`
    )
    message.success(t('تم تصدير {count} صنف', { count: filtered.length }))
  }

  const statusBadge = (st: 'ok' | 'low' | 'out') =>
    st === 'ok' ? <Tag color="green">{t('متوفر')}</Tag> : st === 'low' ? <Tag color="orange">{t('قليل')}</Tag> : <Tag color="red">{t('نافذ')}</Tag>

  const qtyPill = (r: P) => {
    const st = rowStatus(r)
    const bg = st === 'ok' ? '#e6f6ec' : st === 'low' ? '#fff4e5' : '#fdecec'
    const color = st === 'ok' ? '#2e9e5b' : st === 'low' ? '#e8721d' : '#e53935'
    return <span style={{ background: bg, color, fontWeight: 800, borderRadius: 12, padding: '2px 14px', display: 'inline-block', minWidth: 52, textAlign: 'center' }}>{formatStockByUnit(num(r.quantity), String(r.unit || 'pcs'), Number(r.pack_size) || 1)}</span>
  }

  const validityBadge = (r: P) => {
    const d = rowExpiry(r)
    if (!d) return <Text type="secondary">—</Text>
    return isExpiredDate(d) ? <Tag color="red">{t('منتهي')}</Tag> : <Tag color="green">{t('صالح')}</Tag>
  }

  const columns = [
    { title: t('صورة'), width: 62, render: (_: unknown, r: P) => {
      const src = imageOf(r)
      return src
        ? <img src={src} alt="" style={{ width: 50, height: 50, objectFit: 'cover', borderRadius: 10, border: '1px solid #eef1f6' }} />
        : <span style={{ width: 50, height: 50, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', background: '#f5f7fa', borderRadius: 10, fontSize: 24 }}>📦</span>
    } },
    { title: t('اسم المنتج'), render: (_: unknown, r: P) => <b>{String(r.name ?? '')}</b> },
    { title: t('الباركود'), dataIndex: 'barcode', render: (v: unknown) => <span dir="ltr" style={{ fontFamily: 'monospace', fontSize: 12 }}>{String(v ?? '—')}</span> },
    {
      title: t('الفئة'), render: (_: unknown, r: P) => {
        const id = Number(r.id)
        const currentId = r.category_id == null ? undefined : Number(r.category_id)
        const n = String(r.category_name ?? '—')
        if (editingCatId === id) {
          return (
            <Select
              autoFocus
              open
              showSearch
              size="small"
              style={{ width: 190 }}
              placeholder={t('بدون فئة')}
              defaultValue={currentId ?? 'none'}
              optionFilterProp="label"
              options={[
                { value: 'none', label: t('بدون فئة') },
                ...categories.map((c) => ({ value: c.id, label: c.name })),
              ]}
              onBlur={() => closeCategoryEditor()}
              onChange={(v) => {
                closeCategoryEditor()
                const next = v === 'none' || v == null ? null : Number(v)
                if ((next ?? null) !== (currentId ?? null)) void changeCategory(id, next)
              }}
            />
          )
        }
        const c = catColor(n)
        return (
          <span
            role="button"
            tabIndex={0}
            data-testid={`stock-cat-${id}`}
            title={t('تغيير الفئة')}
            onClick={() => setEditingCatId(id)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault()
                setEditingCatId(id)
              }
            }}
            style={{
              cursor: 'pointer',
              background: `${c}18`,
              color: c,
              borderRadius: 12,
              padding: '2px 12px',
              fontSize: 12,
              fontWeight: 700,
              whiteSpace: 'nowrap',
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
            }}
          >
            {n}
            {catSavingId === id ? <LoadingOutlined /> : <EditOutlined style={{ fontSize: 10, opacity: 0.75 }} />}
          </span>
        )
      },
    },
    { title: t('الحالة'), render: (_: unknown, r: P) => statusBadge(rowStatus(r)) },
    { title: t('الكمية الحالية'), render: (_: unknown, r: P) => qtyPill(r) },
    { title: t('الكمية الدنيا'), render: (_: unknown, r: P) => formatStockByUnit(num(r.min_quantity), String(r.unit || 'pcs'), Number(r.pack_size) || 1) },
    { title: t('سعر الشراء'), render: (_: unknown, r: P) => fmt(num(r.purchase_price)) },
    { title: t('سعر البيع'), render: (_: unknown, r: P) => fmt(num(r.sale_price)) },
    { title: t('تاريخ الانتهاء'), render: (_: unknown, r: P) => { const d = rowExpiry(r); return d ? formatDate(d) : '—' } },
    { title: t('الصلاحية'), render: (_: unknown, r: P) => validityBadge(r) },
    {
      title: t('إجراءات'), width: 130, render: (_: unknown, r: P) => (
        <Space size={4}>
          <Button size="small" type="text" icon={<DatabaseOutlined style={{ color: '#6d28d9' }} />} title={t('دفعات المخزون')} onClick={() => void openBatches(r)} />
          <Button size="small" type="text" icon={<EditOutlined style={{ color: '#1976d2' }} />} title={t('تعديل')} onClick={() => navigate(`/products?edit=${Number(r.id)}`)} />
          <Button size="small" type="text" icon={<DeleteOutlined style={{ color: '#e53935' }} />} title={t('حذف')} onClick={() => doDelete(r)} />
        </Space>
      ),
    },
  ]

  const itemsView = (
    <div>
      {/* شريط الأدوات */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 12, flexWrap: 'wrap' }}>
        <Space wrap className="filter-row">
          <Button type={statusFilter === 'all' ? 'primary' : 'default'} style={royalActive(statusFilter === 'all')} icon={<FilterOutlined />} onClick={() => { setStatusFilter('all'); setCatFilter('all'); setSearch('') }}>{t('الكل')}</Button>
          <Select value={statusFilter} onChange={setStatusFilter} style={{ width: 140 }} options={[
            { value: 'all', label: t('عرض الكل') },
            { value: 'ok', label: t('متوفر') },
            { value: 'low', label: t('قليل') },
            { value: 'out', label: t('نافذ') },
            { value: 'expired', label: t('منتهية الصلاحية') },
          ]} />
          <Select value={catFilter} onChange={setCatFilter} style={{ width: 210 }} placeholder={t('جميع الفئات')} options={[
            { value: 'all', label: t('جميع الفئات') },
            ...categories.map((c) => ({ value: c.id, label: c.name })),
          ]} />
          <Input placeholder={t('ابحث بالاسم أو الباركود...')} value={search} onChange={(e) => setSearch(e.target.value)} prefix={<SearchOutlined />} allowClear style={{ width: 220 }} />
          <CameraScanCard variant="button" onDetected={handleCameraScan} label={t('مسح')} title={t('مسح باركود الصنف بالكاميرا')} />
        </Space>
        <Space>
          <Button icon={<AuditOutlined />} onClick={openCount} disabled={productsQuery.isLoading}>{t('جرد المخزون')}</Button>
          <Button icon={<DownloadOutlined />} onClick={doExport}>{t('تصدير')}</Button>
          <Button icon={<ReloadOutlined />} loading={loading} onClick={reloadAll}>{t('تحديث')}</Button>
        </Space>
      </div>

      <div className="stock-body" style={{ display: 'flex', gap: 12, alignItems: 'flex-start' }}>
        {/* الجدول */}
        <div style={{ flex: 1, minWidth: 0, background: '#fff', border: '1px solid #eef1f6', borderRadius: 12, padding: 8 }}>
          {selectedRowKeys.length > 0 && (
            <div data-testid="stock-bulk-bar" style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', padding: '4px 4px 10px', borderBottom: '1px solid #f1f5f9', marginBottom: 8 }}>
              <Tag color="blue" style={{ margin: 0 }}>{t('محدد: {count}', { count: selectedRowKeys.length })}</Tag>
              <Select
                value={bulkCategory}
                onChange={(v) => setBulkCategory(v)}
                style={{ width: 220 }}
                placeholder={t('اختر الفئة الجديدة')}
                showSearch
                optionFilterProp="label"
                data-testid="stock-bulk-category"
                options={[
                  { value: 'none', label: t('بدون فئة') },
                  ...categories.map((c) => ({ value: c.id, label: c.name })),
                ]}
              />
              <Button type="primary" loading={bulkSaving} disabled={bulkCategory === undefined} onClick={() => void applyBulkCategory()}>
                {t('تغيير فئة المحدد')}
              </Button>
              <Button onClick={() => { setSelectedRowKeys([]); setBulkCategory(undefined) }}>{t('إلغاء التحديد')}</Button>
            </div>
          )}
          <Table
            rowKey="id"
            dataSource={pageRows}
            columns={columns as never}
            loading={loading}
            pagination={false}
            size="small"
            locale={{ emptyText: t('لا توجد أصناف') }}
            scroll={{ x: 1100 }}
            rowSelection={{
              selectedRowKeys,
              preserveSelectedRowKeys: true,
              onChange: (keys) => setSelectedRowKeys(keys),
            }}
          />
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 8, flexWrap: 'wrap', gap: 8 }}>
            <Text type="secondary" style={{ fontSize: 12 }}>{t('إجمالي المنتجات: {count}', { count: filtered.length })}</Text>
            <Pagination
              size="small"
              current={page}
              pageSize={pageSize}
              total={filtered.length}
              showSizeChanger
              pageSizeOptions={['10', '20', '50', '100']}
              onChange={(nextPage, nextSize) => { setPage(nextPage); setPageSize(nextSize) }}
            />
          </div>
        </div>

        {/* الفئات */}
        <Card size="small" title={t('الفئات')} style={{ width: 190, flexShrink: 0, borderRadius: 12 }} styles={{ body: { padding: 8 } }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            <Button type={catFilter === 'all' ? 'primary' : 'text'} block style={{ textAlign: 'right', justifyContent: 'flex-start', ...royalActive(catFilter === 'all') }} icon={<AppstoreOutlined />} onClick={() => setCatFilter('all')}>{t('الكل')}</Button>
            {categories.map((c) => (
              <Button key={c.id} type={catFilter === c.id ? 'primary' : 'text'} block style={{ textAlign: 'right', justifyContent: 'flex-start', ...royalActive(catFilter === c.id) }} icon={catIcon(c.name)} onClick={() => setCatFilter(c.id)}>{c.name}</Button>
            ))}
            <Button type="dashed" block icon={<PlusOutlined />} onClick={() => navigate('/categories')} style={{ marginTop: 4 }}>{t('إضافة')}</Button>
          </div>
        </Card>
      </div>
    </div>
  )

  return (
    <div className="page stock-page" style={{ padding: 16 }}>
      <div className="page-head" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
        <div>
          <Title level={4} style={{ margin: 0 }}>{t('المخزون')}</Title>
          <Text type="secondary" style={{ fontSize: 12 }}>{t('إدارة ومراقبة جميع الأصناف في المخزون')}</Text>
        </div>
      </div>

      {/* تبويبات حالات المخزون — بطاقات إبداعية */}
      <div className="stock-tabs">
        {([
          { key: 'all', title: t('إجمالي المنتجات'), value: kpis.total, sub: t('كل الأصناف في المخزون'), color: '#1976d2', bg: '#e8f1fd', icon: <AppstoreOutlined /> },
          { key: 'ok', title: t('المنتجات المتوفرة'), value: kpis.ok, sub: t('{pct}٪ من الإجمالي', { pct: kpis.pctOk }), color: '#2e9e5b', bg: '#e6f6ec', icon: <CheckCircleOutlined /> },
          { key: 'low', title: t('منخفض المخزون'), value: kpis.low, sub: t('تحت الحد الأدنى'), color: '#e8721d', bg: '#fdf1e7', icon: <WarningOutlined /> },
          { key: 'out', title: t('المنتجات النافذة'), value: kpis.out, sub: t('{pct}٪ من الإجمالي', { pct: kpis.pctOut }), color: '#e53935', bg: '#fdecec', icon: <CloseCircleOutlined /> },
          { key: 'expired', title: t('منتهية الصلاحية'), value: kpis.expired, sub: t('{pct}٪ من الإجمالي', { pct: kpis.pctExpired }), color: '#6d28d9', bg: '#f1e8fd', icon: <CalendarOutlined /> },
        ] as const).map((tab) => (
          <button
            key={tab.key}
            className={`stock-tab${statusFilter === tab.key ? ' active' : ''}`}
            style={{ '--tc': tab.color, '--tbg': tab.bg } as React.CSSProperties}
            onClick={() => setStatusFilter(tab.key as StatusKey)}
          >
            <span className="stock-tab-bg">{tab.icon}</span>
            <span className="stock-tab-row">
              <span className="stock-tab-badge">{tab.icon}</span>
              <span>
                <span className="stock-tab-num">{tab.value}</span>
                <span className="stock-tab-lbl">{tab.title}</span>
              </span>
            </span>
            <span className="stock-tab-sub">{tab.sub}</span>
            {statusFilter === tab.key && <span className="stock-tab-dot" />}
          </button>
        ))}
      </div>

      {itemsView}

      {/* ── تنبيهات الصلاحية (من /api/inventory/alerts) ── */}
      {alerts.expiry.length > 0 && (
        <div style={{ display: 'flex', gap: 12, marginTop: 12, flexWrap: 'wrap' }}>
          {alerts.expiry.length > 0 && (
            <Card
              size="small"
              title={<><CalendarOutlined style={{ color: '#e8721d' }} /> {t('تنبيهات الصلاحية')}</>}
              style={{ flex: '1 1 320px', borderRadius: 12 }}
            >
              {alerts.expiry.slice(0, 10).map((e, i) => {
                const d = String(e.expiry_date ?? '')
                return (
                  <div key={`${e.id ?? e.product_id}-${i}`} style={{ display: 'flex', justifyContent: 'space-between', gap: 8, padding: '4px 0', borderBottom: '1px solid #f1f5f9' }}>
                    <span style={{ fontWeight: 600 }}>{String(e.name ?? e.product_name ?? '')}</span>
                    <span style={{ whiteSpace: 'nowrap' }}>
                      <Tag color={isExpiredDate(d) ? 'red' : 'orange'}>{d ? formatDate(d) : '—'}</Tag>
                      <Text type="secondary" style={{ fontSize: 12 }}>{t('متبقٍ: {qty}', { qty: fmt(e.remaining_quantity ?? e.totalRemaining ?? 0) })}</Text>
                    </span>
                  </div>
                )
              })}
            </Card>
          )}
        </div>
      )}

      {/* ── دفعات المخزون لصنف ── */}
      <Modal
        open={batchProduct != null}
        onCancel={() => setBatchProduct(null)}
        title={t('دفعات المخزون — {name}', { name: String(batchProduct?.name ?? '') })}
        footer={<Button onClick={() => setBatchProduct(null)}>{t('إغلاق')}</Button>}
        width={820}
        destroyOnHidden
      >
        <Table
          rowKey="id"
          size="small"
          loading={batchLoading}
          dataSource={batchRows}
          pagination={false}
          locale={{ emptyText: t('لا توجد دفعات لهذا الصنف') }}
          columns={[
            { title: '#', render: (_: unknown, __: P, i: number) => i + 1, width: 50 },
            { title: t('الكمية الأصلية'), render: (_: unknown, r: P) => formatStockByUnit(num(r.quantity), String(batchProduct?.unit || 'pcs'), Number(batchProduct?.pack_size) || 1) },
            { title: t('المتبقي'), render: (_: unknown, r: P) => <b>{formatStockByUnit(num(r.remaining_quantity), String(batchProduct?.unit || 'pcs'), Number(batchProduct?.pack_size) || 1)}</b> },
            { title: t('سعر الشراء'), render: (_: unknown, r: P) => fmt(r.purchase_price) },
            { title: t('الصلاحية'), render: (_: unknown, r: P) => { const d = String(r.expiry_date ?? ''); return d ? <Tag color={isExpiredDate(d) ? 'red' : 'green'}>{formatDate(d)}</Tag> : <Text type="secondary">—</Text> } },
            { title: t('التاريخ'), render: (_: unknown, r: P) => r.created_at ? formatDate(String(r.created_at)) : '—' },
          ] as never}
        />
      </Modal>

      {/* ── جرد المخزون: إنشاء/اعتماد ── */}
      <Modal
        open={countOpen}
        onCancel={() => setCountOpen(false)}
        title={t('جرد المخزون')}
        width={900}
        destroyOnHidden
        footer={[
          <Button key="cancel" onClick={() => setCountOpen(false)}>{t('إغلاق')}</Button>,
          <Button key="draft" loading={countSaving} disabled={countId != null} onClick={() => void saveCount(false)}>{t('حفظ كمسودة')}</Button>,
          <Button key="complete" type="primary" loading={countSaving} onClick={() => void saveCount(true)}>{countId != null ? t('اعتماد الجرد') : t('بدء واعتماد الجرد')}</Button>,
        ]}
      >
        <Text type="secondary" style={{ fontSize: 12 }}>
          {countId != null
            ? t('تم حفظ الجرد رقم #{id} — اضغط «اعتماد الجرد» لتطبيق الفروق على المخزون.', { id: countId })
            : t('أدخل الكمية المجرودة لكل صنف. الكمية الدفترية تُحسب على الخادم عند الحفظ.')}
        </Text>
        <Text type="secondary" style={{ display: 'block', fontSize: 12, marginTop: 4 }}>
          {t('البحث والمسح يصفّيان العرض فقط — الحفظ والاعتماد يشملان كل الأصناف')}
        </Text>
        <div style={{ display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap', alignItems: 'center' }}>
          <Input
            allowClear
            value={countSearch}
            onChange={(e) => { setCountSearch(e.target.value); setCountPage(1) }}
            placeholder={t('ابحث بالاسم أو الباركود...')}
            prefix={<SearchOutlined />}
            style={{ flex: 1, minWidth: 200 }}
          />
          <CameraScanCard
            variant="button"
            onDetected={handleCountScan}
            label={t('مسح')}
            title={t('مسح باركود الصنف بالكاميرا')}
          />
          <Text type="secondary" style={{ fontSize: 12 }}>
            {t('عرض {shown} من {total}', { shown: filteredCountRows.length, total: countRows.length })}
          </Text>
        </div>
        <Table
          rowKey="product_id"
          size="small"
          style={{ marginTop: 10 }}
          dataSource={filteredCountRows}
          pagination={{
            current: countPage,
            pageSize: 50,
            total: filteredCountRows.length,
            onChange: (p) => setCountPage(p),
            showSizeChanger: false,
            showTotal: (total) => t('إجمالي المنتجات: {count}', { count: total }),
          }}
          scroll={{ y: 420 }}
          columns={[
            { title: t('المنتج'), dataIndex: 'name', render: (v: string) => <b>{v}</b> },
            { title: t('الباركود'), width: 150, render: (_: unknown, r: CountRow) => <span dir="ltr" style={{ fontFamily: 'monospace', fontSize: 12 }}>{r.barcode || '—'}</span> },
            { title: t('الكمية الدفترية'), align: 'center', width: 130, render: (_: unknown, r: CountRow) => fmt(r.system) },
            {
              title: t('الكمية المجرودة'),
              width: 160,
              align: 'center',
              render: (_: unknown, r: CountRow) => (
                <InputNumber
                  min={0}
                  precision={3}
                  value={r.counted}
                  disabled={countId != null}
                  onChange={(v) => setCountRows((prev) => prev.map((x) => x.product_id === r.product_id ? { ...x, counted: Number(v) || 0 } : x))}
                  style={{ width: '100%' }}
                />
              ),
            },
            {
              title: t('الفرق'),
              width: 110,
              align: 'center',
              render: (_: unknown, r: CountRow) => {
                const diff = Math.round((r.counted - r.system) * 1000) / 1000
                return diff === 0 ? <Text type="secondary">0</Text> : <Tag color={diff > 0 ? 'green' : 'red'}>{diff > 0 ? '+' : ''}{fmt(diff)}</Tag>
              },
            },
          ] as never}
        />
      </Modal>
    </div>
  )
}

export default Stock
