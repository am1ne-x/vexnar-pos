/**
 * قراءة قاعدة SQLite محلية للقراءة فقط عبر sql.js (WASM، بلا تثبيت).
 * يتعامل مع ملفات SQLite العادية؛ الملفات المشفّرة (SQLCipher) تُرجع encrypted=true
 * فتنتقل الواجهة إلى نافذة كلمة السر الاستثنائية/مسار Excel.
 */
import { readFileSync, statSync } from 'fs'
import initSqlJs, { type SqlJsDatabase, type SqlJsStatic } from 'sql.js'
import {
  aggregateStockIntoRows,
  type ProductTableMapping,
  type SourceColumn,
  type SourceTable,
} from '../../common/utils/legacyProductMap'

const SQLITE_MAGIC = 'SQLite format 3\0'
const MAX_SQLITE_BYTES = 256 * 1024 * 1024

let sqlJsPromise: Promise<SqlJsStatic> | null = null

function loadSqlJs(): Promise<SqlJsStatic> {
  if (!sqlJsPromise) {
    const wasmPath = require.resolve('sql.js/dist/sql-wasm.wasm')
    sqlJsPromise = initSqlJs({ locateFile: () => wasmPath })
  }
  return sqlJsPromise
}

function quoteId(name: string): string {
  return '"' + String(name).replace(/"/g, '""') + '"'
}

export interface SqliteOpenResult {
  ok: boolean
  encrypted?: boolean
  error?: string
  tables?: SourceTable[]
  db?: SqlJsDatabase
}

export async function openSqliteSource(filePath: string): Promise<SqliteOpenResult> {
  let db: SqlJsDatabase | null = null
  try {
    const st = statSync(filePath)
    if (!st.isFile() || st.size <= 0) return { ok: false, error: 'ملف فارغ أو غير صالح' }
    if (st.size > MAX_SQLITE_BYTES) return { ok: false, error: 'ملف قاعدة البيانات أكبر من الحد المدعوم' }
    const bytes = readFileSync(filePath)
    if (bytes.length < 16 || bytes.subarray(0, 16).toString('latin1') !== SQLITE_MAGIC) {
      return { ok: false, encrypted: true, error: 'الملف ليس قاعدة SQLite عادية (قد يكون مشفّرًا)' }
    }
    const SQL = await loadSqlJs()
    db = new SQL.Database(new Uint8Array(bytes))
    const tables = listSqliteTables(db)
    return { ok: true, tables, db }
  } catch (err) {
    try {
      db?.close()
    } catch {
      /* ignore */
    }
    const msg = err instanceof Error ? err.message : String(err)
    const encrypted = /not a database|encrypted|file is not a database/i.test(msg)
    return { ok: false, encrypted, error: msg }
  }
}

export function closeSqliteSource(db: SqlJsDatabase | undefined | null): void {
  try {
    db?.close()
  } catch {
    /* ignore */
  }
}

function listSqliteTables(db: SqlJsDatabase): SourceTable[] {
  const res = db.exec("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
  const names = (res[0]?.values ?? []).map((v) => String(v[0]))
  const tables: SourceTable[] = []
  for (const name of names) {
    const info = db.exec(`PRAGMA table_info(${quoteId(name)})`)
    const cols = info[0]?.values ?? []
    const columns: SourceColumn[] = cols.map((row) => ({
      name: String(row[1]),
      dataType: String(row[2] || '').toLowerCase(),
      primaryKey: Number(row[5] || 0) > 0,
    }))
    if (columns.length) tables.push({ name, columns })
  }
  return tables
}

/** قراءة الصفوف وفق المطابقة؛ يرجع صفوفًا بمفاتيح قانونية مثل صفوف MySQL */
export function fetchSqliteRows(db: SqlJsDatabase, mapping: ProductTableMapping): Array<Record<string, unknown>> {
  const fields = mapping.fields
  const selects: string[] = []
  const add = (alias: string, expr: string): void => {
    selects.push(`${expr} AS ${quoteId(alias)}`)
  }
  const cast = (col: string): string => `CAST(${col} AS TEXT)`
  const t = quoteId(mapping.table)
  add('name', cast(`t.${quoteId(fields.name!)}`))
  if (fields.salePrice) add('sale_price', cast(`t.${quoteId(fields.salePrice)}`))
  if (fields.purchasePrice) add('purchase_price', cast(`t.${quoteId(fields.purchasePrice)}`))
  if (fields.barcode) add('barcode', cast(`t.${quoteId(fields.barcode)}`))
  if (fields.internalCode) add('internal_code', cast(`t.${quoteId(fields.internalCode)}`))
  if (fields.unit) add('unit', cast(`t.${quoteId(fields.unit)}`))
  if (fields.expiry) add('expiry', cast(`t.${quoteId(fields.expiry)}`))
  if (fields.oldPrice) add('old_price', cast(`t.${quoteId(fields.oldPrice)}`))
  if (fields.stock) {
    add('stock', cast(`t.${quoteId(fields.stock)}`))
  }
  if (mapping.idColumn) {
    add('__link', cast(`t.${quoteId(mapping.idColumn)}`))
  }
  if (fields.minQuantity) {
    add('min_quantity', cast(`t.${quoteId(fields.minQuantity)}`))
  }
  if (mapping.categoryJoin && fields.categoryId) {
    const sub = `(SELECT c.${quoteId(mapping.categoryJoin.nameColumn)} FROM ${quoteId(mapping.categoryJoin.table)} c WHERE c.${quoteId(mapping.categoryJoin.idColumn)} = t.${quoteId(fields.categoryId)} LIMIT 1)`
    add('category', cast(sub))
  } else if (fields.categoryText) {
    add('category', cast(`t.${quoteId(fields.categoryText)}`))
  }
  if (fields.createdAt) add('created_at', cast(`t.${quoteId(fields.createdAt)}`))

  const result = execToObjects(db, `SELECT ${selects.join(', ')} FROM ${t} t`)
  if (mapping.stockJoin) {
    const join = mapping.stockJoin
    const stockSelects = [
      `${cast(quoteId(join.productId))} AS __link`,
      `${cast(quoteId(join.quantity))} AS __qty`,
    ]
    if (join.minQuantity) stockSelects.push(`${cast(quoteId(join.minQuantity))} AS __min`)
    const stockRows = execToObjects(db, `SELECT ${stockSelects.join(', ')} FROM ${quoteId(join.table)}`)
    aggregateStockIntoRows(result, stockRows, mapping)
  }
  return result
}

function execToObjects(db: SqlJsDatabase, sql: string): Array<Record<string, unknown>> {
  const res = db.exec(sql)
  const result: Array<Record<string, unknown>> = []
  const out = res[0]
  if (!out) return result
  const cols = out.columns
  for (const row of out.values) {
    const obj: Record<string, unknown> = {}
    cols.forEach((c, i) => {
      obj[c] = row[i]
    })
    result.push(obj)
  }
  return result
}
