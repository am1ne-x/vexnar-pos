import { getDb } from '../../db/connection'
import { AppError } from '../../middleware/errorHandler'
import { parsePagination, buildPaginationResult } from '../../utils/pagination'
import { parseStartOfDay } from '../../utils/dateRange'
import { roundMoney } from '../../../common/utils/units'
import type { CreateSupplierDTO, UpdateSupplierDTO, PaymentDTO } from './suppliers.validation'

export async function listSuppliers(query: Record<string, unknown>) {
  const db = getDb()
  const pagination = parsePagination(query)
  let base = db('suppliers')
  if (query.search) {
    const s = `%${query.search as string}%`
    base = base.where(function () {
      this.where('name', 'like', s).orWhere('phone', 'like', s)
    })
  }
  const countRow = await base.clone().count('id as cnt').first() as { cnt: number } | undefined
  const total = Number(countRow?.cnt || 0)
  const rows = await base.clone().select('*').orderBy('name', 'asc').limit(pagination.limit).offset(pagination.offset)
  const enriched = await enrichSuppliers(rows)
  return buildPaginationResult(enriched, total, pagination)
}

type SupplierRow = Record<string, unknown> & { id: number; debt?: unknown }

interface EnrichedSupplier extends SupplierRow {
  total_purchases: number
  total_paid: number
  remaining_debt: number
  last_deal: string | null
  purchases_count: number
}

/**
 * إغناء صفوف الموردين بالحقول المحاسبية المطلوبة في القائمة:
 * - total_purchases: إجمالي المشتريات (SUM purchases.total_amount)
 * - total_paid: المبلغ المدفوع (SUM supplier_payments.amount)
 * - remaining_debt: الدين المتبقي (suppliers.debt)
 * - last_deal: آخر تعامل (أحدث تاريخ فاتورة أو دفعة)
 */
async function enrichSuppliers(rows: SupplierRow[]): Promise<EnrichedSupplier[]> {
  if (!rows.length) return [] as EnrichedSupplier[]
  const db = getDb()
  const ids = rows.map((r) => r.id)
  const purchases = await db('purchases')
    .whereIn('supplier_id', ids)
    .select('supplier_id', 'total_amount', 'paid_amount', 'remaining_amount', 'created_at') as Array<Record<string, unknown>>
  const payments = await db('supplier_payments')
    .whereIn('supplier_id', ids)
    .select('supplier_id', 'amount', 'payment_date', 'created_at') as Array<Record<string, unknown>>

  const bySupplier = new Map<number, { totalPurchases: number; lastPurchaseAt: string | null }>()
  for (const p of purchases) {
    const sid = Number(p.supplier_id)
    const cur = bySupplier.get(sid) || { totalPurchases: 0, lastPurchaseAt: null }
    cur.totalPurchases += Number(p.total_amount || 0)
    const d = (p.created_at as string | undefined) || null
    if (d && (!cur.lastPurchaseAt || String(d) > String(cur.lastPurchaseAt))) cur.lastPurchaseAt = String(d)
    bySupplier.set(sid, cur)
  }

  const payBySupplier = new Map<number, { totalPaid: number; lastPaymentAt: string | null }>()
  for (const pay of payments) {
    const sid = Number(pay.supplier_id)
    const cur = payBySupplier.get(sid) || { totalPaid: 0, lastPaymentAt: null }
    cur.totalPaid += Number(pay.amount || 0)
    const d = (pay.payment_date as string | undefined) || (pay.created_at as string | undefined) || null
    if (d && (!cur.lastPaymentAt || String(d) > String(cur.lastPaymentAt))) cur.lastPaymentAt = String(d)
    payBySupplier.set(sid, cur)
  }

  return rows.map((r) => {
    const sid = Number(r.id)
    const pur = bySupplier.get(sid)
    const pay = payBySupplier.get(sid)
    const totalPurchases = pur?.totalPurchases || 0
    const totalPaid = pay?.totalPaid || 0
    const debt = Number(r.debt || 0)
    const lastPurchase = pur?.lastPurchaseAt || null
    const lastPayment = pay?.lastPaymentAt || null
    const lastDeal = lastPurchase && lastPayment
      ? (String(lastPurchase) > String(lastPayment) ? lastPurchase : lastPayment)
      : (lastPurchase || lastPayment || null)
    return {
      ...r,
      total_purchases: totalPurchases,
      total_paid: totalPaid,
      remaining_debt: debt,
      last_deal: lastDeal,
      purchases_count: purchases.filter((p) => Number(p.supplier_id) === sid).length,
    } as EnrichedSupplier
  })
}

export async function getSupplierById(id: number) {
  const db = getDb()
  const row = await db('suppliers').where({ id }).first()
  if (!row) throw new AppError('المورد غير موجود', 404)
  const enriched = await enrichSuppliers([row as SupplierRow])
  return enriched[0]
}

export async function createSupplier(data: CreateSupplierDTO) {
  const db = getDb()
  const [id] = await db('suppliers').insert({
    name: data.name,
    phone: data.phone || null,
    address: data.address || null,
    debt: roundMoney(data.opening_debt ?? 0),
  })
  return getSupplierById(id)
}

export async function updateSupplier(id: number, data: UpdateSupplierDTO) {
  const db = getDb()
  await getSupplierById(id)
  const payload: Record<string, unknown> = {}
  if (data.name !== undefined) payload.name = data.name
  if (data.phone !== undefined) payload.phone = data.phone || null
  if (data.address !== undefined) payload.address = data.address || null
  if (Object.keys(payload).length) await db('suppliers').where({ id }).update(payload)
  return getSupplierById(id)
}

export async function deleteSupplier(id: number) {
  const db = getDb()
  await getSupplierById(id)
  const cnt = await db('purchases').where({ supplier_id: id }).count('* as c').first() as { c: number } | undefined
  if (Number(cnt?.c || 0) > 0) throw new AppError('لا يمكن حذف المورد - مرتبط بفواتير شراء', 400)
  await db('suppliers').where({ id }).delete()
}

export async function getStatement(id: number) {
  const db = getDb()
  await getSupplierById(id)
  const purchases = await db('purchases').where({ supplier_id: id }).orderBy('created_at', 'desc')
  const payments = await db('supplier_payments').where({ supplier_id: id }).orderBy('payment_date', 'desc')
  const supplier = await getSupplierById(id)
  // إعادة حساب الدين للتأكد
  const totalPurchases = purchases.reduce((s, p) => s + Number(p.total_amount), 0)
  const totalPaidFromPurchases = purchases.reduce((s, p) => s + Number(p.paid_amount), 0)
  const totalPayments = payments.reduce((s, p) => s + Number(p.amount), 0)
  // debt في الجدول يُحدث عبر transactions - لكن نعيده أيضاً محسوباً
  const computedDebt = purchases.reduce((s, p) => s + Number(p.remaining_amount), 0) - 0 // remaining already is total-paid
  // بنود كل فاتورة مع اسم المنتج — لعرض "على ماذا اشترى" عند فرد الفاتورة في الكشف
  const purchaseIds = purchases.map((p) => (p as Record<string, unknown>).id as number)
  let itemsByPurchaseId: Record<number, Record<string, unknown>[]> = {}
  if (purchaseIds.length) {
    const items = await db('purchase_items')
      .whereIn('purchase_id', purchaseIds)
      .leftJoin('products', 'purchase_items.product_id', 'products.id')
      .select('purchase_items.*', 'products.name as product_name', 'products.unit', 'products.barcode') as Array<Record<string, unknown>>
    itemsByPurchaseId = {}
    for (const it of items) {
      const pid = Number(it.purchase_id)
      if (!itemsByPurchaseId[pid]) itemsByPurchaseId[pid] = []
      itemsByPurchaseId[pid].push(it)
    }
  }
  const purchasesWithItems = purchases.map((p) => ({
    ...(p as Record<string, unknown>),
    items: itemsByPurchaseId[Number((p as Record<string, unknown>).id)] || [],
  }))
  // الأصح: remaining من purchases يكفي
  return { supplier, purchases: purchasesWithItems, payments, summary: { totalPurchases, totalPaidFromPurchases, totalPayments, debt: Number(supplier.debt), computedDebt } }
}

export async function addPayment(supplierId: number, data: PaymentDTO) {
  const db = getDb()
  await getSupplierById(supplierId)

  return db.transaction(async (trx) => {
    // إن كان مرتبط بفاتورة محددة نتأكد ونحدثها
    if (data.purchase_id) {
      const pur = await trx('purchases').where({ id: data.purchase_id, supplier_id: supplierId }).first()
      if (!pur) throw new AppError('فاتورة الشراء غير موجودة لهذا المورد', 404)
      if (Number(data.amount) > Number(pur.remaining_amount)) {
        throw new AppError('المبلغ أكبر من المتبقي للفاتورة', 400)
      }
      await trx('purchases').where({ id: data.purchase_id }).update({
        paid_amount: Number(pur.paid_amount) + Number(data.amount),
        remaining_amount: Number(pur.remaining_amount) - Number(data.amount),
      })
    }

    const [payId] = await trx('supplier_payments').insert({
      supplier_id: supplierId,
      purchase_id: data.purchase_id || null,
      amount: data.amount,
      payment_date: parseStartOfDay(data.payment_date) ?? (trx.fn.now() as unknown as string),
      notes: data.notes || null,
    })

    // تحديث دين المورد
    await trx('suppliers').where({ id: supplierId }).decrement('debt', data.amount)

    // نضمن عدم سالب
    const sup = await trx('suppliers').where({ id: supplierId }).first()
    if (Number(sup.debt) < 0) {
      // إن كان الدين صفر لا نسمح بزيادة دفع
      await trx('suppliers').where({ id: supplierId }).update({ debt: 0 })
    }

    return trx('supplier_payments').where({ id: payId }).first()
  })
}

export async function listPayments(supplierId: number) {
  const db = getDb()
  await getSupplierById(supplierId)
  return db('supplier_payments').where({ supplier_id: supplierId }).orderBy('created_at', 'desc')
}

export async function recalcDebt(supplierId: number) {
  const db = getDb()
  await getSupplierById(supplierId)
  const purchases = await db('purchases').where({ supplier_id: supplierId }).select('remaining_amount')
  const totalRemaining = purchases.reduce((s, p) => s + Number(p.remaining_amount), 0)
  // supplier_payments المرتبطة بدون purchase_id تعتبر دفعات عامة تم خصمها مسبقاً من debt
  // لكن purchases.remaining يعكس كل شيء - لذا debt = sum(remaining)
  // و supplier.debt يُحفظ كـ sum(remaining) - نعيد مزامنته
  await db('suppliers').where({ id: supplierId }).update({ debt: totalRemaining })
  return getSupplierById(supplierId)
}
