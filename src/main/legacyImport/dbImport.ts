/**
 * إدخال المنتجات والمخزون إلى قاعدة Vexnar داخل معاملة واحدة:
 *  - إنشاء الفئات الناقصة
 *  - إدخال المنتجات مع منع تكرار الباركود/الكود الداخلي (يُفرغ المكرر ويُسجَّل)
 *  - رصيد افتتاحي: stock_batches + stock_movements + products.quantity
 *  - التحقق من العدد وإجمالي الكمية داخل المعاملة قبل الالتزام (rollback عند الاختلاف)
 *  - نسخة أمان من قاعدة Vexnar قبل الاستيراد عبر mysqldump (تبقى محفوظة)
 */
import { spawn } from 'child_process'
import { createWriteStream, existsSync, statSync, unlinkSync } from 'fs'
import { join } from 'path'
import type { Knex } from 'knex'
import {
  LEGACY_IMPORT_CATEGORY,
  scaleLegacyStoredPrice,
  type NormalizedProduct,
  type StockRefillUpdate,
} from '../../common/utils/legacyProductMap'
import { LEGACY_RULES_VERSION, ensureDir } from './paths'

export const LEGACY_RULES_SETTING_KEY = 'legacy_import_rules_version'

export interface ImportResult {
  imported: number
  skippedBarcodes: number
  skippedInternalCodes: number
  categoriesCreated: number
  stockUnits: number
  verification: {
    products: number
    quantitySum: number
    batchQtySum: number
    ok: boolean
  }
  backupPath?: string | null
  backupError?: string
}

export interface VexnarDbConfig {
  host: string
  port: number
  user: string
  password: string
  database: string
}

function roundQty(n: number): number {
  return Math.round((Number(n) + Number.EPSILON) * 1000) / 1000
}

function firstRow<T>(res: unknown): T | undefined {
  if (!Array.isArray(res) || res.length === 0) return undefined
  const head: unknown = res[0]
  return (Array.isArray(head) ? head[0] : head) as T | undefined
}

function chunk<T>(list: T[], size: number): T[][] {
  const out: T[][] = []
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size))
  return out
}

/** نسخة أمان من قاعدة Vexnar قبل الاستيراد (تبقى في مجلد backups) */
export async function backupVexnarDatabase(
  cfg: VexnarDbConfig,
  backupDir: string,
  mysqlBin: string
): Promise<string> {
  ensureDir(backupDir)
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const target = join(backupDir, `vexnar-before-legacy-${stamp}.sql`)
  const exe = join(mysqlBin, 'mysqldump.exe')
  if (!existsSync(exe)) throw new Error(`mysqldump.exe غير موجود: ${exe}`)

  const baseArgs = [
    '-h',
    cfg.host,
    '-P',
    String(cfg.port),
    '-u',
    cfg.user,
    '--single-transaction',
    '--default-character-set=utf8mb4',
    '--databases',
    cfg.database,
  ]
  const runDump = (extra: string[]): Promise<{ code: number | null; stderr: string }> =>
    new Promise((resolve) => {
      const child = spawn(exe, [...baseArgs, ...extra], {
        env: { ...process.env, MYSQL_PWD: cfg.password },
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      })
      let stderr = ''
      const out = createWriteStream(target)
      child.stdout?.pipe(out)
      child.stderr?.on('data', (c: Buffer) => {
        if (stderr.length < 20000) stderr += c.toString('utf8')
      })
      child.on('error', (err) => {
        try {
          out.destroy()
        } catch {
          /* ignore */
        }
        resolve({ code: null, stderr: err.message })
      })
      child.on('close', (code) => {
        out.end(() => resolve({ code, stderr }))
      })
    })

  let res = await runDump(['--no-tablespaces', '--set-gtid-purged=OFF'])
  if (res.code !== 0) {
    try {
      if (existsSync(target)) unlinkSync(target)
    } catch {
      /* ignore */
    }
    res = await runDump([])
  }
  if (res.code !== 0 || !existsSync(target) || statSync(target).size === 0) {
    try {
      if (existsSync(target)) unlinkSync(target)
    } catch {
      /* ignore */
    }
    throw new Error(`تعذر أخذ نسخة أمان من قاعدة Vexnar: ${res.stderr.trim().slice(-300)}`)
  }
  return target
}

export interface StockRefillApplyResult {
  updated: number
  skippedChanged: number
  stockUnitsAdded: number
  verification: {
    products: number
    quantitySum: number
    batchQtySum: number
    ok: boolean
  }
}

/**
 * استكمال كميات المخزون للمنتجات التي كميتها صفر فقط:
 * يضيف دفعة وحركة مخزون لكل منتج ويضبط products.quantity، ثم يتحقق قبل الالتزام.
 * أي منتج تغيّرت كميته منذ التخطيط (صار له مخزون) يُتجاهل ولا يُمسّ.
 */
export async function refillStockInVexnar(db: Knex, updates: StockRefillUpdate[]): Promise<StockRefillApplyResult> {
  if (!updates.length) {
    return {
      updated: 0,
      skippedChanged: 0,
      stockUnitsAdded: 0,
      verification: { products: 0, quantitySum: 0, batchQtySum: 0, ok: true },
    }
  }
  return db.transaction(async (trx) => {
    const ids = updates.map((u) => u.productId)
    const existing = (await trx('products').whereIn('id', ids).select('id', 'name', 'quantity', 'purchase_price')) as Array<{
      id: number
      name: string
      quantity: number | string
      purchase_price: number | string
    }>
    const byId = new Map<number, (typeof existing)[number]>()
    for (const row of existing) byId.set(Number(row.id), row)

    const appliedIds: number[] = []
    const batchRows: Array<Record<string, unknown>> = []
    const movementRows: Array<Record<string, unknown>> = []
    let skippedChanged = 0
    let stockUnitsAdded = 0

    for (const u of updates) {
      const product = byId.get(Number(u.productId))
      if (!product) {
        skippedChanged++
        continue
      }
      // لا نمسّ منتجًا صار له مخزون بعد التخطيط
      if (Math.abs(Number(product.quantity) || 0) > 0.0005) {
        skippedChanged++
        continue
      }
      const qty = roundQty(u.quantity)
      if (!(qty > 0)) continue
      await trx('products').where({ id: u.productId }).update({ quantity: qty })
      appliedIds.push(Number(u.productId))
      stockUnitsAdded = roundQty(stockUnitsAdded + qty)
      batchRows.push({
        product_id: u.productId,
        purchase_id: null,
        quantity: qty,
        remaining_quantity: qty,
        purchase_price: Number(product.purchase_price) || 0,
        expiry_date: null,
      })
      movementRows.push({
        product_id: u.productId,
        type: 'adjustment',
        quantity: qty,
        direction: 'in',
        reference_type: 'legacy_stock_refill',
        notes: 'استكمال كمية المخزون من البرنامج القديم',
      })
    }

    for (const part of chunk(batchRows, 200)) await trx('stock_batches').insert(part)
    for (const part of chunk(movementRows, 200)) await trx('stock_movements').insert(part)

    let count = 0
    let qtySum = 0
    let batchQtySum = 0
    if (appliedIds.length > 0) {
      const agg = firstRow<{ c: number | string; q: number | string }>(
        await trx.raw('SELECT COUNT(*) AS c, COALESCE(SUM(quantity),0) AS q FROM products WHERE id IN (?)', [appliedIds])
      )
      const batchAgg = firstRow<{ q: number | string }>(
        await trx.raw('SELECT COALESCE(SUM(remaining_quantity),0) AS q FROM stock_batches WHERE product_id IN (?)', [appliedIds])
      )
      count = Number(agg?.c ?? 0)
      qtySum = roundQty(Number(agg?.q ?? 0))
      batchQtySum = roundQty(Number(batchAgg?.q ?? 0))
    }
    const ok =
      appliedIds.length === 0 ||
      (count === appliedIds.length &&
        Math.abs(qtySum - stockUnitsAdded) <= 0.002 &&
        Math.abs(batchQtySum - stockUnitsAdded) <= 0.002)
    if (!ok) {
      throw new Error(
        `فشل التحقق من استكمال المخزون: المنتجات ${count}/${appliedIds.length}، الكمية ${qtySum} والمتوقع ${stockUnitsAdded}، الدفعات ${batchQtySum}`
      )
    }
    return {
      updated: appliedIds.length,
      skippedChanged,
      stockUnitsAdded,
      verification: { products: count, quantitySum: qtySum, batchQtySum, ok },
    }
  })
}

/**
 * إدخال المنتجات في قاعدة Vexnar. `db` هو Knex (getDb) — يُمرَّر للاختبارات.
 */
export async function importProductsIntoVexnar(
  db: Knex,
  products: NormalizedProduct[]
): Promise<ImportResult> {
  if (!products.length) {
    return {
      imported: 0,
      skippedBarcodes: 0,
      skippedInternalCodes: 0,
      categoriesCreated: 0,
      stockUnits: 0,
      verification: { products: 0, quantitySum: 0, batchQtySum: 0, ok: true },
    }
  }

  return db.transaction(async (trx) => {
    // 1) الفئات
    const existingCats = (await trx('categories').select('id', 'name')) as Array<{ id: number; name: string }>
    const catMap = new Map<string, number>()
    for (const row of existingCats) catMap.set(String(row.name).trim().toLowerCase(), Number(row.id))
    let categoriesCreated = 0
    for (const p of products) {
      if (!p.categoryName) continue
      const name = p.categoryName.slice(0, 100).trim()
      const key = name.toLowerCase()
      if (!key || catMap.has(key)) continue
      const [id] = await trx('categories').insert({ name, description: null })
      catMap.set(key, Number(id))
      categoriesCreated++
    }

    // 2) الباركودات والأكواد الداخلية الموجودة (حتى المحذوفة ناعمًا — القيد UNIQUE يشملها)
    const existingBarcodeRows = (await trx('products').whereNotNull('barcode').select('barcode')) as Array<{ barcode: string }>
    const existingInternalRows = (await trx('products').whereNotNull('internal_code').select('internal_code')) as Array<{ internal_code: string }>
    const usedBarcodes = new Set(existingBarcodeRows.map((r) => String(r.barcode)))
    const usedInternal = new Set(existingInternalRows.map((r) => String(r.internal_code)))

    let skippedBarcodes = 0
    let skippedInternalCodes = 0
    let stockUnits = 0

    const ids: number[] = []
    const batchRows: Array<Record<string, unknown>> = []
    const movementRows: Array<Record<string, unknown>> = []

    for (const p of products) {
      let barcode: string | null = p.barcode || null
      if (barcode) {
        if (usedBarcodes.has(barcode)) {
          barcode = null
          skippedBarcodes++
        } else {
          usedBarcodes.add(barcode)
        }
      }
      let internalCode: string | null = p.internalCode || null
      if (internalCode) {
        if (usedInternal.has(internalCode)) {
          internalCode = null
          skippedInternalCodes++
        } else {
          usedInternal.add(internalCode)
        }
      }
      const categoryId = p.categoryName ? catMap.get(p.categoryName.slice(0, 100).trim().toLowerCase()) ?? null : null
      const quantity = roundQty(p.quantity)
      const row = {
        name: p.name.slice(0, 200),
        barcode,
        internal_code: internalCode,
        category_id: categoryId,
        unit: p.unit,
        product_type: p.productType,
        purchase_price: p.purchasePrice,
        sale_price: p.salePrice,
        quantity,
        min_quantity: p.minQuantity,
        expiry_date: p.expiryDate,
        old_price: p.oldPrice,
        pack_size: 1,
        supplier_id: null,
      }
      const [insertId] = await trx('products').insert(row)
      const id = Number(insertId)
      ids.push(id)

      if (quantity > 0) {
        stockUnits = roundQty(stockUnits + quantity)
        batchRows.push({
          product_id: id,
          purchase_id: null,
          quantity,
          remaining_quantity: quantity,
          purchase_price: p.purchasePrice,
          expiry_date: p.expiryDate,
        })
        movementRows.push({
          product_id: id,
          type: 'adjustment',
          quantity,
          direction: 'in',
          reference_type: 'legacy_import',
          notes: 'رصيد افتتاحي مستورد من برنامج قديم',
        })
      }
    }

    for (const part of chunk(batchRows, 200)) {
      await trx('stock_batches').insert(part)
    }
    for (const part of chunk(movementRows, 200)) {
      await trx('stock_movements').insert(part)
    }

    // 3) التحقق داخل المعاملة قبل الالتزام
    const agg = firstRow<{ c: number | string; q: number | string }>(
      await trx.raw('SELECT COUNT(*) AS c, COALESCE(SUM(quantity),0) AS q FROM products WHERE id IN (?)', [ids])
    )
    const batchAgg = firstRow<{ q: number | string }>(
      await trx.raw('SELECT COALESCE(SUM(remaining_quantity),0) AS q FROM stock_batches WHERE product_id IN (?)', [ids])
    )
    const count = Number(agg?.c ?? 0)
    const qtySum = roundQty(Number(agg?.q ?? 0))
    const batchQtySum = roundQty(Number(batchAgg?.q ?? 0))
    const ok =
      count === ids.length &&
      Math.abs(qtySum - stockUnits) <= 0.002 &&
      Math.abs(batchQtySum - stockUnits) <= 0.002
    if (!ok) {
      throw new Error(
        `فشل التحقق قبل الحفظ: المنتجات ${count}/${ids.length}، الكمية ${qtySum} والمتوقع ${stockUnits}، الدفعات ${batchQtySum}`
      )
    }

    return {
      imported: ids.length,
      skippedBarcodes,
      skippedInternalCodes,
      categoriesCreated,
      stockUnits,
      verification: {
        products: count,
        quantitySum: qtySum,
        batchQtySum,
        ok,
      },
    }
  })
}

// ── ترقية المنتجات المستوردة في النسخ السابقة (1.0.x) ──────────────────

const UPGRADE_WINDOW_TOLERANCE_MS = 5 * 60 * 1000

export interface LegacyUpgradeWindow {
  fromMs?: number
  toMs: number
}

export interface LegacyUpgradeResult {
  productsUpdated: number
  batchesUpdated: number
  categoryId: number | null
  categoryCreated: boolean
  alreadyApplied: boolean
  verification: {
    products: number
    quantityBefore: number
    quantityAfter: number
    ok: boolean
  }
}

/**
 * تعديل المنتجات التي استوردتها النسخة القديمة (قبل 1.0.3) لمرة واحدة:
 *  - نقلها إلى عائلة Parfum Extrait (تُنشأ إن لم توجد).
 *  - قسمة سعر الشراء وسعر البيع على 10 (لأن أسعارها الأصلية تنتهي بصفر).
 *  - تعديل سعر الشراء للدفعات الافتتاحية المستوردة فقط (غير المرتبطة بفاتورة شراء).
 * تُحدَّد المنتجات بوقت إنشائها داخل نافذة الاستيراد (من تقرير الاستيراد) أو قبل لحظة انتهائه.
 */
export async function upgradeLegacyImportedProducts(
  db: Knex,
  window: LegacyUpgradeWindow,
  categoryName: string = LEGACY_IMPORT_CATEGORY
): Promise<LegacyUpgradeResult> {
  if (!Number.isFinite(window.toMs)) throw new Error('نافذة الاستيراد غير صالحة')
  const toSec = Math.floor((window.toMs + UPGRADE_WINDOW_TOLERANCE_MS) / 1000)
  let effectiveFromSec =
    window.fromMs !== undefined && Number.isFinite(window.fromMs)
      ? Math.floor((window.fromMs - UPGRADE_WINDOW_TOLERANCE_MS) / 1000)
      : null

  return db.transaction(async (trx) => {
    // حماية من التكرار: إن كانت القواعد طُبّقت سابقًا (وحُفظت داخل القاعدة) لا نقسم الأسعار مرة ثانية
    const appliedRow = (await trx('settings').where({ key: LEGACY_RULES_SETTING_KEY }).first()) as
      | { value?: string | number | null }
      | undefined
    if (Number(appliedRow?.value) >= LEGACY_RULES_VERSION) {
      return {
        productsUpdated: 0,
        batchesUpdated: 0,
        categoryId: null,
        categoryCreated: false,
        alreadyApplied: true,
        verification: { products: 0, quantityBefore: 0, quantityAfter: 0, ok: true },
      }
    }

    type Row = { id: number; purchase_price: number | string; sale_price: number | string; quantity: number | string }
    const loadRows = async (fromSec: number | null): Promise<Row[]> => {
      let q = trx('products').whereNull('deleted_at').whereRaw('UNIX_TIMESTAMP(created_at) <= ?', [toSec])
      if (fromSec !== null) q = q.whereRaw('UNIX_TIMESTAMP(created_at) >= ?', [fromSec])
      return (await q.select('id', 'purchase_price', 'sale_price', 'quantity')) as Row[]
    }

    let rows = await loadRows(effectiveFromSec)
    // احتياط إذا تعذّر تحديد الحد الأدنى (اختلاف وقت/تقرير مفقود): نكتفي بالمنتجات المنشأة قبل انتهاء الاستيراد
    if (rows.length === 0 && effectiveFromSec !== null) {
      effectiveFromSec = null
      rows = await loadRows(null)
    }
    if (rows.length === 0) {
      const hasSetting = await trx('settings').where({ key: LEGACY_RULES_SETTING_KEY }).first()
      if (hasSetting) await trx('settings').where({ key: LEGACY_RULES_SETTING_KEY }).update({ value: String(LEGACY_RULES_VERSION) })
      else await trx('settings').insert({ key: LEGACY_RULES_SETTING_KEY, value: String(LEGACY_RULES_VERSION) })
      return {
        productsUpdated: 0,
        batchesUpdated: 0,
        categoryId: null,
        categoryCreated: false,
        alreadyApplied: false,
        verification: { products: 0, quantityBefore: 0, quantityAfter: 0, ok: true },
      }
    }

    // 1) العائلة/القسم
    const cats = (await trx('categories').select('id', 'name')) as Array<{ id: number; name: string }>
    const wanted = categoryName.replace(/\s+/g, ' ').trim().slice(0, 100)
    let category = cats.find((c) => String(c.name).trim().toLowerCase() === wanted.toLowerCase())
    let categoryCreated = false
    if (!category) {
      const [newId] = await trx('categories').insert({ name: wanted, description: null })
      category = { id: Number(newId), name: wanted }
      categoryCreated = true
    }

    // 2) المنتجات: تجميع المتشابهين لتقليل الاستعلامات
    const expected = new Map<number, { categoryId: number; purchasePrice: number; salePrice: number }>()
    const productGroups = new Map<string, { categoryId: number; purchasePrice: number; salePrice: number; ids: number[] }>()
    let quantityBefore = 0
    for (const row of rows) {
      const id = Number(row.id)
      quantityBefore = roundQty(quantityBefore + (Number(row.quantity) || 0))
      const purchasePrice = scaleLegacyStoredPrice(Number(row.purchase_price) || 0, 4)
      const scaledSale = scaleLegacyStoredPrice(Number(row.sale_price) || 0, 2)
      const salePrice = scaledSale > 0 ? scaledSale : 0.01
      expected.set(id, { categoryId: category.id, purchasePrice, salePrice })
      const key = `${category.id}|${purchasePrice}|${salePrice}`
      const group = productGroups.get(key)
      if (group) group.ids.push(id)
      else productGroups.set(key, { categoryId: category.id, purchasePrice, salePrice, ids: [id] })
    }
    let productsUpdated = 0
    for (const group of productGroups.values()) {
      for (const ids of chunk(group.ids, 500)) {
        const affected = await trx('products').whereIn('id', ids).update({
          category_id: group.categoryId,
          purchase_price: group.purchasePrice,
          sale_price: group.salePrice,
        })
        productsUpdated += Number(affected) || 0
      }
    }

    // 3) دفعات المخزون الافتتاحية المستوردة فقط (غير المرتبطة بفاتورة شراء)
    const allIds = rows.map((r) => Number(r.id))
    const batchGroups = new Map<string, { price: number; ids: number[] }>()
    for (const ids of chunk(allIds, 500)) {
      let bq = trx('stock_batches')
        .whereIn('product_id', ids)
        .whereNull('purchase_id')
        .whereRaw('UNIX_TIMESTAMP(created_at) <= ?', [toSec])
      if (effectiveFromSec !== null) bq = bq.whereRaw('UNIX_TIMESTAMP(created_at) >= ?', [effectiveFromSec])
      const batches = (await bq.select('id', 'purchase_price')) as Array<{ id: number; purchase_price: number | string }>
      for (const b of batches) {
        const price = scaleLegacyStoredPrice(Number(b.purchase_price) || 0, 4)
        const key = price.toFixed(4)
        const group = batchGroups.get(key)
        if (group) group.ids.push(Number(b.id))
        else batchGroups.set(key, { price, ids: [Number(b.id)] })
      }
    }
    let batchesUpdated = 0
    for (const group of batchGroups.values()) {
      for (const ids of chunk(group.ids, 500)) {
        const affected = await trx('stock_batches').whereIn('id', ids).update({ purchase_price: group.price })
        batchesUpdated += Number(affected) || 0
      }
    }

    // 4) التحقق داخل المعاملة: كل المنتجات في العائلة الصحيحة وبالأسعار الجديدة والكميات لم تتغير
    let quantityAfter = 0
    let verified = 0
    for (const ids of chunk(allIds, 500)) {
      const after = (await trx('products')
        .whereIn('id', ids)
        .select('id', 'category_id', 'purchase_price', 'sale_price', 'quantity')) as Array<{
        id: number
        category_id: number | null
        purchase_price: number | string
        sale_price: number | string
        quantity: number | string
      }>
      for (const row of after) {
        const exp = expected.get(Number(row.id))
        if (!exp) continue
        verified++
        quantityAfter = roundQty(quantityAfter + (Number(row.quantity) || 0))
        const okCategory = Number(row.category_id) === exp.categoryId
        const okPurchase = Math.abs(Number(row.purchase_price) - exp.purchasePrice) <= 0.00015
        const okSale = Math.abs(Number(row.sale_price) - exp.salePrice) <= 0.0051
        if (!okCategory || !okPurchase || !okSale) {
          throw new Error(`فشل التحقق من تعديل المنتج ${row.id}: العائلة أو السعر غير مطابق`)
        }
      }
    }
    const ok =
      verified === rows.length &&
      Math.abs(quantityAfter - quantityBefore) <= 0.002
    if (!ok) {
      throw new Error(
        `فشل التحقق من تعديل المنتجات المستوردة: ${verified}/${rows.length}، الكمية ${quantityBefore} → ${quantityAfter}`
      )
    }
    const hasSetting = await trx('settings').where({ key: LEGACY_RULES_SETTING_KEY }).first()
    if (hasSetting) {
      await trx('settings').where({ key: LEGACY_RULES_SETTING_KEY }).update({ value: String(LEGACY_RULES_VERSION) })
    } else {
      await trx('settings').insert({
        key: LEGACY_RULES_SETTING_KEY,
        value: String(LEGACY_RULES_VERSION),
        description: 'إصدار قواعد استيراد البرنامج القديم المطبقة على المنتجات المستوردة',
      })
    }
    return {
      productsUpdated,
      batchesUpdated,
      categoryId: category.id,
      categoryCreated,
      alreadyApplied: false,
      verification: { products: verified, quantityBefore, quantityAfter, ok },
    }
  })
}
