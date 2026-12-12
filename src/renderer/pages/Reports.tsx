import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { Table, Button, Tag, Select, DatePicker, Empty, Spin } from 'antd'
import { currencySymbol } from '../stores/settingsStore'
import {
  AlertOutlined,
  ArrowDownOutlined,
  ArrowUpOutlined,
  BarChartOutlined,
  BellOutlined,
  CalendarOutlined,
  DashboardOutlined,
  DatabaseOutlined,
  DownloadOutlined,
  FileExcelOutlined,
  FundOutlined,
  LineChartOutlined,
  LockOutlined,
  PieChartOutlined,
  ReloadOutlined,
  RiseOutlined,
  RollbackOutlined,
  SearchOutlined,
  ShoppingCartOutlined,
  ShoppingOutlined,
  TeamOutlined,
  WalletOutlined,
} from '@ant-design/icons'
import { api, isWebMode } from '../api/client'
import { Money } from '../components/common/Money'
import { ZoomControl } from '../components/common/ZoomControl'
import { isStandaloneReports } from '../utils/posWindow'
import { StatCard, type Tone } from '../components/reports/StatCard'
import { ReportsGate } from '../components/reports/ReportsGate'
import { ReportCard } from '../components/reports/ReportCard'
import { TrendChart } from '../components/reports/TrendChart'
import { DonutChart } from '../components/reports/DonutChart'
import { formatDate } from '../utils/format'
import { t } from '../../common/i18n'
import { formatStockByUnit } from '../../common/utils/units'
import '../styles/reports-dashboard.css'
import dayjs from 'dayjs'
import { message } from 'antd'

type R = Record<string, unknown>

const num = (v: unknown): number => Number(v ?? 0)
const int = (v: unknown): string => num(v).toLocaleString('en-US')
const arrOf = (v: unknown): R[] => {
  if (Array.isArray(v)) return v as R[]
  const d = (v as { data?: unknown })?.data
  return Array.isArray(d) ? (d as R[]) : []
}
const pct1 = (v: unknown): string => `${num(v).toLocaleString('en-US', { maximumFractionDigits: 1 })}٪`
const MONTHS = ['جانفي', 'فيفري', 'مارس', 'أفريل', 'ماي', 'جوان', 'جويلية', 'أوت', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر']

/** قيمة مؤجّلة (debounce) — لبحث المنتج أثناء الكتابة دون إغراق الخادم */
function useDebouncedValue<T>(value: T, delay = 300): T {
  const [debounced, setDebounced] = useState(value)
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delay)
    return () => clearTimeout(timer)
  }, [value, delay])
  return debounced
}

const weeklyRows = (rows: R[]): R[] => rows.map((r) => ({ ...r, lbl: t('أسبوع {n}', { n: String(String(r.date ?? '').split('-W')[1] ?? r.date) }) }))
const monthlyRows = (rows: R[]): R[] => rows.map((r) => {
  const [y, m] = String(r.date ?? '').split('-')
  return { ...r, lbl: m && y ? `${t(MONTHS[Number(m) - 1] ?? m)} ${y}` : String(r.date ?? '') }
})

const SECTIONS: { key: string; label: string; title: string; sub: string; tone: Tone; icon: React.ReactNode; exportType: string }[] = [
  { key: 'overview', label: 'نظرة عامة', title: 'نظرة عامة على الأداء', sub: 'اطّلع على أداء متجرك بأرقام واضحة', tone: 'brand', icon: <DashboardOutlined />, exportType: 'sales' },
  { key: 'sales', label: 'المبيعات', title: 'تقرير المبيعات', sub: 'المبيعات اليومية والأسبوعية والشهرية وأفضل المنتجات', tone: 'sales', icon: <ShoppingCartOutlined />, exportType: 'sales' },
  { key: 'purchases', label: 'المشتريات', title: 'تقرير المشتريات', sub: 'المشتريات حسب المورد والفترة والمنتجات الأكثر شراءً', tone: 'purchase', icon: <ShoppingOutlined />, exportType: 'purchases' },
  { key: 'inventory', label: 'المخزون', title: 'تقرير المخزون', sub: 'قيمة المخزون بسعر التكلفة والقيمة المتوقعة بالبيع', tone: 'inventory', icon: <DatabaseOutlined />, exportType: 'inventory' },
  { key: 'profit', label: 'الأرباح', title: 'تقرير الأرباح', sub: 'إجمالي الربح وصافي الربح والهامش والربح حسب المنتج والقسم', tone: 'profit', icon: <FundOutlined />, exportType: 'profit' },
  { key: 'expenses', label: 'المصاريف', sub: 'المصاريف حسب النوع واليوم والشهر ومقارنة الفترات', title: 'تقرير المصاريف', tone: 'expense', icon: <WalletOutlined />, exportType: 'expenses' },
  { key: 'debts', label: 'الديون', title: 'تقرير الديون', sub: 'الديون المتبقية والمدفوعات وسجل التسديد وأعمار الديون', tone: 'debt', icon: <TeamOutlined />, exportType: 'debts' },
  { key: 'returns', label: 'المرتجعات', title: 'تقرير المرتجعات', sub: 'قيمة ونسبة المرتجعات وأكثر المنتجات مرتجعاً', tone: 'debt', icon: <RollbackOutlined />, exportType: 'returns' },
]

type Preset = 'day' | 'week' | 'month' | 'last30' | 'custom'

const ReportsDashboard: React.FC<{ onLock: () => void }> = ({ onLock }) => {
  const [range, setRange] = useState<[dayjs.Dayjs, dayjs.Dayjs]>([dayjs().subtract(30, 'day'), dayjs()])
  const [presetKey, setPresetKey] = useState<Preset>('last30')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [salesRep, setSalesRep] = useState<R>({})
  const [purchases, setPurchases] = useState<R>({})
  const [inventory, setInventory] = useState<R>({})
  const [profit, setProfit] = useState<R>({})
  const [expensesRep, setExpensesRep] = useState<R>({})
  const [debts, setDebts] = useState<R>({})
  const [returns, setReturns] = useState<R>({})
  const [suppliers, setSuppliers] = useState<R[]>([])
  const [customers, setCustomers] = useState<R[]>([])
  const [supplierId, setSupplierId] = useState<number | undefined>(undefined)
  const [customerId, setCustomerId] = useState<number | undefined>(undefined)
  const [activeTab, setActiveTab] = useState<string>('overview')

  /* ─────────── بطاقة ربح منتج محدد ─────────── */
  const [prodSearch, setProdSearch] = useState('')
  const debouncedProdSearch = useDebouncedValue(prodSearch, 300)
  const [prodOptions, setProdOptions] = useState<{ label: string; id: number }[]>([])
  const [selectedProductId, setSelectedProductId] = useState<number | undefined>(undefined)
  const [productProfit, setProductProfit] = useState<R | null>(null)
  const [prodLoading, setProdLoading] = useState(false)

  /* ─────────── جلب البيانات ─────────── */
  const fetchAll = useCallback(async (params?: { supplier_id?: number; customer_id?: number }, refresh = false) => {
    const q = {
      from: range[0].format('YYYY-MM-DD'),
      to: range[1].format('YYYY-MM-DD'),
      ...(refresh ? { refresh: 1 } : {}),
      ...(params ?? {}),
    }
    const [s, p, inv, pr, e, d, rt, sup, cus] = await Promise.all([
      api.reports.sales(q as unknown as undefined).catch(() => ({})),
      api.reports.purchases(q as unknown as undefined).catch(() => ({})),
      api.reports.inventory(q as unknown as undefined).catch(() => ({})),
      api.reports.profit(q as unknown as undefined).catch(() => ({})),
      api.reports.expenses(q as unknown as undefined).catch(() => ({})),
      api.reports.debts(q as unknown as undefined).catch(() => ({})),
      api.reports.returns(q as unknown as undefined).catch(() => ({})),
      api.suppliers.list({ limit: 100 } as unknown as undefined).catch(() => []),
      api.customers.list({ limit: 100 } as unknown as undefined).catch(() => []),
    ])
    setSalesRep((s as R) || {})
    setPurchases((p as R) || {})
    setInventory((inv as R) || {})
    setProfit((pr as R) || {})
    setExpensesRep((e as R) || {})
    setDebts((d as R) || {})
    setReturns((rt as R) || {})
    setSuppliers(arrOf(sup))
    setCustomers(arrOf(cus))
  }, [range])

  const load = useCallback(async (refresh = false) => {
    setLoading(true)
    setError(null)
    try {
      await fetchAll(undefined, refresh)
    } catch (e: unknown) {
      const m = e instanceof Error ? e.message : t('تعذّر تحميل التقارير')
      setError(m)
      message.error(m)
    } finally {
      setLoading(false)
    }
  }, [fetchAll])

  const loadDebtsDetail = useCallback(async (sid?: number, cid?: number, refresh = false) => {
    const d = await api.reports.debts({
      from: range[0].format('YYYY-MM-DD'),
      to: range[1].format('YYYY-MM-DD'),
      supplier_id: sid,
      customer_id: cid,
      ...(refresh ? { refresh: 1 } : {}),
    } as unknown as undefined).catch(() => ({}))
    setDebts((d as R) || {})
  }, [range])

  /* ─────────── بحث منتج + تحميل أرباحه ─────────── */
  const loadProductOptions = useCallback(async (term: string) => {
    const q = term.trim()
    if (!q) { setProdOptions([]); return }
    try {
      const res = await api.products.list({ search: q, limit: 20 } as unknown as undefined)
      const arr = Array.isArray(res) ? res : ((res as { data?: unknown[] })?.data || [])
      setProdOptions(arr.map((p) => ({ label: String((p as R).name ?? ''), id: Number((p as R).id) })))
    } catch {
      setProdOptions([])
    }
  }, [])

  const loadProductProfit = useCallback(async (id: number, refresh = false) => {
    setProdLoading(true)
    try {
      const d = await api.reports.productProfit({
        product_id: id,
        from: range[0].format('YYYY-MM-DD'),
        to: range[1].format('YYYY-MM-DD'),
        ...(refresh ? { refresh: 1 } : {}),
      } as unknown as undefined)
      setProductProfit((d as R) || null)
    } catch (e: unknown) {
      const m = e instanceof Error ? e.message : t('تعذّر تحميل بيانات المنتج')
      message.error(m)
      setProductProfit(null)
    } finally {
      setProdLoading(false)
    }
  }, [range])

  /**
   * تحديث شامل لزر «تحديث التقارير»: يعيد جلب التقارير الأساسية،
   * ويحافظ على فلتر الديون المحدد وبطاقة ربح المنتج المحدد بدل تصفيرهما.
   */
  const refreshAll = useCallback(async () => {
    await load(true)
    if (supplierId !== undefined || customerId !== undefined) {
      await loadDebtsDetail(supplierId, customerId, true)
    }
    if (selectedProductId !== undefined) {
      await loadProductProfit(selectedProductId, true)
    }
  }, [load, loadDebtsDetail, loadProductProfit, supplierId, customerId, selectedProductId])

  useEffect(() => {
    const v = debouncedProdSearch.trim()
    if (!v) { setProdOptions([]); return }
    void loadProductOptions(v)
  }, [debouncedProdSearch, loadProductOptions])

  useEffect(() => { void load() }, [load])

  const handleExport = useCallback(async (report: string, format: string) => {
    if (report === 'overview') {
      message.info(t('اختر تبويباً محدداً (مبيعات، مخزون…) لتصديره'))
      return
    }
    try {
      const payload = {
        report,
        from: range[0].format('YYYY-MM-DD'),
        to: range[1].format('YYYY-MM-DD'),
        // تصدير الديون يحترم فلتر المورد/الزبون المحدد في الشاشة
        ...(report === 'debts' && supplierId !== undefined ? { supplier_id: supplierId } : {}),
        ...(report === 'debts' && customerId !== undefined ? { customer_id: customerId } : {}),
      }
      const res = (format === 'pdf'
        ? await api.reports.exportPdf(payload)
        : await api.reports.export({ ...payload, format })) as { filePath?: string; printed?: boolean }
      if (format === 'pdf' && isWebMode()) {
        message.success(t('تم تجهيز التقرير للطباعة — اختر «حفظ كـ PDF» في نافذة الطباعة'))
      } else {
        message.success(t('تم حفظ الملف: {path}', { path: res?.filePath || 'report' }))
      }
    } catch (e: unknown) {
      message.error(e instanceof Error ? e.message : t('فشل التصدير'))
    }
  }, [range, supplierId, customerId])

  /* ─────────── مشتقات الفترة ─────────── */
  const from = range[0].startOf('day')
  const to = range[1].endOf('day')
  const days = Math.max(1, to.diff(from, 'day') + 1)
  const isToday = range[0].isSame(range[1], 'day')
  const rangeLabel = isToday
    ? range[0].format('DD/MM/YYYY')
    : `${range[0].format('DD/MM/YYYY')} — ${range[1].format('DD/MM/YYYY')}`

  /* الفلاتر السريعة: نحفظ الاختيار صراحةً بدل استنتاجه من المدى (المدى لا يميّز «اليوم» عن «هذا الأسبوع») */
  const setPreset = (p: Exclude<Preset, 'custom'>) => {
    const now = dayjs()
    if (p === 'day') setRange([now, now])
    else if (p === 'week') setRange([now.startOf('week'), now])
    else if (p === 'month') setRange([now.startOf('month'), now])
    else setRange([now.subtract(30, 'day'), now])
    setPresetKey(p)
  }

  /* ─────────── قيم مجمّعة ─────────── */
  const sT = (salesRep.totals as R) || {}
  const pT = (purchases.totals as R) || {}
  const valuation = (inventory.valuation as R) || {}
  const dT = (debts.totals as R) || {}
  const dPaid = (debts.paid as R) || {}
  const dPartial = (debts.partial as R) || {}
  const aging = (debts.aging as R) || {}
  const rT = (returns.totals as R) || {}
  const eT = (expensesRep.totals as R) || {}
  const byCategory = arrOf(expensesRep.byCategory)

  const salesDaily = useMemo(() => arrOf(salesRep.grouped), [salesRep.grouped])
  const salesWeekly = useMemo(() => weeklyRows(arrOf(salesRep.weekly)), [salesRep.weekly])
  const salesMonthly = useMemo(() => monthlyRows(arrOf(salesRep.monthly)), [salesRep.monthly])
  const purchDaily = arrOf(purchases.grouped)
  const purchWeekly = useMemo(() => weeklyRows(arrOf(purchases.weekly)), [purchases.weekly])
  const purchMonthly = useMemo(() => monthlyRows(arrOf(purchases.monthly)), [purchases.monthly])
  const expDaily = arrOf(expensesRep.grouped)
  const expMonthly = useMemo(() => monthlyRows(arrOf(expensesRep.monthly)), [expensesRep.monthly])
  const invByProduct = arrOf(inventory.byProduct)

  const expiryList = arrOf(inventory.expiryDetails)
  const topExpenseShare = num(eT.total) > 0 && byCategory[0]
    ? Math.round((num(byCategory[0].total) / num(eT.total)) * 1000) / 10 : 0

  const section = SECTIONS.find((x) => x.key === activeTab) || SECTIONS[0]
  const firstLoad = loading && Object.keys(salesRep).length === 0

  /* ─────────── مكوّنات مساعدة ─────────── */
  const grid = (cols: 2 | 3 | 4 | 5, children: React.ReactNode) => <div className={`rep-grid c${cols}`}>{children}</div>
  const money = (v: unknown, color?: string) => <Money value={num(v)} color={color} />

  const chart = (
    data: R[], valueKey: string, color: string, variant: 'area' | 'bars', labelKey = 'date', height = 220,
    extra?: { key: string; color: string; name: string }, name = t('القيمة'),
  ) => (
    <div className="rep-chart" dir="ltr">
      <TrendChart
        data={data} valueKey={valueKey} color={color} variant={variant} height={height} labelKey={labelKey}
        name={name} secondKey={extra?.key} secondColor={extra?.color} secondName={extra?.name}
      />
    </div>
  )

  const moneyTable = (
    rows: R[],
    columns: { title: string; dataIndex?: string; render?: (v: unknown, r: R) => React.ReactNode; width?: number }[],
    opts?: { rowKey?: (r: R) => string; page?: number },
  ) => (
    <div className="rep-table">
      <Table
        rowKey={opts?.rowKey ?? ((r: R) => String(r.id ?? r.product_name ?? r.category_name ?? r.name ?? r.date ?? ''))}
        dataSource={rows}
        columns={columns as never}
        size="small"
        pagination={opts?.page ? { pageSize: opts.page, size: 'small', hideOnSinglePage: true } : false}
        locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t('لا بيانات في هذه الفترة')} /> }}
      />
    </div>
  )

  /* قائمة منتجات مع صورة وشريط تقدّم (نمط الصورة المرجعية) */
  const productBars = (rows: R[], barColor: string, meta: (r: R) => string) => {
    const max = Math.max(1, ...rows.map((r) => num(r.totalQty)))
    if (!rows.length) return <div className="rep-state">{t('لا بيانات في هذه الفترة')}</div>
    return (
      <div className="prod-list">
        {rows.map((r, i) => (
          <div className="prod-row" key={String(r.product_id ?? r.product_name ?? i)}>
            <span className="prod-thumb">
              {r.image_path ? <img src={String(r.image_path)} alt="" /> : <span>📦</span>}
            </span>
            <span className="prod-info">
              <span className="prod-name">{String(r.product_name ?? '—')}</span>
              <span className="prod-meta">{meta(r)}</span>
              <span className="prod-bar" style={{ ['--bar' as string]: barColor }}>
                <i style={{ width: `${Math.max(6, Math.round((num(r.totalQty) / max) * 100))}%` }} />
              </span>
            </span>
            <span className="prod-qty">{t('{qty} قطعة', { qty: int(r.totalQty) })}</span>
          </div>
        ))}
      </div>
    )
  }

  /* ═══════════════════ نظرة عامة ═══════════════════ */
  const marginDaily = arrOf(profit.daily).map((r) => ({ ...r, margin: num(r.revenue) > 0 ? (num(r.grossProfit) / num(r.revenue)) * 100 : 0 }))

  const renderOverview = () => (
    <>
      {/* الصف الأول — بطاقات مرجعية */}
      {grid(4, <>
        <StatCard label={t('إجمالي المبيعات')} hero tone="sales" icon={<ShoppingCartOutlined />}
          value={money(sT.finalAmount)}
          spark={{ data: salesDaily, valueKey: 'finalAmount' }} />
        <StatCard label={t('صافي الربح')} hero tone="profit" icon={<FundOutlined />}
          value={money(profit.netProfit, num(profit.netProfit) >= 0 ? '#15a34a' : '#e0467a')}
          spark={{ data: arrOf(profit.daily), valueKey: 'netProfit' }} />
        <StatCard label={t('إجمالي المشتريات')} hero tone="purchase" icon={<ShoppingOutlined />} value={money(pT.totalAmount)}
          spark={{ data: purchDaily, valueKey: 'totalAmount' }} />
        <StatCard label={t('إجمالي المصاريف')} hero tone="expense" icon={<WalletOutlined />} value={money(eT.total, '#c2410c')}
          spark={{ data: expDaily, valueKey: 'total' }} />
      </>)}

      {/* الصف الثاني */}
      {grid(2, <>
        <StatCard label={t('عدد الفواتير')} tone="brand" icon={<RiseOutlined />} value={int(sT.count)}
          spark={{ data: salesDaily, valueKey: 'count', kind: 'bars' }} />
        <StatCard label={t('هامش الربح الصافي')} tone="purchase" icon={<PieChartOutlined />} value={pct1(profit.netMargin)}
          spark={{ data: marginDaily, valueKey: 'margin' }} />
      </>)}

      <ReportCard title={t('توزيع المبيعات حسب الأقسام')} tone="brand" icon={<PieChartOutlined />}>
        <DonutChart
          data={arrOf(salesRep.salesByCategory).map((r) => ({ name: String(r.category_name ?? '—'), value: num(r.totalRevenue) }))}
          height={200}
          centerLabel={t('إجمالي المبيعات')}
          format={(n) => n.toLocaleString('en-US')}
        />
      </ReportCard>

      {/* الصف السفلي */}
      {grid(3, <>
        <ReportCard title={t('أفضل المنتجات مبيعاً')} tone="sales" icon={<ShoppingCartOutlined />}
          extra={<span className="rep-page-sub">{t('عرض الكل')}</span>}>
          {productBars(arrOf(salesRep.topProducts).slice(0, 3), '#2563eb', (r) => `${t('الكمية')} ${int(r.totalQty)} · ${t('الإيراد')} ${num(r.totalRevenue).toLocaleString('en-US')} ${currencySymbol()} · ${t('الربح')} ${num(r.totalProfit).toLocaleString('en-US')} ${currencySymbol()}`)}
        </ReportCard>

        <ReportCard title={t('أعلى المنتجات تحقيقاً للربح')} tone="profit" icon={<FundOutlined />}>
          {productBars(arrOf(salesRep.topProfitProducts).slice(0, 3), '#10b981', (r) => `${t('المبيعات')} ${num(r.totalRevenue).toLocaleString('en-US')} ${currencySymbol()} · ${t('الربح')} ${num(r.totalProfit).toLocaleString('en-US')} ${currencySymbol()}`)}
        </ReportCard>

        <ReportCard title={t('تنبيهات مهمة')} tone="debt" icon={<BellOutlined />}>
          <div className="alerts">
            <div className="alert-row">
              <span className="alert-ico is-red"><AlertOutlined /></span>
              <span>{t('منتجات منخفضة الكمية:')} <b>{int(inventory.lowStockCount)}</b></span>
            </div>
            <div className="alert-row">
              <span className="alert-ico is-amber"><CalendarOutlined /></span>
              <span>{t('منتجات قريبة من الانتهاء:')} <b>{int(expiryList.length)}</b></span>
            </div>
            <div className="alert-row">
              <span className="alert-ico is-blue"><RollbackOutlined /></span>
              <span>{t('مرتجعات الفترة:')} <b>{int(rT.count)}</b> {t('بقيمة')} {money(rT.totalAmount)}</span>
            </div>
            {num(dT.supplierTotal) > 0 ? (
              <div className="alert-row">
                <span className="alert-ico is-red"><TeamOutlined /></span>
                <span>{t('ديون مستحقة للموردين:')} <b>{money(dT.supplierTotal)}</b></span>
              </div>
            ) : null}
          </div>
        </ReportCard>
      </>)}
    </>
  )

  /* ═══════════════════ المبيعات ═══════════════════ */
  const renderSales = () => (
    <>
      {grid(3, <>
        <StatCard label={t('عدد فواتير البيع')} tone="sales" icon={<ShoppingCartOutlined />} value={int(sT.count)}
          spark={{ data: salesDaily, valueKey: 'count', kind: 'bars' }} />
        <StatCard label={t('إجمالي المبيعات')} hero tone="sales" icon={<RiseOutlined />}
          value={money(sT.finalAmount)}
          spark={{ data: salesDaily, valueKey: 'finalAmount' }} />
        <StatCard label={t('عدد المنتجات المباعة')} tone="sales" icon={<ShoppingOutlined />} value={int(sT.distinctProducts)} />
      </>)}

      <ReportCard title={t('المبيعات اليومية')} tone="sales" icon={<LineChartOutlined />} exportType="sales" onExport={handleExport}>
        {chart(salesDaily, 'finalAmount', '#2563eb', 'area', 'date', 230, undefined, t('المبيعات'))}
      </ReportCard>

      {grid(2, <>
        <ReportCard title={t('المبيعات الأسبوعية')} tone="sales" icon={<BarChartOutlined />}>
          {chart(salesWeekly, 'finalAmount', '#60a5fa', 'bars', 'lbl', 200, undefined, t('المبيعات'))}
        </ReportCard>
        <ReportCard title={t('المبيعات الشهرية')} tone="sales" icon={<BarChartOutlined />}>
          {chart(salesMonthly, 'finalAmount', '#1d4ed8', 'bars', 'lbl', 200, undefined, t('المبيعات'))}
        </ReportCard>
      </>)}

      <ReportCard title={t('أكثر المنتجات مبيعاً')} desc={t('ترتيب حسب الكمية المباعة')} tone="sales" icon={<ShoppingCartOutlined />}>
        {moneyTable(arrOf(salesRep.topProducts), [
          { title: t('المنتج'), dataIndex: 'product_name' },
          { title: t('الكمية'), render: (_v, r) => int(r.totalQty) },
          { title: t('الإيراد'), render: (_v, r) => money(r.totalRevenue) },
          { title: t('الربح'), render: (_v, r) => money(r.totalProfit, '#15a34a') },
        ], { rowKey: (r) => String(r.product_id ?? r.product_name) })}
      </ReportCard>

      {grid(2, <>
        <ReportCard title={t('أعلى 5 منتجات ربحاً')} tone="profit" icon={<FundOutlined />}>
          {moneyTable(arrOf(salesRep.topProfitProducts), [
            { title: t('المنتج'), dataIndex: 'product_name' },
            { title: t('الكمية'), render: (_v, r) => int(r.totalQty) },
            { title: t('الإيراد'), render: (_v, r) => money(r.totalRevenue) },
            { title: t('الربح'), render: (_v, r) => money(r.totalProfit, '#15a34a') },
          ], { rowKey: (r) => String(r.product_name) })}
        </ReportCard>
        <ReportCard title={t('أقل 5 منتجات مبيعاً')} tone="expense" icon={<ArrowDownOutlined />}>
          {moneyTable(arrOf(salesRep.leastSoldProducts).slice(0, 5), [
            { title: t('المنتج'), dataIndex: 'product_name' },
            { title: t('الكمية'), render: (_v, r) => int(r.totalQty) },
            { title: t('الإيراد'), render: (_v, r) => money(r.totalRevenue) },
            { title: t('الربح'), render: (_v, r) => money(r.totalProfit, '#15a34a') },
          ], { rowKey: (r) => String(r.product_name) })}
        </ReportCard>
      </>)}

    </>
  )

  /* ═══════════════════ المشتريات ═══════════════════ */
  const renderPurchases = () => (
    <>
      {grid(4, <>
        <StatCard label={t('إجمالي المشتريات')} hero tone="purchase" icon={<ShoppingOutlined />} value={money(pT.totalAmount)}
          spark={{ data: purchDaily, valueKey: 'totalAmount' }} />
        <StatCard label={t('عدد فواتير الشراء')} tone="purchase" icon={<BarChartOutlined />} value={int(pT.count)}
          spark={{ data: purchDaily, valueKey: 'count', kind: 'bars' }} />
        <StatCard label={t('المبلغ المدفوع')} tone="profit" icon={<FundOutlined />} value={money(pT.paidAmount)}
          spark={{ data: purchDaily, valueKey: 'paidAmount' }} />
        <StatCard label={t('المتبقي للموردين')} tone="debt" icon={<TeamOutlined />} value={money(pT.remainingAmount)}
          spark={{ data: purchDaily, valueKey: 'remainingAmount' }} />
      </>)}

      {grid(4, <>
        <StatCard label={t('عدد الموردين')} tone="purchase" value={int(pT.distinctSuppliers)} />
        <StatCard label={t('مدفوع للموردين')} tone="profit" value={money((purchases.payments as R)?.total)} hint={t('{count} دفعة', { count: int((purchases.payments as R)?.count) })} />
        <StatCard label={t('فواتير غير مسددة')} tone="debt" value={int(dPartial.purchaseInvoices)} hint={<>{t('بقيمة')} {money(dPartial.purchaseRemaining)}</>} />
        <StatCard label={t('فواتير الشراء')} tone="purchase" value={int(pT.count)} hint={<>{t('متوسط الفاتورة')} {money(num(pT.count) > 0 ? num(pT.totalAmount) / num(pT.count) : 0)}</>} />
      </>)}

      <ReportCard title={t('المشتريات اليومية')} tone="purchase" icon={<LineChartOutlined />} exportType="purchases" onExport={handleExport}>
        {chart(purchDaily, 'totalAmount', '#8b5cf6', 'bars', 'date', 230, undefined, t('المشتريات'))}
      </ReportCard>

      {grid(2, <>
        <ReportCard title={t('المشتريات الأسبوعية')} tone="purchase" icon={<BarChartOutlined />}>
          {chart(purchWeekly, 'totalAmount', '#a78bfa', 'bars', 'lbl', 195, undefined, t('المشتريات'))}
        </ReportCard>
        <ReportCard title={t('المشتريات الشهرية')} tone="purchase" icon={<BarChartOutlined />}>
          {chart(purchMonthly, 'totalAmount', '#7c3aed', 'bars', 'lbl', 195, undefined, t('المشتريات'))}
        </ReportCard>
      </>)}

      <ReportCard title={t('المشتريات حسب المورد')} tone="purchase" icon={<TeamOutlined />} exportType="purchases" onExport={handleExport}>
        {moneyTable(arrOf(purchases.bySupplier), [
          { title: t('المورد'), dataIndex: 'supplier_name' },
          { title: t('الفواتير'), render: (_v, r) => int(r.invoiceCount) },
          { title: t('الإجمالي'), render: (_v, r) => money(r.totalAmount) },
          { title: t('المدفوع'), render: (_v, r) => money(r.paidAmount, '#15a34a') },
          { title: t('المتبقي'), render: (_v, r) => money(r.remainingAmount, '#e11d48') },
        ], { rowKey: (r) => String(r.supplier_name), page: 10 })}
      </ReportCard>

      <ReportCard title={t('المنتجات الأكثر شراءً')} desc={t('مع آخر سعر شراء مقابل سعر البيع الحالي')} tone="purchase" icon={<ShoppingOutlined />}>
        {moneyTable(arrOf(purchases.topProducts), [
          { title: t('المنتج'), dataIndex: 'product_name' },
          { title: t('الكمية المشتراة'), render: (_v, r) => int(r.totalQty) },
          { title: t('قيمة الشراء'), render: (_v, r) => money(r.totalCost) },
          { title: t('آخر سعر شراء'), render: (_v, r) => money(r.lastPrice) },
          { title: t('سعر البيع'), render: (_v, r) => money(r.salePrice, '#15a34a') },
        ], { rowKey: (r) => String(r.product_name) })}
      </ReportCard>
    </>
  )

  /* ═══════════════════ المخزون ═══════════════════ */
  const renderInventory = () => (
    <>
      {grid(4, <>
        <StatCard label={t('قيمة المخزون بسعر التكلفة')} hero tone="inventory" icon={<DatabaseOutlined />} value={money(valuation.totalValue)} hint={t('بطريقة FIFO')} />
        <StatCard label={t('قيمة المخزون بسعر البيع')} hero tone="profit" icon={<WalletOutlined />} value={money(inventory.retailValue)} />
        <StatCard label={t('إجمالي الكمية')} tone="inventory" icon={<ShoppingOutlined />} value={int(valuation.totalQty)} hint={t('{products} صنف · {batches} دفعة', { products: int(inventory.productsCount), batches: int(valuation.batches) })} />
        <StatCard label={t('أصناف تحت الحد الأدنى')} tone="debt" icon={<AlertOutlined />} value={int(inventory.lowStockCount)} hint={t('تحتاج إعادة طلب')} invertDelta />
      </>)}

      <ReportCard title={t('قيمة المخزون حسب المنتج')} desc={t('مرتّبة تنازلياً حسب قيمة التكلفة')} tone="inventory" icon={<DatabaseOutlined />} exportType="inventory" onExport={handleExport}>
        {moneyTable(invByProduct, [
          { title: t('المنتج'), dataIndex: 'product_name' },
          { title: t('الكمية'), render: (_v, r) => int(r.remainingQty) },
          { title: t('المسجّل'), render: (_v, r) => int(r.onHand) },
          { title: t('الحد الأدنى'), render: (_v, r) => int(r.minQty) },
          { title: t('القيمة بالتكلفة'), render: (_v, r) => money(r.totalValue, '#0e7490') },
        ], { rowKey: (r) => String(r.product_name), page: 12 })}
      </ReportCard>
    </>
  )

  /* ═══════════════════ الأرباح ═══════════════════ */
  const ppProduct = ((productProfit as R | null)?.product as R) || {}
  const ppSales = ((productProfit as R | null)?.sales as R) || {}
  // منتج العلبة: نعرض أسعار العلبة فقط (لا نعرض سعر بيع الحبة إطلاقاً)
  const ppIsPack = String(ppProduct.unit ?? '') === 'pack'
  const ppPackSize = Math.max(1, Math.round(num(ppProduct.pack_size) || 1))
  // الأسعار الحالية المضبوطة في بطاقة المنتج — وليس متوسط مبيعات الفترة
  const ppBoxPrice = num(ppProduct.sale_price)
  const ppBoxCost = num(ppProduct.purchase_price)
  const renderProfit = () => (
    <>
      {grid(3, <>
        <StatCard label={t('صافي الربح بعد المصاريف')} hero tone="profit" icon={<RiseOutlined />}
          value={money(profit.netProfit, num(profit.netProfit) >= 0 ? '#15a34a' : '#e0467a')}
          spark={{ data: arrOf(profit.daily), valueKey: 'netProfit' }} />
        <StatCard label={t('هامش الربح الإجمالي')} tone="profit" icon={<PieChartOutlined />} value={pct1(profit.grossMargin)}
          spark={{ data: marginDaily, valueKey: 'margin' }} />
        <StatCard label={t('هامش الربح الصافي')} tone="purchase" icon={<PieChartOutlined />} value={pct1(profit.netMargin)}
          spark={{ data: marginDaily, valueKey: 'margin' }} />
      </>)}

      {grid(2, <>
        <StatCard label={t('إجمالي المبيعات')} tone="sales" value={money(profit.revenue)} />
        <StatCard label={t('إجمالي المصاريف')} tone="expense" value={money(profit.totalExpenses, '#c2410c')} invertDelta />
      </>)}

      {grid(2, <>
        <ReportCard title={t('الربح حسب المنتج')} desc={t('أعلى المنتجات ربحاً')} tone="profit" icon={<FundOutlined />}>
          {moneyTable(arrOf(salesRep.topProfitProducts), [
            { title: t('المنتج'), dataIndex: 'product_name' },
            { title: t('الكمية'), render: (_v, r) => int(r.totalQty) },
            { title: t('الإيراد'), render: (_v, r) => money(r.totalRevenue) },
            { title: t('الربح'), render: (_v, r) => money(r.totalProfit, '#15a34a') },
          ], { rowKey: (r) => String(r.product_name) })}
        </ReportCard>
        <ReportCard title={t('توزيع الربح حسب القسم')} tone="profit" icon={<DatabaseOutlined />}>
          <DonutChart
            data={arrOf(salesRep.profitByCategory).filter((r) => num(r.totalProfit) > 0).map((r) => ({ name: String(r.category_name ?? '—'), value: num(r.totalProfit) }))}
            height={200}
            centerLabel={t('مجمل الربح')}
            format={(n) => n.toLocaleString('en-US')}
          />
        </ReportCard>
      </>)}

      <ReportCard title={t('ربح كل قسم')} desc={t('تفصيل مجمل الربح والإيراد لكل قسم')} tone="profit" icon={<DatabaseOutlined />} exportType="profit" onExport={handleExport}>
        {moneyTable(arrOf(salesRep.profitByCategory), [
          { title: t('القسم'), dataIndex: 'category_name', render: (v) => <b>{String(v ?? '—')}</b> },
          { title: t('عدد الفواتير'), render: (_v, r) => int(r.invoiceCount) },
          { title: t('الكمية'), render: (_v, r) => int(r.totalQty) },
          { title: t('الإيراد'), render: (_v, r) => money(r.totalRevenue) },
          { title: t('الربح'), render: (_v, r) => money(r.totalProfit, '#15a34a') },
          { title: t('نسبة الربح'), render: (_v, r) => `${num(r.totalRevenue) > 0 ? Math.round((num(r.totalProfit) / num(r.totalRevenue)) * 1000) / 10 : 0}٪` },
        ], { rowKey: (r) => String(r.category_id ?? r.category_name), page: 10 })}
      </ReportCard>

      {grid(2, <>
        <ReportCard title={t('المنتجات الأعلى مبيعاً')} tone="profit" icon={<ArrowUpOutlined />}>
          {moneyTable(arrOf(salesRep.topProducts).slice(0, 5), [
            { title: t('المنتج'), dataIndex: 'product_name' },
            { title: t('الكمية'), render: (_v, r) => int(r.totalQty) },
            { title: t('الإيراد'), render: (_v, r) => money(r.totalRevenue) },
            { title: t('الربح'), render: (_v, r) => money(r.totalProfit, '#15a34a') },
          ], { rowKey: (r) => String(r.product_name) })}
        </ReportCard>
        <ReportCard title={t('المنتجات الأقل ربحية')} desc={t('راجع تسعيرها')} tone="debt" icon={<ArrowDownOutlined />}>
          {moneyTable(arrOf(salesRep.leastProfitProducts).slice(0, 5), [
            { title: t('المنتج'), dataIndex: 'product_name' },
            { title: t('الكمية'), render: (_v, r) => int(r.totalQty) },
            { title: t('الإيراد'), render: (_v, r) => money(r.totalRevenue) },
            { title: t('الربح'), render: (_v, r) => money(r.totalProfit, '#e11d48') },
          ], { rowKey: (r) => String(r.product_name) })}
        </ReportCard>
      </>)}

      {/* بطاقة ربح منتج محدد — اكتب اسم المنتج واختره لعرض سعر الشراء والبيع والربح */}
      <ReportCard title={t('ربح منتج محدد')} desc={t('اكتب اسم المنتج ثم اختره لعرض سعر الشراء وسعر البيع ومقدار الربح خلال الفترة')} tone="profit" icon={<SearchOutlined />}>
        <div style={{ marginBottom: 14 }}>
          <Select
            showSearch
            allowClear
            value={selectedProductId}
            placeholder={t('اكتب اسم المنتج…')}
            filterOption={false}
            onSearch={setProdSearch}
            loading={prodLoading}
            style={{ width: '100%' }}
            suffixIcon={<SearchOutlined />}
            onChange={(v) => {
              setSelectedProductId(v)
              setProductProfit(null)
              if (v !== undefined && v !== null) void loadProductProfit(Number(v))
            }}
            options={prodOptions.map((o) => ({ value: o.id, label: o.label }))}
            notFoundContent={<span style={{ fontSize: 12, color: '#8b9ab4' }}>{prodSearch.trim() ? t('لا نتائج مطابقة') : t('اكتب للبحث عن منتج')}</span>}
          />
        </div>

        {prodLoading ? (
          <div className="rep-state"><Spin size="small" /></div>
        ) : productProfit ? (
          <>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 14 }}>
              <span className="prod-thumb" style={{ width: 44, height: 44 }}>
                {ppProduct.image_path ? <img src={String(ppProduct.image_path)} alt="" /> : <span>📦</span>}
              </span>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontWeight: 800, fontSize: 14, color: '#0f172a' }}>{String(ppProduct.name ?? '—')}</div>
                <div style={{ fontSize: 11.5, color: '#8b9ab4' }}>
                  {ppProduct.category_name ? String(ppProduct.category_name) : t('بدون قسم')}
                  {ppProduct.barcode ? ` · ${String(ppProduct.barcode)}` : ''}
                </div>
              </div>
            </div>

            {grid(4, <>
              <StatCard label={ppIsPack ? t('سعر شراء العلبة') : t('سعر الشراء')} tone="purchase" icon={<ShoppingOutlined />} value={money(ppIsPack ? ppBoxCost : ppProduct.purchase_price)}
                hint={ppIsPack ? t('العلبة = {count} حبة', { count: int(ppPackSize) }) : t('سعر التكلفة الحالي')} />
              <StatCard label={ppIsPack ? t('سعر بيع العلبة') : t('سعر البيع')} tone="sales" icon={<ShoppingCartOutlined />} value={money(ppIsPack ? ppBoxPrice : ppProduct.sale_price)}
                hint={t('السعر الحالي للمنتج')} />
              <StatCard label={t('ربح المنتج')} hero tone="profit" icon={<FundOutlined />}
                value={money(ppSales.totalProfit, num(ppSales.totalProfit) >= 0 ? '#15a34a' : '#e0467a')}
                hint={<>{t('الإيراد')} {money(ppSales.totalRevenue)} · {t('هامش الربح')} {pct1(ppSales.margin)}</>} />
              <StatCard label={t('الكمية المباعة')} tone="brand" icon={<RiseOutlined />} value={ppIsPack ? formatStockByUnit(num(ppSales.totalQty), 'pack', ppPackSize) : int(ppSales.totalQty)} hint={t('{count} فاتورة', { count: int(ppSales.invoiceCount) })} />
            </>)}

            {ppIsPack ? (
              <div className="rep-note" style={{ marginBottom: 14 }}>
                <AlertOutlined /> {t('جميع الأسعار المعروضة هي أسعار العلبة.')}
              </div>
            ) : null}
          </>
        ) : (
          <div className="rep-state">{t('اكتب اسم المنتج ثم اختره من القائمة لعرض تفاصيل أرباحه')}</div>
        )}
      </ReportCard>
    </>
  )

  /* ═══════════════════ المصاريف ═══════════════════ */
  const renderExpenses = () => (
    <>
      {grid(3, <>
        <StatCard label={t('إجمالي المصاريف')} hero tone="expense" icon={<WalletOutlined />} value={money(eT.total, '#c2410c')}
          spark={{ data: expDaily, valueKey: 'total' }} />
        <StatCard label={t('عدد الأنواع')} tone="expense" icon={<DatabaseOutlined />} value={int(byCategory.length)}
          hint={byCategory[0] ? <>{t('أكبرها')} {String(byCategory[0].category_name)}</> : undefined} />
        <StatCard label={t('متوسط المصروف اليومي')} tone="expense" icon={<CalendarOutlined />} value={money(expensesRep.averageDaily)} />
      </>)}

      {grid(2, <>
        <ReportCard title={t('المصاريف اليومية')} tone="expense" icon={<LineChartOutlined />}>
          {chart(expDaily, 'total', '#f59e0b', 'bars', 'date', 205, undefined, t('المصاريف'))}
        </ReportCard>
        <ReportCard title={t('المصاريف الشهرية')} tone="expense" icon={<BarChartOutlined />}>
          {chart(expMonthly, 'total', '#ea7317', 'bars', 'lbl', 205, undefined, t('المصاريف'))}
        </ReportCard>
      </>)}

      <ReportCard title={t('المصاريف حسب النوع')} tone="expense" icon={<DatabaseOutlined />} exportType="expenses" onExport={handleExport}>
        {moneyTable(byCategory, [
          { title: t('النوع'), dataIndex: 'category_name', render: (v) => <b>{String(v ?? '—')}</b> },
          { title: t('العدد'), render: (_v, r) => int(r.count) },
          { title: t('الإجمالي'), render: (_v, r) => money(r.total) },
          { title: t('النسبة'), render: (_v, r) => `${num(eT.total) > 0 ? Math.round((num(r.total) / num(eT.total)) * 1000) / 10 : 0}٪` },
        ], { rowKey: (r) => String(r.category_name) })}
        {byCategory[0] ? (
          <div className="rep-note">
            <AlertOutlined /> {t('أكبر مصدر للإنفاق:')} <b>{String(byCategory[0].category_name)}</b> — {money(byCategory[0].total)} ({topExpenseShare}٪ {t('من المصاريف')})
          </div>
        ) : null}
      </ReportCard>

      <ReportCard title={t('تفاصيل بنود المصاريف')} tone="expense" icon={<ShoppingCartOutlined />}>
        {moneyTable(arrOf(expensesRep.list), [
          { title: t('التاريخ'), render: (v) => formatDate(String(v ?? '')) },
          { title: t('النوع'), dataIndex: 'category_name' },
          { title: t('الوصف'), dataIndex: 'description' },
          { title: t('المبلغ'), render: (_v, r) => money(r.amount) },
        ], { page: 12 })}
      </ReportCard>
    </>
  )

  /* ═══════════════════ الديون ═══════════════════ */
  const renderDebts = () => {
    const agingTable = (rows: R[], party: string) => {
      const total = rows.reduce((s, r) => s + num(r.amount), 0)
      return moneyTable(rows, [
        { title: party, dataIndex: 'label' },
        { title: t('عدد الفواتير'), render: (_v, r) => int(r.invoices) },
        { title: t('المبلغ'), render: (_v, r) => money(r.amount) },
        { title: t('النسبة'), render: (_v, r) => `${total > 0 ? Math.round((num(r.amount) / total) * 1000) / 10 : 0}٪` },
      ], { rowKey: (r) => String(r.bucket) })
    }
    const agingBadges = (rows: R[]) => (
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 10 }}>
        {rows.filter((r) => num(r.amount) > 0).length === 0
          ? <Tag color="green">{t('لا ديون متأخرة')}</Tag>
          : rows.filter((r) => num(r.amount) > 0).map((r) => (
            <Tag key={String(r.bucket)} color={r.bucket === '90+' ? 'red' : r.bucket === '61-90' ? 'orange' : 'gold'}>
              {String(r.label)}: <Money value={num(r.amount)} />
            </Tag>
          ))}
      </div>
    )

    return (
      <>
        <ReportCard title={t('تصفية حسب الجهة')} tone="debt" icon={<TeamOutlined />}>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <Select placeholder={t('مورد محدد')} allowClear value={supplierId} onChange={(v) => { setSupplierId(v); if (v !== undefined) setCustomerId(undefined); void loadDebtsDetail(v, v !== undefined ? undefined : customerId) }} style={{ width: 220 }} options={suppliers.map((s) => ({ value: Number(s.id), label: String(s.name) }))} />
            <Select placeholder={t('زبون محدد')} allowClear value={customerId} onChange={(v) => { setCustomerId(v); if (v !== undefined) setSupplierId(undefined); void loadDebtsDetail(v !== undefined ? undefined : supplierId, v) }} style={{ width: 220 }} options={customers.map((c) => ({ value: Number(c.id), label: String(c.name) }))} />
            {(supplierId !== undefined || customerId !== undefined)
              ? <Button onClick={() => { setSupplierId(undefined); setCustomerId(undefined); void loadDebtsDetail(undefined, undefined) }}>{t('مسح الفلتر')}</Button>
              : null}
          </div>
        </ReportCard>

        {grid(3, <>
          <StatCard label={t('ديون الزبائن المتبقية')} tone="debt" icon={<TeamOutlined />} value={money(dT.customerTotal)} hint={t('{count} زبون', { count: int(arrOf(debts.customerDebts).length) })} />
          <StatCard label={t('ديون الموردين المتبقية')} tone="debt" icon={<ShoppingOutlined />} value={money(dT.supplierTotal)} hint={t('{count} مورد', { count: int(arrOf(debts.supplierDebts).length) })} />
          <StatCard label={t('إجمالي المدفوع في الفترة')} tone="profit" icon={<WalletOutlined />} value={money(dPaid.grandTotal)} hint={t('{count} دفعة', { count: int(num(dPaid.customerCount) + num(dPaid.supplierCount)) })} />
        </>)}

        {grid(3, <>
          <StatCard label={t('محصّل من الزبائن')} tone="profit" value={money(dPaid.customerTotal)} hint={t('{count} دفعة', { count: int(dPaid.customerCount) })} />
          <StatCard label={t('مدفوع للموردين')} tone="profit" value={money(dPaid.supplierTotal)} hint={t('{count} دفعة', { count: int(dPaid.supplierCount) })} />
          <StatCard label={t('فواتير شراء غير مسددة')} tone="debt" value={int(dPartial.purchaseInvoices)} hint={<>{t('متبقٍ')} {money(dPartial.purchaseRemaining)}</>} />
        </>)}

        {grid(2, <>
          <ReportCard title={t('أعمار ديون الزبائن')} tone="debt" icon={<CalendarOutlined />}>
            {agingBadges(arrOf(aging.customer))}
            {agingTable(arrOf(aging.customer), t('الفئة الزمنية'))}
          </ReportCard>
          <ReportCard title={t('أعمار ديون الموردين')} tone="debt" icon={<CalendarOutlined />}>
            {agingBadges(arrOf(aging.supplier))}
            {agingTable(arrOf(aging.supplier), t('الفئة الزمنية'))}
          </ReportCard>
        </>)}

        {(supplierId !== undefined || customerId !== undefined) ? (
          <ReportCard title={t('الفواتير غير المسددة')} tone="debt" icon={<ShoppingCartOutlined />} exportType="debts" onExport={handleExport}>
            {moneyTable(arrOf(supplierId !== undefined ? debts.supplierDetails : debts.customerDetails), [
              { title: t('الفاتورة'), dataIndex: 'invoice_number' },
              { title: t('التاريخ'), render: (v) => formatDate(String(v ?? '')) },
              { title: t('الإجمالي'), render: (_v, r) => money(supplierId !== undefined ? r.total_amount : r.final_amount) },
              { title: t('المتبقي'), render: (_v, r) => money(r.remaining_amount, '#e11d48') },
            ], { page: 8 })}
          </ReportCard>
        ) : (
          grid(2, <>
            <ReportCard title={t('أعلى ديون الموردين')} tone="debt" icon={<ShoppingOutlined />}>
              {moneyTable(arrOf(debts.supplierDebts).slice(0, 8), [
                { title: t('المورد'), dataIndex: 'name' },
                { title: t('الهاتف'), render: (v) => String(v ?? '—') },
                { title: t('الدين'), render: (_v, r) => money(r.debt, '#e11d48') },
              ])}
            </ReportCard>
            <ReportCard title={t('أعلى ديون الزبائن')} tone="debt" icon={<TeamOutlined />}>
              {moneyTable(arrOf(debts.customerDebts).slice(0, 8), [
                { title: t('الزبون'), dataIndex: 'name' },
                { title: t('الهاتف'), render: (v) => String(v ?? '—') },
                { title: t('الدين'), render: (_v, r) => money(r.debt, '#be185d') },
              ])}
            </ReportCard>
          </>)
        )}
      </>
    )
  }

  /* ═══════════════════ المرتجعات ═══════════════════ */
  const renderReturns = () => (
    <>
      {grid(4, <>
        <StatCard label={t('عدد المرتجعات')} tone="debt" icon={<RollbackOutlined />} value={int(rT.count)}
          hint={t('مرتجع بيع {sales} · شراء {purchases}', { sales: int(rT.saleCount), purchases: int(rT.purchaseCount) })} />
        <StatCard label={t('قيمة المرتجعات')} hero tone="debt" icon={<WalletOutlined />} value={money(rT.totalAmount, '#e11d48')} />
        <StatCard label={t('نسبة المرتجعات من المبيعات')} tone="expense" icon={<PieChartOutlined />} value={pct1(returns.returnRate)}
          hint={<>{t('مبيعات الفترة')} {money(returns.salesAmount)}</>} invertDelta />
        <StatCard label={t('عدد المنتجات المرتجعة')} tone="brand" icon={<ShoppingCartOutlined />} value={int(returns.returnedProducts)} />
      </>)}

      <ReportCard title={t('أكثر المنتجات مرتجعاً')} tone="debt" icon={<RollbackOutlined />}>
        {moneyTable(arrOf(returns.topProducts), [
          { title: t('المنتج'), dataIndex: 'product_name' },
          { title: t('الكمية'), render: (_v, r) => int(r.totalQty) },
          { title: t('المبلغ'), render: (_v, r) => money(r.totalAmount) },
          { title: t('عدد المرتجعات'), render: (_v, r) => int(r.returnCount) },
        ], { rowKey: (r) => String(r.product_name) })}
      </ReportCard>

      <ReportCard title={t('قائمة المرتجعات')} tone="debt" icon={<RollbackOutlined />} exportType="returns" onExport={handleExport}>
        {moneyTable(arrOf(returns.list), [
          { title: t('التاريخ'), render: (v) => formatDate(String(v ?? '')) },
          { title: t('النوع'), render: (_v, r) => (r.type === 'sale' ? <Tag color="gold">{t('مرتجع بيع')}</Tag> : <Tag color="volcano">{t('مرتجع شراء')}</Tag>) },
          { title: t('المبلغ'), render: (_v, r) => money(r.total_amount, '#e11d48') },
          { title: t('السبب'), render: (v) => String(v ?? '—') },
        ], { page: 10 })}
      </ReportCard>
    </>
  )

  const PANES: Record<string, () => React.ReactNode> = {
    overview: renderOverview,
    sales: renderSales,
    purchases: renderPurchases,
    inventory: renderInventory,
    profit: renderProfit,
    expenses: renderExpenses,
    debts: renderDebts,
    returns: renderReturns,
  }

  return (
    <div className="rep-dash">
      <aside className="rep-side">
        <div className="rep-side-brand">
          <span className="rep-side-brand-ico"><BarChartOutlined /></span>
          <b>{t('التقارير')}</b>
        </div>
        <nav className="rep-side-nav">
          {SECTIONS.map((s) => (
            <button
              key={s.key}
              className={`rep-side-item ${activeTab === s.key ? 'active' : ''}`}
              onClick={() => setActiveTab(s.key)}
              aria-current={activeTab === s.key ? 'page' : undefined}
            >
              {s.icon}
              {t(s.label)}
            </button>
          ))}
        </nav>
        <button type="button" className="rep-side-item rep-side-lock" onClick={onLock}>
          <LockOutlined />
          {t('قفل التقارير')}
        </button>
      </aside>

      <div className="rep-main">
        {/* ── الترويسة ── */}
        <div className="rep-header">
          <div className="rep-header-main">
            <span className="rep-header-ico">{section.icon}</span>
            <div>
              <h1 className="rep-page-title">{t(section.title)}</h1>
              <div className="rep-page-sub">{t(section.sub)}</div>
            </div>
          </div>
          {isStandaloneReports() && <ZoomControl tone="light" />}
        </div>

        {/* ── الشريط: الفلاتر + الإجراءات ── */}
        <div className="rep-toolbar">
          <div className="rep-filters">
            <div className="rep-chips">
              <button className={`rep-chip ${presetKey === 'day' ? 'is-on' : ''}`} onClick={() => setPreset('day')}>{t('اليوم')}</button>
              <button className={`rep-chip ${presetKey === 'week' ? 'is-on' : ''}`} onClick={() => setPreset('week')}>{t('هذا الأسبوع')}</button>
              <button className={`rep-chip ${presetKey === 'month' ? 'is-on' : ''}`} onClick={() => setPreset('month')}>{t('هذا الشهر')}</button>
              <button className={`rep-chip ${presetKey === 'last30' ? 'is-on' : ''}`} onClick={() => setPreset('last30')}>{t('آخر 30 يوم')}</button>
            </div>
            <div className="rep-range">
              <DatePicker.RangePicker
                size="small"
                value={range}
                allowClear={false}
                onChange={(ds) => { if (ds && ds[0] && ds[1]) { setRange([ds[0], ds[1]]); setPresetKey('custom') } }}
                format="DD/MM/YYYY"
                suffixIcon={<CalendarOutlined />}
              />
            </div>
          </div>

          <div className="rep-actions">
            <Button className="rep-btn-primary" icon={<ReloadOutlined />} loading={loading || prodLoading} onClick={() => void refreshAll()}>{t('تحديث التقارير')}</Button>
            <Button className="rep-btn-excel" icon={<FileExcelOutlined />} onClick={() => void handleExport(section.exportType, 'excel')}>{t('تصدير Excel')}</Button>
            <Button icon={<DownloadOutlined />} onClick={() => void handleExport(section.exportType, 'pdf')}>{isWebMode() ? t('طباعة / حفظ PDF') : t('تصدير التقرير')}</Button>
          </div>
        </div>

        {loading && !firstLoad ? <div className="rep-progress" /> : null}

        <div className="rep-body">
          {error ? (
            <div className="rep-state is-error" style={{ marginBottom: 14 }}>
              <AlertOutlined />
              <div>{error}</div>
              <Button size="small" onClick={() => void load()}>{t('إعادة المحاولة')}</Button>
            </div>
          ) : null}

          {firstLoad ? (
            <div className="rep-grid c4">
              {Array.from({ length: 8 }).map((_, i) => <div key={i} className="rep-skeleton" />)}
            </div>
          ) : (
            <>
              {loading ? (
                <div style={{ display: 'flex', justifyContent: 'center', padding: '14px 0 22px' }}>
                  <Spin size="small" />
                </div>
              ) : null}
              <div className="rep-panes" data-tone={section.tone}>
                {(PANES[activeTab] || renderOverview)()}
              </div>
            </>
          )}
        </div>

        <div className="rep-statusbar">
          <span><CalendarOutlined /> {dayjs().format('DD/MM/YYYY')} · {dayjs().format('HH:mm')}</span>
          <span>{t('الفترة {range} · {days} يوم', { range: rangeLabel, days })}</span>
        </div>
      </div>
    </div>
  )
}

/**
 * غلاف قسم التقارير: لا تُحمَّل بيانات التقارير إطلاقاً قبل إدخال كلمة المرور.
 * القفل يُعاد في كل مرة يدخل المستخدم القسم (مغادرة المسار / إخفاء نافذة التقارير).
 */
const Reports: React.FC = () => {
  const [unlocked, setUnlocked] = useState(false)

  useEffect(() => api.reports.onLock(() => setUnlocked(false)), [])

  if (!unlocked) return <ReportsGate onUnlock={() => setUnlocked(true)} />
  return <ReportsDashboard onLock={() => setUnlocked(false)} />
}

export default Reports