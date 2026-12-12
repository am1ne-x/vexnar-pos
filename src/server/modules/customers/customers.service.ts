import { getDb } from '../../db/connection'
import { AppError } from '../../middleware/errorHandler'
import { parsePagination, buildPaginationResult } from '../../utils/pagination'
import { parseStartOfDay } from '../../utils/dateRange'
import { roundMoney } from '../../../common/utils/units'
import { DEFAULT_CUSTOMER_ID } from '../../../common/constants/index'
import type { CreateCustomerDTO, UpdateCustomerDTO, PaymentDTO } from './customers.validation'

export async function listCustomers(query: Record<string, unknown>) {
  const db = getDb()
  const pagination = parsePagination(query)
  let base = db('customers')
  if (query.search) {
    const s = `%${query.search as string}%`
    base = base.where(function () {
      this.where('name', 'like', s).orWhere('phone', 'like', s)
    })
  }
  const countRow = await base.clone().count('id as cnt').first() as { cnt: number } | undefined
  const total = Number(countRow?.cnt || 0)
  const rows = await base.clone().select('*').orderBy('name', 'asc').limit(pagination.limit).offset(pagination.offset)
  const enriched = await enrichCustomers(rows)
  return buildPaginationResult(enriched, total, pagination)
}

type CustomerRow = Record<string, unknown> & { id: number; debt?: unknown }

interface EnrichedCustomer extends CustomerRow {
  total_purchases: number
  total_paid: number
  remaining_debt: number
  last_deal: string | null
  sales_count: number
}

/**
 * إغناء صفوف الزبائن بالحقول المحاسبية المطلوبة في القائمة:
 * - total_purchases: إجمالي المشتريات (SUM sales.final_amount)
 * - total_paid: المبلغ المدفوع (SUM customer_payments.amount)
 * - remaining_debt: الدين المتبقي (customers.debt)
 * - last_deal: آخر تعامل (أحدث تاريخ فاتورة أو دفعة)
 */
async function enrichCustomers(rows: CustomerRow[]): Promise<EnrichedCustomer[]> {
  if (!rows.length) return [] as EnrichedCustomer[]
  const db = getDb()
  const ids = rows.map((r) => r.id)
  const sales = await db('sales')
    .whereIn('customer_id', ids)
    .select('customer_id', 'final_amount', 'created_at') as Array<Record<string, unknown>>
  const payments = await db('customer_payments')
    .whereIn('customer_id', ids)
    .select('customer_id', 'amount', 'payment_date', 'created_at') as Array<Record<string, unknown>>

  const byCustomer = new Map<number, { totalPurchases: number; salesCount: number; lastSaleAt: string | null }>()
  for (const s of sales) {
    const cid = Number(s.customer_id)
    const cur = byCustomer.get(cid) || { totalPurchases: 0, salesCount: 0, lastSaleAt: null }
    cur.totalPurchases += Number(s.final_amount || 0)
    cur.salesCount += 1
    const d = (s.created_at as string | undefined) || null
    if (d && (!cur.lastSaleAt || String(d) > String(cur.lastSaleAt))) cur.lastSaleAt = String(d)
    byCustomer.set(cid, cur)
  }

  const payByCustomer = new Map<number, { totalPaid: number; lastPaymentAt: string | null }>()
  for (const pay of payments) {
    const cid = Number(pay.customer_id)
    const cur = payByCustomer.get(cid) || { totalPaid: 0, lastPaymentAt: null }
    cur.totalPaid += Number(pay.amount || 0)
    const d = (pay.payment_date as string | undefined) || (pay.created_at as string | undefined) || null
    if (d && (!cur.lastPaymentAt || String(d) > String(cur.lastPaymentAt))) cur.lastPaymentAt = String(d)
    payByCustomer.set(cid, cur)
  }

  return rows.map((r) => {
    const cid = Number(r.id)
    const sal = byCustomer.get(cid)
    const pay = payByCustomer.get(cid)
    const lastSale = sal?.lastSaleAt || null
    const lastPayment = pay?.lastPaymentAt || null
    const lastDeal = lastSale && lastPayment
      ? (String(lastSale) > String(lastPayment) ? lastSale : lastPayment)
      : (lastSale || lastPayment || null)
    return {
      ...r,
      total_purchases: sal?.totalPurchases || 0,
      total_paid: pay?.totalPaid || 0,
      remaining_debt: Number(r.debt || 0),
      last_deal: lastDeal,
      sales_count: sal?.salesCount || 0,
    } as EnrichedCustomer
  })
}

export async function getCustomerById(id: number) {
  const db = getDb()
  const row = await db('customers').where({ id }).first()
  if (!row) throw new AppError('الزبون غير موجود', 404)
  const enriched = await enrichCustomers([row as CustomerRow])
  return enriched[0]
}

export async function createCustomer(data: CreateCustomerDTO) {
  const db = getDb()
  const [id] = await db('customers').insert({
    name: data.name,
    phone: data.phone || null,
    address: data.address || null,
    debt: roundMoney(data.opening_debt ?? 0),
  })
  return getCustomerById(id)
}

export async function updateCustomer(id: number, data: UpdateCustomerDTO) {
  const db = getDb()
  await getCustomerById(id)
  const payload: Record<string, unknown> = {}
  if (data.name !== undefined) payload.name = data.name
  if (data.phone !== undefined) payload.phone = data.phone || null
  if (data.address !== undefined) payload.address = data.address || null
  if (Object.keys(payload).length) await db('customers').where({ id }).update(payload)
  return getCustomerById(id)
}

export async function deleteCustomer(id: number) {
  const db = getDb()
  if (id === DEFAULT_CUSTOMER_ID) throw new AppError('لا يمكن حذف الزبون العام', 400)
  const customer = await getCustomerById(id)
  if (Number(customer.debt || 0) > 0) throw new AppError('لا يمكن حذف الزبون - عليه دين مستحق، سجّل دفعة أولاً', 400)
  await db.transaction(async (trx) => {
    // نقل فواتير الزبون ودفعاته للزبون العام للحفاظ على سجلات المبيعات ثم حذف الزبون
    await trx('sales').where({ customer_id: id }).update({ customer_id: DEFAULT_CUSTOMER_ID })
    await trx('customer_payments').where({ customer_id: id }).update({ customer_id: DEFAULT_CUSTOMER_ID })
    await trx('customers').where({ id }).delete()
  })
}

export async function getStatement(id: number) {
  const db = getDb()
  await getCustomerById(id)
  const sales = await db('sales').where({ customer_id: id }).orderBy('created_at', 'desc')
  const payments = await db('customer_payments').where({ customer_id: id }).orderBy('payment_date', 'desc')
  const customer = await getCustomerById(id)
  const totalSales = sales.reduce((s, p) => s + Number(p.final_amount), 0)
  const debt = Number(customer.debt)
  // بنود كل فاتورة مع اسم المنتج — لعرض "على ماذا اشترى" عند فرد الفاتورة في الكشف
  const saleIds = sales.map((s) => (s as Record<string, unknown>).id as number)
  let itemsBySaleId: Record<number, Record<string, unknown>[]> = {}
  if (saleIds.length) {
    const items = await db('sale_items')
      .whereIn('sale_id', saleIds)
      .leftJoin('products', 'sale_items.product_id', 'products.id')
      .select('sale_items.*', 'products.name as product_name', 'products.unit', 'products.barcode') as Array<Record<string, unknown>>
    itemsBySaleId = {}
    for (const it of items) {
      const sid = Number(it.sale_id)
      if (!itemsBySaleId[sid]) itemsBySaleId[sid] = []
      itemsBySaleId[sid].push(it)
    }
  }
  const salesWithItems = sales.map((s) => ({
    ...(s as Record<string, unknown>),
    items: itemsBySaleId[Number((s as Record<string, unknown>).id)] || [],
  }))
  return { customer, sales: salesWithItems, payments, summary: { totalSales, debt } }
}

export async function addPayment(customerId: number, data: PaymentDTO) {
  const db = getDb()
  await getCustomerById(customerId)

  return db.transaction(async (trx) => {
    if (data.sale_id) {
      const sale = await trx('sales').where({ id: data.sale_id, customer_id: customerId }).first()
      if (!sale) throw new AppError('فاتورة البيع غير موجودة لهذا الزبون', 404)
      if (Number(data.amount) > Number(sale.remaining_amount)) throw new AppError('المبلغ أكبر من المتبقي للفاتورة', 400)
      await trx('sales').where({ id: data.sale_id }).update({
        paid_amount: Number(sale.paid_amount) + Number(data.amount),
        remaining_amount: Number(sale.remaining_amount) - Number(data.amount),
      })
    }

    const [payId] = await trx('customer_payments').insert({
      customer_id: customerId,
      sale_id: data.sale_id || null,
      amount: data.amount,
      payment_date: parseStartOfDay(data.payment_date) ?? (trx.fn.now() as unknown as string),
      notes: data.notes || null,
    })

    await trx('customers').where({ id: customerId }).decrement('debt', data.amount)
    const cust = await trx('customers').where({ id: customerId }).first()
    if (Number(cust.debt) < 0) await trx('customers').where({ id: customerId }).update({ debt: 0 })

    return trx('customer_payments').where({ id: payId }).first()
  })
}

export async function listPayments(customerId: number) {
  const db = getDb()
  await getCustomerById(customerId)
  return db('customer_payments').where({ customer_id: customerId }).orderBy('created_at', 'desc')
}
