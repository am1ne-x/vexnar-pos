/**
 * قراءة قاعدة MySQL/MariaDB قديمة:
 *  - سحب نسخة مؤقتة عبر سكربتات Vexnar-Pull المختبرة (وصول تلقائي بلا كلمات سر)
 *  - استيراد النسخة في قاعدة مؤقتة داخل خادم Vexnar المحلي للقراءة فقط
 *  - استخراج قائمة الجداول والأعمدة وقراءة صفوف المنتجات المطابقة
 * النسخة المؤقتة تُحذف دائمًا بعد الاستيراد. قاعدة المحل الأصلية لا تُعدَّل.
 */
import { spawn } from 'child_process'
import { createReadStream, existsSync, readFileSync, readdirSync, statSync } from 'fs'
import { join } from 'path'
import { createGunzip } from 'zlib'
import mysql from 'mysql2/promise'
import {
  aggregateStockIntoRows,
  type ProductTableMapping,
  type SourceColumn,
  type SourceTable,
} from '../../common/utils/legacyProductMap'
import type { MysqlCandidate } from './detect'
import { findMysqlBin, legacyScriptsDir, runPowerShellFile } from './shell'

export interface DumpManifestFile {
  name: string
  kind: 'gzip-sql' | 'sql' | string
  database: string
  charset: string
  bytes?: number
  rawBytes?: number
  sha256?: string
  tables?: number
  dumpCompleted?: boolean
}

export interface DumpManifest {
  schema?: string
  generatedAt?: string
  source?: {
    port?: number
    datadir?: string
    authMode?: string
    credentialSource?: string
    serverVersion?: string
  }
  databases?: Array<{ name: string; charset?: string; tables?: number; bytes?: number }>
  files?: DumpManifestFile[]
  warnings?: string[]
}

export interface DumpOutcome {
  ok: boolean
  manifest?: DumpManifest
  dumpDir?: string
  error?: string
  logTail?: string
}

export interface MysqlTargetIdentity {
  host: string
  port: number
  user: string
  password: string
  database: string
}

function quoteId(name: string): string {
  return '`' + String(name).replace(/`/g, '``') + '`'
}

function findManifest(dumpRoot: string): { manifestPath: string; dir: string } | null {
  const found: Array<{ manifestPath: string; dir: string; mtime: number }> = []
  try {
    for (const entry of readdirSync(dumpRoot, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue
      const dir = join(dumpRoot, entry.name)
      const file = join(dir, 'manifest.json')
      if (existsSync(file)) {
        found.push({ manifestPath: file, dir, mtime: statSync(file).mtimeMs })
      }
    }
  } catch {
    /* ignore */
  }
  found.sort((a, b) => b.mtime - a.mtime)
  return found[0] ?? null
}

export async function dumpMysqlCandidate(
  candidate: MysqlCandidate,
  options: { outRoot: string; mysqlBin?: string }
): Promise<DumpOutcome> {
  const scriptsDir = legacyScriptsDir()
  if (!scriptsDir) return { ok: false, error: 'سكربتات الاستيراد غير موجودة' }
  const mysqlBin = options.mysqlBin || findMysqlBin()
  const args = [
    '-NoPrompt',
    '-Bypass',
    '-OutRoot',
    options.outRoot,
    '-MaxMinutes',
    '45',
    '-SearchSeconds',
    '20',
    '-MaxConfigFiles',
    '1500',
  ]
  if (candidate.dataDir) args.push('-DataDir', candidate.dataDir)
  else if (candidate.port) args.push('-Port', String(candidate.port))
  if (mysqlBin) args.push('-ServerBin', mysqlBin)

  const res = await runPowerShellFile(join(scriptsDir, 'Invoke-Dump.ps1'), args, {
    timeoutMs: 50 * 60 * 1000,
    maxOutputBytes: 500_000,
  })

  const found = findManifest(options.outRoot)
  const tail = `${res.stdout}\n${res.stderr}`.trim().split(/\r?\n/).slice(-12).join('\n')
  if (!found) {
    return {
      ok: false,
      error:
        res.code === 0
          ? 'انتهى السحب دون إنتاج نسخة'
          : `تعذر سحب قاعدة البيانات (رمز ${res.code ?? 'غير معروف'})${res.timedOut ? ' — انتهت المهلة' : ''}`,
      logTail: tail,
    }
  }
  try {
    const manifest = JSON.parse(readFileSync(found.manifestPath, 'utf8')) as DumpManifest
    return { ok: true, manifest, dumpDir: found.dir, logTail: tail }
  } catch (err) {
    return { ok: false, error: `تعذر قراءة manifest: ${err instanceof Error ? err.message : String(err)}`, logTail: tail }
  }
}

function mysqlEnv(password: string): NodeJS.ProcessEnv {
  return { ...process.env, MYSQL_PWD: password }
}

export async function createTempSchema(cfg: MysqlTargetIdentity, schema: string): Promise<void> {
  const conn = await mysql.createConnection({
    host: cfg.host,
    port: cfg.port,
    user: cfg.user,
    password: cfg.password,
    connectTimeout: 15000,
  })
  try {
    await conn.query(`DROP DATABASE IF EXISTS ${quoteId(schema)}`)
    await conn.query(
      `CREATE DATABASE ${quoteId(schema)} CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`
    )
  } finally {
    await conn.end()
  }
}

export async function dropTempSchema(cfg: MysqlTargetIdentity, schema: string): Promise<void> {
  try {
    const conn = await mysql.createConnection({
      host: cfg.host,
      port: cfg.port,
      user: cfg.user,
      password: cfg.password,
      connectTimeout: 15000,
    })
    try {
      await conn.query(`DROP DATABASE IF EXISTS ${quoteId(schema)}`)
    } finally {
      await conn.end()
    }
  } catch {
    /* تنظيف غير حازم */
  }
}

function restoreGz(gzPath: string, schema: string, cfg: MysqlTargetIdentity, mysqlBin: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const exe = join(mysqlBin, 'mysql.exe')
    const args = [
      '-h',
      cfg.host,
      '-P',
      String(cfg.port),
      '-u',
      cfg.user,
      '--default-character-set=utf8mb4',
      `--database=${schema}`,
    ]
    const child = spawn(exe, args, {
      env: mysqlEnv(cfg.password),
      windowsHide: true,
      stdio: ['pipe', 'ignore', 'pipe'],
    })
    let stderr = ''
    let settled = false
    let timer: NodeJS.Timeout | null = null

    const finish = (err?: Error): void => {
      if (settled) return
      settled = true
      if (timer) clearTimeout(timer)
      if (err) reject(err)
      else resolve()
    }

    timer = setTimeout(() => {
      try {
        child.kill()
      } catch {
        /* ignore */
      }
      finish(new Error('انتهت مهلة استيراد النسخة المؤقتة'))
    }, 15 * 60 * 1000)

    child.stderr?.on('data', (chunk: Buffer) => {
      if (stderr.length < 20000) stderr += chunk.toString('utf8')
    })
    child.on('error', (err) => finish(new Error(`تعذر تشغيل mysql.exe: ${err.message}`)))
    child.on('close', (code) => {
      if (code === 0) finish()
      else finish(new Error(`فشل استيراد النسخة المؤقتة (رمز ${code}): ${stderr.trim().slice(-400)}`))
    })

    const gz = createReadStream(gzPath)
    const gunzip = createGunzip()
    gz.on('error', (err) => finish(new Error(`تعذر قراءة النسخة: ${err.message}`)))
    gunzip.on('error', (err) => finish(new Error(`النسخة المضغوطة تالفة: ${err.message}`)))
    child.stdin?.on('error', () => {
      /* قد يُغلق الأنبوب بعد انتهاء mysql */
    })
    gz.pipe(gunzip).pipe(child.stdin!)
  })
}

export async function restoreDumpFile(
  gzPath: string,
  schema: string,
  cfg: MysqlTargetIdentity,
  mysqlBin: string
): Promise<void> {
  await createTempSchema(cfg, schema)
  try {
    await restoreGz(gzPath, schema, cfg, mysqlBin)
  } catch (err) {
    await dropTempSchema(cfg, schema)
    throw err
  }
}

export async function readSourceTables(cfg: MysqlTargetIdentity, schema: string): Promise<SourceTable[]> {
  const conn = await mysql.createConnection({
    host: cfg.host,
    port: cfg.port,
    user: cfg.user,
    password: cfg.password,
    database: schema,
    charset: 'utf8mb4',
    dateStrings: true,
    connectTimeout: 15000,
  })
  try {
    const [rowsRaw] = await conn.query(
      'SELECT TABLE_NAME AS t, COLUMN_NAME AS c, DATA_TYPE AS d, COLUMN_KEY AS k FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? ORDER BY TABLE_NAME, ORDINAL_POSITION',
      [schema]
    )
    const map = new Map<string, SourceColumn[]>()
    const list = rowsRaw as Array<{ t: string; c: string; d: string; k?: string }>
    for (const row of list) {
      const name = String(row.t)
      if (!map.has(name)) map.set(name, [])
      map.get(name)!.push({
        name: String(row.c),
        dataType: String(row.d || ''),
        primaryKey: String(row.k || '').toUpperCase() === 'PRI',
      })
    }
    return Array.from(map.entries()).map(([name, columns]) => ({ name, columns }))
  } finally {
    await conn.end()
  }
}

/** SELECT الصفوف وفق المطابقة المختارة مع تحويل كل القيم إلى نصوص */
export async function fetchMappedProductRows(
  cfg: MysqlTargetIdentity,
  schema: string,
  mapping: ProductTableMapping
): Promise<Array<Record<string, unknown>>> {
  const conn = await mysql.createConnection({
    host: cfg.host,
    port: cfg.port,
    user: cfg.user,
    password: cfg.password,
    database: schema,
    charset: 'utf8mb4',
    dateStrings: true,
    connectTimeout: 15000,
  })
  try {
    const t = quoteId(mapping.table)
    const from = `${quoteId(schema)}.${t}`
    const fields = mapping.fields
    const selects: string[] = []
    const add = (alias: string, expr: string): void => {
      selects.push(`${expr} AS ${quoteId(alias)}`)
    }
    const cast = (col: string): string => `CAST(${col} AS CHAR)`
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
      const c = `c`
      const catTable = `${quoteId(schema)}.${quoteId(mapping.categoryJoin.table)}`
      const sub = `(SELECT ${c}.${quoteId(mapping.categoryJoin.nameColumn)} FROM ${catTable} ${c} WHERE ${c}.${quoteId(mapping.categoryJoin.idColumn)} = t.${quoteId(fields.categoryId)} LIMIT 1)`
      add('category', cast(sub))
    } else if (fields.categoryText) {
      add('category', cast(`t.${quoteId(fields.categoryText)}`))
    }
    if (fields.createdAt) add('created_at', cast(`t.${quoteId(fields.createdAt)}`))

    const sql = `SELECT ${selects.join(', ')} FROM ${from} t`
    const [rowsRaw] = await conn.query(sql)
    const rows = rowsRaw as Array<Record<string, unknown>>

    if (mapping.stockJoin) {
      const join = mapping.stockJoin
      const stockTable = `${quoteId(schema)}.${quoteId(join.table)}`
      const stockSelects = [
        `${cast(quoteId(join.productId))} AS __link`,
        `${cast(quoteId(join.quantity))} AS __qty`,
      ]
      if (join.minQuantity) stockSelects.push(`${cast(quoteId(join.minQuantity))} AS __min`)
      const [stockRaw] = await conn.query(`SELECT ${stockSelects.join(', ')} FROM ${stockTable}`)
      aggregateStockIntoRows(rows, stockRaw as Array<Record<string, unknown>>, mapping)
    }
    return rows
  } finally {
    await conn.end()
  }
}

export function primaryDumpFiles(manifest: DumpManifest): DumpManifestFile[] {
  const files = manifest.files ?? []
  const gz = files.filter((f) => f.kind === 'gzip-sql')
  // النسخة الأساسية هي utf8mb4 عند وجودها؛ نتجاهل النسخ الثانية بالترميز الأصلي
  const primary = gz.filter((f) => /^utf8/i.test(String(f.charset || 'utf8mb4')))
  return primary.length ? primary : gz
}
