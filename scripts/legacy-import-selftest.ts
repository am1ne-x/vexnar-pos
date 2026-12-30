/**
 * اختبار تكامل يدوي لمستورد بيانات المحل القديم (MySQL):
 * يتطلب خادم MySQL اختباريًا فيه قاعدة قديمة (legacy_shop) وقاعدة Vexnar فارغة (vexnar_selftest).
 * التشغيل:
 *   npx vite-node scripts/legacy-import-selftest.ts
 * المتغيرات: SELFTEST_PORT, SELFTEST_DATADIR, SELFTEST_MYSQL_BIN, SELFTEST_DB
 */
import { existsSync, mkdtempSync, rmSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import knex from 'knex'
import {
  buildNormalizedProducts,
  rankProductTables,
} from '../src/common/utils/legacyProductMap'
import {
  dumpMysqlCandidate,
  primaryDumpFiles,
  restoreDumpFile,
  readSourceTables,
  fetchMappedProductRows,
  dropTempSchema,
} from '../src/main/legacyImport/mysqlSource'
import { backupVexnarDatabase, importProductsIntoVexnar } from '../src/main/legacyImport/dbImport'

async function main(): Promise<void> {
  const port = Number(process.env.SELFTEST_PORT || 3310)
  const dataDir = process.env.SELFTEST_DATADIR || ''
  const mysqlBin = process.env.SELFTEST_MYSQL_BIN || ''
  const database = process.env.SELFTEST_DB || 'vexnar_selftest'
  if (!dataDir || !mysqlBin) throw new Error('عرّف SELFTEST_DATADIR و SELFTEST_MYSQL_BIN')
  const cfg = { host: '127.0.0.1', port, user: 'root', password: '', database }
  const work = mkdtempSync(join(tmpdir(), 'vx-selftest-'))
  const outRoot = join(work, 'dump')
  const tempSchema = 'vexnar_legacy_selftest'
  const db = knex({ client: 'mysql2', connection: { ...cfg, charset: 'utf8mb4', dateStrings: true } })
  try {
    console.log('1) سحب النسخة من الخادم التجريبي...')
    const outcome = await dumpMysqlCandidate(
      { label: 'selftest', dataDir, port, running: true },
      { outRoot, mysqlBin }
    )
    if (!outcome.ok || !outcome.manifest || !outcome.dumpDir) {
      throw new Error(`فشل السحب: ${outcome.error}\n${outcome.logTail || ''}`)
    }
    console.log('   manifest databases:', (outcome.manifest.databases || []).map((d) => d.name).join(', '))
    const files = primaryDumpFiles(outcome.manifest)
    let imported = false
    for (const f of files) {
      const gz = join(outcome.dumpDir, f.name)
      if (!existsSync(gz)) continue
      console.log(`2) استيراد مؤقت وتحليل ${f.database}...`)
      try {
        await restoreDumpFile(gz, tempSchema, cfg, mysqlBin)
        const tables = await readSourceTables(cfg, tempSchema)
        const ranked = rankProductTables(tables)
        console.log('   tables:', tables.length, 'ranked:', ranked.slice(0, 3).map((r) => `${r.table}(${r.score})`).join(', '))
        if (!ranked.length) continue
        const mapping = ranked[0]
        const rows = await fetchMappedProductRows(cfg, tempSchema, mapping)
        const normalized = buildNormalizedProducts(rows)
        console.log(`   صفوف ${rows.length} → منتجات ${normalized.products.length}، متجاهل ${normalized.skippedTotal}`)
        if (!normalized.products.length) continue
        console.log('3) نسخة أمان من قاعدة Vexnar...')
        const backup = await backupVexnarDatabase(cfg, join(work, 'backups'), mysqlBin)
        console.log('   backup:', backup)
        console.log('4) الإدخال في قاعدة Vexnar...')
        const res = await importProductsIntoVexnar(db, normalized.products)
        console.log('   النتيجة:', JSON.stringify(res))
        const dbProducts = await db('products').select('name', 'barcode', 'unit', 'product_type', 'sale_price', 'purchase_price', 'quantity')
        console.log('   منتجات Vexnar:', JSON.stringify(dbProducts))
        const batches = await db('stock_batches').select('product_id', 'quantity', 'remaining_quantity', 'purchase_price')
        console.log('   الدفعات:', JSON.stringify(batches))
        const movements = await db('stock_movements').select('product_id', 'type', 'direction', 'quantity')
        console.log('   الحركات:', JSON.stringify(movements))
        if (res.imported !== normalized.products.length) throw new Error('عدد المنتجات المستوردة لا يطابق الصالح')
        if (!res.verification.ok) throw new Error('فشل التحقق')
        imported = true
        break
      } finally {
        await dropTempSchema(cfg, tempSchema)
      }
    }
    if (!imported) throw new Error('لم يُستورد أي منتج من النسخ')
    console.log('✔ نجح اختبار التكامل')
  } finally {
    await db.destroy()
    rmSync(work, { recursive: true, force: true })
  }
}

main().catch((err) => {
  console.error('✘ فشل الاختبار:', err instanceof Error ? err.message : err)
  process.exit(1)
})
