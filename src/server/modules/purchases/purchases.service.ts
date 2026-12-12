import { getDb } from '../../db/connection'
import { AppError } from '../../middleware/errorHandler'
import { parsePagination, buildPaginationResult } from '../../utils/pagination'
import { nextInvoiceNumber } from '../../utils/invoiceNumber'
import { refreshProductStock } from '../../utils/fifo'
import { localDateOnly, parseEndOfDay, parseStartOfDay } from '../../utils/dateRange'
import { roundCost, roundMoney, roundQty } from '../../../common/utils/units'
import type { CreatePurchaseDTO, ListPurchasesQuery } from './purchases.validation'
import { clearReportsCache } from '../reports/reports.cache'

/**
 * Purchases - إنشاء فاتورة شراء ذرية: purchases + items + batches + حركة + دين مورد
 */

export async function listPurchases(query: ListPurchasesQuery) {
  const db = getDb()
  const pagination = parsePagination(query as unknown as Record<string, unknown>)
  let base = db('purchases').leftJoin('suppliers', 'purchases.supplier_id', 'suppliers.id')

  if (query.supplier_id) base = base.where('purchases.supplier_id', query.supplier_id)
  if (query.search) {
    const safe = `%${sanitizeLike(query.search)}%`
    base = base.where('purchases.invoice_number', 'like', safe)
  }
  const from = parseStartOfDay(query.from)
  const to = parseEndOfDay(query.to)
  if (from) base = base.where('purchases.created_at', '>=', from)
  if (to) base = base.where('purchases.created_at', '<=', to)

  const countRow = await base.clone().count('purchases.id as cnt').first() as { cnt: number } | undefined
  const total = Number(countRow?.cnt || 0)

  const rows = await base
    .clone()
    .select('purchases.*', 'suppliers.name as supplier_name')
    .orderBy('purchases.created_at', 'desc')
    .limit(pagination.limit)
    .offset(pagination.offset)

  return buildPaginationResult(rows, total, pagination)
}

export async function getPurchaseById(id: number, handle?: unknown) {
  const db = (handle || getDb()) as ReturnType<typeof getDb>
  const purchase = await db('purchases').where({ id }).first()
  if (!purchase) throw new AppError('فاتورة الشراء غير موجودة', 404)
  const items = await db('purchase_items').where({ purchase_id: id }).leftJoin('products', 'purchase_items.product_id', 'products.id').select('purchase_items.*', 'products.name as product_name', 'products.barcode')
  const supplier = await db('suppliers').where({ id: purchase.supplier_id }).first()
  const payments = await db('supplier_payments').where({ purchase_id: id }).select('*')
  return { ...purchase, items, supplier, payments }
}

function sanitizeLike(input: string): string {
  return input.replace(/[%_\\]/g, '\\$&')
}

export async function createPurchase(data: CreatePurchaseDTO) {
  const db = getDb()

  const result = await db.transaction(async (trx) => {
    // C1: كل التحققات داخل trx مع forUpdate لمنع TOCTOU
    const supplier = await trx('suppliers').where({ id: data.supplier_id }).forUpdate().first()
    if (!supplier) throw new AppError('المورد غير موجود', 400)

    const lines: Array<{
      product_id: number
      quantity: number
      purchase_price: number
      expiry_date?: string | null
      baseQty: number
      lineTotal: number
      basePrice: number
      productPurchasePrice: number
      unitFactor: number
      unitName: string | null
      enteredQty: number
      enteredPrice: number
    }> = []

    for (const it of data.items) {
      const p = await trx('products').where({ id: it.product_id }).whereNull('deleted_at').forUpdate().first()
      if (!p) throw new AppError(`المنتج ${it.product_id} غير موجود أو محذوف`, 400)
      if (Number(it.quantity) <= 0) throw new AppError('الكمية يجب أن تكون أكبر من صفر', 400)

      // وحدة الشراء: قد تكون علبة — نحوّلها للوحدة الصغرى (الحبة)
      const factor = roundQty(Number(it.unit_factor) || 1)
      const enteredQty = roundQty(Number(it.quantity))
      const enteredPrice = Number(it.purchase_price)
      const baseQtyRaw = roundQty(enteredQty * factor)
      const baseQty = p.unit === 'pack' ? Math.round(baseQtyRaw) : baseQtyRaw
      if (!(baseQty > 0)) throw new AppError('الكمية غير صالحة', 400)
      const lineTotal = roundMoney(enteredQty * enteredPrice)
      // products.purchase_price يُحفظ دائماً بوحدة شراء المنتج (سعر العلبة لمنتجات pack):
      // - الشراء بالعلبة (factor > 1): السعر المُدخل هو سعر العلبة نفسه.
      // - شراء منتج علبة بالحبة (factor = 1): نُعيده لسعر العلبة بضربه في عدد الحبات،
      //   حتى لا يتحوّل سعر العلبة في بطاقة المنتج إلى سعر حبة.
      const packSize = Math.max(1, Math.round(Number(p.pack_size) || 1))
      const productPurchasePrice = p.unit === 'pack'
        ? roundCost(factor > 1 ? enteredPrice : enteredPrice * packSize)
        : roundCost(enteredPrice)
      lines.push({
        product_id: it.product_id,
        quantity: enteredQty,
        purchase_price: enteredPrice,
        expiry_date: it.expiry_date,
        baseQty,
        lineTotal,
        basePrice: roundCost(lineTotal / baseQty),
        productPurchasePrice,
        unitFactor: factor,
        unitName: it.unit_name?.trim() || null,
        enteredQty,
        enteredPrice: roundCost(enteredPrice),
      })
    }

    const totalAmount = roundMoney(lines.reduce((s, it) => s + it.lineTotal, 0))
    if (Number(data.paid_amount) > totalAmount) throw new AppError('المبلغ المدفوع أكبر من الإجمالي', 400)
    const remainingAmount = Math.round((totalAmount - Number(data.paid_amount || 0)) * 100) / 100

    // تاريخ ووقت الفاتورة يُسجَّلان تلقائياً من ساعة جهاز التطبيق لحظة الحفظ
    const invTs = new Date()

    const invoiceNumber = await nextInvoiceNumber(trx, 'purchase')

    const [purchaseId] = await trx('purchases').insert({
      invoice_number: invoiceNumber,
      supplier_id: data.supplier_id,
      total_amount: totalAmount,
      paid_amount: data.paid_amount || 0,
      remaining_amount: remainingAmount,
      notes: data.notes || null,
      created_at: invTs,
      updated_at: invTs,
    })

    // لكل بند: إنشاء purchase_items + batches + movement + تحديث product
    for (const it of lines) {
      await trx('purchase_items').insert({
        purchase_id: purchaseId,
        product_id: it.product_id,
        quantity: it.baseQty,
        purchase_price: it.basePrice,
        expiry_date: it.expiry_date || null,
        total: it.lineTotal,
        ...(it.unitFactor !== 1
          ? {
              entered_quantity: it.enteredQty,
              unit_name: it.unitName,
              unit_factor: it.unitFactor,
              entered_unit_price: it.enteredPrice,
            }
          : {}),
      })

      await trx('stock_batches').insert({
        product_id: it.product_id,
        purchase_id: purchaseId,
        quantity: it.baseQty,
        remaining_quantity: it.baseQty,
        purchase_price: it.basePrice,
        expiry_date: it.expiry_date || null,
        created_at: invTs,
        updated_at: invTs,
      })

      await trx('stock_movements').insert({
        product_id: it.product_id,
        type: 'purchase',
        quantity: it.baseQty,
        direction: 'in',
        reference_id: purchaseId,
        reference_type: 'purchase',
        notes: `شراء ${invoiceNumber}`,
        created_at: invTs,
      })

      // تحديث منتج: purchase_price لآخر سعر (سعر العلبة لمنتج pack)، وتحديث quantity/expiry عبر refresh
      await trx('products').where({ id: it.product_id }).update({ purchase_price: it.productPurchasePrice })
      await refreshProductStock(trx, it.product_id)
    }

    // تحديث دين المورد
    if (remainingAmount > 0) {
      await trx('suppliers').where({ id: data.supplier_id }).increment('debt', remainingAmount)
    }

    // سجل دفع إن كان هناك مدفوع
    if (Number(data.paid_amount) > 0) {
      await trx('supplier_payments').insert({
        supplier_id: data.supplier_id,
        purchase_id: purchaseId,
        amount: data.paid_amount,
        payment_date: localDateOnly(invTs),
        notes: `دفعة فاتورة ${invoiceNumber}`,
      })
    }

    // القراءة داخل نفس الترانزاكشن — كونكشن آخر لن يرى الفاتورة قبل الالتزام
    return getPurchaseById(purchaseId, trx)
  })
  clearReportsCache()
  return result
}

export async function deletePurchase(id: number) {
  // حذف الشراء يعكس المخزون - معقد، نمنعه إن كان المخزون استُهلك
  const db = getDb()
  const pur = await db('purchases').where({ id }).first()
  if (!pur) throw new AppError('الفاتورة غير موجودة', 404)

  // تحقق هل batches استُهلكت؟
  const batches = await db('stock_batches').where({ purchase_id: id }).select('*')
  for (const b of batches) {
    if (Number(b.remaining_quantity) < Number(b.quantity)) {
      throw new AppError('لا يمكن حذف الفاتورة - جزء من الكمية تم بيعها', 400)
    }
  }

  // احتفظ بـ product_ids قبل الحذف لإعادة حساب المخزون بشكل ذري
  const productIds = [...new Set(batches.map((b) => b.product_id))]
  await db.transaction(async (trx) => {
    await trx('stock_movements').where({ reference_id: id, reference_type: 'purchase' }).delete()
    await trx('stock_batches').where({ purchase_id: id }).delete()
    await trx('purchase_items').where({ purchase_id: id }).delete()
    await trx('supplier_payments').where({ purchase_id: id }).delete()
    // عكس دين المورد فقط إذا كان هناك متبقي
    if (Number(pur.remaining_amount) > 0) {
      await trx('suppliers').where({ id: pur.supplier_id }).decrement('debt', Number(pur.remaining_amount))
    }
    for (const pid of productIds) await refreshProductStock(trx, pid)
    await trx('purchases').where({ id }).delete()
  })
  clearReportsCache()
}
