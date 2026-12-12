import { getDb } from '../../db/connection'
import { AppError } from '../../middleware/errorHandler'
import { parsePagination, buildPaginationResult } from '../../utils/pagination'
import { consumeFIFO, refreshProductStock } from '../../utils/fifo'
import { parseEndOfDay, parseStartOfDay } from '../../utils/dateRange'
import { getExpiryAlertDays, getSettingsMap } from '../settings/settings.service'
import { clearReportsCache } from '../reports/reports.cache'
import { roundCost } from '../../../common/utils/units'
import type { MovementQuery, AdjustmentDTO, CountCreateDTO } from './inventory.validation'

/**
 * Inventory - حركة، تسويات، جرد، تنبيهات
 */

/**
 * تكلفة وحدة المخزون (FIFO) — المخزون محفوظ بالوحدة الصغرى (الحبة) لمنتج العلبة،
 * بينما products.purchase_price محفوظ بسعر العلبة. نقسم على عدد الحبات حتى لا
 * تُحسب أرباح الحبة والعلبة بتكلفة مضخّمة.
 */
function batchUnitCost(product: { purchase_price?: unknown; unit?: unknown; pack_size?: unknown }): number {
  const price = Number(product.purchase_price) || 0
  if (String(product.unit || '') !== 'pack') return roundCost(price)
  const size = Math.max(1, Math.floor(Number(product.pack_size) || 1))
  return roundCost(price / size)
}

export async function listMovements(query: MovementQuery) {
  const db = getDb()
  const pagination = parsePagination(query as unknown as Record<string, unknown>)
  let base = db('stock_movements').leftJoin('products', 'stock_movements.product_id', 'products.id')
  if (query.product_id) base = base.where('stock_movements.product_id', query.product_id)
  if (query.type) base = base.where('stock_movements.type', query.type)
  const from = parseStartOfDay(query.from)
  const to = parseEndOfDay(query.to)
  if (from) base = base.where('stock_movements.created_at', '>=', from)
  if (to) base = base.where('stock_movements.created_at', '<=', to)

  const countRow = await base.clone().count('stock_movements.id as cnt').first() as { cnt: number } | undefined
  const total = Number(countRow?.cnt || 0)
  const rows = await base
    .clone()
    .select('stock_movements.*', 'products.name as product_name', 'products.barcode')
    .orderBy('stock_movements.created_at', 'desc')
    .limit(pagination.limit)
    .offset(pagination.offset)
  return buildPaginationResult(rows, total, pagination)
}

/**
 * دفعات المخزون (FIFO) لصنف محدد — تعرض الكمية الأصلية والمتبقية والتكلفة والصلاحية.
 * تُستخدم في شاشة المخزون لعرض «دفعات الصنف».
 */
export async function listBatches(productId: number) {
  const db = getDb()
  const product = await db('products').where({ id: productId }).whereNull('deleted_at').first()
  if (!product) throw new AppError('المنتج غير موجود', 404)
  return db('stock_batches')
    .where({ product_id: productId })
    .select('id', 'product_id', 'purchase_id', 'quantity', 'remaining_quantity', 'purchase_price', 'expiry_date', 'created_at')
    .orderBy('created_at', 'asc')
    .orderBy('id', 'asc')
}

export async function createAdjustment(data: AdjustmentDTO) {
  const db = getDb()
  const product = await db('products').where({ id: data.product_id }).whereNull('deleted_at').first()
  if (!product) throw new AppError('المنتج غير موجود', 404)

  const result = await db.transaction(async (trx) => {
    if (data.direction === 'out') {
      // تحقق مخزون كاف
      if (Number(product.quantity) < Number(data.quantity)) throw new AppError(`الكمية غير كافية - المتاح ${product.quantity}`, 400)
      // خصم FIFO
      await consumeFIFO(trx, data.product_id, Number(data.quantity), { allowExpired: true })
      await trx('stock_movements').insert({
        product_id: data.product_id,
        type: data.type as string,
        quantity: data.quantity,
        direction: 'out',
        notes: data.reason || data.notes || null,
        reference_type: 'adjustment',
      })
      await trx('stock_adjustments').insert({
        product_id: data.product_id,
        type: data.type as string,
        quantity: data.quantity,
        direction: 'out',
        reason: data.reason || null,
        notes: data.notes || null,
      })
      await refreshProductStock(trx, data.product_id)
    } else {
      // دخول - إنشاء batch
      await trx('stock_batches').insert({
        product_id: data.product_id,
        purchase_id: null,
        quantity: data.quantity,
        remaining_quantity: data.quantity,
        purchase_price: batchUnitCost(product),
        expiry_date: null,
      })
      await trx('stock_movements').insert({
        product_id: data.product_id,
        type: data.type as string,
        quantity: data.quantity,
        direction: 'in',
        notes: data.reason || data.notes || null,
        reference_type: 'adjustment',
      })
      await trx('stock_adjustments').insert({
        product_id: data.product_id,
        type: data.type as string,
        quantity: data.quantity,
        direction: 'in',
        reason: data.reason || null,
        notes: data.notes || null,
      })
      await refreshProductStock(trx, data.product_id)
    }
    return trx('stock_movements').orderBy('id', 'desc').first()
  })
  clearReportsCache()
  return result
}

/** كاش قصير للتنبيهات — تُطلب من كل نافذة كل دقيقة، فلا داعي لإعادة 4 استعلامات */
let alertsCache: { at: number; data: Awaited<ReturnType<typeof buildAlerts>> } | null = null
const ALERTS_TTL_MS = 30_000

export async function getAlerts() {
  if (alertsCache && Date.now() - alertsCache.at < ALERTS_TTL_MS) return alertsCache.data
  const data = await buildAlerts()
  alertsCache = { at: Date.now(), data }
  return data
}

async function buildAlerts() {
  const db = getDb()
  const settings = await getSettingsMap().catch(() => ({}) as Record<string, unknown>)
  const expiryDays = await getExpiryAlertDays()
  const lowEnabled = settings.alerts_low_stock !== false
  const expiryEnabled = settings.alerts_expiry !== false
  const debtEnabled = settings.alerts_debt !== false
  const debtThreshold = Math.max(0, Number(settings.alerts_debt_threshold) || 0)

  // الاستعلامات مستقلة — تُنفَّذ بالتوازي بدل التتابع
  const [lowStock, expiryAlerts, debtSuppliers, debtCustomers] = await Promise.all([
    // حد أدنى
    lowEnabled
      ? db('products')
          .whereNull('deleted_at')
          .whereRaw('quantity <= min_quantity')
          .where('min_quantity', '>', 0)
          .select('id', 'name', 'quantity', 'min_quantity', 'barcode')
          .orderBy('quantity', 'asc')
      : Promise.resolve([]),
    // صلاحية حسب الإعداد (افتراضي 7 أيام) عبر batches
    expiryEnabled
      ? db('stock_batches')
          .join('products', 'stock_batches.product_id', 'products.id')
          .where('stock_batches.remaining_quantity', '>', 0)
          .whereNotNull('stock_batches.expiry_date')
          .whereRaw('stock_batches.expiry_date BETWEEN CURDATE() AND DATE_ADD(CURDATE(), INTERVAL ? DAY)', [expiryDays])
          .whereNull('products.deleted_at')
          .select('products.id', 'products.name', 'stock_batches.expiry_date', 'stock_batches.remaining_quantity')
          .orderBy('stock_batches.expiry_date', 'asc')
      : Promise.resolve([]),
    // ديون
    debtEnabled
      ? db('suppliers')
          .where('debt', '>', 0)
          .modify((q) => {
            if (debtThreshold > 0) q.where('debt', '>=', debtThreshold)
          })
          .select('id', 'name', 'debt')
      : Promise.resolve([]),
    debtEnabled
      ? db('customers')
          .where('debt', '>', 0)
          .modify((q) => {
            if (debtThreshold > 0) q.where('debt', '>=', debtThreshold)
          })
          .select('id', 'name', 'debt')
      : Promise.resolve([]),
  ])

  return {
    lowStock,
    expiryAlerts,
    debtSuppliers,
    debtCustomers,
    counts: {
      lowStock: lowStock.length,
      expiry: expiryAlerts.length,
      debtSuppliers: debtSuppliers.length,
      debtCustomers: debtCustomers.length,
      total: lowStock.length + expiryAlerts.length,
    },
  }
}

// جرد
/**
 * الكمية الدفترية تُقرأ من قاعدة البيانات على الخادم دائماً — لا نثق بقيمة العميل
 * (وإلا أمكن تسجيل فروق جرد وهمية أو إخفاء عجز حقيقي).
 */
async function systemQuantities(db: ReturnType<typeof getDb>, productIds: number[]) {
  const map = new Map<number, number>()
  if (!productIds.length) return map
  const rows = await db('products')
    .whereIn('id', productIds)
    .whereNull('deleted_at')
    .select('id', 'quantity')
  for (const row of rows) map.set(Number(row.id), Number(row.quantity) || 0)
  for (const pid of productIds) {
    if (!map.has(Number(pid))) throw new AppError(`المنتج ${pid} غير موجود أو محذوف`, 400)
  }
  return map
}

export async function createCount(data: CountCreateDTO) {
  const db = getDb()
  const items = data.items ?? []
  const systemMap = await systemQuantities(db, [...new Set(items.map((it) => Number(it.product_id)))])
  const [id] = await db('inventory_counts').insert({
    count_date: parseStartOfDay(data.count_date) ?? new Date(),
    status: 'draft',
    notes: data.notes || null,
  })
  for (const it of items) {
    const systemQty = systemMap.get(Number(it.product_id)) ?? 0
    await db('inventory_count_items').insert({
      inventory_count_id: id,
      product_id: it.product_id,
      system_quantity: systemQty,
      counted_quantity: it.counted_quantity,
      difference: Number(it.counted_quantity) - systemQty,
      notes: it.notes || null,
    })
  }
  return getCountById(id)
}

export async function listCounts() {
  const db = getDb()
  return db('inventory_counts').orderBy('created_at', 'desc').select('*')
}

export async function getCountById(id: number) {
  const db = getDb()
  const count = await db('inventory_counts').where({ id }).first()
  if (!count) throw new AppError('الجرد غير موجود', 404)
  const items = await db('inventory_count_items').where({ inventory_count_id: id }).leftJoin('products', 'inventory_count_items.product_id', 'products.id').select('inventory_count_items.*', 'products.name as product_name', 'products.barcode')
  return { ...count, items }
}

export async function updateCount(id: number, data: { notes?: string | null; status?: string; items?: Array<{ product_id: number; system_quantity: number; counted_quantity: number; notes?: string | null }> }) {
  const db = getDb()
  const existing = await getCountById(id)
  if (existing.status === 'completed') throw new AppError('لا يمكن تعديل جرد مكتمل', 400)
  // لا يُسمح بتعيين «مكتمل» من مسار التعديل: الإكمال يجب أن يمرّ بـ completeCount
  // حتى تُطبَّق فروق FIFO ولا يُلتف على فحص الدفعات.
  if (data.status === 'completed') throw new AppError('اعتمد الجرد عبر زر «إكمال الجرد» لتطبيق الفروق على المخزون', 400)
  if (data.notes !== undefined) await db('inventory_counts').where({ id }).update({ notes: data.notes })
  if (data.status) await db('inventory_counts').where({ id }).update({ status: data.status })
  if (data.items) {
    const systemMap = await systemQuantities(db, [...new Set(data.items.map((it) => Number(it.product_id)))])
    await db('inventory_count_items').where({ inventory_count_id: id }).delete()
    for (const it of data.items) {
      const systemQty = systemMap.get(Number(it.product_id)) ?? 0
      await db('inventory_count_items').insert({
        inventory_count_id: id,
        product_id: it.product_id,
        system_quantity: systemQty,
        counted_quantity: it.counted_quantity,
        difference: Number(it.counted_quantity) - systemQty,
        notes: it.notes || null,
      })
    }
  }
  return getCountById(id)
}

export async function completeCount(id: number) {
  const db = getDb()
  const count = await db('inventory_counts').where({ id }).first()
  if (!count) throw new AppError('الجرد غير موجود', 404)
  if (count.status === 'completed') throw new AppError('الجرد مكتمل مسبقاً', 400)
  const items = await db('inventory_count_items').where({ inventory_count_id: id }).select('*')

  await db.transaction(async (trx) => {
    for (const it of items) {
      const product = await trx('products').where({ id: it.product_id }).forUpdate().first()
      if (!product) throw new AppError(`تعذر إتمام الجرد: المنتج ${it.product_id} غير موجود`, 400)
      // نعيد حساب الفرق عند الإكمال من الكمية الحالية (قد تتغير بين إنشاء الجرد وإكماله)،
      // حتى تنتهي الكمية الفعلية عند الرقم المجرود بدقة دون خصم مزدوج.
      const systemQty = Math.round(Number(product.quantity) * 1000) / 1000
      const countedQty = Math.round(Number(it.counted_quantity) * 1000) / 1000
      const diff = Math.round((countedQty - systemQty) * 1000) / 1000
      if (diff !== Number(it.difference) || systemQty !== Number(it.system_quantity)) {
        await trx('inventory_count_items').where({ id: it.id }).update({
          system_quantity: systemQty,
          difference: diff,
        })
      }
      if (diff === 0) continue

      if (diff < 0) {
        // نقص - نخصم من دفعات FIFO. أي فشل يُجهض الجرد كاملاً (rollback)
        // بدل ترك كمية المنتج ودفعاته منفصلة عن بعضها.
        const qty = Math.abs(diff)
        try {
          await consumeFIFO(trx, it.product_id, qty, { allowExpired: true })
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err)
          throw new AppError(
            `تعذر إتمام الجرد: دفعات المخزون لا تغطي نقص المنتج "${product.name}" (${qty}) — ${msg}`,
            400,
            { code: 'INVENTORY_BATCH_MISMATCH' }
          )
        }
        await trx('stock_movements').insert({
          product_id: it.product_id,
          type: 'inventory',
          quantity: qty,
          direction: 'out',
          reference_id: id,
          reference_type: 'inventory_count',
          notes: `تسوية جرد #${id} - نقص ${qty}`,
        })
      } else {
        // زيادة
        await trx('stock_batches').insert({
          product_id: it.product_id,
          purchase_id: null,
          quantity: diff,
          remaining_quantity: diff,
          purchase_price: batchUnitCost(product),
          expiry_date: null,
        })
        await trx('stock_movements').insert({
          product_id: it.product_id,
          type: 'inventory',
          quantity: diff,
          direction: 'in',
          reference_id: id,
          reference_type: 'inventory_count',
          notes: `تسوية جرد #${id} - زيادة ${diff}`,
        })
      }
      await refreshProductStock(trx, it.product_id)
    }
    await trx('inventory_counts').where({ id }).update({ status: 'completed' })
  })

  clearReportsCache()
  return getCountById(id)
}
