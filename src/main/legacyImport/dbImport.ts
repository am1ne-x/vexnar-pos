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
import type { NormalizedProduct } from '../../common/utils/legacyProductMap'
import { ensureDir } from './paths'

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
