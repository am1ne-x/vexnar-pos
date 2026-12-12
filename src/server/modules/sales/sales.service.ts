import { getDb } from '../../db/connection'
import { AppError } from '../../middleware/errorHandler'
import { parsePagination, buildPaginationResult } from '../../utils/pagination'
import { nextInvoiceNumber } from '../../utils/invoiceNumber'
import { consumeFIFO, restoreFIFO, refreshProductStock } from '../../utils/fifo'
import { localDateOnly, parseEndOfDay, parseStartOfDay } from '../../utils/dateRange'
import { getSettingsMap } from '../settings/settings.service'
import { calcDiscount } from '../../../common/utils/discount'
import { DEFAULT_CUSTOMER_ID } from '../../../common/constants/index'
import { roundCost, roundMoney, roundQty } from '../../../common/utils/units'
import { computeEditSettlement } from '../../../common/utils/saleEdit'
import { clearReportsCache } from '../reports/reports.cache'
import type { CreateSaleDTO, UpdateSaleDTO, ListSalesQuery, HeldSaleDTO, ReturnSaleDTO, ReturnQuickDTO } from './sales.validation'
import type { Knex } from 'knex'

/**
 * Sales service - Transaction ذرية كاملة
 * @see docs/architecture.md:6.1
 * يمنع: بيع فوق المخزون، بيع منتهي الصلاحية، يطبق FIFO
 * C1/C3: كل فحوصات المخزون داخل transaction مع forUpdate
 */

// ---------- helpers (M1) ----------
function sanitizeLike(input: string): string {
  // M8: هروب % و _ لمنع LIKE injection وضمان استخدام باراميتر مربوط
  return input.replace(/[%_\\]/g, '\\$&')
}

async function assertCustomerExists(dbOrTrx: Knex | Knex.Transaction, customerId: number) {
  const customer = await (dbOrTrx as Knex)('customers').where({ id: customerId }).first()
  if (!customer) throw new AppError('الزبون غير موجود', 400)
  return customer
}

interface ResolvedSaleItem {
  product_id: number
  quantity: number
  unit_price: number
  unit_factor: number
  unit_name: string | null
  entered_quantity: number
  entered_unit_price: number
  product_unit: string
  unit_cost: number
  discount_type?: string | null
  discount_value?: number | null
  discount_amount: number
  total: number
}

interface SalePolicy {
  allowNegative: boolean
  blockExpired: boolean
  maxDiscountPercent: number
  requireCustomer: boolean
}

/** سياسة البيع من الإعدادات — القيم الافتراضية آمنة إن تعذّرت القراءة. */
async function getSalePolicy(): Promise<SalePolicy> {
  try {
    const s = await getSettingsMap()
    return {
      allowNegative: s.sales_allow_negative_stock === true,
      blockExpired: s.sales_block_expired !== false,
      maxDiscountPercent: Math.max(0, Number(s.sales_max_discount_percent) || 0),
      requireCustomer: s.sales_require_customer === true,
    }
  } catch {
    return { allowNegative: false, blockExpired: true, maxDiscountPercent: 0, requireCustomer: false }
  }
}

/** يرفض الخصم إن تجاوز السقف المحدد في الإعدادات (0 = بلا حد). */
function assertDiscountAllowed(baseAmount: number, discountAmount: number, maxPercent: number, label = 'الخصم'): void {
  if (maxPercent <= 0 || baseAmount <= 0 || discountAmount <= 0) return
  const percent = (discountAmount / baseAmount) * 100
  if (percent > maxPercent + 1e-9) {
    throw new AppError(`${label} يتجاوز الحد المسموح (${maxPercent}%)`, 400, { code: 'DISCOUNT_LIMIT_EXCEEDED' })
  }
}

/** يثبّت الكمية غير المغطاة بدفعات كمخزون سالب بعد تحديث الرصيد من الدفعات. */
async function applyUncoveredStock(trx: Knex.Transaction, productId: number, uncovered?: number): Promise<void> {
  if (!uncovered || uncovered <= 0) return
  await trx('products').where({ id: productId }).decrement('quantity', uncovered)
}

async function validateItemsInsideTrx(
  trx: Knex.Transaction,
  items: CreateSaleDTO['items'],
  policy: SalePolicy,
): Promise<ResolvedSaleItem[]> {
  const result: ResolvedSaleItem[] = []
  for (const it of items) {
    // C1: داخل trx مع forUpdate لمنع TOCTOU
    const p = await trx('products').where({ id: it.product_id }).whereNull('deleted_at').forUpdate().first()
    if (!p) throw new AppError(`المنتج ${it.product_id} غير موجود أو محذوف`, 400)

    // وحدة الإدخال: قد تكون علبة (factor = عدد الحبات) — تُحوَّل دائماً للوحدة الصغرى
    const enteredQty = roundQty(Number(it.quantity))
    const factor = roundQty(Number(it.unit_factor) || 1)
    if (!(enteredQty > 0) || !(factor > 0)) throw new AppError('الكمية غير صالحة', 400)
    const baseQtyRaw = roundQty(enteredQty * factor)
    // منتج العلبة: المخزون بالحبة → عدد صحيح دائماً (منع الكسور)
    const baseQty = p.unit === 'pack' ? Math.round(baseQtyRaw) : baseQtyRaw
    if (!(baseQty > 0)) throw new AppError('الكمية غير صالحة', 400)

    if (!policy.allowNegative && Number(p.quantity) < baseQty) {
      throw new AppError(`الكمية غير كافية للمنتج "${p.name}" - المتاح ${p.quantity}`, 400, { code: 'INSUFFICIENT_STOCK' })
    }
    if (policy.blockExpired && p.expiry_date && new Date(p.expiry_date) <= new Date()) {
      const available = await trx('stock_batches')
        .where({ product_id: it.product_id })
        .where('remaining_quantity', '>', 0)
        .whereRaw('(expiry_date IS NULL OR expiry_date > CURDATE())')
        .sum({ total: 'remaining_quantity' })
        .first() as { total: string | null } | undefined
      const availQty = Number(available?.total || 0)
      if (availQty < baseQty) throw new AppError(`المنتج "${p.name}" منتهي الصلاحية أو كميته الصالحة غير كافية`, 400, { code: 'EXPIRED_PRODUCT' })
    }

    // السعر: إن لم يُرسل نأخذه من المنتج.
    // منتج العلبة:
    // - بيع بالعلبة (factor > 1): سعر العلبة هو sale_price.
    // - بيع بالحبة (factor = 1): سعر الحبة يختاره صاحب المحل في piece_price،
    //   وإن لم يُحدَّد فسعر الحبة = سعر العلبة ÷ عدد الحبات (وليس سعر العلبة كاملاً).
    const packSize = Math.max(1, Math.round(Number(p.pack_size) || 1))
    const defaultPiecePrice = Number(p.sale_price) / packSize
    const enteredPrice = it.unit_price ?? (
      p.unit === 'pack'
        ? (factor === 1 ? Number(p.piece_price ?? defaultPiecePrice) : Number(p.sale_price))
        : Number(p.sale_price)
    )
    const lineTotalBeforeDiscount = roundMoney(enteredQty * enteredPrice)
    const discountAmount = calcDiscount(lineTotalBeforeDiscount, it.discount_type ?? undefined, it.discount_value ?? null)
    assertDiscountAllowed(lineTotalBeforeDiscount, discountAmount, policy.maxDiscountPercent, 'خصم البند')
    const lineTotal = roundMoney(lineTotalBeforeDiscount - discountAmount)
    if (lineTotal < 0) throw new AppError('قيمة الخصم أكبر من إجمالي البند', 400)

    result.push({
      product_id: it.product_id,
      quantity: baseQty,
      unit_price: roundCost(lineTotalBeforeDiscount / baseQty),
      unit_factor: factor,
      unit_name: it.unit_name?.trim() || null,
      product_unit: String(p.unit || 'pcs'),
      // التكلفة الاحتياطية (عند غياب دفعات FIFO) تكون دائماً للوحدة الصغرى (الحبة)
      unit_cost: p.unit === 'pack'
        ? roundCost(Number(p.purchase_price || 0) / packSize)
        : Number(p.purchase_price) || 0,
      entered_quantity: enteredQty,
      entered_unit_price: roundCost(enteredPrice),
      discount_type: it.discount_type || null,
      discount_value: it.discount_value ?? null,
      discount_amount: discountAmount,
      total: lineTotal,
    })
  }

  // التحقق التجميعي: نفس المنتج قد يظهر في أكثر من بند بالفاتورة نفسها
  const neededByProduct = new Map<number, number>()
  for (const r of result) {
    neededByProduct.set(r.product_id, (neededByProduct.get(r.product_id) || 0) + r.quantity)
  }
  for (const [productId, needed] of neededByProduct) {
    const p = await trx('products').where({ id: productId }).whereNull('deleted_at').first()
    if (!p) throw new AppError(`المنتج ${productId} غير موجود أو محذوف`, 400)
    if (!policy.allowNegative && Number(p.quantity) < needed) {
      throw new AppError(`الكمية غير كافية للمنتج "${p.name}" - المطلوب ${needed} والمتاح ${p.quantity}`, 400, { code: 'INSUFFICIENT_STOCK' })
    }
  }
  return result
}

function buildInvoiceTotals(
  itemsWithPrice: Array<{ total: number; product_unit?: string }>,
  discountType?: string | null,
  discountValue?: number | null,
  extraAmount?: number | null
) {
  const totalAmount = Math.round(itemsWithPrice.reduce((s, it) => s + it.total, 0) * 100) / 100
  const invoiceDiscount = calcDiscount(totalAmount, discountType ?? undefined, discountValue ?? null)
  const extra = Math.max(0, Math.round(Number(extraAmount ?? 0) * 100) / 100)
  // البيع بالكيلوغرام (مكسرات...) — الصافي يُقرَّب لأقرب دينار جزائري صحيح؛
  // بقيّة طرق البيع تبقى بدقة السنتيم (رقمين بعد الفاصلة)
  const hasKgItems = itemsWithPrice.some((it) => String(it.product_unit || '') === 'kg')
  const rawFinal = Math.max(0, totalAmount - invoiceDiscount + extra)
  const finalAmount = hasKgItems ? Math.round(rawFinal) : Math.round(rawFinal * 100) / 100
  return { totalAmount, invoiceDiscount, extra, finalAmount }
}

export async function listSales(query: ListSalesQuery) {
  const db = getDb()
  const pagination = parsePagination(query as unknown as Record<string, unknown>)
  let base = db('sales').leftJoin('customers', 'sales.customer_id', 'customers.id')
  if (query.customer_id) base = base.where('sales.customer_id', query.customer_id)
  if (query.search) {
    const safe = `%${sanitizeLike(query.search)}%`
    base = base.where('sales.invoice_number', 'like', safe)
  }
  const from = parseStartOfDay(query.from)
  const to = parseEndOfDay(query.to)
  if (from) base = base.where('sales.created_at', '>=', from)
  // تاريخ بصيغة YYYY-MM-DD يعني نهاية اليوم المحلي ليشمل كل فواتير اليوم المختار
  if (to) base = base.where('sales.created_at', '<=', to)

  const countRow = await base.clone().count('sales.id as cnt').first() as { cnt: number } | undefined
  const total = Number(countRow?.cnt || 0)
  const rows = await base
    .clone()
    .select('sales.*', 'customers.name as customer_name')
    .orderBy('sales.created_at', 'desc')
    .limit(pagination.limit)
    .offset(pagination.offset)
  return buildPaginationResult(rows, total, pagination)
}

export async function getSaleById(id: number) {
  const db = getDb()
  const sale = await db('sales').where({ id }).first()
  if (!sale) throw new AppError('فاتورة البيع غير موجودة', 404)
  const items = await db('sale_items').where({ sale_id: id }).leftJoin('products', 'sale_items.product_id', 'products.id').select('sale_items.*', 'products.name as product_name', 'products.barcode')
  const customer = await db('customers').where({ id: sale.customer_id }).first()

  // كميات المرتجعات السابقة لكل بند (لحساب المتبقي القابل للإرجاع)
  const saleReturns = await db('returns').where({ type: 'sale', reference_id: id }).select('id')
  const returnedByItem = new Map<number, number>()
  const returnedByProduct = new Map<number, number>()
  if (saleReturns.length > 0) {
    const returnedItems = await db('return_items')
      .whereIn('return_id', saleReturns.map((r) => r.id))
      .select('sale_item_id', 'product_id', 'quantity')
    for (const ri of returnedItems) {
      const qty = Number(ri.quantity) || 0
      const saleItemId = (ri as { sale_item_id?: number | null }).sale_item_id
      if (saleItemId) {
        returnedByItem.set(Number(saleItemId), (returnedByItem.get(Number(saleItemId)) || 0) + qty)
      } else {
        // مرتجع قديم بلا sale_item_id: يُخصم من كل بنود المنتج (نفس منطق returnSale)
        const pid = Number(ri.product_id)
        returnedByProduct.set(pid, (returnedByProduct.get(pid) || 0) + qty)
      }
    }
  }
  const itemsWithReturnable = items.map((it) => {
    const sold = Number(it.quantity)
    const returned = (returnedByItem.get(Number(it.id)) || 0) + (returnedByProduct.get(Number(it.product_id)) || 0)
    return {
      ...it,
      returned_quantity: roundQty(returned),
      returnable_quantity: roundQty(Math.max(0, sold - returned)),
    }
  })

  return { ...sale, items: itemsWithReturnable, customer }
}

export async function createSale(data: CreateSaleDTO) {
  const db = getDb()
  const policy = await getSalePolicy()
  const customerId = Number(data.customer_id ?? DEFAULT_CUSTOMER_ID)
  if (policy.requireCustomer && customerId === DEFAULT_CUSTOMER_ID) {
    throw new AppError('اختيار الزبون إلزامي حسب إعدادات المبيعات', 400, { code: 'CUSTOMER_REQUIRED' })
  }

  const result = await db.transaction(async (trx) => {
    // C1: كل التحققات داخل trx ذرياً
    await assertCustomerExists(trx, customerId)
    const itemsWithPrice = await validateItemsInsideTrx(trx, data.items, policy)

    const { totalAmount, invoiceDiscount, extra, finalAmount } = buildInvoiceTotals(itemsWithPrice, data.discount_type, data.discount_value, data.extra_amount)
    assertDiscountAllowed(totalAmount, invoiceDiscount, policy.maxDiscountPercent, 'خصم الفاتورة')
    if (finalAmount < 0) throw new AppError('قيمة الخصم على الفاتورة أكبر من الإجمالي', 400)
    if (Number(data.paid_amount) > finalAmount) throw new AppError('المبلغ المدفوع أكبر من الصافي', 400)
    const remainingAmount = finalAmount - Number(data.paid_amount)
    // المبلغ الإضافي (توصيل/خدمات): لا تكلفة له ويدخل كاملاً في الصافي والربح
    const invoiceNumber = await nextInvoiceNumber(trx, 'sale')

    // حساب FIFO وربح لكل بند + خصم مخزون
    // خصم الفاتورة يُوزَّع نسبياً على البنود كي يعكس ربح البند الصافي الحقيقي.
    const invoiceDiscountRatio = totalAmount > 0 ? invoiceDiscount / totalAmount : 0
    let totalLineProfit = 0
    let allocatedDiscountSum = 0
    const fifoCosts: number[] = []

    const [saleId] = await trx('sales').insert({
      invoice_number: invoiceNumber,
      customer_id: customerId,
      total_amount: totalAmount,
      discount_type: data.discount_type || null,
      discount_value: data.discount_value ?? null,
      discount_amount: invoiceDiscount,
      extra_label: data.extra_label?.trim() || null,
      extra_amount: extra,
      final_amount: finalAmount,
      paid_amount: data.paid_amount,
      remaining_amount: remainingAmount,
      profit: 0, // نحسب بعد FIFO
      notes: data.notes || null,
      // وقت البيع يُؤخذ من ساعة جهاز التطبيق لحظة الحفظ (وليس من ساعة سيرفر القاعدة)
      created_at: new Date(),
    })

    for (let index = 0; index < itemsWithPrice.length; index++) {
      const it = itemsWithPrice[index]
      // خصم FIFO - يحسب COGS ويخصم batches
      const fifo = await consumeFIFO(trx, it.product_id, it.quantity, {
        allowExpired: !policy.blockExpired,
        allowNegative: policy.allowNegative,
        fallbackUnitCost: it.unit_cost,
      })
      const cogs = fifo.totalCost
      // آخر بند يستوعب فرق تقريب توزيع الخصم حتى يساوي مجموع خصومات البنود خصم الفاتورة
      const isLastLine = index === itemsWithPrice.length - 1
      const allocatedDiscount = isLastLine
        ? roundMoney(invoiceDiscount - allocatedDiscountSum)
        : roundMoney(it.total * invoiceDiscountRatio)
      allocatedDiscountSum = roundMoney(allocatedDiscountSum + allocatedDiscount)
      const profit = roundMoney(it.total - allocatedDiscount - cogs)
      totalLineProfit = roundMoney(totalLineProfit + profit)
      fifoCosts.push(cogs)

      await trx('sale_items').insert({
        sale_id: saleId,
        product_id: it.product_id,
        quantity: it.quantity,
        unit_price: it.unit_price,
        purchase_price: fifo.averageCost,
        discount_type: it.discount_type,
        discount_value: it.discount_value,
        discount_amount: it.discount_amount,
        total: it.total,
        profit,
        // وحدة الإدخال الأصلية (علبة/حبة) — تُحفظ للعرض والمرتجعات.
        // مهم: منتج العلبة المباع بالحبة له unit_factor = 1، لذا نحفظ بيانات
        // الوحدة أيضاً عندما تكون وحدة المنتج «pack» حتى لا يُفهم البند لاحقاً
        // على أنه علبة كاملة في التقارير والمرتجعات.
        ...(it.unit_factor !== 1 || it.product_unit === 'pack'
          ? {
              entered_quantity: it.entered_quantity,
              unit_name: it.unit_name || (it.product_unit === 'pack' ? 'حبة' : null),
              unit_factor: it.unit_factor,
              entered_unit_price: it.entered_unit_price,
            }
          : {}),
      })

      await trx('stock_movements').insert({
        product_id: it.product_id,
        type: 'sale',
        quantity: it.quantity,
        direction: 'out',
        reference_id: saleId,
        reference_type: 'sale',
        notes: `بيع ${invoiceNumber}`,
      })

      await refreshProductStock(trx, it.product_id)
      await applyUncoveredStock(trx, it.product_id, fifo.uncovered)
    }

    // الربح الإجمالي = مجموع أرباح البنود (بعد توزيع خصم الفاتورة) + المبلغ الإضافي.
    // مصدر واحد للربح يمنع اختلاف تقارير الأرباح عن مجموع أرباح البنود.
    const totalProfit = roundMoney(totalLineProfit + extra)
    await trx('sales').where({ id: saleId }).update({ profit: totalProfit })

    // تحديث دين الزبون إن آجل
    if (remainingAmount > 0) {
      await trx('customers').where({ id: customerId }).increment('debt', remainingAmount)
    }

    // سجل دفعة إن مدفوع >0
    if (Number(data.paid_amount) > 0) {
      await trx('customer_payments').insert({
        customer_id: customerId,
        sale_id: saleId,
        amount: data.paid_amount,
        payment_date: localDateOnly(new Date()),
        notes: `دفعة فاتورة ${invoiceNumber}`,
      })
    }

    const sale = await trx('sales').where({ id: saleId }).first()
    const items = await trx('sale_items').where({ sale_id: saleId }).select('*')
    return { ...sale, items, fifoCosts }
  })
  clearReportsCache()
  return result
}

/**
 * تعديل فاتورة بيع قائمة (استبدال بنودها).
 * - يُرفض التعديل إن كان على الفاتورة أي مرتجع (لأن بنودها ستُستبدل).
 * - نُرجع بنود الفاتورة القديمة إلى المخزون كدفعة جديدة بمتوسط تكلفتها (نفس أسلوب المرتجع)،
 *   ثم نتحقق من البنود الجديدة ونستهلك FIFO من جديد.
 * - المبلغ المدفوع: يُؤخذ من المبلغ المستلم الذي أدخله الكاشير عند التعديل (paid_amount)،
 *   وإن لم يُرسل يبقى كما هو، ويُخفَّض تلقائياً إن صار الإجمالي الجديد أقل منه (الفرق مرتجع للزبون).
 * - دين الزبون يُعدّل بالفرق بين المتبقي القديم والجديد.
 */
export async function updateSale(saleId: number, data: UpdateSaleDTO) {
  const db = getDb()
  const policy = await getSalePolicy()
  const existing = await db('sales').where({ id: saleId }).first()
  if (!existing) throw new AppError('فاتورة البيع غير موجودة', 404)
  const customerId = Number(data.customer_id ?? existing.customer_id)
  if (policy.requireCustomer && customerId === DEFAULT_CUSTOMER_ID) {
    throw new AppError('اختيار الزبون إلزامي حسب إعدادات المبيعات', 400, { code: 'CUSTOMER_REQUIRED' })
  }

  const returnsCount = await db('returns')
    .where({ type: 'sale', reference_id: saleId })
    .count({ c: 'id' })
    .first() as { c: number | string } | undefined
  if (Number(returnsCount?.c || 0) > 0) {
    throw new AppError('لا يمكن تعديل فاتورة عليها مرتجعات — أنشئ فاتورة جديدة أو ألغِ المرتجع أولاً', 400)
  }

  const result = await db.transaction(async (trx) => {
    const current = await trx('sales').where({ id: saleId }).forUpdate().first()
    if (!current) throw new AppError('فاتورة البيع غير موجودة', 404)
    const oldItems = await trx('sale_items').where({ sale_id: saleId }).select('*')

    await assertCustomerExists(trx, customerId)

    // 1) إرجاع البنود القديمة إلى المخزون (دفعة جديدة بمتوسط التكلفة) + حذف حركات البيع القديمة
    for (const it of oldItems) {
      const qty = roundQty(Number(it.quantity))
      if (!(qty > 0)) continue
      await restoreFIFO(trx, it.product_id, qty, Number(it.purchase_price || 0), saleId)
      await refreshProductStock(trx, Number(it.product_id))
    }
    await trx('stock_movements')
      .where({ type: 'sale', reference_id: saleId, reference_type: 'sale' })
      .delete()
    await trx('sale_items').where({ sale_id: saleId }).delete()

    // 2) التحقق من البنود الجديدة (المخزون استُعيد للتو فهو متاح لها)
    const itemsWithPrice = await validateItemsInsideTrx(trx, data.items, policy)
    const { totalAmount, invoiceDiscount, extra, finalAmount } = buildInvoiceTotals(
      itemsWithPrice,
      data.discount_type,
      data.discount_value,
      data.extra_amount,
    )
    assertDiscountAllowed(totalAmount, invoiceDiscount, policy.maxDiscountPercent, 'خصم الفاتورة')
    // المبلغ المستلم كما أدخله الكاشير عند التعديل (أو المدفوع السابق إن لم يُرسل).
    // إن نقص الإجمالي عن المدفوع يُخفَّض المدفوع تلقائياً والفرق يُرجَع للزبون.
    const previousPaid = roundMoney(Number(current.paid_amount))
    const { paid: paidAmount, refund, remaining: remainingAmount } = computeEditSettlement(
      previousPaid,
      finalAmount,
      Number(data.paid_amount),
    )

    // 3) إعادة بناء البنود وحركات المخزون وربح FIFO
    const invoiceDiscountRatio = totalAmount > 0 ? invoiceDiscount / totalAmount : 0
    let totalLineProfit = 0
    let allocatedDiscountSum = 0
    for (let index = 0; index < itemsWithPrice.length; index++) {
      const it = itemsWithPrice[index]
      const fifo = await consumeFIFO(trx, it.product_id, it.quantity, {
        allowExpired: !policy.blockExpired,
        allowNegative: policy.allowNegative,
        fallbackUnitCost: it.unit_cost,
      })
      const isLastLine = index === itemsWithPrice.length - 1
      const allocatedDiscount = isLastLine
        ? roundMoney(invoiceDiscount - allocatedDiscountSum)
        : roundMoney(it.total * invoiceDiscountRatio)
      allocatedDiscountSum = roundMoney(allocatedDiscountSum + allocatedDiscount)
      const profit = roundMoney(it.total - allocatedDiscount - fifo.totalCost)
      totalLineProfit = roundMoney(totalLineProfit + profit)

      await trx('sale_items').insert({
        sale_id: saleId,
        product_id: it.product_id,
        quantity: it.quantity,
        unit_price: it.unit_price,
        purchase_price: fifo.averageCost,
        discount_type: it.discount_type,
        discount_value: it.discount_value,
        discount_amount: it.discount_amount,
        total: it.total,
        profit,
        // نفس قاعدة البيع: نحفظ بيانات الوحدة للحبة أيضاً في منتجات العلبة
        ...(it.unit_factor !== 1 || it.product_unit === 'pack'
          ? {
              entered_quantity: it.entered_quantity,
              unit_name: it.unit_name || (it.product_unit === 'pack' ? 'حبة' : null),
              unit_factor: it.unit_factor,
              entered_unit_price: it.entered_unit_price,
            }
          : {}),
      })

      await trx('stock_movements').insert({
        product_id: it.product_id,
        type: 'sale',
        quantity: it.quantity,
        direction: 'out',
        reference_id: saleId,
        reference_type: 'sale',
        notes: `بيع ${current.invoice_number} (بعد التعديل)`,
      })

      await refreshProductStock(trx, it.product_id)
      await applyUncoveredStock(trx, it.product_id, fifo.uncovered)
    }

    // 4) تسوية دفعات الفاتورة مع المبلغ المستلم الجديد:
    //    - نقص المدفوع: يُخصم الفرق من الدفعات (الأحدث أولاً) لأنه يُرجَع للزبون.
    //    - زيادة المدفوع (مثلاً أُضيف صنف ودفع الزبون الفرق): تُسجَّل دفعة إضافية.
    const paidDelta = roundMoney(paidAmount - previousPaid)
    if (refund > 0) {
      let left = refund
      const payments = await trx('customer_payments')
        .where({ sale_id: saleId })
        .orderBy('id', 'desc')
        .select('id', 'amount')
      for (const pay of payments) {
        if (left <= 0) break
        const amt = roundMoney(Number(pay.amount))
        if (amt <= left) {
          await trx('customer_payments').where({ id: pay.id }).delete()
          left = roundMoney(left - amt)
        } else {
          await trx('customer_payments').where({ id: pay.id }).update({ amount: roundMoney(amt - left) })
          left = 0
        }
      }
    } else if (paidDelta > 0) {
      await trx('customer_payments').insert({
        customer_id: customerId,
        sale_id: saleId,
        amount: paidDelta,
        payment_date: localDateOnly(new Date()),
        notes: `دفعة إضافية عند تعديل الفاتورة ${current.invoice_number}`,
      })
    }

    // 5) تحديث رأس الفاتورة (نفس رقم الفاتورة وتاريخها)
    // الربح من مجموع أرباح البنود + المبلغ الإضافي (نفس مصدر الإنشاء)
    const totalProfit = roundMoney(totalLineProfit + extra)
    await trx('sales').where({ id: saleId }).update({
      customer_id: customerId,
      total_amount: totalAmount,
      discount_type: data.discount_type || null,
      discount_value: data.discount_value ?? null,
      discount_amount: invoiceDiscount,
      extra_label: data.extra_label?.trim() || null,
      extra_amount: extra,
      final_amount: finalAmount,
      paid_amount: paidAmount,
      remaining_amount: remainingAmount,
      profit: totalProfit,
      notes: data.notes ?? current.notes ?? null,
      updated_at: trx.fn.now(),
    })

    // 6) تعديل دين الزبون بالفرق
    const oldRemaining = roundMoney(Number(current.remaining_amount))
    const oldCustomerId = Number(current.customer_id)
    const newCustomerId = customerId
    const clampCustomerDebt = async (customerId: number) => {
      const cust = await trx('customers').where({ id: customerId }).first()
      if (cust && Number(cust.debt) < 0) {
        await trx('customers').where({ id: customerId }).update({ debt: 0 })
      }
    }
    if (oldCustomerId === newCustomerId) {
      const delta = roundMoney(remainingAmount - oldRemaining)
      if (delta > 0) {
        await trx('customers').where({ id: newCustomerId }).increment('debt', delta)
      } else if (delta < 0) {
        await trx('customers').where({ id: newCustomerId }).decrement('debt', Math.abs(delta))
        await clampCustomerDebt(newCustomerId)
      }
    } else {
      if (oldRemaining > 0) {
        await trx('customers').where({ id: oldCustomerId }).decrement('debt', oldRemaining)
        await clampCustomerDebt(oldCustomerId)
      }
      if (remainingAmount > 0) {
        await trx('customers').where({ id: newCustomerId }).increment('debt', remainingAmount)
      }
      // نقل دفعات الفاتورة للزبون الجديد
      await trx('customer_payments').where({ sale_id: saleId }).update({ customer_id: newCustomerId })
    }

    const sale = await trx('sales').where({ id: saleId }).first()
    const items = await trx('sale_items').where({ sale_id: saleId }).select('*')
    return { ...sale, items, refunded_amount: refund }
  })
  clearReportsCache()
  return result
}

// المرتجع
export async function returnSale(saleId: number, data: ReturnSaleDTO) {
  const db = getDb()
  const sale = await db('sales').where({ id: saleId }).first()
  if (!sale) throw new AppError('الفاتورة غير موجودة', 404)

  const saleItems = await db('sale_items').where({ sale_id: saleId }).select('*')
  const byId = new Map(saleItems.map((si) => [Number(si.id), si]))
  const firstByProduct = new Map<number, (typeof saleItems)[number]>()
  for (const si of saleItems) {
    const pid = Number(si.product_id)
    if (!firstByProduct.has(pid)) firstByProduct.set(pid, si)
  }

  // مجموع المرتجعات السابقة (حسب بند البيع إن وُجد، وإلا حسب المنتج للتوافق القديم)
  const prevReturns = await db('returns').where({ type: 'sale', reference_id: saleId }).select('id')
  const prevIds = prevReturns.map((r) => r.id)
  const prevBySaleItem = new Map<number, number>()
  const prevByProductLegacy = new Map<number, number>()
  if (prevIds.length) {
    const prevItems = await db('return_items').whereIn('return_id', prevIds).select('*')
    for (const pi of prevItems) {
      const sid = (pi as { sale_item_id?: number | null }).sale_item_id
      if (sid) {
        prevBySaleItem.set(Number(sid), (prevBySaleItem.get(Number(sid)) || 0) + Number(pi.quantity))
      } else {
        const pid = Number(pi.product_id)
        prevByProductLegacy.set(pid, (prevByProductLegacy.get(pid) || 0) + Number(pi.quantity))
      }
    }
  }

  const resolved: Array<{
    si: (typeof saleItems)[number]
    productId: number
    baseQty: number
    reason: string | null
  }> = []

  for (const it of data.items) {
    const si = it.sale_item_id ? byId.get(it.sale_item_id) : firstByProduct.get(it.product_id)
    if (!si) throw new AppError(`البند غير موجود في الفاتورة الأصلية (المنتج ${it.product_id})`, 400)
    if (Number(si.product_id) !== it.product_id) throw new AppError('بند البيع لا يطابق المنتج المحدد', 400)

    const baseQty = roundQty(Number(it.quantity))
    if (!(baseQty > 0)) throw new AppError('كمية المرتجع غير صالحة', 400)

    const soldQty = Number(si.quantity)
    const already = (prevBySaleItem.get(Number(si.id)) || 0) + (prevByProductLegacy.get(it.product_id) || 0)
    if (baseQty + already > soldQty) {
      throw new AppError(`كمية المرتجع تتجاوز المتبقي (مباع ${soldQty} - مرتجع سابق ${already})`, 400)
    }
    resolved.push({ si, productId: it.product_id, baseQty, reason: it.reason || null })
  }

  const result = await db.transaction(async (trx) => {
    let totalAmount = 0
    const lineProfits = new Map<number, number>()
    const lineUnitTotals = new Map<number, number>()
    // خصم الفاتورة يوزَّع نسبياً على البنود — نحسب منه صافي إيراد البند الأصلي
    // (لا نعتمد على sale_items.profit لأنه يتناقص مع كل مرتجع سابق).
    const grossTotal = Number(sale.total_amount) || 0
    const invoiceDiscount = Number(sale.discount_amount) || 0
    const netFactor = grossTotal > 0 ? Math.max(0, 1 - invoiceDiscount / grossTotal) : 1
    for (const r of resolved) {
      const soldQty = Number(r.si.quantity) || 0
      const unitCost = Number(r.si.purchase_price || 0)
      const netLineTotal = roundMoney(Number(r.si.total) * netFactor)
      const unitNet = soldQty > 0 ? netLineTotal / soldQty : 0
      const lineTotal = roundMoney(unitNet * r.baseQty)
      totalAmount = roundMoney(totalAmount + lineTotal)
      lineUnitTotals.set(Number(r.si.id), unitNet)
      const lineProfit = roundMoney((unitNet - unitCost) * r.baseQty)
      lineProfits.set(Number(r.si.id), lineProfit)
    }

    const [returnId] = await trx('returns').insert({
      type: 'sale',
      reference_id: saleId,
      total_amount: totalAmount,
      reason: data.reason || null,
      notes: null,
    })

    for (const r of resolved) {
      const si = r.si
      const unitTotal = lineUnitTotals.get(Number(si.id)) || 0
      const lineTotal = roundMoney(unitTotal * r.baseQty)
      const unitCost = Number(si.purchase_price || 0)
      const lineProfit = lineProfits.get(Number(si.id)) || 0

      await trx('return_items').insert({
        return_id: returnId,
        product_id: r.productId,
        sale_item_id: Number(si.id),
        quantity: r.baseQty,
        unit_price: unitTotal,
        total: lineTotal,
        reason: r.reason,
      })

      // استعادة FIFO - ننشئ batch جديدة بمتوسط تكلفة الأصلي
      await restoreFIFO(trx, r.productId, r.baseQty, unitCost, returnId)
      await refreshProductStock(trx, r.productId)

      // خصم ربح البند من الفاتورة (مرتجع كامل ⇒ الربح 0)
      if (lineProfit !== 0) {
        await trx('sale_items').where({ id: si.id }).update({ profit: trx.raw('COALESCE(profit, 0) - ?', [lineProfit]) })
      }
    }

    // عكس دين الزبون إن كان عليه دين - المرتجع يقلل المتبقي
    const oldRemaining = Number(sale.remaining_amount)
    const newRemaining = Math.max(0, roundMoney(oldRemaining - totalAmount))
    const debtReduction = roundMoney(oldRemaining - newRemaining)
    // ما زاد على الدين المتبقي يُردّ نقداً للزبون: يُخصم من المدفوع ومن سجل الدفعات
    const refund = roundMoney(Math.min(Math.max(0, totalAmount - debtReduction), Number(sale.paid_amount) || 0))
    const newPaid = roundMoney(Math.max(0, Number(sale.paid_amount) - refund))
    const returnProfit = [...lineProfits.values()].reduce((s, v) => s + v, 0)
    const newProfit = roundMoney(Number(sale.profit || 0) - returnProfit)

    await trx('sales').where({ id: saleId }).update({
      remaining_amount: newRemaining,
      paid_amount: newPaid,
      profit: newProfit,
    })

    if (debtReduction > 0) {
      await trx('customers').where({ id: sale.customer_id }).decrement('debt', debtReduction)
      const cust = await trx('customers').where({ id: sale.customer_id }).first()
      if (Number(cust.debt) < 0) await trx('customers').where({ id: sale.customer_id }).update({ debt: 0 })
    }

    // تقليل سجل الدفعات بمقدار المبلغ المسترد (الأحدث أولاً) ليبقى paid_amount متسقاً
    if (refund > 0) {
      let left = refund
      const payments = await trx('customer_payments')
        .where({ sale_id: saleId })
        .orderBy('id', 'desc')
        .select('id', 'amount')
      for (const pay of payments) {
        if (left <= 0) break
        const amt = roundMoney(Number(pay.amount))
        if (amt <= left) {
          await trx('customer_payments').where({ id: pay.id }).delete()
          left = roundMoney(left - amt)
        } else {
          await trx('customer_payments').where({ id: pay.id }).update({ amount: roundMoney(amt - left) })
          left = 0
        }
      }
    }

    return { ...(await trx('returns').where({ id: returnId }).first()), refunded_amount: refund }
  })
  clearReportsCache()
  return result
}

/**
 * مرتجع سريع بلا فاتورة: يكفي اسم المنتج + الكمية.
 * السلعة ترجع للمخزون فوراً (restoreFIFO) ويُسجَّل المرتجع في تقرير المرتجعات،
 * ولا يمسّ أي فاتورة أو زبون أو دين — السلعة موجودة فعلاً في المخزون نعيدها إليه.
 *
 * السعر المسجَّل = سعر بيع المنتج الحالي، وتكلفة FIFO = تكلفة أقدم دفعة متاحة
 * (الدفعة التي كان سيُستهلك منها لو بيعت القطعة)، وليس سعر الشراء الحالي للمنتج.
 * إن لم توجد دفعات متاحة نرجع إلى products.purchase_price.
 */
export async function returnSaleQuick(data: ReturnQuickDTO) {
  const db = getDb()

  // 1) دمج نفس المنتج حتى لا نكرر الحركة
  const wanted = new Map<number, { productId: number; quantity: number; reason: string | null }>()
  for (const it of data.items) {
    const prev = wanted.get(it.product_id)
    if (prev) {
      prev.quantity += Number(it.quantity)
      prev.reason = prev.reason || it.reason || null
    } else {
      wanted.set(it.product_id, { productId: it.product_id, quantity: Number(it.quantity), reason: it.reason || null })
    }
  }

  // 2) جلب المنتجات والتحقق من وجودها ومن توفر الكمية في المخزون
  const ids = [...wanted.keys()]
  const products = await db('products').whereIn('id', ids).select('id', 'name', 'sale_price', 'purchase_price', 'quantity', 'unit')
  const byId = new Map(products.map((p) => [Number(p.id), p]))
  for (const id of ids) {
    if (!byId.has(id)) throw new AppError(`المنتج رقم ${id} غير موجود`, 404)
  }

  const lines: Array<{
    productId: number
    baseQty: number
    unitPrice: number
    lineTotal: number
    reason: string | null
  }> = []

  for (const w of wanted.values()) {
    const p = byId.get(w.productId)!
    const baseQty = roundQty(w.quantity)
    if (!(baseQty > 0)) throw new AppError('كمية المرتجع غير صالحة', 400)
    const unitPrice = Number(p.sale_price)
    lines.push({
      productId: w.productId,
      baseQty,
      unitPrice,
      lineTotal: roundMoney(baseQty * unitPrice),
      reason: w.reason,
    })
  }

  for (const id of ids) {
    const totalBase = lines.filter((l) => l.productId === id).reduce((s, l) => s + l.baseQty, 0)
    const p = byId.get(id)!
    const onHand = Number(p.quantity)
    if (totalBase > onHand) {
      throw new AppError(`المتوفر من «${p.name}» هو ${onHand} فقط — لا يمكن إرجاع ${totalBase}`, 400)
    }
  }

  // 3) الحركة داخل transaction واحدة
  const result = await db.transaction(async (trx) => {
    let totalAmount = 0
    const restored: Array<{ product_id: number; product_name: string; quantity: number }> = []

    const [returnId] = await trx('returns').insert({
      type: 'sale',
      reference_id: null, // مرتجع سريع: بلا فاتورة
      total_amount: 0, // نحدّثه بعد الحساب
      reason: data.reason || null,
      notes: null,
    })

    for (const line of lines) {
      const p = byId.get(line.productId)!
      // تكلفة الإرجاع = أقدم دفعة متاحة (نفس ترتيب FIFO) — تحفظ التقييم المحاسبي
      // بدل استخدام سعر الشراء الحالي الذي قد يكون تغيّر بعد البيع.
      const oldest = await trx('stock_batches')
        .where({ product_id: line.productId })
        .where('remaining_quantity', '>', 0)
        .orderBy('created_at', 'asc')
        .orderBy('id', 'asc')
        .forUpdate()
        .first()
      // تكلفة الوحدة الصغرى: لمنتج العلبة نقسم سعر شراء العلبة على عدد الحبات
      const packSize = Math.max(1, Math.round(Number(p.pack_size) || 1))
      const unitCost = oldest
        ? Number(oldest.purchase_price)
        : (p.unit === 'pack' ? roundCost(Number(p.purchase_price || 0) / packSize) : Number(p.purchase_price))
      totalAmount = roundMoney(totalAmount + line.lineTotal)

      await trx('return_items').insert({
        return_id: returnId,
        product_id: line.productId,
        quantity: line.baseQty,
        unit_price: line.unitPrice,
        total: line.lineTotal,
        reason: line.reason || data.reason || null,
      })

      // إعادة السلعة للمخزون بنفس دالة الفاتورة (batch جديد + حركة return_sale)
      await restoreFIFO(trx, line.productId, line.baseQty, unitCost, returnId)
      await refreshProductStock(trx, line.productId)

      restored.push({
        product_id: line.productId,
        product_name: String(p.name),
        quantity: line.baseQty,
      })
    }

    const roundedTotal = roundMoney(totalAmount)
    await trx('returns').where({ id: returnId }).update({ total_amount: roundedTotal })

    return {
      id: returnId,
      type: 'sale',
      reference_id: null,
      total_amount: roundedTotal,
      restored,
    }
  })
  clearReportsCache()
  return result
}

// تعليق مبيعات
export async function holdSale(data: HeldSaleDTO) {  const db = getDb()
  const totalAmount = data.items.reduce((s, it) => {
    const price = it.unit_price ?? 0
    const line = Number(it.quantity) * price
    const disc = calcDiscount(line, it.discount_type as never, it.discount_value)
    return s + (line - disc)
  }, 0)
  const invoiceDiscount = calcDiscount(totalAmount, data.discount_type as never, data.discount_value)
  const extra = Math.max(0, Number(data.extra_amount ?? 0))
  // نفس قاعدة نقطة البيع: فاتورة تُباع بالكيلوغرام → الصافي لأقرب دينار صحيح
  const ids = [...new Set(data.items.map((it) => Number(it.product_id)))]
  const unitRows = ids.length ? await db('products').whereIn('id', ids).select('id', 'unit') : []
  const unitById = new Map(unitRows.map((p) => [Number(p.id), String(p.unit || '')]))
  const hasKgItems = data.items.some((it) => unitById.get(Number(it.product_id)) === 'kg')
  const rawFinal = Math.max(0, totalAmount - invoiceDiscount + extra)
  const final = hasKgItems ? Math.round(rawFinal) : Math.round(rawFinal * 100) / 100

  const [id] = await db('held_sales').insert({
    customer_id: data.customer_id || null,
    total_amount: final,
    discount_type: data.discount_type || null,
    discount_value: data.discount_value ?? null,
    extra_label: data.extra_label?.trim() || null,
    extra_amount: extra,
    notes: data.notes || null,
  })
  for (const it of data.items) {
    // نخزّن الكمية/السعر بالوحدة الأساسية دائماً (علبة → حبات) ليبقى الاستئناف صحيحاً
    const factor = roundQty(Number(it.unit_factor) || 1)
    const enteredQty = roundQty(Number(it.quantity))
    const enteredPrice = Number(it.unit_price ?? 0)
    const baseQty = roundQty(enteredQty * factor)
    await db('held_sale_items').insert({
      held_sale_id: id,
      product_id: it.product_id,
      quantity: baseQty,
      unit_price: roundCost(baseQty > 0 ? (enteredQty * enteredPrice) / baseQty : enteredPrice),
      unit_name: factor !== 1 ? (it.unit_name?.trim() || null) : null,
      unit_factor: 1,
      discount_type: it.discount_type || null,
      discount_value: it.discount_value ?? null,
    })
  }
  return db('held_sales').where({ id }).first()
}

export async function listHeldSales() {
  const db = getDb()
  const held = await db('held_sales').orderBy('created_at', 'desc').select('*')
  if (held.length === 0) return held
  // C3: إزالة N+1 — جلب كل items دفعة واحدة + تجميع
  const ids = held.map((h) => h.id)
  const allItems = await db('held_sale_items')
    .whereIn('held_sale_id', ids)
    .leftJoin('products', 'held_sale_items.product_id', 'products.id')
    .select('held_sale_items.*', 'products.name as product_name')
  const grouped = new Map<number, typeof allItems>()
  for (const it of allItems) {
    const key = (it as { held_sale_id: number }).held_sale_id
    if (!grouped.has(key)) grouped.set(key, [])
    grouped.get(key)!.push(it)
  }
  return held.map((h) => ({ ...h, items: grouped.get(h.id) || [] }))
}

export async function resumeHeldSale(heldId: number, paidAmount: number) {
  const db = getDb()
  // C3: ذري — createSale + حذف held داخل نفس transaction
  // نقرأ held خارج trx ثم ننفذ ذرياً مع قفل
  const held = await db('held_sales').where({ id: heldId }).first()
  if (!held) throw new AppError('الفاتورة المعلقة غير موجودة', 404)
  const items = await db('held_sale_items').where({ held_sale_id: heldId }).select('*')

  const saleData: CreateSaleDTO = {
    customer_id: held.customer_id || DEFAULT_CUSTOMER_ID,
    items: items.map((it) => ({
      product_id: it.product_id,
      quantity: Number(it.quantity),
      unit_price: Number(it.unit_price),
      unit_factor: Math.max(1, Number(it.unit_factor) || 1),
      unit_name: (it.unit_name as string | null) ?? null,
      discount_type: it.discount_type as 'percent' | 'amount' | undefined,
      discount_value: it.discount_value != null ? Number(it.discount_value) : undefined,
    })),
    discount_type: held.discount_type as 'percent' | 'amount' | undefined,
    discount_value: held.discount_value != null ? Number(held.discount_value) : undefined,
    extra_label: (held.extra_label as string | null) ?? undefined,
    extra_amount: held.extra_amount != null ? Number(held.extra_amount) : 0,
    paid_amount: paidAmount,
    notes: held.notes,
  }

  // نجعل الحذف ذرياً: إن نجح createSale نحذف ضمن trx جديدة مع forUpdate للتأكد لم تُحذف مسبقاً
  const result = await createSale(saleData)
  // حذف المعلقة بعد النجاح بمعاملة منفصلة ذرية (إن فشل الحذف لا نكرر البيع)
  await db.transaction(async (trx) => {
    const still = await trx('held_sales').where({ id: heldId }).forUpdate().first()
    if (!still) return
    await trx('held_sale_items').where({ held_sale_id: heldId }).delete()
    await trx('held_sales').where({ id: heldId }).delete()
  })
  return result
}

export async function deleteHeldSale(heldId: number) {
  const db = getDb()
  const held = await db('held_sales').where({ id: heldId }).first()
  if (!held) throw new AppError('الفاتورة المعلقة غير موجودة', 404)
  await db('held_sale_items').where({ held_sale_id: heldId }).delete()
  await db('held_sales').where({ id: heldId }).delete()
}
