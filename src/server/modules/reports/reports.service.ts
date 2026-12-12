import { getDb } from '../../db/connection'
import { AppError } from '../../middleware/errorHandler'
import { endOfLocalDay, parseEndOfDay, parseStartOfDay, startOfLocalDay } from '../../utils/dateRange'
import { roundCost, roundMoney, roundQty } from '../../../common/utils/units'
import { summarizePackUnits } from './packUnits'
import type { ReportQuery } from './reports.validation'

type QB = import('knex').Knex.QueryBuilder

function dateFilter(qb: QB, from?: string, to?: string, col = 'created_at') {
  const start = parseStartOfDay(from)
  const end = parseEndOfDay(to)
  if (start) qb.where(col, '>=', start)
  if (end) qb.where(col, '<=', end)
  return qb
}

/** ترشيح بنطاق زمني من كائنات Date (للاستعلامات الفرعية) */
function range(qb: QB, from?: Date, to?: Date, col = 'created_at') {
  if (from) qb.where(col, '>=', from)
  if (to) qb.where(col, '<=', to)
  return qb
}

/**
 * الفترة السابقة مباشرة (نفس عدد الأيام) — تُستخدم لمقارنة الأداء.
 * مثال: 2026-09-17 → 2026-10-17  ⇒  2026-08-17 → 2026-09-16
 */
export function previousWindow(from?: string, to?: string): { from: Date; to: Date } {
  const toDate = parseEndOfDay(to) ?? new Date()
  const fromDate = parseStartOfDay(from) ?? startOfLocalDay(new Date(toDate.getTime() - 30 * 86400000))
  // عدد الأيام يُحسب على أساس بداية اليوم المحلي لتجنّب فروق التوقيت الصيفي
  const days = Math.max(
    1,
    Math.round((startOfLocalDay(toDate).getTime() - startOfLocalDay(fromDate).getTime()) / 86400000) + 1,
  )
  const pTo = endOfLocalDay(new Date(fromDate.getTime() - 1))
  const pFrom = startOfLocalDay(new Date(pTo.getFullYear(), pTo.getMonth(), pTo.getDate() - (days - 1)))
  return { from: pFrom, to: pTo }
}

/** نسبة التغيّر المئوية بين قيمة حالية وسابقة (null إذا كانت السابقة صفراً) */
export function pctChange(current: number, previous: number): number | null {
  if (!previous || !Number.isFinite(previous)) return null
  return Math.round(((current - previous) / Math.abs(previous)) * 1000) / 10
}

type Db = ReturnType<typeof getDb>

/**
 * صافي إيراد بند البيع بعد توزيع خصم الفاتورة عليه.
 * نفس توزيع createSale: الخصم يُوزَّع نسبياً على البنود، والربح المخزّن
 * في sale_items.profit مبني على هذا الصافي. المقارنة بين الإيراد والربح
 * يجب أن تستخدم نفس الأساس حتى لا تختلّ الهوامش.
 */
const SALE_NET_REVENUE_SQL =
  'COALESCE(sale_items.total - sale_items.total * (sales.discount_amount / NULLIF(sales.total_amount, 0)), sale_items.total)'

/**
 * مرتجعات البيع التابعة لفواتير تقع ضمن الفترة.
 * ننسب المرتجع إلى تاريخ الفاتورة الأصلية (cohort) لأن sales.profit
 * وsale_items.profit يُخفَّضان في الفاتورة الأصلية عند الإرجاع.
 * المرتجع السريع (reference_id = null) لا يخصّ فاتورة، لذا يظهر في
 * تقرير المرتجعات فقط ولا يدخل في أرباح المبيعات.
 */
function salesReturnsQuery(db: Db, from: Date, to: Date, customerId?: number) {
  let q = db('returns')
    .join('return_items', 'returns.id', 'return_items.return_id')
    .join('sales', 'returns.reference_id', 'sales.id')
    .where('returns.type', 'sale')
    .modify((qb) => range(qb, from, to, 'sales.created_at'))
  if (customerId) q = q.where('sales.customer_id', customerId)
  return q
}

async function salesReturnsTotalsFor(db: Db, from: Date, to: Date, customerId?: number) {
  const row = await salesReturnsQuery(db, from, to, customerId)
    .select(
      db.raw('COALESCE(SUM(return_items.total),0) as amount'),
      db.raw('COALESCE(SUM(return_items.quantity),0) as qty'),
      db.raw('COUNT(DISTINCT returns.id) as count'),
    )
    .first() as Record<string, number> | undefined
  return {
    amount: Number(row?.amount || 0),
    qty: Number(row?.qty || 0),
    count: Number(row?.count || 0),
  }
}

function isoWeekKey(dateStr: string): string {
  const [y, m, d] = dateStr.slice(0, 10).split('-').map(Number)
  if (!y || !m || !d) return dateStr
  const date = new Date(y, m - 1, d)
  const day = (date.getDay() + 6) % 7 // الاثنين = 0
  date.setDate(date.getDate() - day + 3) // الخميس من نفس الأسبوع
  const firstThursday = new Date(date.getFullYear(), 0, 4)
  const week = 1 + Math.round((date.getTime() - firstThursday.getTime()) / (7 * 86400000))
  return `${date.getFullYear()}-W${String(week).padStart(2, '0')}`
}

interface DailySalesRow {
  date: string
  count: number
  distinctCustomers: number
  grossAmount: number
  returnsAmount: number
  finalAmount: number
  profit: number
}

/** يجمع الصفوف اليومية إلى أسابيع/أشهر بعد أن أصبحت المرتجعات منسوبة لتاريخ الفاتورة */
function aggregateSalesPeriods(daily: DailySalesRow[], kind: 'week' | 'month'): DailySalesRow[] {
  const map = new Map<string, DailySalesRow>()
  for (const r of daily) {
    const key = kind === 'week' ? isoWeekKey(r.date) : r.date.slice(0, 7)
    const cur = map.get(key) ?? {
      date: key, count: 0, distinctCustomers: 0, grossAmount: 0, returnsAmount: 0, finalAmount: 0, profit: 0,
    }
    cur.count += r.count
    cur.distinctCustomers += r.distinctCustomers
    cur.grossAmount += r.grossAmount
    cur.returnsAmount += r.returnsAmount
    cur.finalAmount += r.finalAmount
    cur.profit += r.profit
    map.set(key, cur)
  }
  return Array.from(map.values())
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((r) => ({
      ...r,
      grossAmount: roundMoney(r.grossAmount),
      returnsAmount: roundMoney(r.returnsAmount),
      finalAmount: roundMoney(r.finalAmount),
      profit: roundMoney(r.profit),
    }))
}

/** مبيعات يومية صافية من مرتجعات الفواتير الواقعة في الفترة (إيراد وربح متسقان) */
async function salesDailyBreakdown(db: Db, from?: Date, to?: Date, customerId?: number): Promise<DailySalesRow[]> {
  let salesQ = db('sales')
  if (from) salesQ = salesQ.where('created_at', '>=', from)
  if (to) salesQ = salesQ.where('created_at', '<=', to)
  if (customerId) salesQ = salesQ.where('customer_id', customerId)

  let returnsQ = db('returns')
    .join('return_items', 'returns.id', 'return_items.return_id')
    .join('sales', 'returns.reference_id', 'sales.id')
    .where('returns.type', 'sale')
  if (from) returnsQ = returnsQ.where('sales.created_at', '>=', from)
  if (to) returnsQ = returnsQ.where('sales.created_at', '<=', to)
  if (customerId) returnsQ = returnsQ.where('sales.customer_id', customerId)

  const [salesRows, returnRows] = await Promise.all([
    salesQ
      .select(
        db.raw('DATE(created_at) as date'),
        db.raw('COUNT(*) as count'),
        db.raw('COUNT(DISTINCT customer_id) as distinctCustomers'),
        db.raw('COALESCE(SUM(final_amount),0) as grossAmount'),
        db.raw('COALESCE(SUM(profit),0) as profit'),
      )
      .groupByRaw('DATE(created_at)') as unknown as Promise<Array<Record<string, unknown>>>,
    returnsQ
      .select(
        db.raw('DATE(sales.created_at) as date'),
        db.raw('COALESCE(SUM(return_items.total),0) as returnsAmount'),
      )
      .groupByRaw('DATE(sales.created_at)') as unknown as Promise<Array<Record<string, unknown>>>,
  ])

  const returnsByDate = new Map<string, number>(
    returnRows.map((r) => [String(r.date), Number(r.returnsAmount || 0)]),
  )
  const salesByDate = new Map<string, Record<string, unknown>>(
    salesRows.map((r) => [String(r.date), r]),
  )
  const dates = new Set<string>([...salesByDate.keys(), ...returnsByDate.keys()])

  return Array.from(dates)
    .sort()
    .map((date) => {
      const s = salesByDate.get(date)
      const gross = Number(s?.grossAmount || 0)
      const returnsAmount = returnsByDate.get(date) ?? 0
      return {
        date,
        count: Number(s?.count || 0),
        distinctCustomers: Number(s?.distinctCustomers || 0),
        grossAmount: roundMoney(gross),
        returnsAmount: roundMoney(returnsAmount),
        finalAmount: roundMoney(gross - returnsAmount),
        // sales.profit مخزّن صافياً بعد المرتجعات، لذا لا نطرحه مرة ثانية
        profit: Number(s?.profit || 0),
      }
    })
}

/* ─────────────────────────── المبيعات ─────────────────────────── */

async function salesTotalsFor(db: Db, from: Date, to: Date, customerId?: number): Promise<Record<string, number>> {
  let salesQ = db('sales').modify((qb) => range(qb, from, to))
  let itemsQ = db('sale_items')
    .join('sales', 'sale_items.sale_id', 'sales.id')
    .modify((qb) => range(qb, from, to, 'sales.created_at'))
  if (customerId) {
    salesQ = salesQ.where('customer_id', customerId)
    itemsQ = itemsQ.where('sales.customer_id', customerId)
  }

  const [row, items, returns] = await Promise.all([
    salesQ
      .select(
        db.raw('COUNT(*) as count'),
        db.raw('COUNT(DISTINCT customer_id) as distinctCustomers'),
        db.raw('COALESCE(SUM(total_amount),0) as totalAmount'),
        db.raw('COALESCE(SUM(discount_amount),0) as totalDiscount'),
        db.raw('COALESCE(SUM(final_amount),0) as grossAmount'),
        db.raw('COALESCE(SUM(paid_amount),0) as paidAmount'),
        db.raw('COALESCE(SUM(remaining_amount),0) as remainingAmount'),
        db.raw('COALESCE(SUM(profit),0) as totalProfit'),
      )
      .first() as Promise<Record<string, number>>,
    itemsQ
      .select(
        db.raw('COALESCE(SUM(sale_items.quantity),0) as totalItems'),
        db.raw('COUNT(DISTINCT sale_items.product_id) as distinctProducts'),
      )
      .first() as Promise<Record<string, number>>,
    salesReturnsTotalsFor(db, from, to, customerId),
  ])

  const grossAmount = Number(row?.grossAmount || 0)
  const finalAmount = roundMoney(grossAmount - returns.amount)
  return {
    ...row,
    ...items,
    grossAmount,
    finalAmount,
    netAmount: finalAmount,
    returnsAmount: roundMoney(returns.amount),
    returnsQty: roundQty(returns.qty),
    returnsCount: returns.count,
    // sales.profit صافٍ أصلاً بعد المرتجعات، لذلك لا نطرحها مرة ثانية
    totalProfit: Number(row?.totalProfit || 0),
    netItems: roundQty(Number(items?.totalItems || 0) - returns.qty),
  }
}

interface ProductStat {
  product_id: number
  product_name: string
  image_path: string | null
  category_id: number | null
  totalQty: number
  totalRevenue: number
  totalProfit: number
  invoiceCount: number
  returnCount: number
}

/** إحصائيات المنتجات: مبيعات صافية من مرتجعات نفس الفواتير */
async function productSalesStats(db: Db, from: Date, to: Date, customerId?: number): Promise<ProductStat[]> {
  let soldQ = db('sale_items')
    .join('sales', 'sale_items.sale_id', 'sales.id')
    .join('products', 'sale_items.product_id', 'products.id')
    .modify((qb) => range(qb, from, to, 'sales.created_at'))
  let returnsQ = db('return_items')
    .join('returns', 'return_items.return_id', 'returns.id')
    .join('sales', 'returns.reference_id', 'sales.id')
    .join('products', 'return_items.product_id', 'products.id')
    .where('returns.type', 'sale')
    .modify((qb) => range(qb, from, to, 'sales.created_at'))
  if (customerId) {
    soldQ = soldQ.where('sales.customer_id', customerId)
    returnsQ = returnsQ.where('sales.customer_id', customerId)
  }

  const [soldRows, returnRows] = await Promise.all([
    soldQ
      .groupBy('sale_items.product_id', 'products.name', 'products.image_path', 'products.category_id')
      .select(
        'sale_items.product_id',
        'products.name as product_name',
        'products.image_path',
        'products.category_id',
        db.raw('COALESCE(SUM(sale_items.quantity),0) as totalQty'),
        db.raw(`COALESCE(SUM(${SALE_NET_REVENUE_SQL}),0) as totalRevenue`),
        db.raw('COALESCE(SUM(sale_items.profit),0) as totalProfit'),
        db.raw('COUNT(DISTINCT sales.id) as invoiceCount'),
      ) as unknown as Promise<Array<Record<string, unknown>>>,
    returnsQ
      .groupBy('return_items.product_id', 'products.name', 'products.image_path', 'products.category_id')
      .select(
        'return_items.product_id',
        'products.name as product_name',
        'products.image_path',
        'products.category_id',
        db.raw('COALESCE(SUM(return_items.quantity),0) as returnQty'),
        db.raw('COALESCE(SUM(return_items.total),0) as returnRevenue'),
        db.raw('COUNT(DISTINCT returns.id) as returnCount'),
      ) as unknown as Promise<Array<Record<string, unknown>>>,
  ])

  const map = new Map<number, ProductStat>()
  for (const r of soldRows) {
    const id = Number(r.product_id)
    map.set(id, {
      product_id: id,
      product_name: String(r.product_name ?? '—'),
      image_path: (r.image_path as string | null) ?? null,
      category_id: r.category_id == null ? null : Number(r.category_id),
      totalQty: Number(r.totalQty || 0),
      totalRevenue: Number(r.totalRevenue || 0),
      totalProfit: Number(r.totalProfit || 0),
      invoiceCount: Number(r.invoiceCount || 0),
      returnCount: 0,
    })
  }
  for (const r of returnRows) {
    const id = Number(r.product_id)
    const cur = map.get(id) ?? {
      product_id: id,
      product_name: String(r.product_name ?? '—'),
      image_path: (r.image_path as string | null) ?? null,
      category_id: r.category_id == null ? null : Number(r.category_id),
      totalQty: 0,
      totalRevenue: 0,
      totalProfit: 0,
      invoiceCount: 0,
      returnCount: 0,
    }
    cur.totalQty = roundQty(cur.totalQty - Number(r.returnQty || 0))
    cur.totalRevenue = roundMoney(cur.totalRevenue - Number(r.returnRevenue || 0))
    cur.returnCount += Number(r.returnCount || 0)
    map.set(id, cur)
  }

  return Array.from(map.values()).map((r) => ({
    ...r,
    totalQty: roundQty(r.totalQty),
    totalRevenue: roundMoney(r.totalRevenue),
    totalProfit: roundMoney(r.totalProfit),
  }))
}

interface CategoryStat {
  category_id: number | null
  category_name: string
  totalQty: number
  totalRevenue: number
  totalProfit: number
  invoiceCount: number
  returnCount: number
}

async function categorySalesStats(db: Db, from: Date, to: Date, customerId?: number): Promise<CategoryStat[]> {
  let soldQ = db('sale_items')
    .join('sales', 'sale_items.sale_id', 'sales.id')
    .join('products', 'sale_items.product_id', 'products.id')
    .leftJoin('categories', 'products.category_id', 'categories.id')
    .modify((qb) => range(qb, from, to, 'sales.created_at'))
  let returnsQ = db('return_items')
    .join('returns', 'return_items.return_id', 'returns.id')
    .join('sales', 'returns.reference_id', 'sales.id')
    .join('products', 'return_items.product_id', 'products.id')
    .leftJoin('categories', 'products.category_id', 'categories.id')
    .where('returns.type', 'sale')
    .modify((qb) => range(qb, from, to, 'sales.created_at'))
  if (customerId) {
    soldQ = soldQ.where('sales.customer_id', customerId)
    returnsQ = returnsQ.where('sales.customer_id', customerId)
  }

  const [soldRows, returnRows] = await Promise.all([
    soldQ
      .groupBy('products.category_id', 'categories.name')
      .select(
        'products.category_id as category_id',
        db.raw('COALESCE(categories.name, "بدون قسم") as category_name'),
        db.raw('COALESCE(SUM(sale_items.quantity),0) as totalQty'),
        db.raw(`COALESCE(SUM(${SALE_NET_REVENUE_SQL}),0) as totalRevenue`),
        db.raw('COALESCE(SUM(sale_items.profit),0) as totalProfit'),
        db.raw('COUNT(DISTINCT sales.id) as invoiceCount'),
      ) as unknown as Promise<Array<Record<string, unknown>>>,
    returnsQ
      .groupBy('products.category_id', 'categories.name')
      .select(
        'products.category_id as category_id',
        db.raw('COALESCE(categories.name, "بدون قسم") as category_name'),
        db.raw('COALESCE(SUM(return_items.quantity),0) as returnQty'),
        db.raw('COALESCE(SUM(return_items.total),0) as returnRevenue'),
        db.raw('COUNT(DISTINCT returns.id) as returnCount'),
      ) as unknown as Promise<Array<Record<string, unknown>>>,
  ])

  const map = new Map<string, CategoryStat>()
  for (const r of soldRows) {
    const key = r.category_id == null ? 'none' : String(r.category_id)
    map.set(key, {
      category_id: r.category_id == null ? null : Number(r.category_id),
      category_name: String(r.category_name ?? 'بدون قسم'),
      totalQty: Number(r.totalQty || 0),
      totalRevenue: Number(r.totalRevenue || 0),
      totalProfit: Number(r.totalProfit || 0),
      invoiceCount: Number(r.invoiceCount || 0),
      returnCount: 0,
    })
  }
  for (const r of returnRows) {
    const key = r.category_id == null ? 'none' : String(r.category_id)
    const cur = map.get(key) ?? {
      category_id: r.category_id == null ? null : Number(r.category_id),
      category_name: String(r.category_name ?? 'بدون قسم'),
      totalQty: 0,
      totalRevenue: 0,
      totalProfit: 0,
      invoiceCount: 0,
      returnCount: 0,
    }
    cur.totalQty = roundQty(cur.totalQty - Number(r.returnQty || 0))
    cur.totalRevenue = roundMoney(cur.totalRevenue - Number(r.returnRevenue || 0))
    cur.returnCount += Number(r.returnCount || 0)
    map.set(key, cur)
  }

  return Array.from(map.values()).map((r) => ({
    ...r,
    totalQty: roundQty(r.totalQty),
    totalRevenue: roundMoney(r.totalRevenue),
    totalProfit: roundMoney(r.totalProfit),
  }))
}

export async function salesReport(query: ReportQuery) {
  const db = getDb()
  const from = parseStartOfDay(query.from)
  const to = parseEndOfDay(query.to)
  const fromDate = from || new Date('2000-01-01')
  const toDate = to || new Date('2999-12-31')
  const prev = previousWindow(query.from, query.to)
  const customerId = query.customer_id ? Number(query.customer_id) : undefined

  let base = db('sales')
  dateFilter(base, query.from, query.to, 'created_at')
  if (customerId) base = base.where('customer_id', customerId)

  const [totals, previous, daily, productStats, categoryStats, paymentBreakdown] = await Promise.all([
    salesTotalsFor(db, fromDate, toDate, customerId),
    salesTotalsFor(db, prev.from, prev.to, customerId),
    salesDailyBreakdown(db, from, to, customerId),
    productSalesStats(db, fromDate, toDate, customerId),
    categorySalesStats(db, fromDate, toDate, customerId),
    // حالة السداد (معلومة مساندة — لا تدخل في حساب الأرباح)
    base
      .clone()
      .select(
        db.raw(`SUM(CASE WHEN remaining_amount <= 0 THEN 1 ELSE 0 END) as fullPaidCount`),
        db.raw(`SUM(CASE WHEN remaining_amount > 0 AND paid_amount > 0 THEN 1 ELSE 0 END) as partialCount`),
        db.raw(`SUM(CASE WHEN remaining_amount > 0 AND (paid_amount = 0 OR paid_amount IS NULL) THEN 1 ELSE 0 END) as creditCount`),
        db.raw(`COALESCE(SUM(CASE WHEN remaining_amount <= 0 THEN final_amount ELSE 0 END),0) as fullPaidAmount`),
        db.raw(`COALESCE(SUM(CASE WHEN remaining_amount > 0 AND paid_amount > 0 THEN final_amount ELSE 0 END),0) as partialAmount`),
        db.raw(`COALESCE(SUM(CASE WHEN remaining_amount > 0 AND (paid_amount = 0 OR paid_amount IS NULL) THEN final_amount ELSE 0 END),0) as creditAmount`),
      )
      .first() as Promise<Record<string, number>>,
  ])

  const topProducts = [...productStats].sort((a, b) => b.totalQty - a.totalQty).slice(0, 10)
  const leastSoldProducts = [...productStats]
    .filter((p) => p.totalQty > 0)
    .sort((a, b) => a.totalQty - b.totalQty)
    .slice(0, 10)
  const topProfitProducts = [...productStats].sort((a, b) => b.totalProfit - a.totalProfit).slice(0, 5)
  const leastProfitProducts = [...productStats].sort((a, b) => a.totalProfit - b.totalProfit).slice(0, 5)
  const salesByCategory = [...categoryStats].sort((a, b) => b.totalRevenue - a.totalRevenue)
  const profitByCategory = [...categoryStats].sort((a, b) => b.totalProfit - a.totalProfit)

  return {
    totals,
    previous,
    grouped: daily,
    weekly: aggregateSalesPeriods(daily, 'week'),
    monthly: aggregateSalesPeriods(daily, 'month'),
    previousGrouped: [],
    topProducts,
    leastSoldProducts,
    topProfitProducts,
    leastProfitProducts,
    salesByCategory,
    profitByCategory,
    paymentBreakdown,
    categoryNames: [],
  }
}

/* ─────────────────────────── المشتريات ─────────────────────────── */

async function purchaseTotalsFor(db: Db, from: Date, to: Date, supplierId?: number) {
  let q = db('purchases').modify((qb) => range(qb, from, to))
  if (supplierId) q = q.where('supplier_id', supplierId)
  return await q
    .select(
      db.raw('COUNT(*) as count'),
      db.raw('COUNT(DISTINCT supplier_id) as distinctSuppliers'),
      db.raw('COALESCE(SUM(total_amount),0) as totalAmount'),
      db.raw('COALESCE(SUM(paid_amount),0) as paidAmount'),
      db.raw('COALESCE(SUM(remaining_amount),0) as remainingAmount')
    )
    .first() as Record<string, number>
}

export async function purchasesReport(query: ReportQuery) {
  const db = getDb()
  const from = parseStartOfDay(query.from)
  const to = parseEndOfDay(query.to)
  const prev = previousWindow(query.from, query.to)

  const supplierId = query.supplier_id ? Number(query.supplier_id) : undefined
  let base = db('purchases')
  /* نؤهّن الأعمدة لأن هذه القاعدة تُدمج لاحقاً مع جدول suppliers (وإلا became created_at ambiguous) */
  dateFilter(base, query.from, query.to, 'purchases.created_at')
  if (supplierId) base = base.where('purchases.supplier_id', supplierId)

  const totals = await purchaseTotalsFor(db, from || new Date('2000-01-01'), to || new Date('2999-12-31'), supplierId)
  const previous = await purchaseTotalsFor(db, prev.from, prev.to, supplierId)

  const grouped = await base
    .clone()
    .select(db.raw('DATE(created_at) as date'), db.raw('COUNT(*) as count'), db.raw('COALESCE(SUM(total_amount),0) as totalAmount'), db.raw('COALESCE(SUM(paid_amount),0) as paidAmount'), db.raw('COALESCE(SUM(remaining_amount),0) as remainingAmount'))
    .groupByRaw('DATE(created_at)')
    .orderBy('date', 'asc')

  const groupedBy = (expr: string) =>
    base
      .clone()
      .select(db.raw(`${expr} as date`), db.raw('COUNT(*) as count'), db.raw('COALESCE(SUM(total_amount),0) as totalAmount'), db.raw('COALESCE(SUM(paid_amount),0) as paidAmount'), db.raw('COALESCE(SUM(remaining_amount),0) as remainingAmount'))
      .groupByRaw(expr)
      .orderBy('date', 'asc')

  const weekly = await groupedBy("DATE_FORMAT(created_at, '%x-W%v')")
  const monthly = await groupedBy("DATE_FORMAT(created_at, '%Y-%m')")

  // المشتريات حسب المورد
  const bySupplier = await base
    .clone()
    .join('suppliers', 'purchases.supplier_id', 'suppliers.id')
    .groupBy('purchases.supplier_id', 'suppliers.name')
    .select('suppliers.name as supplier_name', db.raw('COUNT(*) as invoiceCount'), db.raw('COALESCE(SUM(purchases.total_amount),0) as totalAmount'), db.raw('COALESCE(SUM(purchases.paid_amount),0) as paidAmount'), db.raw('COALESCE(SUM(purchases.remaining_amount),0) as remainingAmount'))
    .orderBy('totalAmount', 'desc')

  // أكثر المنتجات شراءً (كمية وقيمة) + آخر سعر شراء فعلي مقابل سعر البيع الحالي
  let topProductsQ = db('purchase_items')
    .join('purchases', 'purchase_items.purchase_id', 'purchases.id')
    .join('products', 'purchase_items.product_id', 'products.id')
    .modify((qb) => range(qb, from, to, 'purchases.created_at'))
  if (supplierId) topProductsQ = topProductsQ.where('purchases.supplier_id', supplierId)
  const topProducts = await topProductsQ
    .groupBy('purchase_items.product_id', 'products.name', 'products.sale_price', 'products.unit', 'products.pack_size')
    .select(
      'purchase_items.product_id',
      'products.name as product_name',
      'products.sale_price as salePrice',
      'products.unit',
      'products.pack_size',
      db.raw('SUM(purchase_items.quantity) as totalQty'),
      db.raw('SUM(purchase_items.total) as totalCost'),
    )
    .orderBy('totalQty', 'desc')
    .limit(10) as unknown as Array<Record<string, unknown>>

  // «آخر سعر شراء»: أحدث بند شراء فعلياً (لا أعلى سعر)، وبوحدة العلبة لمنتجات pack
  if (topProducts.length) {
    let latestQ = db('purchase_items')
      .join('purchases', 'purchase_items.purchase_id', 'purchases.id')
      .whereIn('purchase_items.product_id', topProducts.map((p) => Number(p.product_id)))
      .modify((qb) => range(qb, from, to, 'purchases.created_at'))
      .select('purchase_items.product_id', 'purchase_items.purchase_price', 'purchases.created_at')
      .orderBy('purchases.created_at', 'desc')
      .orderBy('purchase_items.id', 'desc')
    if (supplierId) latestQ = latestQ.where('purchases.supplier_id', supplierId)
    const latestRows = await latestQ as unknown as Array<Record<string, unknown>>
    const latestByProduct = new Map<number, number>()
    for (const row of latestRows) {
      const id = Number(row.product_id)
      if (!latestByProduct.has(id)) latestByProduct.set(id, Number(row.purchase_price || 0))
    }
    for (const p of topProducts) {
      const unitPrice = latestByProduct.get(Number(p.product_id)) ?? null
      const packSize = Math.max(1, Math.round(Number(p.pack_size) || 1))
      p.lastPrice = unitPrice == null
        ? null
        : (String(p.unit || '') === 'pack' ? roundCost(unitPrice * packSize) : unitPrice)
    }
  }

  // الدفعات للموردين خلال الفترة
  let paymentsQ = db('supplier_payments').modify((qb) => range(qb, from, to, 'payment_date'))
  if (supplierId) paymentsQ = paymentsQ.where('supplier_id', supplierId)
  const payments = await paymentsQ
    .select(db.raw('COALESCE(SUM(amount),0) as total'), db.raw('COUNT(*) as count'))
    .first() as Record<string, number>

  return { totals, previous, grouped, weekly, monthly, bySupplier, topProducts, payments }
}

/* ─────────────────────────── المخزون ─────────────────────────── */

export async function inventoryReport(query: ReportQuery) {
  const db = getDb()
  // قيمة المخزون FIFO - مجموع remaining * purchase_price لكل batches
  const valuation = await db('stock_batches')
    .where('remaining_quantity', '>', 0)
    .select(db.raw('COALESCE(SUM(remaining_quantity * purchase_price),0) as totalValue'), db.raw('COALESCE(SUM(remaining_quantity),0) as totalQty'), db.raw('COUNT(*) as batches'))
    .first() as Record<string, number>

  // قيمة المخزون بسعر البيع الحالية + الهامش المتوقع.
  // منتجات «العلبة»: الكمية محفوظة بالحبة بينما products.sale_price سعر العلبة كاملة،
  // لذلك نستخدم سعر الحبة (piece_price) وإن لم يُضبط فسعر العلبة ÷ pack_size.
  // نفس المنطق المطبق في sales.service عند البيع بالحبة — وإلا تضخّمت القيمة بمعامل pack_size.
  const retail = await db('stock_batches')
    .join('products', 'stock_batches.product_id', 'products.id')
    .where('stock_batches.remaining_quantity', '>', 0)
    .select(
      db.raw(`COALESCE(SUM(
        stock_batches.remaining_quantity *
        CASE
          WHEN products.unit = 'pack'
            THEN COALESCE(NULLIF(products.piece_price, 0), products.sale_price / GREATEST(products.pack_size, 1))
          ELSE products.sale_price
        END
      ),0) as retailValue`),
      db.raw('COUNT(DISTINCT stock_batches.product_id) as productsCount')
    )
    .first() as Record<string, number>

  // المنتجات منخفضة المخزون
  const lowStockProducts = await db('products')
    .whereNull('deleted_at')
    .whereRaw('quantity <= min_quantity AND min_quantity > 0')
    .select('id', 'name', 'quantity', 'purchase_price', 'sale_price', 'min_quantity')
    .orderBy('quantity', 'asc')
    .limit(50)

  // تنبيه الصلاحية: دفعات ستنتهي خلال المدة المضبوطة في الإعدادات (وليس ضمن فترة التقرير).
  // كان يعتمد على from/to، فكان يعرض ما انتهت صلاحيته في الماضي عند اختيار فترة سابقة.
  const alertDays = await import('../settings/settings.service')
    .then((m) => m.getExpiryAlertDays())
    .catch(() => 7)
  const expiryAlert = await db('stock_batches')
    .join('products', 'stock_batches.product_id', 'products.id')
    .where('stock_batches.remaining_quantity', '>', 0)
    .whereNull('products.deleted_at')
    .whereNotNull('stock_batches.expiry_date')
    .whereRaw('stock_batches.expiry_date BETWEEN CURDATE() AND DATE_ADD(CURDATE(), INTERVAL ? DAY)', [alertDays])
    .select(
      'stock_batches.product_id',
      'products.name as product_name',
      db.raw('MIN(stock_batches.expiry_date) as expiry_date'),
      db.raw('SUM(stock_batches.remaining_quantity) as totalRemaining'),
    )
    .groupBy('stock_batches.product_id', 'products.name')
    .orderBy('expiry_date', 'asc')

  const expiryDetails = expiryAlert.map((a: Record<string, unknown>) => ({
    product_id: a.product_id,
    product_name: a.product_name || 'Unknown',
    expiry_date: a.expiry_date,
    totalRemaining: a.totalRemaining,
  }))

  // detailed batches for filtered product
  let batches: unknown[] = []
  if (query.product_id) {
    batches = await db('stock_batches').where({ product_id: query.product_id }).orderBy('created_at', 'asc').select('*')
  }

  // قيمة المخزون لكل منتج على حدة (بالتكلفة) — أعلى قيمة أولاً
  const byProduct = await db('stock_batches')
    .join('products', 'stock_batches.product_id', 'products.id')
    .where('stock_batches.remaining_quantity', '>', 0)
    .groupBy('stock_batches.product_id', 'products.name', 'products.quantity', 'products.min_quantity')
    .select(
      'products.name as product_name',
      'products.quantity as onHand',
      'products.min_quantity as minQty',
      db.raw('SUM(stock_batches.remaining_quantity) as remainingQty'),
      db.raw('COALESCE(SUM(stock_batches.remaining_quantity * stock_batches.purchase_price),0) as totalValue')
    )
    .orderBy('totalValue', 'desc')

  // low stock count
  const lowCount = await db('products').whereNull('deleted_at').whereRaw('quantity <= min_quantity').where('min_quantity', '>', 0).count('* as c').first() as { c: number } | undefined

  return {
    valuation,
    retailValue: roundMoney(Number(retail?.retailValue || 0)),
    productsCount: Number(retail?.productsCount || 0),
    byProduct,
    lowStockProducts,
    expiryDetails,
    batches,
    lowStockCount: Number(lowCount?.c || 0),
  }
}

/* ─────────────────────────── الأرباح ─────────────────────────── */

export async function profitReport(query: ReportQuery) {
  const db = getDb()
  const from = parseStartOfDay(query.from)
  const to = parseEndOfDay(query.to)
  const fromDate = from || new Date('2000-01-01')
  const toDate = to || new Date('2999-12-31')
  const prev = previousWindow(query.from, query.to)

  // نفس مصدر أرقام المبيعات: الإيراد صافٍ من مرتجعات الفواتير، والربح من sales.profit
  const [totals, expensesTotal, dailySales, purchasesTotals, prevTotals, prevExpenses] = await Promise.all([
    salesTotalsFor(db, fromDate, toDate),
    db('expenses')
      .modify((qb) => range(qb, from, to, 'expense_date'))
      .sum({ total: 'amount' })
      .first() as Promise<{ total: number | null } | undefined>,
    salesDailyBreakdown(db, from, to),
    db('purchases')
      .modify((qb) => range(qb, from, to))
      .select(
        db.raw('COALESCE(SUM(total_amount),0) as totalPurchases'),
        db.raw('COALESCE(SUM(paid_amount),0) as totalPaid'),
        db.raw('COALESCE(SUM(remaining_amount),0) as totalRemaining'),
      )
      .first() as Promise<Record<string, number> | undefined>,
    salesTotalsFor(db, prev.from, prev.to),
    db('expenses')
      .modify((qb) => range(qb, prev.from, prev.to, 'expense_date'))
      .sum({ total: 'amount' })
      .first() as Promise<{ total: number | null } | undefined>,
  ])

  // مصاريف يومية — لاستخراج صافي الربح الحقيقي لكل يوم
  const expensesDaily = await db('expenses')
    .modify((qb) => range(qb, from, to, 'expense_date'))
    .select(db.raw('DATE(expense_date) as date'), db.raw('COALESCE(SUM(amount),0) as total'))
    .groupByRaw('DATE(expense_date)')

  const totalExpenses = Number(expensesTotal?.total || 0)
  const revenue = Number(totals.finalAmount || 0)
  const grossProfit = Number(totals.totalProfit || 0)
  const cogs = roundMoney(revenue - grossProfit)
  const netProfit = roundMoney(grossProfit - totalExpenses)

  // دمج أيام المبيعات/المرتجعات مع أيام المصاريف: لا نحذف يوماً فيه مصروف بلا مبيعات
  const dailyMap = new Map<string, { date: string; revenue: number; grossProfit: number; expenses: number; netProfit: number }>()
  for (const r of dailySales) {
    dailyMap.set(r.date, {
      date: r.date,
      revenue: r.finalAmount,
      grossProfit: r.profit,
      expenses: 0,
      netProfit: r.profit,
    })
  }
  for (const r of expensesDaily as Array<Record<string, unknown>>) {
    const date = String(r.date)
    const row = dailyMap.get(date) ?? { date, revenue: 0, grossProfit: 0, expenses: 0, netProfit: 0 }
    row.expenses = roundMoney(Number(r.total || 0))
    row.netProfit = roundMoney(row.grossProfit - row.expenses)
    dailyMap.set(date, row)
  }
  const daily = Array.from(dailyMap.values()).sort((a, b) => a.date.localeCompare(b.date))

  // هامش الربح الإجمالي والصافي
  const grossMargin = revenue ? (grossProfit / revenue) * 100 : 0
  const netMargin = revenue ? (netProfit / revenue) * 100 : 0

  const prevRevenue = Number(prevTotals.finalAmount || 0)
  const prevGrossProfit = Number(prevTotals.totalProfit || 0)
  const prevTotalExpenses = Number(prevExpenses?.total || 0)
  const prevNetProfit = roundMoney(prevGrossProfit - prevTotalExpenses)

  const previous = {
    revenue: prevRevenue,
    cogs: roundMoney(prevRevenue - prevGrossProfit),
    grossProfit: prevGrossProfit,
    totalExpenses: prevTotalExpenses,
    netProfit: prevNetProfit,
    grossMargin: prevRevenue ? Math.round((prevGrossProfit / prevRevenue) * 10000) / 100 : 0,
    netMargin: prevRevenue ? Math.round((prevNetProfit / prevRevenue) * 10000) / 100 : 0,
  }

  // نقطة التعادل: كم مبيعات مطلوبة لتغطية المصاريف (بهامش الربح الإجمالي الحالي)
  const breakEvenRevenue = grossMargin > 0 ? Math.round((totalExpenses / (grossMargin / 100)) * 100) / 100 : null

  return {
    revenue, cogs, grossProfit, totalExpenses, netProfit,
    grossMargin: Number(grossMargin.toFixed(2)), netMargin: Number(netMargin.toFixed(2)),
    returnsAmount: Number(totals.returnsAmount || 0),
    totalPurchases: Number(purchasesTotals?.totalPurchases || 0),
    totalPaid: Number(purchasesTotals?.totalPaid || 0),
    totalRemainingPurchases: Number(purchasesTotals?.totalRemaining || 0),
    daily, previous, breakEvenRevenue,
  }
}

/* ─────────────────────── ربح منتج محدد ─────────────────────── */

/**
 * تفاصيل ربح منتج واحد يختاره المستخدم بالاسم:
 * سعر الشراء، سعر البيع، الكمية المباعة، الإيراد، الربح والهامش — ضمن الفترة المحددة.
 */
export async function productProfitReport(query: ReportQuery) {
  const db = getDb()
  const productId = query.product_id
  if (!productId) throw new AppError('يرجى اختيار منتج لعرض أرباحه', 400, { code: 'PRODUCT_REQUIRED' })

  const from = parseStartOfDay(query.from)
  const to = parseEndOfDay(query.to)

  // بيانات المنتج الحالية
  const product = await db('products')
    .leftJoin('categories', 'products.category_id', 'categories.id')
    .where('products.id', productId)
    .whereNull('products.deleted_at')
    .select('products.*', 'categories.name as category_name')
    .first()
  if (!product) throw new AppError('المنتج غير موجود', 404, { code: 'PRODUCT_NOT_FOUND' })

  // مبيعات المنتج خلال الفترة (الإيراد صافٍ من خصم الفاتورة)
  const [sales, purchases, returns] = await Promise.all([
    db('sale_items')
      .join('sales', 'sale_items.sale_id', 'sales.id')
      .where('sale_items.product_id', productId)
      .modify((qb) => range(qb, from, to, 'sales.created_at'))
      .select(
        db.raw('COALESCE(SUM(sale_items.quantity),0) as totalQty'),
        db.raw(`COALESCE(SUM(${SALE_NET_REVENUE_SQL}),0) as totalRevenue`),
        db.raw('COALESCE(SUM(sale_items.profit),0) as totalProfit'),
        db.raw('COUNT(DISTINCT sales.id) as invoiceCount'),
      )
      .first() as Promise<Record<string, number>>,
    db('purchase_items')
      .join('purchases', 'purchase_items.purchase_id', 'purchases.id')
      .where('purchase_items.product_id', productId)
      .modify((qb) => range(qb, from, to, 'purchases.created_at'))
      .select(
        db.raw('COALESCE(SUM(purchase_items.quantity),0) as totalQty'),
        db.raw('COALESCE(SUM(purchase_items.total),0) as totalCost'),
      )
      .first() as Promise<Record<string, number>>,
    // مرتجعات نفس الفواتير (نسبتها لتاريخ الفاتورة الأصلية)
    db('return_items')
      .join('returns', 'return_items.return_id', 'returns.id')
      .join('sales', 'returns.reference_id', 'sales.id')
      .where('returns.type', 'sale')
      .where('return_items.product_id', productId)
      .modify((qb) => range(qb, from, to, 'sales.created_at'))
      .select(
        db.raw('COALESCE(SUM(return_items.quantity),0) as totalQty'),
        db.raw('COALESCE(SUM(return_items.total),0) as totalRevenue'),
      )
      .first() as Promise<Record<string, number>>,
  ])

  const totalQty = roundQty(Number(sales?.totalQty || 0) - Number(returns?.totalQty || 0))
  const totalRevenue = roundMoney(Number(sales?.totalRevenue || 0) - Number(returns?.totalRevenue || 0))
  const totalProfit = Number(sales?.totalProfit || 0)
  const cogs = roundMoney(totalRevenue - totalProfit)

  // منتج العلبة: نُظهر أيضاً سعر وتكلفة وربح الحبة الواحدة،
  // لأن بطاقة المنتج تعرض سعر العلبة بينما المبيعات قد تكون بالحبة.
  const isPack = String(product.unit || '') === 'pack'
  const packSize = Math.max(1, Math.round(Number(product.pack_size) || 1))
  const configuredPieceCost = isPack ? roundCost(Number(product.purchase_price || 0) / packSize) : 0
  const configuredPiecePrice = isPack
    ? (product.piece_price != null
        ? Number(product.piece_price)
        : roundCost(Number(product.sale_price || 0) / packSize))
    : 0

  // تفصيل مبيعات العلبة/الحبة من بنود الفترة نفسها: نعرض السعر الفعلي
  // الذي استُخدم في حساب الربح (بعد الخصومات) بدل سعر حالي قد يكون تغيّر بعد البيع.
  // نخصم كميات/إيرادات المرتجع من البنود نفسها حتى لا تختلط الكمية الصافية بالربح الصافي.
  let unitRows: Array<Record<string, unknown>> = []
  if (isPack) {
    const [rows, returnedRows] = await Promise.all([
      db('sale_items')
        .join('sales', 'sale_items.sale_id', 'sales.id')
        .where('sale_items.product_id', productId)
        .modify((qb) => range(qb, from, to, 'sales.created_at'))
        .select(
          'sale_items.id',
          'sale_items.unit_factor',
          'sale_items.quantity',
          'sale_items.entered_quantity',
          db.raw(`${SALE_NET_REVENUE_SQL} as total`),
          'sale_items.profit',
        ) as unknown as Promise<Array<Record<string, unknown>>>,
      db('return_items')
        .join('returns', 'return_items.return_id', 'returns.id')
        .join('sales', 'returns.reference_id', 'sales.id')
        .where('returns.type', 'sale')
        .where('return_items.product_id', productId)
        .whereNotNull('return_items.sale_item_id')
        .modify((qb) => range(qb, from, to, 'sales.created_at'))
        .groupBy('return_items.sale_item_id')
        .select(
          'return_items.sale_item_id',
          db.raw('COALESCE(SUM(return_items.quantity),0) as qty'),
          db.raw('COALESCE(SUM(return_items.total),0) as total'),
        ) as unknown as Promise<Array<Record<string, unknown>>>,
    ])
    const returnedByItem = new Map<number, { qty: number; total: number }>(
      returnedRows.map((r) => [
        Number(r.sale_item_id),
        { qty: Number(r.qty || 0), total: Number(r.total || 0) },
      ]),
    )
    unitRows = rows.map((row) => {
      const ret = returnedByItem.get(Number(row.id))
      if (!ret) return row
      const factor = Math.max(1, Number(row.unit_factor) || 1)
      return {
        ...row,
        // الربح في sale_items.profit مخفّض أصلاً بالمرتجع، لذلك نعدّل الكمية والإيراد فقط
        quantity: Math.max(0, Number(row.quantity || 0) - ret.qty),
        entered_quantity: row.entered_quantity == null
          ? row.entered_quantity
          : Math.max(0, Number(row.entered_quantity || 0) - ret.qty / factor),
        total: Math.max(0, Number(row.total || 0) - ret.total),
      }
    })
  }
  const units = isPack
    ? summarizePackUnits(
        unitRows,
        packSize,
        configuredPiecePrice,
        configuredPieceCost,
        Number(product.sale_price || 0),
        Number(product.purchase_price || 0)
      )
    : null
  const piecePrice = units ? units.piece.price : null
  const pieceCost = units ? units.piece.unitCost : null
  const pieceProfit = units ? units.piece.unitProfit : null

  return {
    product: {
      id: product.id,
      name: product.name,
      barcode: product.barcode,
      image_path: product.image_path,
      category_name: product.category_name,
      unit: product.unit,
      pack_size: packSize,
      purchase_price: Number(product.purchase_price || 0),
      sale_price: Number(product.sale_price || 0),
      piece_price: piecePrice,
      piece_cost: pieceCost,
      piece_profit: pieceProfit,
      box_price: units ? units.pack.price : null,
      box_cost: units ? units.pack.unitCost : null,
      box_profit: units ? units.pack.unitProfit : null,
      configured_piece_price: isPack ? roundCost(configuredPiecePrice) : null,
      quantity: Number(product.quantity || 0),
    },
    sales: {
      totalQty,
      totalRevenue,
      totalProfit,
      cogs,
      invoiceCount: Number(sales?.invoiceCount || 0),
      unitProfit: totalQty > 0 ? totalProfit / totalQty : 0,
      margin: totalRevenue > 0 ? (totalProfit / totalRevenue) * 100 : 0,
      ...(units
        ? {
            pieceQty: units.piece.quantity,
            pieceRevenue: units.piece.revenue,
            pieceProfit: units.piece.profit,
            boxQty: units.pack.quantity,
            boxRevenue: units.pack.revenue,
            boxProfit: units.pack.profit,
            hasPieceSales: units.piece.hasSales,
            hasBoxSales: units.pack.hasSales,
          }
        : {}),
    },
    purchases: {
      totalQty: Number(purchases?.totalQty || 0),
      totalCost: Number(purchases?.totalCost || 0),
    },
  }
}

/* ─────────────────────────── المصاريف ─────────────────────────── */

async function expensesTotalsFor(db: Db, from: Date, to: Date, categoryId?: number) {
  let q = db('expenses').modify((qb) => range(qb, from, to, 'expense_date'))
  if (categoryId) q = q.where('category_id', categoryId)
  return await q
    .select(db.raw('COALESCE(SUM(amount),0) as total'), db.raw('COUNT(*) as count'))
    .first() as Record<string, number>
}

export async function expensesReport(query: ReportQuery) {
  const db = getDb()
  const from = parseStartOfDay(query.from)
  const to = parseEndOfDay(query.to)
  const prev = previousWindow(query.from, query.to)

  const categoryId = query.category_id ? Number(query.category_id) : undefined
  let base = db('expenses')
  const expenseFrom = parseStartOfDay(query.from)
  const expenseTo = parseEndOfDay(query.to)
  if (expenseFrom) base = base.where('expense_date', '>=', expenseFrom)
  if (expenseTo) base = base.where('expense_date', '<=', expenseTo)
  if (categoryId) base = base.where('category_id', categoryId)

  const totals = await expensesTotalsFor(db, from || new Date('2000-01-01'), to || new Date('2999-12-31'), categoryId)
  const previous = await expensesTotalsFor(db, prev.from, prev.to, categoryId)

  const byCategory = await base
    .clone()
    .leftJoin('expense_categories', 'expenses.category_id', 'expense_categories.id')
    .select(db.raw('COALESCE(expense_categories.name, "بدون فئة") as category_name'))
    .select(db.raw('SUM(expenses.amount) as total'), db.raw('COUNT(*) as count'))
    .groupBy('expenses.category_id', 'expense_categories.name')
    .orderBy('total', 'desc')

  const grouped = await base
    .clone()
    .select(db.raw('DATE(expense_date) as date'), db.raw('SUM(amount) as total'), db.raw('COUNT(*) as count'))
    .groupByRaw('DATE(expense_date)')
    .orderBy('date', 'asc')

  const monthly = await base
    .clone()
    .select(db.raw("DATE_FORMAT(expense_date, '%Y-%m') as date"), db.raw('SUM(amount) as total'), db.raw('COUNT(*) as count'))
    .groupByRaw("DATE_FORMAT(expense_date, '%Y-%m')")
    .orderBy('date', 'asc')

  // بنود المصاريف الخام (لعرض التفاصيل — كان معطوباً سابقاً)
  const list = await base
    .clone()
    .leftJoin('expense_categories', 'expenses.category_id', 'expense_categories.id')
    .select('expenses.id', 'expenses.amount', 'expenses.description', 'expenses.expense_date', db.raw('COALESCE(expense_categories.name, "بدون فئة") as category_name'))
    .orderBy('expenses.expense_date', 'desc')
    .limit(200)

  const spanFrom = from ? from.getTime() : new Date('2000-01-01').getTime()
  const spanTo = to ? to.getTime() : new Date().getTime()
  const days = Math.max(1, Math.round((spanTo - spanFrom) / 86400000) + 1)
  const averageDaily = Math.round((Number(totals.total || 0) / days) * 100) / 100

  return { totals, previous, byCategory, grouped, monthly, list, averageDaily, days }
}

/* ─────────────────────────── الديون ─────────────────────────── */

const AGE_CASE = `CASE
  WHEN DATEDIFF(NOW(), created_at) <= 30 THEN '0-30'
  WHEN DATEDIFF(NOW(), created_at) <= 60 THEN '31-60'
  WHEN DATEDIFF(NOW(), created_at) <= 90 THEN '61-90'
  ELSE '90+'
END`

const AGING_LABELS: Record<string, string> = {
  '0-30': 'أقل من 30 يوم',
  '31-60': '31 إلى 60 يوم',
  '61-90': '61 إلى 90 يوم',
  '90+': 'أكثر من 90 يوم',
}

export async function debtsReport(query: ReportQuery) {
  const db = getDb()
  let supplierDebts = await db('suppliers').where('debt', '>', 0).select('id', 'name', 'phone', 'debt').orderBy('debt', 'desc')
  let customerDebts = await db('customers').where('debt', '>', 0).select('id', 'name', 'phone', 'debt').orderBy('debt', 'desc')
  // احترام فلتر الطرف: عند تحديد طرف واحد نعرضه وحده،
  // وعند تحديد الاثنين معاً نعرض كلاً منهما بدل إفراغ التقرير بالكامل.
  const hasSupplier = !!query.supplier_id
  const hasCustomer = !!query.customer_id
  if (hasSupplier) {
    supplierDebts = supplierDebts.filter((s) => Number(s.id) === Number(query.supplier_id))
  } else if (hasCustomer) {
    supplierDebts = []
  }
  if (hasCustomer) {
    customerDebts = customerDebts.filter((c) => Number(c.id) === Number(query.customer_id))
  } else if (hasSupplier) {
    customerDebts = []
  }

  // تفصيل إن فُلتر مورد/زبون محدد
  let supplierDetails: unknown = null
  let customerDetails: unknown = null
  if (query.supplier_id) {
    supplierDetails = await db('purchases').where({ supplier_id: query.supplier_id }).where('remaining_amount', '>', 0).select('id', 'invoice_number', 'total_amount', 'remaining_amount', 'created_at').orderBy('created_at', 'desc')
  }
  if (query.customer_id) {
    customerDetails = await db('sales').where({ customer_id: query.customer_id }).where('remaining_amount', '>', 0).select('id', 'invoice_number', 'final_amount', 'remaining_amount', 'created_at').orderBy('created_at', 'desc')
  }

  const totals = {
    supplierTotal: supplierDebts.reduce((s, r) => s + Number(r.debt), 0),
    customerTotal: customerDebts.reduce((s, r) => s + Number(r.debt), 0),
  }

  // ── إجمالي المدفوعات في الفترة ──
  const from = parseStartOfDay(query.from)
  const to = parseEndOfDay(query.to)

  const customerPayments = await db('customer_payments')
    .modify((qb) => range(qb, from, to, 'payment_date'))
    .select(db.raw('COALESCE(SUM(amount),0) as total'), db.raw('COUNT(*) as count'))
    .first() as Record<string, number>

  const supplierPayments = await db('supplier_payments')
    .modify((qb) => range(qb, from, to, 'payment_date'))
    .select(db.raw('COALESCE(SUM(amount),0) as total'), db.raw('COUNT(*) as count'))
    .first() as Record<string, number>

  // فواتير مدفوعة جزئياً
  const partialSales = await db('sales')
    .modify((qb) => range(qb, from, to))
    .where('remaining_amount', '>', 0)
    .select(db.raw('COUNT(*) as invoices'), db.raw('COALESCE(SUM(remaining_amount),0) as remaining'), db.raw('COALESCE(SUM(paid_amount),0) as paid'))
    .first() as Record<string, number>

  const partialPurchases = await db('purchases')
    .modify((qb) => range(qb, from, to))
    .where('remaining_amount', '>', 0)
    .select(db.raw('COUNT(*) as invoices'), db.raw('COALESCE(SUM(remaining_amount),0) as remaining'), db.raw('COALESCE(SUM(paid_amount),0) as paid'))
    .first() as Record<string, number>

  // ── سجل تسديد الديون ──
  const customerHistory = await db('customer_payments')
    .join('customers', 'customer_payments.customer_id', 'customers.id')
    .modify((qb) => range(qb, from, to, 'customer_payments.payment_date'))
    .select('customer_payments.id', db.raw("'customer' as party_type"), 'customers.name as party_name', 'customer_payments.amount', 'customer_payments.payment_date', 'customer_payments.notes')
    .orderBy('customer_payments.payment_date', 'desc')
    .limit(100)

  const supplierHistory = await db('supplier_payments')
    .join('suppliers', 'supplier_payments.supplier_id', 'suppliers.id')
    .modify((qb) => range(qb, from, to, 'supplier_payments.payment_date'))
    .select('supplier_payments.id', db.raw("'supplier' as party_type"), 'suppliers.name as party_name', 'supplier_payments.amount', 'supplier_payments.payment_date', 'supplier_payments.notes')
    .orderBy('supplier_payments.payment_date', 'desc')
    .limit(100)

  const paymentHistory = [...(customerHistory as unknown[]), ...(supplierHistory as unknown[])]
    .sort((a: any, b: any) => new Date(b.payment_date).getTime() - new Date(a.payment_date).getTime())
    .slice(0, 100)

  // ── الديون القديمة والمتأخرة (أعمار الديون) ──
  const customerAgingRaw = await db('sales')
    .where('remaining_amount', '>', 0)
    .groupByRaw(AGE_CASE)
    .select(db.raw(`${AGE_CASE} as bucket`), db.raw('COUNT(*) as invoices'), db.raw('COALESCE(SUM(remaining_amount),0) as amount'))

  const supplierAgingRaw = await db('purchases')
    .where('remaining_amount', '>', 0)
    .groupByRaw(AGE_CASE)
    .select(db.raw(`${AGE_CASE} as bucket`), db.raw('COUNT(*) as invoices'), db.raw('COALESCE(SUM(remaining_amount),0) as amount'))

  const order = Object.keys(AGING_LABELS)
  const toAging = (rows: unknown[]) =>
    order.map((key) => {
      const hit = (rows as any[]).find((r) => r.bucket === key)
      return { bucket: key, label: AGING_LABELS[key], invoices: Number(hit?.invoices || 0), amount: Number(hit?.amount || 0) }
    })

  const customerAging = toAging(customerAgingRaw)
  const supplierAging = toAging(supplierAgingRaw)

  const overdueCustomerAmount = customerAging.filter((a) => a.bucket !== '0-30').reduce((s, a) => s + a.amount, 0)
  const overdueSupplierAmount = supplierAging.filter((a) => a.bucket !== '0-30').reduce((s, a) => s + a.amount, 0)

  return {
    supplierDebts, customerDebts, totals, supplierDetails, customerDetails,
    paid: {
      customerTotal: Number(customerPayments?.total || 0),
      customerCount: Number(customerPayments?.count || 0),
      supplierTotal: Number(supplierPayments?.total || 0),
      supplierCount: Number(supplierPayments?.count || 0),
      grandTotal: Number(customerPayments?.total || 0) + Number(supplierPayments?.total || 0),
    },
    partial: {
      salesInvoices: Number(partialSales?.invoices || 0),
      salesRemaining: Number(partialSales?.remaining || 0),
      purchaseInvoices: Number(partialPurchases?.invoices || 0),
      purchaseRemaining: Number(partialPurchases?.remaining || 0),
    },
    paymentHistory,
    aging: { customer: customerAging, supplier: supplierAging, overdueCustomerAmount, overdueSupplierAmount },
  }
}

/* ─────────────────────────── المرتجعات ─────────────────────────── */

export async function returnsReport(query: ReportQuery) {
  const db = getDb()
  let base = db('returns')
  // مؤهَّل بالجدول لأن joins اللاحقة (sales/purchases) تضيف created_at أيضاً
  const returnsFrom = parseStartOfDay(query.from)
  const returnsTo = parseEndOfDay(query.to)
  if (returnsFrom) base = base.where('returns.created_at', '>=', returnsFrom)
  if (returnsTo) base = base.where('returns.created_at', '<=', returnsTo)

  const totals = await base.clone().select(
    db.raw('COUNT(*) as count'),
    db.raw('COALESCE(SUM(total_amount),0) as totalAmount'),
    db.raw(`COALESCE(SUM(CASE WHEN type='sale' THEN total_amount ELSE 0 END),0) as saleAmount`),
    db.raw(`COALESCE(SUM(CASE WHEN type='purchase' THEN total_amount ELSE 0 END),0) as purchaseAmount`),
    db.raw(`SUM(CASE WHEN type='sale' THEN 1 ELSE 0 END) as saleCount`),
    db.raw(`SUM(CASE WHEN type='purchase' THEN 1 ELSE 0 END) as purchaseCount`),
  ).first() as Record<string, number>

  // عدد المنتجات المختلفة التي وقع عليها مرتجع (وليس عدد صفوف قائمة topProducts المحدودة)
  let returnedQ = db('return_items').join('returns', 'return_items.return_id', 'returns.id')
  if (returnsFrom) returnedQ = returnedQ.where('returns.created_at', '>=', returnsFrom)
  if (returnsTo) returnedQ = returnedQ.where('returns.created_at', '<=', returnsTo)
  const returnedProductsRow = await returnedQ
    .select(db.raw('COUNT(DISTINCT return_items.product_id) as count'))
    .first() as Record<string, number> | undefined
  const returnedProducts = Number(returnedProductsRow?.count || 0)
  // «المرتجع من طرف»: مرتجع البيع ← اسم الزبون من الفاتورة، ومرتجع الشراء ← اسم المورد.
  // الربط مشروط بالنوع حتى لا يتطابق reference_id (بيع) مع رقم فاتورة شراء بالمصادفة.
  const list = await base
    .clone()
    .leftJoin('return_items', 'returns.id', 'return_items.return_id')
    .leftJoin('sales', function () {
      this.on('returns.reference_id', '=', 'sales.id').andOnVal('returns.type', '=', 'sale')
    })
    .leftJoin('customers', 'sales.customer_id', 'customers.id')
    .leftJoin('purchases', function () {
      this.on('returns.reference_id', '=', 'purchases.id').andOnVal('returns.type', '=', 'purchase')
    })
    .leftJoin('suppliers', 'purchases.supplier_id', 'suppliers.id')
    .select(
      'returns.*',
      db.raw(`CASE WHEN returns.type = 'sale' THEN COALESCE(customers.name, 'زبون عام') ELSE COALESCE(suppliers.name, '-') END as party`)
    )
    .groupBy('returns.id', 'customers.name', 'suppliers.name')
    .orderBy('returns.created_at', 'desc')
    .limit(50)

  // أكثر المنتجات مرتجعاً
  const topProducts = await db('return_items')
    .join('returns', 'return_items.return_id', 'returns.id')
    .join('products', 'return_items.product_id', 'products.id')
    .modify((qb) => range(qb, rangeStart(query), rangeEnd(query), 'returns.created_at'))
    .groupBy('return_items.product_id', 'products.name')
    .select('products.name as product_name', db.raw('SUM(return_items.quantity) as totalQty'), db.raw('SUM(return_items.total) as totalAmount'), db.raw('COUNT(DISTINCT returns.id) as returnCount'))
    .orderBy('totalQty', 'desc')
    .limit(10)

  // نسبة المرتجعات من المبيعات في نفس الفترة
  const salesTotal = await db('sales')
    .modify((qb) => range(qb, rangeStart(query), rangeEnd(query)))
    .sum({ total: 'final_amount' })
    .first() as { total: number | null } | undefined
  const salesAmount = Number(salesTotal?.total || 0)
  const returnsAmount = Number(totals?.totalAmount || 0)
  // نسبة المرتجعات تُحسب من مرتجعات البيع فقط؛ مرتجع الشراء لا يُقارن بمبيعات البيع
  const saleReturnsAmount = Number(totals?.saleAmount || 0)

  return {
    totals, list, topProducts,
    salesAmount,
    returnsAmount,
    saleReturnsAmount,
    returnedProducts,
    returnRate: salesAmount > 0 ? Math.round((saleReturnsAmount / salesAmount) * 1000) / 10 : 0,
  }
}

function rangeStart(q: ReportQuery): Date | undefined { return parseStartOfDay(q.from) }
function rangeEnd(q: ReportQuery): Date | undefined { return parseEndOfDay(q.to) }

/**
 * تقرير تنبيه الصلاحية خلال 7 أيام
 * يعيد المنتجات التي تنتهي صلاحية دفعاتها ضمن النطاق الزمني
 * @param query - ReportQuery with from/to dates
 */
export async function expiryAlertReport(query: ReportQuery) {
  const db = getDb()
  const fromDate = parseStartOfDay(query.from) ?? new Date(Date.now() - 30 * 24 * 60 * 60 * 1000) // last 30 days default
  const toDate = parseEndOfDay(query.to) ?? new Date(Date.now() + 365 * 24 * 60 * 60 * 1000) // next year default

  const alerts = await db('stock_batches')
    .where('remaining_quantity', '>', 0)
    .whereNotNull('expiry_date')
    .where('expiry_date', '>=', fromDate)
    .where('expiry_date', '<=', toDate)
    .select('product_id', db.raw('MIN(expiry_date) as expiry_date'), db.raw('SUM(remaining_quantity) as totalRemaining'), db.raw('MIN(purchase_price) as purchase_price'))
    .groupBy('product_id')
    .orderBy('expiry_date', 'asc')

  const productNames = await db('products').whereIn('id', alerts.map((a: any) => a.product_id)).select('id', 'name')
  const nameMap = Object.fromEntries(productNames.map((p: any) => [p.id, p.name]))

  return {
    alerts: alerts.map((a: any) => ({
      product_id: a.product_id,
      product_name: nameMap[a.product_id] || 'Unknown',
      expiry_date: a.expiry_date,
      totalRemaining: a.totalRemaining,
      purchase_price: a.purchase_price,
    })),
    from: fromDate, to: toDate,
    totalAlerts: alerts.length,
  }
}

export async function exportReport(query: import('./reports.validation').ExportQuery) {
  // نرجع البيانات الخام؛ الـ controller / exportReportFile يولّد الملف منها
  switch (query.report) {
    case 'sales':
      return { report: 'sales', data: await salesReport(query) }
    case 'purchases':
      return { report: 'purchases', data: await purchasesReport(query) }
    case 'inventory':
      return { report: 'inventory', data: await inventoryReport(query) }
    case 'profit':
      return { report: 'profit', data: await profitReport(query) }
    case 'expenses':
      return { report: 'expenses', data: await expensesReport(query) }
    case 'debts':
      return { report: 'debts', data: await debtsReport(query) }
    case 'returns':
      return { report: 'returns', data: await returnsReport(query) }
    case 'expiryAlert':
      return { report: 'expiryAlert', data: await expiryAlertReport(query) }
    default:
      throw new Error('REPORT_NOT_FOUND')
  }
}

/**
 * يبني مستند HTML للطباعة (PDF).
 * نستخدم Chromium للطباعة بدل pdfkit لأن pdfkit لا يدعم تشكيل الحروف العربية (تظهر منفصلة ومعكوسة).
 */
export async function exportReportHtml(query: import('./reports.validation').ExportQuery): Promise<{ report: string; html: string; landscape: boolean }> {
  const { report, data } = await exportReport(query)
  const { renderReportDocument } = await import('@common/utils/reportTable')
  const { getSettingsMap } = await import('../settings/settings.service')
  const locale = query.locale ?? query.language
  const settings = await getSettingsMap().catch(() => ({}) as Record<string, unknown>)
  const doc = renderReportDocument(report, data, {
    from: query.from as string | undefined,
    to: query.to as string | undefined,
    locale,
    currency: String(settings.currency || '') || undefined,
    store: String(settings.store_name || '') || undefined,
  })
  return { report, html: doc.html, landscape: doc.landscape }
}

/**
 * يبني ملف التصدير فعلياً (Excel) ويعيده كـ base64.
 * تستعمله نافذة Electron عبر IPC لأن الـ server لا يملك وصولاً لنظام الملفات.
 */
export async function exportReportFile(query: import('./reports.validation').ExportQuery): Promise<{ filename: string; base64: string; mime: string }> {
  const { report, data } = await exportReport(query)
  const { getSettingsMap } = await import('../settings/settings.service')
  const settings = await getSettingsMap().catch(() => ({}) as Record<string, unknown>)
  const meta = {
    from: query.from as string | undefined,
    to: query.to as string | undefined,
    locale: query.locale ?? query.language,
    currency: String(settings.currency || '') || undefined,
    store: String(settings.store_name || '') || undefined,
  }
  const { buildExcelFile } = await import('./reports.exporter')
  const { filename, buffer } = await buildExcelFile(report, data, meta)
  return {
    filename,
    base64: buffer.toString('base64'),
    mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  }
}
