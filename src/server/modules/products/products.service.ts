import { getDb } from '../../db/connection'
import { AppError } from '../../middleware/errorHandler'
import type { Knex } from 'knex'
import type { CreateProductDTO, UpdateProductDTO, ListProductsQuery } from './products.validation'
import { sanitizeExtraBarcodes } from './products.validation'
import { parsePagination, buildPaginationResult } from '../../utils/pagination'
import { isWeightUnit, roundCost, roundQty } from '../../../common/utils/units'
import { getSettingsMap } from '../settings/settings.service'
import { clearReportsCache } from '../reports/reports.cache'
import { normalizeProductLabelConfig, type ProductLabelConfig } from '../../../common/utils/labelConfig'

/**
 * Products service - CRUD + بحث + Soft Delete + تنبيهات
 * @see docs/database-design.md:2.4
 *
 * منع تكرار الباركود على 3 مستويات:
 * 1) فحص مسبق برسالة عربية تتضمن اسم المنتج المالك
 * 2) قيد UNIQUE في قاعدة البيانات (migration 001 + 016) يمنع التسابق بين الأجهزة
 * 3) التقاط ER_DUP_ENTRY وإعادة التسمية بالمالك الحالي
 *
 * لكل منتج باركود أساسي واحد (products.barcode) + حتى MAX_EXTRA_BARCODES
 * باركودات إضافية (product_barcodes). كلها تُعرّف نفس المنتج عند البيع/الشراء.
 */

function isDupEntryError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err)
  return msg.includes('ER_DUP_ENTRY') || msg.includes('Duplicate entry')
}

/** جدول الباركودات الإضافية قد لا يكون جاهزاً بعد في أول تشغيل قبل انتهاء حراس المخطط */
function isMissingTableError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err)
  return msg.includes('ER_NO_SUCH_TABLE') || msg.includes("doesn't exist") || msg.includes('does not exist')
}

/** رمي خطأ عربي واضح يتضمن اسم المنتج المالك للباركود */
function dupBarcodeError(holderName: unknown): AppError {
  const name = typeof holderName === 'string' && holderName ? `«${holderName}»` : 'آخر'
  return new AppError(`هذا الباركود مستخدم بالفعل لمنتج آخر: ${name}`, 409, { code: 'DUPLICATE_BARCODE' })
}

/** خطأ إعادة استخدام باركود منتج مؤرشف (محذوف) — القيد UNIQUE يحجزه */
function archivedBarcodeError(): AppError {
  return new AppError('هذا الباركود محجوز لمنتج محذوف (أرشيف) — استعده من المحذوفات أو استخدم باركود آخر', 409, { code: 'DUPLICATE_BARCODE' })
}

/** مالك الباركود الأساسي النشط (غير محذوف) */
async function findPrimaryHolder(db: Knex, barcode: string, excludeId?: number) {
  let q = db('products').where({ barcode }).whereNull('deleted_at')
  if (excludeId !== undefined) q = q.whereNot({ id: excludeId })
  return q.first()
}

/** مالك الباركود الإضافي النشط (غير محذوف) */
async function findExtraHolder(db: Knex, barcode: string, excludeProductId?: number) {
  try {
    let q = db('product_barcodes').where({ barcode })
    if (excludeProductId !== undefined) q = q.whereNot({ product_id: excludeProductId })
    const row = await q.first() as { product_id?: number } | undefined
    const productId = Number(row?.product_id)
    if (!Number.isFinite(productId) || productId <= 0) return undefined
    return db('products').where({ id: productId }).whereNull('deleted_at').first()
  } catch (err) {
    if (isMissingTableError(err)) return undefined
    throw err
  }
}

/** يبحث عن مالك الباركود في الأساسي ثم الإضافي */
async function findBarcodeHolder(db: Knex, barcode: string, excludeId?: number) {
  const primary = await findPrimaryHolder(db, barcode, excludeId)
  if (primary) return primary
  return findExtraHolder(db, barcode, excludeId)
}

/**
 * يرفض الباركود إن كان مستخدماً (رسالة باسم المالك) أو محجوزاً لمنتج مؤرشف.
 * الفحص يشمل الجدولين: products.barcode و product_barcodes، لأن قيد UNIQUE
 * في كل جدول لا يمنع التعارض بين الجدولين.
 */
async function assertBarcodeAvailable(db: Knex, barcode: string, excludeId?: number): Promise<void> {
  const holder = await findBarcodeHolder(db, barcode, excludeId)
  if (holder) throw dupBarcodeError((holder as { name?: unknown }).name)

  let primaryQ = db('products').where({ barcode })
  if (excludeId !== undefined) primaryQ = primaryQ.whereNot({ id: excludeId })
  const archivedPrimary = await primaryQ.first()
  if (archivedPrimary) throw archivedBarcodeError()

  let extraQ = db('product_barcodes').where({ barcode })
  if (excludeId !== undefined) extraQ = extraQ.whereNot({ product_id: excludeId })
  try {
    const archivedExtra = await extraQ.first()
    if (archivedExtra) throw archivedBarcodeError()
  } catch (err) {
    if (!isMissingTableError(err)) throw err
  }
}

/**
 * يحدد سبب رفض الباركود بعد فشل الإدخال بقيد UNIQUE:
 * مالك نشط → رسالة التكرار بالاسم، وإلا فهو محجوز لمنتج مؤرشف.
 */
async function resolveBarcodeConflict(db: Knex, barcode: string): Promise<AppError> {
  const active = await findPrimaryHolder(db, barcode)
  if (active) return dupBarcodeError((active as { name?: unknown }).name)
  const archivedPrimary = await db('products').where({ barcode }).first()
  if (archivedPrimary) return archivedBarcodeError()
  const activeExtra = await findExtraHolder(db, barcode)
  if (activeExtra) return dupBarcodeError((activeExtra as { name?: unknown }).name)
  const archivedExtra = await db('product_barcodes').where({ barcode }).first()
  if (archivedExtra) return archivedBarcodeError()
  return dupBarcodeError(undefined)
}

/** خريطة الباركودات الإضافية لمجموعة منتجات: productId → barcodes[] */
async function getExtraBarcodesMap(db: Knex, ids: number[]): Promise<Map<number, string[]>> {
  const map = new Map<number, string[]>()
  const clean = Array.from(new Set(ids.map(Number).filter((n) => Number.isFinite(n) && n > 0)))
  if (!clean.length) return map
  try {
    const rows = await db('product_barcodes')
      .whereIn('product_id', clean)
      .select('product_id', 'barcode')
      .orderBy('id', 'asc') as Array<{ product_id: number; barcode: string }>
    for (const row of rows) {
      const pid = Number(row.product_id)
      const list = map.get(pid) || []
      list.push(String(row.barcode))
      map.set(pid, list)
    }
  } catch (err) {
    // جدول لم يُنشأ بعد — نُرجع قائمة فارغة بدل إسقاط قائمة المنتجات
    if (!isMissingTableError(err)) throw err
  }
  return map
}

/** يبني كائن INSERT لباركود إضافي واحد — يُستخدم داخل transaction */
function extraBarcodeRow(productId: number, barcode: string) {
  return { product_id: productId, barcode }
}


function resolveProductType(unit: string): 'simple' | 'weighted' {
  return isWeightUnit(unit) ? 'weighted' : 'simple'
}

/**
 * أعمدة قائمة المنتجات — بدون image_path لأنه قد يكون Base64 كبيراً (مئات KB لكل صف).
 * الصور تُطلب فقط عند الحاجة عبر includeImages أو عبر products:get.
 */
const PRODUCT_LIST_COLUMNS = [
  'products.id',
  'products.name',
  'products.brand',
  'products.model',
  'products.description',
  'products.notes',
  'products.location',
  'products.storage_location',
  'products.barcode',
  'products.internal_code',
  'products.category_id',
  'products.unit',
  'products.pack_size',
  'products.product_type',
  'products.purchase_price',
  'products.sale_price',
  'products.piece_price',
  'products.quantity',
  'products.min_quantity',
  'products.expiry_date',
  'products.batch_number',
  'products.old_price',
  'products.supplier_id',
  'products.deleted_at',
  'products.created_at',
  'products.updated_at',
]

export async function listProducts(query: ListProductsQuery) {
  const db = getDb()
  const pagination = parsePagination(query as unknown as Record<string, unknown>)

  let base = db('products')
    .leftJoin('categories', 'products.category_id', 'categories.id')
    .leftJoin('suppliers', 'products.supplier_id', 'suppliers.id')

  // soft delete filter
  if (!query.includeDeleted) {
    base = base.whereNull('products.deleted_at')
  }

  if (query.search) {
    const escaped = query.search.replace(/[%_\\]/g, '\\$&')
    const s = `%${escaped}%`
    // الباركودات الإضافية تُطابق أيضاً — نجمع معرفات المنتجات مطابقة أولاً
    // (أبسط وأخف من EXISTS داخل استعلام الصفحة، ويحافظ على سلوك الفهرسة).
    let extraMatches: Array<{ product_id: number }> = []
    try {
      extraMatches = await db('product_barcodes')
        .where('barcode', 'like', s)
        .select('product_id') as Array<{ product_id: number }>
    } catch (err) {
      if (!isMissingTableError(err)) throw err
    }
    const extraIds = Array.from(new Set(extraMatches.map((r) => Number(r.product_id)).filter((n) => Number.isFinite(n) && n > 0)))
    base = base.where(function () {
      this.where('products.name', 'like', s)
        .orWhere('products.barcode', 'like', s)
        .orWhere('products.internal_code', 'like', s)
      if (extraIds.length) this.orWhereIn('products.id', extraIds)
    })
  }
  if (query.barcode) {
    let extraMatch: { product_id?: number } | undefined
    try {
      extraMatch = await db('product_barcodes').where({ barcode: query.barcode }).first() as { product_id?: number } | undefined
    } catch (err) {
      if (!isMissingTableError(err)) throw err
    }
    const code = query.barcode
    base = base.where(function () {
      this.where('products.barcode', code)
      if (extraMatch?.product_id) this.orWhere('products.id', Number(extraMatch.product_id))
    })
  }
  if (query.category_id) {
    base = base.where('products.category_id', query.category_id)
  }
  if (query.lowStock) {
    base = base.whereRaw('products.quantity <= products.min_quantity').where('products.min_quantity', '>', 0)
  }
  if (query.expiringInDays) {
    // تنبيه صلاحية عبر batches أو products.expiry_date
    base = base.whereNotNull('products.expiry_date').whereRaw('products.expiry_date BETWEEN CURDATE() AND DATE_ADD(CURDATE(), INTERVAL ? DAY)', [query.expiringInDays])
  }

  // count
  const countRow = await base.clone().count('products.id as cnt').first() as { cnt: number } | undefined
  const total = Number(countRow?.cnt || 0)

  const sortCol = query.sortBy === 'name' ? 'products.name' : query.sortBy === 'sale_price' ? 'products.sale_price' : query.sortBy === 'quantity' ? 'products.quantity' : 'products.created_at'
  const columns = query.includeImages
    ? [...PRODUCT_LIST_COLUMNS, 'products.image_path']
    : PRODUCT_LIST_COLUMNS
  const rows = await base
    .clone()
    .select(
      ...columns,
      'categories.name as category_name',
      'suppliers.name as supplier_name'
    )
    .orderBy(sortCol as string, query.sortDir)
    // ترتيب ثانوي ثابت يمنع تكرار/فقدان صفوف عند ترقيم الصفحات إذا تساوت قيم العمود الأساسي
    .orderBy('products.id', 'asc')
    .limit(pagination.limit)
    .offset(pagination.offset)

  // الباركودات الإضافية: استعلام واحد لصفحة العرض فقط
  const extraMap = await getExtraBarcodesMap(db, (rows as Array<{ id: number }>).map((r) => Number(r.id)))
  for (const row of rows as Array<Record<string, unknown>>) {
    row.extra_barcodes = extraMap.get(Number(row.id)) || []
  }

  return buildPaginationResult(rows, total, pagination)
}

/**
 * فهرس خفيف لكل المنتجات النشطة — لشاشة المبيعات (بحث فوري بدون طلبات).
 * لا يُرجع image_path (قد يكون Base64 كبيراً) ولا joins، فلا يستهلك ذاكرة/شبكة.
 */
export async function listProductIndex() {
  const db = getDb()
  const rows = await db('products')
    .whereNull('deleted_at')
    .select(
      'id',
      'name',
      'barcode',
      'internal_code',
      'category_id',
      'unit',
      'product_type',
      'purchase_price',
      'sale_price',
      'pack_size',
      'piece_price',
      'quantity',
      'min_quantity',
      'expiry_date'
    )
    .orderBy('name', 'asc') as Array<Record<string, unknown>>

  // البحث الفوري في نقطة البيع يجب أن يتعرف على كل باركودات المنتج أيضاً
  const extraMap = await getExtraBarcodesMap(db, rows.map((r) => Number(r.id)))
  for (const row of rows) {
    row.extra_barcodes = extraMap.get(Number(row.id)) || []
  }
  return rows
}

export async function getProductById(id: number, includeDeleted = false): Promise<Record<string, unknown>> {
  const db = getDb()
  let qb = db('products')
    .leftJoin('categories', 'products.category_id', 'categories.id')
    .leftJoin('suppliers', 'products.supplier_id', 'suppliers.id')
    .where('products.id', id)
  if (!includeDeleted) qb = qb.whereNull('products.deleted_at')
  const row = await qb.select('products.*', 'categories.name as category_name', 'suppliers.name as supplier_name').first()
  if (!row) throw new AppError('المنتج غير موجود', 404, { code: 'PRODUCT_NOT_FOUND' })
  const extraMap = await getExtraBarcodesMap(db, [Number(id)])
  return { ...(row as Record<string, unknown>), extra_barcodes: extraMap.get(Number(id)) || [] }
}

/** أقصى حجم لإعدادات ملصق المنتج بعد التطبيع — حماية من صفوف ضخمة */
const MAX_PRODUCT_LABEL_CONFIG_CHARS = 20_000

/**
 * يحوّل قيمة القاعدة (نص JSON أو NULL) إلى إعدادات مطبّعة.
 * يقبل القالب الخام القديم كتوافق خلفي، ويُرجع null عند الوراثة أو التلف.
 */
function decodeProductLabelConfig(raw: unknown): ProductLabelConfig | null {
  if (raw === null || raw === undefined || raw === '') return null
  try {
    // نص تالف (ليس JSON) = لا نُظهر تصميماً افتراضياً مكان القالب العام
    if (typeof raw === 'string') JSON.parse(raw)
    return normalizeProductLabelConfig(raw)
  } catch {
    // إعداد تالف في القاعدة لا يجب أن يمنع الطباعة — نرجع للقالب العام
    return null
  }
}

/** إعدادات ملصق منتج واحد — null يعني أنه يستخدم إعدادات الملصق العامة */
export async function getProductLabelConfig(id: number): Promise<ProductLabelConfig | null> {
  const db = getDb()
  const row = await db('products').where({ id }).first('id', 'label_template') as
    | { id?: number; label_template?: unknown }
    | undefined
  if (!row) throw new AppError('المنتج غير موجود', 404, { code: 'PRODUCT_NOT_FOUND' })
  return decodeProductLabelConfig(row.label_template)
}

/**
 * إعدادات ملصقات مجموعة منتجات (id → إعدادات) — تُطلب فقط عند الطباعة الجماعية،
 * والمنتجات بلا تخصيص لا تظهر في النتيجة فترث الإعدادات العامة.
 */
export async function getProductLabelConfigs(ids: number[]): Promise<Record<number, ProductLabelConfig>> {
  const clean = Array.from(new Set(ids.map(Number).filter((n) => Number.isFinite(n) && n > 0))).slice(0, 500)
  if (!clean.length) return {}
  const db = getDb()
  const rows = await db('products')
    .whereIn('id', clean)
    .whereNotNull('label_template')
    .select('id', 'label_template') as Array<{ id: number; label_template?: unknown }>
  const map: Record<number, ProductLabelConfig> = {}
  for (const row of rows) {
    const config = decodeProductLabelConfig(row.label_template)
    if (config) map[Number(row.id)] = config
  }
  return map
}

/** حفظ إعدادات ملصق خاصة بالمنتج — null/فراغ يعيده للوراثة من الإعدادات العامة */
export async function setProductLabelConfig(id: number, raw: unknown): Promise<ProductLabelConfig | null> {
  const db = getDb()
  const exists = await db('products').where({ id }).first('id') as { id?: number } | undefined
  if (!exists) throw new AppError('المنتج غير موجود', 404, { code: 'PRODUCT_NOT_FOUND' })

  if (raw === null || raw === undefined || raw === '') {
    await db('products').where({ id }).update({ label_template: null, updated_at: db.fn.now() })
    return null
  }

  const normalized = normalizeProductLabelConfig(raw)
  if (!normalized) {
    throw new AppError('إعدادات الملصق غير صالحة', 400, { code: 'LABEL_CONFIG_INVALID' })
  }
  const text = JSON.stringify(normalized)
  if (text.length > MAX_PRODUCT_LABEL_CONFIG_CHARS) {
    throw new AppError('قالب الملصق كبير جداً — بسّط التصميم وحاول مجدداً', 400, { code: 'LABEL_TEMPLATE_TOO_LARGE' })
  }
  await db('products').where({ id }).update({ label_template: text, updated_at: db.fn.now() })
  return normalized
}

/**
 * قالب الملصق خاص بالطباعة فقط — لا نرسله مع بحث الباركود في نقطة البيع
 * حتى لا يتضخم رد المسح لكل منتج.
 */
function withoutLabelTemplate<T extends Record<string, unknown> | undefined>(row: T): T {
  if (row) delete row.label_template
  return row
}

export async function getByBarcode(barcode: string) {
  const db = getDb()
  const primary = await db('products')
    .where({ barcode })
    .whereNull('deleted_at')
    .first()
  if (primary) return withoutLabelTemplate(primary as Record<string, unknown>)

  // الباركود الإضافي: كل باركودات المنتج تُعرّف نفس المنتج عند البيع/الشراء
  let extraRow: { product_id?: number } | undefined
  try {
    extraRow = await db('product_barcodes').where({ barcode }).first() as { product_id?: number } | undefined
  } catch (err) {
    if (!isMissingTableError(err)) throw err
  }
  const productId = Number(extraRow?.product_id)
  if (Number.isFinite(productId) && productId > 0) {
    const product = await db('products')
      .where({ id: productId })
      .whereNull('deleted_at')
      .first()
    if (product) return withoutLabelTemplate(product as Record<string, unknown>)
  }
  throw new AppError('المنتج غير موجود بهذا الباركود', 404, { code: 'PRODUCT_NOT_FOUND' })
}

/**
 * صور مجموعة منتجات (id → data URL) — تُطلب فقط للصفوف المعروضة.
 * تُبقي قوائم المنتجات خفيفة (بدون Base64) وتُحمّل الصور عند الحاجة.
 */
export async function getProductImages(ids: number[]): Promise<Record<number, string>> {
  const clean = Array.from(new Set(ids.map(Number).filter((n) => Number.isFinite(n) && n > 0))).slice(0, 200)
  if (!clean.length) return {}
  const db = getDb()
  const rows = await db('products').whereIn('id', clean).whereNotNull('image_path').select('id', 'image_path')
  const map: Record<number, string> = {}
  for (const row of rows as Array<{ id: number; image_path: string | null }>) {
    if (row.image_path) map[Number(row.id)] = String(row.image_path)
  }
  return map
}

export async function createProduct(data: CreateProductDTO) {
  const db = getDb()
  const settings = await getSettingsMap().catch(() => ({}) as Record<string, unknown>)

  const productType = resolveProductType(String(data.unit || 'pcs'))
  // منتج «علبة/حبة»: المخزون يُخزَّن دائماً بالحبة (الوحدة الصغرى) كعدد صحيح
  const isPack = data.unit === 'pack'
  const packSize = isPack ? Math.max(1, Math.round(Number(data.pack_size) || 1)) : 1

  // الباركود الأساسي + الإضافية
  let extraBarcodes = sanitizeExtraBarcodes(data.extra_barcodes)
  let barcode = data.barcode || null
  // إذا تُرك الأساسي فارغاً مع وجود إضافية: أول باركود يصبح أساسياً
  if (!barcode && extraBarcodes.length) barcode = extraBarcodes.shift() as string
  // توليد باركود تلقائي عند تركه فارغاً (إن كان مفعّلاً في الإعدادات)
  if (!barcode && settings.inventory_auto_barcode === true) {
    const prefix = String(settings.inventory_barcode_prefix || '200').replace(/\D/g, '').slice(0, 6) || '200'
    for (let attempt = 0; attempt < 5 && !barcode; attempt++) {
      const candidate = `${prefix}${String(Date.now()).slice(-8)}${Math.floor(Math.random() * 90 + 10)}`.slice(0, 13)
      const taken = await findBarcodeHolder(db, candidate)
      if (!taken) barcode = candidate
    }
  }
  extraBarcodes = extraBarcodes.filter((code) => code !== barcode)
  // حد التنبيه الافتراضي يُطبَّق عندما يترك المستخدم الحقل على 0
  const minQuantity = Number(data.min_quantity) > 0
    ? Number(data.min_quantity)
    : Math.max(0, Number(settings.inventory_default_min_qty) || 0)

  // تحقق barcode فريد (غير محذوف فقط) — برسالة تتضمن اسم المالك
  if (barcode) await assertBarcodeAvailable(db, barcode)
  for (const code of extraBarcodes) await assertBarcodeAvailable(db, code)
  if (data.internal_code) {
    const dup2 = await db('products').where({ internal_code: data.internal_code }).whereNull('deleted_at').first()
    if (dup2) throw new AppError('الكود الداخلي مكرر', 409)
  }
  if (data.category_id) {
    const cat = await db('categories').where({ id: data.category_id }).first()
    if (!cat) throw new AppError('القسم غير موجود', 400)
  }
  if (data.supplier_id) {
    const sup = await db('suppliers').where({ id: data.supplier_id }).first()
    if (!sup) throw new AppError('المورد غير موجود', 400)
  }

  const created = await db.transaction(async (trx) => {
    let id = 0
    try {
      const inserted = await trx('products').insert({
        name: data.name,
        brand: data.brand || null,
        model: data.model || null,
        description: data.description || null,
        notes: data.notes || null,
        location: data.location || null,
        storage_location: data.storage_location || null,
        image_path: data.image_path || null,
        barcode,
        internal_code: data.internal_code || null,
        category_id: data.category_id || null,
        unit: data.unit,
        product_type: productType,
        purchase_price: data.purchase_price,
        sale_price: data.sale_price,
        // منتج العلبة: pack_size = عدد الحبات، piece_price = سعر الحبة
        pack_size: isPack ? packSize : 1,
        piece_price: isPack ? (data.piece_price ?? null) : null,
        quantity: 0, // يبدأ 0 - يزيد عبر المشتريات/batches
        min_quantity: minQuantity,
        expiry_date: data.expiry_date || null,
        batch_number: data.batch_number || null,
        old_price: data.old_price ?? null,
        supplier_id: data.supplier_id || null,
      })
      id = inserted[0]
    } catch (err) {
      // تسابق بين جهازين تجاوزا الفحص المسبق: قيد UNIQUE منع التكرار — نعيد التسمية بالمالك الحالي
      if (isDupEntryError(err) && barcode) throw await resolveBarcodeConflict(trx as unknown as Knex, barcode)
      throw err
    }

    // باركودات إضافية — كل صف على حدة لالتقاط المالك بدقة عند التكرار
    for (const code of extraBarcodes) {
      try {
        await trx('product_barcodes').insert(extraBarcodeRow(id, code))
      } catch (err) {
        if (isDupEntryError(err)) throw await resolveBarcodeConflict(trx as unknown as Knex, code)
        throw err
      }
    }

    // إن كان quantity >0 في الطلب ننشئ batch افتتاحي (اختياري)
    // لمنتج العلبة: الكمية المدخلة بالعلبة تُحوَّل إلى حبات (الوحدة الصغرى)
    if (data.quantity && data.quantity > 0) {
      const baseQty = roundQty(isPack ? data.quantity * packSize : data.quantity)
      await trx('stock_batches').insert({
        product_id: id,
        purchase_id: null,
        quantity: baseQty,
        remaining_quantity: baseQty,
        // تكلفة الباتش بالوحدة الصغرى (سعر الحبة) وليس سعر العلبة
        purchase_price: isPack ? roundCost(Number(data.purchase_price) / packSize) : data.purchase_price,
        expiry_date: data.expiry_date || null,
      })
      await trx('stock_movements').insert({
        product_id: id,
        type: 'adjustment',
        quantity: baseQty,
        direction: 'in',
        reference_type: 'product_create',
        notes: 'رصيد افتتاحي',
      })
      await trx('products').where({ id }).update({ quantity: baseQty })
    }

    const row = await trx('products').where({ id }).first()
    return row
  })
  // سعر الحبة/العلبة يظهر في تقارير الأرباح — نُبطل الكاش القصير فوراً
  clearReportsCache()
  return created
}

export async function updateProduct(id: number, data: UpdateProductDTO) {
  const db = getDb()
  const existing = await getProductById(id, true)

  const nextUnit = data.unit ?? String(existing.unit)
  const nextType = resolveProductType(nextUnit)
  const existingBarcode = (existing.barcode as string | null | undefined) || null

  // الباركود الأساسي + الإضافية (مع ترقية أول إضافي إذا تُرك الأساسي فارغاً)
  let nextBarcode = data.barcode !== undefined ? (data.barcode || null) : existingBarcode
  let nextExtras: string[] | undefined
  if (data.extra_barcodes !== undefined) {
    nextExtras = sanitizeExtraBarcodes(data.extra_barcodes)
    if (!nextBarcode && nextExtras.length) nextBarcode = nextExtras.shift() as string
    nextExtras = nextExtras.filter((code) => code !== nextBarcode)
  }

  if (nextBarcode) await assertBarcodeAvailable(db, nextBarcode, id)
  for (const code of nextExtras ?? []) await assertBarcodeAvailable(db, code, id)
  if (data.internal_code) {
    const dup2 = await db('products').where({ internal_code: data.internal_code }).whereNot({ id }).whereNull('deleted_at').first()
    if (dup2) throw new AppError('الكود الداخلي مكرر', 409)
  }

  const payload: Record<string, unknown> = {}
  if (data.name !== undefined) payload.name = data.name
  if (data.brand !== undefined) payload.brand = data.brand || null
  if (data.model !== undefined) payload.model = data.model || null
  if (data.description !== undefined) payload.description = data.description || null
  if (data.notes !== undefined) payload.notes = data.notes || null
  if (data.location !== undefined) payload.location = data.location || null
  if (data.storage_location !== undefined) payload.storage_location = data.storage_location || null
  if (data.image_path !== undefined) payload.image_path = data.image_path || null
  // الأساسي قد يتغيّر أيضاً عند ترقية باركود إضافي (الأساسي فارغ)
  if (data.barcode !== undefined || nextBarcode !== existingBarcode) payload.barcode = nextBarcode
  if (data.internal_code !== undefined) payload.internal_code = data.internal_code || null
  if (data.category_id !== undefined) payload.category_id = data.category_id || null
  if (data.unit !== undefined) payload.unit = data.unit
  payload.product_type = nextType
  // حقول العلبة: تُصفَّر عند اختيار وحدة غير «علبة»
  const nextIsPack = nextUnit === 'pack'
  if (data.pack_size !== undefined || data.unit !== undefined) {
    payload.pack_size = nextIsPack ? Math.max(1, Math.round(Number(data.pack_size ?? existing.pack_size) || 1)) : 1
  }
  if (data.piece_price !== undefined || data.unit !== undefined) {
    payload.piece_price = nextIsPack ? (data.piece_price ?? null) : null
  }
  if (data.purchase_price !== undefined) payload.purchase_price = data.purchase_price
  if (data.sale_price !== undefined) payload.sale_price = data.sale_price
  if (data.min_quantity !== undefined) payload.min_quantity = data.min_quantity
  if (data.expiry_date !== undefined) payload.expiry_date = data.expiry_date || null
  if (data.batch_number !== undefined) payload.batch_number = data.batch_number || null
  if (data.old_price !== undefined) payload.old_price = data.old_price ?? null
  if (data.supplier_id !== undefined) payload.supplier_id = data.supplier_id || null
  // quantity لا يُعدل مباشرة - عبر المخزون

  await db.transaction(async (trx) => {
    try {
      await trx('products').where({ id }).update({ ...payload, updated_at: trx.fn.now() })
    } catch (err) {
      if (isDupEntryError(err) && nextBarcode) throw await resolveBarcodeConflict(trx as unknown as Knex, nextBarcode)
      throw err
    }
    // مزامنة الباركودات الإضافية: حذف القديم وإدراج الحالي (داخل نفس الـ transaction)
    if (nextExtras !== undefined) {
      await trx('product_barcodes').where({ product_id: id }).delete()
      for (const code of nextExtras) {
        try {
          await trx('product_barcodes').insert(extraBarcodeRow(id, code))
        } catch (err) {
          if (isDupEntryError(err)) throw await resolveBarcodeConflict(trx as unknown as Knex, code)
          throw err
        }
      }
    }
  })
  // تعديل سعر البيع/الحبة يجب أن يظهر فوراً في تقرير الأرباح
  clearReportsCache()
  return getProductById(id, true)
}

export async function softDeleteProduct(id: number) {
  const db = getDb()
  const p = await getProductById(id, true)
  if (p.deleted_at) throw new AppError('المنتج محذوف مسبقاً', 400)
  await db('products').where({ id }).update({ deleted_at: db.fn.now() })
}

export async function restoreProduct(id: number) {
  const db = getDb()
  const p = await db('products').where({ id }).first()
  if (!p) throw new AppError('المنتج غير موجود', 404)
  if (!p.deleted_at) throw new AppError('المنتج غير محذوف', 400)
  // تحقق عدم تكرار barcode بعد الاستعادة (الأساسي + الإضافية)
  if (p.barcode) {
    await assertBarcodeAvailable(db, p.barcode, id)
  }
  const restoreExtras = await getExtraBarcodesMap(db, [id])
  for (const code of restoreExtras.get(Number(id)) || []) {
    await assertBarcodeAvailable(db, code, id)
  }
  await db('products').where({ id }).update({ deleted_at: null })
  return getProductById(id, true)
}

export async function hardDeleteProduct(id: number) {
  // حذف نهائي — نمنع إن كان مرتبطاً بمستندات مالية للحفاظ على السجلات
  const db = getDb()
  await getProductById(id, true)
  const [saleCnt, purchaseCnt, returnCnt] = await Promise.all([
    db('sale_items').where({ product_id: id }).count('* as c').first() as Promise<{ c: number } | undefined>,
    db('purchase_items').where({ product_id: id }).count('* as c').first() as Promise<{ c: number } | undefined>,
    db('return_items').where({ product_id: id }).count('* as c').first() as Promise<{ c: number } | undefined>,
  ])
  if (Number(saleCnt?.c || 0) > 0) throw new AppError('لا يمكن الحذف النهائي - المنتج مرتبط بفواتير بيع', 400)
  if (Number(purchaseCnt?.c || 0) > 0) throw new AppError('لا يمكن الحذف النهائي - المنتج مرتبط بفواتير شراء', 400)
  if (Number(returnCnt?.c || 0) > 0) throw new AppError('لا يمكن الحذف النهائي - المنتج مرتبط بمرتجعات', 400)
  await db.transaction(async (trx) => {
    await trx('held_sale_items').where({ product_id: id }).delete()
    await trx('inventory_count_items').where({ product_id: id }).delete()
    await trx('stock_adjustments').where({ product_id: id }).delete()
    await trx('stock_movements').where({ product_id: id }).delete()
    await trx('stock_batches').where({ product_id: id }).delete()
    // FK ON DELETE CASCADE يكفي، لكن نحذفها صراحةً أيضاً لضمان التنظيف
    try {
      await trx('product_barcodes').where({ product_id: id }).delete()
    } catch (err) {
      if (!isMissingTableError(err)) throw err
    }
    await trx('products').where({ id }).delete()
  })
}

// تنبيهات
export async function getLowStock() {
  const db = getDb()
  return db('products').whereNull('deleted_at').whereRaw('quantity <= min_quantity').where('min_quantity', '>', 0).select('*').orderBy('quantity', 'asc')
}

export async function getExpiryAlerts(days = 7) {
  const db = getDb()
  // نبحث في batches لأدق تنبيه
  const rows = await db('stock_batches')
    .join('products', 'stock_batches.product_id', 'products.id')
    .where('stock_batches.remaining_quantity', '>', 0)
    .whereNotNull('stock_batches.expiry_date')
    .whereRaw('stock_batches.expiry_date BETWEEN CURDATE() AND DATE_ADD(CURDATE(), INTERVAL ? DAY)', [days])
    .whereNull('products.deleted_at')
    .select('products.id', 'products.name', 'products.barcode', 'stock_batches.expiry_date', 'stock_batches.remaining_quantity', 'products.quantity')
    .orderBy('stock_batches.expiry_date', 'asc')
  return rows
}
