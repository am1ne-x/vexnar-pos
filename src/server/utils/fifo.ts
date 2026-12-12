import type { Knex } from 'knex'
import { roundCost, roundMoney, roundQty } from '../../common/utils/units'

/**
 * FIFO utilities - استهلاك دفعات المخزون وحساب الربح
 * @see docs/database-design.md:5 + docs/architecture.md:6.1
 * - consumeFIFO: تخصم من stock_batches بترتيب created_at ASC (أقدم أولاً)
 * - calculateProfit: حساب الربح (revenue - COGS)
 */

// نوع Batch كما في DB
export interface StockBatchRow {
  id: number
  product_id: number
  purchase_id: number | null
  quantity: number | string
  remaining_quantity: number | string
  purchase_price: number | string
  expiry_date: string | null
  created_at: string
}

export interface ConsumeResult {
  totalCost: number // COGS الإجمالي
  averageCost: number // متوسط التكلفة للوحدة
  batchesUsed: Array<{ batchId: number; taken: number; price: number }>
  /** كمية لم تُغطَّ بأي دفعة (سالب مخزون) — صفر في الوضع العادي */
  uncovered: number
}

export interface ProfitResult {
  revenue: number
  cogs: number
  grossProfit: number
  grossMarginPercent: number // نسبة هامش الربح
}

/**
 * استهلاك FIFO - يخصم الكمية المطلوبة من batches بالترتيب
 * يجب استدعاؤها داخل transaction مع FOR UPDATE
 * @param trx - Knex transaction
 * @param productId - معرف المنتج
 * @param qtyNeeded - الكمية المطلوبة (موجبة)
 * @param options - خيارات إضافية
 * @throws INSUFFICIENT_STOCK | EXPIRED_STOCK
 *
 * @example
 * await db.transaction(async trx => {
 *   const cost = await consumeFIFO(trx, 5, 12)
 *   // cost.totalCost = 5000
 * })
 */
export async function consumeFIFO(
  trx: Knex.Transaction,
  productId: number,
  qtyNeeded: number,
  options: {
    allowExpired?: boolean // هل نسمح باستهلاك منتهي الصلاحية؟ افتراضي false (نمنع)
    /** السماح بالبيع بدون رصيد كافٍ (مخزون سالب) — يُستخدم فقط عند تفعيله في الإعدادات */
    allowNegative?: boolean
    /** تكلفة الوحدة البديلة للكمية غير المغطاة بدفعات */
    fallbackUnitCost?: number
    referenceId?: number
    referenceType?: string
  } = {}
): Promise<ConsumeResult> {
  if (qtyNeeded <= 0) throw new Error('QTY_MUST_BE_POSITIVE')
  if (!Number.isFinite(qtyNeeded)) throw new Error('INVALID_QTY')

  const allowExpired = options.allowExpired ?? false
  const allowNegative = options.allowNegative ?? false
  const fallbackUnitCost = Number.isFinite(Number(options.fallbackUnitCost)) ? Math.max(0, Number(options.fallbackUnitCost)) : 0

  // استعلام FIFO مع قفل
  let query = trx('stock_batches')
    .where({ product_id: productId })
    .where('remaining_quantity', '>', 0)
    .orderBy('created_at', 'asc')
    .orderBy('id', 'asc')
    .forUpdate()

  if (!allowExpired) {
    // لا نستهلك من دفعات منتهية الصلاحية
    query = query.whereRaw('(expiry_date IS NULL OR expiry_date > CURDATE())')
  }

  const batches = (await query) as StockBatchRow[]

  if (batches.length === 0) {
    if (!allowNegative) throw new Error('INSUFFICIENT_STOCK')
    // لا توجد دفعات إطلاقاً: نسمح بالكمية كسالب بتكلفة المنتج الاحتياطية
    const fallbackCost = roundCost(qtyNeeded * fallbackUnitCost)
    return {
      totalCost: roundMoney(fallbackCost),
      averageCost: fallbackUnitCost,
      batchesUsed: [],
      uncovered: qtyNeeded,
    }
  }

  let remaining = qtyNeeded
  // نجمّع بدقة 4 خانات (كلفة الوحدة) ثم نقرّب المال مرة واحدة إلى سنتيم.
  // التقريب لكل دفعة على حدة كان يُراكم فروقاً مع كثرة الدفعات.
  let totalCostRaw = 0
  const batchesUsed: ConsumeResult['batchesUsed'] = []

  for (const b of batches) {
    if (remaining <= 0) break
    const available = Number(b.remaining_quantity)
    const price = Number(b.purchase_price)
    if (available <= 0) continue
    const take = Math.min(available, remaining)
    batchesUsed.push({ batchId: b.id, taken: take, price })
    totalCostRaw = roundCost(totalCostRaw + roundCost(take * price))
    remaining -= take
  }

  let uncovered = 0
  if (remaining > 0.0001) {
    if (!allowNegative) throw new Error('INSUFFICIENT_BATCH_STOCK')
    uncovered = roundQty(remaining)
    totalCostRaw = roundCost(totalCostRaw + roundCost(uncovered * fallbackUnitCost))
    remaining = 0
  }

  for (const u of batchesUsed) {
    await trx('stock_batches').where({ id: u.batchId }).decrement('remaining_quantity', u.taken)
  }

  const totalCost = roundMoney(totalCostRaw)
  // متوسط التكلفة للوحدة يبقى بدقة 4 خانات كما هو محفوظ في sale_items.purchase_price
  const averageCost = roundCost(totalCostRaw / qtyNeeded)

  return { totalCost, averageCost, batchesUsed, uncovered }
}

/**
 * عكس FIFO عند المرتجع - إنشاء batch جديدة أو زيادة remaining
 * عند مرتجع بيع: نعيد الكمية كمخزون متاح بتكلفة البيع الأصلي
 * @param trx - transaction
 * @param productId - المنتج
 * @param qty - الكمية المرتجعة
 * @param unitCost - تكلفة الوحدة (من sale_items.purchase_price)
 * @param referenceId - id المرتجع
 */
export async function restoreFIFO(
  trx: Knex.Transaction,
  productId: number,
  qty: number,
  unitCost: number,
  referenceId?: number
): Promise<number> {
  if (qty <= 0) throw new Error('QTY_MUST_BE_POSITIVE')
  if (unitCost < 0) throw new Error('INVALID_COST')

  // ننشئ batch جديدة للكمية المرتجعة (أبسط وأدق محاسبياً من تعديل batches قديمة)
  const [id] = await trx('stock_batches').insert({
    product_id: productId,
    purchase_id: null,
    quantity: qty,
    remaining_quantity: qty,
    purchase_price: unitCost,
    expiry_date: null,
    created_at: trx.fn.now(),
    updated_at: trx.fn.now(),
  })

  // سجل حركة
  await trx('stock_movements').insert({
    product_id: productId,
    type: 'return_sale',
    quantity: qty,
    direction: 'in',
    reference_id: referenceId || null,
    reference_type: 'return',
    notes: `مرتجع بيع - استعادة FIFO`,
    created_at: trx.fn.now(),
  })

  return id
}

/**
 * حساب الربح
 * @param revenue - الإيراد (سعر البيع * كمية)
 * @param cogs - تكلفة البضاعة المباعة (من consumeFIFO)
 * @returns ProfitResult
 */
export function calculateProfit(revenue: number, cogs: number): ProfitResult {
  if (revenue < 0 || cogs < 0) throw new Error('NEGATIVE_VALUES_NOT_ALLOWED')
  const grossProfit = revenue - cogs
  const grossMarginPercent = revenue === 0 ? 0 : (grossProfit / revenue) * 100
  return {
    revenue,
    cogs,
    grossProfit,
    grossMarginPercent: Math.round(grossMarginPercent * 100) / 100,
  }
}

/**
 * حساب ربح فاتورة كاملة (متعدد بنود)
 * @param items - بنود: كل بند { revenue, cogs }
 */
export function calculateInvoiceProfit(
  items: Array<{ revenue: number; cogs: number }>
): ProfitResult {
  const revenue = items.reduce((s, i) => s + i.revenue, 0)
  const cogs = items.reduce((s, i) => s + i.cogs, 0)
  return calculateProfit(revenue, cogs)
}

/**
 * الحصول على قيمة المخزون بـ FIFO (inventory valuation)
 * مجموع remaining_quantity * purchase_price لكل batches
 */
export async function getInventoryValue(
  trxOrDb: Knex | Knex.Transaction,
  productId?: number
): Promise<number> {
  let q = trxOrDb('stock_batches').where('remaining_quantity', '>', 0)
  if (productId) q = q.where({ product_id: productId })
  const row = (await q.sum({ total: trxOrDb.raw('remaining_quantity * purchase_price') }).first()) as { total: number | null } | undefined
  return roundMoney(Number(row?.total || 0))
}

/**
 * أقرب تاريخ صلاحية للمنتج (للعرض في products.expiry_date)
 */
export async function getNearestExpiry(
  trxOrDb: Knex | Knex.Transaction,
  productId: number
): Promise<string | null> {
  const row = (await trxOrDb('stock_batches')
    .where({ product_id: productId })
    .where('remaining_quantity', '>', 0)
    .whereNotNull('expiry_date')
    .min({ minExpiry: 'expiry_date' })
    .first()) as { minExpiry: string | null } | undefined
  return row?.minExpiry || null
}

/**
 * تحديث products.quantity و products.expiry_date بعد تغيير batches
 * يُستدعى داخل نفس transaction بعد consumeFIFO/restoreFIFO/purchase
 */
export async function refreshProductStock(
  trx: Knex.Transaction,
  productId: number
): Promise<void> {
  const sumRow = (await trx('stock_batches')
    .where({ product_id: productId })
    .sum({ total: 'remaining_quantity' })
    .first()) as { total: string | null } | undefined
  const totalQty = Number(sumRow?.total || 0)

  const expiry = await getNearestExpiry(trx, productId)

  await trx('products').where({ id: productId }).update({
    quantity: totalQty,
    expiry_date: expiry,
    updated_at: trx.fn.now(),
  })
}
